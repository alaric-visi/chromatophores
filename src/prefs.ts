// UI preferences: how the panel looks, not what the art looks like. Stored separately from
// Settings, so they're never in share links or undo history.
import type { Group } from "./settings";

export type PanelMode = "simple" | "advanced";
export type SheetState = "peek" | "half" | "full";
export const BRUSH_MODES = ["emit", "attract", "repel", "erase", "emitters"] as const;
export type BrushMode = (typeof BRUSH_MODES)[number];

/** The brush is a tool, not part of the art: it lives here, not in Settings or share links. */
export interface Brush {
  mode: BrushMode;
  /** Radius in grid cells. */
  size: number;
  /** Particles per paint tick (Emit). Pen pressure scales it. */
  density: number;
}
export const BRUSH_SIZE = { min: 1, max: 12 } as const;
export const BRUSH_DENSITY = { min: 1, max: 10 } as const;

export interface Prefs {
  mode: PanelMode;
  collapsed: Group[];
  /** The "drag to paint" hint has been dismissed. */
  hintSeen: boolean;
  /** Bottom-sheet height on small screens. */
  sheet: SheetState;
  brush: Brush;
  /** Drawing backend preference (Auto lets adaptive quality try WebGL when it helps). */
  renderer: "auto" | "canvas" | "webgl";
}

export const PREFS_KEY = "chromatophores:ui";
const GROUPS: readonly Group[] = ["colour", "emission", "motion", "pixel", "brush"];
const SHEETS: readonly SheetState[] = ["peek", "half", "full"];

type Reader = Pick<Storage, "getItem"> | null;

/**
 * New visitors start in Simple mode. People who already have saved settings (so they've used
 * the full panel before) start in Advanced, so nothing they knew disappears.
 */
export function loadPrefs(storage: Reader, hasSavedSettings: boolean): Prefs {
  const prefs: Prefs = {
    mode: hasSavedSettings ? "advanced" : "simple", collapsed: [], hintSeen: hasSavedSettings, sheet: "peek",
    brush: { mode: "emit", size: 2, density: 2 },
    renderer: "auto",
  };
  try {
    const raw = storage?.getItem(PREFS_KEY);
    if (!raw) return prefs;
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (o.mode === "simple" || o.mode === "advanced") prefs.mode = o.mode;
    if (Array.isArray(o.collapsed)) prefs.collapsed = o.collapsed.filter((g): g is Group => GROUPS.includes(g as Group));
    if (typeof o.hintSeen === "boolean") prefs.hintSeen = o.hintSeen;
    if (SHEETS.includes(o.sheet as SheetState)) prefs.sheet = o.sheet as SheetState;
    if (o.renderer === "auto" || o.renderer === "canvas" || o.renderer === "webgl") prefs.renderer = o.renderer;
    const b = o.brush as Record<string, unknown> | undefined;
    if (b && typeof b === "object") {
      if (BRUSH_MODES.includes(b.mode as BrushMode)) prefs.brush.mode = b.mode as BrushMode;
      const int = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v))) : null);
      prefs.brush.size = int(b.size, BRUSH_SIZE.min, BRUSH_SIZE.max) ?? prefs.brush.size;
      prefs.brush.density = int(b.density, BRUSH_DENSITY.min, BRUSH_DENSITY.max) ?? prefs.brush.density;
    }
  } catch { /* corrupt or blocked: defaults */ }
  return prefs;
}

export function savePrefs(prefs: Prefs): void {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage blocked */ }
}
