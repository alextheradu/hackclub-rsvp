import { q, sql, withTx, type Queryable } from "@/lib/db";
import { canManageEvent } from "@/lib/events";
import { enqueue } from "@/lib/outbox";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";

export type OrganizerSource = "org" | "program" | "event";

export type Organizer = {
  userId: number;
  name: string | null;
  slackId: string | null;
  email: string;
  source: OrganizerSource;
};

export type PendingInvite = { id: number; email: string; createdAt: Date };

export async function listOrganizers(
  userId: number,
  eventId: number,
): Promise<{ organizers: Organizer[]; invites: PendingInvite[] } | null> {
  if (!(await canManageEvent(userId, eventId))) return null;
  // Site admins (role 'admin') joined from the admin panel and aren't listed.
  const people = await q().many<{
    id: string;
    name: string | null;
    slack_id: string | null;
    email: string;
    source: OrganizerSource;
  }>(sql`
    SELECT * FROM (
      SELECT DISTINCT ON (u.id) u.id, COALESCE(u.slack_name, u.name) AS name,
             u.slack_id, u.email, w.source, w.rank, w.joined
      FROM (
        SELECT m.user_id, 'org' AS source, 1 AS rank, m.created_at AS joined
        FROM events e JOIN org_members m ON m.org_id = e.org_id
        WHERE e.id = ${eventId} AND m.role = 'owner'
        UNION ALL
        SELECT o.user_id, 'program', 2, o.created_at
        FROM events e JOIN event_organizers o ON o.event_id = e.parent_id
        WHERE e.id = ${eventId}
        UNION ALL
        SELECT o.user_id, 'event', 3, o.created_at
        FROM event_organizers o
        WHERE o.event_id = ${eventId}
      ) w
      JOIN users u ON u.id = w.user_id
      ORDER BY u.id, w.rank
    ) people
    ORDER BY rank, joined, id`);
  const invites = await q().many<{
    id: string;
    email: string;
    created_at: Date;
  }>(sql`
    SELECT id, email, created_at FROM event_invites
    WHERE event_id = ${eventId}
    ORDER BY created_at, id`);
  return {
    organizers: people.map((p) => ({
      userId: Number(p.id),
      name: p.name,
      slackId: p.slack_id,
      email: p.email,
      source: p.source,
    })),
    invites: invites.map((i) => ({
      id: Number(i.id),
      email: i.email,
      createdAt: i.created_at,
    })),
  };
}

export type AddOrganizerResult =
  "added" | "invited" | "already" | "invalid" | "not_member" | "rate_limited";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// No dedupe key: queued in the same transaction as the access itself, so
// once per add, and someone removed and added again hears about it again. Only
// so often, though, for one event and for all: they never asked to be added.
async function queueAdded(
  db: Queryable,
  eventId: number,
  userId: number,
  addedBy: number | null,
): Promise<void> {
  for (const [key, limit] of [
    [`organizer-added:${eventId}:${userId}`, 2],
    [`organizer-added:${userId}`, 6],
  ] as const)
    if (!(await hit(key, limit, 86400, undefined, db)).allowed) return;

  for (const channel of ["email", "slack"] as const) {
    await enqueue(db, {
      channel,
      kind: "organizer_added",
      payload: { eventId, userId, addedBy },
    });
  }
}

async function refuseAdd(
  userId: number,
  eventId: number,
): Promise<"not_member" | "rate_limited" | null> {
  if (!(await canManageEvent(userId, eventId))) return "not_member";
  return (await hit(`add-organizer:user:${userId}`, 20, 3600)).allowed
    ? null
    : "rate_limited";
}

