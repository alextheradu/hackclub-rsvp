import Link from "next/link";
import { capacityTone } from "@/lib/event-list";
import {
  canHaveSubRsvps,
  type EventSummary,
  type PublicEvent,
} from "@/lib/events";
import type { FeedbackSummary } from "@/lib/feedback";
import { eventCountdown, formatEventWhen, timeAgo } from "@/lib/format";
import type { RosterEntry } from "@/lib/roster";
import type { TimelinePoint } from "@/lib/rsvp-timeline";
import type { RsvpSummary } from "@/lib/rsvps";
import { rsvpRate, type ViewStats } from "@/lib/views";
import { eventKey, eventUrl } from "@/lib/slug";
import buttons from "@/components/buttons.module.css";
import { Chip } from "@/components/Chip";
import { ShareLink } from "../ShareLink";
import { RsvpChart } from "./RsvpChart";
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
  now,
}: Props) {
  const going = counts.confirmedCount;
  const total = going + counts.waitlistedCount;
  const left =
    event.capacity === null ? null : Math.max(event.capacity - going, 0);
  const base = `/dashboard/events/${eventKey(event)}`;
  const rosterHref = `${base}/roster`;
  const lastWeek = timeline.slice(-7).reduce((sum, p) => sum + p.added, 0);
  const fill =
    event.capacity === null ? null : Math.round((going / event.capacity) * 100);
  const rate = rsvpRate(views.rsvpsSinceFirstView, views.visitors);

  return (
    <div className={styles.overview}>
      {event.cancelled ? (
        <p className={styles.notice} role="status">
          Cancelled. RSVPs closed, everyone emailed.
        </p>
      ) : (
        <section aria-labelledby="share-heading">
          <h2 id="share-heading" className="sr-only">
            Public page
          </h2>
          <ShareLink url={eventUrl(event)} />
          {!event.published && (
            <p className={styles.recentEmpty}>
              This link only works for organizers until you publish.
            </p>
          )}
          <div className={styles.shortcuts}>
            {/* A sub-RSVP wears its program's design. */}
            {!event.parentSlug && (
              <Link
                className={`${buttons.btn} ${buttons.ghost}`}
                href={`${base}/design`}
              >
                Design page
              </Link>
            )}
            <Link
              className={`${buttons.btn} ${buttons.ghost}`}
              href={`${base}/settings`}
            >
              Edit details
            </Link>
            <a
              className={`${buttons.btn} ${buttons.ghost}`}
              href={`${base}/roster.csv`}
            >
              Export CSV
            </a>
          </div>
        </section>
      )}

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
        </div>
        <div>
          <dt>Spots left</dt>
          <dd>
            {left === null ? (
              <span className={styles.unset}>No limit</span>
            ) : (
              left
            )}
            {fill !== null && (
              <span className={styles.statRest}> · {fill}% full</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Waitlist</dt>
          <dd data-tone={counts.waitlistedCount > 0 ? "yellow" : undefined}>
            {counts.waitlistedCount}
          </dd>
        </div>
        <div>
          <dt>Last 7 days</dt>
          <dd>+{lastWeek}</dd>
        </div>
        <div>
          <dt title="People who opened the public page, counted once a day each. Organizers and link previews aren't counted.">
            Visitors
          </dt>
          <dd>
            {views.visitors}
            <span className={styles.statRest}>
              {" "}
              · {views.visitorsThisWeek} this week
            </span>
          </dd>
        </div>
        <div>
          <dt title="Visitors who went on to RSVP.">RSVP rate</dt>
          <dd>
            {rate === null ? (
              <span className={styles.unset}>Not enough data</span>
            ) : (
              `${rate}%`
            )}
          </dd>
        </div>
        <div>
          <dt title="People who RSVPed and then left.">Dropped out</dt>
          <dd>{views.droppedOut}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd className={styles.statText}>
            {event.cancelled
              ? "Cancelled"
              : !event.published
                ? "Draft"
                : (eventCountdown(event.startsAt, event.endsAt, now) ?? "Open")}
          </dd>
        </div>
      </dl>

      <div className={styles.grid}>
        <section className={styles.panel} aria-labelledby="rsvps-heading">
          <h2 id="rsvps-heading" className="sr-only">
            Activity
          </h2>
          <RsvpChart points={timeline} capacity={event.capacity} />

          <div className={styles.recent}>
            <h3 className={styles.recentHeading}>Latest</h3>
            {recent.length === 0 ? (
              <p className={styles.recentEmpty}>
                {event.cancelled
                  ? "Nobody RSVPed."
                  : event.published
                    ? "No RSVPs yet. Share the link to get some."
                    : "No RSVPs yet. Publish the event to open them."}
              </p>
            ) : (
              <ul className={styles.recentList}>
                {recent.map((entry) => (
                  <li key={entry.rsvpId} className={styles.recentRow}>
                    <span className={styles.recentName}>
                      {entry.name ?? entry.email}
                    </span>
                    {entry.status === "waitlisted" && (
                      <Chip tone="yellow" tilt={false}>
                        Waitlist
                      </Chip>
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
            )}
            {total > 0 && (
              <Link className={styles.more} href={rosterHref}>
                See all {plural(total, "RSVP", "RSVPs")}
                <span aria-hidden="true">→</span>
              </Link>
            )}
          </div>
        </section>

        <section aria-labelledby="details-heading">
          <div className={styles.detailsHead}>
            <h2 id="details-heading" className={styles.label}>
              Details
            </h2>
            {!event.cancelled && (
              <Link className={styles.more} href={`${base}/settings`}>
                Edit
              </Link>
            )}
          </div>
          <dl className={styles.details}>
            <div>
              <dt>When</dt>
              <dd>
                {formatEventWhen(event.startsAt, event.endsAt, event.timezone)}
              </dd>
            </div>
            <div>
              <dt>Where</dt>
              <dd>
                {event.locationDisplay ??
                  (event.onlineUrl ? (
                    <a
                      href={event.onlineUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {event.onlineUrl.replace(/^https?:\/\//, "")}
                    </a>
                  ) : (
                    <span className={styles.unset}>
                      {event.kind === "irl" ? "Not set" : "Online"}
                    </span>
                  ))}
              </dd>
            </div>
            <div>
              <dt>Capacity</dt>
              <dd>
                {event.capacity === null ? (
                  <span className={styles.unset}>No limit</span>
                ) : (
                  event.capacity
                )}
              </dd>
            </div>
            <div>
              <dt>Website</dt>
              <dd>
                {event.website ? (
                  <a
                    href={event.website}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {event.website.replace(/^https?:\/\//, "")}
                  </a>
                ) : (
                  <span className={styles.unset}>None</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Org</dt>
              <dd>{event.orgName}</dd>
            </div>
          </dl>
        </section>
      </div>

      {subs && (
        <section className={styles.panel} aria-labelledby="subs-heading">
          <div className={styles.recent}>
            <h2 id="subs-heading" className={styles.recentHeading}>
              Events in this program
            </h2>
            {subs.length === 0 ? (
              <p className={styles.recentEmpty}>
                None yet. A kickoff call or a workshop gets its own page and
                RSVP list here.
              </p>
            ) : (
              <ul className={styles.recentList}>
                {subs.map((sub) => (
                  <li key={sub.id} className={styles.recentRow}>
                    <Link
                      className={styles.recentName}
                      href={`/dashboard/events/${eventKey({ slug: sub.slug, parentSlug: event.slug })}`}
                    >
                      {sub.title}
                    </Link>
                    {sub.cancelled ? (
                      <Chip tone="red" tilt={false}>
                        Cancelled
                      </Chip>
                    ) : (
                      !sub.published && (
                        <Chip tone="yellow" tilt={false}>
                          Draft
                        </Chip>
                      )
                    )}
                    <span className={styles.recentTime}>
                      {sub.confirmedCount} going
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {canHaveSubRsvps(event) && (
              <Link
                className={styles.more}
                href={`/dashboard/events/new?parent=${event.slug}`}
              >
                Add an event
                <span aria-hidden="true">→</span>
              </Link>
            )}
          </div>
        </section>
      )}

      {(event.feedbackEnabled || feedback.count > 0) && (
        <section className={styles.panel} aria-labelledby="feedback-heading">
          <div className={styles.recent}>
            <h2 id="feedback-heading" className={styles.recentHeading}>
              Feedback
            </h2>
            {feedback.count === 0 ? (
              <p className={styles.recentEmpty}>
                No answers yet. Confirmed attendees are asked once the event
                ends.
              </p>
            ) : (
              <>
                <p className={styles.feedbackScore}>
                  {feedback.average?.toFixed(1)}
                  <span className={styles.statRest}>
                    {" "}
                    / 5 · {plural(feedback.count, "answer", "answers")}
                  </span>
                </p>
                <ul className={styles.recentList}>
                  {feedback.latest.map((entry) => (
                    <li key={entry.rsvpId} className={styles.feedbackRow}>
                      <span className={styles.recentName}>
                        <Chip tone="green" tilt={false}>
                          {entry.rating}/5
                        </Chip>{" "}
                        {entry.name ?? entry.email}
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
              </>
            )}
          </div>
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
      <div className={styles.grid}>
        <span className={`${styles.skeleton} ${styles.skeletonPanel}`} />
        <span className={`${styles.skeleton} ${styles.skeletonPanel}`} />
      </div>
    </div>
  );
}
