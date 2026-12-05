// Placed emitters: fixed points that spawn particles on their own schedule, optionally in their
// own palette. They're stored in Settings as a compact string so share links, presets and undo
// carry them with no extra machinery:
//
//   "x:y:rate:count:palette|x:y:rate:count:palette"   (x, y in world px; palette "main" or a palette id)
import { PALETTE_LIST } from "./colour";

export interface Emitter {
  x: number;
  y: number;
  /** Bursts per second. */
  rate: number;
  /** Particles per burst. */
  count: number;
  /** "main" = the piece's palette, else a curated palette id. */
  palette: string;
}

export const MAX_EMITTERS = 12;
export const EMITTER_RATE = { min: 0.5, max: 10, step: 0.5 } as const;
export const EMITTER_COUNT = { min: 1, max: 20 } as const;
const COORD_MAX = 10000;
const PALETTES = new Set(["main", ...PALETTE_LIST.map(p => p.id)]);

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function parseEmitters(s: string): Emitter[] {
  if (!s) return [];
  const out: Emitter[] = [];
  for (const part of s.split("|").slice(0, MAX_EMITTERS)) {
    const [x, y, rate, count, palette = "main"] = part.split(":");
    const nx = Number(x), ny = Number(y), nr = Number(rate), nc = Number(count);
    if (![nx, ny, nr, nc].every(Number.isFinite)) continue;
    out.push({
      x: Math.round(clamp(nx, 0, COORD_MAX)),
      y: Math.round(clamp(ny, 0, COORD_MAX)),
      rate: clamp(Math.round(nr / EMITTER_RATE.step) * EMITTER_RATE.step, EMITTER_RATE.min, EMITTER_RATE.max),
      count: Math.round(clamp(nc, EMITTER_COUNT.min, EMITTER_COUNT.max)),
      palette: PALETTES.has(palette) ? palette : "main",
    });
  }
  return out;
}

export function formatEmitters(list: readonly Emitter[]): string {
  return list.slice(0, MAX_EMITTERS).map(e => `${Math.round(e.x)}:${Math.round(e.y)}:${e.rate}:${e.count}:${e.palette}`).join("|");
}

/** Validate an encoded list ("" is valid: no emitters). Null if it's not parseable at all. */
export function sanitizeEmitters(s: string): string | null {
  if (s === "") return "";
  const list = parseEmitters(s);
  return list.length ? formatEmitters(list) : null;
}

export const newEmitter = (x: number, y: number): Emitter => ({ x, y, rate: 3, count: 4, palette: "main" });