async function grant(
  eventId: number,
  targetUserId: number,
  addedBy: number,
): Promise<"added" | "already"> {
  // Through the org or the program already; a site admin (role 'admin')
  // who only joined to look after it still gets added for real.
  const manages = await q().exec(sql`
    SELECT 1 FROM event_managers
    WHERE event_id = ${eventId} AND user_id = ${targetUserId}
      AND role <> 'admin'`);
  if (manages) return "already";
  return withTx(async (client) => {
    const inserted = await q(client).exec(sql`
      INSERT INTO event_organizers (event_id, user_id, added_by)
      VALUES (${eventId}, ${targetUserId}, ${addedBy})
      ON CONFLICT (event_id, user_id) DO NOTHING`);
    if (!inserted) return "already" as const;
    // An unverified email may be someone else's, so its invite stays.
    await q(client).exec(sql`
      DELETE FROM event_invites i USING users u
      WHERE i.event_id = ${eventId} AND u.id = ${targetUserId}
        AND u.email_verified = true
        AND lower(i.email) = lower(trim(u.email))`);
    await queueAdded(client, eventId, targetUserId, addedBy);
    return "added" as const;
  });
}

// For a person already identified some other way than by email, like a pick
// in Slack.
export async function addOrganizerById(
  userId: number,
  eventId: number,
  targetUserId: number,
): Promise<"added" | "already" | "not_member" | "rate_limited"> {
  return (
    (await refuseAdd(userId, eventId)) ?? grant(eventId, targetUserId, userId)
  );
}

export async function addOrganizer(
  userId: number,
  eventId: number,
  rawEmail: string,
): Promise<AddOrganizerResult> {
  const refused = await refuseAdd(userId, eventId);
  if (refused) return refused;
  const email = rawEmail.trim();
  if (email.length > 254 || !EMAIL.test(email)) return "invalid";

  // Already on the list the organizer can see, so this gives nothing away.
  const manages = await q().exec(sql`
    SELECT 1 FROM event_managers m JOIN users u ON u.id = m.user_id
    WHERE m.event_id = ${eventId} AND m.role <> 'admin'
      AND u.email_verified = true AND lower(trim(u.email)) = lower(${email})`);
  if (manages) return "already";
  // Whoever is typing, and whatever happened to earlier invites.
  const address = email.toLowerCase();
  const mine = `invite-email:${userId}:${address}`;
  if (
    !(await hit(mine, 5, 86400)).allowed ||
    !(await hit(`invite-email:${address}`, 30, 86400)).allowed
  )
    return "rate_limited";

  // The same for every address. Adding people who have an account right away
  // would tell anyone who has one, and then show their name and Slack ID.
  try {
    return await withTx(async (client) => {
      const invite = await q(client).one<{ id: string }>(sql`
        INSERT INTO event_invites (event_id, email, invited_by)
        VALUES (${eventId}, ${email}, ${userId})
        RETURNING id`);
      await enqueue(client, {
        channel: "email",
        kind: "organizer_invited",
        payload: { inviteId: Number(invite.id) },
        dedupeKey: `organizer_invited:${invite.id}`,
      });
      return "invited" as const;
    });
  } catch (error) {
    // One pending invite per event and email, any case.
    if ((error as { code?: string }).code === "23505") return "already";
    throw error;
  }
}

// Only people added to this event; access through the org or the program
// is managed there. API keys, webhooks and invites they made for it or its
// sub-events go too, or they could still read the guest list or come back
// through an invite, except where they manage the event some other way.
export async function removeOrganizer(
  userId: number,
  eventId: number,
  targetUserId: number,
): Promise<"ok" | "not_member" | "not_found"> {
  if (!(await canManageEvent(userId, eventId))) return "not_member";
  return withTx(async (client) => {
    const db = q(client);
    // The lock createWebhook takes, so none is made meanwhile.
    await db.exec(sql`SELECT 1 FROM events WHERE id = ${eventId} FOR UPDATE`);
    const removed = await db.exec(sql`
      DELETE FROM event_organizers
      WHERE event_id = ${eventId} AND user_id = ${targetUserId}`);
    if (!removed) return "not_found" as const;
    const lost = (
      await db.many<{ id: string }>(sql`
        SELECT e.id FROM events e
        WHERE (e.id = ${eventId} OR e.parent_id = ${eventId})
          AND NOT EXISTS (
            SELECT 1 FROM event_managers m
            WHERE m.event_id = e.id AND m.user_id = ${targetUserId})`)
    ).map((event) => event.id);
    await db.exec(sql`
      UPDATE api_keys SET revoked_at = now()
      WHERE event_id = ANY(${lost}::bigint[]) AND created_by = ${targetUserId}
        AND revoked_at IS NULL`);
    await db.exec(sql`
      UPDATE webhook_endpoints SET revoked_at = now()
      WHERE event_id = ANY(${lost}::bigint[]) AND created_by = ${targetUserId}
        AND revoked_at IS NULL`);
    await db.exec(sql`
      DELETE FROM event_invites
      WHERE event_id = ANY(${lost}::bigint[]) AND invited_by = ${targetUserId}`);
    return "ok" as const;
  });
}

