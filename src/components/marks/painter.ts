// Draws the marks: thousands of short round-ended lines, every frame. On the
// GPU that is one call and next to no work; the 2D canvas is only there for
// browsers without WebGL.

// What a mark takes in the list: x, y, half of its line (x, y), width, ink.
export const PER_MARK = 6;
export type Scene = {
  marks: Float32Array;
  count: number;
  // Hex colors, picked by a mark's ink.
  inks: string[];
  // CSS pixels, and canvas pixels per CSS pixel.
  width: number;
  height: number;
  density: number;
};

const VERTEX = `
attribute vec4 line;
attribute vec2 look;
uniform vec2 size;
uniform float density;
uniform vec3 inks[5];
varying vec3 color;
varying vec2 half_line;
varying float radius;
varying float box;
void main() {
  half_line = line.zw * density;
  radius = look.x * density * .5;
  box = 2. * (length(half_line) + radius + 1.);
  color = inks[int(look.y + .5)];
  gl_PointSize = box;
  gl_Position = vec4(line.xy / size * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
}`;
const FRAGMENT = `
precision mediump float;
varying vec3 color;
varying vec2 half_line;
varying float radius;
varying float box;
void main() {
  vec2 p = (gl_PointCoord - .5) * box;
  float along = dot(p, half_line) / max(dot(half_line, half_line), .0001);
  float away = length(p - half_line * clamp(along, -1., 1.));
  gl_FragColor = vec4(color, 1.) * clamp(radius - away + .5, 0., 1.);
}`;

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

function onGpu(gl: WebGLRenderingContext): (scene: Scene) => void {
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
  const line = gl.getAttribLocation(program, "line");
  const look = gl.getAttribLocation(program, "look");
  gl.enableVertexAttribArray(line);
  gl.enableVertexAttribArray(look);
  gl.vertexAttribPointer(line, 4, gl.FLOAT, false, PER_MARK * 4, 0);
  gl.vertexAttribPointer(look, 2, gl.FLOAT, false, PER_MARK * 4, 16);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const size = gl.getUniformLocation(program, "size");
  const density = gl.getUniformLocation(program, "density");
  const inks = gl.getUniformLocation(program, "inks");
  return (s) => {
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(size, s.width, s.height);
    gl.uniform1f(density, s.density);
    gl.uniform3fv(inks, s.inks.flatMap(rgb));
    gl.bufferData(
      gl.ARRAY_BUFFER,
      s.marks.subarray(0, s.count * PER_MARK),
      gl.DYNAMIC_DRAW,
    );
    gl.drawArrays(gl.POINTS, 0, s.count);
  };
}

function onCanvas(c: CanvasRenderingContext2D): (scene: Scene) => void {
  return (s) => {
    c.setTransform(s.density, 0, 0, s.density, 0, 0);
    c.clearRect(0, 0, s.width, s.height);
    c.lineCap = "round";
    for (let i = 0; i < s.count * PER_MARK; i += PER_MARK) {
      const [x, y, dx, dy, width, ink] = s.marks.subarray(i, i + PER_MARK);
      c.strokeStyle = s.inks[ink];
      c.lineWidth = width;
      c.beginPath();
      c.moveTo(x - dx, y - dy);
      c.lineTo(x + dx, y + dy);
      c.stroke();
    }
  };
}

export function painter(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  redraw: () => void,
): (scene: Scene) => void {
  const gl = canvas.getContext("webgl", { antialias: false });
  if (!gl) return onCanvas(canvas.getContext("2d")!);
  let draw = onGpu(gl);
  // The browser can take the GPU away and give it back later.
  canvas.addEventListener("webglcontextlost", (e) => e.preventDefault(), {
    signal,
  });
  canvas.addEventListener(
    "webglcontextrestored",
    () => {
      draw = onGpu(gl);
      redraw();
    },
    { signal },
  );
  return (scene) => draw(scene);
}
