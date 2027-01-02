import { isAdmin } from "@/lib/admin-email";
import { serializeRsvp } from "@/lib/api/serialize-rsvp";
import { queueChannelInvites } from "@/lib/channel-invites";
import { getPool, q, sql, withTx, type Queryable } from "@/lib/db";
import { enqueue } from "@/lib/outbox";
import { parseQuestions, validateAnswers, type Answers } from "@/lib/questions";
import { hit } from "@/lib/ratelimit";
import { rsvpWindow } from "@/lib/rsvp-window";
import type { EventKind } from "@/lib/slug";
import { decideStatus, promotionCount } from "@/lib/waitlist";

export type CreateRsvpResult =
  | { id: number; status: "confirmed" | "waitlisted" }
  | {
      error:
        | "closed"
        | "not_open"
        | "cancelled"
        | "own_event"
        | "not_eligible"
        | "banned"
        | "parent_required"
        | "too_many";
    }
  | { error: "invalid_answers"; fieldErrors: Record<string, string> };

export const RSVP_ERROR_MESSAGES = {
  closed: "RSVPs are closed for this event.",
  not_open: "RSVPs aren't open yet.",
  cancelled: "This event was cancelled.",
  own_event: "You cannot RSVP to your own event.",
  not_eligible: "This event is only for HCA verified people.",
  banned: "This account is suspended.",
  parent_required: "RSVP to the program this is part of first.",
  too_many: "You've RSVPed to this too many times. Try again in an hour.",
  invalid_answers: "Answer the event's questions to RSVP.",
} as const satisfies Record<
  Extract<CreateRsvpResult, { error: string }>["error"],
  string
>;

export type WebhookType =
  "rsvp.created" | "rsvp.updated" | "rsvp.cancelled" | "rsvp.promoted";

// One outbox job per live endpoint, in the caller's transaction, so a webhook
// goes out exactly when the change commits. The RSVP is snapshotted now, so a
// delayed retry still describes the change it announces.
// A sub-RSVP has no endpoints of its own: its program's hear about it, with
// the program's slug as event.parent.
async function queueWebhooks(
  client: Queryable,
  eventId: number,
  type: WebhookType,
  rsvpId: number,
): Promise<void> {
  const endpoints = await q(client).many<{
    id: string;
    slug: string;
    parent_slug: string | null;
  }>(sql`
    SELECT w.id, e.slug, p.slug AS parent_slug FROM events e
    LEFT JOIN events p ON p.id = e.parent_id
    JOIN webhook_endpoints w ON w.event_id = COALESCE(e.parent_id, e.id)
    LEFT JOIN users maker ON maker.id = w.created_by
    WHERE e.id = ${eventId} AND w.revoked_at IS NULL
      AND maker.banned_at IS NULL`);
  if (endpoints.length === 0) return;
  const record = await getRsvpRecord(eventId, rsvpId, client);
  if (!record) return;
  const data = {
    event: { slug: endpoints[0].slug, parent: endpoints[0].parent_slug },
    rsvp: serializeRsvp(record),
  };
  for (const endpoint of endpoints) {
    await enqueue(client, {
      channel: "webhook",
      kind: type,
      payload: { endpointId: Number(endpoint.id), type, data },
      // Answers can be edited many times; the rest happen once per RSVP.
      dedupeKey:
        type === "rsvp.updated"
          ? undefined
          : `webhook:${type}:${rsvpId}:${endpoint.id}`,
    });
  }
}

type NoticeKind =
  "rsvp_confirmed" | "rsvp_waitlisted" | "waitlist_promoted" | "rsvp_removed";

async function enqueueNotices(
  client: Queryable,
  kind: NoticeKind,
  rsvpId: number,
): Promise<void> {
  await enqueue(client, {
    channel: "slack",
    kind,
    payload: { rsvpId },
    dedupeKey: `slack:${kind}:${rsvpId}`,
  });
  if (kind === "rsvp_confirmed" || kind === "waitlist_promoted") {
    await queueChannelInvites(client, { rsvpId });
  }
}

