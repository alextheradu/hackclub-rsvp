import { rootDomain } from "@/lib/domain";
import { getPublishedEventBySlug } from "@/lib/events";
import { buildEventIcs } from "@/lib/ics";
import { clientIp, hit, tooManyRequests } from "@/lib/ratelimit";
import { eventUrl, validateSlug } from "@/lib/slug";

export async function GET(
  request: Request,
  ctx: RouteContext<"/e/[slug]/calendar.ics">,
) {
  if (!(await hit(`ics:ip:${clientIp(request)}`, 60, 60)).allowed) {
    return tooManyRequests();
  }
  const { slug } = await ctx.params;
  const event = validateSlug(slug).ok
    ? await getPublishedEventBySlug(slug)
    : null;
  // No start date means nothing to put on a calendar yet.
  if (!event?.startsAt) return new Response("Not found", { status: 404 });

  const host = rootDomain();
  const body = buildEventIcs({ ...event, startsAt: event.startsAt }, {
    url: eventUrl(event, host),
    host,
    now: new Date(),
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${event.slug}.ics"`,
      "Cache-Control": "public, max-age=300",
    },
  });
}
