import { describe, expect, it } from "vitest";
import { DEFAULTS, type Settings } from "../src/settings";
import { buildShareUrl, decodeShare, diffFromDefaults, encodeShare } from "../src/share";

const custom: Settings = { ...DEFAULTS, hue: 200, motion: "orbit", glow: true, pixelSize: 12 };

describe("share links", () => {
  it("round-trips settings and seed", () => {
    expect(decodeShare(encodeShare(custom, 4242))).toEqual({ settings: custom, seed: 4242, world: null });
  });
  it("stores only non-default settings", () => {
    expect(diffFromDefaults(custom)).toEqual({ hue: 200, motion: "orbit", glow: true, pixelSize: 12 });
    expect(diffFromDefaults(DEFAULTS)).toEqual({});
  });
  it("is URL-safe and short", () => {
    const h = encodeShare(custom, 4242);
    expect(h).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(h.length).toBeLessThan(120);
  });
  it("accepts a leading #", () => {
    expect(decodeShare("#" + encodeShare(custom, 1))?.seed).toBe(1);
  });
  it("a shared piece ignores the opener's own settings (missing keys are defaults)", () => {
    expect(decodeShare(encodeShare(DEFAULTS, 7))?.settings).toEqual(DEFAULTS);
  });
  it("opens legacy (pre-v1) links, without a seed", () => {
    const { palette: _p, customStops: _c, ageMode: _a, background: _b, blend: _bl, ...oldShape } = custom;
    const old = btoa(encodeURIComponent(JSON.stringify(oldShape))); // a v0.1–v0.2 hash had no palette keys
    expect(decodeShare(old)).toEqual({ settings: { ...custom, palette: "hue" }, seed: null, world: null });
  });
  it("v1 links (pre-palette) keep their original Hue colours; v2 links keep their palette", () => {
    const v1 = btoa(JSON.stringify({ v: 1, seed: 3, s: { hue: 200 } })).replace(/=+$/, "");
    expect(decodeShare(v1)?.settings.palette).toBe("hue");
    expect(decodeShare(encodeShare({ ...DEFAULTS, palette: "ember" }, 3))?.settings.palette).toBe("ember");
    expect(decodeShare(encodeShare({ ...DEFAULTS, palette: "neon" }, 3))?.settings.palette).toBe("neon");
  });
  it("sanitises hostile or broken payloads", () => {
    const evil = btoa(JSON.stringify({ v: 1, seed: -5, s: { hue: 9999, motion: "teleport", __proto__x: 1 } }));
    const d = decodeShare(evil)!;
    expect(d.settings.hue).toBe(360);
    expect(d.settings.motion).toBe(DEFAULTS.motion);
    expect(d.seed).toBeNull();
    expect(decodeShare("%%%")).toBeNull();
    expect(decodeShare("")).toBeNull();
    expect(decodeShare(btoa('"just a string"'))).toBeNull();
  });
  it("carries the world size, and rejects silly sizes", () => {
    expect(decodeShare(encodeShare(custom, 1, { width: 1440, height: 900 }))?.world).toEqual({ width: 1440, height: 900 });
    expect(decodeShare(encodeShare(custom, 1, { width: 10, height: 900 }))?.world).toBeNull();
    expect(decodeShare(encodeShare(custom, 1, { width: 1e6, height: 900 }))?.world).toBeNull();
  });
  it("builds a clean URL (no query, piece in hash)", () => {
    const url = new URL(buildShareUrl("https://example.com/app/?debug&seed=3#old", custom, 9));
    expect(url.origin + url.pathname).toBe("https://example.com/app/");
    expect(url.search).toBe("");
    expect(decodeShare(url.hash)?.seed).toBe(9);
  });
});
