import { getEventBySlug } from "@/lib/events";
import { logoResponse } from "@/lib/logo";
import { r2FromEnv } from "@/lib/r2";
import { clientIp, hit, tooManyRequests } from "@/lib/ratelimit";
import { validateSlug } from "@/lib/slug";

export async function GET(
  request: Request,
  ctx: RouteContext<"/e/[slug]/logo/[file]">,
) {
  if (!(await hit(`logo:ip:${clientIp(request)}`, 120, 60)).allowed) {
    return tooManyRequests();
  }
  const { slug, file } = await ctx.params;
  const event = validateSlug(slug).ok ? await getEventBySlug(slug) : null;
  if (!event) {
    // Exactly what an event without this file answers, so that a draft's name
    // doesn't show.
    return new Response("Not found", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }
  return logoResponse(event, file, r2FromEnv());
}
