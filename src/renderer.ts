// Canvas rendering: sizing, background/trail fading, particle drawing.
import { PALETTES_BY_ID, PALETTE_LIST, gradientFor, labToLch, oklchToHex, type Gradient } from "./colour";
import { GLRenderer, type GLView } from "./gl-renderer";
import type { Particle } from "./particles";
import type { Settings } from "./settings";

type RGB = readonly [number, number, number];

/** Resolve any CSS colour string to RGB by painting one pixel. */
export function cssToRgb(css: string): RGB {
  const probe = document.createElement("canvas").getContext("2d");
  if (!probe) return [0, 0, 0];
  probe.fillStyle = css;
  probe.fillRect(0, 0, 1, 1);
  const d = probe.getImageData(0, 0, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!];
}

/** Fade-in/out envelope over a particle's life (0..1 → 0..1..0), so pixels don't pop. */
export const envelope = (t: number): number => Math.sqrt(Math.sin(Math.PI * Math.min(1, Math.max(0, t))));

/** Per-frame background alpha for a given trail setting (100 = never fade). */
export const trailFade = (trail: number): number => {
  const k = 1 - trail / 100;
  return Math.max(0.012, k * k * 0.35);
};

export interface Size {
  width: number;
  height: number;
}

export interface Fit {
  /** World → screen scale. */
  scale: number;
  /** Screen offset of the world's top-left corner, in CSS px. */
  x: number;
  y: number;
}

/** Scale and centre a world inside a view so all of it is visible ("contain"). */
export function fitWorld(view: Size, world: Size): Fit {
  if (!world.width || !world.height || !view.width || !view.height) return { scale: 1, x: 0, y: 0 };
  const scale = Math.min(view.width / world.width, view.height / world.height);
  return { scale, x: (view.width - world.width * scale) / 2, y: (view.height - world.height * scale) / 2 };
}

/**
 * Draws a fixed-size *world* (the piece's own coordinate space) scaled to fit the window.
 * A new piece's world is the window size, so normally the scale is 1. A shared piece keeps its
 * creator's world, so it replays identically (just scaled) on any screen, and a resized window
 * rescales the current painting instead of cropping it.
 */
export class Renderer {
  readonly ctx: CanvasRenderingContext2D;
  /** Viewport size in CSS px. */
  width = 0;
  height = 0;
  dpr = 1;
  dark = false;
  /** Rendering-only quality knobs for adaptive quality (never affect the simulation). */
  dprCap = 2;
  halos = true;
  /** Which drawing backend is in use. WebGL is used only if it initialised successfully. */
  backend: "canvas" | "webgl" = "canvas";
  private gl: GLRenderer | null = null;
  /** The piece's coordinate space. The engine simulates in it. */
  readonly world: Size = { width: 0, height: 0 };
  fit: Fit = { scale: 1, x: 0, y: 0 };
  /** Canvas background; null = transparent. */
  private bg: RGB | null = [0, 0, 0];

  constructor(readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas is not supported in this browser");
    this.ctx = ctx;
  }

  /** Set the background from a CSS colour, or null for transparent. */
  setBackground(css: string | null): void {
    this.bg = css === null ? null : cssToRgb(css);
  }

  private applyTransform(): void {
    const { dpr, fit } = this;
    this.ctx.setTransform(dpr * fit.scale, 0, 0, dpr * fit.scale, dpr * fit.x, dpr * fit.y);
  }

  /** The world's rectangle on the canvas, in device pixels. */
  private worldDeviceRect(): [number, number, number, number] {
    const { dpr, fit, world } = this;
    return [fit.x * dpr, fit.y * dpr, world.width * fit.scale * dpr, world.height * fit.scale * dpr];
  }

  /** Set the world size (for a new piece). The canvas is not repainted: the caller clears it. */
  setWorld(size: Size): void {
    this.world.width = Math.max(1, Math.round(size.width));
    this.world.height = Math.max(1, Math.round(size.height));
    this.fit = fitWorld(this, this.world);
    this.applyTransform();
  }

  /** Convert a pointer position (CSS px) to world coordinates. */
  screenToWorld(x: number, y: number): { x: number; y: number } {
    return { x: (x - this.fit.x) / this.fit.scale, y: (y - this.fit.y) / this.fit.scale };
  }

