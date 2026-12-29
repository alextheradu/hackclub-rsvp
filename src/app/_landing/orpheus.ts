// The hero: the word RSVP and Orpheus leaning on it, dithered in square pixels.
// The word thins out toward the bottom, and the pointer sends ripples through it.
// Orpheus is their own drawing given some depth and light.
//
// The word and the button in the speech bubble both go to sign in, and the word
// fills up on the way out. Click Orpheus to say hi, or the hat to change every
// color.

import { follow, frames, type Spot } from "@/components/dither/frames";
import {
  LIFE,
  loadFont,
  rgb,
  stage,
  wake as trail,
  type Ripple,
  type Skin,
} from "@/components/dither/stage";

type Timer = ReturnType<typeof setTimeout> | undefined;
export type HeroParts = {
  field: HTMLElement;
  canvas: HTMLCanvasElement;
  say: HTMLElement;
  words: HTMLElement;
  act: HTMLAnchorElement;
  live: HTMLElement;
  // The text above the word. The drawing stays under it and between its edges.
  pitch: HTMLElement;
};

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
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

const WORD = "RSVP";
// How tall the word can get for its width.
const SHAPE = 0.3;
const POKES = [
  "Hey!",
  "That tickles",
  "I'm trying to count",
  "Okay, that's enough",
];

// What the stage needs to draw a pose: height, white, red, solid.
function skinOf({ kind, h }: Relief): Skin {
  const data = new Float32Array(S * S * 4);
  kind.forEach((k, i) =>
    data.set([h[i], k === 1 ? 1 : 0, k === 2 ? 1 : 0, k ? 1 : 0], i * 4),
  );
  return { data, size: S };
}

