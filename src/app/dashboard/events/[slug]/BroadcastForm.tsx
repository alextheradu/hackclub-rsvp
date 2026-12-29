"use client";

import { useActionState, useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import type { AnswerCounts } from "@/lib/roster";
import form from "../_components/form.module.css";
import { broadcastAction, type BroadcastState } from "./actions";
import styles from "./settings.module.css";

const MAX = 2000;
const INITIAL: BroadcastState = { error: null, done: null };

type Count = { confirmed: number; waitlisted: number };

// How many are going and waitlisted, and the same for each dropdown option.
export type Recipients = Count & { answers: AnswerCounts[] };

export function BroadcastForm({
  slug,
  recipients,
}: {
  slug: string;
  recipients: Recipients;
}) {
  const [text, setText] = useState("");
  const [to, setTo] = useState("");
  const [answer, setAnswer] = useState("");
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

  const canPick = recipients.confirmed > 0 && recipients.waitlisted > 0;
  const inGroup = ({ confirmed, waitlisted }: Count, group: string) =>
    group === "confirmed"
      ? confirmed
      : group === "waitlisted"
        ? waitlisted
        : confirmed + waitlisted;
  const groups = [
    { value: "", label: "Everyone" },
    { value: "confirmed", label: "Going" },
    { value: "waitlisted", label: "Waitlist" },
  ];
  const questions = recipients.answers.map(({ id, label, options }) => ({
    id,
    label,
    options: options.map((option) => ({
      ...option,
      value: `${id}:${option.answer}`,
    })),
  }));

  // Each picker's numbers follow what the other one is on.
  const group = canPick ? to : "";
  const picked =
    questions
      .flatMap((question) => question.options)
      .find((option) => option.value === answer) ?? recipients;
  const count = inGroup(picked, group);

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
            {groups.map(({ value, label }) => (
              <option key={value} value={value}>
                {`${label} (${inGroup(picked, value)})`}
              </option>
            ))}
          </select>
        </div>
      )}
      {questions.length > 0 && (
        <div className={form.field}>
          <label className={form.label} htmlFor="broadcast-answer">
            Answer
          </label>
          <select
            key={tries}
            id="broadcast-answer"
            name="answer"
            className={form.input}
            defaultValue={answer}
            onChange={(event) => setAnswer(event.target.value)}
          >
            <option value="">Any</option>
            {questions.map((question) => (
              <optgroup key={question.id} label={question.label}>
                {question.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {`${option.answer} (${inGroup(option, group)})`}
                  </option>
                ))}
              </optgroup>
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
