// A tiny observable store. The state object's identity never changes (it is patched in place),
// so hot-path readers such as the simulation can hold a reference and always see current values.
// All writes go through `set`, so subscribers (UI, persistence, history, engine) see every change.

export type ChangeSource = "user" | "history" | "system";

export type Listener<T> = (state: Readonly<T>, changed: ReadonlySet<keyof T>, source: ChangeSource) => void;

export class Store<T extends object> {
  private readonly state: T;
  private readonly listeners = new Set<Listener<T>>();

  constructor(initial: T) {
    this.state = { ...initial };
  }

  /** The live state. Read-only by type: write through `set`. */
  get(): Readonly<T> {
    return this.state;
  }

  /** Apply a patch. Listeners are told only if at least one value actually changed. */
  set(patch: Partial<T>, source: ChangeSource = "user"): ReadonlySet<keyof T> {
    const changed = new Set<keyof T>();
    for (const key of Object.keys(patch) as (keyof T)[]) {
      const v = patch[key];
      if (v !== undefined && !Object.is(this.state[key], v)) {
        this.state[key] = v as T[keyof T];
        changed.add(key);
      }
    }
    if (changed.size) for (const fn of this.listeners) fn(this.state, changed, source);
    return changed;
  }

  /** A shallow copy of the current state. */
  snapshot(): T {
    return { ...this.state };
  }

  subscribe(fn: Listener<T>): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
