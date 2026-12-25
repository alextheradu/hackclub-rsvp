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
  recipients: { confirmed: number; waitlisted: number };
}) {
  const [text, setText] = useState("");
  const [to, setTo] = useState("");
  const [tries, setTries] = useState(0);
  const [state, formAction, pending] = useActionState(
    async (prev: BroadcastState, data: FormData) => {
      const next = await broadcastAction(slug, prev, data);
      if (!next.error) setText("");
      setTries((count) => count + 1);
      return next;
    },
    INITIAL,
  );

  const { confirmed, waitlisted } = recipients;
  const groups = [
    { value: "", label: "Everyone", count: confirmed + waitlisted },
    { value: "confirmed", label: "Going", count: confirmed },
    { value: "waitlisted", label: "Waitlist", count: waitlisted },
  ];
  const canPick = confirmed > 0 && waitlisted > 0;
  const { count } =
    groups.find((group) => canPick && group.value === to) ?? groups[0];

  return (
    <form action={formAction} className={form.form} aria-busy={pending}>
      {canPick && (
        <div className={form.field}>
          <label className={form.label} htmlFor="broadcast-to">
            To
          </label>
          <select
            // React resets the form after every send, which would put this
            // back on Everyone. A new select starts on what was picked.
            key={tries}
            id="broadcast-to"
            name="to"
            className={form.input}
            defaultValue={to}
            onChange={(event) => setTo(event.target.value)}
          >
            {groups.map((group) => (
              <option key={group.value} value={group.value}>
                {`${group.label} (${group.count})`}
              </option>
            ))}
          </select>
        </div>
      )}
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
          {text.length}/{MAX}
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
          confirmLabel={`Send to ${count} ${count === 1 ? "person" : "people"}?`}
          pendingLabel="Sending…"
          ariaLabel="Send this message"
          tone="primary"
        />
      </div>
    </form>
  );
}
