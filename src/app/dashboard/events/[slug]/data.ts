import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { canManageEvent, getEventByKey, listSubRsvps } from "@/lib/events";
import { getRsvpSummary } from "@/lib/rsvps";
import { parseEventKey } from "@/lib/slug";

// slug is the [slug] segment: an event's slug, or "<program>.<sub>".
export const getManagedEvent = cache(async (slug: string) => {
  if (!parseEventKey(slug)) notFound();
  const user = await getCurrentUser();
  if (!user)
    redirect(
      `/login?returnTo=${encodeURIComponent(`/dashboard/events/${slug}`)}`,
    );

  const event = await getEventByKey(slug);
  if (!event || !(await canManageEvent(user.id, event.id))) notFound();
  return { user, event };
});

export const getEventCounts = cache((eventId: number) =>
  getRsvpSummary(eventId, null),
);

// The header's switcher and the overview's list both need these.
export const getSubRsvps = cache(listSubRsvps);

// Null for someone added to just one sub-RSVP: the program's other events,
// drafts included, aren't theirs to see.
export async function getProgramSubs(userId: number, programId: number) {
  return (await canManageEvent(userId, programId))
    ? getSubRsvps(programId)
    : null;
}