// values are the raw form answers keyed by question id; an event without
// required questions accepts none. ref is the link's source, from parseRef.
export async function createRsvp(
  eventId: number,
  userId: number,
  values: Record<string, string | undefined> = {},
  ref: string | null = null,
): Promise<CreateRsvpResult> {
  return withTx(async (client) => {
    const db = q(client);
    // The person before any event, the order a sign-in and a ban lock them in.
    // A ban made now waits, and then cancels this RSVP too.
    const user = await db.maybe<{
      ysws_eligible: boolean | null;
      banned: boolean;
    }>(sql`
      SELECT ysws_eligible, banned_at IS NOT NULL AS banned
      FROM users WHERE id = ${userId} FOR SHARE`);
    // For a sub-RSVP. Locked before the event itself, parent first, so that
    // leaving or cancelling the parent can't slip in between the check below
    // and the insert, and never waits on a lock this transaction wants next.
    const parent = await db.maybe<{
      id: string;
      subs_require_parent: boolean;
      published: boolean;
    }>(sql`
      SELECT p.id, p.subs_require_parent, p.published_at IS NOT NULL AS published
      FROM events e
      JOIN events p ON p.id = e.parent_id
      WHERE e.id = ${eventId} FOR SHARE OF p`);
    const event = await db.maybe<{
      capacity: number | null;
      cancelled_at: Date | null;
      published: boolean;
      requires_verification: boolean;
      questions: unknown;
      kind: EventKind;
      starts_at: Date | null;
      ends_at: Date | null;
      rsvps_open_at: Date | null;
      rsvps_close_at: Date | null;
    }>(sql`
      SELECT capacity, cancelled_at, published_at IS NOT NULL AS published,
             requires_verification, questions, kind, starts_at, ends_at,
             rsvps_open_at, rsvps_close_at
      FROM events WHERE id = ${eventId} FOR UPDATE`);
    // A draft takes no RSVPs, whichever door the request came through. Nor
    // does a sub-RSVP whose program is one: a Slack button's event id is the
    // clicker's to make up, and the DM that follows says when and where.
    if (!event || !event.published) return { error: "closed" };
    if (parent && !parent.published) return { error: "closed" };
    if (event.cancelled_at) return { error: "cancelled" };
    const dates = {
      kind: event.kind,
      parentId: parent ? Number(parent.id) : null,
      startsAt: event.starts_at,
      endsAt: event.ends_at,
      rsvpsOpenAt: event.rsvps_open_at,
      rsvpsCloseAt: event.rsvps_close_at,
    };
    const window = rsvpWindow(dates, new Date());
    if (window === "closed") return { error: "closed" };
    if (window === "soon") return { error: "not_open" };

    const existing = await db.maybe<{
      id: string;
      status: "confirmed" | "waitlisted";
    }>(sql`
      SELECT id, status FROM rsvps
      WHERE event_id = ${eventId} AND user_id = ${userId} AND status <> 'cancelled'`);
    if (existing) return { id: Number(existing.id), status: existing.status };

    const isOrganizer = await db.exec(sql`
      SELECT 1 FROM event_managers WHERE event_id = ${eventId} AND user_id = ${userId}`);
    if (isOrganizer) return { error: "own_event" };

    if (user?.banned) return { error: "banned" };
    if (event.requires_verification && user?.ysws_eligible !== true) {
      return { error: "not_eligible" };
    }
    if (parent?.subs_require_parent) {
      // Confirmed only: someone waitlisted on the parent isn't in it yet.
      const joined = await db.exec(sql`
        SELECT 1 FROM rsvps
        WHERE event_id = ${parent.id} AND user_id = ${userId} AND status = 'confirmed'`);
      if (!joined) return { error: "parent_required" };
    }

    const checked = validateAnswers(parseQuestions(event.questions), values);
    if (!checked.ok) {
      return { error: "invalid_answers", fieldErrors: checked.errors };
    }

    // Every new RSVP sends notices, so leaving and joining in a loop would
    // flood the queue everyone shares.
    const again = `rsvp-again:${eventId}:${userId}`;
    if (!(await hit(again, 10, 3600, undefined, client)).allowed) {
      return { error: "too_many" };
    }

    const counts = await db.one<{ confirmed: number }>(sql`
      SELECT count(*)::int AS confirmed FROM rsvps
      WHERE event_id = ${eventId} AND status = 'confirmed'`);
    const status = decideStatus({
      capacity: event.capacity,
      confirmedCount: counts.confirmed,
    });
    const inserted = await db.one<{ id: string }>(sql`
      INSERT INTO rsvps (event_id, user_id, status, answers, ref)
      VALUES (${eventId}, ${userId}, ${status}, ${JSON.stringify(checked.answers)}::jsonb, ${ref})
      RETURNING id`);
    const id = Number(inserted.id);
    const kind = status === "confirmed" ? "rsvp_confirmed" : "rsvp_waitlisted";
    await enqueueNotices(client, kind, id);
    await queueWebhooks(client, eventId, "rsvp.created", id);
    return { id, status };
  });
}

