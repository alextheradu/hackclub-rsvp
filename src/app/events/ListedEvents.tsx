import { rootDomain } from "@/lib/domain";
import type { ListedEvent } from "@/lib/events";
import { dateTile, isMidnight } from "@/lib/format";
import { eventUrl } from "@/lib/slug";
import styles from "./page.module.css";

const DAY = 24 * 60 * 60 * 1000;

// The year is only said when the month could be this year's or next's.
function shortDate(date: Date, timeZone: string, now: Date): string {
  const { month, day, year } = dateTile(date, timeZone);
  const far = date.getTime() - now.getTime() > 300 * DAY;
  return far ? `${month} ${day}, ${year}` : `${month} ${day}`;
}

function When({ event, now }: { event: ListedEvent; now: Date }) {
  const { startsAt, endsAt, timezone } = event;
  if (startsAt && startsAt > now) {
    const { weekday, time, zone } = dateTile(startsAt, timezone);
    return (
      <time className={styles.when} dateTime={startsAt.toISOString()}>
        <span className={styles.date}>
          {shortDate(startsAt, timezone, now)}
        </span>
        <span className={styles.small}>
          {isMidnight(startsAt, timezone)
            ? weekday
            : `${weekday} ${time} ${zone}`}
        </span>
      </time>
    );
  }
  const until = endsAt && `Until ${shortDate(endsAt, timezone, now)}`;
  return (
    <span className={styles.when}>
      <span className={styles.date} data-now={startsAt ? true : undefined}>
        {startsAt ? "Now" : (until ?? "TBA")}
      </span>
      {startsAt && until && <span className={styles.small}>{until}</span>}
    </span>
  );
}

export function ListedEvents({
  events,
  now,
}: {
  events: ListedEvent[];
  now: Date;
}) {
  if (events.length === 0) {
    return <p className={styles.empty}>No events right now.</p>;
  }
  return (
    <ul className={styles.events}>
      {events.map((event) => (
        <li key={event.id}>
          <a className={styles.event} href={eventUrl(event, rootDomain())}>
            <When event={event} now={now} />
            <span className={styles.what}>
              <span className={styles.name}>{event.title}</span>
              <span className={styles.small}>{event.orgName}</span>
            </span>
            {event.locationDisplay && (
              <span className={styles.where}>{event.locationDisplay}</span>
            )}
          </a>
        </li>
      ))}
    </ul>
  );
}
