import { q, sql } from "@/lib/db";
import {
  FEEDBACK_COMMENT_MAX,
  getFeedbackContext,
  saveFeedback,
  type FeedbackContext,
} from "@/lib/feedback";
import { slackApi } from "@/lib/slack";

export const FEEDBACK_CALLBACK_ID = "feedback";

const LABELS = ["1 · Bad", "2 · Meh", "3 · Okay", "4 · Good", "5 · Great"];

export type SlackFeedbackDeps = {
  slackApi: (method: string, body: Record<string, unknown>) => Promise<unknown>;
};

const REAL: SlackFeedbackDeps = { slackApi };

// The button and the submitted view both carry the RSVP id, so each step
// re-checks that the Slack user clicking is the one who RSVPed.
async function ownedRsvp(
  rawId: unknown,
  slackUserId: string,
): Promise<number | null> {
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const row = await q().maybe<{ id: string }>(sql`
    SELECT r.id FROM rsvps r JOIN users u ON u.id = r.user_id
    WHERE r.id = ${id} AND u.slack_id = ${slackUserId}`);
  return row ? id : null;
}

function plain(text: string) {
  return { type: "plain_text", text, emoji: true };
}

function notice(text: string) {
  return {
    type: "modal",
    title: plain("Feedback"),
    close: plain("Close"),
    blocks: [{ type: "section", text: plain(text) }],
  };
}

export function feedbackView(rsvpId: number, ctx: FeedbackContext) {
  const options = LABELS.map((label, i) => ({
    text: plain(label),
    value: String(i + 1),
  }));
  return {
    type: "modal",
    callback_id: FEEDBACK_CALLBACK_ID,
    private_metadata: String(rsvpId),
    title: plain("Feedback"),
    submit: plain("Send"),
    close: plain("Cancel"),
    blocks: [
      // plain_text, so an event title can't inject Slack formatting.
      { type: "section", text: plain(`How was ${ctx.eventTitle}?`) },
      {
        type: "input",
        block_id: "rating",
        label: plain("Rating"),
        element: {
          type: "static_select",
          action_id: "value",
          placeholder: plain("Pick 1 to 5"),
          options,
          ...(ctx.rating ? { initial_option: options[ctx.rating - 1] } : {}),
        },
      },
      {
        type: "input",
        block_id: "comment",
        optional: true,
        label: plain("Anything else?"),
        element: {
          type: "plain_text_input",
          action_id: "value",
          multiline: true,
          max_length: FEEDBACK_COMMENT_MAX,
          ...(ctx.comment ? { initial_value: ctx.comment } : {}),
        },
      },
    ],
  };
}

export async function openFeedbackModal(
  slackUserId: string,
  rawRsvpId: unknown,
  triggerId: string,
  deps: SlackFeedbackDeps = REAL,
): Promise<void> {
  const rsvpId = await ownedRsvp(rawRsvpId, slackUserId);
  const ctx = rsvpId === null ? null : await getFeedbackContext(rsvpId);
  let view;
  if (rsvpId === null || !ctx || !ctx.confirmed)
    view = notice("This feedback request isn't valid anymore.");
  else if (!ctx.enabled)
    view = notice("The organizers closed feedback for this event.");
  else view = feedbackView(rsvpId, ctx);
  await deps.slackApi("views.open", { trigger_id: triggerId, view });
}

type ViewState = {
  private_metadata?: string;
  state?: {
    values?: Record<
      string,
      Record<string, { selected_option?: { value?: string }; value?: string }>
    >;
  };
};

// Returns field errors for Slack to show in the modal, or null to close it.
export async function submitFeedbackView(
  slackUserId: string,
  view: ViewState,
): Promise<Record<string, string> | null> {
  const rsvpId = await ownedRsvp(view.private_metadata, slackUserId);
  if (rsvpId === null)
    return { rating: "This feedback request isn't valid anymore." };

  const values = view.state?.values ?? {};
  const result = await saveFeedback(
    rsvpId,
    Number(values.rating?.value?.selected_option?.value),
    values.comment?.value?.value ?? null,
  );
  if (result.ok) return null;
  switch (result.reason) {
    case "too_long":
      return {
        comment: `Keep it under ${FEEDBACK_COMMENT_MAX} characters.`,
      };
    case "rating":
      return { rating: "Pick a rating from 1 to 5." };
    case "disabled":
      return { rating: "The organizers closed feedback for this event." };
    case "not_found":
      return { rating: "This feedback request isn't valid anymore." };
  }
}
