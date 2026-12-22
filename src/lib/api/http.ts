import { authenticateApiKey, type ApiKeyAuth } from "@/lib/api-keys";
import { rootDomain } from "@/lib/domain";
import { getPublishedEventBySlug, type PublicEvent } from "@/lib/events";
import { clientIp, hit } from "@/lib/ratelimit";
import { rsvpWindow } from "@/lib/rsvp-window";
import type { RsvpSummary } from "@/lib/rsvps";
import { eventUrl, logoUrl, parseEventKey } from "@/lib/slug";

export { serializeRsvp } from "@/lib/api/serialize-rsvp";

export const IP_LIMIT_PER_MINUTE = 300;
export const KEY_LIMIT_PER_MINUTE = 300;

export type ApiErrorCode =
  | "invalid_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "invalid_attendee_token"
  | "attendee_email_missing"
  | "not_eligible"
  | "attendee_banned"
  | "parent_rsvp_required"
  | "invalid_answers"
  | "own_event"
  | "event_cancelled"
  | "rsvps_closed"
  | "rsvps_not_open"
  | "auth_unavailable";

const NO_STORE = { "Cache-Control": "no-store" };

export function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

export function apiError(
  status: number,
  code: ApiErrorCode,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return json({ error: { code, message } }, status, headers);
}

function rateLimited(): Response {
  return apiError(
    429,
    "rate_limited",
    "Too many requests. Retry in a minute.",
    {
      "Retry-After": "60",
    },
  );
}

// Returns a 429 response when the caller is over the per-IP limit.
export async function limitByIp(request: Request): Promise<Response | null> {
  const result = await hit(
    `api:ip:${clientIp(request)}`,
    IP_LIMIT_PER_MINUTE,
    60,
  );
  return result.allowed ? null : rateLimited();
}

// slug is the path segment: an event's slug, or "<program>.<sub>" for a
// sub-event of a program.
export async function findEvent(slug: string): Promise<PublicEvent | null> {
  const parsed = parseEventKey(slug);
  return parsed && getPublishedEventBySlug(parsed.slug, parsed.sub);
}

export const EVENT_NOT_FOUND = () =>
  apiError(404, "not_found", "No event has that slug.");

type Authorized = { ok: true; event: PublicEvent; auth: ApiKeyAuth };
type Rejected = { ok: false; response: Response };

// Rate limits, checks the bearer key, and checks the key belongs to the event.
// A program's key also works for its sub-events: they share its organizers
// and have no keys of their own.
export async function authorizeEvent(
  request: Request,
  slug: string,
): Promise<Authorized | Rejected> {
  const reject = (response: Response): Rejected => ({ ok: false, response });

  const limited = await limitByIp(request);
  if (limited) return reject(limited);

  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  const auth = match ? await authenticateApiKey(match[1]) : null;
  if (!auth) {
    return reject(
      apiError(
        401,
        "unauthorized",
        "Send a valid API key as `Authorization: Bearer <key>`.",
        { "WWW-Authenticate": "Bearer" },
      ),
    );
  }
  if (!(await hit(`api:key:${auth.keyId}`, KEY_LIMIT_PER_MINUTE, 60)).allowed) {
    return reject(rateLimited());
  }

  const event = await findEvent(slug);
  if (!event) return reject(EVENT_NOT_FOUND());
  if (event.id !== auth.eventId && event.parentId !== auth.eventId) {
    return reject(
      apiError(403, "forbidden", "This API key belongs to a different event."),
    );
  }
  return { ok: true, event, auth };
}

export type Availability =
  "open" | "full" | "not_open" | "closed" | "cancelled";

export function availability(
  event: PublicEvent,
  confirmedCount: number,
  now: Date,
): Availability {
  if (event.cancelled) return "cancelled";
  const window = rsvpWindow(event, now);
  if (window === "closed") return "closed";
  if (window === "soon") return "not_open";
  if (event.capacity !== null && confirmedCount >= event.capacity)
    return "full";
  return "open";
}

export function serializeEvent(
  event: PublicEvent,
  summary: RsvpSummary,
  now: Date = new Date(),
) {
  return {
    slug: event.slug,
    // For a sub-event: the slug of the program it is under.
    parent: event.parentSlug,
    title: event.title,
    kind: event.kind,
    description: event.description,
    starts_at: event.startsAt?.toISOString() ?? null,
    ends_at: event.endsAt?.toISOString() ?? null,
    rsvps_open_at: event.rsvpsOpenAt?.toISOString() ?? null,
    rsvps_close_at: event.rsvpsCloseAt?.toISOString() ?? null,
    timezone: event.timezone,
    location: event.locationDisplay,
    // Anyone can read this, and the link is only for people who are going.
    // The field stays, as null, so clients that read it don't break.
    online_url: null,
    has_online_url: event.onlineUrl !== null,
    website: event.website,
    url: eventUrl(event, rootDomain()),
    // A sub-event wears its program's logo and has none of its own.
    logo_url: event.parentSlug
      ? logoUrl(
          {
            kind: event.kind,
            slug: event.parentSlug,
            customHost: event.customHost,
            logoKey: event.parentLogoKey,
          },
          rootDomain(),
        )
      : logoUrl(event, rootDomain()),
    organizer: event.orgName,
    requires_verification: event.requiresVerification,
    capacity: event.capacity,
    questions: event.questions,
    availability: {
      status: availability(event, summary.confirmedCount, now),
      confirmed_count: summary.confirmedCount,
      waitlisted_count: summary.waitlistedCount,
      spots_left:
        event.capacity === null
          ? null
          : Math.max(event.capacity - summary.confirmedCount, 0),
    },
  };
}

// Postgres bigint ids; anything else can't name a row.
export function parseId(value: string | null): number | null {
  if (!value || !/^[1-9]\d{0,15}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}
