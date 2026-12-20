"use client";

import {
  startTransition,
  useActionState,
  useState,
  type ReactNode,
} from "react";
import buttons from "@/components/buttons.module.css";
import form from "../../_components/form.module.css";
import { updateEventAction, type UpdateEventState } from "../actions";
import styles from "../settings.module.css";

const INITIAL: UpdateEventState = { error: null, saved: null };

// One small settings form. It sends only the fields it shows (listed in
// "fields"), and the action keeps every other saved value as it is.
export function EventSettingsForm({
  slug,
  fields,
  children,
}: {
  slug: string;
  fields: string[];
  children: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(
    updateEventAction.bind(null, slug),
    INITIAL,
  );
  const [dirty, setDirty] = useState(false);

  return (
    <form
      method="post"
      className={form.form}
      onChange={() => setDirty(true)}
      aria-busy={pending}
      // Submitted by hand so React doesn't reset the inputs after saving.
      onSubmit={(event) => {
        event.preventDefault();
        setDirty(false);
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      <input type="hidden" name="fields" value={fields.join(",")} />
      <div className={form.group}>{children}</div>
      {state.error && (
        <p className={form.error} role="alert">
          {state.error}
        </p>
      )}
      {/* Nothing to save, nothing to show. */}
      {(dirty || pending || state.saved) && (
        <div className={styles.saveRow}>
          <p className={styles.saved} role="status">
            {!pending && !dirty && state.saved}
          </p>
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
