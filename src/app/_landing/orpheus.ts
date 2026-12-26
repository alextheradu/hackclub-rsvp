// The hero: Orpheus and the word RSVP, drawn as rows of small upright marks,
// staggered like seats. The marks lean in and turn toward the pointer, and a
// click sends a wave through them. Orpheus is their own drawing given some
// depth, lit by the pointer.
//
// The word and the button in the speech bubble both go to sign in, and the color
// of the hat spreads through the word on the way out. Click Orpheus to say hi, or
// the hat to change its color.

import { dither, letters } from "@/components/marks/letters";
import { painter, PER_MARK } from "@/components/marks/painter";

type Timer = ReturnType<typeof setTimeout> | undefined;
export type HeroParts = {
  field: HTMLElement;
  canvas: HTMLCanvasElement;
  say: HTMLElement;
  words: HTMLElement;
  act: HTMLAnchorElement;
  live: HTMLElement;
  // The row of text below. The drawing lines up with its edges.
  pitch: HTMLElement;
};

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const CHALK = ["#33333a", "#85858f", "#f1f1f2"];
// Hack Club's colors. text is what stays readable on lit.
const HATS = [
  { lit: "#ec3750", deep: "#701a2c", hover: "#f4495f", text: "#fff" },
  { lit: "#ff8c37", deep: "#7a3f14", hover: "#ffa35f", text: "#1b1206" },
  { lit: "#33d6a6", deep: "#15604b", hover: "#5be3bb", text: "#06201a" },
  { lit: "#2a7cc7", deep: "#143c61", hover: "#3d92df", text: "#fff" },
  { lit: "#a633d6", deep: "#4c1763", hover: "#b852e3", text: "#fff" },
];
/* ---- Orpheus, from a drawing to a relief: what each spot is made of, and how far it stands out ---- */
const S = 250;
// Where every pose goes, in the drawing: as big as fits here, in the middle.
const BOX = { left: 25, right: 216, top: 9, bottom: 201 };
type Relief = { kind: Uint8Array; h: Float32Array };
type Pose = "watching" | "thumbs-up" | "happy";
function readImage(img: HTMLImageElement): Uint8ClampedArray {
  const o = document.createElement("canvas");
  o.width = o.height = S;
  const x = o.getContext("2d", { willReadFrequently: true })!;
  x.drawImage(img, 0, 0, S, S);
  const d = x.getImageData(0, 0, S, S).data;
  let l = S,
    r = 0,
    t = S,
    b = 0;
  for (let i = 0; i < S * S; i++) {
    // White and red both have a lot of red; the outline is never drawn.
    if (d[i * 4] < 150 || d[i * 4 + 3] < 120) continue;
    l = Math.min(l, i % S);
    r = Math.max(r, i % S);
    t = Math.min(t, (i / S) | 0);
    b = Math.max(b, (i / S) | 0);
  }
  const { left, right, top, bottom } = BOX;
  const k = Math.min((right - left) / (r - l), (bottom - top) / (b - t));
  x.clearRect(0, 0, S, S);
  x.drawImage(
    img,
    (left + right) / 2 - ((l + r) / 2) * k,
    (top + bottom) / 2 - ((t + b) / 2) * k,
    S * k,
    S * k,
  );
  return x.getImageData(0, 0, S, S).data;
}
// d: S x S pixels, RGBA. kind is 0 nothing, 1 white, 2 red, 3 outline.
export function relief(d: ArrayLike<number>): Relief {
  const n = S * S,
    kind = new Uint8Array(n),
    far = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = d[i * 4],
      g = d[i * 4 + 1],
      b = d[i * 4 + 2],
      a = d[i * 4 + 3];
    if (a < 120) continue;
    kind[i] = r > 150 && g < 130 ? 2 : Math.min(r, g, b) > 150 ? 1 : 3;
    far[i] = 999;
  }
  const pass = (from: number, to: number, s: number) => {
    for (let y = from; y !== to; y += s)
      for (let q = s > 0 ? 1 : S - 2; q > 0 && q < S - 1; q += s) {
        const i = y * S + q;
        if (far[i])
          far[i] = Math.min(
            far[i],
            far[i - s] + 1,
            far[i - s * S] + 1,
            far[i - s * S - s] + 1.41,
            far[i - s * S + s] + 1.41,
          );
      }
  };
  pass(1, S - 1, 1);
  pass(S - 2, 0, -1);
  const h = far.map((v) => {
    const t = 1 - Math.min(1, v / 52);
    return Math.sqrt(1 - t * t);
  });
  for (let k = 0; k < 4; k++) {
    const s = h.slice();
    for (let y = 4; y < S - 4; y++)
      for (let q = 4; q < S - 4; q++) {
        const i = y * S + q;
        h[i] =
          (s[i] * 2 + s[i - 4] + s[i + 4] + s[i - 4 * S] + s[i + 4 * S]) / 6;
      }
  }
  return { kind, h };
}
// Tries a few times, then the hero does without that pose.
const loadPose = (name: Pose) =>
  new Promise<Relief | null>((done) => {
    const src = `/orpheus-${name}.png`,
      img = new Image();
    let tries = 0;
    img.onload = () => done(relief(readImage(img)));
    img.onerror = () => {
      if (++tries > 3) done(null);
      else
        setTimeout(() => {
          img.src = `${src}?${tries}`;
        }, 500 * tries);
    };
    img.src = src;
  });

