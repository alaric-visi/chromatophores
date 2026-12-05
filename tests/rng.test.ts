import { describe, expect, it } from "vitest";
import { createRng, parseSeed } from "../src/rng";

describe("createRng", () => {
  it("is deterministic per seed", () => {
    const a = createRng(42), b = createRng(42), c = createRng(43);
    const seqA = Array.from({ length: 20 }, a);
    expect(Array.from({ length: 20 }, b)).toEqual(seqA);
    expect(Array.from({ length: 20 }, c)).not.toEqual(seqA);
  });
  it("stays in [0, 1)", () => {
    const r = createRng(7);
    for (let i = 0; i < 10000; i++) { const v = r(); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(1); }
  });
  it("can save and resume its state", () => {
    const r = createRng(9);
    r(); r();
    const st = r.getState();
    const next = [r(), r(), r()];
    r.setState(st);
    expect([r(), r(), r()]).toEqual(next);
  });
});

describe("parseSeed", () => {
  it("accepts non-negative integers only", () => {
    expect(parseSeed("42")).toBe(42);
    expect(parseSeed("0")).toBe(0);
    expect(parseSeed(null)).toBeNull();
    expect(parseSeed("")).toBeNull();
    expect(parseSeed("-1")).toBeNull();
    expect(parseSeed("1.5")).toBeNull();
    expect(parseSeed("abc")).toBeNull();
  });
});
