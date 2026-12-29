// A big dithered word, like the RSVP on the home page.

import { follow, frames, type Spot } from "./frames";
import {
  LIFE,
  loadFont,
  rgb,
  stage,
  wake as trail,
  type Ripple,
} from "./stage";

// Room around the word, in CSS pixels: ripples push the letters up to 70 outward
// (stage.ts), and what leaves the canvas is cut off in a straight line.
const ROOM = 80;
const INKS = { deep: rgb("#701a2c"), lit: rgb("#ec3750") };

export async function mountWord(
  field: HTMLElement,
  canvas: HTMLCanvasElement,
  word: string,
  signal: AbortSignal,
): Promise<void> {
  const font = getComputedStyle(canvas).fontFamily;
  await loadFont(font, word);
  if (signal.aborted) return;

  const on = stage(canvas, signal, () => wake());
  // It covers what's around it, so the pointer has to go through.
  Object.assign(canvas.style, {
    top: `${-ROOM}px`,
    left: `${-ROOM}px`,
    pointerEvents: "none",
  });
  const calm =
    !on.quick || matchMedia("(prefers-reduced-motion: reduce)").matches;
  const layout = () => {
    const w = field.clientWidth,
      h = field.clientHeight;
    on.resize(w + ROOM * 2, h + ROOM * 2, 2);
    // Round letters reach a little past the flat ones.
    return on.write(word, font, {
      x: ROOM + 4,
      y: ROOM + h * 0.03,
      w: w - 8,
      h: h * 0.94,
    });
  };
  let paper = layout(),
    ripples: Ripple[] = [],
    last = { x: 0, y: 0 };
  const wake = frames(field, signal, { calm }, (dt, clock) => {
    ripples = ripples.filter((r) => (r.t += dt) < LIFE);
    on.word(paper, { ...INKS, clock, fill: 0, ripples });
    return ripples.length > 0;
  });
  const onCanvas = ({ x, y }: Spot) => ({ x: x + ROOM, y: y + ROOM });
  const ptr = follow(field, signal, () => {
    if (ptr.on && !calm) last = trail(ripples, last, onCanvas(ptr));
    wake();
  });
  field.addEventListener(
    "click",
    (e) => {
      if (!calm) ripples.push({ ...onCanvas(ptr.place(e)), t: 0, strength: 1 });
      wake();
    },
    { signal },
  );
  const sizes = new ResizeObserver(() => {
    paper = layout();
    wake();
  });
  sizes.observe(field);
  signal.addEventListener("abort", () => sizes.disconnect());
}
