// Settings model: types, defaults, bounds, validation, (de)serialisation.
// This module has no DOM dependencies so it can be unit-tested directly.
import { PALETTE_IDS, PALETTE_LIST, formatStops, normaliseHex, parseHexList, parseStops } from "./colour";
import { sanitizeEmitters } from "./emitters";

export const MOTIONS = ["walk8", "walk4", "flow", "orbit", "levy", "flock", "image"] as const;
export const SHAPES = ["rect", "arc", "diamond", "cross"] as const;
export const STYLES = ["stroke", "fill"] as const;
/** How a pixel's colour changes over its life. */
export const AGE_MODES = ["saturate", "fade", "shift", "darken", "steady"] as const;
/** Compositing. "auto" = the original behaviour (additive only with Glow on a dark background). */
export const BLENDS = ["auto", "normal", "add", "screen", "multiply"] as const;

export type Motion = (typeof MOTIONS)[number];
export type Shape = (typeof SHAPES)[number];
export type Style = (typeof STYLES)[number];
export type AgeMode = (typeof AGE_MODES)[number];
export type Blend = (typeof BLENDS)[number];

export interface Settings {
  // Colour
  /** A curated palette id, "hue" (Hue ± spread, the original colours) or "custom". */
  palette: string;
  /** Custom palette stops, comma-separated hex ("#e0483e,#ffb300,#3a86ff"). */
  customStops: string;
  ageMode: AgeMode;
  /** "theme" (follows light/dark), "transparent", or a hex colour. */
  background: string;
  blend: Blend;
  hue: number;
  hueRange: number;
  hueDrift: number;
  light: number;
  opacity: number;
  // Emission
  spawnRate: number;
  emitterCount: number;
  minLife: number;
  maxLife: number;
  // Motion
  motion: Motion;
  speed: number;
  trail: number;
  wrap: boolean;
  glow: boolean;
  attract: boolean;
  /** Rotational symmetry around the canvas centre: 1 = off, up to 8 copies. */
  symmetry: number;
  /** Mirror each copy as well (with symmetry 1: a plain left–right mirror). */
  mirror: boolean;
  /** Placed emitters, encoded (see emitters.ts). Empty = none. */
  emitters: string;
  // Pixel
  shape: Shape;
  style: Style;
  pixelSize: number;
  gap: number;
  lineWidth: number;
}

type KeysOfType<T, V> = { [K in keyof T]: T[K] extends V ? K : never }[keyof T];
export type NumericKey = KeysOfType<Settings, number>;
export type BooleanKey = KeysOfType<Settings, boolean>;
export type ChoiceKey = "motion" | "shape" | "style" | "ageMode" | "blend";

export const DEFAULTS: Readonly<Settings> = Object.freeze({
  palette: "ember", customStops: "#e0483e,#ffb300,#3a86ff", ageMode: "saturate", background: "theme", blend: "auto",
  hue: 0, hueRange: 50, hueDrift: 0, light: 50, opacity: 20,
  spawnRate: 2, emitterCount: 3, minLife: 1, maxLife: 3,
  motion: "walk8", speed: 60, trail: 100, wrap: false, glow: false, attract: false,
  symmetry: 1, mirror: false, emitters: "",
  shape: "rect", style: "stroke", pixelSize: 6, gap: 4, lineWidth: 1,
});

export type Group = "colour" | "emission" | "motion" | "pixel" | "brush";

export interface RangeSpec {
  group: Group;
  label: string;
  min: number;
  max: number;
  step?: number;
  format?: (v: number) => string;
  /** Shown in Simple mode (otherwise Advanced only). */
  simple?: boolean;
  /** Rendered as part of a combined two-handle slider instead of its own row. */
  dual?: "lifetime";
}

