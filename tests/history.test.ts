import { describe, expect, it } from "vitest";
import { History } from "../src/history";

/** A toy host: state is a number plus a "canvas" string; light snapshots only keep the number. */
function setup(limits = { maxEntries: 100, maxFull: 8, coalesceMs: 1000 }) {
  const state = { n: 0, canvas: "blank" };
  let clock = 0;
  const h = new History<{ n: number; canvas?: string }>({
    capture: full => (full ? { n: state.n, canvas: state.canvas } : { n: state.n }),
    restore: (s, full) => { state.n = s.n; if (full) state.canvas = s.canvas!; },
  }, limits, () => clock);
  const edit = (n: number, key = "k") => { h.record("edit", { coalesceKey: key }); state.n = n; };
  const destroy = () => { h.record("Clear", { full: true }); state.canvas = "blank"; };
  return { h, state, edit, destroy, tick: (ms: number) => { clock += ms; } };
}

describe("History", () => {
  it("undoes and redoes a simple edit", () => {
    const { h, state, edit } = setup();
    edit(5);
    expect(h.undo()).toBe("edit");
    expect(state.n).toBe(0);
    expect(h.redo()).toBe("edit");
    expect(state.n).toBe(5);
  });

  it("coalesces a drag into one step, but not after a pause", () => {
    const { h, state, edit, tick } = setup();
    edit(1); tick(100); edit(2); tick(100); edit(3);
    tick(2000); edit(9);
    expect(h.size.undo).toBe(2);
    h.undo(); expect(state.n).toBe(3);
    h.undo(); expect(state.n).toBe(0);
  });

  it("does not coalesce different keys", () => {
    const { h, edit } = setup();
    edit(1, "a"); edit(2, "b");
    expect(h.size.undo).toBe(2);
  });

  it("undoing Clear restores the canvas, redo clears it again", () => {
    const { h, state, destroy } = setup();
    state.canvas = "painting";
    destroy();
    expect(state.canvas).toBe("blank");
    expect(h.undo()).toBe("Clear");
    expect(state.canvas).toBe("painting");
    h.redo();
    expect(state.canvas).toBe("blank");
  });

  it("a new edit clears the redo stack", () => {
    const { h, edit } = setup();
    edit(1); h.undo();
    expect(h.canRedo).toBe(true);
    edit(2);
    expect(h.canRedo).toBe(false);
  });

  it("returns null when there is nothing to undo or redo", () => {
    const { h } = setup();
    expect(h.undo()).toBeNull();
    expect(h.redo()).toBeNull();
  });

  it("caps the number of full snapshots, dropping everything older", () => {
    const { h, edit, destroy, tick } = setup({ maxEntries: 100, maxFull: 2, coalesceMs: 0 });
    edit(1); destroy(); tick(1); edit(2); destroy(); destroy(); tick(1); edit(3);
    // newest→oldest: edit3, Clear, Clear, edit2 | Clear, edit1 (third-oldest full + older dropped)
    expect(h.size.undo).toBe(4);
  });

  it("caps total entries", () => {
    const { h, edit, tick } = setup({ maxEntries: 5, maxFull: 2, coalesceMs: 0 });
    for (let i = 0; i < 20; i++) { tick(1); edit(i); }
    expect(h.size.undo).toBe(5);
  });
});
