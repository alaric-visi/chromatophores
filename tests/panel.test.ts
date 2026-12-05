import { describe, expect, it } from "vitest";
import { PREFS_KEY, loadPrefs } from "../src/prefs";
import { DEFAULTS, RANGES, moveLifetime, sanitize, toSliderValue, type NumericKey } from "../src/settings";
import { nearestSheet, sheetHeights } from "../src/sheet";

const mem = (v: string | null) => ({ getItem: (k: string) => (k === PREFS_KEY ? v : null) });

describe("moveLifetime", () => {
  const cur = { minLife: 1, maxLife: 3 };
  it("moves a handle freely between the bounds", () => {
    expect(moveLifetime(cur, "min", 2)).toEqual({ minLife: 2, maxLife: 3 });
    expect(moveLifetime(cur, "max", 8)).toEqual({ minLife: 1, maxLife: 8 });
  });
  it("stops a handle at the other one", () => {
    expect(moveLifetime(cur, "min", 9)).toEqual({ minLife: 3, maxLife: 3 });
    expect(moveLifetime(cur, "max", 0.5)).toEqual({ minLife: 1, maxLife: 1 });
  });
  it("snaps to the 0.1 s step", () => {
    expect(moveLifetime(cur, "min", 1.234)).toEqual({ minLife: 1.2, maxLife: 3 });
  });
});

describe("toSliderValue", () => {
  it("rounds to step and clamps", () => {
    expect(toSliderValue("spawnRate", 3.3)).toBe(3.5);
    expect(toSliderValue("speed", 500)).toBe(120);
    expect(toSliderValue("lineWidth", 0.1)).toBe(0.5);
    expect(toSliderValue("minLife", 0.30000000000000004)).toBe(0.3);
  });
});

describe("Simple mode", () => {
  it("keeps the core look controls", () => {
    const simple = (Object.keys(RANGES) as NumericKey[]).filter(k => RANGES[k].simple);
    expect(simple.sort()).toEqual(["hue", "pixelSize", "speed", "symmetry", "trail"]);
  });
  it("the widened Lifetime range still accepts every older saved value", () => {
    expect(sanitize({ minLife: 12 }).minLife).toBe(12);
    expect(DEFAULTS.minLife).toBeLessThanOrEqual(DEFAULTS.maxLife);
  });
});

describe("loadPrefs", () => {
  it("new visitors start Simple with the hint; returning users start Advanced without it", () => {
    expect(loadPrefs(mem(null), false)).toMatchObject({ mode: "simple", hintSeen: false, sheet: "peek", collapsed: [] });
    expect(loadPrefs(mem(null), true)).toMatchObject({ mode: "advanced", hintSeen: true });
  });
  it("restores saved prefs and drops junk", () => {
    const raw = JSON.stringify({ mode: "advanced", collapsed: ["motion", "bogus"], hintSeen: true, sheet: "sideways" });
    expect(loadPrefs(mem(raw), false)).toEqual({ mode: "advanced", collapsed: ["motion"], hintSeen: true, sheet: "peek", brush: { mode: "emit", size: 2, density: 2 }, renderer: "auto" });
    expect(loadPrefs(mem("{nope"), false).mode).toBe("simple");
  });
});

describe("bottom sheet", () => {
  const h = sheetHeights(800, 110);
  it("has sensible heights", () => expect(h).toEqual({ peek: 110, half: 400, full: 752 }));
  it("snaps to the nearest height", () => {
    expect(nearestSheet(150, h)).toBe("peek");
    expect(nearestSheet(330, h)).toBe("half");
    expect(nearestSheet(640, h)).toBe("full");
  });
});