/** Single source of truth for every slider: bounds, labels and display format. Order = display order. */
export const RANGES: Record<NumericKey, RangeSpec> = {
  hue:          { group: "colour",   label: "Hue",          min: 0,   max: 360, format: v => `${v}°`, simple: true },
  hueRange:     { group: "colour",   label: "Hue spread",   min: 0,   max: 180, format: v => `±${v}` },
  hueDrift:     { group: "colour",   label: "Hue drift",    min: 0,   max: 60,  format: v => `${v}°/s` },
  light:        { group: "colour",   label: "Lightness",    min: 20,  max: 80,  format: v => `${v}%` },
  opacity:      { group: "colour",   label: "Opacity",      min: 5,   max: 100, format: v => `${v}%` },
  spawnRate:    { group: "emission", label: "Bursts / sec", min: 0.5, max: 30,  step: 0.5 },
  emitterCount: { group: "emission", label: "Per burst",    min: 1,   max: 30 },
  minLife:      { group: "emission", label: "Shortest life", min: 0.2, max: 15, step: 0.1, dual: "lifetime" },
  maxLife:      { group: "emission", label: "Longest life",  min: 0.2, max: 15, step: 0.1, dual: "lifetime" },
  speed:        { group: "motion",   label: "Speed",        min: 2,   max: 120, format: v => `${v}/s`, simple: true },
  symmetry:     { group: "motion",   label: "Symmetry",     min: 1,   max: 8, format: v => (v === 1 ? "off" : `${v}×`), simple: true },
  trail:        { group: "motion",   label: "Trail",        min: 0,   max: 100, format: v => (v === 100 ? "∞" : String(v)), simple: true },
  pixelSize:    { group: "pixel",    label: "Size",         min: 2,   max: 30, simple: true },
  gap:          { group: "pixel",    label: "Gap",          min: 0,   max: 20 },
  lineWidth:    { group: "pixel",    label: "Line width",   min: 0.5, max: 4,   step: 0.5 },
};

/** Booleans shown in Simple mode. */
export const SIMPLE_BOOLEANS: readonly BooleanKey[] = ["glow", "mirror"];

export const BOOLEANS: Record<BooleanKey, string> = {
  wrap: "Wrap edges",
  glow: "Glow",
  attract: "Follow cursor",
  mirror: "Mirror",
};

export const CHOICES = {
  motion: MOTIONS,
  shape: SHAPES,
  style: STYLES,
  ageMode: AGE_MODES,
  blend: BLENDS,
} as const satisfies Record<ChoiceKey, readonly string[]>;

/** Background presets shown as swatches (plus a free colour picker). */
export const BACKGROUNDS: readonly { value: string; name: string }[] = [
  { value: "theme", name: "Follow theme" },
  { value: "#f4efe6", name: "Paper" },
  { value: "#e6ebef", name: "Mist" },
  { value: "#1d232b", name: "Slate" },
  { value: "#0e1a2b", name: "Navy" },
  { value: "#000000", name: "Black" },
  { value: "transparent", name: "Transparent (for PNG export)" },
];

/** Validate a background value. */
export function sanitizeBackground(v: unknown): string | null {
  if (v === "theme" || v === "transparent") return v;
  return typeof v === "string" ? normaliseHex(v) : null;
}

/** Validate and normalise a custom stop list: 2–8 hex colours, each optionally "@position". */
export function sanitizeStops(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const stops = parseStops(v);
  if (stops) return formatStops(stops);
  const list = parseHexList(v); // be lenient with pasted text
  return list ? list.join(",") : null;
}


export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Round to a slider's step (avoids 0.30000000000000004) and clamp to its range. */
export function toSliderValue(key: NumericKey, v: number): number {
  const { min, max, step = 1 } = RANGES[key];
  const decimals = (String(step).split(".")[1] ?? "").length;
  return clamp(+(Math.round((v - min) / step) * step + min).toFixed(decimals), min, max);
}

/**
 * Move one handle of the Lifetime range. A handle can't pass the other one: it stops there,
 * so shortest ≤ longest always holds.
 */
export function moveLifetime(cur: Pick<Settings, "minLife" | "maxLife">, handle: "min" | "max", v: number): Pick<Settings, "minLife" | "maxLife"> {
  const value = toSliderValue(handle === "min" ? "minLife" : "maxLife", v);
  return handle === "min"
    ? { minLife: Math.min(value, cur.maxLife), maxLife: cur.maxLife }
    : { minLife: cur.minLife, maxLife: Math.max(value, cur.minLife) };
}

function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === "string" && (list as readonly string[]).includes(v);
}

/**
 * Keep only known keys with valid values. Numbers are clamped to their slider range,
 * enums are checked against their allowed values. Anything else is dropped.
 */