export type UpdateAnswersResult =
  | { ok: true }
  | { error: "closed" | "cancelled" | "not_going" }
  | { error: "invalid_answers"; fieldErrors: Record<string, string> };

// Changes the answers on the person's live RSVP and nothing else, so nobody
// loses a seat or a waitlist place. values are as for createRsvp.
export async function updateAnswers(
  eventId: number,
  userId: number,
  values: Record<string, string | undefined>,
): Promise<UpdateAnswersResult> {
  return withTx(async (client) => {
    const db = q(client);
    const event = await db.maybe<{
      cancelled_at: Date | null;
      questions: unknown;
      kind: EventKind;
      parent_id: string | null;
      starts_at: Date | null;
      ends_at: Date | null;
      rsvps_open_at: Date | null;
      rsvps_close_at: Date | null;
    }>(sql`
      SELECT cancelled_at, questions, kind, parent_id, starts_at, ends_at,
             rsvps_open_at, rsvps_close_at
      FROM events WHERE id = ${eventId} FOR SHARE`);
    if (!event) return { error: "not_going" };
    if (event.cancelled_at) return { error: "cancelled" };
    const dates = {
      kind: event.kind,
      parentId: event.parent_id === null ? null : Number(event.parent_id),
      startsAt: event.starts_at,
      endsAt: event.ends_at,
      rsvpsOpenAt: event.rsvps_open_at,
      rsvpsCloseAt: event.rsvps_close_at,
    };
    if (rsvpWindow(dates, new Date()) === "closed") return { error: "closed" };

    const questions = parseQuestions(event.questions);
    const checked = validateAnswers(questions, values);
    if (!checked.ok) {
      return { error: "invalid_answers", fieldErrors: checked.errors };
    }
    // Only today's questions are replaced: answers to ones the organizer has
    // since removed are still in the API and webhooks.
    const updated = await db.maybe<{ id: string }>(sql`
      UPDATE rsvps
      SET answers = (answers - ${questions.map((question) => question.id)}::text[])
                    || ${JSON.stringify(checked.answers)}::jsonb
      WHERE event_id = ${eventId} AND user_id = ${userId} AND status <> 'cancelled'
      RETURNING id`);
    if (!updated) return { error: "not_going" };
    await queueWebhooks(client, eventId, "rsvp.updated", Number(updated.id));
    return { ok: true };
  });
}

type LockedEvent = { capacity: number | null; subs_require_parent: boolean };

// Cancels the person's live RSVP and gives the seat to the waitlist. Returns
// null when they had none. Caller must hold FOR UPDATE on the event row.
async function cancelLocked(
  client: Queryable,
  eventId: number,
  event: LockedEvent,
  userId: number,
): Promise<number[] | null> {
  const cancelled = await q(client).maybe<{ id: string }>(sql`
    UPDATE rsvps SET status = 'cancelled', status_changed_at = now()
    WHERE event_id = ${eventId} AND user_id = ${userId} AND status <> 'cancelled'
    RETURNING id`);
  if (!cancelled) return null;
  await queueWebhooks(client, eventId, "rsvp.cancelled", Number(cancelled.id));
  const promoted = await promoteWaitlist(client, eventId, event.capacity);
  if (event.subs_require_parent) await leaveSubRsvps(client, eventId, userId);
  return promoted;
}

