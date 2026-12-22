import { isOpenEnded, type Dated } from "@/lib/rsvp-window";

export type DayCount = { day: string; count: number };
export type TimelinePoint = { day: string; added: number; total: number };

const DAY_MS = 86_400_000;

// The last moment the chart covers: now, or when the event was over.
export function timelineEnd(event: Dated, now: Date): Date {
  if (isOpenEnded(event)) return now;
  const over = event.endsAt ?? event.startsAt;
  return over && over < now ? over : now;
}

export function buildTimeline(
  rows: DayCount[],
  from: string,
  to: string,
): TimelinePoint[] {
  const counts = new Map(rows.map((r) => [r.day, r.count]));
  const points: TimelinePoint[] = [];
  let total = 0;

  const end = Date.parse(`${to}T00:00:00Z`);
  for (
    let time = Date.parse(`${from}T00:00:00Z`);
    time <= end;
    time += DAY_MS
  ) {
    const day = new Date(time).toISOString().slice(0, 10);
    const added = counts.get(day) ?? 0;
    total += added;
    points.push({ day, added, total });
  }

  return points;
}
