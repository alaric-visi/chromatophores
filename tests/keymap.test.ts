import { describe, expect, it } from "vitest";
import { SHORTCUTS, formatChord, matchShortcut, type KeyLike } from "../src/keymap";

const key = (k: string, mods: Partial<Omit<KeyLike, "key">> = {}): KeyLike =>
  ({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

describe("matchShortcut", () => {
  it("matches plain keys case-insensitively", () => {
    expect(matchShortcut(key("c"))).toBe("clear");
    expect(matchShortcut(key(" "))).toBe("pause");
    expect(matchShortcut(key("L"))).toBe("share"); // Caps Lock still works
    expect(matchShortcut(key("L", { shiftKey: true }))).toBe(null); // Shift+L is not "share"
  });
  it("handles undo/redo on both platforms", () => {
    expect(matchShortcut(key("z", { metaKey: true }))).toBe("undo");
    expect(matchShortcut(key("z", { ctrlKey: true }))).toBe("undo");
    expect(matchShortcut(key("Z", { metaKey: true, shiftKey: true }))).toBe("redo");
    expect(matchShortcut(key("y", { ctrlKey: true }))).toBe("redo");
    expect(matchShortcut(key("y", { metaKey: true }))).toBe(null);
  });
  it("does not fire plain shortcuts with modifiers held (keeps ⌘C, ⌘R etc. for the browser)", () => {
    expect(matchShortcut(key("c", { metaKey: true }))).toBe(null);
    expect(matchShortcut(key("r", { ctrlKey: true }))).toBe(null);
    expect(matchShortcut(key("s", { altKey: true }))).toBe(null);
  });
  it("opens help with ? (which needs Shift on most layouts)", () => {
    expect(matchShortcut(key("?", { shiftKey: true }))).toBe("help");
    expect(matchShortcut(key("?"))).toBe("help");
  });
  it("has no duplicate chords", () => {
    const seen = new Set<string>();
    for (const s of SHORTCUTS) for (const c of s.chords) {
      const id = JSON.stringify(c);
      expect(seen.has(id)).toBe(false);
      seen.add(id);
    }
  });
});

describe("formatChord", () => {
  it("formats for Mac and others", () => {
    expect(formatChord({ key: "z", mod: true, shift: true }, true)).toBe("⌘⇧Z");
    expect(formatChord({ key: "z", mod: true, shift: true }, false)).toBe("Ctrl+Shift+Z");
    expect(formatChord({ key: " " }, false)).toBe("Space");
  });
});
