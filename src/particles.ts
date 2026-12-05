// Particle simulation: spawning, grid-snapped movement, lifetime. No DOM access.
import type { ImageField } from "./imagefield";
import type { Settings } from "./settings";

export const MAX_PARTICLES = 6000;

export interface Particle {
  x: number;
  y: number;
  /** Lifetime in ms. */
  life: number;
  /** Age in ms. */
  age: number;
  /** Hue in degrees, fixed at birth (used by the "hue" palette). */
  h: number;
  /** Position in the palette, 0–1, fixed at birth. Sampled at draw time, so palette edits recolour live pixels. */
  t: number;
  /** Hue drift accumulated at birth (degrees). Added to the Hue setting to rotate list palettes. */
  r: number;
  /** Remembered compass heading 0–7 (used by orbit). */
  dir: number;
  /** Turning preference for orbit (and which way image contours are followed). */
  spin: 1 | -1;
  /** Palette override from an emitter: index into PALETTE_LIST, or -1 for the piece's palette. */
  g: number;
}

/** A brush pulling particles towards (sign 1) or pushing them away from (sign −1) a point. */
export interface Force {
  x: number;
  y: number;
  radius: number;
  sign: 1 | -1;
}

export interface Pointer {
  x: number;
  y: number;
  inside: boolean;
  down: boolean;
}

/** Everything the simulation needs to know about the outside world for one tick. */
export interface World {
  width: number;
  height: number;
  /** Simulation time in seconds (drives the flow field). */
  time: number;
  /** Current base hue in degrees (includes hue drift). */
  baseHue: number;
  pointer: Pointer;
  /** Active brush force, if any. */
  force?: Force | null;
  /** Image for the "image" motion, if one is loaded. */
  image?: ImageField | null;
}

// 8 compass directions: N NE E SE S SW W NW
export const DX = [0, 1, 1, 1, 0, -1, -1, -1] as const;
export const DY = [-1, -1, 0, 1, 1, 1, 0, -1] as const;

export const cellSize = (s: Pick<Settings, "pixelSize" | "gap">): number => s.pixelSize + s.gap;
export const snap = (v: number, cell: number): number => Math.round(v / cell) * cell;
const mod8 = (n: number): number => ((n % 8) + 8) % 8;

/** Cheap smooth pseudo-noise for the flow field. */
export function field(x: number, y: number, t: number): number {
  const s = 0.004;
  return (
    Math.sin(x * s + t * 0.21) +
    Math.sin(y * s * 1.3 - t * 0.17) +
    Math.sin((x + y) * s * 0.7 + t * 0.11) +
    Math.cos((x - y) * s * 0.9)
  );
}

/** Map an angle in radians (screen space, y down) to the nearest of the 8 compass headings. */
export function angleToDir(a: number): number {
  return mod8(Math.round(a / (Math.PI / 4)) + 2);
}

export class ParticleSystem {
  readonly particles: Particle[] = [];

  constructor(
    private readonly settings: Readonly<Settings>,
    private readonly rng: () => number = Math.random,
    readonly max: number = MAX_PARTICLES,
  ) {}

  get count(): number {
    return this.particles.length;
  }

  clear(): void {
    this.particles.length = 0;
  }

  /** Spawn `n` particles at (x, y), or at random positions when omitted. Oldest are evicted past the cap. */
  spawn(world: World, n: number, x?: number, y?: number, paletteIndex = -1): void {
    const S = this.settings, r = this.rng, c = cellSize(S);
    const lo = Math.min(S.minLife, S.maxLife), hi = Math.max(S.minLife, S.maxLife);
    const overflow = this.particles.length + n - this.max;
    if (overflow > 0) this.particles.splice(0, Math.min(overflow, this.particles.length));
    for (let i = 0; i < n; i++) {
      // Random draws happen in the same order as v0.2, so existing seeds still reproduce.
      const px = snap(x ?? r() * world.width, c);
      const py = snap(y ?? r() * world.height, c);
      const life = (r() * (hi - lo) + lo) * 1000;
      const u = r();
      this.particles.push({
        x: px,
        y: py,
        life,
        age: 0,
        h: (world.baseHue + (u * 2 - 1) * S.hueRange + 360) % 360,
        t: u,
        r: (((world.baseHue - S.hue) % 360) + 360) % 360,
        dir: Math.floor(r() * 8),
        spin: r() < 0.5 ? 1 : -1,
        g: paletteIndex,
      });
    }
  }

  /** Re-align every particle to the grid (after size/gap change). */
  resnap(): void {
    const c = cellSize(this.settings);
    for (const p of this.particles) { p.x = snap(p.x, c); p.y = snap(p.y, c); }
  }

  /** Remove particles within `radius` of (x, y). Returns how many were removed. */
  erase(x: number, y: number, radius: number): number {
    const list = this.particles, r2 = radius * radius;
    let keep = 0;
    for (const p of list) if ((p.x - x) ** 2 + (p.y - y) ** 2 > r2) list[keep++] = p;
    const removed = list.length - keep;
    list.length = keep;
    return removed;
  }

