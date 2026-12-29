"use client";

import { useEffect, useId, useRef, useState } from "react";
import buttons from "@/components/buttons.module.css";
import styles from "./overview.module.css";

// Also copies the widget embed code; that has no page to open. A draft's link
// is the other way round: it opens for organizers, and copying it would only
// hand people a page that isn't there yet.
export function ShareLink({
  url,
  label = "Public link",
  copyLabel = "Copy link",
  openable = true,
  draft = false,
}: {
  url: string;
  label?: string;
  copyLabel?: string;
  openable?: boolean;
  draft?: boolean;
}) {
  const id = useId();
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }

  return (
    <div className={styles.share}>
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        ref={inputRef}
        className={styles.shareInput}
        value={url}
        readOnly
        onFocus={(event) => event.currentTarget.select()}
      />
      <div className={styles.shareActions}>
        {!draft && (
          <button
            type="button"
            className={`${buttons.btn} ${styles.copy}`}
            onClick={copy}
          >
            {copied ? "Copied" : copyLabel}
          </button>
        )}
        {openable && (
          <a
            className={`${buttons.btn} ${draft ? "" : buttons.ghost}`}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {draft ? "Preview" : "Open"}
            <span aria-hidden="true">↗</span>
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        )}
      </div>
      <span className="sr-only" aria-live="polite">
        {copied ? "Copied" : ""}
      </span>
    </div>
  );
}
