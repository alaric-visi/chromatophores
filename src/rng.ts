// Seedable PRNG (mulberry32): fast, 32-bit state, good enough for visuals.
// Its whole state is one integer, so it can be snapshotted for undo and replay.

export interface Rng {
  (): number;
  /** Current internal state (save it to resume the exact sequence later). */
  getState(): number;
  setState(state: number): void;
}

export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  const next = (() => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  next.getState = () => a;
  next.setState = s => { a = s >>> 0; };
  return next;
}

/** A fresh seed for a new piece, in a short, human-friendly range. */
export const randomSeed = (): number => Math.floor(Math.random() * 1_000_000);

/** Parse a seed from user input (e.g. `?seed=42`); null if absent or invalid. */
export function parseSeed(v: string | null): number | null {
  if (v === null || v.trim() === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 0xffffffff ? n : null;
}
