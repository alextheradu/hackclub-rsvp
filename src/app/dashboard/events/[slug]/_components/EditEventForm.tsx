"use client";

import { useState, startTransition, useActionState, useMemo } from "react";
import buttons from "@/components/buttons.module.css";
import { Hint } from "@/components/Hint";
import type { EventFormValues } from "@/lib/event-form";
import type { EventKind } from "@/lib/slug";
import {
  EventFields,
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
};

export function EditEventForm({ slug, kind, initial }: Props) {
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
      {/* Capacity, Slack and the RSVP rules live on the Registration tab; the
          action keeps their saved values. */}
      <EventFields
        kind={kind}
        values={initial}
        error={error}
        showCapacity={false}
      />

      {state.error && !state.field && (
        <p className={form.error} role="alert">
          {state.error}
        </p>
      )}

      {(dirty || pending || state.saved) && (
        <div className={styles.saveRow}>
          <p className={styles.saved} role="status">
            {!pending && !dirty && state.saved}
          </p>
          <Hint>
            Changing the time or place tells everyone who RSVPed, about 10
            minutes after you save.
          </Hint>
          <button
            type="submit"
            className={`${buttons.btn} ${buttons.primary}`}
            disabled={pending || !dirty}
            aria-busy={pending}
          >
            {pending ? "Saving…" : "Save"}
          </button>
        </div>
      )}
    </form>
  );
}
