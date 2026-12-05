// WebGL2 backend for drawing particles (the expensive part at high counts).
//
// It's a hybrid: each step's particles are drawn into an offscreen WebGL canvas as instanced
// quads (one instance per particle, shape drawn by a signed-distance function in the fragment
// shader, antialiased), and that layer is then composited onto the normal 2D canvas with the same
// blend mode the Canvas2D path uses. Everything else (trails, background, erase, undo snapshots,
// export, recording) stays on the 2D canvas, so it works identically with either backend.
import { ALPHA_LEVELS, cachedColoursFor, compositeFor, envelope, prepareColours, symmetryTransforms } from "./renderer";
import type { Particle } from "./particles";
import type { Settings } from "./settings";

const VERT = `#version 300 es
in vec2 corner;            // quad corner, -1..1
in vec2 center;            // per instance: world position
in vec4 colour;            // per instance: rgb + alpha
uniform mat3 world2clip;
uniform float halfExtent;  // world units from centre to quad edge
out vec2 local;            // world units relative to the particle centre
out vec4 vColour;
void main() {
  local = corner * halfExtent;
  vec3 p = world2clip * vec3(center + local, 1.0);
  gl_Position = vec4(p.xy, 0.0, 1.0);
  vColour = colour;
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 local;
in vec4 vColour;
uniform int shape;         // 0 rect, 1 arc, 2 diamond, 3 cross
uniform float size;        // pixel size (world units)
uniform float lineWidth;   // stroke width (world units); 0 = fill
uniform float px;          // world units per device pixel (for antialiasing)
out vec4 outColour;
float box(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
void main() {
  float s = size, d;
  if (shape == 0) d = box(local, vec2(s * 0.5));
  else if (shape == 1) d = length(local) - (s * 0.5 + 0.5);
  else if (shape == 2) d = (abs(local.x) + abs(local.y) - (s * 0.5 + 1.0)) * 0.70710678;
  else { float t = max(1.0, s / 6.0); d = min(box(local, vec2(s * 0.5, t * 0.5)), box(local, vec2(t * 0.5, s * 0.5))); }
  if (lineWidth > 0.0) d = abs(d) - lineWidth * 0.5;
  float cover = clamp(0.5 - d / px, 0.0, 1.0);
  float a = vColour.a * cover;
  if (a <= 0.0) discard;
  outColour = vec4(vColour.rgb * a, a);   // premultiplied
}`;

const SHAPES: Record<Settings["shape"], number> = { rect: 0, arc: 1, diamond: 2, cross: 3 };

