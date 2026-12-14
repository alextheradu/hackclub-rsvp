"use client";

import { useActionState, useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import form from "../_components/form.module.css";
import { broadcastAction, type BroadcastState } from "./actions";
import styles from "./settings.module.css";

const MAX = 2000;
const INITIAL: BroadcastState = { error: null, done: null };

export function BroadcastForm({
  slug,
  recipients,
}: {
  slug: string;
  recipients: number;
}) {
  const [text, setText] = useState("");
  const [state, formAction, pending] = useActionState(
    async (prev: BroadcastState, data: FormData) => {
      const next = await broadcastAction(slug, prev, data);
      if (!next.error) setText("");
      return next;
    },
    INITIAL,
  );

  return (
    <form action={formAction} className={form.form} aria-busy={pending}>
      <div className={form.field}>
        <label className={form.label} htmlFor="broadcast-message">
          Message
        </label>
        <textarea
          id="broadcast-message"
          name="message"
          className={`${form.input} ${form.textarea}`}
          rows={4}
          maxLength={MAX}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Doors open at 6. Bring a laptop and a charger!"
          aria-describedby="broadcast-hint"
        />
        <p id="broadcast-hint" className={form.hint}>
          {text.length}/{MAX}. Goes out by email and Slack DM, minus anyone who
          muted the event.
        </p>
      </div>

      <div className={styles.saveRow}>
        <p
          className={state.error ? styles.notice : styles.saved}
          role={state.error ? "alert" : "status"}
        >
          {!pending && (state.error ?? state.done)}
        </p>
        <ConfirmButton
          label="Send"
          confirmLabel={`Send to ${recipients} ${recipients === 1 ? "person" : "people"}?`}
          pendingLabel="Sending…"
          ariaLabel="Send this message to everyone who RSVPed"
          danger={false}
        />
      </div>
    </form>
  );
}
