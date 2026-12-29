import {
  BROADCAST_MAX_LENGTH,
  BROADCASTS_PER_DAY,
  queueBroadcast,
  type BroadcastAnswer,
  type BroadcastResult,
  type BroadcastStatus,
} from "@/lib/events";
import { PROFANITY_MESSAGE } from "@/lib/profanity";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";

export type BroadcastFromFormResult =
  { ok: true; done: string } | { ok: false; error: string };

const BROADCAST_MESSAGES: Record<
  Extract<BroadcastResult, { ok: false }>["reason"],
  string
> = {
  empty: "Write a message first.",
  too_long: `Keep it under ${BROADCAST_MAX_LENGTH} characters.`,
  profanity: PROFANITY_MESSAGE,
  not_member: "Event not found.",
  cancelled: "This event is cancelled.",
  unknown_answer:
    "That question or answer isn't on this event any more. Reload and pick again.",
  rate_limited: `You can send ${BROADCASTS_PER_DAY} messages per event per day. Try again tomorrow.`,
};

// Shared by the dashboard's broadcast form and the Slack message form.
// done is the note to show once the messages are queued. statuses left out is
// everyone going or waitlisted; answered left out is any answer.
export async function broadcastToAttendees(
  userId: number,
  eventId: number,
  message: string,
  statuses?: BroadcastStatus[],
  answered?: BroadcastAnswer,
): Promise<BroadcastFromFormResult> {
  if (!(await hit(`broadcast:user:${userId}`, 10, 60)).allowed) {
    return { ok: false, error: RATE_LIMIT_MESSAGE };
  }
  const result = await queueBroadcast(
    userId,
    eventId,
    message,
    statuses,
    answered,
  );
  if (!result.ok)
    return { ok: false, error: BROADCAST_MESSAGES[result.reason] };
  const n = result.recipients;
  return {
    ok: true,
    done:
      n === 0
        ? statuses || answered
          ? "Nobody is in that group, so nothing was sent."
          : "Nobody has RSVPed yet, so nothing was sent."
        : `Sending to ${n} ${n === 1 ? "person" : "people"}.`,
  };
}
