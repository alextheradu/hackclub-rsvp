"use client";

import { useActionState } from "react";
import buttons from "@/components/buttons.module.css";
import type { OrganizerState } from "@/lib/event-organizers";
import form from "../../_components/form.module.css";
import { addOrganizerAction } from "../actions";
import styles from "../settings.module.css";

const INITIAL: OrganizerState = { error: null, done: null };

// The last row of the Organizers group.
export function AddOrganizer({ slug }: { slug: string }) {
  const [state, formAction, pending] = useActionState(
    addOrganizerAction.bind(null, slug),
    INITIAL,
  );
  return (
    <div className={form.item} data-stack>
      <form action={formAction} className={styles.keyForm} aria-busy={pending}>
        <label className={form.field}>
          <span className="sr-only">Email</span>
          <input
            type="email"
            name="email"
            className={form.input}
            placeholder="Add someone by email"
            maxLength={254}
            required
            autoComplete="off"
            aria-invalid={state.error ? true : undefined}
          />
        </label>
        <button
          type="submit"
          className={buttons.btn}
          disabled={pending}
          aria-busy={pending}
        >
          {pending ? "Adding…" : "Add"}
        </button>
      </form>
      {state.error && (
        <p className={form.fieldError} role="alert">
          {state.error}
        </p>
      )}
      {state.done && (
        <p className={styles.keyMeta} role="status">
          {state.done}
        </p>
      )}
    </div>
  );
}
