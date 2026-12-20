"use client";

import { useState, startTransition, useActionState, useMemo } from "react";
import buttons from "@/components/buttons.module.css";
import { Hint } from "@/components/Hint";
import type { EventFormValues } from "@/lib/event-form";
import type { EventKind } from "@/lib/slug";
import {
  ErrorText,
  EventFields,
  invalidProps,
  useFocusError,
  type FieldError,
} from "../../_components/EventFields";
import form from "../../_components/form.module.css";
import { updateEventAction, type UpdateEventState } from "../actions";
import styles from "../settings.module.css";

type Props = {
  slug: string;
  kind: EventKind;
  initial: EventFormValues;
  // True for a program, which can have events (sub-RSVPs) under it.
  canHaveSubRsvps: boolean;
};

export function EditEventForm({ slug, kind, initial, canHaveSubRsvps }: Props) {
  const [state, formAction, pending] = useActionState<
    UpdateEventState,
    FormData
  >(updateEventAction.bind(null, slug), { error: null, saved: null });
  const error: FieldError = useMemo(
    () =>
      state.error && state.field
        ? { field: state.field, message: state.error }
        : null,
    [state],
  );
  useFocusError(error);
  const [dirty, setDirty] = useState(false);

  return (
    <form
      method="post"
      className={form.form}
      onChange={() => setDirty(true)}
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        setDirty(false);
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      <EventFields
        kind={kind}
        values={initial}
        error={error}
        capacityHint="Raising it promotes the waitlist."
      />

      <div className={form.field}>
        <div className={form.labelRow}>
          <label className={form.label} htmlFor="slackChannel">
            Slack channel <span className={form.optional}>optional</span>
          </label>
          <Hint>If the channel is private, add the RSVP bot to it first.</Hint>
        </div>
        <input
          id="slackChannel"
          name="slackChannel"
          className={form.input}
          defaultValue={initial.slackChannel}
          placeholder="https://hackclub.slack.com/archives/C0123ABCD"
          autoComplete="off"
          spellCheck={false}
          {...invalidProps("slackChannel", error)}
        />
        <ErrorText name="slackChannel" error={error} />
      </div>

      <div className={form.labelRow}>
        <label className={form.check}>
          <input
            type="checkbox"
            name="requiresVerification"
            defaultChecked={initial.requiresVerification === "on"}
          />
          <span>Verified only</span>
        </label>
        <Hint>Only Hack Club verified people can RSVP.</Hint>
      </div>

      <div className={form.labelRow}>
        <label className={form.check}>
          <input
            type="checkbox"
            name="feedbackEnabled"
            defaultChecked={initial.feedbackEnabled === "on"}
          />
          <span>Ask for feedback</span>
        </label>
        <Hint>
          After it ends, confirmed attendees get a 1–5 rating and comment form
          by email and Slack.
        </Hint>
      </div>

      {canHaveSubRsvps && (
        <div className={form.labelRow}>
          <label className={form.check}>
            <input
              type="checkbox"
              name="subsRequireParent"
              defaultChecked={initial.subsRequireParent === "on"}
            />
            <span>RSVP here first</span>
          </label>
          <Hint>
            Its events only take people going to this program. Leaving the
            program cancels their RSVPs to those events.
          </Hint>
        </div>
      )}

      {state.error && !state.field && (
        <p className={form.error} role="alert">
          {state.error}
        </p>
      )}

      <div className={styles.saveRow}>
        <p className={styles.saved} role="status">
          {!pending && !dirty && state.saved}
        </p>
        <Hint>
          Changing the time, location or online link emails and DMs everyone
          who RSVPed, including the waitlist, about 10 minutes after you save.
        </Hint>
        <button
          type="submit"
          className={`${buttons.btn} ${buttons.primary}`}
          disabled={pending}
          aria-busy={pending}
        >
          {pending ? "Saving…" : "Save changes"}
        </button>
      </div>
    </form>
  );
}
