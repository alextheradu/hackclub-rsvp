import { rootDomain } from "@/lib/domain";
import { groupEvents } from "@/lib/event-list";
import type { MyRsvp } from "@/lib/rsvps";
import { eventUrl } from "@/lib/slug";
import { when } from "../_components/EventList";
import styles from "../page.module.css";

export function MyRsvpsView({ rsvps, now }: { rsvps: MyRsvp[]; now: Date }) {
  // Same rule as the Upcoming tab: nothing that is over or cancelled.
  const shown = groupEvents(rsvps, now).upcoming;

  if (shown.length === 0) {
    return <p className={styles.emptyTab}>Nothing coming up.</p>;
  }

  return (
    <ul className={styles.events}>
      {shown.map((rsvp) => (
        <li key={`${rsvp.parentSlug}/${rsvp.slug}`}>
          {/* The hackclub.rsvp address even with a custom domain: the
              person is signed in here, not there. */}
          <a className={styles.event} href={eventUrl(rsvp, rootDomain())}>
            <span className={styles.eventMain}>
              <span className={styles.eventTitle}>
                <span className={styles.eventName}>{rsvp.title}</span>
              </span>
              {when(rsvp, now) && (
                <span className={styles.eventMeta}>{when(rsvp, now)}</span>
              )}
            </span>
            <span className={styles.going}>
              {rsvp.status === "confirmed" ? "Going" : "Waitlist"}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
