import Link from "next/link";
import {
  capacityTone,
  groupEvents,
  isLive,
  nestEvents,
  type EventTab,
} from "@/lib/event-list";
import type { EventSummary } from "@/lib/events";
import { dateTile, formatEventWhen } from "@/lib/format";
import buttons from "@/components/buttons.module.css";
import { Chip } from "@/components/Chip";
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

function Capacity({ event, tab }: { event: EventSummary; tab: EventTab }) {
  const { confirmedCount: going, capacity, waitlistedCount } = event;
  const tone = capacityTone(going, capacity);
  const fill = capacity ? Math.min(going / capacity, 1) : 0;
  const label = tab === "upcoming" ? "going" : "RSVPs";

  return (
    <div className={styles.capacity}>
      <span className={styles.count}>
        <span className={styles.countNum}>{going}</span>
        {capacity !== null && (
          <span className={styles.countMax}>/{capacity}</span>
        )}
        <span className={styles.countLabel}> {label}</span>
      </span>
      {capacity !== null && (
        <span
          className={styles.bar}
          data-tone={tone}
          role="meter"
          aria-label="Seats taken"
          aria-valuemin={0}
          aria-valuemax={capacity}
          aria-valuenow={going}
        >
          <span style={{ transform: `scaleX(${fill})` }} />
        </span>
      )}
      {waitlistedCount > 0 && (
        <span className={styles.waitlist}>+{waitlistedCount} waitlisted</span>
      )}
    </div>
  );
}

// parent is set for a sub-RSVP's row, shown under its program's.
function EventRow({
  event,
  parent,
  subs = [],
  tab,
  now,
}: {
  event: EventSummary;
  parent?: EventSummary;
  subs?: EventSummary[];
  tab: EventTab;
  now: Date;
}) {
  const when = event.startsAt && dateTile(event.startsAt, event.timezone);
  const showYear = when && when.year !== String(now.getUTCFullYear());
  const live = isLive(event, now);

  return (
    <li>
      <Link
        className={styles.row}
        href={
          parent
            ? `/dashboard/events/${parent.slug}/${event.slug}`
            : `/dashboard/events/${event.slug}`
        }
        data-cancelled={event.cancelled || undefined}
        data-sub={parent ? true : undefined}
      >
        <span className={styles.tile} aria-hidden="true">
          <span className={styles.tileMonth}>{when ? when.month : "TBA"}</span>
          <span className={styles.tileDay}>{when ? when.day : "–"}</span>
        </span>
        <span className={styles.rowMain}>
          <span className={styles.rowTitleLine}>
            <span className={styles.rowTitle}>{event.title}</span>
            {!event.published && <Chip tone="yellow">Draft</Chip>}
            {live && <Chip tone="green">Live now</Chip>}
          </span>
          <span className={styles.rowMeta}>
            {when ? (
              <>
                <span className="sr-only">
                  {when.month} {when.day},{" "}
                </span>
                <span>
                  {when.weekday} {showYear && `${when.year} `}· {when.time}{" "}
                  {when.zone}
                </span>
              </>
            ) : (
              <span>{formatEventWhen(null, event.endsAt, event.timezone)}</span>
            )}
            <span className={styles.metaWhat}>
              {event.kind === "irl" ? "In person" : parent ? "Online" : "YSWS"}
              <span className={styles.dot} aria-hidden="true" />
              <span className={styles.org}>
                {parent ? `Part of ${parent.title}` : event.orgName}
              </span>
            </span>
          </span>
        </span>
        <Capacity event={event} tab={tab} />
        <span className={styles.arrow} aria-hidden="true">
          ›
        </span>
      </Link>
      {subs.length > 0 && (
        <ul className={styles.subList}>
          {subs.map((sub) => (
            <EventRow
              key={sub.id}
              event={sub}
              parent={event}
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

  if (events.length === 0) {
    return (
      <div className={styles.empty}>
        <p className={styles.emptyTitle}>No events yet</p>
        <p>Create one and share its link.</p>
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
        <ul className={styles.list}>
          {shown.map((event) => (
            <EventRow
              key={event.id}
              event={event}
              subs={event.subs}
              tab={tab}
              now={now}
            />
          ))}
        </ul>
      )}
    </>
  );
}

export function EventListSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading events">
      <div className={styles.toolbar}>
        <span className={`${styles.skeleton} ${styles.skeletonTabs}`} />
      </div>
      <ul className={styles.list}>
        {[0, 1, 2].map((i) => (
          <li key={i} className={styles.skeletonRow}>
            <span className={`${styles.skeleton} ${styles.skeletonTile}`} />
            <span className={styles.rowMain}>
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
