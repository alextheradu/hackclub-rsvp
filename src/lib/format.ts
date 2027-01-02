import { isOpenEnded, type Dated } from "@/lib/rsvp-window";

function parts(date: Date, timeZone: string) {
  const options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  };
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone });
  } catch {
    formatter = new Intl.DateTimeFormat("en-US", {
      ...options,
      timeZone: "UTC",
    });
  }
  const map = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return {
    weekday: map.weekday,
    monthDay: `${map.month} ${map.day}`,
    month: map.month,
    dayOfMonth: map.day,
    year: map.year,
    day: `${map.weekday}, ${map.month} ${map.day}, ${map.year}`,
    time: `${map.hour}:${map.minute} ${map.dayPeriod}`,
    zone: map.timeZoneName,
  };
}

export function formatEventWhen(
  start: Date | null,
  end: Date | null,
  timeZone: string,
): string {
  // Dates saved without a time land on midnight; "12:00 AM" would be noise.
  const untimed = [start, end].every((d) => !d || isMidnight(d, timeZone));
  if (!start) {
    if (!end) return "Date to be announced";
    const to = parts(end, timeZone);
    return untimed
      ? `Until ${to.day}`
      : `Until ${to.day} · ${to.time} ${to.zone}`;
  }
  const from = parts(start, timeZone);
  if (!end)
    return untimed ? from.day : `${from.day} · ${from.time} ${from.zone}`;
  const to = parts(end, timeZone);
  if (from.day === to.day)
    return untimed
      ? from.day
      : `${from.day} · ${from.time} – ${to.time} ${to.zone}`;
  // Several days: "Jan 10 – 11, 2027 · Sun 1:00 PM – Mon 1:00 PM EST".
  const sameYear = from.year === to.year;
  const first = sameYear ? from.monthDay : `${from.monthDay}, ${from.year}`;
  const last =
    sameYear && from.month === to.month ? to.dayOfMonth : to.monthDay;
  const zone = from.zone === to.zone ? "" : ` ${from.zone}`;
  if (untimed) return `${first} – ${last}, ${to.year}`;
  return `${first} – ${last}, ${to.year} · ${from.weekday} ${from.time}${zone} – ${to.weekday} ${to.time} ${to.zone}`;
}

export function isMidnight(date: Date, timeZone: string): boolean {
  return parts(date, timeZone).time === "12:00 AM";
}

export function dateTile(date: Date, timeZone: string) {
  const p = parts(date, timeZone);
  const [weekday, monthDay, year] = p.day.split(", ");
  const [month, day] = monthDay.split(" ");
  return { weekday, month, day, year, time: p.time, zone: p.zone };
}

export function timeAgo(date: Date, now: Date, timeZone = "UTC"): string {
  const seconds = Math.max(0, (now.getTime() - date.getTime()) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)}d ago`;
  const { month, day } = dateTile(date, timeZone);
  return `${month} ${day}`;
}

export function eventCountdown(event: Dated, now: Date): string | null {
  const { startsAt: start, endsAt: end } = event;
  if (!start) return end && now > end ? "Ended" : null;
  const ms = start.getTime() - now.getTime();
  if (ms <= 0) {
    const running = isOpenEnded(event) || now <= (end ?? start);
    return running ? "Happening now" : "Ended";
  }
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `Starts in ${Math.max(minutes, 1)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `Starts in ${hours} ${hours === 1 ? "hour" : "hours"}`;
  return `Starts in ${Math.floor(hours / 24)} days`;
}
