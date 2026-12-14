"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import buttons from "@/components/buttons.module.css";
import type { RsvpButtonState } from "@/lib/rsvp-state";
import {
  cancelAction,
  notificationsAction,
  rsvpAction,
  type RsvpFormState,
} from "./actions";
import styles from "./page.module.css";

type Props = {
  slug: string;
  state: RsvpButtonState;
  capacity: number | null;
  confirmedCount: number;
  waitlistedCount: number;
  buttonLabel: string | null;
  showCount: boolean;
  countdown: string | null;
  verifiedOnly: boolean;
  muted: boolean;
};

const STATUS: Partial<Record<RsvpButtonState, string>> = {
  confirmed: "You're going",
  waitlisted: "You're on the waitlist",
  closed: "RSVPs are closed",
};

const NOTES: Partial<Record<RsvpButtonState, string>> = {
  confirmed: "Check your email for the details.",
  waitlisted: "You get the spot automatically if one opens.",
  full: "Full. Join the waitlist and you get in if a spot opens.",
  signed_out: "Sign in with Hack Club, one tap.",
};

function SubmitButton({
  idle,
  pending,
  variant,
}: {
  idle: string;
  pending: string;
  variant: "primary" | "ghost";
}) {
  const status = useFormStatus();

  return (
    <button
      type="submit"
      className={`${buttons.btn} ${buttons[variant]} ${variant === "primary" ? styles.cta : styles.secondary}`}
      disabled={status.pending}
      aria-busy={status.pending}
    >
      {status.pending ? pending : idle}
    </button>
  );
}

function MuteButton({ muted }: { muted: boolean }) {
  const status = useFormStatus();
  return (
    <button
      type="submit"
      className={styles.muteToggle}
      disabled={status.pending}
      aria-busy={status.pending}
    >
      {muted
        ? "Updates muted. Turn emails and DMs back on"
        : "Mute emails and DMs for this event"}
    </button>
  );
}

export function RsvpAction({
  slug,
  state,
  capacity,
  confirmedCount,
  waitlistedCount,
  buttonLabel,
  showCount,
  countdown,
  verifiedOnly,
  muted,
}: Props) {
  const [form, formAction] = useActionState(rsvpAction.bind(null, slug), {
    message: null,
  } as RsvpFormState);

  if (state === "cancelled") return null;

  const spotsLeft =
    capacity === null ? null : Math.max(capacity - confirmedCount, 0);
  const canRsvp =
    state === "open" || state === "signed_out" || state === "full";
  const mine = state === "confirmed" || state === "waitlisted";

  return (
    <div className={styles.panelBody}>
      {countdown && <p className={styles.countdown}>{countdown}</p>}

      {STATUS[state] && (
        <p className={styles.status} data-state={state} role="status">
          {STATUS[state]}
        </p>
      )}

      {showCount && (
        <div className={styles.count}>
          <p className={styles.countLine}>
            <span className={styles.countNum}>{confirmedCount}</span> going
            {capacity !== null && (
              <span className={styles.countRest}>
                {spotsLeft === 0 ? "Full" : `${spotsLeft} left`}
              </span>
            )}
          </p>
          {capacity !== null && (
            <span
              className={styles.meter}
              role="meter"
              aria-label="Spots taken"
              aria-valuemin={0}
              aria-valuemax={capacity}
              aria-valuenow={confirmedCount}
            >
              <span
                style={{
                  transform: `scaleX(${Math.min(confirmedCount / capacity, 1)})`,
                }}
              />
            </span>
          )}
          {waitlistedCount > 0 && (
            <p className={styles.note}>{waitlistedCount} on the waitlist</p>
          )}
        </div>
      )}

      {canRsvp && (
        <form action={formAction}>
          <SubmitButton
            idle={state === "full" ? "Join waitlist" : (buttonLabel ?? "RSVP")}
            pending="One sec…"
            variant="primary"
          />
        </form>
      )}

      {mine && (
        <form action={cancelAction.bind(null, slug)}>
          <SubmitButton
            idle={state === "confirmed" ? "Cancel RSVP" : "Leave waitlist"}
            pending="Cancelling…"
            variant="ghost"
          />
        </form>
      )}

      {mine && (
        // Turns notifications on when muted, off when not.
        <form action={notificationsAction.bind(null, slug, muted)}>
          <MuteButton muted={muted} />
        </form>
      )}

      {form.message && (
        <p className={styles.formError} role="alert">
          {form.message}
        </p>
      )}

      {NOTES[state] && <p className={styles.note}>{NOTES[state]}</p>}
      {verifiedOnly && canRsvp && (
        <p className={styles.note}>Verified Hack Club members only.</p>
      )}
    </div>
  );
}
