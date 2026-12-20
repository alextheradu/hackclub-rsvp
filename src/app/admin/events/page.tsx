import type { Metadata } from "next";
import { Suspense } from "react";
import { listAllEvents } from "@/lib/admin";
import { formatEventWhen } from "@/lib/format";
import buttons from "@/components/buttons.module.css";
import { Hint } from "@/components/Hint";
import { Chip } from "@/components/Chip";
import { ConfirmButton } from "@/components/ConfirmButton";
import {
  cancelEventAdminAction,
  leaveEventAction,
  manageEventAction,
} from "../actions";
import styles from "../admin.module.css";
import { requireAdmin } from "../data";
import { DeleteEventButton } from "./DeleteEventButton";

export const metadata: Metadata = { title: "Events" };

type Props = PageProps<"/admin/events">;

async function EventRows({ searchParams }: Pick<Props, "searchParams">) {
  const admin = await requireAdmin();
  const { q } = await searchParams;
  const search = typeof q === "string" ? q : "";
  const events = await listAllEvents(admin.id, search);

  return (
    <>
      <form className={styles.search} role="search">
        <input
          type="search"
          name="q"
          defaultValue={search}
          placeholder="Search title, slug or org"
          aria-label="Search events"
        />
        <button type="submit" className={`${buttons.btn} ${buttons.ghost}`}>
          Search
        </button>
          <Hint>
            Manage adds you to the event&apos;s org as an admin, so its
            dashboard, roster and settings open as usual; Leave undoes that.
            Cancel emails everyone going. Delete removes the event, its RSVPs
            and its custom domain for good; for a YSWS, the events under it
            too. Shows the newest 200.
          </Hint>
      </form>

      {events.length === 0 ? (
        <p className={styles.empty}>No events match.</p>
      ) : (
        <ul className={styles.list}>
          {events.map((event) => {
            // A sub-RSVP's public address sits under its program's.
            const path = event.key.replace(".", "/");
            return (
              <li key={event.key} className={styles.row}>
                <div className={styles.main}>
                  <span className={styles.name}>{event.title}</span>
                  <span className={styles.meta}>
                    <span className={styles.mono}>{path}</span> ·{" "}
                    {event.orgName} ·{" "}
                    {formatEventWhen(event.startsAt, null, event.timezone)}
                  </span>
                  <span className={`${styles.meta} ${styles.mono}`}>
                    {event.confirmed} going · {event.waitlisted} waitlisted
                  </span>
                </div>
                <Chip tone={event.kind === "irl" ? "cyan" : "orange"}>
                  {event.kind === "irl" ? "IRL" : "YSWS"}
                </Chip>
                {!event.published && <Chip tone="yellow">Draft</Chip>}
                {event.cancelled && <Chip tone="red">Cancelled</Chip>}
                <div className={styles.actions}>
                  <a
                    className={`${buttons.btn} ${buttons.ghost}`}
                    href={`/${path}`}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`View ${event.title}'s public page`}
                  >
                    View
                  </a>
                  <form action={manageEventAction}>
                    <input type="hidden" name="slug" value={event.key} />
                    <button
                      type="submit"
                      className={`${buttons.btn} ${buttons.ghost}`}
                      aria-label={`${event.member ? "Open" : "Manage"} ${event.title}`}
                    >
                      {event.member ? "Open" : "Manage"}
                    </button>
                  </form>
                  {event.joined && (
                    <form action={leaveEventAction}>
                      <input type="hidden" name="slug" value={event.key} />
                      <button
                        type="submit"
                        className={`${buttons.btn} ${buttons.ghost}`}
                        aria-label={`Leave ${event.title}'s org`}
                      >
                        Leave
                      </button>
                    </form>
                  )}
                  {!event.cancelled && (
                    <form action={cancelEventAdminAction}>
                      <input type="hidden" name="slug" value={event.key} />
                      <ConfirmButton
                        label="Cancel"
                        confirmLabel="Cancel & notify"
                        pendingLabel="Cancelling…"
                        ariaLabel={`Cancel ${event.title}`}
                      />
                    </form>
                  )}
                  <DeleteEventButton slug={event.key} title={event.title} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export default function AdminEventsPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<p className={styles.empty}>Loading…</p>}>
      <EventRows searchParams={searchParams} />
    </Suspense>
  );
}
