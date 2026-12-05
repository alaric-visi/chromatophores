// Keyboard shortcuts: one table drives both the key handler and the "?" shortcuts sheet,
// so the two can never disagree.

export type CommandId =
  | "undo" | "redo" | "pause" | "clear" | "randomise" | "save" | "share" | "presets" | "panel" | "fullscreen" | "help"
  | "export" | "record" | "replay" | "brushEmit" | "brushAttract" | "brushRepel" | "brushErase" | "brushEmitters";

export interface Chord {
  key: string;      // KeyboardEvent.key, lower-cased ("z", " ", "?")
  mod?: boolean;    // ⌘ on Mac, Ctrl elsewhere (either is accepted on any platform)
  shift?: boolean;
  ctrl?: boolean;   // specifically Ctrl (for Ctrl+Y)
}

export interface Shortcut {
  id: CommandId;
  label: string;
  group: "Edit" | "Brush" | "Playback" | "Output" | "View";
  chords: Chord[];
}

export const SHORTCUTS: readonly Shortcut[] = [
  { id: "undo",       label: "Undo",                group: "Edit",     chords: [{ key: "z", mod: true }] },
  { id: "redo",       label: "Redo",                group: "Edit",     chords: [{ key: "z", mod: true, shift: true }, { key: "y", ctrl: true }] },
  { id: "clear",      label: "Clear (new piece)",   group: "Edit",     chords: [{ key: "c" }] },
  { id: "randomise",  label: "Randomise",           group: "Edit",     chords: [{ key: "r" }] },
  { id: "presets",    label: "Presets gallery",     group: "Edit",     chords: [{ key: "p" }] },
  { id: "brushEmit",  label: "Brush: emit",         group: "Brush",    chords: [{ key: "1" }] },
  { id: "brushAttract", label: "Brush: attract",    group: "Brush",    chords: [{ key: "2" }] },
  { id: "brushRepel", label: "Brush: repel",        group: "Brush",    chords: [{ key: "3" }] },
  { id: "brushErase", label: "Brush: erase",        group: "Brush",    chords: [{ key: "4" }] },
  { id: "brushEmitters", label: "Brush: place emitters (or Alt-click anywhere)", group: "Brush", chords: [{ key: "5" }] },
  { id: "pause",      label: "Pause / play",        group: "Playback", chords: [{ key: " " }] },
  { id: "replay",     label: "Replay from the start", group: "Playback", chords: [{ key: "home" }] },
  { id: "save",       label: "Save PNG",            group: "Output",   chords: [{ key: "s" }] },
  { id: "export",     label: "Export (hi-res PNG, video)", group: "Output", chords: [{ key: "e" }] },
  { id: "record",     label: "Start / stop recording video", group: "Output", chords: [{ key: "v" }] },
  { id: "share",      label: "Copy share link",     group: "Output",   chords: [{ key: "l" }] },
  { id: "panel",      label: "Show / hide panel",   group: "View",     chords: [{ key: "h" }] },
  { id: "fullscreen", label: "Fullscreen",          group: "View",     chords: [{ key: "f" }] },
  { id: "help",       label: "Keyboard shortcuts",  group: "View",     chords: [{ key: "?" }] },
];

export interface KeyLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

function matches(c: Chord, e: KeyLike): boolean {
  if (e.key.toLowerCase() !== c.key || e.altKey) return false;
  const mod = e.metaKey || e.ctrlKey;
  if (c.ctrl) return e.ctrlKey && !e.metaKey && !!c.shift === e.shiftKey;
  if (c.mod) return mod && !!c.shift === e.shiftKey;
  if (mod) return false;
  // "?" needs Shift on most layouts, so only enforce Shift for chords that ask for it
  return c.shift ? e.shiftKey : c.key === "?" || !e.shiftKey;
}

export function matchShortcut(e: KeyLike): CommandId | null {
  for (const s of SHORTCUTS) if (s.chords.some(c => matches(c, e))) return s.id;
  return null;
}

export const isMac = (): boolean =>
  typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform || navigator.userAgent);

/** Human-readable chord, e.g. "⌘⇧Z", "Ctrl+Shift+Z", "Space". */
export function formatChord(c: Chord, mac = isMac()): string {
  const key = c.key === " " ? "Space" : c.key === "home" ? "Home" : c.key.toUpperCase();
  const parts: string[] = [];
  if (c.ctrl) parts.push(mac ? "⌃" : "Ctrl");
  if (c.mod) parts.push(mac ? "⌘" : "Ctrl");
  if (c.shift) parts.push(mac ? "⇧" : "Shift");
  parts.push(key);
  return mac ? parts.join("") : parts.join("+");
}

/** First chord of a command, formatted (for tooltips). */
export function chordFor(id: CommandId, mac = isMac()): string {
  const s = SHORTCUTS.find(x => x.id === id);
  return s?.chords[0] ? formatChord(s.chords[0], mac) : "";
}
