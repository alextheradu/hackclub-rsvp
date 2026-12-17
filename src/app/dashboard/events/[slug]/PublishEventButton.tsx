"use client";

import { useActionState } from "react";
import buttons from "@/components/buttons.module.css";
import { publishEventAction, type PublishEventState } from "./actions";
import styles from "./layout.module.css";

const INITIAL: PublishEventState = { error: null };

export function PublishEventButton({ slug }: { slug: string }) {
  const [state, formAction, pending] = useActionState(
    publishEventAction.bind(null, slug),
    INITIAL,
  );

  return (
    <form action={formAction} className={styles.publish} aria-busy={pending}>
      {state.error && (
        <p className={styles.publishError} role="alert">
          {state.error}
        </p>
      )}
      <button
        type="submit"
        className={`${buttons.btn} ${buttons.primary}`}
        disabled={pending}
        aria-busy={pending}
      >
        {pending ? "Publishing…" : "Publish"}
      </button>
    </form>
  );
}
