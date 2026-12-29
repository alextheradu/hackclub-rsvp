import { randomUUID } from "node:crypto";
import type { EventKind } from "@/lib/slug";
import { containsProfanity } from "@/lib/profanity";
import { hit } from "@/lib/ratelimit";
import { queueChannelInvites } from "@/lib/channel-invites";
import { q, sql, withTx, type Queryable } from "@/lib/db";
import { changedFields } from "@/lib/event-changes";
import { inviteOrganizers } from "@/lib/organizer-invite";
import { rsvpWindow } from "@/lib/rsvp-window";
import { promoteWaitlist } from "@/lib/rsvps";
import { parseEventKey, validateSlug } from "@/lib/slug";
import { parseQuestions, type Question } from "@/lib/questions";
import { parseTheme, type EventTheme } from "@/lib/theme";

export type NewOrg = {
  name: string;
  slug: string;
};

export type CreateOrgResult =
  | { ok: true; id: number }
  | { ok: false; reason: "name" | "format" | "reserved" | "taken" };

export type NewEvent = {
  orgId: number;
  // Makes this a sub-RSVP of that event, which must be a live top-level YSWS
  // in the same org.
  parentId?: number | null;
  slug: string;
  title: string;
  kind: EventKind;
  startsAt: Date | null;
  endsAt?: Date | null;
  timezone?: string;
  description?: string | null;
  capacity?: number | null;
  website?: string | null;
  onlineUrl?: string | null;
  locationDisplay?: string | null;
  requiresVerification?: boolean;
  rsvpsOpenAt?: Date | null;
  rsvpsCloseAt?: Date | null;
};

export type CreateEventResult =
  | { ok: true; id: number; slug: string }
  | {
      ok: false;
      reason:
        | "title"
        | "dates"
        | "format"
        | "reserved"
        | "taken"
        | "not_member"
        | "parent";
    };

export type OrgSummary = {
  id: number;
  name: string;
  slug: string;
};

export type PublicEvent = {
  id: number;
  orgId: number;
  // The program this is a sub-RSVP of, or null for a top-level event.
  parentId: number | null;
  slug: string;
  title: string;
  kind: EventKind;
  description: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  timezone: string;
  locationDisplay: string | null;
  onlineUrl: string | null;
  website: string | null;
  capacity: number | null;
  cancelled: boolean;
  // False while the event is a draft: only its organizers can see it.
  published: boolean;
  orgName: string;
  slackChannelId: string | null;
  requiresVerification: boolean;
  feedbackEnabled: boolean;
  // In the public list at /events. Means nothing on a sub-RSVP.
  listed: boolean;
  // When RSVPs open and close, if the organizer set it. See rsvp-window.ts.
  rsvpsOpenAt: Date | null;
  rsvpsCloseAt: Date | null;
  theme: EventTheme;
  questions: Question[];
  // Object key of the uploaded logo, if any. See src/lib/logo.ts.
  logoKey: string | null;
  // Object key of the uploaded font file, if any.
  fontKey: string | null;
  // The event's active custom domain, e.g. "rsvp.theirysws.org", if any.
  // For a sub-RSVP this is its program's domain.
  customHost: string | null;
  // Set on a program: its sub-RSVPs only take people who RSVPed to it.
  subsRequireParent: boolean;
  // For a sub-RSVP: the slug, title and logo of the program it is under.
  parentSlug: string | null;
  parentTitle: string | null;
  parentLogoKey: string | null;
};

export type EventSummary = {
  id: number;
  // The program this is a sub-RSVP of, or null for a top-level event.
  parentId: number | null;
  slug: string;
  title: string;
  kind: EventKind;
  startsAt: Date | null;
  endsAt: Date | null;
  timezone: string;
  orgName: string;
  cancelled: boolean;
  published: boolean;
  capacity: number | null;
  confirmedCount: number;
  waitlistedCount: number;
  parentSlug: string | null;
  parentTitle: string | null;
};

