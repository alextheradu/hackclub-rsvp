import {
  apiError,
  authorizeEvent,
  json,
  parseId,
  serializeRsvp,
} from "@/lib/api/http";
import { cancelRsvpById, getRsvpRecord } from "@/lib/rsvps";

type Ctx = RouteContext<"/api/v1/events/[slug]/rsvps/[id]">;

const RSVP_NOT_FOUND = () =>
  apiError(404, "not_found", "This event has no RSVP with that id.");

export async function GET(request: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const access = await authorizeEvent(request, slug);
  if (!access.ok) return access.response;

  const rsvpId = parseId(id);
  const rsvp = rsvpId ? await getRsvpRecord(access.event.id, rsvpId) : null;
  if (!rsvp) return RSVP_NOT_FOUND();
  return json({ rsvp: serializeRsvp(rsvp) });
}

// Cancels the RSVP and promotes the waitlist. Safe to repeat.
export async function DELETE(request: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const access = await authorizeEvent(request, slug, { write: true });
  if (!access.ok) return access.response;

  const rsvpId = parseId(id);
  const { auth, event } = access;
  if (!rsvpId || !(await cancelRsvpById(auth.keyId, event.id, rsvpId))) {
    return RSVP_NOT_FOUND();
  }
  const rsvp = await getRsvpRecord(event.id, rsvpId);
  if (!rsvp) return RSVP_NOT_FOUND();
  return json({ rsvp: serializeRsvp(rsvp) });
}
