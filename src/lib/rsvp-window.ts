import type { EventKind } from "@/lib/slug";

export type Dated = {
  kind: EventKind;
  parentId: number | null;
  startsAt: Date | null;
  endsAt: Date | null;
};

// A YSWS with no end date runs until someone gives it one. The events under
// it have kind "ysws" too, but those happen at a set time.
export function isOpenEnded(event: Dated): boolean {
  return (
    event.kind === "ysws" && event.parentId === null && event.endsAt === null
  );
}

// Anything else with no end date is over when it starts.
export function eventEnded(event: Dated, now: Date): boolean {
  if (isOpenEnded(event)) return false;
  const over = event.endsAt ?? event.startsAt;
  return over !== null && now > over;
}

export type RsvpDates = Dated & {
  rsvpsOpenAt: Date | null;
  rsvpsCloseAt: Date | null;
};

// Whether people can RSVP: the organizer's own dates where set, otherwise
// until the event is over. Nothing takes RSVPs past the event's end.
export function rsvpWindow(
  event: RsvpDates,
  now: Date,
): "soon" | "open" | "closed" {
  const { endsAt, rsvpsOpenAt, rsvpsCloseAt } = event;
  if (endsAt && now > endsAt) return "closed";
  if (rsvpsCloseAt ? now > rsvpsCloseAt : eventEnded(event, now))
    return "closed";
  return rsvpsOpenAt && now < rsvpsOpenAt ? "soon" : "open";
}
