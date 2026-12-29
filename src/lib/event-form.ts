import {
  isValidTimeZone,
  parseLocalDateTime,
  toLocalDateTime,
} from "@/lib/datetime";
import type { EventChanges, PublicEvent } from "@/lib/events";
import { containsProfanity, PROFANITY_MESSAGE } from "@/lib/profanity";
import { parseSlackChannel } from "@/lib/slack-channel";
import type { EventKind } from "@/lib/slug";
import { parseOptionalHttpUrl } from "@/lib/url";

export type EventFormValues = Record<string, string>;

export type EventField =
  | "title"
  | "startsLocal"
  | "endsLocal"
  | "timezone"
  | "capacity"
  | "website"
  | "onlineUrl"
  | "slackChannel"
  | "description"
  | "locationDisplay"
  | "rsvpsOpenLocal"
  | "rsvpsCloseLocal";

export type ParsedEventChanges =
  | { ok: true; changes: EventChanges }
  | { ok: false; error: string; field: EventField };

export function eventFormValues(event: PublicEvent): EventFormValues {
  return {
    title: event.title,
    startsLocal: event.startsAt
      ? toLocalDateTime(event.startsAt, event.timezone)
      : "",
    endsLocal: event.endsAt
      ? toLocalDateTime(event.endsAt, event.timezone)
      : "",
    timezone: event.timezone,
    capacity: event.capacity === null ? "" : String(event.capacity),
    website: event.website ?? "",
    onlineUrl: event.onlineUrl ?? "",
    locationDisplay: event.locationDisplay ?? "",
    description: event.description ?? "",
    slackChannel: event.slackChannelId ?? "",
    requiresVerification: event.requiresVerification ? "on" : "",
    feedbackEnabled: event.feedbackEnabled ? "on" : "",
    listed: event.listed ? "on" : "",
    subsRequireParent: event.subsRequireParent ? "on" : "",
    rsvpsOpenLocal: event.rsvpsOpenAt
      ? toLocalDateTime(event.rsvpsOpenAt, event.timezone)
      : "",
    rsvpsCloseLocal: event.rsvpsCloseAt
      ? toLocalDateTime(event.rsvpsCloseAt, event.timezone)
      : "",
  };
}

// The dashboard splits an event's settings over several small forms. Each
// sends only its own fields and lists them in "fields"; everything else keeps
// its saved value. A listed field the browser left out is an unchecked
// checkbox, so it becomes "".
export function mergeEventForm(
  saved: EventFormValues,
  sent: EventFormValues,
): EventFormValues {
  const owned = (sent.fields ?? "").split(",").filter(Boolean);
  return {
    ...saved,
    ...Object.fromEntries(owned.map((name) => [name, ""])),
    ...sent,
  };
}

// The same limits as the form's fields, for callers that aren't the form.
const MAX_LENGTH = {
  title: 120,
  description: 4000,
  locationDisplay: 160,
} as const;

export function parseEventChanges(
  values: EventFormValues,
  kind: EventKind,
): ParsedEventChanges {
  const get = (name: string) => (values[name] ?? "").trim();
  const fail = (field: EventField, error: string): ParsedEventChanges => ({
    ok: false,
    error,
    field,
  });

  // One line: it goes into email subjects and texts to people who don't know
  // the organizer.
  const title = get("title").replace(/\s+/g, " ");
  if (!title) return fail("title", "Give the event a title.");

  for (const field of ["title", "description", "locationDisplay"] as const) {
    // A browser counts a line break as one character but sends two.
    const max = MAX_LENGTH[field];
    if (get(field).replace(/\r\n/g, "\n").length > max)
      return fail(field, `Keep it to ${max} characters.`);
    if (containsProfanity(get(field))) return fail(field, PROFANITY_MESSAGE);
  }

  const timezone = get("timezone") || "UTC";
  if (!isValidTimeZone(timezone))
    return fail("timezone", "Pick a real timezone, like America/New_York.");
  // Draft YSWS programs often have no start date yet; IRL events need one.
  let startsAt: Date | null = null;
  if (get("startsLocal") || kind === "irl") {
    startsAt = parseLocalDateTime(get("startsLocal"), timezone);
    if (!startsAt)
      return fail(
        "startsLocal",
        "Check the start time. It is missing, invalid, or does not exist in that timezone.",
      );
  }

  let endsAt: Date | null = null;
  if (get("endsLocal")) {
    endsAt = parseLocalDateTime(get("endsLocal"), timezone);
    if (!endsAt)
      return fail(
        "endsLocal",
        "Check the end time. It is invalid or does not exist in that timezone.",
      );
    if (startsAt && endsAt <= startsAt)
      return fail("endsLocal", "The event has to end after it starts.");
  }

  const openLocal = get("rsvpsOpenLocal");
  const rsvpsOpenAt = openLocal
    ? parseLocalDateTime(openLocal, timezone)
    : null;
  if (openLocal && !rsvpsOpenAt)
    return fail("rsvpsOpenLocal", "Check when RSVPs open. It isn't valid.");
  const closeLocal = get("rsvpsCloseLocal");
  const rsvpsCloseAt = closeLocal
    ? parseLocalDateTime(closeLocal, timezone)
    : null;
  if (closeLocal && !rsvpsCloseAt)
    return fail("rsvpsCloseLocal", "Check when RSVPs close. It isn't valid.");
  if (rsvpsOpenAt && rsvpsCloseAt && rsvpsCloseAt <= rsvpsOpenAt)
    return fail("rsvpsCloseLocal", "RSVPs have to close after they open.");
  // An in-person event with no other limit closes when it starts.
  const last = endsAt ?? (kind === "irl" && !rsvpsCloseAt ? startsAt : null);
  if (rsvpsOpenAt && last && rsvpsOpenAt >= last)
    return fail(
      "rsvpsOpenLocal",
      "RSVPs have to open before the event is over.",
    );

  let capacity: number | null = null;
  if (get("capacity")) {
    capacity = Number(get("capacity"));
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100000) {
      return fail(
        "capacity",
        "Capacity must be a whole number of 1 or more, or left empty.",
      );
    }
  }

  const website = parseOptionalHttpUrl(get("website"));
  const onlineUrl = parseOptionalHttpUrl(get("onlineUrl"));
  if (!website.ok) return fail("website", "Enter a link, like example.com");
  if (!onlineUrl.ok) return fail("onlineUrl", "Enter a link, like example.com");

  const channel = parseSlackChannel(get("slackChannel"));
  if (!channel.ok)
    return fail(
      "slackChannel",
      "Paste a Slack channel link or a channel ID like C0123ABCD.",
    );

  return {
    ok: true,
    changes: {
      title,
      description: get("description") || null,
      startsAt,
      endsAt,
      timezone,
      capacity,
      website: kind === "ysws" ? website.url : null,
      onlineUrl: kind === "irl" ? onlineUrl.url : null,
      locationDisplay: kind === "irl" ? get("locationDisplay") || null : null,
      slackChannelId: channel.channelId,
      requiresVerification: get("requiresVerification") === "on",
      feedbackEnabled: get("feedbackEnabled") === "on",
      listed: get("listed") === "on",
      // Only a YSWS has sub-RSVPs; an IRL event's form has no such box.
      subsRequireParent:
        kind === "ysws" ? get("subsRequireParent") === "on" : undefined,
      rsvpsOpenAt,
      rsvpsCloseAt,
    },
  };
}
