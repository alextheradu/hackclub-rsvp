import { calendarResponse } from "../../calendar";

export async function GET(
  request: Request,
  ctx: RouteContext<"/e/[slug]/[sub]/calendar.ics">,
) {
  const { slug, sub } = await ctx.params;
  return calendarResponse(request, slug, sub);
}
