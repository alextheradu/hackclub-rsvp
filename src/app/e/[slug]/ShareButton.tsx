"use client";

import { useEffect, useRef, useState } from "react";
export function ShareButton({
  url,
  title,
  className,
}: {
  url: string;
  title: string;
  className: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function share() {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
        return;
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {}
  }

  return (
    <button type="button" className={className} onClick={share}>
      <span aria-live="polite">{copied ? "Link copied" : "Share"}</span>
    </button>
  );
}
