import { parseEventChanges } from "@/lib/event-form";
import {
  canManageEvent,
  updateEvent,
  type PublicEvent,
  type UpdateEventResult,
} from "@/lib/events";
import { q, sql } from "@/lib/db";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import { slackApi } from "@/lib/slack";
import {
  CHANNEL_CHECK_MESSAGES,
  checkSlackChannel,
  type ChannelApi,
} from "@/lib/slack-channel";

export type UpdateFromValuesResult =
  { ok: true; saved: string } | { ok: false; error: string; field?: string };

const UPDATE_ERROR_FIELD: Partial<
  Record<Extract<UpdateEventResult, { ok: false }>["reason"], string>
> = {
  title: "title",
  dates: "endsLocal",
  capacity: "capacity",
};

function updateError(
  result: Extract<UpdateEventResult, { ok: false }>,
): string {
  switch (result.reason) {
    case "title":
      return "Give the event a title.";
    case "dates":
      return "The event has to end after it starts.";
    case "not_member":
      return "You can't edit an event you don't organize.";
    case "cancelled":
      return "Cancelled events can't be edited.";
    case "capacity":
      return `${result.confirmedCount} people are already going, so capacity can't be lower than ${result.confirmedCount}.`;
  }
}

// Why this organizer can't have the event's guests invited to the channel, or
// null when they can.
export async function channelError(
  userId: number,
  channelId: string,
  api: ChannelApi = slackApi,
): Promise<string | null> {
  const user = await q().maybe<{ slack_id: string | null }>(sql`
    SELECT slack_id FROM users WHERE id = ${userId}`);
  const check = await checkSlackChannel(channelId, api, user?.slack_id ?? null);
  return check === "ok" ? null : CHANNEL_CHECK_MESSAGES[check];
}

// Shared by the dashboard's settings form and the Slack edit form, so both
// run the same checks. saved is the note to show once the changes are in.
export async function updateEventFromValues(
  userId: number,
  event: Pick<PublicEvent, "id" | "kind" | "slackChannelId">,
  values: Record<string, string>,
): Promise<UpdateFromValuesResult> {
  const fail = (error: string, field?: string): UpdateFromValuesResult => ({
    ok: false,
    error,
    field,
  });

  if (!(await hit(`update-event:user:${userId}`, 30, 60)).allowed) {
    return fail(RATE_LIMIT_MESSAGE);
  }
  // First: the checks below compare with saved dates, and someone else's draft
  // has to look the same as no event at all.
  if (!(await canManageEvent(userId, event.id))) return fail("Event not found.");

  const parsed = parseEventChanges(values, event.kind);
  if (!parsed.ok) return fail(parsed.error, parsed.field);

  const channelId = parsed.changes.slackChannelId;
  if (channelId && channelId !== event.slackChannelId) {
    const error = await channelError(userId, channelId);
    if (error) return fail(error, "slackChannel");
  }

  const result = await updateEvent(userId, event.id, parsed.changes);
  if (!result.ok)
    return fail(updateError(result), UPDATE_ERROR_FIELD[result.reason]);

  const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
  const notes = ["Saved."];
  if (result.unannounced)
    notes.push(
      "Guests got too many change notices today, so this one wasn't sent. Send them a message if it matters.",
    );
  if (result.promoted > 0)
    notes.push(
      `${people(result.promoted)} moved off the waitlist and got an email.`,
    );
  if (result.invited > 0)
    notes.push(`Inviting ${people(result.invited)} to the Slack channel.`);
  return { ok: true, saved: notes.join(" ") };
}