  /** Per-step neighbour headings for "flock": summed direction vectors per coarse cell. */
  private flockGrid = new Map<number, [number, number]>();
  private flockCell = 1;
  private buildFlockGrid(): void {
    const g = this.flockGrid, size = (this.flockCell = cellSize(this.settings) * 4);
    g.clear();
    for (const p of this.particles) {
      const k = Math.floor(p.x / size) * 65536 + Math.floor(p.y / size);
      const v = g.get(k);
      if (v) { v[0] += DX[p.dir]!; v[1] += DY[p.dir]!; } else g.set(k, [DX[p.dir]!, DY[p.dir]!]);
    }
  }

  chooseDir(p: Particle, world: World): number {
    const S = this.settings, r = this.rng, ptr = world.pointer;
    const f = world.force;
    if (f && (p.x - f.x) ** 2 + (p.y - f.y) ** 2 < f.radius * f.radius && r() < 0.75) {
      const a = Math.atan2(f.y - p.y, f.x - p.x) + (f.sign < 0 ? Math.PI : 0);
      return angleToDir(a);
    }
    if (S.attract && ptr.inside && r() < 0.55) {
      return angleToDir(Math.atan2(ptr.y - p.y, ptr.x - p.x));
    }
    switch (S.motion) {
      case "walk4":
        return Math.floor(r() * 4) * 2;
      case "flow": {
        if (r() < 0.2) return Math.floor(r() * 8);
        return mod8(Math.floor(field(p.x, p.y, world.time) * 4));
      }
      case "orbit": {
        // mostly keep heading, occasionally turn one notch (usually in its spin direction)
        const t = r();
        if (t < 0.25) p.dir = mod8(p.dir + p.spin);
        else if (t < 0.32) p.dir = mod8(p.dir - p.spin);
        return p.dir;
      }
      case "walk8":
        return Math.floor(r() * 8);
      case "levy":
        // A random walk; the occasional long leap happens in step()
        return Math.floor(r() * 8);
      case "flock": {
        // Mostly steer with the neighbours in this coarse cell, sometimes wander a notch
        const k = Math.floor(p.x / this.flockCell) * 65536 + Math.floor(p.y / this.flockCell);
        const v = this.flockGrid.get(k);
        const t = r();
        if (v && (v[0] || v[1]) && t < 0.65) p.dir = angleToDir(Math.atan2(v[1], v[0]));
        else if (t < 0.85) p.dir = mod8(p.dir + (r() < 0.5 ? 1 : -1));
        return p.dir;
      }
      case "image": {
        const img = world.image;
        if (!img) { // no image loaded: behave like Flow
          if (r() < 0.2) return Math.floor(r() * 8);
          return mod8(Math.floor(field(p.x, p.y, world.time) * 4));
        }
        if (r() < 0.12) return Math.floor(r() * 8);
        const [gx, gy] = img.gradient(p.x, p.y, world.width, world.height);
        if (Math.abs(gx) + Math.abs(gy) < 1e-3) return Math.floor(r() * 8);
        // Follow the contour (perpendicular to the brightness gradient), each particle in its own direction
        return angleToDir(Math.atan2(gx, -gy) + (p.spin < 0 ? Math.PI : 0));
      }
    }
  }

  /** Advance one grid step. Ages particles by `dtMs`, removes dead / off-screen ones. */
  step(world: World, dtMs: number): void {
    const S = this.settings, c = cellSize(S), list = this.particles;
    const W = Math.ceil(world.width / c) * c, H = Math.ceil(world.height / c) * c;
    const margin = c * 4;
    let keep = 0;
    if (S.motion === "flock") this.buildFlockGrid();
    const levy = S.motion === "levy";
    // In-place compaction: O(n) instead of repeated splice
    for (let i = 0; i < list.length; i++) {
      const p = list[i]!;
      p.age += dtMs;
      if (p.age >= p.life) continue;
      const d = this.chooseDir(p, world);
      // Lévy flight: about 1 step in 25 is a long leap (heavy-tailed length, 2–16 cells)
      const dist = levy && this.rng() < 0.04 ? Math.min(16, Math.floor(2 / Math.pow(this.rng() + 0.05, 0.7))) : 1;
      p.x += DX[d]! * c * dist;
      p.y += DY[d]! * c * dist;
      if (S.wrap) {
        if (p.x < 0) p.x += W; else if (p.x >= W) p.x -= W;
        if (p.y < 0) p.y += H; else if (p.y >= H) p.y -= H;
      } else if (p.x < -margin || p.y < -margin || p.x > world.width + margin || p.y > world.height + margin) {
        continue;
      }
      list[keep++] = p;
    }
    list.length = keep;
  }
}
