// Share links: settings + seed in the URL hash, so a link reopens the same piece from the start.
//
// Format v2: `#` + base64url(JSON {v: 2, seed, w, h, s: {<settings that differ from DEFAULTS>}}).
// v1 links (v0.3–v0.4) predate palettes: they open with the original Hue-based colours.
// Only non-default values are stored, which keeps links short and lets new settings get their
// default when an older link is opened. Pre-v1 links (plain base64 of all settings) still open.
import { parseSeed } from "./rng";
import { DEFAULTS, sanitize, withLegacyPalette, type Settings } from "./settings";

export const SHARE_VERSION = 2;

export interface WorldSize {
  width: number;
  height: number;
}

export interface SharedPiece {
  settings: Settings;
  /** Null for legacy links, which carried no seed. */
  seed: number | null;
  /** The creator's world size, so the piece replays identically (scaled) on any screen. Null if absent. */
  world: WorldSize | null;
}

const WORLD_MIN = 50, WORLD_MAX = 10000;
const worldDim = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= WORLD_MIN && v <= WORLD_MAX ? v : null;

const toBase64Url = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (s: string) => {
  const b = s.replace(/-/g, "+").replace(/_/g, "/");
  return atob(b + "=".repeat((4 - (b.length % 4)) % 4));
};

/** Settings that differ from the defaults (what a share link needs to carry). */
export function diffFromDefaults(s: Settings): Partial<Settings> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) if (!Object.is(s[k], DEFAULTS[k])) out[k] = s[k];
  return out as Partial<Settings>;
}

export function encodeShare(settings: Settings, seed: number, world?: WorldSize): string {
  const payload: Record<string, unknown> = { v: SHARE_VERSION, seed, s: diffFromDefaults(settings) };
  if (world) { payload.w = Math.round(world.width); payload.h = Math.round(world.height); }
  return toBase64Url(JSON.stringify(payload));
}

/** Decode a URL hash (with or without `#`). Returns null if there is nothing usable. */
export function decodeShare(hash: string): SharedPiece | null {
  const h = hash.replace(/^#/, "");
  if (!h) return null;
  const parse = (decode: () => string): unknown => { try { return JSON.parse(decode()); } catch { return undefined; } };
  const obj = parse(() => fromBase64Url(h)) ?? parse(() => decodeURIComponent(atob(h)));
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  if (o.v === SHARE_VERSION || o.v === 1) {
    const w = worldDim(o.w), h = worldDim(o.h);
    const clean = sanitize(o.s);
    return {
      settings: { ...DEFAULTS, ...(o.v === 1 ? withLegacyPalette(o.s, clean) : clean) },
      seed: parseSeed(o.seed == null ? null : String(o.seed)),
      world: w && h ? { width: w, height: h } : null,
    };
  }
  const legacy = sanitize(o);
  return Object.keys(legacy).length ? { settings: { ...DEFAULTS, ...withLegacyPalette(o, legacy) }, seed: null, world: null } : null;
}

/** The URL to share: this page, with no query string, and the piece in the hash. */
export function buildShareUrl(href: string, settings: Settings, seed: number, world?: WorldSize): string {
  const url = new URL(href);
  url.search = "";
  url.hash = encodeShare(settings, seed, world);
  return url.toString();
}

/** Remove the hash from the address bar without reloading or adding a history entry. */
export function clearHash(): void {
  try { history.replaceState(null, "", location.pathname + location.search); } catch { /* sandboxed */ }
}
