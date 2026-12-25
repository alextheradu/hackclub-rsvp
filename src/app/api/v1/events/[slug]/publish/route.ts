import { currentBody, eventBody } from "@/lib/api/events";
import { apiError, authorizeEvent, json } from "@/lib/api/http";
import { publishEvent } from "@/lib/events";

// Opens a draft to everyone. There is no way back. Safe to repeat.
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/v1/events/[slug]/publish">,
) {
  const { slug } = await ctx.params;
  const access = await authorizeEvent(request, slug, { write: true });
  if (!access.ok) return access.response;
  const { auth, event } = access;
  // An event's own key only ever sees what is already published.
  if (!auth.user) return json(await eventBody(event));
  if (!event.published) {
    if (event.cancelled) {
      return apiError(409, "event_cancelled", "This event was cancelled.");
    }
    await publishEvent(auth.user.id, event.id);
  }
  return json(await currentBody(event));
}
