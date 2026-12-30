import Link from "next/link";
import { capacityTone } from "@/lib/event-list";
import {
  canHaveSubRsvps,
  type EventSummary,
  type PublicEvent,
} from "@/lib/events";
import type { FeedbackSummary } from "@/lib/feedback";
import { timeAgo } from "@/lib/format";
import type { RosterEntry } from "@/lib/roster";
import type { TimelinePoint } from "@/lib/rsvp-timeline";
import type { RsvpSummary } from "@/lib/rsvps";
import { rsvpRate, type Source, type ViewStats } from "@/lib/views";
import { eventKey, eventUrl } from "@/lib/slug";
import { Chip } from "@/components/Chip";
import { Hint } from "@/components/Hint";
import { ShareLink } from "../ShareLink";
import { RsvpChart } from "./RsvpChart";
import form from "../../_components/form.module.css";
import styles from "../overview.module.css";

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

type Props = {
  event: PublicEvent;
  counts: Pick<RsvpSummary, "confirmedCount" | "waitlistedCount">;
  recent: RosterEntry[];
  timeline: TimelinePoint[];
  feedback: FeedbackSummary;
  // The events under a program, or null for an event that can't have any.
  subs: EventSummary[] | null;
  views: ViewStats;
  sources: Source[];
  now: Date;
};

