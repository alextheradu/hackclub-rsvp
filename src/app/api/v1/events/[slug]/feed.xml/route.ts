import { feedResponse } from "@/lib/api/feed";
import { findEvent } from "@/lib/api/http";
import { rootDomain } from "@/lib/domain";
import { eventUrl } from "@/lib/slug";

export function GET(
  request: Request,
  ctx: RouteContext<"/api/v1/events/[slug]/feed.xml">,
) {
  return feedResponse(request, async () => {
    const { slug } = await ctx.params;
    const event = await findEvent(slug);
    return (
      event && {
        title: `${event.title} RSVPs`,
        description: `People registering for ${event.title} and cancelling.`,
        link: eventUrl(event, rootDomain()),
        eventId: event.id,
      }
    );
  });
}
