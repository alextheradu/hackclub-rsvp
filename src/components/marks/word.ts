// A big word drawn as rows of small marks, like the RSVP on the home page. They
// sweep in, lean toward the pointer, and a click sends a red wave through them.

import { dither, letters } from "./letters";
import { painter, PER_MARK } from "./painter";

const INKS = ["#85858f", "#f1f1f2", "#ec3750"];
const GREY = 0,
  WHITE = 1,
  RED = 2;
// How fast the first sweep and the waves travel, in pixels a second.
const SPEED = 1050;

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

export function mountWord(
  field: HTMLElement,
  canvas: HTMLCanvasElement,
  word: string,
  signal: AbortSignal,
): void {
  const draw = painter(canvas, signal, () => wake());
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const font = getComputedStyle(canvas).fontFamily;

  let W = 0,
    H = 0,
    density = 1,
    cell = 8,
    n = 0;
  // Per mark: home x and y, x, y, their speed, direction, size, dither.
  let at = new Float32Array(0),
    marks = at;
  const EACH = 10;
  const ptr = { x: 0, y: 0, on: false };
  const lamp = { x: 0, y: 0 };
  let waves: { x: number; y: number; t: number }[] = [];
  let shown = calm ? 99 : 0;

  function layout(): void {
    W = field.clientWidth;
    H = field.clientHeight;
    density = Math.min(2, devicePixelRatio || 1);
    canvas.width = W * density;
    canvas.height = H * density;
    cell = clamp(W / 168, 4, 8);
    // Room for marks that lean out or ride a wave.
    const box = { x: cell, y: cell * 3, w: W - cell * 2, h: H - cell * 6 };
    const inside = letters(word, font, box, cell, false);
    const spots: number[] = [];
    const gx = cell * 0.86,
      gy = cell * 1.15;
    for (let row = 0; row * gy < H; row++) {
      for (let col = 0; col * gx < W; col++) {
        const x = (col + (row % 2 ? 0.5 : 0)) * gx,
          y = (row + 0.5) * gy;
        if (inside(x, y))
          spots.push(x, y, x, y, 0, 0, 0, 1, 0, dither(row, col));
      }
    }
    at = new Float32Array(spots);
    n = at.length / EACH;
    marks = new Float32Array(n * PER_MARK);
    lamp.x = W * 0.3;
    lamp.y = H * 0.3;
  }

  function paint(dt: number): void {
    const reach = clamp(W * 0.16, 110, 210),
      q = dt * 60,
      drag = Math.pow(0.81, q),
      grow = calm ? 1 : 1 - Math.exp(-dt * 12),
      swing = calm ? 1 : 1 - Math.exp(-dt * 14),
      glow = 1 / (W * W * 0.05);
    let count = 0;
    for (let i = 0; i < n * EACH; i += EACH) {
      const hx = at[i],
        hy = at[i + 1];
      if (hx > shown * SPEED) continue;
      const far = (hx - lamp.x) ** 2 + (hy - lamp.y) ** 2;
      const light =
        0.46 + 0.64 * Math.exp(-far * glow) + (at[i + 9] - 0.5) * 0.3;
      let size = clamp(light + 0.16, 0.62, 0.95),
        ink = light > 0.5 ? WHITE : GREY,
        dx = 0,
        dy = 1,
        toX = hx,
        toY = hy,
        lift = 0;
      if (!calm) {
        const tx = ptr.x - hx,
          ty = ptr.y - hy,
          d = Math.sqrt(tx * tx + ty * ty) || 1;
        if (ptr.on && d < reach) {
          const g = (1 - d / reach) ** 1.4,
            side = ty < 0 ? -1 : 1,
            lean = cell * 1.5 * g * Math.min(1, d / (cell * 5)),
            turned = Math.min(1, g * 2.2);
          dx += ((tx / d) * side - dx) * turned;
          dy += ((ty / d) * side - dy) * turned;
          toX += (tx / d) * lean;
          toY += (ty / d) * lean;
          size *= 1 + 0.3 * g;
        }
        for (const w of waves) {
          const front = Math.hypot(hx - w.x, hy - w.y) - w.t * SPEED;
          lift += Math.exp(-((front / 46) ** 2)) * (1 - w.t / 1.5);
        }
        size *= 1 + 0.25 * Math.min(1, lift);
        // The front of the first sweep is red as well.
        if (lift > 0.42 || hx > (shown - 0.09) * SPEED) ink = RED;
      }
      at[i + 8] += (Math.min(1, size) - at[i + 8]) * grow;
      at[i + 4] = (at[i + 4] + (toX - at[i + 2]) * 0.09 * q) * drag;
      at[i + 5] = (at[i + 5] + (toY - at[i + 3]) * 0.09 * q) * drag;
      at[i + 2] += at[i + 4] * q;
      at[i + 3] += at[i + 5] * q;
      // A mark has no front, so it turns the short way.
      const flip = at[i + 6] * dx + at[i + 7] * dy < 0 ? -1 : 1;
      at[i + 6] += (dx * flip - at[i + 6]) * swing;
      at[i + 7] += (dy * flip - at[i + 7]) * swing;
      const long =
        (cell * 0.23 * at[i + 8]) / (Math.hypot(at[i + 6], at[i + 7]) || 1);
      marks.set(
        [
          at[i + 2],
          at[i + 3] - lift * cell * 2.4,
          at[i + 6] * long,
          at[i + 7] * long,
          at[i + 8] * cell * 0.7,
          ink,
        ],
        count++ * PER_MARK,
      );
    }
    draw({ marks, count, inks: INKS, width: W, height: H, density });
  }

  // Frames only while something moves: a page left open must cost nothing.
  let raf = 0,
    last = 0,
    until = 0,
    seen = true;
  function frame(now: number): void {
    if (now - last < 11) return request();
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    shown += dt;
    waves = waves.filter((w) => (w.t += dt) < 1.5);
    const k = 1 - Math.exp(-dt * 7);
    lamp.x += ((ptr.on ? ptr.x : W * 0.3) - lamp.x) * k;
    lamp.y += ((ptr.on ? ptr.y : H * 0.3) - lamp.y) * k;
    paint(dt);
    if (!calm && (now < until || waves.length || (shown - 0.4) * SPEED < W))
      request();
  }
  function request(): void {
    raf = requestAnimationFrame(frame);
  }
  function wake(): void {
    until = performance.now() + 900;
    if (W && !raf && seen && !document.hidden && !signal.aborted) request();
  }

  const spot = (e: MouseEvent) => {
    const f = field.getBoundingClientRect();
    return { x: e.clientX - f.left, y: e.clientY - f.top };
  };
  const away = () => {
    ptr.on = false;
    wake();
  };
  field.addEventListener(
    "pointermove",
    (e) => {
      Object.assign(ptr, spot(e));
      ptr.on = e.pointerType !== "touch" || e.pressure > 0;
      wake();
    },
    { signal },
  );
  field.addEventListener("pointerleave", away, { signal });
  field.addEventListener("pointercancel", away, { signal });
  field.addEventListener(
    "click",
    (e) => {
      if (!calm) waves.push({ ...spot(e), t: 0 });
      wake();
    },
    { signal },
  );
  document.addEventListener("visibilitychange", wake, { signal });
  const watcher = new IntersectionObserver(([entry]) => {
    seen = entry.isIntersecting;
    if (seen) wake();
  });
  const sizes = new ResizeObserver(() => {
    if (!W || (field.clientWidth === W && field.clientHeight === H)) return;
    layout();
    wake();
  });
  signal.addEventListener("abort", () => {
    watcher.disconnect();
    sizes.disconnect();
    cancelAnimationFrame(raf);
  });

  void document.fonts.load(`900 100px ${font}`, word).then(() => {
    if (signal.aborted) return;
    layout();
    watcher.observe(field);
    sizes.observe(field);
    wake();
  });
}
