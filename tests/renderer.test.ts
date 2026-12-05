import { describe, expect, it } from "vitest";
import { fitWorld } from "../src/renderer";

describe("fitWorld", () => {
  it("is identity when world = view", () => {
    expect(fitWorld({ width: 1200, height: 800 }, { width: 1200, height: 800 })).toEqual({ scale: 1, x: 0, y: 0 });
  });
  it("shrinks a larger world and centres it (letterbox)", () => {
    expect(fitWorld({ width: 800, height: 800 }, { width: 1600, height: 900 })).toEqual({ scale: 0.5, x: 0, y: 175 });
  });
  it("enlarges a smaller world and centres it (pillarbox)", () => {
    expect(fitWorld({ width: 2000, height: 1000 }, { width: 1000, height: 800 })).toEqual({ scale: 1.25, x: 375, y: 0 });
  });
  it("degenerate sizes fall back to identity", () => {
    expect(fitWorld({ width: 0, height: 0 }, { width: 10, height: 10 })).toEqual({ scale: 1, x: 0, y: 0 });
  });
});