export async function cancelInvite(
  userId: number,
  eventId: number,
  inviteId: number,
): Promise<"ok" | "not_member" | "not_found"> {
  if (!(await canManageEvent(userId, eventId))) return "not_member";
  const deleted = await q().exec(sql`
    DELETE FROM event_invites WHERE id = ${inviteId} AND event_id = ${eventId}`);
  return deleted ? "ok" : "not_found";
}

// On sign-in, or on opening the dashboard: every invite to this person's
// verified email becomes access, if whoever sent it still runs the event.
// One statement, so the invites can't be taken without the access landing.
// An invite to an event they already run is just cleared, not counted.
export async function acceptInvites(userId: number): Promise<number[]> {
  return withTx(async (client) => {
    const joined = await q(client).many<{
      event_id: string;
      added_by: string | null;
    }>(sql`
    WITH taken AS (
      DELETE FROM event_invites i
      USING users u
      WHERE u.id = ${userId}
        AND u.email_verified = true AND u.banned_at IS NULL
        AND lower(i.email) = lower(trim(u.email))
      RETURNING i.event_id, i.invited_by
    )
    INSERT INTO event_organizers (event_id, user_id, added_by)
    SELECT t.event_id, ${userId}, t.invited_by
    FROM taken t
    WHERE (t.invited_by IS NULL OR EXISTS (
        SELECT 1 FROM event_managers m
        WHERE m.event_id = t.event_id AND m.user_id = t.invited_by))
      AND NOT EXISTS (
      SELECT 1 FROM event_managers m
      WHERE m.event_id = t.event_id AND m.user_id = ${userId}
        AND m.role <> 'admin')
    ON CONFLICT (event_id, user_id) DO NOTHING
    RETURNING event_id, added_by`);
    for (const row of joined) {
      await queueAdded(
        client,
        Number(row.event_id),
        userId,
        row.added_by === null ? null : Number(row.added_by),
      );
    }
    return joined.map((row) => Number(row.event_id));
  });
}

export type OrganizerState = { error: string | null; done: string | null };

// What the dashboard says after an add; email is as the organizer typed it.
export function addOrganizerMessage(
  result: AddOrganizerResult,
  // Who, as the organizer named them: the email typed, or a name.
  email: string,
): OrganizerState {
  const error = (message: string) => ({ error: message, done: null });
  switch (result) {
    case "added":
      return { error: null, done: `Added ${email}.` };
    case "invited":
      return {
        error: null,
        done: `Invited ${email}. They join when they open the dashboard signed in with it.`,
      };
    case "already":
      return error("They're already an organizer or invited.");
    case "invalid":
      return error("That doesn't look like an email address.");
    case "not_member":
      return error("You can't edit an event you don't organize.");
    case "rate_limited":
      return error(RATE_LIMIT_MESSAGE);
  }
}

export function removeMessage(
  result: "ok" | "not_member" | "not_found",
  kind: "organizer" | "invite",
): OrganizerState {
  if (result === "ok") {
    return {
      error: null,
      done: kind === "organizer" ? "Removed." : "Invite cancelled.",
    };
  }
  const error =
    result === "not_member"
      ? "You can't edit an event you don't organize."
      : kind === "organizer"
        ? "Only people added to this event can be removed here."
        : "That invite is already gone.";
  return { error, done: null };
}