type Spot = { x: number; y: number };
type Hit = "word" | "hat" | "orpheus";
const WORD = "RSVP";
const POKES = [
  "Hey!",
  "That tickles",
  "I'm trying to count",
  "Okay, that's enough",
];

export function mountHero(
  { field, canvas: cv, say, words, act, live, pitch }: HeroParts,
  signal: AbortSignal,
): void {
  const draw = painter(cv, signal, () => wake());
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const voice = getComputedStyle(say).fontFamily;

  /* ---- measurements ---- */
  let W = 0,
    H = 0,
    // Canvas pixels per CSS pixel.
    D = 1,
    wide = true,
    cell = 8,
    // Where Orpheus ends, and the left and right edges of the page.
    floorY = 0,
    left = 0,
    right = 0;
  let word = { x: 0, y: 0, w: 0, h: 0 };
  const orph = { x: 0, y: 0, s: 1, hop: 0, hv: 0 };
  const poses: Partial<Record<Pose, Relief | null>> = {};
  let pose: Pose = "watching";

  /* ---- the marks: home, place, speed, direction, size, dither ---- */
  let n = 0;
  let X = new Float32Array(0),
    Y = X,
    x = X,
    y = X,
    vx = X,
    vy = X,
    ax = X,
    ay = X,
    size = X,
    B = X,
    // What is drawn this frame.
    marks = X,
    ink = new Uint8Array(0),
    // 1 for a mark of the word, and 1 once the color has reached it.
    letter = ink,
    lit = ink;

  const lamp = { x: 0, y: 0 };
  const turn = { x: 0, y: 0 };
  const ptr = { x: 0, y: 0, on: false };
  let waves: (Spot & { t: number })[] = [];
  // The color moving through the word, in or out, and whether it is in.
  let spread: (Spot & { t: number }) | null = null;
  let hat = 0;
  let leaving = false;

  // Whether any pose ever draws here, allowing for the turning head and the hop.
  function reachable(bx: number, by: number): boolean {
    if (bx < -12 || bx > S + 12 || by < -30 || by > S) return false;
    const near = [-14, 0, 14];
    return Object.values(poses).some(
      (P) =>
        P &&
        near.some((ox) =>
          [-14, 0, 14, 28].some((oy) => {
            const u = Math.round(bx + ox),
              v = Math.round(by + oy);
            return u >= 0 && u < S && v >= 0 && v < S && P.kind[v * S + u] > 0;
          }),
        ),
    );
  }

  function layout(): void {
    W = field.clientWidth;
    H = field.clientHeight;
    D = Math.min(2, devicePixelRatio || 1);
    cv.width = W * D;
    cv.height = H * D;
    wide = W > 767;
    cell = wide ? clamp(W / 196, 6, 9) : clamp(W / 88, 3.9, 6);
    const box = pitch.getBoundingClientRect();
    const css = getComputedStyle(pitch);
    left = box.left + parseFloat(css.paddingLeft);
    right = box.right - parseFloat(css.paddingRight);
    floorY = H - cell * 1.6;
    orph.s = wide
      ? Math.min((H - 104) / 192, ((right - left) * 0.4) / 178)
      : Math.min((W * 0.62) / 178, (H - 250) / 176);
    orph.x = wide ? right - 216 * orph.s : W / 2 - 128 * orph.s;
    orph.y = floorY - BOX.bottom * orph.s;
    // Beside Orpheus and under the speech bubble; on a phone, over both.
    const top = wide ? bubbleY(24) + 44 : 88;
    word = {
      x: left,
      y: top,
      w: wide ? orph.x + 22 * orph.s - left - 40 : right - left,
      h: wide
        ? floorY - top - cell * 5
        : Math.max(70, orph.y + 7 * orph.s - top - 82),
    };

    // Marks only where something can be drawn: the letters, and Orpheus.
    const inside = letters(WORD, voice, word, cell, !wide);
    const gx = cell * 0.86;
    const gy = cell * 1.15;
    const spots: [number, number, number, number][] = [];
    for (let row = 0; row * gy < H; row++) {
      for (let col = 0; col * gx < W; col++) {
        const px = (col + (row % 2 ? 0.5 : 0)) * gx;
        const py = (row + 0.5) * gy;
        const order = dither(row, col);
        if (inside(px, py)) spots.push([px, py, order, 1]);
        else if (reachable((px - orph.x) / orph.s, (py - orph.y) / orph.s))
          spots.push([px, py, order, 0]);
      }
    }
    n = spots.length;
    [X, Y, x, y, vx, vy, ax, ay, size, B] = Array.from(
      { length: 10 },
      () => new Float32Array(n),
    );
    [ink, letter, lit] = Array.from({ length: 3 }, () => new Uint8Array(n));
    marks = new Float32Array(n * PER_MARK);
    spots.forEach(([px, py, order, isLetter], i) => {
      X[i] = x[i] = px;
      Y[i] = y[i] = py;
      ay[i] = 1;
      B[i] = order;
      letter[i] = isLetter;
      lit[i] = leaving ? 1 : 0;
    });
    lamp.x = orph.x + 60 * orph.s;
    lamp.y = orph.y + 20 * orph.s;
    place();
  }

  /* ---- drawing ---- */
  function paint(now: number, dt: number): void {
    const P = poses[pose];
    const reach = wide ? 210 : 120;
    const breathe = calm ? 0 : Math.sin(now / 950) * 1.5;
    const oy = orph.y + orph.hop;
    if (spread && (spread.t += dt) > 1.2) {
      lit.fill(leaving ? 1 : 0);
      spread = null;
    }
    const grow = calm ? 1 : 1 - Math.exp(-dt * 17);
    const swing = calm ? 1 : 1 - Math.exp(-dt * 14);
    const q = dt * 60;
    const drag = Math.pow(0.81, q);
    const glow = 1 / (W * W * 0.055);
    const reach2 = reach * reach;
    let count = 0;
    for (let i = 0; i < n; i++) {
      // v: how big. k: which ink. dx, dy: which way it points.
      let v = 0,
        k = 0,
        dx = 0,
        dy = 1;
      if (letter[i]) {
        if (
          spread &&
          Math.hypot(X[i] - spread.x, Y[i] - spread.y) < spread.t * 1050
        )
          lit[i] = leaving ? 1 : 0;
        const d2 = (X[i] - lamp.x) ** 2 + (Y[i] - lamp.y) ** 2;
        const t = 0.46 + 0.64 * Math.exp(-d2 * glow) + (B[i] - 0.5) * 0.3;
        k = lit[i] ? (t > 0.42 ? 4 : 3) : t > 0.5 ? 2 : 1;
        v = clamp(t + 0.16, 0.62, 0.95);
      } else if (P) {
        const qy = (Y[i] - oy) / orph.s,
          up = clamp((205 - qy) / 205),
          bx = (X[i] - orph.x) / orph.s - turn.x * 7 * up * up,
          by = qy - breathe * up,
          p = (by | 0) * S + (bx | 0);
        const drawn = bx > 4 && bx < S - 5 && by > 4 && by < S - 5 && P.kind[p];
        const h = drawn ? P.h[p] : 0,
          fx = clamp(bx - turn.x * 11 * h, 1, S - 2),
          fy = clamp(by - turn.y * 8 * h, 1, S - 2);
        const part = drawn ? P.kind[(fy | 0) * S + (fx | 0)] || drawn : 0;
        // 3 is the outline: left dark.
        if (part === 1 || part === 2) {
          const nx = (P.h[p - 4] - P.h[p + 4]) * 6.5,
            ny = (P.h[p - 4 * S] - P.h[p + 4 * S]) * 6.5,
            slope = Math.sqrt(nx * nx + ny * ny),
            lx = (lamp.x - orph.x) / orph.s - bx,
            ly = (lamp.y - oy) / orph.s - by,
            lz = 96 - h * 30,
            ld = Math.sqrt(lx * lx + ly * ly + lz * lz);
          const light =
            Math.max(
              0,
              (nx * lx + ny * ly + lz) / ld / Math.sqrt(slope * slope + 1),
            ) /
            (1 + (ld / 560) ** 2);
          const t = 0.43 + 0.98 * light + (B[i] - 0.5) * 0.32;
          // Marks follow the shape, like an engraving.
          if (slope > 0.12) {
            const side = nx < 0 ? -1 : 1,
              w = Math.min(1, slope * 1.6);
            dx = (-ny / slope) * side * w;
            dy = (nx / slope) * side * w + (1 - w);
          }
          if (part === 2) {
            k = t > 0.4 ? 4 : 3;
            v = t > 0.4 ? 0.7 + t * 0.28 : 0.62;
          } else if (t > 0.6) {
            k = 2;
            v = 0.74 + (t - 0.6) * 0.5;
          } else {
            k = t > 0.33 ? 1 : 0;
            v = 0.6 + k * t * 0.28;
          }
        }
      }

      let toX = X[i],
        toY = Y[i],
        lift = 0;
      if (v && !calm) {
        // Lean in and look at whoever is there.
        const tx = ptr.x - X[i],
          ty = ptr.y - Y[i],
          far2 = tx * tx + ty * ty;
        if (ptr.on && far2 < reach2) {
          const d = Math.sqrt(far2) || 1,
            g = (1 - d / reach) ** 1.4,
            ux = tx / d,
            uy = ty / d,
            side = ux * dx + uy * dy < 0 ? -1 : 1,
            lean = cell * 1.5 * g * Math.min(1, d / (cell * 5)),
            turned = Math.min(1, g * 2.2);
          dx += (ux * side - dx) * turned;
          dy += (uy * side - dy) * turned;
          toX += ux * lean;
          toY += uy * lean;
          v *= 1 + 0.3 * g;
        }
        for (const w of waves) {
          const far = Math.hypot(X[i] - w.x, Y[i] - w.y) - w.t * 1050;
          lift += Math.exp(-((far / 46) ** 2)) * (1 - w.t / 1.3);
        }
        v *= 1 + 0.25 * Math.min(1, lift);
        // The word has its own color moving through it when you RSVP.
        if (lift > 0.42 && !spread) k = 4;
      }

      if (v) ink[i] = k;
      size[i] += (Math.min(1, v) - size[i]) * grow;
      if (size[i] < 0.06) {
        if (!v) size[i] = 0;
        x[i] = X[i];
        y[i] = Y[i];
        vx[i] = vy[i] = 0;
        continue;
      }
      vx[i] = (vx[i] + (toX - x[i]) * 0.09 * q) * drag;
      vy[i] = (vy[i] + (toY - y[i]) * 0.09 * q) * drag;
      x[i] += vx[i] * q;
      y[i] += vy[i] * q;
      // A mark has no front, so it turns the short way.
      const flip = ax[i] * dx + ay[i] * dy < 0 ? -1 : 1;
      ax[i] += (dx * flip - ax[i]) * swing;
      ay[i] += (dy * flip - ay[i]) * swing;
      const long =
        (cell * 0.23 * size[i]) /
        (Math.sqrt(ax[i] * ax[i] + ay[i] * ay[i]) || 1);
      const high = y[i] - lift * cell * 2.4;
      marks.set(
        [x[i], high, ax[i] * long, ay[i] * long, size[i] * cell * 0.7, ink[i]],
        count++ * PER_MARK,
      );
    }
    draw({
      marks,
      count,
      inks: [...CHALK, HATS[hat].deep, HATS[hat].lit],
      width: W,
      height: H,
      density: D,
    });
  }

  /* ---- frames ----
     Every one while something happens and just after, a few a second while
     Orpheus idles, then none. A page left open must cost nothing. */
  let raf = 0,
    timer: Timer,
    last = 0,
    seen = true,
    briskUntil = 0,
    awakeUntil = 0;
  function frame(now: number): void {
    // 60 a second is plenty, also on a faster screen.
    if (now - last < 11) return request();
    raf = 0;
    const dt = Math.min(0.07, (now - last) / 1000 || 0.016);
    last = now;
    waves = waves.filter((w) => (w.t += dt) < 1.3);
    const cx = orph.x + 128 * orph.s,
      cy = orph.y + 110 * orph.s,
      idle = !ptr.on || calm,
      // With nobody there, the light wanders by itself.
      lx = idle
        ? cx - 120 * orph.s + Math.cos(now / 1900) * 70 * orph.s
        : ptr.x,
      ly = idle
        ? cy - 120 * orph.s + Math.sin(now / 1500) * 26 * orph.s
        : ptr.y,
      k = 1 - Math.exp(-dt * (idle ? 2.4 : 9));
    lamp.x += (lx - lamp.x) * k;
    lamp.y += (ly - lamp.y) * k;
    turn.x += (clamp((lamp.x - cx) / (W * 0.32), -1, 1) - turn.x) * k;
    turn.y += (clamp((lamp.y - cy) / (H * 0.6), -1, 1) - turn.y) * k;
    orph.hv += (-orph.hop * 190 - orph.hv * 13) * dt;
    orph.hop += orph.hv * dt;
    paint(now, dt);
    if (calm) return;
    const hopping = Math.abs(orph.hop) + Math.abs(orph.hv) > 0.6;
    if (hopping || waves.length || spread || now < briskUntil) request();
    else if (now < awakeUntil) timer = setTimeout(request, 70);
  }
  function request(): void {
    raf = requestAnimationFrame(frame);
  }
  function wake(): void {
    briskUntil = performance.now() + 700;
    awakeUntil = briskUntil + 5000;
    // Nothing to draw before the page is measured.
    if (!W || raf || !seen || document.hidden || signal.aborted) return;
    clearTimeout(timer);
    request();
  }

  /* ---- Orpheus talking ---- */
  let pokes = 0,
    beat: Timer;
  function talk(text: string, asking = false): void {
    words.textContent = live.textContent = text;
    act.hidden = !asking;
    place();
    if (calm) return;
    say.animate(
      [
        { opacity: 0, scale: 0.94 },
        { opacity: 1, scale: 1 },
      ],
      { duration: 260, easing: "cubic-bezier(.23,1,.32,1)" },
    );
  }
  const bubbleY = (row: number) => Math.max(112, orph.y + row * orph.s);
  function place(): void {
    const kind = poses[pose]?.kind;
    if (!kind) return;
    const hatTop = (kind.findIndex(Boolean) / S) | 0;
    if (wide) {
      // Against the hat, near its top, and always clear of the word below.
      const row = Math.min(55, hatTop + 15);
      let edge = S;
      for (let y = row - 6; y <= row + 6; y++) {
        const col = kind.subarray(y * S, (y + 1) * S).findIndex(Boolean);
        if (col >= 0) edge = Math.min(edge, col);
      }
      say.style.left = `${Math.max(say.offsetWidth + 20, orph.x + (edge - 14) * orph.s)}px`;
      say.style.top = `${bubbleY(row)}px`;
    } else {
      const half = say.offsetWidth / 2 + 12;
      say.style.left = `${clamp(orph.x + 92 * orph.s, half, W - half)}px`;
      // Just above the hat, wherever this pose has it.
      say.style.top = `${orph.y + hatTop * orph.s - 16}px`;
    }
  }
  function face(next: Pose, hop = false): void {
    pose = next;
    place();
    if (hop && !calm) orph.hv = -430 * Math.max(0.6, orph.s / 2.2);
    wake();
  }
  // What they say when nothing else is going on.
  function settle(): void {
    if (signal.aborted) return;
    if (leaving) color(false, { x: orph.x, y: floorY });
    face("watching");
    talk("You coming?", true);
  }
  function settleSoon(ms: number): void {
    clearTimeout(beat);
    beat = setTimeout(settle, ms);
  }
  // Fills the word with the color of the hat, or empties it.
  function color(on: boolean, from: Spot): void {
    leaving = on;
    if (calm) lit.fill(on ? 1 : 0);
    else spread = { ...from, t: 0 };
  }
  function goodbye(from: Spot): void {
    color(true, from);
    if (!calm) waves.push({ ...from, t: 0 });
    face("thumbs-up", true);
    talk("See you there!");
    // For whoever opened it in a new tab, or comes back.
    settleSoon(3000);
  }

  /* ---- clicking on things ---- */
  function under({ x: px, y: py }: Spot): Hit | null {
    const { x: l, y: t, w, h } = word;
    if (px > l && px < l + w && py > t && py < t + h) return "word";
    const bx = Math.round((px - orph.x) / orph.s),
      by = Math.round((py - orph.y - orph.hop) / orph.s);
    if (bx < 0 || bx >= S || by < 0 || by >= S) return null;
    const kind = poses[pose]?.kind;
    if (!kind?.[by * S + bx]) return null;
    // The hat has dark seams; what is around them decides.
    const near = [0, -9, 9].map((d) => kind[(by + d) * S + bx]);
    return near.find((k) => k === 1 || k === 2) === 2 ? "hat" : "orpheus";
  }
  function inField(e: MouseEvent): Spot {
    const f = field.getBoundingClientRect();
    return { x: e.clientX - f.left, y: e.clientY - f.top };
  }
  function click(e: MouseEvent): void {
    const at = inField(e);
    const hit = under(at);
    if (hit === "word") {
      goodbye(at);
      location.assign(act.href);
      return;
    }
    if (!calm) waves.push({ ...at, t: 0 });
    if (hit === "hat") {
      hat = (hat + 1) % HATS.length;
      const { lit: shade, hover, text } = HATS[hat];
      const css = field.parentElement!.style;
      css.setProperty("--red", shade);
      css.setProperty("--red-lit", hover);
      css.setProperty("--on-red", text);
      css.setProperty("--mark", text === "#fff" ? "none" : "brightness(0)");
      face(pose, true);
    } else if (hit === "orpheus") {
      face(pokes % 2 ? "watching" : "happy", true);
      talk(POKES[pokes++ % POKES.length]);
      settleSoon(1900);
    }
    wake();
  }
  cv.addEventListener("click", click, { signal });
  act.addEventListener("click", (e) => goodbye(inField(e)), { signal });
  field.addEventListener(
    "pointermove",
    (e) => {
      Object.assign(ptr, inField(e));
      ptr.on = e.pointerType !== "touch" || e.pressure > 0;
      cv.style.cursor = under(ptr) ? "pointer" : "";
      wake();
    },
    { signal },
  );
  const away = () => {
    ptr.on = false;
    wake();
  };
  field.addEventListener("pointerleave", away, { signal });
  addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerType === "touch") away();
    },
    { signal },
  );

  const watcher = new IntersectionObserver((entries) => {
    seen = entries[0].isIntersecting;
    if (seen) wake();
  });
  watcher.observe(field);
  document.addEventListener("visibilitychange", wake, { signal });
  let width = innerWidth;
  addEventListener(
    "resize",
    () => {
      // A phone's address bar leaving and going is not a resize.
      if (!W || (innerWidth === width && !wide)) return;
      width = innerWidth;
      layout();
      wake();
    },
    { signal },
  );
  signal.addEventListener("abort", () => {
    watcher.disconnect();
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    clearTimeout(beat);
  });

  const names: Pose[] = ["watching", "thumbs-up", "happy"];
  const drawings = Promise.all(names.map(loadPose)).then((loaded) => {
    loaded.forEach((r, i) => {
      poses[names[i]] = r;
    });
  });
  const start = () => {
    if (signal.aborted) return;
    layout();
    // The speech bubble needs someone to say it.
    say.hidden = !poses.watching;
    settle();
  };
  // Everything at once when the drawings are quick. When they are not, the word
  // goes first: they must never leave the page empty.
  void Promise.all([
    Promise.race([drawings, new Promise((go) => setTimeout(go, 700))]),
    document.fonts.load(`700 20px ${voice}`),
    document.fonts.load(`900 100px ${voice}`, WORD),
  ]).then(() => {
    start();
    if (!poses.watching) void drawings.then(start);
  });
}
