// Undo/redo over opaque snapshots. DOM-free: the host decides what a snapshot contains.
//
// Two kinds of entry:
//  - "light": settings only (slider drags, toggles). Cheap; kept in large numbers.
//  - "full":  settings + canvas pixels + simulation state (Clear, Randomise, Reset). Expensive
//             (a canvas copy can be several MB), so only the most recent few are kept.
//
// Undo captures the *current* state at the same weight as the entry being undone and pushes it on
// the redo stack, so redo always returns to exactly where you were.

export interface HistoryHost<Snap> {
  capture(full: boolean): Snap;
  restore(snap: Snap, full: boolean): void;
}

export interface HistoryEntry<Snap> {
  label: string;
  full: boolean;
  snap: Snap;
}

export interface RecordOptions {
  full?: boolean;
  /** Consecutive records with the same key within `coalesceMs` merge into one entry (e.g. a slider drag). */
  coalesceKey?: string;
}

export interface HistoryLimits {
  maxEntries: number;
  maxFull: number;
  coalesceMs: number;
}

export const DEFAULT_LIMITS: HistoryLimits = { maxEntries: 100, maxFull: 8, coalesceMs: 1000 };

export class History<Snap> {
  private undoStack: HistoryEntry<Snap>[] = [];
  private redoStack: HistoryEntry<Snap>[] = [];
  private lastKey: string | null = null;
  private lastAt = -Infinity;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly host: HistoryHost<Snap>,
    private readonly limits: HistoryLimits = DEFAULT_LIMITS,
    private readonly now: () => number = () => performance.now(),
  ) {}

  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }
  get undoLabel(): string | null { return this.undoStack.at(-1)?.label ?? null; }
  get redoLabel(): string | null { return this.redoStack.at(-1)?.label ?? null; }
  get size(): { undo: number; redo: number } { return { undo: this.undoStack.length, redo: this.redoStack.length }; }

  /** Call *before* applying a change: snapshots the state the change is about to replace. */
  record(label: string, { full = false, coalesceKey }: RecordOptions = {}): void {
    const t = this.now();
    if (!full && coalesceKey && coalesceKey === this.lastKey && t - this.lastAt < this.limits.coalesceMs) {
      this.lastAt = t; // extend the current gesture; keep its original "before" snapshot
      return;
    }
    this.undoStack.push({ label, full, snap: this.host.capture(full) });
    this.redoStack.length = 0;
    this.lastKey = full ? null : coalesceKey ?? null;
    this.lastAt = t;
    this.trim();
    this.emit();
  }

  /** Returns the label of the undone action, or null if there was nothing to undo. */
  undo(): string | null {
    return this.move(this.undoStack, this.redoStack);
  }

  redo(): string | null {
    return this.move(this.redoStack, this.undoStack);
  }

  /** Drop the most recent entry without restoring it (e.g. a stroke that turned out to be a gesture). */
  discardLast(): void {
    if (this.undoStack.pop()) { this.lastKey = null; this.emit(); }
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.lastKey = null;
    this.emit();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private move(from: HistoryEntry<Snap>[], to: HistoryEntry<Snap>[]): string | null {
    const entry = from.pop();
    if (!entry) return null;
    to.push({ label: entry.label, full: entry.full, snap: this.host.capture(entry.full) });
    this.host.restore(entry.snap, entry.full);
    this.lastKey = null; // never coalesce across an undo/redo
    this.emit();
    return entry.label;
  }

  /** Drop the oldest entries beyond the limits. Dropping an old full entry drops everything older too. */
  private trim(): void {
    const s = this.undoStack;
    let fullSeen = 0, cut = Math.max(0, s.length - this.limits.maxEntries);
    for (let i = s.length - 1; i >= cut; i--) {
      if (s[i]!.full && ++fullSeen > this.limits.maxFull) { cut = i + 1; break; }
    }
    if (cut > 0) s.splice(0, cut);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}
