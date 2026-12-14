"use server";

import { saveFeedback, type SaveFeedbackResult } from "@/lib/feedback";
import { verifyFeedbackToken } from "@/lib/feedback-token";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";

export type FeedbackFormState = { error: string | null; saved: boolean };

const MESSAGES: Record<
  Extract<SaveFeedbackResult, { ok: false }>["reason"],
  string
> = {
  rating: "Pick a rating from 1 to 5.",
  too_long: "Keep the comment under 1000 characters.",
  not_found: "This feedback link isn't valid anymore.",
  disabled: "The organizers closed feedback for this event.",
};

export async function submitFeedbackAction(
  token: string,
  _prev: FeedbackFormState,
  formData: FormData,
): Promise<FeedbackFormState> {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  const rsvpId = verifyFeedbackToken(token, secret);
  if (rsvpId === null)
    return { error: "This feedback link has expired.", saved: false };
  if (!(await hit(`feedback:rsvp:${rsvpId}`, 10, 60)).allowed)
    return { error: RATE_LIMIT_MESSAGE, saved: false };

  const comment = formData.get("comment");
  const result = await saveFeedback(
    rsvpId,
    Number(formData.get("rating")),
    typeof comment === "string" ? comment : null,
  );
  if (!result.ok) return { error: MESSAGES[result.reason], saved: false };
  return { error: null, saved: true };
}
