import {
  apiError,
  authorizeEvent,
  json,
  parsePageLimit,
  serializeRsvp,
} from "@/lib/api/http";
import { isChangeCursor, listRsvpChanges } from "@/lib/rsvp-changes";

// Who registered or deregistered since the last call, for callers that can't
// receive webhooks.
export async function GET(
  request: Request,
  ctx: RouteContext<"/api/v1/events/[slug]/changes">,
) {
  const { slug } = await ctx.params;
  const access = await authorizeEvent(request, slug);
  if (!access.ok) return access.response;

  const params = new URL(request.url).searchParams;
  const limit = parsePageLimit(params);
  if (!limit.ok) return limit.response;

  const cursor = params.get("cursor");
  if (cursor !== null && !isChangeCursor(cursor)) {
    return apiError(
      400,
      "invalid_request",
      "cursor must be a next_cursor value from an earlier response.",
    );
  }

  const page = await listRsvpChanges(access.event.id, {
    cursor,
    limit: limit.value,
  });
  return json({
    changes: page.changes.map(({ type, rsvp }) => ({
      type,
      rsvp: serializeRsvp(rsvp),
    })),
    next_cursor: page.nextCursor,
    has_more: page.hasMore,
  });
}