export function mountHero(
  { field, canvas, say, words, act, live, pitch }: HeroParts,
  signal: AbortSignal,
): void {
  const on = stage(canvas, signal, () => wake());
  const calm =
    !on.quick || matchMedia("(prefers-reduced-motion: reduce)").matches;
  const voice = getComputedStyle(say).fontFamily;

  /* ---- measurements ---- */
  let W = 0,
    H = 0,
    // Orpheus beside the text, and the speech bubble beside Orpheus. Without the
    // room, each goes above the next. The widths are also in page.module.css.
    wide = true,
    beside = true;
  let word: ReturnType<typeof on.write> | undefined;
  const orph = { x: 0, y: 0, s: 1, hop: 0, hv: 0 };
  const poses: Partial<Record<Pose, (Relief & { skin: Skin }) | null>> = {};
  let pose: Pose = "watching";
  let hat = 0;
  let ripples: Ripple[] = [],
    trailed = { x: 0, y: 0 },
    // How full the word is, and whether it is filling up.
    fill = 0,
    leaving = false;
  // Where Orpheus looks, -1 to 1 across and down. They follow the pointer, and
  // look around by themselves once it rests.
  const look = { x: 0, y: 0 };
  let glance = { x: -0.5, y: 0.1 },
    nextGlance = 0,
    pointed = -9,
    moved = false;
  const deep = rgb(HATS[0].deep),
    lit = rgb(HATS[0].lit);

  function layout(): void {
    W = field.clientWidth;
    H = field.clientHeight;
    wide = W > 899;
    beside = W > 1199;
    const box = pitch.getBoundingClientRect();
    const css = getComputedStyle(pitch);
    const left = box.left + parseFloat(css.paddingLeft);
    const right = box.right - parseFloat(css.paddingRight);
    // The word runs along the bottom, from edge to edge, as tall as the text
    // above leaves it.
    const floor = H - 14;
    const free = box.bottom - field.getBoundingClientRect().top;
    const w = right - left;
    const h = Math.min(w * SHAPE, floor - free - 28);
    const top = floor - h;
    on.resize(W, H, wide ? 3 : 2);
    word = on.write(WORD, voice, { x: left, y: top, w, h });
    // Orpheus fills what is above it, paws over the V and the P.
    const head = beside ? 78 : wide ? 142 : free + 96;
    orph.s = Math.min((top - head) / 168, (w * (wide ? 0.31 : 0.72)) / 178);
    orph.x = Math.min(
      left + w * (wide ? 0.8 : 0.62) - 118 * orph.s,
      right - 216 * orph.s,
    );
    // The paws end at 201 in the drawing. They cover a little of the letters.
    orph.y = top + Math.min(25 * orph.s, h * 0.17) - 201 * orph.s;
    place();
  }

  /* ---- drawing ---- */
  const wake = frames(field, signal, { calm, alive: true }, (dt, clock) => {
    if (!word) return false;
    ripples = ripples.filter((r) => (r.t += dt) < LIFE);
    let busy = ripples.length > 0;
    // Moves a number toward another and keeps the frames coming until it is there.
    const ease = (from: number, to: number, speed: number) => {
      busy ||= Math.abs(to - from) > 0.01;
      return calm ? to : from + (to - from) * (1 - Math.exp(-dt * speed));
    };
    fill = ease(fill, leaving ? 1 : 0, 3.5);
    for (const [ink, to] of [
      [deep, rgb(HATS[hat].deep)],
      [lit, rgb(HATS[hat].lit)],
    ])
      to.forEach((c, i) => (ink[i] = ease(ink[i], c, 9)));
    orph.hv += (-orph.hop * 190 - orph.hv * 13) * dt;
    orph.hop += orph.hv * dt;
    busy ||= Math.abs(orph.hop) + Math.abs(orph.hv) > 0.6;

    const { x, y, s, hop } = orph;
    if (moved) pointed = clock;
    moved = false;
    if (clock > nextGlance) {
      nextGlance = clock + 1.4 + Math.random() * 2.2;
      glance = { x: Math.random() * 2 - 1, y: Math.random() - 0.45 };
    }
    const to =
      ptr.on && clock - pointed < 3
        ? {
            x: clamp((ptr.x - x - 120 * s) / (W * 0.3), -1, 1),
            y: clamp((ptr.y - y - 110 * s) / (H * 0.5), -1, 1),
          }
        : glance;
    const turned = calm ? 0 : 1 - Math.exp(-dt * 7);
    look.x += (to.x - look.x) * turned;
    look.y += (to.y - look.y) * turned;
    const breath = calm ? 0 : Math.sin(clock * 2.1) * 3.5;

    on.word(word, { deep, lit, clock, fill, ripples });
    const P = poses[pose];
    if (P)
      on.drawing(P.skin, {
        x,
        y: y + hop,
        size: S * s,
        bend: [look.x, look.y, breath],
        deep,
        lit,
      });
    return busy;
  });
  const ptr = follow(field, signal, () => {
    canvas.style.cursor = under(ptr) ? "pointer" : "";
    if (ptr.on && !calm) trailed = trail(ripples, trailed, ptr);
    moved = true;
    wake();
  });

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
    if (beside) {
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
    // One that is not here yet, or never came, would leave nobody there.
    pose = poses[next] ? next : "watching";
    place();
    if (hop && !calm) orph.hv = -430 * Math.max(0.6, orph.s / 2.2);
    wake();
  }
  // What they say when nothing else is going on.
  function settle(): void {
    if (signal.aborted) return;
    leaving = false;
    face("watching");
    talk("You coming?", true);
  }
  function settleSoon(ms: number): void {
    clearTimeout(beat);
    beat = setTimeout(settle, ms);
  }
  function goodbye(from: Spot): void {
    leaving = true;
    ripple(from);
    face("thumbs-up", true);
    talk("See you there!");
    // For whoever opened it in a new tab, or comes back.
    settleSoon(3000);
  }

  /* ---- clicking on things ---- */
  function under({ x, y }: Spot): "hat" | "orpheus" | "word" | null {
    const bx = Math.round((x - orph.x) / orph.s),
      by = Math.round((y - orph.y - orph.hop) / orph.s);
    const kind = poses[pose]?.kind;
    if (bx < 0 || bx >= S || by < 0 || by >= S || !kind?.[by * S + bx])
      return word?.under(x, y) ? "word" : null;
    // The hat has dark seams; what is around them decides.
    const near = [0, -9, 9].map((d) => kind[(by + d) * S + bx]);
    return near.find((k) => k === 1 || k === 2) === 2 ? "hat" : "orpheus";
  }
  function ripple(from: Spot): void {
    if (!calm) ripples.push({ x: from.x, y: from.y, t: 0, strength: 1 });
  }
  function click(e: MouseEvent): void {
    const at = ptr.place(e);
    const hit = under(at);
    if (hit === "word") {
      goodbye(at);
      location.assign(act.href);
      return;
    }
    ripple(at);
    // They feel it too.
    if (!calm) orph.hv -= 150;
    if (hit === "hat") {
      hat = (hat + 1) % HATS.length;
      const { lit: shade, deep: lip, hover, text } = HATS[hat];
      const css = field.parentElement!.style;
      css.setProperty("--accent", shade);
      css.setProperty("--accent-hover", hover);
      css.setProperty("--accent-lip", lip);
      css.setProperty("--on-accent", text);
      css.setProperty("--mark", text === "#fff" ? "none" : "brightness(0)");
      face(pose, true);
    } else if (hit === "orpheus") {
      face(pokes % 2 ? "watching" : "happy", true);
      talk(POKES[pokes++ % POKES.length]);
      settleSoon(1900);
    }
    wake();
  }
  canvas.addEventListener("click", click, { signal });
  act.addEventListener("click", (e) => goodbye(ptr.place(e)), { signal });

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
  signal.addEventListener("abort", () => clearTimeout(beat));

  const load = async (name: Pose) => {
    const r = await loadPose(name);
    poses[name] = r && { ...r, skin: skinOf(r) };
  };
  const first = load("watching");
  const start = () => {
    if (signal.aborted) return;
    layout();
    // Lets the text show, in the same frame as the drawing.
    field.dataset.drawn = "";
    // The speech bubble needs someone to say it.
    say.hidden = !poses.watching;
    settle();
  };
  // Everything at once when the drawing is quick. When it is not, the word goes
  // first: it must never leave the page empty. The other poses are for later.
  void Promise.all([
    loadFont(voice, WORD),
    Promise.race([first, new Promise((go) => setTimeout(go, 700))]),
  ]).then(() => {
    start();
    if (!poses.watching) void first.then(start);
    void first.then(() => Promise.all([load("thumbs-up"), load("happy")]));
  });
}