  /** Match the canvas to the window, rescaling the existing painting to the new fit. */
  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2, this.dprCap);
    const w = window.innerWidth, h = window.innerHeight;
    let snapshot: HTMLCanvasElement | null = null;
    let from: [number, number, number, number] | null = null;
    if (this.width && this.height && this.world.width) {
      snapshot = this.captureImage();
      from = this.worldDeviceRect();
    }
    this.width = w; this.height = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    if (!this.world.width) { this.world.width = w; this.world.height = h; }
    this.fit = fitWorld(this, this.world);
    this.applyTransform();
    this.paintBackground(1);
    if (snapshot && from) {
      this.ctx.save();
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.drawImage(snapshot, ...from, ...this.worldDeviceRect());
      this.ctx.restore();
    }
  }

  /** A copy of the current pixels (device resolution), for undo. */
  captureImage(): HTMLCanvasElement {
    const copy = document.createElement("canvas");
    copy.width = this.canvas.width;
    copy.height = this.canvas.height;
    copy.getContext("2d")?.drawImage(this.canvas, 0, 0);
    return copy;
  }

  /** Replace the canvas with a captured image (drawn 1:1 in device pixels over a fresh background). */
  restoreImage(img: HTMLCanvasElement): void {
    this.paintBackground(1);
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.drawImage(img, 0, 0);
    this.ctx.restore();
  }

  /** Paint the background over a circle (world coords), for the eraser. */
  eraseCircle(x: number, y: number, r: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    if (this.bg === null) { ctx.globalCompositeOperation = "destination-out"; ctx.fillStyle = "#000"; }
    else { ctx.globalCompositeOperation = "source-over"; ctx.fillStyle = `rgb(${this.bg[0]},${this.bg[1]},${this.bg[2]})`; }
    ctx.fill();
    ctx.restore();
  }

  /** Fill the whole canvas (not just the world) with the background colour. */
  paintBackground(alpha: number): void {
    paintBackground(this.ctx, this.canvas.width, this.canvas.height, this.bg, alpha);
  }

  /**
   * Choose the drawing backend. "webgl" falls back to "canvas" if WebGL2 isn't available.
   * Returns the backend actually in use.
   */
  setBackend(want: "canvas" | "webgl"): "canvas" | "webgl" {
    if (want === "webgl") {
      this.gl ??= GLRenderer.create();
      this.backend = this.gl ? "webgl" : "canvas";
    } else {
      this.backend = "canvas";
    }
    return this.backend;
  }

  /** Stamp all particles onto the canvas (applying trail fade first). */
  draw(particles: readonly Particle[], S: Settings): void {
    if (S.trail < 100) this.paintBackground(trailFade(S.trail));
    const centre = { x: this.world.width / 2, y: this.world.height / 2 };
    if (this.backend === "webgl" && this.gl) {
      const view: GLView = {
        width: this.canvas.width, height: this.canvas.height,
        scale: this.fit.scale, offsetX: this.fit.x, offsetY: this.fit.y, dpr: this.dpr, centre,
      };
      this.gl.draw(this.ctx, particles, S, this.dark, view, this.halos);
    } else {
      drawParticles(this.ctx, particles, S, this.dark, centre, this.halos);
    }
  }
}

/**
 * Fill (or, for a transparent background, erase) a whole canvas. With alpha < 1 this is the trail
 * fade: it moves every pixel a little towards the background.
 */