export function sanitize(input: unknown): Partial<Settings> {
  if (!input || typeof input !== "object") return {};
  const o = input as Record<string, unknown>;
  const out: Partial<Settings> = {};
  for (const key of Object.keys(RANGES) as NumericKey[]) {
    const v = o[key];
    if (typeof v === "number" && Number.isFinite(v)) out[key] = clamp(v, RANGES[key].min, RANGES[key].max);
  }
  for (const key of Object.keys(BOOLEANS) as BooleanKey[]) {
    const v = o[key];
    if (typeof v === "boolean") out[key] = v;
  }
  if (isOneOf(MOTIONS, o.motion)) out.motion = o.motion;
  if (isOneOf(SHAPES, o.shape)) out.shape = o.shape;
  if (isOneOf(STYLES, o.style)) out.style = o.style;
  if (isOneOf(AGE_MODES, o.ageMode)) out.ageMode = o.ageMode;
  if (isOneOf(BLENDS, o.blend)) out.blend = o.blend;
  if (isOneOf(PALETTE_IDS, o.palette)) out.palette = o.palette;
  const stops = sanitizeStops(o.customStops);
  if (stops) out.customStops = stops;
  const bg = sanitizeBackground(o.background);
  if (bg) out.background = bg;
  if (typeof o.emitters === "string") { const e = sanitizeEmitters(o.emitters); if (e !== null) out.emitters = e; }
  return out;
}

/**
 * Settings saved or shared before v0.5 had no palette: their colours came from Hue ± spread.
 * Keep them looking exactly as they did.
 */
export function withLegacyPalette(raw: unknown, clean: Partial<Settings>): Partial<Settings> {
  const hadPalette = !!raw && typeof raw === "object" && "palette" in raw;
  return hadPalette ? clean : { ...clean, palette: "hue" };
}

/** Encode settings for a shareable URL hash (base64 of URI-encoded JSON, as in the original). */
export function encodeSettings(s: Settings): string {
  return btoa(encodeURIComponent(JSON.stringify(s)));
}

export function decodeSettings(hash: string): Partial<Settings> {
  try {
    const raw: unknown = JSON.parse(decodeURIComponent(atob(hash)));
    return withLegacyPalette(raw, sanitize(raw));
  } catch {
    return {};
  }
}

export const STORAGE_KEY = "chromatophores";
/** Key used before the rename; read once as a fallback so saved settings carry over. */
export const LEGACY_STORAGE_KEY = "pixel-drift";

/** URL hash wins over localStorage; both fall back silently to defaults. */
export function loadSettings(hash: string, storage: Pick<Storage, "getItem"> | null): Settings {
  const s: Settings = { ...DEFAULTS };
  const h = hash.replace(/^#/, "");
  if (h) return Object.assign(s, decodeSettings(h));
  try {
    const raw = storage?.getItem(STORAGE_KEY) ?? storage?.getItem(LEGACY_STORAGE_KEY);
    if (raw) { const parsed: unknown = JSON.parse(raw); Object.assign(s, withLegacyPalette(parsed, sanitize(parsed))); }
  } catch {
    /* storage blocked or corrupt: use defaults */
  }
  return s;
}

/**
 * A pleasing random configuration (ranges are deliberately narrower than the sliders).
 * Left untouched: "Follow cursor" (an interaction preference), the background (a setting people
 * choose deliberately) and custom palette stops (their own work).
 */
export function randomSettings(rng: () => number = Math.random): Omit<Settings, "attract" | "background" | "customStops"> {
  const pick = <T>(a: readonly T[]): T => a[Math.floor(rng() * a.length)]!;
  const rnd = (a: number, b: number) => a + rng() * (b - a);
  const palette = rng() < 0.15 ? "hue" : pick(PALETTE_LIST).id;
  return {
    palette, ageMode: pick(["saturate", "saturate", "fade", "shift", "darken", "steady"] as const), blend: "auto",
    hue: palette === "hue" ? Math.round(rnd(0, 360)) : pick([0, 0, 0, Math.round(rnd(0, 360))]), hueRange: Math.round(rnd(5, 120)), hueDrift: pick([0, 0, 5, 15]),
    light: Math.round(rnd(40, 65)), opacity: Math.round(rnd(12, 60)),
    spawnRate: Math.round(rnd(1, 12) * 2) / 2, emitterCount: Math.round(rnd(1, 10)),
    minLife: +rnd(0.5, 3).toFixed(1), maxLife: +rnd(3, 9).toFixed(1),
    motion: pick(MOTIONS.filter(m => m !== "image")), speed: Math.round(rnd(15, 90)),
    symmetry: pick([1, 1, 1, 2, 3, 4, 6]), mirror: rng() < 0.2, emitters: "",
    trail: pick([100, 100, Math.round(rnd(60, 98))]), glow: rng() < 0.4, wrap: rng() < 0.5,
    shape: pick(SHAPES), style: pick(STYLES),
    pixelSize: Math.round(rnd(3, 14)), gap: Math.round(rnd(1, 8)), lineWidth: pick([0.5, 1, 1, 1.5, 2]),
  };
}
