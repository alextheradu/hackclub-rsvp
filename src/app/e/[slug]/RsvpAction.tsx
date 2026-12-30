"use client";

import { useActionState, useEffect, useSyncExternalStore } from "react";
import { useFormStatus } from "react-dom";
import buttons from "@/components/buttons.module.css";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Hint } from "@/components/Hint";
import { askingSite, signInFromPopup, tellSite } from "@/lib/popup";
import { ANSWER_MAX, type Question } from "@/lib/questions";
import type { RsvpButtonState } from "@/lib/rsvp-state";
import { eventKey } from "@/lib/slug";
import {
  cancelAction,
  notificationsAction,
  rsvpAction,
  updateAnswersAction,
  type RsvpFormState,
} from "./actions";
import styles from "./page.module.css";
import { ShareButton } from "./ShareButton";

type Props = {
  slug: string;
  // The sub-RSVP under slug that this panel is for, or null for slug itself.
  sub: string | null;
  // For a sub-RSVP: the program it is part of.
  parent: { title: string; url: string } | null;
  state: RsvpButtonState;
  // When RSVPs open, in words, while the state is "soon".
  opens: string | null;
  // The event is over, so there is nothing left to do but look.
  ended: boolean;
  // True on a program whose sub-RSVPs are cancelled for whoever leaves it.
  leavingEndsSubs: boolean;
  capacity: number | null;
  confirmedCount: number;
  waitlistedCount: number;
  buttonLabel: string | null;
  showCount: boolean;
  countdown: string | null;
  verifiedOnly: boolean;
  muted: boolean;
  // False without a linked Slack account: DMs are the only way we tell people.
  reachable: boolean;
  questions: Question[];
  // The person's answers as form values, or null when they can't edit them.
  savedAnswers: Record<string, string> | null;
  title: string;
  url: string;
  // Null for an event with no date yet.
  calendarUrl: string | null;
  // The ?ref on the link that brought them here, saved with their RSVP.
  source: string | null;
};

const subscribeNothing = () => () => {};

const STATUS: Partial<Record<RsvpButtonState, string>> = {
  confirmed: "You're going",
  waitlisted: "You're on the waitlist",
  closed: "RSVPs are closed",
};

function SubmitButton({ idle, pending }: { idle: string; pending: string }) {
  const status = useFormStatus();

  return (
    <button
      type="submit"
      className={`${buttons.btn} ${buttons.primary} ${styles.cta}`}
      disabled={status.pending}
      aria-busy={status.pending}
    >
      {status.pending ? pending : idle}
    </button>
  );
}

