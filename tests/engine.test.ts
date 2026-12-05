import { describe, expect, it } from "vitest";
import { Engine } from "../src/engine";
import { DEFAULTS, MOTIONS, type Settings } from "../src/settings";

const viewport = { width: 640, height: 480 };
const make = (over: Partial<Settings> = {}, seed = 42) => {
  const S: Settings = { ...DEFAULTS, ...over };
  const e = new Engine(S, viewport, seed);
  e.restart(seed);
  return { e, S };
};
/** Advance in uneven, repeating chunk sizes (simulates jittery frame timing). */
const run = (e: Engine, totalMs: number, chunks: number[], beforeStep?: () => void) => {
  let done = 0, i = 0;
  while (done < totalMs) {
    const dt = Math.min(chunks[i++ % chunks.length]!, totalMs - done);
    e.advance(dt, { beforeStep });
    done += dt;
  }
};

describe("Engine determinism", () => {
  for (const motion of MOTIONS) {
    it(`same seed ⇒ same particles regardless of frame slicing (${motion})`, () => {
      const a = make({ motion, spawnRate: 7, speed: 45, hueDrift: 10 });
      const b = make({ motion, spawnRate: 7, speed: 45, hueDrift: 10 });
      run(a.e, 4000, [16.7]);
      run(b.e, 4000, [5, 33, 8.3, 100, 1]);
      expect(b.e.time).toBeCloseTo(a.e.time, 6);
      expect(b.e.sim.particles).toEqual(a.e.sim.particles);
    });
  }

  it("same seed ⇒ same sequence of draws", () => {
    const a = make(), b = make();
    const snapsA: string[] = [], snapsB: string[] = [];
    run(a.e, 2000, [16.7], () => snapsA.push(JSON.stringify(a.e.sim.particles)));
    run(b.e, 2000, [40, 7], () => snapsB.push(JSON.stringify(b.e.sim.particles)));
    expect(snapsB).toEqual(snapsA);
  });

  it("different seeds diverge", () => {
    const a = make({}, 1), b = make({}, 2);
    run(a.e, 1000, [16]); run(b.e, 1000, [16]);
    expect(b.e.sim.particles).not.toEqual(a.e.sim.particles);
  });

  it("restart replays the same piece", () => {
    const { e } = make();
    run(e, 1500, [16]);
    const first = JSON.stringify(e.sim.particles);
    e.restart();
    run(e, 1500, [25]);
    expect(JSON.stringify(e.sim.particles)).toBe(first);
  });

  it("the step cap slows time down rather than skipping, so the result is unchanged", () => {
    const a = make({ speed: 120 }), b = make({ speed: 120 });
    run(a.e, 2000, [16]);
    // b is capped at 1 step per call; keep feeding until it catches up to the same simulated time
    let guard = 0;
    while (b.e.time < a.e.time - 1e-9 && guard++ < 10000) b.e.advance(Math.min(16, a.e.time - b.e.time), { maxSteps: 1 });
    expect(b.e.time).toBeCloseTo(a.e.time, 6);
    expect(b.e.sim.particles).toEqual(a.e.sim.particles);
  });
});

describe("Engine save/load", () => {
  it("resumes exactly where it left off", () => {
    const { e } = make({ motion: "flow" });
    run(e, 1000, [16]);
    const saved = e.save();
    run(e, 1000, [16]);
    const expected = JSON.stringify(e.sim.particles);
    e.load(saved);
    run(e, 1000, [16]);
    expect(JSON.stringify(e.sim.particles)).toBe(expected);
  });
  it("saved state is detached from the live particles", () => {
    const { e } = make();
    const saved = e.save();
    const before = JSON.stringify(saved.particles);
    run(e, 500, [16]);
    expect(JSON.stringify(saved.particles)).toBe(before);
  });
});

describe("Engine timing", () => {
  it("spawns at spawnRate and steps at speed", () => {
    const { e } = make({ spawnRate: 10, emitterCount: 2, speed: 50, minLife: 15, maxLife: 15, wrap: true });
    const initial = e.sim.count;
    let steps = 0;
    for (let i = 0; i < 100; i++) steps += e.advance(10); // 1 s
    expect(steps).toBe(50);
    expect(e.sim.count - initial).toBe(20);
  });
  it("hue drift moves the base hue over simulated time", () => {
    const { e } = make({ hue: 100, hueDrift: 20 });
    e.advance(2000);
    expect(e.world().baseHue).toBeCloseTo(140, 6);
    e.hueChanged();
    expect(e.world().baseHue).toBeCloseTo(100, 6);
  });
});
