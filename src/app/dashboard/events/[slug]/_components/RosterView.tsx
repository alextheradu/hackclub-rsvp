import Image from "next/image";
import Link from "next/link";
import type { PublicEvent } from "@/lib/events";
import type { Question } from "@/lib/questions";
import type { RosterCounts, RosterEntry } from "@/lib/roster";
import { eventKey } from "@/lib/slug";
import {
  rosterHref,
  type RosterFilter,
  type RosterStatus,
} from "@/lib/roster-filter";
import buttons from "@/components/buttons.module.css";
import { Chip, type ChipTone } from "@/components/Chip";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Hint } from "@/components/Hint";
import { BroadcastForm } from "../BroadcastForm";
import { deleteRsvpAction, letInAction, removeGuestAction } from "../actions";
import dash from "../../../page.module.css";
import styles from "../roster.module.css";
import { RosterSearch } from "./RosterSearch";

const STATUS_LABEL: Record<RosterStatus, string> = {
  confirmed: "Going",
  waitlisted: "Waitlist",
  cancelled: "Cancelled",
};

const EMPTY_STATUS: Record<RosterStatus, string> = {
  confirmed: "Nobody going yet.",
  waitlisted: "Nobody on the waitlist.",
  cancelled: "No cancelled RSVPs.",
};

const STATUS_TONE: Record<RosterStatus, ChipTone> = {
  confirmed: "green",
  waitlisted: "yellow",
  cancelled: "neutral",
};

function formatDate(
  date: Date,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
): string {
  try {
    return new Intl.DateTimeFormat("en-US", { ...options, timeZone }).format(
      date,
    );
  } catch {
    return new Intl.DateTimeFormat("en-US", {
      ...options,
      timeZone: "UTC",
    }).format(date);
  }
}

// Someone who only ever used Slack has no email.
function displayName(entry: RosterEntry): string {
  return entry.name ?? entry.email ?? entry.slackId ?? "Someone";
}

function Avatar({ entry }: { entry: RosterEntry }) {
  return (
    <span className={styles.avatar} aria-hidden="true">
      {entry.avatarUrl ? (
        <Image
          src={entry.avatarUrl}
          alt=""
          width={32}
          height={32}
          unoptimized
          referrerPolicy="no-referrer"
        />
      ) : (
        displayName(entry).trim().charAt(0).toUpperCase() || "?"
      )}
    </span>
  );
}

function Answers({
  entry,
  questions,
}: {
  entry: RosterEntry;
  questions: Question[];
}) {
  const answered = questions.filter(
    (q) => entry.answers[q.id] !== undefined && entry.answers[q.id] !== "",
  );
  if (answered.length === 0) return null;
  return (
    <details className={styles.answers}>
      <summary>Answers</summary>
      <dl>
        {answered.map((q) => {
          const answer = entry.answers[q.id];
          return (
            <div key={q.id}>
              <dt>{q.label}</dt>
              <dd>
                {typeof answer === "boolean" ? (answer ? "Yes" : "No") : answer}
              </dd>
            </div>
          );
        })}
      </dl>
    </details>
  );
}

function RosterRow({
  entry,
  questions,
  timeZone,
  slug,
  canChange,
  canDelete,
}: {
  entry: RosterEntry;
  questions: Question[];
  timeZone: string;
  slug: string;
  canChange: boolean;
  canDelete: boolean;
}) {
  const name = displayName(entry);
  const live = canChange && entry.status !== "cancelled";
  return (
    <li
      className={styles.row}
      data-status={entry.status}
      data-actions={canChange || canDelete ? "" : undefined}
    >
      <Avatar entry={entry} />
      <div className={styles.person}>
        <span className={styles.name}>{name}</span>
        {entry.name && entry.email && (
          <span className={styles.email}>{entry.email}</span>
        )}
      </div>
      <span className={styles.slack}>
        {entry.slackId && <span className="sr-only">Slack ID </span>}
        {entry.slackId}
      </span>
      <span className={styles.status}>
        <Chip tone={STATUS_TONE[entry.status]}>
          {STATUS_LABEL[entry.status]}
        </Chip>
      </span>
      <time
        className={styles.date}
        dateTime={entry.rsvpedAt.toISOString()}
        title={`RSVPed ${formatDate(entry.rsvpedAt, timeZone, { dateStyle: "medium", timeStyle: "short" })}`}
      >
        {formatDate(entry.rsvpedAt, timeZone, {
          month: "short",
          day: "numeric",
        })}
      </time>
      {(live || canDelete) && (
        <div className={styles.actions}>
          {live && (
            <form
              action={removeGuestAction.bind(null, slug)}
              className={styles.rare}
            >
              <input type="hidden" name="rsvpId" value={entry.rsvpId} />
              <ConfirmButton
                label="Remove"
                confirmLabel="Remove guest"
                pendingLabel="Removing…"
                ariaLabel={`Remove ${name}`}
              />
            </form>
          )}
          {canDelete && (
            <form
              action={deleteRsvpAction.bind(null, slug)}
              className={styles.rare}
            >
              <input type="hidden" name="rsvpId" value={entry.rsvpId} />
              <ConfirmButton
                label="Delete"
                confirmLabel="Delete forever"
                pendingLabel="Deleting…"
                ariaLabel={`Delete ${name}'s RSVP`}
              />
            </form>
          )}
          {live && entry.status === "waitlisted" && (
            <form action={letInAction.bind(null, slug)}>
              <input type="hidden" name="rsvpId" value={entry.rsvpId} />
              <ConfirmButton
                label="Let in"
                confirmLabel="Add a spot"
                pendingLabel="Letting in…"
                ariaLabel={`Let in ${name}`}
                tone="default"
              />
            </form>
          )}
        </div>
      )}
      <Answers entry={entry} questions={questions} />
    </li>
  );
}

