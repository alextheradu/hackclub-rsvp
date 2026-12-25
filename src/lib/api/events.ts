import { apiError, json, rateLimited, serializeEvent } from "@/lib/api/http";
import { apiField, parseEventInput, toFormTime } from "@/lib/api/event-input";
import { rootDomain } from "@/lib/domain";
import { createEventFromValues } from "@/lib/event-create";
import { eventFormValues } from "@/lib/event-form";
import { updateEventFromValues } from "@/lib/event-update";
import {
  getEventById,
  getEventByKey,
  listOrgsForUser,
  listSubRsvps,
  type EventSummary,
  type PublicEvent,
} from "@/lib/events";
import { RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import { getRsvpSummary } from "@/lib/rsvps";
import { eventKey, eventUrl, subRsvpUrl } from "@/lib/slug";

// The body of every response about one event. drafts: also list sub-events
// that aren't published, which only the event's organizers may see.
export async function eventBody(event: PublicEvent, { drafts = false } = {}) {
  const summary = await getRsvpSummary(event.id, null);
  // A program lists its sub-events; key is each one's {slug} in the API.
  const subs =
    event.kind === "ysws" && event.parentId === null
      ? (await listSubRsvps(event.id)).filter((sub) => drafts || sub.published)
      : [];
  return {
    event: {
      ...serializeEvent(event, summary),
      sub_events: subs.map((sub) => ({
        key: eventKey({ slug: sub.slug, parentSlug: event.slug }),
        slug: sub.slug,
        title: sub.title,
        starts_at: sub.startsAt?.toISOString() ?? null,
        ends_at: sub.endsAt?.toISOString() ?? null,
        cancelled: sub.cancelled,
        published: sub.published,
        url: subRsvpUrl(event, sub, rootDomain()),
      })),
    },
  };
}

export function serializeEventSummary(event: EventSummary) {
  return {
    key: eventKey(event),
    title: event.title,
    kind: event.kind,
    organizer: event.orgName,
    published: event.published,
    cancelled: event.cancelled,
    starts_at: event.startsAt?.toISOString() ?? null,
    ends_at: event.endsAt?.toISOString() ?? null,
    timezone: event.timezone,
    capacity: event.capacity,
    confirmed_count: event.confirmedCount,
    waitlisted_count: event.waitlistedCount,
    url: eventUrl(event, rootDomain()),
  };
}

function invalidEvent(message: string, field?: string): Response {
  if (message === RATE_LIMIT_MESSAGE) return rateLimited();
  return json(
    { error: { code: "invalid_event", message, ...(field && { field }) } },
    422,
  );
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

const NOT_JSON = () =>
  apiError(400, "invalid_request", "The body must be JSON.");

export async function createEventFromApi(
  request: Request,
  user: { id: number; name: string | null; email: string },
): Promise<Response> {
  const body = await readJson(request);
  if (body === undefined) return NOT_JSON();
  const input = parseEventInput(body, { kind: null, timezone: "UTC" });
  if (!input.ok) return invalidEvent(input.message, input.field);
  const { values } = input;

  // A sub-event always goes under its program's organization.
  if (!values.parent) {
    const orgs = await listOrgsForUser(user.id);
    const org = values.organizer
      ? orgs.find(({ slug }) => slug === values.organizer)
      : orgs.length === 1
        ? orgs[0]
        : undefined;
    if (!org && (orgs.length > 0 || values.organizer)) {
      return invalidEvent(
        orgs.length > 0
          ? `Set organizer to one of: ${orgs.map(({ slug, name }) => `${slug} (${name})`).join(", ")}.`
          : "You have no organization yet. Leave organizer out and one is made for you.",
        "organizer",
      );
    }
    if (org) values.org = String(org.id);
  }

  const created = await createEventFromValues(user, values);
  if (!created.ok) {
    // This limit is per clock hour, not per minute like the others.
    return created.error === RATE_LIMIT_MESSAGE
      ? rateLimited(3600 - (Math.floor(Date.now() / 1000) % 3600))
      : invalidEvent(created.error, apiField(created.field));
  }

  const event = await getEventByKey(created.key);
  if (!event) throw new Error("event vanished after create");
  return json(await eventBody(event, { drafts: true }), 201);
}

// Saves only what was sent; everything else keeps its value.
export async function updateEventFromApi(
  request: Request,
  user: { id: number },
  event: PublicEvent,
): Promise<Response> {
  const body = await readJson(request);
  if (body === undefined) return NOT_JSON();
  const input = parseEventInput(body, event);
  if (!input.ok) return invalidEvent(input.message, input.field);
  const { values } = input;

  // The saved times are written out in the timezone about to be saved, so
  // changing only the timezone doesn't move the event.
  const current = eventFormValues({ ...event, timezone: values.timezone });
  const savedTimes = {
    startsLocal: event.startsAt,
    endsLocal: event.endsAt,
    rsvpsOpenLocal: event.rsvpsOpenAt,
    rsvpsCloseLocal: event.rsvpsCloseAt,
  };
  for (const [form, at] of Object.entries(savedTimes)) {
    if (at && !(form in values) && toFormTime(at, values.timezone) === null) {
      const name = apiField(form);
      return invalidEvent(
        `${name} falls in the hour ${values.timezone} repeats when clocks change. Send a new ${name} too.`,
        "timezone",
      );
    }
  }

  const result = await updateEventFromValues(user.id, event, {
    ...current,
    ...values,
  });
  return result.ok
    ? json(await currentBody(event))
    : invalidEvent(result.error, apiField(result.field));
}

export async function currentBody(event: PublicEvent) {
  const current = await getEventById(event.id);
  if (!current) throw new Error("event vanished");
  return eventBody(current, { drafts: true });
}
