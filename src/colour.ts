// Colour maths and palettes.
//
// Palettes are lists of colour stops, interpolated in OKLab (perceptually even, so gradients don't
// go muddy or flash bright in the middle). The swatch preview is drawn from the same stops with
// CSS `in oklab` interpolation, so what you see in the panel is what gets painted.

export type Lab = readonly [L: number, a: number, b: number];
export type Lch = readonly [L: number, C: number, H: number];

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1]!;
  if (h.length === 3) h = h.replace(/./g, c => c + c);
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** sRGB hex → OKLab (Björn Ottosson's reference matrices). */
export function hexToOklab(hex: string): Lab {
  const rgb = hexToRgb(hex) ?? [0, 0, 0];
  const [r, g, b] = rgb.map(v => srgbToLinear(v / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const linearToSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function oklabToLinear(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (rgb: number[]) => rgb.every(v => v >= -1e-4 && v <= 1 + 1e-4);

/**
 * OKLCH → "#rrggbb". Out-of-gamut colours keep their lightness and hue and lose chroma until they
 * fit (better than clipping each channel, which shifts the hue). Canvas parses hex far faster than
 * oklch(), which matters when drawing thousands of pixels a frame.
 */
export function oklchToHex(L: number, C: number, H: number): string {
  const hr = (H * Math.PI) / 180, cos = Math.cos(hr), sin = Math.sin(hr);
  let rgb = oklabToLinear(L, C * cos, C * sin);
  if (!inGamut(rgb)) {
    let lo = 0, hi = C;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklabToLinear(L, mid * cos, mid * sin))) lo = mid; else hi = mid;
    }
    rgb = oklabToLinear(L, lo * cos, lo * sin);
  }
  return "#" + rgb.map(v => Math.round(Math.min(1, Math.max(0, linearToSrgb(Math.min(1, Math.max(0, v))))) * 255).toString(16).padStart(2, "0")).join("");
}

export function labToLch([L, a, b]: Lab): Lch {
  const H = (Math.atan2(b, a) * 180) / Math.PI;
  return [L, Math.hypot(a, b), (H + 360) % 360];
}

/** Relative luminance (WCAG) of a hex colour, 0–1. */
export function luminance(hex: string): number {
  const rgb = hexToRgb(hex) ?? [0, 0, 0];
  const [r, g, b] = rgb.map(v => srgbToLinear(v / 255)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Normalise to lower-case #rrggbb. */
export function normaliseHex(hex: string): string | null {
  const rgb = hexToRgb(hex);
  return rgb ? "#" + rgb.map(v => v.toString(16).padStart(2, "0")).join("") : null;
}

export const MIN_STOPS = 2;
export const MAX_STOPS = 8;

/**
 * Pull colours out of pasted text: "#f00, #00ff00", one per line, or a coolors.co URL
 * ("…/264653-2a9d8f-e9c46a"). Returns null unless it finds 2–8 colours.
 */
export function parseHexList(text: string): string[] | null {
  const found = text.match(/#?\b[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi) ?? [];
  const list = found.map(h => normaliseHex(h)).filter((h): h is string => !!h).slice(0, MAX_STOPS);
  return list.length >= MIN_STOPS ? list : null;
}

export interface Palette {
  id: string;
  name: string;
  stops: readonly string[];
}

/** Curated palettes. The first six keep the names (and roughly the colours) of the v0.1 swatches. */
export const PALETTE_LIST: readonly Palette[] = [
  { id: "ember",  name: "Ember",  stops: ["#c2185b", "#ff5722", "#ffb300"] },
  { id: "ocean",  name: "Ocean",  stops: ["#1e88e5", "#00acc1", "#26a69a"] },
  { id: "aurora", name: "Aurora", stops: ["#7cb342", "#26a69a", "#5c6bc0"] },
  { id: "violet", name: "Violet", stops: ["#5e35b1", "#8e24aa", "#d81b60"] },
  { id: "gold",   name: "Gold",   stops: ["#f9a825", "#ffca28", "#ffe082"] },
  { id: "prism",  name: "Prism",  stops: ["#ff0000", "#ffff00", "#00ff00", "#00ffff", "#0000ff", "#ff00ff", "#ff0000"] },
  { id: "moss",   name: "Moss",   stops: ["#1b4332", "#40916c", "#95d5b2"] },
  { id: "sakura", name: "Sakura", stops: ["#fb6f92", "#ff8fab", "#ffc2d1", "#ffe5ec"] },
  { id: "neon",   name: "Neon",   stops: ["#f72585", "#7209b7", "#3a0ca3", "#4cc9f0"] },
  { id: "rust",   name: "Rust",   stops: ["#6f1d1b", "#99582a", "#bb9457", "#ffe6a7"] },
  { id: "ink",    name: "Ink",    stops: ["#0d1b2a", "#415a77", "#778da9"] },
  { id: "reef",   name: "Reef",   stops: ["#ff6b6b", "#ffd93d", "#6bcb77", "#4d96ff"] },
];

export const PALETTES_BY_ID: Readonly<Record<string, Palette>> = Object.fromEntries(PALETTE_LIST.map(p => [p.id, p]));

/** Special palette ids: "hue" = the original Hue ± spread colours; "custom" = your own stops. */
export const PALETTE_IDS: readonly string[] = [...PALETTE_LIST.map(p => p.id), "hue", "custom"];

export interface Stop {
  colour: string;
  /** Position 0–1, or null to space evenly. */
  pos: number | null;
}

/**
 * Parse a stop list: "#e0483e,#ffb300@0.4,#3a86ff". Positions are optional; stops without one are
 * spaced evenly between their neighbours. Returns null unless there are 2–8 valid stops.
 */
export function parseStops(text: string): Stop[] | null {
  const tokens = text.split(/[,\s]+/).filter(Boolean);
  const out: Stop[] = [];
  for (const tok of tokens) {
    const [hex, at] = tok.split("@");
    const colour = normaliseHex(hex ?? "");
    if (!colour) return null;
    const pos = at === undefined ? null : Number(at);
    if (pos !== null && !(pos >= 0 && pos <= 1)) return null;
    out.push({ colour, pos });
  }
  return out.length >= MIN_STOPS && out.length <= MAX_STOPS ? out : null;
}

/** Fill in missing positions (evenly between known ones) and make them non-decreasing. */
export function resolvePositions(stops: readonly Stop[]): number[] {
  const n = stops.length;
  const pos = stops.map((s, i) => s.pos ?? (i === 0 ? 0 : i === n - 1 ? 1 : null));
  for (let i = 1; i < n; i++) {
    if (pos[i] !== null) continue;
    let j = i; while (pos[j] === null) j++;
    const a = pos[i - 1]!, b = pos[j]!;
    for (let k = i; k < j; k++) pos[k] = a + ((b - a) * (k - i + 1)) / (j - i + 1);
  }
  for (let i = 1; i < n; i++) pos[i] = Math.max(pos[i]!, pos[i - 1]!);
  return pos as number[];
}

/** Serialise stops. Positions are written only when they differ from even spacing. */
export function formatStops(stops: readonly Stop[]): string {
  const even = stops.every((s, i) => s.pos === null || Math.abs(s.pos - i / (stops.length - 1)) < 1e-6);
  return stops.map(s => (even || s.pos === null ? s.colour : `${s.colour}@${+s.pos.toFixed(3)}`)).join(",");
}

/** Precomputed OKLab stops for fast sampling. */
export class Gradient {
  private readonly labs: Lab[];
  private readonly pos: number[];
  readonly stops: readonly string[];
  /** @param spec stop colours, optionally with "@position" (see parseStops) */
  constructor(spec: readonly string[]) {
    const parsed = parseStops(spec.join(",")) ?? spec.map(c => ({ colour: normaliseHex(c.split("@")[0]!) ?? "#000000", pos: null }));
    this.stops = parsed.map(s => s.colour);
    this.labs = parsed.map(s => hexToOklab(s.colour));
    this.pos = resolvePositions(parsed);
  }
  /** Colour at t ∈ [0, 1], interpolated in OKLab. */
  at(t: number): Lab {
    const n = this.labs.length;
    if (n === 1) return this.labs[0]!;
    const x = Math.min(1, Math.max(0, t));
    let i = 0;
    while (i < n - 2 && x > this.pos[i + 1]!) i++;
    const p0 = this.pos[i]!, p1 = this.pos[i + 1]!;
    const f = p1 > p0 ? Math.min(1, Math.max(0, (x - p0) / (p1 - p0))) : x < p0 ? 0 : 1;
    const a = this.labs[i]!, b = this.labs[i + 1]!;
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  }
  /** CSS gradient that matches `at()` exactly. */
  css(direction = "90deg"): string {
    const even = this.pos.every((p, i) => Math.abs(p - i / (this.pos.length - 1)) < 1e-6);
    const list = this.stops.map((c, i) => (even ? c : `${c} ${+(this.pos[i]! * 100).toFixed(1)}%`));
    return `linear-gradient(${direction} in oklab, ${list.join(", ")})`;
  }
}

const gradientCache = new Map<string, Gradient>();
/** Cached gradient for a list of stops. */
export function gradientFor(stops: readonly string[]): Gradient {
  const key = stops.join(",");
  let g = gradientCache.get(key);
  if (!g) {
    if (gradientCache.size > 64) gradientCache.clear();
    g = new Gradient(stops);
    gradientCache.set(key, g);
  }
  return g;
}
