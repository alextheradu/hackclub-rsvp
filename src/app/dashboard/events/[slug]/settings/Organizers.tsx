import type { Organizer, PendingInvite } from "@/lib/event-organizers";
import { FormRow } from "../../_components/FormRow";
import form from "../../_components/form.module.css";
import { SettingsSection } from "../_components/SettingsSection";
import { cancelInviteAction, removeOrganizerAction } from "../actions";
import styles from "../settings.module.css";
import { AddOrganizer } from "./AddOrganizer";
import { RemoveButton } from "./RemoveButton";
import { REMOVED_STATUS_ID } from "./status-id";

export function Organizers({
  slug,
  userId,
  organizers,
  invites,
  orgName,
  programTitle,
}: {
  slug: string;
  // Who is looking: their own row says Leave.
  userId: number;
  organizers: Organizer[];
  invites: PendingInvite[];
  orgName: string;
  programTitle: string | null;
}) {
  const from = {
    org: `From ${orgName}`,
    program: `From ${programTitle}`,
  };
  return (
    <SettingsSection
      id="organizers-heading"
      title="Organizers"
      description="Everyone here can edit, publish and cancel this event. Removing someone also turns off API keys and webhooks they made for it."
    >
      <div className={form.group}>
        {organizers.map((person) => {
          const name = person.name ?? person.email;
          return (
            <FormRow key={person.userId} label={name} inline>
              {person.source !== "event" ? (
                <span className={styles.keyMeta}>{from[person.source]}</span>
              ) : person.userId === userId ? (
                <RemoveButton
                  action={removeOrganizerAction.bind(null, slug, userId)}
                  label="Leave"
                  confirmLabel="Leave event"
                  pendingLabel="Leaving…"
                  ariaLabel="Stop organizing this event"
                />
              ) : (
                <RemoveButton
                  action={removeOrganizerAction.bind(null, slug, person.userId)}
                  label="Remove"
                  confirmLabel="Remove organizer"
                  pendingLabel="Removing…"
                  ariaLabel={`Remove ${name}`}
                />
              )}
            </FormRow>
          );
        })}
        {invites.map((invite) => (
          <FormRow key={`invite-${invite.id}`} label={invite.email} inline>
            <div className={styles.keyActions}>
              <span className={styles.keyMeta}>Invited</span>
              <RemoveButton
                action={cancelInviteAction.bind(null, slug, invite.id)}
                label="Cancel"
                confirmLabel="Cancel invite"
                pendingLabel="Cancelling…"
                ariaLabel={`Cancel the invite for ${invite.email}`}
              />
            </div>
          </FormRow>
        ))}
        <AddOrganizer slug={slug} />
        <p id={REMOVED_STATUS_ID} className="sr-only" role="status" />
      </div>
    </SettingsSection>
  );
}
