import { getCurrentUser } from "@/lib/auth";
import { canManageEvent, type PublicEvent } from "@/lib/events";
import { canSeeOnlineLink } from "@/lib/rsvp-state";
import { rsvpWindow } from "@/lib/rsvp-window";
import { getMyStatuses } from "@/lib/rsvps";
import { ExternalLink } from "./ExternalLink";
import styles from "./page.module.css";

// The online part of "Where". The link itself only goes to people who may see
// it, so it is never in the HTML anyone else gets.
export async function OnlineFact({ event }: { event: PublicEvent }) {
  if (!event.onlineUrl) return null;
  const user = await getCurrentUser();
  const [statuses, isOrganizer] = user
    ? await Promise.all([
        getMyStatuses([event.id], user.id),
        canManageEvent(user.id, event.id),
      ])
    : [null, false];

  if (canSeeOnlineLink(statuses?.get(event.id) ?? null, isOrganizer)) {
    return (
      <span
        className={event.locationDisplay ? styles.factSub : styles.factMain}
      >
        <ExternalLink href={event.onlineUrl} />
      </span>
    );
  }

  const canStillJoin =
    !event.cancelled && rsvpWindow(event, new Date()) !== "closed";
  if (event.locationDisplay) {
    return (
      <span className={styles.factSub}>
        {canStillJoin ? "Online link shows once you're going" : "Also online"}
      </span>
    );
  }
  return (
    <>
      <span className={styles.factMain}>Online</span>
      {canStillJoin && (
        <span className={styles.factSub}>
          Link shows once you&apos;re going
        </span>
      )}
    </>
  );
}
