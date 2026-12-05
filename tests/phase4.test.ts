import { describe, expect, it } from "vitest";
import { Gradient, formatStops, hexToOklab, parseStops, resolvePositions } from "../src/colour";
import { formatEmitters, MAX_EMITTERS, parseEmitters, sanitizeEmitters } from "../src/emitters";
import { Engine } from "../src/engine";
import { renderSize } from "../src/export";
import { ImageField } from "../src/imagefield";
import { symmetryTransforms } from "../src/renderer";
import { DEFAULTS, sanitize, type Settings } from "../src/settings";

const world = { width: 640, height: 480 };
const engine = (o: Partial<Settings> = {}, seed = 7) => {
  const S: Settings = { ...DEFAULTS, ...o };
  const e = new Engine(S, world, seed);
  e.restart(seed, 0);
  return { e, S };
};
const run = (e: Engine, ms: number, chunk: number) => { for (let t = 0; t < ms; t += chunk) e.advance(Math.min(chunk, ms - t)); };

describe("emitters codec", () => {
  it("round-trips and validates", () => {
    const enc = "100:200:3:4:main|50:60:0.5:20:neon";
    expect(formatEmitters(parseEmitters(enc))).toBe(enc);
    expect(parseEmitters("1:2:99:0:bogus")[0]).toEqual({ x: 1, y: 2, rate: 10, count: 1, palette: "main" });
    expect(sanitizeEmitters("")).toBe("");
    expect(sanitizeEmitters("garbage")).toBeNull();
    expect(parseEmitters(Array(20).fill("1:1:1:1:main").join("|"))).toHaveLength(MAX_EMITTERS);
  });
  it("is a valid setting", () => {
    expect(sanitize({ emitters: "10:10:2:3:ocean" }).emitters).toBe("10:10:2:3:ocean");
    expect(sanitize({ emitters: "nonsense" }).emitters).toBeUndefined();
  });
});

describe("engine: emitters", () => {
  it("spawn at their rate, near their position, in their palette", () => {
    const { e } = engine({ emitters: "320:240:4:5:neon", spawnRate: 0.5, emitterCount: 1, minLife: 15, maxLife: 15, wrap: true, speed: 2 });
    run(e, 1000, 10);
    const fromEmitter = e.sim.particles.filter(p => p.g >= 0);
    expect(fromEmitter.length).toBe(20); // 4 bursts × 5
    // within the spawn jitter (±1.5 cells) plus the two steps they've taken since
    for (const p of fromEmitter.slice(0, 5)) expect(Math.hypot(p.x - 320, p.y - 240)).toBeLessThan(60);
  });
  it("are deterministic across frame slicings", () => {
    const S = { emitters: "100:100:3:2:main|500:300:1.5:6:reef", motion: "flock" as const };
    const a = engine(S), b = engine(S);
    run(a.e, 3000, 16.7); run(b.e, 3000, 41);
    expect(b.e.sim.particles).toEqual(a.e.sim.particles);
  });
  it("save/load keeps emitter schedules", () => {
    const { e } = engine({ emitters: "100:100:3:2:main" });
    run(e, 700, 16);
    const st = e.save();
    run(e, 1000, 16);
    const expected = JSON.stringify(e.sim.particles);
    e.load(st);
    run(e, 1000, 16);
    expect(JSON.stringify(e.sim.particles)).toBe(expected);
  });
});

describe("engine: brush", () => {
  it("erase removes particles within the radius only", () => {
    const { e } = engine();
    e.sim.spawn(e.world(), 10, 100, 100);
    e.sim.spawn(e.world(), 10, 400, 400);
    expect(e.erase(100, 100, 30)).toBe(10);
    expect(e.sim.count).toBe(10);
  });
  it("attract pulls particles in; repel pushes them out", () => {
    const dist = (sign: 1 | -1) => {
      const { e } = engine({ minLife: 15, maxLife: 15, spawnRate: 0.5, emitterCount: 1 });
      e.sim.spawn(e.world(), 200, 320, 240);
      for (const p of e.sim.particles) { p.x += 60; } // start off-centre, within the radius
      e.force = { x: 320, y: 240, radius: 200, sign };
      run(e, 1000, 16);
      return e.sim.particles.reduce((s, p) => s + Math.hypot(p.x - 320, p.y - 240), 0) / e.sim.count;
    };
    expect(dist(1)).toBeLessThan(40);
    expect(dist(-1)).toBeGreaterThan(120);
  });
});

