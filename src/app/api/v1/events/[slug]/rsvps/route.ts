import {
  apiError,
  authorizeEvent,
  json,
  parseId,
  serializeRsvp,
} from "@/lib/api/http";
import { attendeeFromHcaToken } from "@/lib/attendee";
import { answersFromJson } from "@/lib/questions";
import { ROSTER_STATUSES, type RosterStatus } from "@/lib/roster-filter";
import {
  createRsvp,
  getRsvpRecord,
  listRsvpsPage,
  RSVP_ERROR_MESSAGES,
} from "@/lib/rsvps";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

type Ctx = RouteContext<"/api/v1/events/[slug]/rsvps">;

export async function GET(request: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const access = await authorizeEvent(request, slug);
  if (!access.ok) return access.response;

  const params = new URL(request.url).searchParams;

  const status = params.get("status");
  if (status !== null && !ROSTER_STATUSES.includes(status as RosterStatus)) {
    return apiError(
      400,
      "invalid_request",
      `status must be one of: ${ROSTER_STATUSES.join(", ")}.`,
    );
  }

  let limit = DEFAULT_LIMIT;
  if (params.has("limit")) {
    const parsed = parseId(params.get("limit"));
    if (parsed === null || parsed > MAX_LIMIT) {
      return apiError(
        400,
        "invalid_request",
        `limit must be a whole number from 1 to ${MAX_LIMIT}.`,
      );
    }
    limit = parsed;
  }

  let afterId: number | undefined;
  if (params.has("cursor")) {
    const parsed = parseId(params.get("cursor"));
    if (parsed === null) {
      return apiError(
        400,
        "invalid_request",
        "cursor must be a next_cursor value from an earlier page.",
      );
    }
    afterId = parsed;
  }

  const page = await listRsvpsPage(access.event.id, {
    status: (status as RosterStatus | null) ?? undefined,
    afterId,
    limit,
  });
  return json({
    rsvps: page.rsvps.map(serializeRsvp),
    next_cursor: page.nextAfterId === null ? null : String(page.nextAfterId),
  });
}

const CREATE_ERRORS = {
  closed: [409, "rsvps_closed"],
  not_open: [409, "rsvps_not_open"],
  cancelled: [409, "event_cancelled"],
  own_event: [403, "own_event"],
  not_eligible: [403, "not_eligible"],
  banned: [403, "attendee_banned"],
  parent_required: [403, "parent_rsvp_required"],
} as const;

export async function POST(request: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const access = await authorizeEvent(request, slug);
  if (!access.ok) return access.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "invalid_request", "The body must be JSON.");
  }
  const token =
    typeof body === "object" && body !== null && "hca_access_token" in body
      ? body.hca_access_token
      : undefined;
  if (typeof token !== "string" || !token || token.length > 4096) {
    return apiError(
      400,
      "invalid_request",
      "hca_access_token is required: the attendee's Hack Club Auth access token.",
    );
  }
  const answers = answersFromJson((body as { answers?: unknown }).answers);
  if (!answers) {
    return apiError(
      400,
      "invalid_request",
      "answers must be an object of question id to string, or boolean for checkboxes.",
    );
  }

  let attendee;
  try {
    attendee = await attendeeFromHcaToken(token);
  } catch (error) {
    console.error(
      "api attendee lookup failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    // 503, not 502: Cloudflare swaps an origin 502 for its own page, and
    // the caller would get that instead of this JSON.
    return apiError(
      503,
      "auth_unavailable",
      "Hack Club Auth could not be reached. Retry shortly.",
      { "Retry-After": "10" },
    );
  }
  if (!attendee.ok) {
    return attendee.reason === "no_email"
      ? apiError(
          422,
          "attendee_email_missing",
          "The access token needs the email scope for someone who has never used hackclub.rsvp.",
        )
      : apiError(
          401,
          "invalid_attendee_token",
          "Hack Club Auth rejected hca_access_token.",
        );
  }

  const result = await createRsvp(access.event.id, attendee.userId, answers);
  if ("error" in result) {
    if (result.error === "invalid_answers") {
      const message = "Some answers are missing or invalid. See fields.";
      return json(
        {
          error: {
            code: "invalid_answers",
            message,
            fields: result.fieldErrors,
          },
        },
        422,
      );
    }
    const [status, code] = CREATE_ERRORS[result.error];
    return apiError(status, code, RSVP_ERROR_MESSAGES[result.error]);
  }
  const rsvp = await getRsvpRecord(access.event.id, result.id);
  if (!rsvp) throw new Error("rsvp vanished after create");
  return json({ rsvp: serializeRsvp(rsvp) });
}
