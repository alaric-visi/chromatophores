import { describe, expect, it } from "vitest";
import { BUILTIN_PRESETS, USER_PRESETS_KEY, exportPresets, importPresets, loadUserPresets, makePreset, presetSettings } from "../src/presets";
import { DEFAULTS, sanitize } from "../src/settings";

describe("built-in presets", () => {
  it("are valid, uniquely named and seeded", () => {
    expect(BUILTIN_PRESETS.length).toBe(12);
    expect(new Set(BUILTIN_PRESETS.map(p => p.id)).size).toBe(12);
    for (const p of BUILTIN_PRESETS) {
      expect(sanitize(p.settings)).toEqual(p.settings);
      expect(Number.isInteger(p.seed)).toBe(true);
    }
  });
  it("loading one keeps your Follow-cursor setting", () => {
    expect(presetSettings(BUILTIN_PRESETS[0]!, { attract: true }).attract).toBe(true);
  });
});

describe("user presets", () => {
  it("store only non-default settings, never Follow cursor", () => {
    const p = makePreset("  Mine  ", { ...DEFAULTS, palette: "neon", attract: true }, 42);
    expect(p).toMatchObject({ name: "Mine", seed: 42, settings: { palette: "neon" } });
  });
  it("round-trip through export/import with fresh ids", () => {
    const a = makePreset("A", { ...DEFAULTS, shape: "arc" }, 1);
    const back = importPresets(exportPresets([a]))!;
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ name: "A", seed: 1, settings: { shape: "arc" } });
    expect(back[0]!.id).not.toBe(a.id);
  });
  it("import rejects junk and sanitises values", () => {
    expect(importPresets("not json")).toBeNull();
    expect(importPresets(JSON.stringify({ presets: [{ nope: 1 }] }))).toBeNull();
    const [p] = importPresets(JSON.stringify([{ name: "X", seed: -4, settings: { hue: 9999, motion: "teleport", attract: true } }]))!;
    expect(p!.seed).toBe(1);
    expect(p!.settings).toEqual({ hue: 360 });
  });
  it("loads from storage, skipping bad entries", () => {
    const raw = JSON.stringify([{ id: "user-1", name: "Ok", seed: 3, settings: {} }, { bad: true }]);
    expect(loadUserPresets({ getItem: k => (k === USER_PRESETS_KEY ? raw : null) })).toHaveLength(1);
  });
});
