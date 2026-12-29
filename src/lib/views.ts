import { createHmac } from "node:crypto";
import { q, sql } from "@/lib/db";

const BOT =
  /bot|crawl|spider|slurp|preview|unfurl|facebookexternalhit|whatsapp|embed|monitor|headless|lighthouse|curl|wget|python|node|axios|go-http|okhttp|java\//i;

export function isBot(userAgent: string | null): boolean {
  return !userAgent || BOT.test(userAgent);
}

// The UTC day a view is counted under.
export function viewDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

// Stands in for a visitor for one day. Keyed with the server's secret and
// the day, so it can't be turned back into an IP address, and tomorrow the
// same person gets a different one.
export function visitorKey(
  ip: string,
  userAgent: string,
  day: string,
  secret: string,
): string {
  return createHmac("sha256", secret)
    .update(`${day}\n${ip}\n${userAgent}`)
    .digest("base64url")
    .slice(0, 22);
}

export function parseRef(value: unknown): string | null {
  return typeof value === "string" && /^[a-z0-9_-]{1,32}$/i.test(value)
    ? value.toLowerCase()
    : null;
}

export function refQuery(ref: string | null): string {
  return ref ? `?ref=${ref}` : "";
}

// shortcut: rows are kept forever, one per visitor per day. Roll old days up
// into a per-day count if this table ever gets big.
export async function recordView(
  eventId: number,
  day: string,
  visitor: string,
  ref: string | null = null,
): Promise<void> {
  await q().exec(sql`
    INSERT INTO event_views (event_id, day, visitor, ref)
    VALUES (${eventId}, ${day}, ${visitor}, ${ref})
    ON CONFLICT DO NOTHING`);
}

export type ViewStats = {
  // Visitors summed over days: someone who comes back tomorrow counts again.
  visitors: number;
  visitorsThisWeek: number;
  // Live RSVPs made since the first counted view, to compare with visitors.
  rsvpsSinceFirstView: number;
  // People who RSVPed and then left.
  droppedOut: number;
};

export async function getViewStats(
  eventId: number,
  now: Date = new Date(),
): Promise<ViewStats> {
  const row = await q().one<{
    visitors: number;
    week: number;
    rsvps: number;
    dropped: number;
  }>(sql`
    SELECT
      (SELECT count(*)::int FROM event_views WHERE event_id = ${eventId}) AS visitors,
      (SELECT count(*)::int FROM event_views
        WHERE event_id = ${eventId} AND day > ${viewDay(now)}::date - 7) AS week,
      (SELECT count(*)::int FROM rsvps
        WHERE event_id = ${eventId} AND status <> 'cancelled'
          AND created_at >= (SELECT min(day)::timestamp AT TIME ZONE 'UTC'
                             FROM event_views WHERE event_id = ${eventId})) AS rsvps,
      (SELECT count(*)::int FROM rsvps
        WHERE event_id = ${eventId} AND status = 'cancelled') AS dropped`);
  return {
    visitors: row.visitors,
    visitorsThisWeek: row.week,
    rsvpsSinceFirstView: row.rsvps,
    droppedOut: row.dropped,
  };
}

export type Source = { ref: string; visitors: number; rsvps: number };

// The top ten only: anyone can make up a tag.
export async function getSources(eventId: number): Promise<Source[]> {
  return q().many<Source>(sql`
    SELECT ref, count(*) FILTER (WHERE viewed)::int AS visitors,
           count(*) FILTER (WHERE NOT viewed)::int AS rsvps
    FROM (
      SELECT ref, true AS viewed FROM event_views WHERE event_id = ${eventId}
      UNION ALL
      SELECT ref, false FROM rsvps
      WHERE event_id = ${eventId} AND status <> 'cancelled') AS tagged
    WHERE ref IS NOT NULL
    GROUP BY ref
    ORDER BY rsvps DESC, visitors DESC, ref
    LIMIT 10`);
}

// Percent of visitors who RSVPed, or null when the two can't be compared:
// nobody visited yet, or RSVPs came in without a page view (the API, the
// Slack button).
export function rsvpRate(rsvps: number, visitors: number): number | null {
  if (visitors === 0 || rsvps > visitors) return null;
  return Math.round((rsvps / visitors) * 100);
}