export function paintBackground(ctx: CanvasRenderingContext2D, w: number, h: number, bg: RGB | null, alpha: number): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  if (bg === null) {
    if (alpha >= 1) ctx.clearRect(0, 0, w, h);
    else {
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = `rgba(0,0,0,${alpha})`;
      ctx.fillRect(0, 0, w, h);
    }
  } else {
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = `rgba(${bg[0]},${bg[1]},${bg[2]},${alpha})`;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

/** The palette gradient for the current settings, or null for the Hue palette. */
export function paletteGradient(S: Pick<Settings, "palette" | "customStops">): Gradient | null {
  if (S.palette === "hue") return null;
  if (S.palette === "custom") return gradientFor(S.customStops.split(","));
  return gradientFor((PALETTES_BY_ID[S.palette] ?? PALETTES_BY_ID.ember!).stops);
}

/** How far through the age change a pixel is. */
const AGE_SHIFT_DEGREES = 90;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * A list-palette colour: palette position `t`, age fraction `age`, drift rotation `rot` (degrees).
 * Returns [colour, glow-halo colour] as hex.
 */
export function listColours(t: number, age: number, rot: number, S: Settings, grad: Gradient): [string, string] {
  const [L0, C0, H0] = labToLch(grad.at(t));
  let L = clamp01(L0 + ((S.light - 50) / 100) * 0.8), C = C0, H = (H0 + S.hue + rot) % 360;
  switch (S.ageMode) {
    case "saturate": C = C0 * age; break;
    case "fade": C = C0 * (1 - age); break;
    case "shift": H = (H + age * AGE_SHIFT_DEGREES) % 360; break;
    case "darken": L = L * (1 - 0.55 * age); break;
    case "steady": break;
  }
  return [oklchToHex(L, C, H), oklchToHex(L, Math.max(C, C0 * 0.7), H)];
}

/**
 * A particle's colour at its current age: [CSS colour, glow-halo colour].
 * The Hue palette keeps the original HSL maths exactly, so pre-v0.5 pieces look unchanged.
 */
export function particleColours(p: Particle, S: Settings, grad: Gradient | null): [string, string] {
  const t = p.age / p.life;
  if (grad) return listColours(p.t, clamp01(t), p.r, S, grad);
  let h = p.h, sat = 100, light = S.light;
  switch (S.ageMode) {
    case "saturate": sat = t * 100; break;
    case "fade": sat = (1 - t) * 100; break;
    case "shift": h = (h + t * AGE_SHIFT_DEGREES) % 360; break;
    case "darken": light = S.light * (1 - 0.55 * t); break;
    case "steady": break;
  }
  const hs = h.toFixed(1), satR = S.ageMode === "saturate" ? Math.round(sat) : sat.toFixed(0);
  return [`hsl(${hs},${satR}%,${light}%)`, `hsl(${hs},${Math.max(+satR, 70)}%,${light}%)`];
}

// List-palette colours are cached on a fine grid (128 palette positions × 48 age steps × 1° of
// drift), far below what the eye can separate. One cache per gradient (emitters can have their
// own palette); all reset when a colour setting changes.
const T_STEPS = 127, AGE_STEPS = 47;
type Cache = Map<number, [string, string]>;
const caches = new Map<Gradient, Cache>();
let cacheSig = "";

function cachedColours(p: Particle, S: Settings, grad: Gradient): [string, string] {
  let colourCache = caches.get(grad);
  if (!colourCache) { colourCache = new Map(); caches.set(grad, colourCache); }
  const ti = Math.round(p.t * T_STEPS);
  const ai = Math.round(clamp01(p.age / p.life) * AGE_STEPS);
  const ri = Math.round(p.r) % 360;
  const key = (ri * (AGE_STEPS + 1) + ai) * (T_STEPS + 1) + ti;
  let v = colourCache.get(key);
  if (!v) {
    if (colourCache.size > 100_000) colourCache.clear();
    v = listColours(ti / T_STEPS, ai / AGE_STEPS, ri, S, grad);
    colourCache.set(key, v);
  }
  return v;
}

export function compositeFor(S: Pick<Settings, "blend" | "glow">, dark: boolean): GlobalCompositeOperation {
  switch (S.blend) {
    case "normal": return "source-over";
    case "add": return "lighter";
    case "screen": return "screen";
    case "multiply": return "multiply";
    case "auto": return S.glow && dark ? "lighter" : "source-over";
  }
}

/**
 * Draw particles with the current transform. `dark` = the background is dark (affects glow).
 * Shared by the main canvas, the panel's preview strip and preset thumbnails.
 */
export function drawParticles(ctx: CanvasRenderingContext2D, particles: readonly Particle[], S: Settings, dark: boolean, centre?: { x: number; y: number }, halos = true): void {
  const copies = symmetryTransforms(S);
  if (copies.length > 1 && centre) {
    // Symmetry: draw every particle once per rotated / mirrored copy around the world centre.
    for (const [angle, flip] of copies) {
      ctx.save();
      ctx.translate(centre.x, centre.y);
      ctx.rotate(angle);
      if (flip) ctx.scale(-1, 1);
      ctx.translate(-centre.x, -centre.y);
      drawOnce(ctx, particles, S, dark, halos);
      ctx.restore();
    }
  } else {
    drawOnce(ctx, particles, S, dark, halos);
  }
}

/** [rotation (radians), mirrored?] for each symmetric copy. */
export function symmetryTransforms(S: Pick<Settings, "symmetry" | "mirror">): [number, boolean][] {
  const n = Math.max(1, Math.min(8, Math.round(S.symmetry)));
  const out: [number, boolean][] = [];
  for (let k = 0; k < n; k++) {
    out.push([(2 * Math.PI * k) / n, false]);
    if (S.mirror) out.push([(2 * Math.PI * k) / n, true]);
  }
  return out;
}

const emitterGradient = (g: number) => (g >= 0 && PALETTE_LIST[g] ? gradientFor(PALETTE_LIST[g].stops) : null);

/** Opacity levels pixels are grouped into for batching (envelope × opacity, quantised). */
export const ALPHA_LEVELS = 24;

interface Bucket { style: string; level: number; path: Path2D }
type BucketSet = Map<string, (Bucket | undefined)[]>;

function bucketFor(set: BucketSet, style: string, level: number): Bucket {
  let row = set.get(style);
  if (!row) { row = []; set.set(style, row); }
  return (row[level] ??= { style, level, path: new Path2D() });
}

// Hue-palette colours, cached on a 1° × 48-age-step grid (the exact maths is in particleColours)
const hueCache = new Map<number, [string, string]>();
let hueSig = "";
function cachedHueColours(p: Particle, S: Settings): [string, string] {
  const hi = Math.round(p.h) % 360, ai = Math.round(clamp01(p.age / p.life) * AGE_STEPS);
  const key = hi * (AGE_STEPS + 1) + ai;
  let v = hueCache.get(key);
  if (!v) {
    v = particleColours({ ...p, h: hi, age: ai, life: AGE_STEPS }, S, null);
    hueCache.set(key, v);
  }
  return v;
}

/**
 * Batched drawing: pixels are grouped by (colour, opacity level) into one Path2D per group, then
 * each group is drawn with a single fill/stroke. Thousands of style changes and draw calls per
 * frame become a few hundred, which is what lets the canvas keep up at tens of thousands of pixels.
 * Glow halos are drawn as their own groups underneath.
 */
/** Reset colour caches if colour settings changed; returns the piece's gradient (null = Hue palette). */
let activeGrad: Gradient | null = null;
export function prepareColours(S: Settings): Gradient | null {
  const grad = paletteGradient(S);
  const sig = `${grad ? grad.stops.join(",") : "hue"}|${S.customStops}|${S.hue}|${S.light}|${S.ageMode}`;
  if (sig !== cacheSig || caches.size > 24) { caches.clear(); cacheSig = sig; }
  const hs = `${S.light}|${S.ageMode}`;
  if (hs !== hueSig) { hueCache.clear(); hueSig = hs; }
  activeGrad = grad;
  return grad;
}

/** A particle's [colour, halo colour] from the caches. Call prepareColours(S) once per frame first. */
export function cachedColoursFor(p: Particle, S: Settings): [string, string] {
  const pg = p.g >= 0 ? emitterGradient(p.g) ?? activeGrad : activeGrad;
  return pg ? cachedColours(p, S, pg) : cachedHueColours(p, S);
}

function drawOnce(ctx: CanvasRenderingContext2D, particles: readonly Particle[], S: Settings, dark: boolean, withHalos: boolean): void {
  prepareColours(S);
  const op = compositeFor(S, dark);
  // On light backgrounds the halo multiplies (a soft ink bleed) instead of adding light.
  const haloOp: GlobalCompositeOperation = dark ? op : "multiply";
  const haloA = dark ? 0.18 : 0.14;
  const baseA = S.opacity / 100;
  const pixels: BucketSet = new Map(), halos: BucketSet = new Map();
  // (glow still sets the blend in Auto mode; `halos` only controls drawing the halo shapes)
  const size = S.pixelSize, haloSize = S.pixelSize * 2.6, shape = S.shape, glow = S.glow && withHalos;

  for (const p of particles) {
    const level = Math.round(envelope(p.age / p.life) * ALPHA_LEVELS);
    if (level === 0) continue;
    const [col, halo] = cachedColoursFor(p, S);
    tracePath(bucketFor(pixels, col, level).path, p.x, p.y, size, shape);
    if (glow) tracePath(bucketFor(halos, halo, level).path, p.x, p.y, haloSize, shape);
  }

  ctx.save();
  ctx.lineWidth = S.lineWidth;
  if (glow) {
    ctx.globalCompositeOperation = haloOp;
    for (const row of halos.values()) for (const b of row) {
      if (!b) continue;
      ctx.globalAlpha = baseA * (b.level / ALPHA_LEVELS) * haloA;
      ctx.fillStyle = b.style;
      ctx.fill(b.path);
    }
  }
  ctx.globalCompositeOperation = op;
  const fill = S.style === "fill";
  for (const row of pixels.values()) for (const b of row) {
    if (!b) continue;
    ctx.globalAlpha = baseA * (b.level / ALPHA_LEVELS);
    if (fill) { ctx.fillStyle = b.style; ctx.fill(b.path); }
    else { ctx.strokeStyle = b.style; ctx.stroke(b.path); }
  }
  ctx.restore();
}

export function tracePath(ctx: CanvasPath, x: number, y: number, size: number, shape: Settings["shape"]): void {
  const s = size;
  switch (shape) {
    case "arc": {
      const r = s / 2 + 0.5;
      ctx.moveTo(x + r, y); // start on the circle (v0.1 moved to x+s, leaving a stray spoke)
      ctx.arc(x, y, r, 0, Math.PI * 2);
      break;
    }
    case "diamond": {
      const r = s / 2 + 1;
      ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
      break;
    }
    case "cross": {
      const r = s / 2, t = Math.max(1, s / 6);
      ctx.rect(x - r, y - t / 2, s, t);
      ctx.rect(x - t / 2, y - r, t, s);
      break;
    }
    case "rect":
      ctx.rect(x - s / 2, y - s / 2, s, s);
  }
}
