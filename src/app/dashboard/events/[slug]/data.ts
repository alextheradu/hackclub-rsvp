import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { canManageEvent, getEventByKey } from "@/lib/events";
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
