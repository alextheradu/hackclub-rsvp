import type { ReactNode } from "react";
import type { Method } from "@/lib/api/endpoints";
import styles from "@/app/docs/page.module.css";
import { CopyButton } from "./CopyButton";

export function MethodTag({ method }: { method: Method }) {
  return (
    <span className={`${styles.method} ${styles[method.toLowerCase()]}`}>
      {method}
    </span>
  );
}

// Enough to color the JSON, shell, HTML and JavaScript in the docs: comments,
// keys, strings, then fixed words and numbers.
const KINDS = ["comment", "key", "string", "word"] as const;
const TOKENS =
  /((?<=^|\s)\/\/.*)|("[^"\n]*"(?=\s*:))|("[^"]*"|'[^']*'|`[^`]*`)|((?<!\.)\b(?:true|false|null|const|let|do|while|for|of|if|throw|new|await|return|function|import|from|\d+)\b)/gm;

export function paint(code: string): ReactNode[] {
  const out: ReactNode[] = [];
  let end = 0;
  for (const match of code.matchAll(TOKENS)) {
    const kind = KINDS[match.slice(1).findIndex(Boolean)];
    out.push(
      code.slice(end, match.index),
      <span key={match.index} className={styles[kind]}>
        {match[0]}
      </span>,
    );
    end = match.index + match[0].length;
  }
  out.push(code.slice(end));
  return out;
}

export function Code({ label, children }: { label: string; children: string }) {
  return (
    <figure className={styles.code}>
      <figcaption className={styles.codeLabel}>
        {label}
        <CopyButton />
      </figcaption>
      {/* Focusable so keyboard users can scroll long lines. */}
      <pre tabIndex={0}>
        <code>{paint(children)}</code>
      </pre>
    </figure>
  );
}
