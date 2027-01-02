import { q, sql } from "@/lib/db";
import type { EventKind } from "@/lib/slug";
import { toRecord, type RsvpRecord, type RsvpRecordRow } from "@/lib/rsvps";

// The webhook types that change someone's status, so both ways of hearing
// about an RSVP use the same words.
export type ChangeType = "rsvp.created" | "rsvp.promoted" | "rsvp.cancelled";
export type RsvpChange = { type: ChangeType; rsvp: RsvpRecord };

// "<microseconds>_<rsvp id>": the last change a caller has seen. Microseconds,
// because Postgres keeps them and a JS Date would round them off, which could
// repeat or skip a row at a page boundary.
const CURSOR = /^(0|[1-9]\d{0,15})_(0|[1-9]\d{0,15})$/;
const START = "0_0";

export function isChangeCursor(value: string): boolean {
  return CURSOR.test(value);
}

// Each RSVP's latest status change, oldest first. An RSVP has one row, so
// someone who joins and leaves between two calls shows up once, as cancelled.
// Someone who comes back gets a new RSVP, and so a change of its own.
export async function listRsvpChanges(
  eventId: number,
  opts: { cursor: string | null; limit: number },
): Promise<{ changes: RsvpChange[]; nextCursor: string; hasMore: boolean }> {
  const cursor = opts.cursor ?? START;
  const [, afterMicros, afterId] = CURSOR.exec(cursor) ?? [];

  // status_changed_at is when a transaction began, not when it committed, so
  // one still running can commit a change older than ones already visible. A
  // cursor past it would skip it for good. So stop short of the oldest one
  // running, in its own query, before the rows are read.
  const { before } = await q().one<{ before: string }>(sql`
    SELECT LEAST(now(), min(xact_start))::text AS before
    FROM pg_stat_activity
    WHERE datname = current_database() AND backend_type = 'client backend'
      AND pid <> pg_backend_pid()`);

  const rows = await q().many<RsvpRecordRow & { micros: string }>(sql`
    SELECT c.* FROM (
      SELECT r.id, r.status, r.created_at, r.status_changed_at,
             COALESCE(u.slack_name, u.name) AS name, u.email, u.slack_id, r.answers,
             (extract(epoch FROM r.status_changed_at) * 1000000)::bigint AS micros
      FROM rsvps r
      JOIN users u ON u.id = r.user_id
      WHERE r.event_id = ${eventId} AND r.status_changed_at < ${before}::timestamptz
    ) c
    WHERE (c.micros, c.id) > (${afterMicros}::bigint, ${afterId}::bigint)
    ORDER BY c.micros, c.id
    LIMIT ${opts.limit + 1}`);

  const page = rows.slice(0, opts.limit);
  const last = page.at(-1);
  return {
    changes: page.map((row) => ({
      type: changeType(row),
      rsvp: toRecord(row),
    })),
    // Unchanged when nothing is new, so callers can always save it.
    nextCursor: last ? `${last.micros}_${last.id}` : cursor,
    hasMore: rows.length > opts.limit,
  };
}

export type PublicChange = {
  id: number;
  type: ChangeType;
  status: RsvpRecordRow["status"];
  at: Date;
  event: {
    kind: EventKind;
    slug: string;
    title: string;
    parentSlug: string | null;
    customHost: string | null;
  };
};

// The newest changes first, for the public RSS feeds: one event's, or those of
// every event in the public list (listPublicEvents' rule, or the feed would
// give away the ones organizers left off it). Anyone can read those, so this
// never selects who it was. A sub-event is public only once its program is,
// and is listed when its program is.
export async function latestPublicChanges(
  limit: number,
  eventId: number | null,
): Promise<PublicChange[]> {
  const rows = await q().many<
    ChangeRow & {
      id: string;
      kind: EventKind;
      slug: string;
      title: string;
      parent_slug: string | null;
      custom_host: string | null;
    }
  >(sql`
    SELECT r.id, r.status, r.created_at, r.status_changed_at,
           e.kind, e.slug, e.title, p.slug AS parent_slug,
           (SELECT d.host FROM custom_domains d
            WHERE d.event_id = COALESCE(e.parent_id, e.id) AND d.status = 'active'
              AND d.expires_at > now()) AS custom_host
    FROM rsvps r
    JOIN events e ON e.id = r.event_id
    LEFT JOIN events p ON p.id = e.parent_id
    WHERE e.published_at IS NOT NULL
      AND (e.parent_id IS NULL OR p.published_at IS NOT NULL)
      AND (e.id = ${eventId}::bigint OR (${eventId}::bigint IS NULL
        AND COALESCE(p.listed, e.listed)
        AND EXISTS (
          SELECT 1 FROM event_managers m JOIN users u ON u.id = m.user_id
          WHERE m.event_id = COALESCE(e.parent_id, e.id) AND m.role <> 'admin'
            AND u.banned_at IS NULL)))
    ORDER BY r.status_changed_at DESC, r.id DESC
    LIMIT ${limit}`);
  return rows.map((row) => ({
    id: Number(row.id),
    type: changeType(row),
    status: row.status,
    at: row.status_changed_at,
    event: {
      kind: row.kind,
      slug: row.slug,
      title: row.title,
      parentSlug: row.parent_slug,
      customHost: row.custom_host,
    },
  }));
}

type ChangeRow = Pick<
  RsvpRecordRow,
  "status" | "created_at" | "status_changed_at"
>;

function changeType(row: ChangeRow): ChangeType {
  if (row.status === "cancelled") return "rsvp.cancelled";
  // Both columns default to now(), so they only differ once the status moves,
  // and a live RSVP only ever moves from waitlisted to confirmed.
  return row.created_at.getTime() === row.status_changed_at.getTime()
    ? "rsvp.created"
    : "rsvp.promoted";
}