// Someone who is no longer in a program that requires it loses their places
// in its sub-RSVPs. Caller must hold FOR UPDATE on the parent event row;
// sub-RSVPs are then locked in id order, the same order everywhere.
async function leaveSubRsvps(
  client: Queryable,
  parentId: number,
  userId: number,
): Promise<void> {
  const subs = await q(client).many<LockedEvent & { id: string }>(sql`
    SELECT e.id, e.capacity, e.subs_require_parent FROM events e
    WHERE e.parent_id = ${parentId}
      AND EXISTS (
        SELECT 1 FROM rsvps r
        WHERE r.event_id = e.id AND r.user_id = ${userId} AND r.status <> 'cancelled')
    ORDER BY e.id
    FOR UPDATE OF e`);
  for (const sub of subs) {
    await cancelLocked(client, Number(sub.id), sub, userId);
  }
}

export async function cancelRsvp(
  eventId: number,
  userId: number,
): Promise<{ promoted: number[] }> {
  return withTx(async (client) => {
    const event = await q(client).maybe<LockedEvent>(sql`
      SELECT capacity, subs_require_parent FROM events
      WHERE id = ${eventId} FOR UPDATE`);
    if (!event) return { promoted: [] };
    const promoted = await cancelLocked(client, eventId, event, userId);
    return { promoted: promoted ?? [] };
  });
}

// Locks every event these people have a live place in. A program comes before
// its sub-RSVPs, as in createRsvp, and otherwise the order is always the same,
// so transactions that lock several events can't deadlock.
export async function lockLiveEvents(
  client: Queryable,
  userIds: number[],
): Promise<(LockedEvent & { id: string })[]> {
  return q(client).many<LockedEvent & { id: string }>(sql`
    SELECT e.id, e.capacity, e.subs_require_parent FROM events e
    WHERE EXISTS (
      SELECT 1 FROM rsvps r
      WHERE r.event_id = e.id AND r.user_id = ANY(${userIds}::bigint[])
        AND r.status <> 'cancelled')
    ORDER BY COALESCE(e.parent_id, e.id), e.parent_id NULLS FIRST, e.id
    FOR UPDATE OF e`);
}

// Gives up every place the person has, so the waitlists move.
export async function cancelAllRsvps(
  client: Queryable,
  userId: number,
): Promise<void> {
  for (const event of await lockLiveEvents(client, [userId])) {
    await cancelLocked(client, Number(event.id), event, userId);
  }
}

// Caller must hold FOR UPDATE on the event row.
export async function promoteWaitlist(
  client: Queryable,
  eventId: number,
  capacity: number | null,
): Promise<number[]> {
  const db = q(client);
  const counts = await db.one<{ confirmed: number; waitlisted: number }>(sql`
    SELECT count(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
           count(*) FILTER (WHERE status = 'waitlisted')::int AS waitlisted
    FROM rsvps WHERE event_id = ${eventId}`);
  const seats = promotionCount({
    capacity,
    confirmedCount: counts.confirmed,
    waitlistedCount: counts.waitlisted,
  });
  if (seats === 0) return [];

  const next = await db.many<{ id: string; user_id: string }>(sql`
    SELECT id, user_id FROM rsvps WHERE event_id = ${eventId} AND status = 'waitlisted'
    ORDER BY created_at, id LIMIT ${seats}`);
  await db.exec(sql`
    UPDATE rsvps SET status = 'confirmed', status_changed_at = now()
    WHERE id = ANY(${next.map((row) => row.id)}::bigint[])`);
  for (const row of next) {
    await enqueueNotices(client, "waitlist_promoted", Number(row.id));
    await queueWebhooks(client, eventId, "rsvp.promoted", Number(row.id));
  }
  return next.map((row) => Number(row.user_id));
}

