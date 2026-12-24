"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import buttons from "@/components/buttons.module.css";
import { Hint } from "@/components/Hint";
import { ANSWER_MAX, type Question } from "@/lib/questions";
import type { RsvpButtonState } from "@/lib/rsvp-state";
import {
  cancelAction,
  notificationsAction,
  rsvpAction,
  updateAnswersAction,
  type RsvpFormState,
} from "./actions";
import styles from "./page.module.css";

type Props = {
  slug: string;
  // The sub-RSVP under slug that this panel is for, or null for slug itself.
  sub: string | null;
  // For a sub-RSVP: the program it is part of.
  parent: { title: string; url: string } | null;
  state: RsvpButtonState;
  // When RSVPs open, in words, while the state is "soon".
  opens: string | null;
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
  questions: Question[];
  // The person's answers as form values, or null when they can't edit them.
  savedAnswers: Record<string, string> | null;
};

const STATUS: Partial<Record<RsvpButtonState, string>> = {
  confirmed: "You're going",
  waitlisted: "You're on the waitlist",
  closed: "RSVPs are closed",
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
      className={styles.textButton}
      disabled={status.pending}
      aria-busy={status.pending}
    >
      {muted ? "Unmute emails and DMs" : "Mute emails and DMs"}
    </button>
  );
}

export function RsvpAction({
  slug,
  sub,
  parent,
  state,
  opens,
  leavingEndsSubs,
  capacity,
  confirmedCount,
  waitlistedCount,
  buttonLabel,
  showCount,
  countdown,
  verifiedOnly,
  muted,
  questions,
  savedAnswers,
}: Props) {
  const [form, formAction] = useActionState(rsvpAction.bind(null, slug, sub), {
    message: null,
  } as RsvpFormState);
  const [edit, editAction] = useActionState(
    updateAnswersAction.bind(null, slug, sub),
    { message: null } as RsvpFormState,
  );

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
        <div className={styles.statusRow}>
          <p className={styles.status} data-state={state} role="status">
            {STATUS[state]}
          </p>
          {state === "waitlisted" && (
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
        <form action={formAction} className={styles.rsvpForm}>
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
            idle={state === "full" ? "Join waitlist" : (buttonLabel ?? "RSVP")}
            pending="One sec…"
            variant="primary"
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

      {mine && (
        <form action={cancelAction.bind(null, slug, sub)}>
          <SubmitButton
            idle={state === "confirmed" ? "Cancel RSVP" : "Leave waitlist"}
            pending="Cancelling…"
            variant="ghost"
          />
        </form>
      )}
      {mine && leavingEndsSubs && (
        <p className={styles.note}>
          Cancelling also cancels your RSVPs to its events.
        </p>
      )}

      {savedAnswers && (
        // A new key after each save closes it and refills the fields.
        <details
          key={edit.savedAt}
          className={styles.edit}
          open={edit.message !== null || undefined}
        >
          <summary className={styles.textButton}>Edit answers</summary>
          <form action={editAction} className={styles.rsvpForm}>
            {questions.map((question) => (
              <QuestionField
                key={question.id}
                question={question}
                value={(edit.values ?? savedAnswers)[question.id]}
                error={edit.fieldErrors?.[question.id]}
              />
            ))}
            <SubmitButton
              idle="Save answers"
              pending="Saving…"
              variant="primary"
            />
          </form>
        </details>
      )}
      {edit.message && (
        <p className={styles.formError} role="alert">
          {edit.message}
        </p>
      )}
      {mine && edit.savedAt && !edit.message && (
        <p className={styles.note} role="status">
          Answers saved.
        </p>
      )}

      {mine && (
        // Turns notifications on when muted, off when not.
        <form action={notificationsAction.bind(null, slug, sub, muted)}>
          <MuteButton muted={muted} />
        </form>
      )}

      {form.message && (
        <p className={styles.formError} role="alert">
          {form.message}
        </p>
      )}

      {verifiedOnly && canRsvp && (
        <p className={styles.note}>Verified Hack Club members only.</p>
      )}
    </div>
  );
}
