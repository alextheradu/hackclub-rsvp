import { after } from "next/server";
import {
  replyEphemeral,
  rsvpFromSlack,
  type InteractionPayload,
} from "@/lib/slack-links";
import {
  FEEDBACK_CALLBACK_ID,
  openFeedbackModal,
  submitFeedbackView,
} from "@/lib/slack-feedback";
import {
  CREATE_EVENT_CALLBACK_ID,
  openCreateEventModal,
  submitCreateEventView,
} from "@/lib/slack-event-forms";
import {
  handleHomeAction,
  HOME_CANCEL_ACTION,
  HOME_NEW_ACTION,
  HOME_PUBLISH_ACTION,
  publishHome,
} from "@/lib/slack-home";
import { FEEDBACK_ACTION_ID } from "@/lib/slack-sender";
import { verifySlackRequest } from "@/lib/slack-verify";

type BlockActions = InteractionPayload & {
  type?: string;
  trigger_id?: string;
  actions?: { action_id?: string; value?: unknown }[];
  view?: Parameters<typeof submitFeedbackView>[1] & { callback_id?: string };
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

export async function POST(request: Request) {
  const body = await request.text();
  if (!verifySlackRequest(request, body)) {
    return new Response("Unauthorized", { status: 401 });
  }

  let payload: BlockActions;
  try {
    const raw = new URLSearchParams(body).get("payload");
    if (!raw) throw new Error("missing payload");
    payload = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  const slackUserId = payload.user?.id;

  // Slack shows the returned errors in the modal; an empty 200 closes it.
  if (
    payload.type === "view_submission" &&
    payload.view?.callback_id === FEEDBACK_CALLBACK_ID &&
    slackUserId
  ) {
    const errors = await submitFeedbackView(slackUserId, payload.view);
    return errors
      ? Response.json({ response_action: "errors", errors })
      : new Response(null, { status: 200 });
  }

  // Slack waits 3 seconds for this answer, so Home is redrawn after it.
  if (
    payload.type === "view_submission" &&
    payload.view?.callback_id === CREATE_EVENT_CALLBACK_ID &&
    slackUserId
  ) {
    const errors = await submitCreateEventView(slackUserId, payload.view);
    if (errors) return Response.json({ response_action: "errors", errors });
    after(async () => {
      try {
        await publishHome(slackUserId);
      } catch (error) {
        console.error("slack home failed:", errorMessage(error));
      }
    });
    return new Response(null, { status: 200 });
  }

  const newPage = payload.actions?.find((a) => a.action_id === HOME_NEW_ACTION);
  if (
    payload.type === "block_actions" &&
    newPage &&
    slackUserId &&
    payload.trigger_id
  ) {
    const triggerId = payload.trigger_id;
    after(async () => {
      try {
        await openCreateEventModal(slackUserId, triggerId);
      } catch (error) {
        console.error("slack create form failed:", errorMessage(error));
      }
    });
    return new Response(null, { status: 200 });
  }

  const feedback = payload.actions?.find(
    (a) => a.action_id === FEEDBACK_ACTION_ID,
  );
  // The trigger_id is good for 3 seconds from the click, which after() fits.
  if (
    payload.type === "block_actions" &&
    feedback &&
    slackUserId &&
    payload.trigger_id
  ) {
    const triggerId = payload.trigger_id;
    after(async () => {
      try {
        await openFeedbackModal(slackUserId, feedback.value, triggerId);
      } catch (error) {
        console.error("slack feedback modal failed:", errorMessage(error));
      }
    });
    return new Response(null, { status: 200 });
  }

  const home = payload.actions?.find(
    (a) =>
      a.action_id === HOME_PUBLISH_ACTION || a.action_id === HOME_CANCEL_ACTION,
  );
  if (payload.type === "block_actions" && home?.action_id && slackUserId) {
    const actionId = home.action_id;
    const triggerId = payload.trigger_id;
    after(async () => {
      try {
        await handleHomeAction(slackUserId, actionId, home.value, triggerId);
      } catch (error) {
        console.error("slack home action failed:", errorMessage(error));
      }
    });
    return new Response(null, { status: 200 });
  }

  const action = payload.actions?.find((a) => a.action_id === "rsvp");
  // Slack wants a 200 within 3 seconds; RSVP and reply after responding.
  if (payload.type === "block_actions" && action && slackUserId) {
    after(async () => {
      try {
        const text = await rsvpFromSlack(slackUserId, action.value);
        await replyEphemeral(payload, text);
      } catch (error) {
        console.error("slack rsvp failed:", errorMessage(error));
      }
    });
  }

  return new Response(null, { status: 200 });
}