// Confirms one waitlisted person, whatever their place in line, adding a spot
// when the event is full. Free seats fill on their own (promoteWaitlist).
// Returns false, changing nothing, unless the actor manages the event and the
// person is on its waitlist.
export async function letIn(
  actorId: number,
  eventId: number,
  rsvpId: number,
): Promise<boolean> {
  return withTx(async (client) => {
    const db = q(client);
    const event = await db.exec(sql`
      SELECT 1 FROM events
      WHERE id = ${eventId} AND cancelled_at IS NULL FOR UPDATE`);
    if (!event) return false;
    const confirmed = await db.exec(sql`
      UPDATE rsvps SET status = 'confirmed', status_changed_at = now()
      WHERE id = ${rsvpId} AND event_id = ${eventId} AND status = 'waitlisted'
        AND EXISTS (
          SELECT 1 FROM event_managers
          WHERE event_id = ${eventId} AND user_id = ${actorId})`);
    if (!confirmed) return false;
    // Never leave more confirmed than capacity: updateEvent would then refuse
    // every settings save.
    await db.exec(sql`
      UPDATE events SET capacity = c.confirmed
      FROM (SELECT count(*)::int AS confirmed FROM rsvps
            WHERE event_id = ${eventId} AND status = 'confirmed') c
      WHERE id = ${eventId} AND capacity < c.confirmed`);
    await enqueueNotices(client, "waitlist_promoted", rsvpId);
    await queueWebhooks(client, eventId, "rsvp.promoted", rsvpId);
    return true;
  });
}

export type RsvpSummary = {
  confirmedCount: number;
  waitlistedCount: number;
  myStatus: "confirmed" | "waitlisted" | null;
  // Only meaningful when myStatus is set.
  muted: boolean;
  // null when myStatus is.
  myAnswers: Answers | null;
};

export async function getRsvpSummary(
  eventId: number,
  userId: number | null,
): Promise<RsvpSummary> {
  const db = q();
  const counts = await db.one<{ confirmed: number; waitlisted: number }>(sql`
    SELECT count(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
           count(*) FILTER (WHERE status = 'waitlisted')::int AS waitlisted
    FROM rsvps WHERE event_id = ${eventId}`);

  let myStatus: RsvpSummary["myStatus"] = null;
  let muted = false;
  let myAnswers: RsvpSummary["myAnswers"] = null;
  if (userId !== null) {
    const mine = await db.maybe<{
      status: "confirmed" | "waitlisted";
      notifications_enabled: boolean;
      answers: Answers;
    }>(sql`
      SELECT status, notifications_enabled, answers FROM rsvps
      WHERE event_id = ${eventId} AND user_id = ${userId} AND status <> 'cancelled'`);
    myStatus = mine?.status ?? null;
    muted = mine ? !mine.notifications_enabled : false;
    myAnswers = mine?.answers ?? null;
  }

  return {
    confirmedCount: counts.confirmed,
    waitlistedCount: counts.waitlisted,
    myStatus,
    muted,
    myAnswers,
  };
}

// The person's live RSVP on each of these events. Events they haven't
// joined, or have left, are simply absent.
export async function getMyStatuses(
  eventIds: number[],
  userId: number,
): Promise<Map<number, "confirmed" | "waitlisted">> {
  const rows = await q().many<{
    event_id: string;
    status: "confirmed" | "waitlisted";
  }>(sql`
    SELECT event_id, status FROM rsvps
    WHERE user_id = ${userId} AND event_id = ANY(${eventIds}::bigint[])
      AND status <> 'cancelled'`);
  return new Map(rows.map((row) => [Number(row.event_id), row.status]));
}

export type MyRsvp = {
  slug: string;
  title: string;
  kind: EventKind;
  parentId: number | null;
  startsAt: Date | null;
  endsAt: Date | null;
  timezone: string;
  status: "confirmed" | "waitlisted";
  cancelled: boolean;
  // Set when the event sits under a YSWS.
  parentSlug: string | null;
};

