import { q, sql } from "@/lib/db";

export const FEEDBACK_COMMENT_MAX = 1000;

export type SaveFeedbackResult =
  | { ok: true }
  | { ok: false; reason: "rating" | "too_long" | "not_found" | "disabled" };

// Only confirmed attendees of an event with feedback turned on can answer.
export async function saveFeedback(
  rsvpId: number,
  rating: number,
  rawComment: string | null,
): Promise<SaveFeedbackResult> {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5)
    return { ok: false, reason: "rating" };
  const comment = rawComment?.trim() || null;
  if (comment && comment.length > FEEDBACK_COMMENT_MAX)
    return { ok: false, reason: "too_long" };

  const db = q();
  const rsvp = await db.maybe<{ feedback_enabled: boolean }>(sql`
    SELECT e.feedback_enabled FROM rsvps r
    JOIN events e ON e.id = r.event_id
    WHERE r.id = ${rsvpId} AND r.status = 'confirmed'`);
  if (!rsvp) return { ok: false, reason: "not_found" };
  if (!rsvp.feedback_enabled) return { ok: false, reason: "disabled" };

  await db.exec(sql`
    INSERT INTO feedback (rsvp_id, rating, comment)
    VALUES (${rsvpId}, ${rating}, ${comment})
    ON CONFLICT (rsvp_id) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, updated_at = now()`);
  return { ok: true };
}

export type FeedbackContext = {
  eventTitle: string;
  orgName: string;
  // False when the RSVP is no longer confirmed; the page then refuses.
  confirmed: boolean;
  enabled: boolean;
  rating: number | null;
  comment: string | null;
};

export async function getFeedbackContext(
  rsvpId: number,
): Promise<FeedbackContext | null> {
  const row = await q().maybe<{
    title: string;
    org_name: string;
    status: string;
    feedback_enabled: boolean;
    rating: number | null;
    comment: string | null;
  }>(sql`
    SELECT e.title, o.name AS org_name, r.status, e.feedback_enabled,
           f.rating, f.comment
    FROM rsvps r
    JOIN events e ON e.id = r.event_id
    JOIN orgs o ON o.id = e.org_id
    LEFT JOIN feedback f ON f.rsvp_id = r.id
    WHERE r.id = ${rsvpId}`);
  if (!row) return null;
  return {
    eventTitle: row.title,
    orgName: row.org_name,
    confirmed: row.status === "confirmed",
    enabled: row.feedback_enabled,
    rating: row.rating,
    comment: row.comment,
  };
}

export type FeedbackSummary = {
  count: number;
  // One decimal place; null when nobody has answered.
  average: number | null;
  latest: {
    rsvpId: number;
    rating: number;
    comment: string;
    name: string | null;
    email: string | null;
    at: Date;
  }[];
};

// For the organizer dashboard; the caller has already checked access.
export async function getFeedbackSummary(
  eventId: number,
  limit = 5,
): Promise<FeedbackSummary> {
  const db = q();
  const totals = await db.one<{ count: number; average: number | null }>(sql`
    SELECT count(*)::int AS count, round(avg(f.rating), 1)::float8 AS average
    FROM feedback f JOIN rsvps r ON r.id = f.rsvp_id
    WHERE r.event_id = ${eventId}`);
  const rows = await db.many<{
    rsvp_id: string;
    rating: number;
    comment: string;
    name: string | null;
    email: string | null;
    updated_at: Date;
  }>(sql`
    SELECT f.rsvp_id, f.rating, f.comment, COALESCE(u.slack_name, u.name) AS name, u.email, f.updated_at
    FROM feedback f
    JOIN rsvps r ON r.id = f.rsvp_id
    JOIN users u ON u.id = r.user_id
    WHERE r.event_id = ${eventId} AND f.comment IS NOT NULL
    ORDER BY f.updated_at DESC
    LIMIT ${limit}`);
  return {
    count: totals.count,
    average: totals.average,
    latest: rows.map((row) => ({
      rsvpId: Number(row.rsvp_id),
      rating: row.rating,
      comment: row.comment,
      name: row.name,
      email: row.email,
      at: row.updated_at,
    })),
  };
}
