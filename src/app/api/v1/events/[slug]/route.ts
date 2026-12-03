import {
  EVENT_NOT_FOUND,
  findEvent,
  json,
  limitByIp,
  serializeEvent,
} from "@/lib/api/http";
import { getRsvpSummary } from "@/lib/rsvps";

// Public data, so any site may read it from the browser.
const CORS = { "Access-Control-Allow-Origin": "*" };

export async function GET(
  request: Request,
  ctx: RouteContext<"/api/v1/events/[slug]">,
) {
  const limited = await limitByIp(request);
  if (limited) return limited;

  const { slug } = await ctx.params;
  const event = await findEvent(slug);
  if (!event) return EVENT_NOT_FOUND();

  const summary = await getRsvpSummary(event.id, null);
  return json({ event: serializeEvent(event, summary) }, 200, CORS);
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { ...CORS, "Access-Control-Allow-Methods": "GET, OPTIONS" },
  });
}
