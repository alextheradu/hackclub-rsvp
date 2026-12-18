import {
  EVENT_NOT_FOUND,
  findEvent,
  json,
  limitByIp,
  serializeEvent,
} from "@/lib/api/http";
import { rootDomain } from "@/lib/domain";
import { listSubRsvps } from "@/lib/events";
import { getRsvpSummary } from "@/lib/rsvps";
import { eventKey, subRsvpUrl } from "@/lib/slug";

// Public data, so any site may read it from the browser.
const CORS = { "Access-Control-Allow-Origin": "*" };

// Errors too, or browsers hide them from the caller as a network failure.
function withCors(response: Response): Response {
  response.headers.set("Access-Control-Allow-Origin", "*");
  return response;
}

export async function GET(
  request: Request,
  ctx: RouteContext<"/api/v1/events/[slug]">,
) {
  const limited = await limitByIp(request);
  if (limited) return withCors(limited);

  const { slug } = await ctx.params;
  const event = await findEvent(slug);
  if (!event) return withCors(EVENT_NOT_FOUND());

  const summary = await getRsvpSummary(event.id, null);
  // A program lists its published sub-events; key is each one's {slug} in
  // these endpoints.
  const subs =
    event.kind === "ysws" && event.parentId === null
      ? (await listSubRsvps(event.id)).filter((sub) => sub.published)
      : [];
  return json(
    {
      event: {
        ...serializeEvent(event, summary),
        sub_events: subs.map((sub) => ({
          key: eventKey({ slug: sub.slug, parentSlug: event.slug }),
          slug: sub.slug,
          title: sub.title,
          starts_at: sub.startsAt?.toISOString() ?? null,
          ends_at: sub.endsAt?.toISOString() ?? null,
          cancelled: sub.cancelled,
          url: subRsvpUrl(event, sub, rootDomain()),
        })),
      },
    },
    200,
    CORS,
  );
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { ...CORS, "Access-Control-Allow-Methods": "GET, OPTIONS" },
  });
}
