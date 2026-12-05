// Presets: a named look (settings) plus a seed, so a preset always starts the same piece.
// Built-ins ship with the app; your own are stored locally and can be exported/imported as JSON.
import { diffFromDefaults } from "./share";
import { DEFAULTS, sanitize, type Settings } from "./settings";

export interface Preset {
  id: string;
  name: string;
  seed: number;
  /** Only the settings that differ from the defaults. */
  settings: Partial<Settings>;
  builtin?: boolean;
}

const P = (id: string, name: string, seed: number, settings: Partial<Settings>): Preset => ({ id, name, seed, settings, builtin: true });

export const BUILTIN_PRESETS: readonly Preset[] = [
  P("ember-drift", "Ember drift", 1021, { opacity: 32, glow: true, minLife: 1.5, maxLife: 4, background: "#000000" }),
  P("tidepool", "Tidepool", 2207, { palette: "ocean", motion: "flow", shape: "arc", style: "fill", pixelSize: 5, gap: 3, opacity: 38, trail: 93, glow: true, background: "#0e1a2b", ageMode: "fade", spawnRate: 4, emitterCount: 5, minLife: 2, maxLife: 5 }),
  P("ink-paper", "Ink on paper", 3313, { palette: "ink", motion: "walk4", style: "fill", pixelSize: 5, gap: 2, opacity: 45, background: "#f4efe6", blend: "multiply", ageMode: "steady", minLife: 2, maxLife: 6 }),
  P("neon-orbit", "Neon orbit", 4409, { palette: "neon", motion: "orbit", shape: "diamond", pixelSize: 5, gap: 2, opacity: 45, speed: 70, trail: 97, glow: true, blend: "add", wrap: true, background: "#000000", minLife: 3, maxLife: 7, emitterCount: 5, spawnRate: 3 }),
  P("moss-garden", "Moss garden", 5501, { palette: "moss", shape: "cross", style: "fill", pixelSize: 7, gap: 3, opacity: 42, background: "#f4efe6", blend: "multiply", ageMode: "darken", minLife: 2, maxLife: 6 }),
  P("sakura", "Sakura", 6607, { palette: "sakura", motion: "flow", shape: "arc", style: "fill", pixelSize: 8, gap: 2, opacity: 34, background: "#1d232b", ageMode: "fade", spawnRate: 4, minLife: 2, maxLife: 5 }),
  P("prism-weave", "Prism weave", 7703, { palette: "prism", motion: "walk4", pixelSize: 4, gap: 2, opacity: 28, glow: true, background: "#000000", hueDrift: 10, spawnRate: 5, minLife: 2, maxLife: 6 }),
  P("rust-circuit", "Rust circuit", 8819, { palette: "rust", motion: "walk4", style: "fill", pixelSize: 6, gap: 1, opacity: 50, background: "#f4efe6", blend: "multiply", ageMode: "steady", minLife: 1.5, maxLife: 4 }),
  P("reef-bloom", "Reef bloom", 9901, { palette: "reef", motion: "orbit", shape: "arc", pixelSize: 10, gap: 4, lineWidth: 1.5, opacity: 34, glow: true, background: "#0e1a2b", minLife: 2, maxLife: 5 }),
  P("gold-dust", "Gold dust", 1103, { palette: "gold", motion: "flow", shape: "cross", style: "fill", pixelSize: 4, gap: 4, opacity: 48, trail: 90, glow: true, blend: "add", background: "#0e1a2b", spawnRate: 6, emitterCount: 6, minLife: 1, maxLife: 4 }),
  P("violet-storm", "Violet storm", 1207, { palette: "violet", motion: "flow", shape: "diamond", style: "fill", pixelSize: 7, gap: 3, speed: 110, emitterCount: 6, opacity: 28, glow: true, background: "#000000", ageMode: "shift", minLife: 1, maxLife: 3 }),
  P("aurora", "Aurora", 1301, { palette: "aurora", motion: "flow", style: "fill", pixelSize: 3, gap: 1, spawnRate: 8, emitterCount: 8, opacity: 22, trail: 88, glow: true, background: "#0e1a2b", hueDrift: 5, minLife: 2, maxLife: 6 }),
];

/** A preset's full settings. "Follow cursor" stays as the user has it: it's not part of a look. */
export function presetSettings(p: Preset, current: Pick<Settings, "attract">): Settings {
  return { ...DEFAULTS, ...p.settings, attract: current.attract };
}

export const USER_PRESETS_KEY = "chromatophores:presets";
const MAX_NAME = 40;

export function makePreset(name: string, settings: Settings, seed: number): Preset {
  const clean = name.trim().slice(0, MAX_NAME) || "Untitled";
  const { attract: _ignored, ...look } = diffFromDefaults(settings);
  return { id: `user-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`, name: clean, seed, settings: look };
}

/** Validate anything that claims to be a preset (from storage or an imported file). */
function toPreset(v: unknown): Preset | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.name !== "string" || !o.name.trim()) return null;
  const seed = typeof o.seed === "number" && Number.isInteger(o.seed) && o.seed >= 0 && o.seed <= 0xffffffff ? o.seed : 1;
  const settings = sanitize(o.settings);
  delete settings.attract;
  const id = typeof o.id === "string" && o.id.startsWith("user-") ? o.id : makePreset(o.name, { ...DEFAULTS }, 0).id;
  return { id, name: o.name.trim().slice(0, MAX_NAME), seed, settings };
}

export function loadUserPresets(storage: Pick<Storage, "getItem"> | null): Preset[] {
  try {
    const raw = storage?.getItem(USER_PRESETS_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.map(toPreset).filter((p): p is Preset => !!p) : [];
  } catch {
    return [];
  }
}

export function saveUserPresets(list: readonly Preset[]): void {
  try { localStorage.setItem(USER_PRESETS_KEY, JSON.stringify(list)); } catch { /* storage blocked */ }
}

/** A portable JSON file of presets. */
export function exportPresets(list: readonly Preset[]): string {
  return JSON.stringify({
    app: "chromatophores", kind: "presets", version: 1,
    presets: list.map(({ name, seed, settings }) => ({ name, seed, settings })),
  }, null, 2);
}

/** Parse an exported file (or a bare array). Returns null if nothing valid is in it. */
export function importPresets(text: string): Preset[] | null {
  try {
    const data: unknown = JSON.parse(text);
    const arr = Array.isArray(data) ? data : (data as { presets?: unknown })?.presets;
    if (!Array.isArray(arr)) return null;
    const out = arr.map(toPreset).filter((p): p is Preset => !!p)
      .map(p => ({ ...p, id: makePreset(p.name, { ...DEFAULTS }, 0).id })); // fresh ids: never clash
    return out.length ? out : null;
  } catch {
    return null;
  }
}
