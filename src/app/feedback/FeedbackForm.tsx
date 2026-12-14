"use client";

import { useActionState } from "react";
import buttons from "@/components/buttons.module.css";
import { submitFeedbackAction, type FeedbackFormState } from "./actions";
import styles from "./page.module.css";

const LABELS = ["Bad", "Meh", "Okay", "Good", "Great"];

export function FeedbackForm({
  token,
  rating,
  comment,
  maxComment,
}: {
  token: string;
  maxComment: number;
  rating: number | null;
  comment: string | null;
}) {
  const [state, formAction, pending] = useActionState<
    FeedbackFormState,
    FormData
  >(submitFeedbackAction.bind(null, token), { error: null, saved: false });

  if (state.saved) {
    return (
      <p className={styles.thanks} role="status">
        Thanks! The organizers will see your feedback.
      </p>
    );
  }

  return (
    <form action={formAction} className={styles.form} aria-busy={pending}>
      <fieldset className={styles.rating}>
        <legend className={styles.legend}>How was it?</legend>
        {LABELS.map((label, i) => (
          <label key={label} className={styles.star}>
            <input
              type="radio"
              name="rating"
              value={i + 1}
              defaultChecked={rating === i + 1}
              required
            />
            <span className={styles.starNum}>{i + 1}</span>
            <span className={styles.starLabel}>{label}</span>
          </label>
        ))}
      </fieldset>

      <label className={styles.legend} htmlFor="feedback-comment">
        Anything else? <span className={styles.optional}>optional</span>
      </label>
      <textarea
        id="feedback-comment"
        name="comment"
        className={styles.comment}
        rows={4}
        maxLength={maxComment}
        defaultValue={comment ?? ""}
        placeholder="What worked, what didn't, what you'd change."
      />

      {state.error && (
        <p className={styles.error} role="alert">
          {state.error}
        </p>
      )}

      <button
        type="submit"
        className={`${buttons.btn} ${buttons.primary}`}
        disabled={pending}
        aria-busy={pending}
      >
        {pending ? "Sending…" : "Send feedback"}
      </button>
    </form>
  );
}
