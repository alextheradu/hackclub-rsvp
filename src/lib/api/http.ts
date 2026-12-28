import { authenticateApiKey, type ApiKeyAuth } from "@/lib/api-keys";
import { readText } from "@/lib/body";
import { rootDomain } from "@/lib/domain";
import {
  canManageEvent,
  getEventByKey,
  getPublishedEventBySlug,
  type PublicEvent,
} from "@/lib/events";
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
  | "read_only_key"
  | "not_found"
  | "rate_limited"
  | "invalid_attendee_token"
  | "attendee_email_missing"
  | "not_eligible"
  | "attendee_banned"
  | "parent_rsvp_required"
  | "invalid_answers"
  | "invalid_event"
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

const MAX_BODY_BYTES = 64 * 1024;

// The body, or undefined when it isn't JSON or is far bigger than any real one.
export async function readJson(request: Request): Promise<unknown> {
  try {
    return JSON.parse((await readText(request, MAX_BODY_BYTES)) ?? "");
  } catch {
    return undefined;
  }
}

export const NOT_JSON = () =>
  apiError(400, "invalid_request", "The body must be JSON, up to 64 KB.");

export function rateLimited(retryAfterSeconds = 60): Response {
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return apiError(
    429,
    "rate_limited",
    `Too many requests. Retry in ${minutes === 1 ? "a minute" : `${minutes} minutes`}.`,
    {
      "Retry-After": String(retryAfterSeconds),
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

type Rejected = { ok: false; response: Response };
type KeyOptions = {
  // The request changes something, so a read-only key won't do.
  write?: boolean;
};

const reject = (response: Response): Rejected => ({ ok: false, response });

// Rate limits and checks the API key.
export async function authorizeKey(
  request: Request,
  { write = false }: KeyOptions = {},
): Promise<{ ok: true; auth: ApiKeyAuth } | Rejected> {
  const limited = await limitByIp(request);
  if (limited) return reject(limited);

  const header = request.headers.get("authorization") ?? "";
  const key = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
  const auth = key ? await authenticateApiKey(key) : null;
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
  if (write && auth.readOnly) {
    return reject(
      apiError(403, "read_only_key", "This API key can only read."),
    );
  }
  return { ok: true, auth };
}

// For what isn't about one event: only a person's key will do.
export async function authorizeAccount(
  request: Request,
  options: KeyOptions = {},
): Promise<{ ok: true; user: NonNullable<ApiKeyAuth["user"]> } | Rejected> {
  const access = await authorizeKey(request, options);
  if (!access.ok) return access;
  if (!access.auth.user) {
    return reject(
      apiError(
        403,
        "forbidden",
        `This API key belongs to one event. Make a new one at https://${rootDomain()}/dashboard/api.`,
      ),
    );
  }
  return { ok: true, user: access.auth.user };
}

// Checks the key may work with this event. A person's key can do so for every
// event they manage, drafts included. An event's own key works for that event
// and its sub-events, once published.
export async function authorizeEvent(
  request: Request,
  slug: string,
  options: KeyOptions = {},
): Promise<{ ok: true; event: PublicEvent; auth: ApiKeyAuth } | Rejected> {
  const access = await authorizeKey(request, options);
  if (!access.ok) return access;
  const { auth } = access;

  if (auth.user) {
    const event = await getEventByKey(slug);
    if (event && (await canManageEvent(auth.user.id, event.id))) {
      return { ok: true, event, auth };
    }
    // Someone else's draft looks the same as no event at all.
    if (!(await findEvent(slug))) return reject(EVENT_NOT_FOUND());
    return reject(apiError(403, "forbidden", "You don't organize this event."));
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
    // False only for a draft, which only its organizers' keys can read.
    published: event.published,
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

const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 100;

// The limit parameter every paginated endpoint takes.
export function parsePageLimit(
  params: URLSearchParams,
): { ok: true; value: number } | Rejected {
  if (!params.has("limit")) return { ok: true, value: DEFAULT_PAGE_LIMIT };
  const value = parseId(params.get("limit"));
  if (value === null || value > MAX_PAGE_LIMIT) {
    return {
      ok: false,
      response: apiError(
        400,
        "invalid_request",
        `limit must be a whole number from 1 to ${MAX_PAGE_LIMIT}.`,
      ),
    };
  }
  return { ok: true, value };
}

// Postgres bigint ids; anything else can't name a row.
export function parseId(value: string | null): number | null {
  if (!value || !/^[1-9]\d{0,15}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}
