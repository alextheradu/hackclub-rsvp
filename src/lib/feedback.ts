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
