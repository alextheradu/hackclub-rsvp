import { eventBody, updateEventFromApi } from "@/lib/api/events";
import {
  apiError,
  authorizeEvent,
  EVENT_NOT_FOUND,
  findEvent,
  json,
  limitByIp,
} from "@/lib/api/http";

type Ctx = RouteContext<"/api/v1/events/[slug]">;

// Public data, so any site may read it from the browser.
const CORS = { "Access-Control-Allow-Origin": "*" };

// Errors too, or browsers hide them from the caller as a network failure.
function withCors(response: Response): Response {
  response.headers.set("Access-Control-Allow-Origin", "*");
  return response;
}

export async function GET(request: Request, ctx: Ctx) {
  const limited = await limitByIp(request);
  if (limited) return withCors(limited);

  const { slug } = await ctx.params;
  const event = await findEvent(slug);
  if (event) return json(await eventBody(event), 200, CORS);

  // Could be a draft, which its organizers may read with their key.
  if (!request.headers.has("authorization")) return withCors(EVENT_NOT_FOUND());
  const access = await authorizeEvent(request, slug);
  if (!access.ok) return withCors(access.response);
  return json(await eventBody(access.event, { drafts: true }));
}

export async function PATCH(request: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const access = await authorizeEvent(request, slug, { write: true });
  if (!access.ok) return access.response;
  if (!access.auth.user) {
    return apiError(
      403,
      "forbidden",
      "This API key belongs to one event and can't edit it. Make a new one in the dashboard.",
    );
  }
  return updateEventFromApi(request, access.auth.user, access.event);
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { ...CORS, "Access-Control-Allow-Methods": "GET, OPTIONS" },
  });
}
