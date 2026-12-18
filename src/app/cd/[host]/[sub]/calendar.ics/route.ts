import { calendarResponse } from "@/app/e/[slug]/calendar";
import { cachedActiveHost } from "@/lib/host-cache";

// A sub-RSVP's calendar file on its program's custom domain. Rate limiting
// happens in the shared handler.
export async function GET(
  request: Request,
  ctx: RouteContext<"/cd/[host]/[sub]/calendar.ics">,
) {
  const { host, sub } = await ctx.params;
  const found = await cachedActiveHost(host);
  if (!found) return new Response("Not found", { status: 404 });
  return calendarResponse(request, found.slug, sub);
}
