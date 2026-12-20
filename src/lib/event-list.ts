import type { EventSummary } from "@/lib/events";

export type EventTab = "upcoming" | "past" | "cancelled";

const OPEN_ENDED_MS = 12 * 60 * 60 * 1000;

export function parseEventTab(value: string | string[] | undefined): EventTab {
  return value === "past" || value === "cancelled" ? value : "upcoming";
}

// Null when the event has no dates at all: it never ends on its own.
export function eventEndsAt(
  event: Pick<EventSummary, "startsAt" | "endsAt">,
): Date | null {
  if (event.endsAt) return event.endsAt;
  return event.startsAt && new Date(event.startsAt.getTime() + OPEN_ENDED_MS);
}

export function isLive(
  event: Pick<EventSummary, "startsAt" | "endsAt" | "cancelled">,
  now: Date,
): boolean {
  const end = eventEndsAt(event);
  return (
    !event.cancelled &&
    event.startsAt !== null &&
    event.startsAt <= now &&
    end !== null &&
    end > now
  );
}

export function groupEvents<
  T extends Pick<EventSummary, "startsAt" | "endsAt" | "cancelled">,
>(events: T[], now: Date): Record<EventTab, T[]> {
  const groups: Record<EventTab, T[]> = {
    upcoming: [],
    past: [],
    cancelled: [],
  };
  for (const event of events) {
    if (event.cancelled) groups.cancelled.push(event);
    else if ((eventEndsAt(event) ?? Infinity) > now)
      groups.upcoming.push(event);
    else groups.past.push(event);
  }
  // Undated events sort after dated ones; the stable sort keeps them in creation order.
  const time = (e: T) => e.startsAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const soonest = (a: T, b: T) => time(a) - time(b);
  groups.upcoming.sort(soonest);
  groups.past.sort((a, b) => soonest(b, a));
  groups.cancelled.sort((a, b) => soonest(b, a));
  return groups;
}

// Events with no program in the list: top-level ones, and a sub-RSVP
// someone was added to without its program.
export function topLevelEvents<T extends Pick<EventSummary, "id" | "parentId">>(
  events: T[],
): T[] {
  const ids = new Set(events.map((event) => event.id));
  return events.filter(
    (event) => event.parentId === null || !ids.has(event.parentId),
  );
}

// Puts each sub-RSVP under its program, soonest first with undated ones
// last, and returns only the top-level events.
export function nestEvents<
  T extends Pick<EventSummary, "id" | "parentId" | "startsAt">,
>(events: T[]): (T & { subs: T[] })[] {
  const time = (e: T) => e.startsAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
  return topLevelEvents(events).map((event) => ({
    ...event,
    subs: events
      .filter((sub) => sub.parentId === event.id)
      .sort((a, b) => time(a) - time(b)),
  }));
}

export function capacityTone(
  confirmed: number,
  capacity: number | null,
): "open" | "filling" | "full" {
  if (capacity === null) return "open";
  if (confirmed >= capacity) return "full";
  return confirmed / capacity >= 0.8 ? "filling" : "open";
}
