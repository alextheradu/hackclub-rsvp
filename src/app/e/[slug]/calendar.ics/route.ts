import { calendarResponse } from "../calendar";

export async function GET(
  request: Request,
  ctx: RouteContext<"/e/[slug]/calendar.ics">,
) {
  const { slug } = await ctx.params;
  return calendarResponse(request, slug);
}