/** Parse the renderer's cached colour strings (hex or hsl(...)) to 0–1 RGB, memoised. */
const rgbCache = new Map<string, [number, number, number]>();
export function cssRgb(css: string): [number, number, number] {
  let v = rgbCache.get(css);
  if (v) return v;
  if (css.startsWith("#")) {
    const n = parseInt(css.slice(1), 16);
    v = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  } else {
    const [h, s, l] = (css.match(/-?[\d.]+/g) ?? ["0", "0", "0"]).map(Number) as [number, number, number];
    const S = s / 100, L = l / 100, a = S * Math.min(L, 1 - L);
    const f = (n: number) => { const k = (n + h / 30) % 12; return L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    v = [f(0), f(8), f(4)];
  }
  if (rgbCache.size > 20000) rgbCache.clear();
  rgbCache.set(css, v);
  return v;
}

export interface GLView {
  /** Device-pixel size of the target 2D canvas. */
  width: number;
  height: number;
  /** World → device pixels: device = (world × scale + offset) × dpr. */
  scale: number;
  offsetX: number;
  offsetY: number;
  dpr: number;
  centre: { x: number; y: number };
}

export class GLRenderer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private instBuf: WebGLBuffer;
  private data = new Float32Array(0);
  private u: Record<string, WebGLUniformLocation | null> = {};

  /** Null if WebGL2 isn't available. */
  static create(): GLRenderer | null {
    try {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, antialias: false, alpha: true, preserveDrawingBuffer: false });
      return gl ? new GLRenderer(canvas, gl) : null;
    } catch {
      return null;
    }
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.canvas = canvas;
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "link");
    this.prog = prog;
    for (const n of ["world2clip", "halfExtent", "shape", "size", "lineWidth", "px"]) this.u[n] = gl.getUniformLocation(prog, n);

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(prog, "corner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

    this.instBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    const center = gl.getAttribLocation(prog, "center"), colour = gl.getAttribLocation(prog, "colour");
    gl.enableVertexAttribArray(center);
    gl.vertexAttribPointer(center, 2, gl.FLOAT, false, 24, 0);
    gl.vertexAttribDivisor(center, 1);
    gl.enableVertexAttribArray(colour);
    gl.vertexAttribPointer(colour, 4, gl.FLOAT, false, 24, 8);
    gl.vertexAttribDivisor(colour, 1);
    gl.bindVertexArray(null);
  }

  /** Fill the instance buffer (centre + colour + alpha) for one pass. Returns the instance count. */
  private fill(particles: readonly Particle[], S: Settings, halo: boolean, alphaScale: number): number {
    if (this.data.length < particles.length * 6) this.data = new Float32Array(Math.ceil(particles.length * 1.5) * 6);
    prepareColours(S);
    const d = this.data, baseA = (S.opacity / 100) * alphaScale;
    let n = 0;
    for (const p of particles) {
      const level = Math.round(envelope(p.age / p.life) * ALPHA_LEVELS);
      if (level === 0) continue;
      const [col, haloCol] = cachedColoursFor(p, S);
      const [r, g, b] = cssRgb(halo ? haloCol : col);
      const o = n * 6;
      d[o] = p.x; d[o + 1] = p.y; d[o + 2] = r; d[o + 3] = g; d[o + 4] = b; d[o + 5] = baseA * (level / ALPHA_LEVELS);
      n++;
    }
    return n;
  }

  /** Draw one pass (halos or pixels) into the GL canvas, for every symmetric copy. */
  private pass(count: number, S: Settings, view: GLView, size: number, lineWidth: number, additive: boolean): void {
    const gl = this.gl;
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, count * 6), gl.STREAM_DRAW);
    gl.enable(gl.BLEND);
    // Premultiplied "over" within the layer (or "add" when the composite will add light)
    if (additive) gl.blendFunc(gl.ONE, gl.ONE); else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const k = view.scale * view.dpr;
    gl.uniform1i(this.u.shape!, SHAPES[S.shape]);
    gl.uniform1f(this.u.size!, size);
    gl.uniform1f(this.u.lineWidth!, lineWidth);
    gl.uniform1f(this.u.px!, 1 / k);
    gl.uniform1f(this.u.halfExtent!, size * 0.5 + 2 + lineWidth + 2 / k);
    const { x: cx, y: cy } = view.centre;
    for (const [angle, flip] of symmetryTransforms(S)) {
      // world → (symmetry about centre) → device px → clip space; column-major mat3
      const c = Math.cos(angle), s = Math.sin(angle), f = flip ? -1 : 1;
      // symmetry: p' = C + R·F·(p − C)
      const a = c * f, b = s * f, cc = -s, dd = c;
      const tx = cx - (a * cx + cc * cy), ty = cy - (b * cx + dd * cy);
      const sx = (2 * k) / view.width, sy = (-2 * k) / view.height;
      const ox = (2 * view.offsetX * view.dpr) / view.width - 1, oy = 1 - (2 * view.offsetY * view.dpr) / view.height;
      gl.uniformMatrix3fv(this.u.world2clip!, false, [
        sx * a, sy * b, 0,
        sx * cc, sy * dd, 0,
        sx * tx + ox, sy * ty + oy, 1,
      ]);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    }
  }

  private begin(view: GLView): void {
    const gl = this.gl;
    if (this.canvas.width !== view.width || this.canvas.height !== view.height) {
      this.canvas.width = view.width;
      this.canvas.height = view.height;
    }
    gl.viewport(0, 0, view.width, view.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /**
   * Draw particles onto `ctx` (a 2D canvas the size of `view`), matching drawParticles():
   * glow halos first (composited with the halo blend), then the pixels (with the main blend).
   */
  draw(ctx: CanvasRenderingContext2D, particles: readonly Particle[], S: Settings, dark: boolean, view: GLView, halos = true): void {
    const op = compositeFor(S, dark);
    const additive = op === "lighter";
    const composite = (mode: GlobalCompositeOperation) => {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = mode;
      ctx.drawImage(this.canvas, 0, 0);
      ctx.restore();
    };
    if (S.glow && halos) {
      const haloOp: GlobalCompositeOperation = dark ? op : "multiply";
      const n = this.fill(particles, S, true, dark ? 0.18 : 0.14);
      if (n) {
        this.begin(view);
        this.pass(n, S, view, S.pixelSize * 2.6, 0, haloOp === "lighter");
        composite(haloOp);
      }
    }
    const n = this.fill(particles, S, false, 1);
    if (!n) return;
    this.begin(view);
    this.pass(n, S, view, S.pixelSize, S.style === "fill" ? 0 : S.lineWidth, additive);
    composite(op);
  }
}
