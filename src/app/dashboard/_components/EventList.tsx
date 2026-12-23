import Link from "next/link";
import {
  groupEvents,
  isLive,
  nestEvents,
  type EventTab,
} from "@/lib/event-list";
import type { EventSummary } from "@/lib/events";
import { dateTile, formatEventWhen } from "@/lib/format";
import { eventKey } from "@/lib/slug";
import buttons from "@/components/buttons.module.css";
import { Segmented } from "@/components/Segmented";
import styles from "../page.module.css";

const TAB_HREF: Record<EventTab, string> = {
  upcoming: "/dashboard",
  past: "/dashboard?show=past",
  cancelled: "/dashboard?show=cancelled",
};

const EMPTY_TAB: Record<EventTab, string> = {
  upcoming: "Nothing coming up.",
  past: "No past events yet.",
  cancelled: "Nothing cancelled.",
};

function Going({ event, tab }: { event: EventSummary; tab: EventTab }) {
  const { confirmedCount: going, capacity, waitlistedCount } = event;
  return (
    <span className={styles.going}>
      <span className={styles.goingNum}>
        {going}
        {capacity !== null && `/${capacity}`}
      </span>{" "}
      {tab === "upcoming" ? "going" : "RSVPs"}
      {waitlistedCount > 0 && ` · ${waitlistedCount} waitlisted`}
    </span>
  );
}

export function when(
  event: Pick<EventSummary, "startsAt" | "endsAt" | "timezone">,
  now: Date,
): string | null {
  if (!event.startsAt) {
    return event.endsAt
      ? formatEventWhen(null, event.endsAt, event.timezone)
      : null;
  }
  const d = dateTile(event.startsAt, event.timezone);
  const year = d.year === String(now.getUTCFullYear()) ? "" : `, ${d.year}`;
  return `${d.weekday}, ${d.month} ${d.day}${year} · ${d.time} ${d.zone}`;
}

// nested is set for a sub-RSVP listed under its program.
function EventRow({
  event,
  nested = false,
  subs = [],
  showOrg,
  tab,
  now,
}: {
  event: EventSummary;
  nested?: boolean;
  subs?: EventSummary[];
  showOrg: boolean;
  tab: EventTab;
  now: Date;
}) {
  const meta = [
    when(event, now),
    event.kind === "irl" && "In person",
    !nested && event.parentTitle && `Part of ${event.parentTitle}`,
    !nested && !event.parentTitle && showOrg && event.orgName,
  ].filter(Boolean);

  return (
    <li>
      <Link
        className={styles.event}
        href={`/dashboard/events/${eventKey(event)}`}
        data-cancelled={event.cancelled || undefined}
        data-sub={nested || undefined}
      >
        <span className={styles.eventMain}>
          <span className={styles.eventTitle}>
            <span className={styles.eventName}>{event.title}</span>
            {!event.published && <span className={styles.draft}>Draft</span>}
            {isLive(event, now) && (
              <span className={styles.live}>Live now</span>
            )}
          </span>
          {meta.length > 0 && (
            <span className={styles.eventMeta}>{meta.join(" · ")}</span>
          )}
        </span>
        <Going event={event} tab={tab} />
      </Link>
      {subs.length > 0 && (
        <ul className={styles.subs}>
          {subs.map((sub) => (
            <EventRow
              key={sub.id}
              event={sub}
              nested
              showOrg={showOrg}
              tab={tab}
              now={now}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function EventListView({
  events,
  tab,
  now,
}: {
  events: EventSummary[];
  tab: EventTab;
  now: Date;
}) {
  // A sub-RSVP follows its program into whichever tab the program is in.
  const groups = groupEvents(nestEvents(events), now);
  const shown = groups[tab];
  // The org only tells events apart when there is more than one.
  const showOrg = new Set(events.map((event) => event.orgName)).size > 1;

  if (events.length === 0) {
    return (
      <div className={styles.empty}>
        <p className={styles.emptyTitle}>No events yet</p>
        <Link
          className={`${buttons.btn} ${buttons.primary}`}
          href="/dashboard/events/new"
        >
          Create your first event
        </Link>
      </div>
    );
  }

  const tabs: EventTab[] =
    groups.cancelled.length > 0 || tab === "cancelled"
      ? ["upcoming", "past", "cancelled"]
      : ["upcoming", "past"];

  return (
    <>
      <div className={styles.toolbar}>
        <Segmented
          label="Filter events"
          value={tab}
          options={tabs.map((value) => ({
            value,
            label: value[0].toUpperCase() + value.slice(1),
            href: TAB_HREF[value],
            count: groups[value].length,
          }))}
        />
      </div>

      {shown.length === 0 ? (
        <p className={styles.emptyTab}>
          {EMPTY_TAB[tab]}
          {tab === "upcoming" && (
            <>
              {" "}
              <Link href="/dashboard/events/new">Create an event</Link>
            </>
          )}
        </p>
      ) : (
        <ul className={styles.events}>
          {shown.map((event) => (
            <EventRow
              key={event.id}
              event={event}
              subs={event.subs}
              showOrg={showOrg}
              tab={tab}
              now={now}
            />
          ))}
        </ul>
      )}
    </>
  );
}

// tabs: off for a list with no filter above it, so nothing jumps on load.
export function EventListSkeleton({ tabs = true }: { tabs?: boolean }) {
  return (
    <div aria-busy="true" aria-label="Loading events">
      {tabs && (
        <div className={styles.toolbar}>
          <span className={`${styles.skeleton} ${styles.skeletonTabs}`} />
        </div>
      )}
      <ul className={styles.events}>
        {[0, 1, 2].map((i) => (
          <li key={i} className={styles.skeletonRow}>
            <span className={styles.eventMain}>
              <span className={`${styles.skeleton} ${styles.skeletonLine}`} />
              <span
                className={`${styles.skeleton} ${styles.skeletonLineShort}`}
              />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
