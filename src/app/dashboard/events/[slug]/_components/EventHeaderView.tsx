import { isLive } from "@/lib/event-list";
import type { EventSummary, PublicEvent } from "@/lib/events";
import { formatEventWhen } from "@/lib/format";
import { eventKey } from "@/lib/slug";
import type { CurrentUser } from "@/lib/auth";
import { Chip } from "@/components/Chip";
import { Hint } from "@/components/Hint";
import { Segmented } from "@/components/Segmented";
import { Tabs } from "@/components/Tabs";
import { TopBar } from "../../../_components/TopBar";
import { PublishEventButton } from "../PublishEventButton";
import styles from "../layout.module.css";

type Props = {
  user: CurrentUser;
  event: PublicEvent;
  // The sub-RSVPs of the program this event is, or is under.
  subs: EventSummary[];
  rsvpCount: number;
  now: Date;
};

export function EventHeaderView({ user, event, subs, rsvpCount, now }: Props) {
  const live = isLive(event, now);
  const end = event.endsAt ?? event.startsAt;
  const ended = !event.cancelled && !live && end !== null && end < now;
  const key = eventKey(event);
  const base = `/dashboard/events/${key}`;
  const programSlug = event.parentSlug ?? event.slug;

  return (
    <>
      <TopBar
        user={user}
        crumbs={[
          { label: "Events", href: "/dashboard" },
          ...(event.parentSlug && event.parentTitle
            ? [
                {
                  label: event.parentTitle,
                  href: `/dashboard/events/${event.parentSlug}`,
                },
              ]
            : []),
          { label: event.title },
        ]}
      />
      <div className={styles.head}>
        {subs.length > 0 && (
          <div className={styles.family}>
            <Segmented
              label="Program and its events"
              value={key}
              options={[
                {
                  value: programSlug,
                  label: event.parentTitle ?? event.title,
                  href: `/dashboard/events/${programSlug}`,
                },
                ...subs.map((sub) => {
                  const subKey = eventKey({
                    slug: sub.slug,
                    parentSlug: programSlug,
                  });
                  return {
                    value: subKey,
                    label: sub.cancelled
                      ? `${sub.title} (cancelled)`
                      : sub.published
                        ? sub.title
                        : `${sub.title} (draft)`,
                    href: `/dashboard/events/${subKey}`,
                  };
                }),
              ]}
            />
          </div>
        )}
        <div className={styles.titleLine}>
          <h1 className={styles.title}>{event.title}</h1>
          {!event.published && <Chip tone="yellow">Draft</Chip>}
          {event.cancelled && <Chip tone="red">Cancelled</Chip>}
          {live && <Chip tone="green">Live now</Chip>}
          {ended && <Chip>Ended</Chip>}
        </div>
        <p className={styles.meta}>
          <span>
            {formatEventWhen(event.startsAt, event.endsAt, event.timezone)}
          </span>
          <span className={styles.metaRest}>
            {event.kind === "irl"
              ? "In person"
              : event.parentTitle
                ? "Online"
                : "YSWS"}
            <span className={styles.dot} aria-hidden="true" />
            {event.parentTitle ? `Part of ${event.parentTitle}` : event.orgName}
          </span>
        </p>
        {!event.published && !event.cancelled && (
          <div className={styles.draft}>
            <p className={styles.draftText}>
              Draft, only organizers can see it.
              <Hint>
                Publishing opens the page and RSVPs. It can&apos;t be undone.
              </Hint>
            </p>
            <PublishEventButton slug={key} />
          </div>
        )}
        <Tabs
          label="Event sections"
          items={[
            { href: base, label: "Overview", exact: true },
            { href: `${base}/roster`, label: "Guests", count: rsvpCount },
            // A cancelled event takes no more RSVPs.
            ...(event.cancelled
              ? []
              : [{ href: `${base}/registration`, label: "Registration" }]),
            // A sub-RSVP wears its program's design.
            ...(event.parentSlug
              ? []
              : [{ href: `${base}/design`, label: "Design" }]),
            { href: `${base}/settings`, label: "Settings" },
          ]}
        />
      </div>
    </>
  );
}

export function EventHeaderSkeleton() {
  return (
    <>
      <TopBar crumbs={[{ label: "Events", href: "/dashboard" }]} />
      <div className={styles.head} aria-busy="true">
        <span className={`${styles.skeleton} ${styles.skeletonTitle}`} />
        <span className={`${styles.skeleton} ${styles.skeletonMeta}`} />
        <div className={styles.skeletonTabs} />
      </div>
    </>
  );
}
