"use client";

import { useActionState } from "react";
import buttons from "@/components/buttons.module.css";
import { reinviteChannelAction, type ReinviteState } from "./actions";
import styles from "./settings.module.css";

const INITIAL: ReinviteState = { error: null, done: null };

export function ReinviteChannelButton({ slug }: { slug: string }) {
  const [state, formAction, pending] = useActionState(
    reinviteChannelAction.bind(null, slug),
    INITIAL,
  );

  return (
    <form action={formAction} className={styles.saveRow} aria-busy={pending}>
      <p
        className={state.error ? styles.notice : styles.saved}
        role={state.error ? "alert" : "status"}
      >
        {!pending && (state.error ?? state.done)}
      </p>
      <button
        type="submit"
        className={`${buttons.btn} ${buttons.ghost}`}
        disabled={pending}
        aria-busy={pending}
      >
        {pending ? "Inviting…" : "Invite everyone going"}
      </button>
    </form>
  );
}
