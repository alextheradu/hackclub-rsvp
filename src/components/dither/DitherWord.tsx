"use client";

import { useEffect, useRef } from "react";
import { mountWord } from "./word";

// Decoration: the page still needs a real heading. className sets its size and,
// through the canvas, its font.
export function DitherWord({
  word,
  className,
}: {
  word: string;
  className: string;
}) {
  const field = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void mountWord(field.current!, canvas.current!, word, controller.signal);
    return () => controller.abort();
  }, [word]);

  return (
    <div ref={field} className={className} aria-hidden="true">
      <canvas ref={canvas} />
    </div>
  );
}
