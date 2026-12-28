import { getEventBySlug } from "@/lib/events";
import { fontResponse } from "@/lib/logo";
import { r2FromEnv } from "@/lib/r2";
import { clientIp, hit, tooManyRequests } from "@/lib/ratelimit";
import { validateSlug } from "@/lib/slug";

export async function GET(
  request: Request,
  ctx: RouteContext<"/e/[slug]/font/[file]">,
) {
  if (!(await hit(`font:ip:${clientIp(request)}`, 120, 60)).allowed) {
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
  return fontResponse(event, file, r2FromEnv());
}
