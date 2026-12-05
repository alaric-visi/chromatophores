import { describe, expect, it } from "vitest";
import { DX, DY, ParticleSystem, angleToDir, snap, type World } from "../src/particles";
import { DEFAULTS, type Settings } from "../src/settings";

const world = (over: Partial<World> = {}): World => ({
  width: 400, height: 300, time: 0, baseHue: 0,
  pointer: { x: 0, y: 0, inside: false, down: false }, ...over,
});
const settings = (over: Partial<Settings> = {}): Settings => ({ ...DEFAULTS, ...over });

describe("helpers", () => {
  it("snap aligns to the grid", () => {
    expect(snap(14, 10)).toBe(10);
    expect(snap(16, 10)).toBe(20);
  });
  it("angleToDir maps screen angles to compass headings", () => {
    const dir = (dx: number, dy: number) => angleToDir(Math.atan2(dy, dx));
    expect(dir(0, -1)).toBe(0); // N
    expect(dir(1, 0)).toBe(2);  // E
    expect(dir(0, 1)).toBe(4);  // S
    expect(dir(-1, 0)).toBe(6); // W
    expect(dir(1, 1)).toBe(3);  // SE
  });
  it("direction tables agree with angleToDir", () => {
    for (let d = 0; d < 8; d++) expect(angleToDir(Math.atan2(DY[d]!, DX[d]!))).toBe(d);
  });
});

describe("ParticleSystem", () => {
  it("spawns on the grid with lifetimes in range", () => {
    const S = settings({ pixelSize: 6, gap: 4, minLife: 1, maxLife: 2 });
    const sys = new ParticleSystem(S);
    sys.spawn(world(), 50);
    expect(sys.count).toBe(50);
    for (const p of sys.particles) {
      expect(p.x % 10).toBe(0);
      expect(p.y % 10).toBe(0);
      expect(p.life).toBeGreaterThanOrEqual(1000);
      expect(p.life).toBeLessThanOrEqual(2000);
    }
  });
  it("tolerates min > max life", () => {
    const sys = new ParticleSystem(settings({ minLife: 5, maxLife: 1 }));
    sys.spawn(world(), 20);
    for (const p of sys.particles) expect(p.life).toBeGreaterThanOrEqual(1000);
  });
  it("evicts the oldest particles past the cap", () => {
    const sys = new ParticleSystem(settings(), Math.random, 10);
    sys.spawn(world(), 8, 0, 0);
    sys.spawn(world(), 5, 100, 100);
    expect(sys.count).toBe(10);
    expect(sys.particles.filter(p => p.x === 100).length).toBe(5);
  });
  it("removes particles that reach the end of life", () => {
    const sys = new ParticleSystem(settings({ minLife: 1, maxLife: 1 }));
    sys.spawn(world(), 30, 200, 150);
    sys.step(world(), 999);
    expect(sys.count).toBe(30);
    sys.step(world(), 1);
    expect(sys.count).toBe(0);
  });
  it("moves exactly one cell per step", () => {
    const S = settings({ pixelSize: 6, gap: 4, maxLife: 10, minLife: 10 });
    const sys = new ParticleSystem(S);
    sys.spawn(world(), 1, 200, 150);
    const p = sys.particles[0]!;
    sys.step(world(), 16);
    expect(Math.max(Math.abs(p.x - 200), Math.abs(p.y - 150))).toBe(10);
  });
  it("grid walk only moves orthogonally", () => {
    const sys = new ParticleSystem(settings({ motion: "walk4", minLife: 10, maxLife: 10 }));
    sys.spawn(world(), 100, 200, 150);
    sys.step(world(), 16);
    for (const p of sys.particles) expect(p.x === 200 || p.y === 150).toBe(true);
  });
  it("wraps around edges when enabled, culls when not", () => {
    const rng = () => 0; // walk8 → dir 0 (N); first spawn rng calls are irrelevant
    const wrap = new ParticleSystem(settings({ wrap: true, minLife: 10, maxLife: 10 }), rng);
    wrap.spawn(world(), 1, 100, 0);
    wrap.step(world(), 16);
    expect(wrap.particles[0]!.y).toBeGreaterThan(0);

    const cull = new ParticleSystem(settings({ wrap: false, minLife: 10, maxLife: 10 }), rng);
    cull.spawn(world(), 1, 100, 0);
    for (let i = 0; i < 6; i++) cull.step(world(), 16);
    expect(cull.count).toBe(0);
  });
  it("resnap realigns after a grid change", () => {
    const S = settings({ pixelSize: 6, gap: 4 });
    const sys = new ParticleSystem(S);
    sys.spawn(world(), 20);
    S.gap = 9; // cell 15
    sys.resnap();
    for (const p of sys.particles) expect(p.x % 15).toBe(0);
  });
});
