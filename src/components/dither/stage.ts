// Draws a big word and a shaded drawing in a few flat inks, dithered. It is all
// worked out in big square pixels, which also makes it cheap: the canvas is a
// few hundred pixels wide and the browser scales it up.

import type { Spot } from "./frames";

export type RGB = [number, number, number];
export const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as RGB;
type Inks = { deep: RGB; lit: RGB };

// RGBA per texel: how far it stands out, how white, how red and how solid.
export type Skin = { data: Float32Array; size: number };
// The word, drawn out of sight at the size of the canvas.
type Paper = { sheet: HTMLCanvasElement; top: number; tall: number };

// A ripple starts somewhere, spreads, and is gone after LIFE seconds.
export const LIFE = 1.3;
const MOST = 12;
export type Ripple = Spot & { t: number; strength: number };

const VERTEX = `#version 300 es
in vec2 corner;
uniform vec4 box;
uniform vec2 page;
out vec2 uv;
void main() {
  uv = corner;
  gl_Position = vec4((box.xy + corner * box.zw) / page * vec2(2, -2) + vec2(-1, 1), 0, 1);
}`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D skin;
uniform vec2 page, span;
// How far a drawing turns its head, across and down, and its breath.
uniform vec3 bend;
uniform vec3 deep, lit;
uniform vec4 ripples[${MOST}];
uniform float size, clock, fill;
uniform bool drawing;
const vec3 WHITE = vec3(1), SHADE = vec3(.56, .55, .68), LINE = vec3(.19, .17, .30);
const vec3 SUN = normalize(vec3(-.38, -.66, .65));

float bayer2(vec2 p) { p = floor(p); return fract(p.x * .5 + p.y * p.y * .75); }
float bayer(vec2 p) {
  return bayer2(p * .25) * .0625 + bayer2(p * .5) * .25 + bayer2(p) + .008;
}
float height(vec2 p) { return texture(skin, p / size).r; }

vec4 shaded(float order) {
  // The head sways over paws that stay put, and what stands out most moves most.
  vec2 p = uv * size;
  float up = clamp(1. - uv.y * 1.3, 0., 1.);
  p -= vec2(bend.x * 17. * up * up, bend.z * up);
  vec4 s = texture(skin, p / size);
  if (s.a < .5) discard;
  // Not the edges or the paws, or their outlines would come loose.
  float moves = s.r * s.r * s.r * min(1., up * 2.5);
  vec4 face = texture(skin, (p - bend.xy * vec2(18, 12) * moves) / size);
  if (face.a > .5) s = face;
  vec2 slope = vec2(height(p + vec2(2, 0)) - height(p - vec2(2, 0)),
                    height(p + vec2(0, 2)) - height(p - vec2(0, 2))) * 9.;
  float light = max(0., dot(normalize(vec3(-slope, 1)), SUN));
  if (s.b > .5) {
    float t = .2 + light * .72;
    if (t < .62) return vec4(smoothstep(.04, .62, t) > order ? lit : deep, 1);
    return vec4(smoothstep(.66, 1.25, t) > order ? WHITE : lit, 1);
  }
  if (s.g > .5) return vec4(light * 1.9 - .02 > order ? WHITE : SHADE, 1);
  return vec4(LINE, 1);
}

vec4 word(float order) {
  vec2 p = uv * page, push = vec2(0);
  float lift = 0.;
  for (int i = 0; i < ${MOST}; i++) {
    vec4 r = ripples[i];
    if (r.w <= 0.) continue;
    vec2 d = p - r.xy;
    float far = length(d) + .01, front = (far - r.z * 620.) / 44.;
    float ring = r.w * exp(-front * front) * (1. - r.z / ${LIFE});
    lift += ring;
    push += d / far * ring;
  }
  // At most 70 pixels, so the letters stay within the room they are given.
  push *= min(1., 3.5 / (length(push) + .01));
  if (texture(skin, (p - push * 20.) / page).a < .5) discard;
  float down = (p.y - span.x) / span.y;
  // Solid at the top, thinning out toward the bottom, in a slow swell.
  float t = 1.32 - down * 1.12 + .07 * sin(p.x * .008 + clock) + lift * .9 + fill * 1.4;
  if (t < .5) { if (t * 2. < order) discard; return vec4(deep, 1); }
  if (t < 1.) return vec4(t * 2. - 1. > order ? lit : deep, 1);
  return vec4((lift - .25) * 1.3 > order ? WHITE : lit, 1);
}

