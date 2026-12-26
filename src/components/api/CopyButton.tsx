"use client";

import { useEffect, useRef, useState } from "react";
import styles from "@/app/docs/page.module.css";

// Copies the code block it sits in.
export function CopyButton() {
  const [copied, setCopied] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    const code = button.current?.closest("figure")?.querySelector("pre");
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.textContent ?? "");
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // Not allowed to copy: select it, so one shortcut does the rest.
      getSelection()?.selectAllChildren(code);
    }
  }

  return (
    <button ref={button} type="button" className={styles.copy} onClick={copy}>
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