function QuestionField({
  question,
  value,
  error,
}: {
  question: Question;
  value: string | undefined;
  error: string | undefined;
}) {
  const name = `q_${question.id}`;
  const errorId = `${name}-error`;
  const common = {
    id: name,
    name,
    required: question.required,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? errorId : undefined,
  };

  return (
    <div className={styles.question} data-type={question.type}>
      {question.type === "checkbox" ? (
        <label className={styles.questionCheck}>
          <input type="checkbox" defaultChecked={value === "on"} {...common} />
          <span>{question.label}</span>
        </label>
      ) : (
        <>
          <label htmlFor={name} className={styles.questionLabel}>
            {question.label}
            {!question.required && (
              <span className={styles.questionOptional}> (optional)</span>
            )}
          </label>
          {question.type === "select" ? (
            <select
              // React ignores a changed defaultValue on a select.
              key={value}
              className={styles.questionInput}
              defaultValue={value ?? ""}
              {...common}
            >
              <option value="" disabled={question.required}>
                Choose one
              </option>
              {question.options.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          ) : question.type === "long_text" ? (
            <textarea
              className={styles.questionInput}
              rows={3}
              maxLength={ANSWER_MAX.long_text}
              defaultValue={value}
              {...common}
            />
          ) : (
            <input
              className={styles.questionInput}
              type="text"
              maxLength={ANSWER_MAX.text}
              defaultValue={value}
              {...common}
            />
          )}
        </>
      )}
      {error && (
        <p id={errorId} className={styles.formError}>
          {error}
        </p>
      )}
    </div>
  );
}

function MuteButton({ muted }: { muted: boolean }) {
  const status = useFormStatus();
  return (
    <button
      type="submit"
      className={styles.action}
      disabled={status.pending}
      aria-busy={status.pending}
      title="Slack DMs about this event"
    >
      {muted ? "Unmute updates" : "Mute updates"}
    </button>
  );
}

export function RsvpAction({
  slug,
  sub,
  parent,
  state,
  opens,
  ended,
  leavingEndsSubs,
  capacity,
  confirmedCount,
  waitlistedCount,
  buttonLabel,
  showCount,
  countdown,
  verifiedOnly,
  muted,
  reachable,
  questions,
  savedAnswers,
  title,
  url,
  calendarUrl,
  source,
}: Props) {
  const [form, formAction] = useActionState(rsvpAction.bind(null, slug, sub), {
    message: null,
  } as RsvpFormState);
  const [edit, editAction] = useActionState(
    updateAnswersAction.bind(null, slug, sub),
    { message: null } as RsvpFormState,
  );

  const [cancelled, leaveAction] = useActionState(
    cancelAction.bind(null, slug, sub),
    false,
  );

  // Set only in a window opened from another site, which hears what happened.
  const site = useSyncExternalStore(
    subscribeNothing,
    () => askingSite(),
    () => null,
  );
  const key = eventKey(sub ? { slug: sub, parentSlug: slug } : { slug });

  useEffect(() => {
    if (form.joined) tellSite(key, form.joined);
  }, [form, key]);

  useEffect(() => {
    if (cancelled) tellSite(key, "cancelled");
  }, [cancelled, key]);

  useEffect(() => {
    if (state === "signed_out" && !ended) signInFromPopup();
  }, [state, ended]);

  if (state === "cancelled") return null;

  const spotsLeft =
    capacity === null ? null : Math.max(capacity - confirmedCount, 0);
  const canRsvp =
    !ended && (state === "open" || state === "signed_out" || state === "full");
  const mine = !ended && (state === "confirmed" || state === "waitlisted");
  const status = ended ? "This event has ended" : STATUS[state];

  return (
    <div className={styles.panelBody}>
      {countdown && !ended && <p className={styles.countdown}>{countdown}</p>}

      {status && (
        <div className={styles.statusRow}>
          <p
            className={styles.status}
            data-state={ended ? "closed" : state}
            role="status"
          >
            {status}
          </p>
          {mine && state === "waitlisted" && (
            <Hint>You get the spot automatically if one opens.</Hint>
          )}
        </div>
      )}
      {opens && (
        <p className={styles.status} data-state={state} role="status">
          RSVPs open {opens}
        </p>
      )}
      {state === "parent_required" && parent && (
        <p className={styles.status} data-state={state} role="status">
          RSVP to {parent.title} first
        </p>
      )}

      {/* Someone deciding wants to know if there's room. Anyone else gets the
          number and nothing more. */}
      {showCount && (mine || ended || state === "closed") && (
        <p className={styles.tally}>
          {confirmedCount} {ended ? "RSVPs" : "going"}
          {!ended && waitlistedCount > 0 && ` · ${waitlistedCount} waitlisted`}
        </p>
      )}
      {showCount && (canRsvp || state === "parent_required") && (
        <div className={styles.count}>
          <p className={styles.countLine}>
            <span className={styles.countNum}>{confirmedCount}</span> going
            {capacity !== null && (
              <span className={styles.countRest}>
                {spotsLeft === 0
                  ? waitlistedCount > 0
                    ? `Full · ${waitlistedCount} waitlisted`
                    : "Full"
                  : `${spotsLeft} left`}
              </span>
            )}
          </p>
          {capacity !== null && spotsLeft !== 0 && (
            <span
              className={styles.meter}
              role="meter"
              aria-label="Spots taken"
              aria-valuemin={0}
              aria-valuemax={capacity}
              aria-valuenow={confirmedCount}
            >
              <span
                style={{ transform: `scaleX(${confirmedCount / capacity})` }}
              />
            </span>
          )}
        </div>
      )}

      {canRsvp && (
        <form action={formAction} className={styles.rsvpForm}>
          {source && <input type="hidden" name="ref" value={source} />}
          {state !== "signed_out" &&
            questions.map((question) => (
              <QuestionField
                key={question.id}
                question={question}
                value={form.values?.[question.id]}
                error={form.fieldErrors?.[question.id]}
              />
            ))}
          <SubmitButton
            idle={spotsLeft === 0 ? "Join waitlist" : (buttonLabel ?? "RSVP")}
            pending="One sec…"
          />
        </form>
      )}

      {state === "parent_required" && parent && (
        <>
          <a
            className={`${buttons.btn} ${buttons.primary} ${styles.cta}`}
            href={parent.url}
          >
            Take me there
          </a>
          <p className={styles.note}>Then come back here to join.</p>
        </>
      )}

      {form.message && (
        <p className={styles.formError} role="alert">
          {form.message}
        </p>
      )}
      {verifiedOnly && canRsvp && (
        <p className={styles.note}>Verified Hack Club members only.</p>
      )}

      {mine && site && (
        <button
          type="button"
          className={`${buttons.btn} ${buttons.primary} ${styles.cta}`}
          onClick={() => tellSite(key, state)}
        >
          <span className={styles.ctaLabel}>
            Back to {new URL(site).host.replace(/^www\./, "")}
          </span>
        </button>
      )}

      {/* Once you're in, saving the date and bringing a friend come first. */}
      {mine && (
        <div className={styles.keep}>
          {calendarUrl && (
            <a className={buttons.btn} href={calendarUrl}>
              Add to calendar
            </a>
          )}
          <ShareButton className={buttons.btn} url={url} title={title} />
        </div>
      )}

      <div className={styles.foot}>
        {!mine && calendarUrl && !ended && (
          <a className={styles.action} href={calendarUrl}>
            Add to calendar
          </a>
        )}
        {!mine && (
          <ShareButton className={styles.action} url={url} title={title} />
        )}
        {mine && savedAnswers && (
          // A new key after each save closes it and refills the fields.
          <details
            key={edit.savedAt}
            className={styles.edit}
            open={edit.message !== null || undefined}
          >
            <summary className={styles.action}>Edit answers</summary>
            <form action={editAction} className={styles.rsvpForm}>
              {questions.map((question) => (
                <QuestionField
                  key={question.id}
                  question={question}
                  value={(edit.values ?? savedAnswers)[question.id]}
                  error={edit.fieldErrors?.[question.id]}
                />
              ))}
              {edit.message && (
                <p className={styles.formError} role="alert">
                  {edit.message}
                </p>
              )}
              <SubmitButton idle="Save answers" pending="Saving…" />
            </form>
          </details>
        )}
        {mine && reachable && (
          // Turns notifications on when muted, off when not.
          <form action={notificationsAction.bind(null, slug, sub, muted)}>
            <MuteButton muted={muted} />
          </form>
        )}
        {mine && (
          <form action={leaveAction}>
            <ConfirmButton
              className={styles.action}
              label={state === "confirmed" ? "Cancel RSVP" : "Leave waitlist"}
              // No longer than the label, so it stays under the finger.
              confirmLabel={
                state === "confirmed" ? "Yes, cancel" : "Yes, leave"
              }
              pendingLabel="Cancelling…"
              ariaLabel={
                state === "confirmed" ? "Cancel RSVP" : "Leave waitlist"
              }
            />
          </form>
        )}
      </div>
      {mine && edit.savedAt && !edit.message && (
        <p className={styles.note} role="status">
          Answers saved.
        </p>
      )}
      {mine && !reachable && (
        <p className={styles.note}>
          No Slack linked, so we can&apos;t message you. Check back here for
          changes.
        </p>
      )}
      {mine && leavingEndsSubs && (
        <p className={styles.note}>
          Cancelling also cancels your RSVPs to its events.
        </p>
      )}
    </div>
  );
}