void main() {
  float order = bayer(gl_FragCoord.xy);
  color = drawing ? shaded(order) : word(order);
}`;

type Stage = {
  word(
    paper: Paper,
    look: Inks & { clock: number; fill: number; ripples: Ripple[] },
  ): void;
  drawing(
    skin: Skin,
    look: Inks & Spot & { size: number; bend: [number, number, number] },
  ): void;
};

function onGpu(gl: WebGL2RenderingContext, page: () => Spot): Stage {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
    gl.STATIC_DRAW,
  );
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const at = Object.fromEntries(
    "box page span bend deep lit ripples size clock fill drawing"
      .split(" ")
      .map((name) => [name, gl.getUniformLocation(program, name)]),
  );

  function texture(): WebGLTexture {
    const made = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, made);
    for (const [key, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ])
      gl.texParameteri(gl.TEXTURE_2D, key, value);
    return made;
  }
  const skins = new Map<Skin, WebGLTexture>();
  // There is one word at a time; a new size of page brings a new sheet.
  const sheet = texture();
  let shown: Paper | undefined;

  function quad(box: [number, number, number, number], inks: Inks): void {
    const { x, y } = page();
    gl.uniform4fv(at.box, box);
    gl.uniform2f(at.page, x, y);
    gl.uniform3fv(at.deep, inks.deep);
    gl.uniform3fv(at.lit, inks.lit);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  return {
    word(paper, look) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindTexture(gl.TEXTURE_2D, sheet);
      if (paper !== shown) {
        shown = paper;
        const { RGBA, UNSIGNED_BYTE, TEXTURE_2D } = gl;
        gl.texImage2D(TEXTURE_2D, 0, RGBA, RGBA, UNSIGNED_BYTE, paper.sheet);
      }
      const list = new Float32Array(MOST * 4);
      look.ripples
        .slice(-MOST)
        .forEach((r, i) => list.set([r.x, r.y, r.t, r.strength], i * 4));
      gl.uniform4fv(at.ripples, list);
      gl.uniform2f(at.span, paper.top, paper.tall);
      gl.uniform1f(at.clock, look.clock);
      gl.uniform1f(at.fill, look.fill);
      gl.uniform1i(at.drawing, 0);
      quad([0, 0, page().x, page().y], look);
    },
    drawing(skin, { x, y, size, bend, ...inks }) {
      let known = skins.get(skin);
      if (known) gl.bindTexture(gl.TEXTURE_2D, known);
      else {
        skins.set(skin, (known = texture()));
        const { TEXTURE_2D, RGBA16F, RGBA, FLOAT } = gl;
        // Half floats can be smoothed on every device; full ones cannot.
        gl.texImage2D(
          TEXTURE_2D,
          0,
          RGBA16F,
          skin.size,
          skin.size,
          0,
          RGBA,
          FLOAT,
          skin.data,
        );
      }
      gl.uniform1f(at.size, skin.size);
      gl.uniform3fv(at.bend, bend);
      gl.uniform1i(at.drawing, 1);
      quad([x, y, size, size], inks);
    },
  };
}

// Without WebGL: the same shapes in plain colors. Slow, so nothing should move.
function onCanvas(c: CanvasRenderingContext2D, page: () => Spot): Stage {
  const css = (ink: RGB) => `rgb(${ink.map((v) => v * 255).join()})`;
  return {
    word({ sheet }, { lit }) {
      const { width, height } = c.canvas;
      c.clearRect(0, 0, width, height);
      c.drawImage(sheet, 0, 0);
      c.globalCompositeOperation = "source-in";
      c.fillStyle = css(lit);
      c.fillRect(0, 0, width, height);
      c.globalCompositeOperation = "source-over";
    },
    drawing(skin, { x, y, size, lit }) {
      const k = c.canvas.width / page().x;
      const dot = (size / skin.size) * k;
      for (let i = 0; i < skin.size ** 2; i++) {
        const [, white, red, solid] = skin.data.subarray(i * 4, i * 4 + 4);
        if (!solid) continue;
        c.fillStyle = red ? css(lit) : white ? "#fff" : "#302b4d";
        const col = i % skin.size,
          row = (i / skin.size) | 0;
        c.fillRect(x * k + col * dot, y * k + row * dot, dot + 1, dot + 1);
      }
    },
  };
}

export function stage(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  redraw: () => void,
) {
  const page = { x: 1, y: 1 };
  let px = 1;
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    alpha: true,
  });
  let on = gl
    ? onGpu(gl, () => page)
    : onCanvas(canvas.getContext("2d")!, () => page);
  if (gl) {
    // The browser can take the GPU away and give it back later.
    canvas.addEventListener("webglcontextlost", (e) => e.preventDefault(), {
      signal,
    });
    canvas.addEventListener(
      "webglcontextrestored",
      () => {
        on = onGpu(gl, () => page);
        redraw();
      },
      { signal },
    );
  }
  return {
    // Whether it is quick enough to animate.
    quick: Boolean(gl),
    // The page is this big now, in squares of a few CSS pixels.
    resize(width: number, height: number, square: number): void {
      px = square;
      canvas.width = Math.ceil(width / px);
      canvas.height = Math.ceil(height / px);
      page.x = canvas.width * px;
      page.y = canvas.height * px;
      canvas.style.width = `${page.x}px`;
      canvas.style.height = `${page.y}px`;
    },
    // Writes a word from edge to edge of a box, standing on its floor.
    write(
      text: string,
      font: string,
      box: Spot & { w: number; h: number },
    ): Paper & { under(x: number, y: number): boolean } {
      const sheet = document.createElement("canvas");
      sheet.width = canvas.width;
      sheet.height = canvas.height;
      const g = sheet.getContext("2d", { willReadFrequently: true })!;
      const set = (size: number) => {
        g.font = `700 ${size}px ${font}`;
        // Heavier than the font comes.
        g.lineWidth = size * 0.05;
        return [...text].map((letter) => {
          const m = g.measureText(letter);
          return {
            letter,
            start: m.actualBoundingBoxLeft + g.lineWidth / 2,
            wide:
              m.actualBoundingBoxLeft + m.actualBoundingBoxRight + g.lineWidth,
          };
        });
      };
      const sum = (row: ReturnType<typeof set>) =>
        row.reduce((all, l) => all + l.wide, 0);
      const trial = set(100);
      const cap = g.measureText("V").actualBoundingBoxAscent + g.lineWidth;
      const gap = 0.045 * cap;
      const gaps = text.length - 1;
      const k = Math.min(box.h / cap, box.w / (sum(trial) + gaps * gap));
      const row = set(100 * k);
      // A little wider than the font comes, if there is room.
      const wider = Math.min(1.16, (box.w - gaps * gap * k) / sum(row));
      const between = (box.w / wider - sum(row)) / gaps;
      g.setTransform(wider / px, 0, 0, 1 / px, 0, 0);
      let left = box.x / wider;
      for (const { letter, start, wide } of row) {
        const y = box.y + box.h - g.lineWidth / 2;
        g.fillText(letter, left + start, y);
        g.strokeText(letter, left + start, y);
        left += wide + between;
      }
      return {
        sheet,
        top: box.y + box.h - cap * k,
        tall: cap * k,
        under: (x, y) => g.getImageData(x / px, y / px, 1, 1).data[3] > 0,
      };
    },
    word: ((paper, look) => on.word(paper, look)) as Stage["word"],
    drawing: ((skin, look) => on.drawing(skin, look)) as Stage["drawing"],
  };
}

// The font comes from another server. Without it the word is still written, in
// the next font of the list.
export const loadFont = (font: string, text: string) =>
  document.fonts.load(`700 100px ${font}`, text).catch(() => []);

// Ripples the pointer leaves behind as it moves.
export function wake(ripples: Ripple[], from: Spot, to: Spot): Spot {
  if (Math.hypot(to.x - from.x, to.y - from.y) < 70) return from;
  ripples.push({ ...to, t: 0, strength: 0.42 });
  return { x: to.x, y: to.y };
}