describe("motions", () => {
  it("Lévy makes occasional long leaps", () => {
    const { e } = engine({ motion: "levy", minLife: 15, maxLife: 15, wrap: true });
    e.sim.spawn(e.world(), 300, 320, 240);
    let maxJump = 0;
    for (let i = 0; i < 20; i++) {
      const before = e.sim.particles.map(p => [p.x, p.y]);
      e.advance(1000 / 60 + 0.01);
      e.sim.particles.forEach((p, k) => { const [x, y] = before[k]!; maxJump = Math.max(maxJump, Math.hypot(p.x - x!, p.y - y!)); });
    }
    expect(maxJump).toBeGreaterThan(20 * 1.5); // ≥ 2 cells (cell = 10 px), well beyond a normal step
  });
  it("Flock makes neighbours share a heading", () => {
    const { e } = engine({ motion: "flock", minLife: 15, maxLife: 15, wrap: true });
    e.sim.spawn(e.world(), 400, 320, 240);
    run(e, 2000, 16);
    const counts = new Array(8).fill(0);
    for (const p of e.sim.particles) counts[p.dir]++;
    expect(Math.max(...counts) / e.sim.count).toBeGreaterThan(0.3); // far above the 1/8 of a random walk
  });
  it("Image follows contours; without an image it falls back to Flow", () => {
    // Vertical brightness ramp → horizontal contours
    const w = 20, h = 20, lum = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) lum[y * w + x] = y / (h - 1);
    const field = new ImageField(w, h, lum);
    const { e } = engine({ motion: "image", minLife: 15, maxLife: 15, wrap: true, spawnRate: 0.5, emitterCount: 1 });
    e.image = field;
    e.sim.spawn(e.world(), 200, 320, 240);
    const tracked = e.sim.particles.slice(0, 200);
    run(e, 1000, 16);
    const dy = tracked.reduce((s, p) => s + Math.abs(p.y - 240), 0) / tracked.length;
    const dx = tracked.reduce((s, p) => s + Math.abs(p.x - 320), 0) / tracked.length;
    expect(dx).toBeGreaterThan(dy * 3);
    const fallback = engine({ motion: "image" });
    expect(() => run(fallback.e, 500, 16)).not.toThrow();
  });
  it("image fields survive serialisation", () => {
    const f = new ImageField(3, 2, new Float32Array([0, 0.5, 1, 1, 0.5, 0]));
    const back = ImageField.deserialise(f.serialise())!;
    expect(back.w).toBe(3);
    expect(Array.from(back.lum).map(v => Math.round(v * 35))).toEqual([0, 18, 35, 35, 18, 0]);
    expect(ImageField.deserialise("nope")).toBeNull();
  });
});

describe("palette stop positions", () => {
  it("parse, resolve and format", () => {
    const s = parseStops("#ff0000,#00ff00@0.2,#0000ff")!;
    expect(resolvePositions(s)).toEqual([0, 0.2, 1]);
    expect(formatStops(s)).toBe("#ff0000,#00ff00@0.2,#0000ff");
    expect(formatStops(parseStops("#f00,#0f0,#00f")!)).toBe("#ff0000,#00ff00,#0000ff");
    expect(parseStops("#f00@2,#0f0")).toBeNull();
  });
  it("a moved stop moves the gradient", () => {
    const g = new Gradient(["#ff0000", "#00ff00@0.2", "#0000ff"]);
    expect(g.at(0.2)).toEqual(hexToOklab("#00ff00"));
    expect(g.css()).toContain("#00ff00 20%");
    expect(sanitize({ customStops: "#ff0000,#00ff00@0.2,#0000ff" }).customStops).toBe("#ff0000,#00ff00@0.2,#0000ff");
  });
});

describe("symmetry and hi-res sizing", () => {
  it("lists one transform per copy", () => {
    expect(symmetryTransforms({ symmetry: 1, mirror: false })).toHaveLength(1);
    expect(symmetryTransforms({ symmetry: 1, mirror: true })).toEqual([[0, false], [0, true]]);
    expect(symmetryTransforms({ symmetry: 6, mirror: true })).toHaveLength(12);
  });
  it("caps hi-res renders at 8192 px", () => {
    expect(renderSize({ width: 1000, height: 500 }, 4)).toEqual({ width: 4000, height: 2000, scale: 4 });
    expect(renderSize({ width: 3000, height: 2000 }, 4).width).toBe(8192);
  });
});