export function RosterSkeleton() {
  return (
    <div aria-hidden="true">
      <div className={styles.toolbar}>
        <span className={`${dash.skeleton} ${styles.skeletonInput}`} />
        <span className={`${dash.skeleton} ${styles.skeletonButton}`} />
      </div>
      <div className={styles.statusFilter}>
        <span className={`${dash.skeleton} ${styles.skeletonTabs}`} />
      </div>
      <ul className={dash.list}>
        {Array.from({ length: 6 }, (_, i) => (
          <li key={i} className={styles.skeletonRow}>
            <span className={`${dash.skeleton} ${styles.avatar}`} />
            <span className={styles.person}>
              <span className={`${dash.skeleton} ${dash.skeletonLine}`} />
              <span className={`${dash.skeleton} ${dash.skeletonLineShort}`} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Props = {
  event: PublicEvent;
  filter: RosterFilter;
  roster: RosterEntry[];
  counts: RosterCounts;
  // Everyone going or waitlisted, or null when the event can't be messaged.
  recipients: number | null;
  // False once the event is cancelled or over.
  canChange: boolean;
  // Site admins only.
  canDelete?: boolean;
};

export function RosterView({
  event,
  filter,
  roster,
  counts,
  recipients,
  canChange,
  canDelete = false,
}: Props) {
  const key = eventKey(event);
  const base = `/dashboard/events/${key}/roster`;
  const statuses: RosterStatus[] = ["confirmed", "waitlisted"];
  if (counts.cancelled > 0 || filter.status === "cancelled")
    statuses.push("cancelled");

  if (counts.all === 0 && !filter.q) {
    return <p className={styles.emptyRoster}>No RSVPs yet.</p>;
  }

  return (
    <>
      <RosterSearch
        base={base}
        status={filter.status}
        q={filter.q ?? ""}
        tabs={[
          { label: "All", count: counts.all },
          ...statuses.map((status) => ({
            status,
            label: STATUS_LABEL[status],
            count: counts[status],
          })),
        ]}
      >
        {recipients !== null && (
          <details className={styles.compose}>
            <summary className={buttons.btn}>Message guests</summary>
            <div className={styles.composePanel}>
              <div className={styles.composeHead}>
                <p className={styles.composeTitle}>
                  Message everyone going or waitlisted
                </p>
                <Hint>
                  Sent by email and Slack DM, skipping anyone who muted this
                  event. Up to 3 a day.
                </Hint>
              </div>
              <BroadcastForm slug={key} recipients={recipients} />
            </div>
          </details>
        )}
        <a
          className={buttons.btn}
          href={`/dashboard/events/${key}/roster.csv`}
          download
        >
          Export CSV
        </a>
      </RosterSearch>

      {roster.length === 0 ? (
        <p className={styles.emptyRoster}>
          {filter.q ? (
            <>
              Nobody matches “{filter.q}”.{" "}
              <Link href={rosterHref(base, { status: filter.status })}>
                Clear search
              </Link>
            </>
          ) : filter.status ? (
            EMPTY_STATUS[filter.status]
          ) : (
            "No RSVPs yet."
          )}
        </p>
      ) : (
        <ul className={dash.list}>
          {roster.map((entry) => (
            <RosterRow
              key={entry.rsvpId}
              entry={entry}
              questions={event.questions}
              timeZone={event.timezone}
              slug={key}
              canChange={canChange}
              canDelete={canDelete}
            />
          ))}
        </ul>
      )}
    </>
  );
}