export async function createOrg(
  userId: number,
  org: NewOrg,
): Promise<CreateOrgResult> {
  const name = org.name.trim();
  if (!name) return { ok: false, reason: "name" };
  const slug = validateSlug(org.slug);
  if (!slug.ok) return slug;
  try {
    return await withTx(async (client) => {
      const db = q(client);
      const created = await db.one<{ id: string }>(sql`
        INSERT INTO orgs (name, slug) VALUES (${name}, ${org.slug}) RETURNING id`);
      const id = Number(created.id);
      await db.exec(sql`
        INSERT INTO org_members (org_id, user_id, role) VALUES (${id}, ${userId}, 'owner')`);
      await inviteOrganizers({ userId, db: client });
      return { ok: true as const, id };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      return { ok: false, reason: "taken" };
    }
    throw error;
  }
}

export async function createEvent(
  userId: number,
  event: NewEvent,
): Promise<CreateEventResult> {
  const title = event.title.trim();
  if (!title) return { ok: false, reason: "title" };
  if (event.endsAt && event.startsAt && event.endsAt <= event.startsAt) {
    return { ok: false, reason: "dates" };
  }
  const parentId = event.parentId ?? null;
  const slug = validateSlug(event.slug, parentId !== null);
  if (!slug.ok) return slug;
  try {
    return await withTx(async (client) => {
      const db = q(client);
      if (parentId === null) {
        const isMember = await db.exec(sql`
          SELECT 1 FROM org_members WHERE org_id = ${event.orgId} AND user_id = ${userId}`);
        if (!isMember) {
          return { ok: false as const, reason: "not_member" as const };
        }
      } else {
        // FOR SHARE: the parent can't be cancelled while this is added, or
        // the new sub-RSVP would be left out of that cancellation.
        const parent = await db.exec(sql`
          SELECT 1 FROM events
          WHERE id = ${parentId} AND org_id = ${event.orgId}
            AND parent_id IS NULL AND kind = 'ysws' AND cancelled_at IS NULL
          FOR SHARE`);
        if (!parent) return { ok: false as const, reason: "parent" as const };
        // Whoever runs the program, including someone added to just it.
        const runsParent = await db.exec(sql`
          SELECT 1 FROM event_managers WHERE event_id = ${parentId} AND user_id = ${userId}`);
        if (!runsParent) {
          return { ok: false as const, reason: "not_member" as const };
        }
      }
      const row = await db.one<{ id: string }>(sql`
        INSERT INTO events
          (org_id, parent_id, slug, title, description, kind, starts_at, ends_at,
           timezone, capacity, website, online_url, location_display,
           requires_verification, rsvps_open_at, rsvps_close_at)
        VALUES (${event.orgId}, ${parentId}, ${event.slug}, ${title}, ${event.description ?? null},
                ${event.kind}, ${event.startsAt}, ${event.endsAt ?? null},
                ${event.timezone ?? "UTC"}, ${event.capacity ?? null}, ${event.website ?? null},
                ${event.onlineUrl ?? null}, ${event.locationDisplay ?? null},
                ${event.requiresVerification ?? false}, ${event.rsvpsOpenAt ?? null},
                ${event.rsvpsCloseAt ?? null})
        RETURNING id`);
      return { ok: true as const, id: Number(row.id), slug: event.slug };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      return { ok: false, reason: "taken" };
    }
    throw error;
  }
}

type SummaryRow = {
  id: string;
  parent_id: string | null;
  slug: string;
  title: string;
  kind: EventKind;
  starts_at: Date | null;
  ends_at: Date | null;
  timezone: string;
  org_name: string;
  cancelled: boolean;
  published: boolean;
  capacity: number | null;
  confirmed: number;
  waitlisted: number;
  parent_slug: string | null;
  parent_title: string | null;
};

const toSummary = (row: SummaryRow): EventSummary => ({
  id: Number(row.id),
  parentId: row.parent_id === null ? null : Number(row.parent_id),
  slug: row.slug,
  title: row.title,
  kind: row.kind,
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  timezone: row.timezone,
  orgName: row.org_name,
  cancelled: row.cancelled,
  published: row.published,
  capacity: row.capacity,
  confirmedCount: row.confirmed,
  waitlistedCount: row.waitlisted,
  parentSlug: row.parent_slug,
  parentTitle: row.parent_title,
});

export async function listEventsForUser(
  userId: number,
): Promise<EventSummary[]> {
  const rows = await q().many<SummaryRow>(sql`
    SELECT e.id, e.parent_id, e.slug, e.title, e.kind, e.starts_at, e.ends_at, e.timezone, o.name AS org_name,
           e.cancelled_at IS NOT NULL AS cancelled,
           e.published_at IS NOT NULL AS published, e.capacity, c.confirmed, c.waitlisted,
           p.slug AS parent_slug, p.title AS parent_title
    FROM events e
    JOIN orgs o ON o.id = e.org_id
    LEFT JOIN events p ON p.id = e.parent_id
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE r.status = 'confirmed')::int AS confirmed,
             count(*) FILTER (WHERE r.status = 'waitlisted')::int AS waitlisted
      FROM rsvps r
      WHERE r.event_id = e.id
    ) c
    -- role 'admin' is a site admin who joined via the admin panel; those
    -- events aren't theirs, so they stay out of "Your events".
    WHERE EXISTS (
      SELECT 1 FROM event_managers m
      WHERE m.event_id = e.id AND m.user_id = ${userId} AND m.role <> 'admin')
    ORDER BY e.starts_at ASC, e.id ASC`);
  return rows.map(toSummary);
}

// Every sub-RSVP of an event, soonest first, ones with no date last. Drafts
// and cancelled ones are included: a public page must leave out anything
// whose published is false.
export async function listSubRsvps(parentId: number): Promise<EventSummary[]> {
  const rows = await q().many<SummaryRow>(sql`
    SELECT e.id, e.parent_id, e.slug, e.title, e.kind, e.starts_at, e.ends_at, e.timezone, o.name AS org_name,
           e.cancelled_at IS NOT NULL AS cancelled,
           e.published_at IS NOT NULL AS published, e.capacity, c.confirmed, c.waitlisted,
           p.slug AS parent_slug, p.title AS parent_title
    FROM events e
    JOIN orgs o ON o.id = e.org_id
    LEFT JOIN events p ON p.id = e.parent_id
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE r.status = 'confirmed')::int AS confirmed,
             count(*) FILTER (WHERE r.status = 'waitlisted')::int AS waitlisted
      FROM rsvps r
      WHERE r.event_id = e.id
    ) c
    WHERE e.parent_id = ${parentId}
    ORDER BY e.starts_at ASC, e.id ASC`);
  return rows.map(toSummary);
}

export type ListedEvent = Pick<
  PublicEvent,
  | "id"
  | "slug"
  | "title"
  | "kind"
  | "startsAt"
  | "endsAt"
  | "timezone"
  | "locationDisplay"
  | "orgName"
>;

// The public list: what organizers put there and people can still RSVP to.
// shortcut: reads every listed event, past ones too. Put the RSVP dates in the
// WHERE if there are ever thousands.
export async function listPublicEvents(
  now: Date = new Date(),
): Promise<ListedEvent[]> {
  const rows = await q().many<{
    id: string;
    slug: string;
    title: string;
    kind: EventKind;
    starts_at: Date | null;
    ends_at: Date | null;
    rsvps_open_at: Date | null;
    rsvps_close_at: Date | null;
    timezone: string;
    location_display: string | null;
    org_name: string;
  }>(sql`
    SELECT e.id, e.slug, e.title, e.kind, e.starts_at, e.ends_at, e.rsvps_open_at,
           e.rsvps_close_at, e.timezone, e.location_display, o.name AS org_name
    FROM events e
    JOIN orgs o ON o.id = e.org_id
    WHERE e.listed AND e.parent_id IS NULL
      AND e.published_at IS NOT NULL AND e.cancelled_at IS NULL
      -- Banning someone takes their events off the list. role 'admin' is a
      -- site admin who joined from the admin panel.
      AND EXISTS (
        SELECT 1 FROM event_managers m JOIN users u ON u.id = m.user_id
        WHERE m.event_id = e.id AND m.role <> 'admin' AND u.banned_at IS NULL)
    ORDER BY e.starts_at ASC, e.id ASC`);
  return rows
    .filter(
      (row) =>
        rsvpWindow(
          {
            kind: row.kind,
            parentId: null,
            startsAt: row.starts_at,
            endsAt: row.ends_at,
            rsvpsOpenAt: row.rsvps_open_at,
            rsvpsCloseAt: row.rsvps_close_at,
          },
          now,
        ) !== "closed",
    )
    .map((row) => ({
      id: Number(row.id),
      slug: row.slug,
      title: row.title,
      kind: row.kind,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      timezone: row.timezone,
      locationDisplay: row.location_display,
      orgName: row.org_name,
    }));
}

export async function listOrgsForUser(userId: number): Promise<OrgSummary[]> {
  const rows = await q().many<{ id: string; name: string; slug: string }>(sql`
    SELECT o.id, o.name, o.slug
    FROM orgs o
    JOIN org_members m ON m.org_id = o.id
    WHERE m.user_id = ${userId} AND m.role <> 'admin'
    ORDER BY lower(o.name), o.id`);
  return rows.map((row) => ({
    id: Number(row.id),
    name: row.name,
    slug: row.slug,
  }));
}

// A name is taken among top-level events, or with parentId among that
// program's sub-RSVPs: the two never clash with each other.
export async function isEventSlugTaken(
  slug: string,
  parentId: number | null = null,
): Promise<boolean> {
  return (
    (await q().exec(sql`
      SELECT 1 FROM events
      WHERE slug = ${slug} AND parent_id IS NOT DISTINCT FROM ${parentId}::bigint`)) !==
    0
  );
}

// Whether a sub-RSVP can be added under this event: createEvent's own rule.
export function canHaveSubRsvps(
  event: Pick<PublicEvent, "kind" | "parentSlug" | "cancelled">,
): boolean {
  return event.kind === "ysws" && !event.parentSlug && !event.cancelled;
}

// Drafts included: for the dashboard and anything else that checks membership.
// Public surfaces use getPublishedEventBySlug.
// With sub, returns the sub-RSVP of that name under the top-level event slug.
// Without it, only ever a top-level event, never a sub-RSVP of the same name.
export async function getEventBySlug(
  slug: string,
  sub: string | null = null,
): Promise<PublicEvent | null> {
  const row = await q().maybe<{
    id: string;
    org_id: string;
    parent_id: string | null;
    slug: string;
    title: string;
    kind: EventKind;
    description: string | null;
    starts_at: Date | null;
    ends_at: Date | null;
    timezone: string;
    location_display: string | null;
    online_url: string | null;
    website: string | null;
    capacity: number | null;
    cancelled: boolean;
    published: boolean;
    org_name: string;
    slack_channel_id: string | null;
    requires_verification: boolean;
    feedback_enabled: boolean;
    listed: boolean;
    rsvps_open_at: Date | null;
    rsvps_close_at: Date | null;
    theme: unknown;
    questions: unknown;
    logo_key: string | null;
    font_key: string | null;
    custom_host: string | null;
    subs_require_parent: boolean;
    parent_slug: string | null;
    parent_title: string | null;
    parent_logo_key: string | null;
  }>(sql`
    SELECT e.id, e.org_id, e.parent_id, e.slug, e.title, e.kind, e.description, e.starts_at, e.ends_at,
           e.timezone, e.location_display, e.online_url, e.website, e.capacity,
           e.cancelled_at IS NOT NULL AS cancelled,
           e.published_at IS NOT NULL AS published, o.name AS org_name,
           e.slack_channel_id, e.requires_verification, e.feedback_enabled, e.listed,
           e.rsvps_open_at, e.rsvps_close_at, e.theme, e.questions, e.logo_key, e.font_key, e.subs_require_parent,
           -- Same rule as lookupActiveHost: active and not past its expiry.
           -- At most one row, since an event has one live domain. A sub-RSVP
           -- has none of its own and is served from its program's.
           (SELECT d.host FROM custom_domains d
            WHERE d.event_id = COALESCE(e.parent_id, e.id) AND d.status = 'active'
              AND d.expires_at > now()) AS custom_host,
           p.slug AS parent_slug, p.title AS parent_title,
           p.logo_key AS parent_logo_key
    FROM events e
    JOIN orgs o ON o.id = e.org_id
    LEFT JOIN events p ON p.id = e.parent_id
    WHERE (${sub}::text IS NULL AND e.slug = ${slug} AND e.parent_id IS NULL)
       OR (e.slug = ${sub} AND p.slug = ${slug})`);
  if (!row) return null;
  return {
    id: Number(row.id),
    orgId: Number(row.org_id),
    parentId: row.parent_id === null ? null : Number(row.parent_id),
    slug: row.slug,
    title: row.title,
    kind: row.kind,
    description: row.description,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    timezone: row.timezone,
    locationDisplay: row.location_display,
    onlineUrl: row.online_url,
    website: row.website,
    capacity: row.capacity,
    cancelled: row.cancelled,
    published: row.published,
    orgName: row.org_name,
    slackChannelId: row.slack_channel_id,
    requiresVerification: row.requires_verification,
    feedbackEnabled: row.feedback_enabled,
    listed: row.listed,
    rsvpsOpenAt: row.rsvps_open_at,
    rsvpsCloseAt: row.rsvps_close_at,
    theme: parseTheme(row.theme),
    questions: parseQuestions(row.questions),
    logoKey: row.logo_key,
    fontKey: row.font_key,
    customHost: row.custom_host,
    subsRequireParent: row.subs_require_parent,
    parentSlug: row.parent_slug,
    parentTitle: row.parent_title,
    parentLogoKey: row.parent_logo_key,
  };
}

// By id, for Slack buttons and forms that carry one.
export async function getEventById(id: number): Promise<PublicEvent | null> {
  const row = await q().maybe<{ slug: string; parent_slug: string | null }>(sql`
    SELECT e.slug, p.slug AS parent_slug FROM events e
    LEFT JOIN events p ON p.id = e.parent_id
    WHERE e.id = ${id}`);
  if (!row) return null;
  return row.parent_slug
    ? getEventBySlug(row.parent_slug, row.slug)
    : getEventBySlug(row.slug);
}

// By dashboard key: "my-ysws", or "my-ysws.kickoff" for a sub-RSVP.
export async function getEventByKey(key: string): Promise<PublicEvent | null> {
  const parsed = parseEventKey(key);
  return parsed && getEventBySlug(parsed.slug, parsed.sub);
}

// For the settings only a top-level event has: its design and uploads,
// custom domain, API keys and webhooks. A sub-RSVP's key finds nothing.
export async function getTopLevelEventByKey(
  key: string,
): Promise<PublicEvent | null> {
  const event = await getEventByKey(key);
  return event?.parentSlug ? null : event;
}

// A draft doesn't exist as far as the public is concerned.
export async function getPublishedEventBySlug(
  slug: string,
  sub: string | null = null,
): Promise<PublicEvent | null> {
  const event = await getEventBySlug(slug, sub);
  if (!event?.published) return null;
  // A sub-RSVP is public only once its program is.
  if (sub !== null && !(await getEventBySlug(slug))?.published) return null;
  return event;
}

export type PublishEventResult =
  "ok" | "not_member" | "cancelled" | "already_published";

// One-way: there is no unpublish, since people may already have RSVPed.
export async function publishEvent(
  userId: number,
  eventId: number,
): Promise<PublishEventResult> {
  if (!(await canManageEvent(userId, eventId))) return "not_member";
  const event = await q().maybe<{ cancelled: boolean }>(sql`
    SELECT cancelled_at IS NOT NULL AS cancelled FROM events
    WHERE id = ${eventId}`);
  if (event?.cancelled) return "cancelled";
  const updated = await q().exec(sql`
    UPDATE events SET published_at = now()
    WHERE id = ${eventId} AND published_at IS NULL`);
  return updated > 0 ? "ok" : "already_published";
}

export async function canManageEvent(
  userId: number,
  eventId: number,
): Promise<boolean> {
  const rows = await q().exec(sql`
    SELECT 1 FROM event_managers
    WHERE event_id = ${eventId} AND user_id = ${userId}`);
  return rows > 0;
}

export const BROADCAST_MAX_LENGTH = 2000;
export const BROADCASTS_PER_DAY = 3;

export type BroadcastStatus = "confirmed" | "waitlisted";

// One option of a dropdown question on the event.
export type BroadcastAnswer = { questionId: string; answer: string };

export type BroadcastResult =
  | { ok: true; recipients: number }
  | {
      ok: false;
      reason:
        | "empty"
        | "too_long"
        | "profanity"
        | "not_member"
        | "cancelled"
        | "unknown_answer"
        | "rate_limited";
    };

// Queues the organizer's message to everyone with one of statuses. With
// answered, only to those of them who picked that option. The text rides in
// each job's payload, so there is no broadcasts table.
export async function queueBroadcast(
  userId: number,
  eventId: number,
  rawMessage: string,
  statuses: BroadcastStatus[] = ["confirmed", "waitlisted"],
  answered?: BroadcastAnswer,
): Promise<BroadcastResult> {
  const message = rawMessage.trim();
  if (!message) return { ok: false, reason: "empty" };
  if (message.length > BROADCAST_MAX_LENGTH)
    return { ok: false, reason: "too_long" };
  if (containsProfanity(message)) return { ok: false, reason: "profanity" };

  return withTx(async (client) => {
    const db = q(client);
    const event = await db.maybe<{
      cancelled_at: Date | null;
      questions: unknown;
    }>(sql`
      SELECT e.cancelled_at, e.questions FROM events e
      WHERE e.id = ${eventId} AND EXISTS (
        SELECT 1 FROM event_managers m
        WHERE m.event_id = e.id AND m.user_id = ${userId})
      FOR UPDATE OF e`);
    if (!event) return { ok: false as const, reason: "not_member" as const };
    if (event.cancelled_at !== null)
      return { ok: false as const, reason: "cancelled" as const };
    // Only dropdowns have options, so this refuses every other type too.
    if (
      answered &&
      !parseQuestions(event.questions).some(
        (question) =>
          question.id === answered.questionId &&
          question.options.includes(answered.answer),
      )
    )
      return { ok: false as const, reason: "unknown_answer" as const };
    // Per event, not per organizer, so co-organizers share the budget.
    if (
      !(
        await hit(
          `broadcast:event:${eventId}`,
          BROADCASTS_PER_DAY,
          86400,
          undefined,
          client,
        )
      ).allowed
    )
      return { ok: false as const, reason: "rate_limited" as const };

    const recipients = await db.exec(sql`
      INSERT INTO outbox (channel, kind, payload, dedupe_key)
      SELECT c.channel, 'event_broadcast',
             json_build_object('rsvpId', r.id, 'message', ${message}::text),
             'event_broadcast:' || ${randomUUID()}::text || ':' || c.channel || ':' || r.id
      FROM rsvps r
      CROSS JOIN (VALUES ('email'), ('slack')) AS c(channel)
      WHERE r.event_id = ${eventId} AND r.status = ANY(${statuses}::text[])
        AND (${answered?.questionId ?? null}::text IS NULL
          OR r.answers->>${answered?.questionId ?? null}::text = ${answered?.answer ?? null}::text)
      ORDER BY r.id, c.channel`);
    return { ok: true as const, recipients: recipients / 2 };
  });
}

export type CancelEventResult = "ok" | "not_member" | "already_cancelled";

// userId null is a site admin, who needs no membership.
// Cancelling a program cancels its sub-RSVPs with it.
export async function cancelEvent(
  userId: number | null,
  eventId: number,
): Promise<CancelEventResult> {
  return withTx(async (client) => {
    const db = q(client);
    const event = await db.maybe<{ cancelled_at: Date | null }>(sql`
      SELECT e.cancelled_at FROM events e
      WHERE e.id = ${eventId}
        AND (${userId}::bigint IS NULL OR EXISTS (
          SELECT 1 FROM event_managers m
          WHERE m.event_id = e.id AND m.user_id = ${userId}::bigint))
      FOR UPDATE`);
    if (!event) return "not_member";
    if (event.cancelled_at !== null) return "already_cancelled";
    // Sub-RSVPs that were already cancelled told their people back then.
    const cancelled = await db.many<{ id: string }>(sql`
      UPDATE events SET cancelled_at = now()
      WHERE id = ${eventId} OR (parent_id = ${eventId} AND cancelled_at IS NULL)
      RETURNING id`);
    // One notice per person where possible: someone in the program hears
    // about the program, not once more for each sub-RSVP they joined.
    await db.exec(sql`
      INSERT INTO outbox (channel, kind, payload, dedupe_key)
      SELECT c.channel, 'event_cancelled', json_build_object('rsvpId', r.id), c.key_prefix || r.id
      FROM rsvps r
      CROSS JOIN (VALUES ('email', 'event_cancelled_'), ('slack', 'slack:event_cancelled:'))
        AS c(channel, key_prefix)
      WHERE r.event_id = ANY(${cancelled.map((row) => row.id)}::bigint[])
        AND r.status IN ('confirmed', 'waitlisted')
        AND (r.event_id = ${eventId} OR NOT EXISTS (
          SELECT 1 FROM rsvps mine
          WHERE mine.event_id = ${eventId} AND mine.user_id = r.user_id
            AND mine.status IN ('confirmed', 'waitlisted')))
      ORDER BY r.id, c.channel
      ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`);
    return "ok";
  });
}

// Debounced: a notice nobody has picked up yet (attempts = 0) is pushed back
// instead of duplicated, so a burst of edits sends one message, rendered
// with the final details when it goes out.
// Returns false when today's limit kept the notice from going out.
async function queueChangeNotices(
  client: Queryable,
  eventId: number,
): Promise<boolean> {
  const db = q(client);
  const guests = await db.exec(sql`
    SELECT 1 FROM rsvps
    WHERE event_id = ${eventId} AND status IN ('confirmed', 'waitlisted') LIMIT 1`);
  if (!guests) return true;
  const waiting = await db.exec(sql`
    UPDATE outbox SET run_after = now() + ${CHANGE_NOTICE_DELAY}::interval
    WHERE kind = 'event_changed' AND status = 'pending' AND attempts = 0
      AND (payload->>'rsvpId')::bigint IN (
        SELECT id FROM rsvps WHERE event_id = ${eventId})`);
  // The notice quotes the event, so it can't be a way around the daily limit
  // on messages to attendees.
  if (
    !waiting &&
    !(
      await hit(
        `event-changed:${eventId}`,
        CHANGE_NOTICES_PER_DAY,
        86400,
        undefined,
        client,
      )
    ).allowed
  )
    return false;
  await db.exec(sql`
    INSERT INTO outbox (channel, kind, payload, dedupe_key, run_after)
    SELECT c.channel, 'event_changed', json_build_object('rsvpId', r.id),
           'event_changed:' || c.channel || ':' || r.id || ':' ||
             (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
           now() + ${CHANGE_NOTICE_DELAY}::interval
    FROM rsvps r
    CROSS JOIN (VALUES ('email'), ('slack')) AS c(channel)
    WHERE r.event_id = ${eventId} AND r.status IN ('confirmed', 'waitlisted')
      AND NOT EXISTS (
        SELECT 1 FROM outbox o
        WHERE o.kind = 'event_changed' AND o.status = 'pending'
          AND o.attempts = 0 AND o.channel = c.channel
          AND (o.payload->>'rsvpId')::bigint = r.id)
    ORDER BY r.id, c.channel
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`);
  return true;
}

const CHANGE_NOTICE_DELAY = "10 minutes";
const CHANGE_NOTICES_PER_DAY = 6;

export type EventChanges = {
  title: string;
  description: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  timezone: string;
  capacity: number | null;
  website: string | null;
  onlineUrl: string | null;
  locationDisplay: string | null;
  slackChannelId: string | null;
  // Left unchanged when omitted.
  requiresVerification?: boolean;
  feedbackEnabled?: boolean;
  listed?: boolean;
  subsRequireParent?: boolean;
  // null clears it.
  rsvpsOpenAt?: Date | null;
  rsvpsCloseAt?: Date | null;
};

export type UpdateEventResult =
  // unannounced: guests aren't told, since they heard of enough changes today.
  | { ok: true; promoted: number; invited: number; unannounced?: true }
  | { ok: false; reason: "title" | "dates" | "not_member" | "cancelled" }
  | { ok: false; reason: "capacity"; confirmedCount: number };

export async function updateEvent(
  userId: number,
  eventId: number,
  changes: EventChanges,
): Promise<UpdateEventResult> {
  const title = changes.title.trim();
  if (!title) return { ok: false, reason: "title" };
  if (
    changes.endsAt &&
    changes.startsAt &&
    changes.endsAt <= changes.startsAt
  ) {
    return { ok: false, reason: "dates" };
  }

  return withTx(async (client) => {
    const db = q(client);
    const event = await db.maybe<{
      cancelled_at: Date | null;
      starts_at: Date | null;
      ends_at: Date | null;
      timezone: string;
      location_display: string | null;
      online_url: string | null;
    }>(sql`
      SELECT e.cancelled_at, e.starts_at, e.ends_at, e.timezone,
             e.location_display, e.online_url
      FROM events e
      WHERE e.id = ${eventId} AND EXISTS (
        SELECT 1 FROM event_managers m
        WHERE m.event_id = e.id AND m.user_id = ${userId})
      FOR UPDATE OF e`);
    if (!event) return { ok: false as const, reason: "not_member" as const };
    if (event.cancelled_at !== null)
      return { ok: false as const, reason: "cancelled" as const };

    if (changes.capacity !== null) {
      const { confirmed } = await db.one<{ confirmed: number }>(sql`
        SELECT count(*)::int AS confirmed FROM rsvps
        WHERE event_id = ${eventId} AND status = 'confirmed'`);
      if (changes.capacity < confirmed) {
        return {
          ok: false as const,
          reason: "capacity" as const,
          confirmedCount: confirmed,
        };
      }
    }

    await db.exec(sql`
      UPDATE events SET
        title = ${title},
        description = ${changes.description},
        starts_at = ${changes.startsAt},
        ends_at = ${changes.endsAt},
        timezone = ${changes.timezone},
        capacity = ${changes.capacity},
        website = ${changes.website},
        online_url = ${changes.onlineUrl},
        location_display = ${changes.locationDisplay},
        slack_channel_id = ${changes.slackChannelId},
        requires_verification = COALESCE(${changes.requiresVerification ?? null}::boolean, requires_verification),
        feedback_enabled = COALESCE(${changes.feedbackEnabled ?? null}::boolean, feedback_enabled),
        listed = COALESCE(${changes.listed ?? null}::boolean, listed),
        subs_require_parent = COALESCE(${changes.subsRequireParent ?? null}::boolean, subs_require_parent),
        rsvps_open_at = CASE WHEN ${changes.rsvpsOpenAt !== undefined}::boolean
          THEN ${changes.rsvpsOpenAt ?? null}::timestamptz ELSE rsvps_open_at END,
        rsvps_close_at = CASE WHEN ${changes.rsvpsCloseAt !== undefined}::boolean
          THEN ${changes.rsvpsCloseAt ?? null}::timestamptz ELSE rsvps_close_at END
      WHERE id = ${eventId}`);

    const changed = changedFields(
      {
        startsAt: event.starts_at,
        endsAt: event.ends_at,
        timezone: event.timezone,
        locationDisplay: event.location_display,
        onlineUrl: event.online_url,
      },
      changes,
    );
    const told =
      changed.length === 0 || (await queueChangeNotices(client, eventId));

    // Promotions queue their own invites (to the new channel, since the row
    // is already updated), so backfill after promoting to avoid counting them.
    const promoted = await promoteWaitlist(client, eventId, changes.capacity);
    // Idempotent, so run it on every save: it backfills the whole roster when
    // a channel is first set or changed, and picks up anyone who has linked
    // Slack since.
    const invited =
      changes.slackChannelId !== null
        ? await queueChannelInvites(client, { eventId })
        : 0;
    return {
      ok: true as const,
      promoted: promoted.length,
      invited,
      ...(!told && { unannounced: true as const }),
    };
  });
}

export async function updateEventTheme(
  userId: number,
  eventId: number,
  theme: EventTheme,
): Promise<"ok" | "not_member"> {
  const rows = await q().exec(sql`
    UPDATE events e SET theme = ${JSON.stringify(theme)}::jsonb
    WHERE e.id = ${eventId} AND EXISTS (
      SELECT 1 FROM event_managers m
      WHERE m.event_id = e.id AND m.user_id = ${userId})`);
  return rows > 0 ? "ok" : "not_member";
}

export async function updateEventQuestions(
  userId: number,
  eventId: number,
  questions: Question[],
): Promise<"ok" | "not_member"> {
  const rows = await q().exec(sql`
    UPDATE events e SET questions = ${JSON.stringify(questions)}::jsonb
    WHERE e.id = ${eventId} AND EXISTS (
      SELECT 1 FROM event_managers m
      WHERE m.event_id = e.id AND m.user_id = ${userId})`);
  return rows > 0 ? "ok" : "not_member";
}

// For duplicating an event: the settings the New event form doesn't ask about.
// Uploaded logo and font files stay behind, so a custom font shows as Geist
// until one is uploaded to the copy.
export async function copySetup(
  userId: number,
  fromId: number,
  toId: number,
): Promise<"ok" | "not_member"> {
  const rows = await q().exec(sql`
    UPDATE events t SET
      theme = s.theme,
      questions = s.questions,
      requires_verification = s.requires_verification,
      feedback_enabled = s.feedback_enabled
    FROM events s
    WHERE s.id = ${fromId} AND t.id = ${toId}
      AND EXISTS (
        SELECT 1 FROM event_managers m
        WHERE m.event_id = s.id AND m.user_id = ${userId})
      AND EXISTS (
        SELECT 1 FROM event_managers m
        WHERE m.event_id = t.id AND m.user_id = ${userId})`);
  return rows > 0 ? "ok" : "not_member";
}
