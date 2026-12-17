import { rootDomain } from "@/lib/domain";
import { getPublishedEventBySlug } from "@/lib/events";
import { buildEventIcs } from "@/lib/ics";
import { clientIp, hit, tooManyRequests } from "@/lib/ratelimit";
import { eventUrl, validateSlug } from "@/lib/slug";

// The calendar file for the event at slug or, with sub, for its sub-RSVP.
export async function calendarResponse(
  request: Request,
  slug: string,
  sub: string | null = null,
): Promise<Response> {
  if (!(await hit(`ics:ip:${clientIp(request)}`, 60, 60)).allowed) {
    return tooManyRequests();
  }
  const valid =
    validateSlug(slug).ok && (sub === null || validateSlug(sub, true).ok);
  const event = valid ? await getPublishedEventBySlug(slug, sub) : null;
  // No start date means nothing to put on a calendar yet.
  if (!event?.startsAt) return new Response("Not found", { status: 404 });

  const host = rootDomain();
  const body = buildEventIcs(
    { ...event, startsAt: event.startsAt },
    {
      url: eventUrl(event, host),
      host,
      now: new Date(),
    },
  );
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${event.slug}.ics"`,
      "Cache-Control": "public, max-age=300",
    },
  });
}