// Every event the person is going to or waiting on, soonest first.
export async function listMyRsvps(userId: number): Promise<MyRsvp[]> {
  const rows = await q().many<{
    slug: string;
    title: string;
    kind: EventKind;
    parent_id: string | null;
    starts_at: Date | null;
    ends_at: Date | null;
    timezone: string;
    status: "confirmed" | "waitlisted";
    cancelled: boolean;
    parent_slug: string | null;
  }>(sql`
    SELECT e.slug, e.title, e.kind, e.parent_id, e.starts_at, e.ends_at,
           e.timezone, r.status,
           e.cancelled_at IS NOT NULL AS cancelled, p.slug AS parent_slug
    FROM rsvps r
    JOIN events e ON e.id = r.event_id
    LEFT JOIN events p ON p.id = e.parent_id
    WHERE r.user_id = ${userId} AND r.status <> 'cancelled'
    ORDER BY e.starts_at ASC NULLS LAST, e.id`);
  return rows.map((row) => ({
    slug: row.slug,
    title: row.title,
    kind: row.kind,
    parentId: row.parent_id === null ? null : Number(row.parent_id),
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    timezone: row.timezone,
    status: row.status,
    cancelled: row.cancelled,
    parentSlug: row.parent_slug,
  }));
}

// Mutes every DM for this one RSVP. Returns false when the person
// has no active RSVP for the event.
export async function setNotifications(
  eventId: number,
  userId: number,
  enabled: boolean,
): Promise<boolean> {
  const updated = await q().exec(sql`
    UPDATE rsvps SET notifications_enabled = ${enabled}
    WHERE event_id = ${eventId} AND user_id = ${userId} AND status <> 'cancelled'`);
  return updated === 1;
}

export type RsvpStatus = "confirmed" | "waitlisted" | "cancelled";

export type RsvpRecord = {
  id: number;
  status: RsvpStatus;
  createdAt: Date;
  statusChangedAt: Date;
  name: string | null;
  email: string | null;
  slackId: string | null;
  answers: Answers;
};

export type RsvpRecordRow = {
  id: string;
  status: RsvpStatus;
  created_at: Date;
  status_changed_at: Date;
  name: string | null;
  email: string | null;
  slack_id: string | null;
  answers: Answers;
};

export function toRecord(row: RsvpRecordRow): RsvpRecord {
  return {
    id: Number(row.id),
    status: row.status,
    createdAt: row.created_at,
    statusChangedAt: row.status_changed_at,
    name: row.name,
    email: row.email,
    slackId: row.slack_id,
    answers: row.answers,
  };
}

export async function getRsvpRecord(
  eventId: number,
  rsvpId: number,
  db: Queryable = getPool(),
): Promise<RsvpRecord | null> {
  const row = await q(db).maybe<RsvpRecordRow>(sql`
    SELECT r.id, r.status, r.created_at, r.status_changed_at, COALESCE(u.slack_name, u.name) AS name, u.email, u.slack_id, r.answers
    FROM rsvps r
    JOIN users u ON u.id = r.user_id
    WHERE r.id = ${rsvpId} AND r.event_id = ${eventId}`);
  return row ? toRecord(row) : null;
}

// The person's RSVP to this event: the live one if they have one, otherwise
// their latest cancelled one, otherwise null.
export async function findRsvpByPerson(
  eventId: number,
  person: { slackId: string } | { email: string },
): Promise<RsvpRecord | null> {
  const slackId = "slackId" in person ? person.slackId : null;
  const email = "email" in person ? person.email : null;
  const row = await q().maybe<RsvpRecordRow>(sql`
    SELECT r.id, r.status, r.created_at, r.status_changed_at, COALESCE(u.slack_name, u.name) AS name, u.email, u.slack_id, r.answers
    FROM rsvps r
    JOIN users u ON u.id = r.user_id
    WHERE r.event_id = ${eventId}
      AND (u.slack_id = ${slackId}::text OR lower(u.email) = lower(${email}::text))
    ORDER BY (r.status = 'cancelled'), r.id DESC
    LIMIT 1`);
  return row ? toRecord(row) : null;
}

