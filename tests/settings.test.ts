import { describe, expect, it } from "vitest";
import {
  DEFAULTS, RANGES, decodeSettings, encodeSettings, loadSettings, randomSettings, sanitize,
  type NumericKey, type Settings,
} from "../src/settings";

const mem = (v: string | null) => ({ getItem: () => v });

describe("sanitize", () => {
  it("drops unknown keys and wrong types", () => {
    expect(sanitize({ hue: "red", foo: 1, wrap: 1, glow: true })).toEqual({ glow: true });
  });
  it("clamps numbers to slider bounds and rejects NaN/Infinity", () => {
    expect(sanitize({ hue: 999, speed: -5, opacity: NaN, gap: Infinity })).toEqual({ hue: 360, speed: 2 });
  });
  it("validates enum values", () => {
    expect(sanitize({ motion: "teleport", shape: "arc", style: "fill" })).toEqual({ shape: "arc", style: "fill" });
  });
  it("tolerates non-objects", () => {
    expect(sanitize(null)).toEqual({});
    expect(sanitize("x")).toEqual({});
  });
});

describe("defaults", () => {
  it("every default numeric value sits inside its range", () => {
    for (const k of Object.keys(RANGES) as NumericKey[]) {
      expect(DEFAULTS[k]).toBeGreaterThanOrEqual(RANGES[k].min);
      expect(DEFAULTS[k]).toBeLessThanOrEqual(RANGES[k].max);
    }
  });
  it("sanitize(DEFAULTS) is lossless", () => {
    expect(sanitize(DEFAULTS)).toEqual(DEFAULTS);
  });
});

describe("hash encoding", () => {
  it("round-trips", () => {
    const s: Settings = { ...DEFAULTS, hue: 200, motion: "orbit", glow: true };
    expect(decodeSettings(encodeSettings(s))).toEqual(s);
  });
  it("returns {} for garbage", () => {
    expect(decodeSettings("not base64!!")).toEqual({});
  });
});

describe("loadSettings", () => {
  it("prefers the URL hash over storage", () => {
    const hash = "#" + encodeSettings({ ...DEFAULTS, hue: 10 });
    expect(loadSettings(hash, mem(JSON.stringify({ hue: 99 }))).hue).toBe(10);
  });
  it("falls back to storage, then defaults", () => {
    expect(loadSettings("", mem(JSON.stringify({ hue: 99 }))).hue).toBe(99);
    expect(loadSettings("", mem("{corrupt"))).toEqual(DEFAULTS);
    expect(loadSettings("", null)).toEqual(DEFAULTS);
  });
});

describe("randomSettings", () => {
  it("always produces valid settings", () => {
    let seed = 1;
    const rng = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    for (let i = 0; i < 200; i++) {
      const r = randomSettings(rng);
      expect(sanitize(r)).toEqual(r);
      expect(r.minLife).toBeLessThanOrEqual(r.maxLife);
    }
  });
});
