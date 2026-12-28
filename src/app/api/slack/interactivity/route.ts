import { after } from "next/server";
import { readText } from "@/lib/body";
import {
  replyEphemeral,
  rsvpFromSlack,
  submitRsvpView,
  type InteractionPayload,
} from "@/lib/slack-links";
import {
  FEEDBACK_CALLBACK_ID,
  openFeedbackModal,
  submitFeedbackView,
} from "@/lib/slack-feedback";
import {
  CREATE_EVENT_CALLBACK_ID,
  EDIT_EVENT_CALLBACK_ID,
  MESSAGE_CALLBACK_ID,
  openCreateEventModal,
  openEditEventModal,
  openMessageModal,
  openOrganizersModal,
  ORGANIZERS_CALLBACK_ID,
  submitCreateEventView,
  submitEditEventView,
  submitMessageView,
  submitOrganizersView,
} from "@/lib/slack-event-forms";
import {
  handleHomeAction,
  HOME_CANCEL_ACTION,
  HOME_EDIT_ACTION,
  HOME_MESSAGE_ACTION,
  HOME_NEW_ACTION,
  HOME_ORGANIZERS_ACTION,
  HOME_PUBLISH_ACTION,
  notice,
  publishHome,
} from "@/lib/slack-home";
import { FEEDBACK_ACTION_ID } from "@/lib/slack-sender";
import { RSVP_CALLBACK_ID } from "@/lib/slack-rsvp-form";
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

// Slack waits 3 seconds for a form's answer, so Home is redrawn after it.
function redrawHome(slackUserId: string): void {
  after(async () => {
    try {
      await publishHome(slackUserId);
    } catch (error) {
      console.error("slack home failed:", errorMessage(error));
    }
  });
}

// A trigger_id is good for 3 seconds from the click, which after() fits.
function openForm(name: string, open: () => Promise<void>): Response {
  after(async () => {
    try {
      await open();
    } catch (error) {
      console.error(`slack ${name} form failed:`, errorMessage(error));
    }
  });
  return new Response(null, { status: 200 });
}

export async function POST(request: Request) {
  // Read before the signature can be checked, so only so much of it.
  const body = await readText(request, 1024 * 1024);
  if (body === null || !verifySlackRequest(request, body)) {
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

  if (
    payload.type === "view_submission" &&
    payload.view?.callback_id === RSVP_CALLBACK_ID &&
    slackUserId
  ) {
    const result = await submitRsvpView(slackUserId, payload.view);
    return "errors" in result
      ? Response.json({ response_action: "errors", errors: result.errors })
      : Response.json({ response_action: "update", view: result.view });
  }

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

  if (
    payload.type === "view_submission" &&
    payload.view?.callback_id === CREATE_EVENT_CALLBACK_ID &&
    slackUserId
  ) {
    const errors = await submitCreateEventView(slackUserId, payload.view);
    if (errors) return Response.json({ response_action: "errors", errors });
    redrawHome(slackUserId);
    return new Response(null, { status: 200 });
  }

  // A plain "Saved." just closes the form; a longer note, like people moving
  // off the waitlist, replaces it so the organizer sees it.
  if (
    payload.type === "view_submission" &&
    payload.view?.callback_id === EDIT_EVENT_CALLBACK_ID &&
    slackUserId
  ) {
    const result = await submitEditEventView(slackUserId, payload.view);
    if (!result.ok)
      return Response.json({
        response_action: "errors",
        errors: result.errors,
      });
    redrawHome(slackUserId);
    return result.saved === "Saved."
      ? new Response(null, { status: 200 })
      : Response.json({
          response_action: "update",
          view: notice(result.saved),
        });
  }

  const edit = payload.actions?.find((a) => a.action_id === HOME_EDIT_ACTION);
  if (
    payload.type === "block_actions" &&
    edit &&
    slackUserId &&
    payload.trigger_id
  ) {
    const triggerId = payload.trigger_id;
    return openForm("edit", () =>
      openEditEventModal(slackUserId, edit.value, triggerId),
    );
  }

  if (
    payload.type === "view_submission" &&
    payload.view?.callback_id === MESSAGE_CALLBACK_ID &&
    slackUserId
  ) {
    const result = await submitMessageView(slackUserId, payload.view);
    return result.ok
      ? Response.json({ response_action: "update", view: notice(result.done) })
      : Response.json({ response_action: "errors", errors: result.errors });
  }

  const message = payload.actions?.find(
    (a) => a.action_id === HOME_MESSAGE_ACTION,
  );
  if (
    payload.type === "block_actions" &&
    message &&
    slackUserId &&
    payload.trigger_id
  ) {
    const triggerId = payload.trigger_id;
    return openForm("message", () =>
      openMessageModal(slackUserId, message.value, triggerId),
    );
  }

  if (
    payload.type === "view_submission" &&
    payload.view?.callback_id === ORGANIZERS_CALLBACK_ID &&
    slackUserId
  ) {
    const result = await submitOrganizersView(slackUserId, payload.view);
    return result.ok
      ? Response.json({ response_action: "update", view: notice(result.done) })
      : Response.json({ response_action: "errors", errors: result.errors });
  }

  const organizers = payload.actions?.find(
    (a) => a.action_id === HOME_ORGANIZERS_ACTION,
  );
  if (
    payload.type === "block_actions" &&
    organizers &&
    slackUserId &&
    payload.trigger_id
  ) {
    const triggerId = payload.trigger_id;
    return openForm("organizers", () =>
      openOrganizersModal(slackUserId, organizers.value, triggerId),
    );
  }

  const newPage = payload.actions?.find((a) => a.action_id === HOME_NEW_ACTION);
  if (
    payload.type === "block_actions" &&
    newPage &&
    slackUserId &&
    payload.trigger_id
  ) {
    const triggerId = payload.trigger_id;
    return openForm("create", () =>
      openCreateEventModal(slackUserId, triggerId),
    );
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
        const text = await rsvpFromSlack(
          slackUserId,
          action.value,
          payload.trigger_id,
        );
        if (text) await replyEphemeral(payload, text);
      } catch (error) {
        console.error("slack rsvp failed:", errorMessage(error));
      }
    });
  }

  return new Response(null, { status: 200 });
}