// Oldest first by id, so a page boundary never skips or repeats a row.
export async function listRsvpsPage(
  eventId: number,
  opts: { status?: RsvpStatus; afterId?: number; limit: number },
): Promise<{ rsvps: RsvpRecord[]; nextAfterId: number | null }> {
  const status = opts.status ?? null;
  const rows = await q().many<RsvpRecordRow>(sql`
    SELECT r.id, r.status, r.created_at, r.status_changed_at, COALESCE(u.slack_name, u.name) AS name, u.email, u.slack_id, r.answers
    FROM rsvps r
    JOIN users u ON u.id = r.user_id
    WHERE r.event_id = ${eventId}
      AND r.id > ${opts.afterId ?? 0}
      AND (${status}::text IS NULL OR r.status = ${status})
    ORDER BY r.id
    LIMIT ${opts.limit + 1}`);
  const page = rows.slice(0, opts.limit).map(toRecord);
  return {
    rsvps: page,
    nextAfterId: rows.length > opts.limit ? page[page.length - 1].id : null,
  };
}

// For the API. Returns false when the event has no such RSVP, or the key can't
// change it: authorizeEvent's rules, checked again where the write happens.
// Cancelling an already cancelled RSVP succeeds and changes nothing.
export async function cancelRsvpById(
  keyId: number,
  eventId: number,
  rsvpId: number,
): Promise<boolean> {
  const row = await q().maybe<{ user_id: string }>(sql`
    SELECT r.user_id FROM rsvps r
    JOIN events e ON e.id = r.event_id
    WHERE r.id = ${rsvpId} AND r.event_id = ${eventId}
      AND EXISTS (
        SELECT 1 FROM api_keys k
        WHERE k.id = ${keyId} AND k.revoked_at IS NULL AND NOT k.read_only
          AND (k.event_id IN (e.id, e.parent_id)
               OR EXISTS (
                 SELECT 1 FROM event_managers m
                 WHERE m.event_id = e.id AND m.user_id = k.user_id)))`);
  if (!row) return false;
  await cancelRsvp(eventId, Number(row.user_id));
  return true;
}

// Cancels one person's RSVP for an organizer and tells them; a freed seat goes
// to the waitlist. Returns false, changing nothing, unless the actor manages the
// event and that very RSVP is still live. (cancelRsvpById goes by person, so
// an old id would cancel their newer RSVP.)
export async function removeGuest(
  actorId: number,
  eventId: number,
  rsvpId: number,
): Promise<boolean> {
  return withTx(async (client) => {
    const db = q(client);
    const event = await db.maybe<LockedEvent>(sql`
      SELECT capacity, subs_require_parent FROM events
      WHERE id = ${eventId} AND cancelled_at IS NULL FOR UPDATE`);
    if (!event) return false;
    const guest = await db.maybe<{ user_id: string }>(sql`
      SELECT user_id FROM rsvps
      WHERE id = ${rsvpId} AND event_id = ${eventId} AND status <> 'cancelled'
        AND EXISTS (
          SELECT 1 FROM event_managers
          WHERE event_id = ${eventId} AND user_id = ${actorId})`);
    if (!guest) return false;
    await cancelLocked(client, eventId, event, Number(guest.user_id));
    await enqueueNotices(client, "rsvp_removed", rsvpId);
    return true;
  });
}

// Site admins only: removes the row for good, unlike cancelling, which keeps
// it as history. A freed seat goes to the waitlist. Returns false when the
// event has no such RSVP or the actor isn't a site admin.
export async function deleteRsvp(
  actorId: number,
  eventId: number,
  rsvpId: number,
): Promise<boolean> {
  return withTx(async (client) => {
    const db = q(client);
    const actor = await db.maybe<{
      email: string | null;
      emailVerified: boolean;
    }>(sql`
      SELECT email, email_verified IS TRUE AS "emailVerified" FROM users
      WHERE id = ${actorId} AND banned_at IS NULL`);
    if (!actor || !isAdmin(actor)) return false;
    const event = await db.maybe<LockedEvent>(sql`
      SELECT capacity, subs_require_parent FROM events
      WHERE id = ${eventId} FOR UPDATE`);
    if (!event) return false;
    const deleted = await db.maybe<{ user_id: string }>(sql`
      DELETE FROM rsvps WHERE id = ${rsvpId} AND event_id = ${eventId}
      RETURNING user_id`);
    if (!deleted) return false;
    await promoteWaitlist(client, eventId, event.capacity);
    if (event.subs_require_parent) {
      await leaveSubRsvps(client, eventId, Number(deleted.user_id));
    }
    return true;
  });
}
