"use client";

import { useState, type FormEvent } from "react";
import { Code } from "@/components/api/parts";
import buttons from "@/components/buttons.module.css";
import styles from "./TryIt.module.css";

type Answer = { label: string; body: string };

// Calls the public event endpoint from the reader's browser, as their own
// site would.
export function TryIt() {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [pending, setPending] = useState(false);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const slug = String(new FormData(event.currentTarget).get("slug")).trim();
    if (!slug) return;
    setPending(true);
    try {
      const response = await fetch(
        `/api/v1/events/${encodeURIComponent(slug)}`,
      );
      setAnswer({
        label: `Response · ${response.status}`,
        body: JSON.stringify(await response.json(), null, 2),
      });
    } catch {
      setAnswer({
        label: "No response",
        body: "The request didn't go through. Check your connection and try again.",
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={styles.try}>
      <form className={styles.tryForm} onSubmit={send}>
        <label className={styles.tryField}>
          <span aria-hidden="true">/api/v1/events/</span>
          <span className="sr-only">Event slug</span>
          <input
            name="slug"
            placeholder="my-ysws"
            required
            maxLength={81}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </label>
        <button type="submit" className={buttons.btn} disabled={pending}>
          {pending ? "Sending…" : "Send"}
        </button>
      </form>
      <div aria-live="polite">
        {answer && <Code label={answer.label}>{answer.body}</Code>}
      </div>
    </div>
  );
}
