"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { mountHero } from "./orpheus";
import styles from "../page.module.css";

// children is the text over the drawing. It sits inside the field, so the marks
// also follow the pointer across it.
export function Hero({ children }: { children: ReactNode }) {
  const field = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const say = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLParagraphElement>(null);
  const act = useRef<HTMLAnchorElement>(null);
  const live = useRef<HTMLParagraphElement>(null);
  const pitch = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    mountHero(
      {
        field: field.current!,
        canvas: canvas.current!,
        say: say.current!,
        words: words.current!,
        act: act.current!,
        live: live.current!,
        pitch: pitch.current!,
      },
      controller.signal,
    );
    return () => controller.abort();
  }, []);

  return (
    <section className={styles.hero}>
      <div ref={field} className={styles.field}>
        <div ref={pitch} className={`${styles.wrap} ${styles.pitch}`}>
          {children}
        </div>
        <canvas ref={canvas} aria-hidden="true" />
        <div ref={say} className={styles.say} hidden>
          <p ref={words} />
          <a ref={act} href="/dashboard" hidden>
            RSVP
          </a>
        </div>
        <p ref={live} className="sr-only" role="status" />
      </div>
    </section>
  );
}
