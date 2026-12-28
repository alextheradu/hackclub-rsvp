import { getCurrentUser } from "@/lib/auth";
import { canManageEvent, getEventBySlug, isEventSlugTaken } from "@/lib/events";
import { containsProfanity } from "@/lib/profanity";
import { hit, RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
import { validateSlug, type SlugStatus } from "@/lib/slug";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Sign in first." }, { status: 401 });
  if (!(await hit(`slug-check:user:${user.id}`, 60, 60)).allowed) {
    return Response.json({ error: RATE_LIMIT_MESSAGE }, { status: 429 });
  }

  const params = new URL(request.url).searchParams;
  const slug = params.get("slug") ?? "";
  // With parent, the name is for a sub-RSVP of that program.
  const parentSlug = params.get("parent");
  const program =
    parentSlug && validateSlug(parentSlug).ok
      ? await getEventBySlug(parentSlug)
      : null;
  // Only its organizers may ask: the answer covers names of drafts.
  const parent =
    program && (await canManageEvent(user.id, program.id)) ? program : null;
  const check = validateSlug(slug, parentSlug !== null);
  let status: SlugStatus;
  if (!check.ok) status = check.reason;
  else if (containsProfanity(slug)) status = "reserved";
  else if (parentSlug !== null && !parent) status = "ok";
  else status = (await isEventSlugTaken(slug, parent?.id)) ? "taken" : "ok";

  return Response.json(
    { status },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