export function OverviewView({
  event,
  counts,
  recent,
  timeline,
  feedback,
  subs,
  views,
  sources,
  now,
}: Props) {
  const going = counts.confirmedCount;
  const total = going + counts.waitlistedCount;
  const base = `/dashboard/events/${eventKey(event)}`;
  const rosterHref = `${base}/roster`;
  const rate = rsvpRate(views.rsvpsSinceFirstView, views.visitors);
  const addHref = canHaveSubRsvps(event)
    ? `/dashboard/events/new?parent=${event.slug}`
    : null;

  return (
    <div className={styles.overview}>
      {event.cancelled ? (
        <p className={styles.notice} role="status">
          Cancelled. RSVPs closed, everyone on Slack told.
        </p>
      ) : (
        <section aria-labelledby="share-heading">
          <h2 id="share-heading" className="sr-only">
            Public page
          </h2>
          <ShareLink url={eventUrl(event)} draft={!event.published} />
        </section>
      )}

      {/* Nobody can RSVP to a draft, so there is nothing to count yet. */}
      {event.published && (
        <dl className={styles.stats}>
          <div>
            <dt>Going</dt>
            <dd>
              {going}
              {event.capacity !== null && (
                <span className={styles.statRest}> / {event.capacity}</span>
              )}
            </dd>
            {event.capacity !== null && (
              <span
                className={styles.bar}
                data-tone={capacityTone(going, event.capacity)}
                role="meter"
                aria-label="Seats taken"
                aria-valuemin={0}
                aria-valuemax={event.capacity}
                aria-valuenow={going}
              >
                <span
                  style={{
                    transform: `scaleX(${Math.min(going / event.capacity, 1)})`,
                  }}
                />
              </span>
            )}
            {views.droppedOut > 0 && (
              <p className={styles.statNote}>{views.droppedOut} dropped out</p>
            )}
          </div>
          <div>
            <dt>Waitlist</dt>
            <dd data-tone={counts.waitlistedCount > 0 ? "yellow" : undefined}>
              {counts.waitlistedCount}
            </dd>
          </div>
          <div>
            <dt>
              Visitors
              <Hint>
                People who opened the public page, once a day each. Organizers
                and link previews aren&apos;t counted. Add ?ref=slack, or any
                word, to your link to see how many came from it.
              </Hint>
            </dt>
            <dd>{views.visitors}</dd>
            {rate !== null && <p className={styles.statNote}>{rate}% RSVPed</p>}
          </div>
        </dl>
      )}

      {!event.published ? null : recent.length === 0 ? (
        <p className={styles.empty}>
          {event.cancelled ? "Nobody RSVPed." : "No RSVPs yet."}
        </p>
      ) : (
        <section aria-labelledby="rsvps-heading">
          <RsvpChart points={timeline} capacity={event.capacity} />
          <div className={styles.recent}>
            <div className={styles.listHead}>
              <h2 id="rsvps-heading" className={styles.listHeading}>
                Latest
              </h2>
              <Link className={styles.more} href={rosterHref}>
                All {total}
                <span aria-hidden="true">→</span>
              </Link>
            </div>
            <ul className={styles.recentList}>
              {recent.map((entry) => (
                <li key={entry.rsvpId} className={styles.recentRow}>
                  <span className={styles.recentName}>
                    {entry.name ?? entry.email ?? entry.slackId}
                  </span>
                  {entry.status === "waitlisted" && (
                    <Chip tone="yellow">Waitlist</Chip>
                  )}
                  <time
                    className={styles.recentTime}
                    dateTime={entry.rsvpedAt.toISOString()}
                  >
                    {timeAgo(entry.rsvpedAt, now, event.timezone)}
                  </time>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {sources.length > 0 && (
        <section aria-labelledby="sources-heading">
          <div className={styles.listHead}>
            <h2 id="sources-heading" className={styles.listHeading}>
              Sources
            </h2>
          </div>
          <ul className={styles.recentList}>
            {sources.map(({ ref, visitors, rsvps }) => (
              <li key={ref} className={styles.recentRow}>
                <span className={styles.recentName}>{ref}</span>
                <span className={styles.recentTime}>
                  {/* The Slack button RSVPs without a visit. */}
                  {visitors > 0 &&
                    `${plural(visitors, "visitor", "visitors")} · `}
                  {plural(rsvps, "RSVP", "RSVPs")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {subs && (subs.length > 0 || addHref) && (
        <section aria-labelledby="subs-heading">
          <h2 id="subs-heading" className={styles.sectionHeading}>
            Events
          </h2>
          <div className={styles.listGroup}>
            {subs.map((sub) => (
              <div key={sub.id} className={styles.recentRow}>
                <Link
                  className={styles.recentName}
                  href={`/dashboard/events/${eventKey({ slug: sub.slug, parentSlug: event.slug })}`}
                >
                  {sub.title}
                </Link>
                {sub.cancelled ? (
                  <Chip tone="red">Cancelled</Chip>
                ) : (
                  !sub.published && <Chip tone="yellow">Draft</Chip>
                )}
                <span className={styles.recentTime}>
                  {sub.confirmedCount} going
                </span>
              </div>
            ))}
            {addHref && (
              <Link className={form.addRow} href={addHref}>
                Add an event
              </Link>
            )}
          </div>
        </section>
      )}

      {feedback.count > 0 && (
        <section aria-labelledby="feedback-heading">
          <div className={styles.listHead}>
            <h2 id="feedback-heading" className={styles.listHeading}>
              Feedback
            </h2>
            <span className={styles.recentTime}>
              {feedback.average?.toFixed(1)} / 5 ·{" "}
              {plural(feedback.count, "answer", "answers")}
            </span>
          </div>
          <ul className={styles.recentList}>
            {feedback.latest.map((entry) => (
              <li key={entry.rsvpId} className={styles.feedbackRow}>
                <span className={styles.recentName}>
                  <Chip
                    tone={
                      entry.rating > 3
                        ? "green"
                        : entry.rating === 3
                          ? "yellow"
                          : "red"
                    }
                  >
                    {entry.rating}/5
                  </Chip>{" "}
                  {entry.name ?? entry.email ?? "Someone"}
                  <time
                    className={styles.recentTime}
                    dateTime={entry.at.toISOString()}
                  >
                    {" · "}
                    {timeAgo(entry.at, now, event.timezone)}
                  </time>
                </span>
                <p className={styles.feedbackComment}>{entry.comment}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function OverviewSkeleton() {
  return (
    <div
      className={styles.overview}
      aria-busy="true"
      aria-label="Loading overview"
    >
      <span className={`${styles.skeleton} ${styles.skeletonShare}`} />
      <span className={`${styles.skeleton} ${styles.skeletonShare}`} />
      <span className={`${styles.skeleton} ${styles.skeletonPanel}`} />
    </div>
  );
}
