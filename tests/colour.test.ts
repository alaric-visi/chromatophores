import { describe, expect, it } from "vitest";
import { Gradient, PALETTE_LIST, hexToOklab, labToLch, luminance, normaliseHex, oklchToHex, parseHexList } from "../src/colour";
import type { Particle } from "../src/particles";
import { compositeFor, particleColours, paletteGradient } from "../src/renderer";
import { DEFAULTS, sanitize, withLegacyPalette, type Settings } from "../src/settings";

describe("OKLab", () => {
  it("matches reference values", () => {
    const [L, a, b] = hexToOklab("#ffffff");
    expect(L).toBeCloseTo(1, 3); expect(a).toBeCloseTo(0, 3); expect(b).toBeCloseTo(0, 3);
    expect(hexToOklab("#000000")[0]).toBeCloseTo(0, 6);
    // pure red in OKLab ≈ (0.628, 0.225, 0.126)
    const red = hexToOklab("#ff0000");
    expect(red[0]).toBeCloseTo(0.628, 2); expect(red[1]).toBeCloseTo(0.225, 2); expect(red[2]).toBeCloseTo(0.126, 2);
    expect(labToLch(red)[2]).toBeCloseTo(29.2, 0);
  });
  it("luminance and hex normalising", () => {
    expect(luminance("#fff")).toBeCloseTo(1, 6);
    expect(luminance("#000")).toBe(0);
    expect(normaliseHex("#ABC")).toBe("#aabbcc");
    expect(normaliseHex("nope")).toBeNull();
  });
});

describe("Gradient", () => {
  it("hits its stops exactly at the ends and in the middle", () => {
    const g = new Gradient(["#ff0000", "#00ff00", "#0000ff"]);
    expect(g.at(0)).toEqual(hexToOklab("#ff0000"));
    expect(g.at(0.5)).toEqual(hexToOklab("#00ff00"));
    const end = g.at(1), blue = hexToOklab("#0000ff");
    end.forEach((v, i) => expect(v).toBeCloseTo(blue[i]!, 4));
  });
  it("its CSS preview uses the same stops and OKLab interpolation", () => {
    expect(new Gradient(["#111111", "#eeeeee"]).css()).toBe("linear-gradient(90deg in oklab, #111111, #eeeeee)");
  });
  it("every curated palette has valid stops", () => {
    for (const p of PALETTE_LIST) for (const s of p.stops) expect(normaliseHex(s)).toBe(s);
  });
});

describe("oklchToHex", () => {
  it("round-trips in-gamut colours", () => {
    for (const hex of ["#1e88e5", "#ffb300", "#5e35b1", "#000000", "#ffffff"]) {
      const [L, C, H] = labToLch(hexToOklab(hex));
      expect(oklchToHex(L, C, H)).toBe(hex);
    }
  });
  it("brings out-of-gamut colours into range by reducing chroma", () => {
    expect(oklchToHex(0.7, 0.5, 150)).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("parseHexList", () => {
  it("reads comma lists, lines and coolors links", () => {
    expect(parseHexList("#f00, #00FF00")).toEqual(["#ff0000", "#00ff00"]);
    expect(parseHexList("#264653\n#2a9d8f\n#e9c46a")).toEqual(["#264653", "#2a9d8f", "#e9c46a"]);
    expect(parseHexList("https://coolors.co/264653-2a9d8f-e9c46a-f4a261")).toEqual(["#264653", "#2a9d8f", "#e9c46a", "#f4a261"]);
  });
  it("needs at least two colours and keeps at most eight", () => {
    expect(parseHexList("#123456")).toBeNull();
    expect(parseHexList(Array(12).fill("#abcdef").join(","))?.length).toBe(8);
  });
});

describe("settings: colour keys", () => {
  it("validates palette, stops, background, age and blend", () => {
    expect(sanitize({ palette: "neon", customStops: "#f00,#0f0", background: "#ABCDEF", ageMode: "fade", blend: "multiply" }))
      .toEqual({ palette: "neon", customStops: "#ff0000,#00ff00", background: "#abcdef", ageMode: "fade", blend: "multiply" });
    expect(sanitize({ palette: "nope", customStops: "#f00", background: "red", ageMode: "x", blend: "difference" })).toEqual({});
    expect(sanitize({ background: "transparent" }).background).toBe("transparent");
  });
  it("old settings without a palette keep the original Hue colours", () => {
    expect(withLegacyPalette({ hue: 10 }, { hue: 10 })).toEqual({ hue: 10, palette: "hue" });
    expect(withLegacyPalette({ palette: "neon" }, { palette: "neon" })).toEqual({ palette: "neon" });
  });
});

describe("particle colours", () => {
  const p = (age: number, extra: Partial<Particle> = {}): Particle => ({ x: 0, y: 0, life: 1000, age, h: 123.45, t: 0.5, r: 0, dir: 0, spin: 1, g: -1, ...extra });
  const S = (o: Partial<Settings>): Settings => ({ ...DEFAULTS, ...o });

  it("Hue palette + Bloom reproduces the v0.1 HSL colour exactly", () => {
    expect(particleColours(p(250), S({ palette: "hue", light: 50 }), null)[0]).toBe("hsl(123.5,25%,50%)");
    expect(particleColours(p(250), S({ palette: "hue" }), null)[1]).toBe("hsl(123.5,70%,50%)");
  });
  it("list palettes sample the gradient (a stop comes back as itself)", () => {
    const s = S({ palette: "ocean", ageMode: "steady" });
    expect(particleColours(p(500, { t: 0 }), s, paletteGradient(s))[0]).toBe("#1e88e5");
    expect(particleColours(p(500, { t: 0.5 }), s, paletteGradient(s))[0]).toBe("#00acc1");
  });
  it("age modes change the colour the right way", () => {
    const s = (ageMode: Settings["ageMode"]) => S({ palette: "ember", ageMode });
    const parse = (c: string) => labToLch(hexToOklab(c)) as unknown as number[];
    const g = paletteGradient(s("steady"));
    const young = (m: Settings["ageMode"]) => parse(particleColours(p(100), s(m), g)[0]);
    const old = (m: Settings["ageMode"]) => parse(particleColours(p(900), s(m), g)[0]);
    expect(old("saturate")[1]).toBeGreaterThan(young("saturate")[1]!);   // chroma grows
    expect(old("fade")[1]).toBeLessThan(young("fade")[1]!);              // chroma fades
    expect(old("darken")[0]).toBeLessThan(young("darken")[0]!);          // lightness drops
    expect(old("steady")).toEqual(young("steady"));
  });
  it("Hue shift rotates list palettes", () => {
    const a = S({ palette: "ember", ageMode: "steady", hue: 0 }), b = { ...a, hue: 90 };
    const h = (s: Settings) => labToLch(hexToOklab(particleColours(p(500), s, paletteGradient(s))[0]))[2];
    expect(Math.abs(((h(b) - h(a) + 540) % 360) - 180)).toBeGreaterThan(60); // rotated a long way (gamut fitting can bend it a little)
  });
});

describe("compositeFor", () => {
  it("auto keeps the original behaviour", () => {
    expect(compositeFor({ blend: "auto", glow: true }, true)).toBe("lighter");
    expect(compositeFor({ blend: "auto", glow: true }, false)).toBe("source-over");
    expect(compositeFor({ blend: "auto", glow: false }, true)).toBe("source-over");
  });
  it("explicit modes map to canvas operations", () => {
    expect(compositeFor({ blend: "multiply", glow: false }, false)).toBe("multiply");
    expect(compositeFor({ blend: "add", glow: false }, false)).toBe("lighter");
  });
});
