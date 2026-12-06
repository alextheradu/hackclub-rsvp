import { GET as eventCalendar } from "@/app/e/[slug]/calendar.ics/route";
import { cachedActiveHost } from "@/lib/host-cache";

// The same calendar file as /e/[slug]/calendar.ics, reached through an
// organizer's custom domain. Rate limiting happens in the shared handler.
export async function GET(
  request: Request,
  ctx: RouteContext<"/cd/[host]/calendar.ics">,
) {
  const { host } = await ctx.params;
  const found = await cachedActiveHost(host);
  if (!found) return new Response("Not found", { status: 404 });
  return eventCalendar(request, {
    params: Promise.resolve({ slug: found.slug }),
  });
}
