import { describe, expect, it, vi } from "vitest";
import { Store } from "../src/store";

describe("Store", () => {
  it("patches in place and keeps object identity", () => {
    const s = new Store({ a: 1, b: "x" });
    const ref = s.get();
    s.set({ a: 2 });
    expect(ref.a).toBe(2);
    expect(s.get()).toBe(ref);
  });
  it("notifies only with keys that actually changed, with the source", () => {
    const s = new Store({ a: 1, b: 2 });
    const fn = vi.fn();
    s.subscribe(fn);
    s.set({ a: 1, b: 3 }, "history");
    expect(fn).toHaveBeenCalledTimes(1);
    expect([...fn.mock.calls[0]![1]]).toEqual(["b"]);
    expect(fn.mock.calls[0]![2]).toBe("history");
  });
  it("does not notify for a no-op patch", () => {
    const s = new Store({ a: 1 });
    const fn = vi.fn();
    s.subscribe(fn);
    s.set({ a: 1 });
    expect(fn).not.toHaveBeenCalled();
  });
  it("unsubscribes", () => {
    const s = new Store({ a: 1 });
    const fn = vi.fn();
    const off = s.subscribe(fn);
    off();
    s.set({ a: 2 });
    expect(fn).not.toHaveBeenCalled();
  });
  it("snapshot is a detached copy", () => {
    const s = new Store({ a: 1 });
    const snap = s.snapshot();
    s.set({ a: 5 });
    expect(snap.a).toBe(1);
  });
});
