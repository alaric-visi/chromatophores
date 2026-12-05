// Deterministic simulation clock.
//
// Spawns and steps are events on a simulated timeline (spawn every 1000/spawnRate ms, step every
// 1000/speed ms). `advance(dt)` processes events in time order, so the result depends only on the
// seed, settings, viewport and total simulated time — not on how wall-clock time was sliced into
// frames. Same seed + same settings ⇒ same frames, on any machine and frame rate.
import { PALETTE_LIST } from "./colour";
import { parseEmitters, type Emitter } from "./emitters";
import type { ImageField } from "./imagefield";
import { ParticleSystem, MAX_PARTICLES, cellSize, type Force, type Particle, type Pointer, type World } from "./particles";
import { createRng, type Rng } from "./rng";
import type { Settings } from "./settings";

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/** Everything needed to resume the simulation exactly. */
export interface EngineState {
  emitterNext: number[];
  seed: number;
  rngState: number;
  time: number;
  hueEpoch: number;
  nextSpawn: number;
  nextStep: number;
  particles: Particle[];
}

export interface AdvanceOptions {
  /** Called just before each simulation step (the renderer stamps particles here). */
  beforeStep?: () => void;
  /**
   * Max steps to process in this call. When reached, simulated time stops at the last event,
   * so a slow device runs the piece in slow motion instead of skipping (keeps it deterministic).
   */
  maxSteps?: number;
}

const cloneParticles = (ps: readonly Particle[]): Particle[] => ps.map(p => ({ ...p }));

export class Engine {
  readonly rng: Rng;
  readonly sim: ParticleSystem;
  readonly pointer: Pointer = { x: 0, y: 0, inside: false, down: false };
  /** Brush attract/repel, set by the app while the pointer is held. Not part of the piece. */
  force: Force | null = null;
  /** Image for the "image" motion. */
  image: ImageField | null = null;
  private emitterList: Emitter[] = [];
  private emitterKey = "\u0000";
  /** Next spawn time (ms) per emitter. */
  private emitterNext: number[] = [];

  seed: number;
  /** Simulated time, ms since the piece started. */
  time = 0;
  private hueEpoch = 0;
  private nextSpawn = 0;
  private nextStep = 0;

  constructor(
    private readonly settings: Readonly<Settings>,
    private readonly viewport: Viewport,
    seed: number,
    maxParticles: number = MAX_PARTICLES,
  ) {
    this.seed = seed;
    this.rng = createRng(seed);
    this.sim = new ParticleSystem(settings, this.rng, maxParticles);
  }

  private get spawnEvery(): number { return 1000 / this.settings.spawnRate; }
  private get stepEvery(): number { return 1000 / this.settings.speed; }

  world(): World {
    const S = this.settings;
    return {
      width: this.viewport.width,
      height: this.viewport.height,
      time: this.time / 1000,
      baseHue: (((S.hue + ((this.time - this.hueEpoch) / 1000) * S.hueDrift) % 360) + 360) % 360,
      pointer: this.pointer,
      force: this.force,
      image: this.image,
    };
  }

  /** Re-read emitters from settings when they change; keep each surviving emitter's schedule. */
  private syncEmitters(): void {
    if (this.settings.emitters === this.emitterKey) return;
    this.emitterKey = this.settings.emitters;
    this.emitterList = parseEmitters(this.settings.emitters);
    this.emitterNext = this.emitterList.map((e, i) => Math.min(this.emitterNext[i] ?? Infinity, this.time + 1000 / e.rate));
  }

  get emitters(): readonly Emitter[] { this.syncEmitters(); return this.emitterList; }

  /** Start a fresh piece from `seed`: empty, t = 0, with an initial scatter of particles. */
  restart(seed: number = this.seed, initialBurst = this.settings.emitterCount * 4): void {
    this.seed = seed;
    this.rng.setState(seed);
    this.time = 0;
    this.hueEpoch = 0;
    this.sim.clear();
    this.nextSpawn = this.spawnEvery;
    this.nextStep = this.stepEvery;
    this.emitterKey = "\u0000";
    this.emitterNext = [];
    this.syncEmitters();
    if (initialBurst > 0) this.sim.spawn(this.world(), initialBurst);
  }

  /** Advance simulated time by `dtMs`. Returns the number of steps taken. */
  advance(dtMs: number, { beforeStep, maxSteps = Infinity }: AdvanceOptions = {}): number {
    const target = this.time + dtMs;
    let steps = 0;
    this.syncEmitters();
    for (;;) {
      // The earliest event wins; ties go spawn → emitters (in order) → step.
      let ei = -1, eNext = Infinity;
      for (let i = 0; i < this.emitterNext.length; i++) if (this.emitterNext[i]! < eNext) { eNext = this.emitterNext[i]!; ei = i; }
      const spawnFirst = this.nextSpawn <= this.nextStep && this.nextSpawn <= eNext;
      const emitFirst = !spawnFirst && eNext <= this.nextStep;
      const next = spawnFirst ? this.nextSpawn : emitFirst ? eNext : this.nextStep;
      if (next > target) break;
      if (emitFirst) {
        const e = this.emitterList[ei]!;
        this.time = next;
        const r = this.rng, jitter = cellSize(this.settings) * 1.5;
        const g = PALETTE_LIST.findIndex(p => p.id === e.palette);
        this.sim.spawn(this.world(), e.count, e.x + (r() - 0.5) * 2 * jitter, e.y + (r() - 0.5) * 2 * jitter, g);
        this.emitterNext[ei]! += 1000 / e.rate;
        continue;
      }
      if (spawnFirst) {
        this.time = next;
        this.sim.spawn(this.world(), this.settings.emitterCount);
        this.nextSpawn += this.spawnEvery;
      } else {
        if (steps >= maxSteps) return steps; // time dilation: resume from here next frame
        this.time = next;
        beforeStep?.();
        const stepEvery = this.stepEvery;
        this.sim.step(this.world(), stepEvery);
        this.nextStep += stepEvery;
        steps++;
      }
    }
    this.time = target;
    return steps;
  }

  /** Spawn `n` particles around (x, y) with a jitter of ± `radius` px (pointer painting). */
  paint(x: number, y: number, n: number, radius = 0): void {
    const r = this.rng;
    this.sim.spawn(this.world(), n, x + (r() - 0.5) * 2 * radius, y + (r() - 0.5) * 2 * radius);
  }

  /** Brush erase: remove particles within `radius` of (x, y). */
  erase(x: number, y: number, radius: number): number { return this.sim.erase(x, y, radius); }

  /** Call when hue is set directly, so hue drift restarts from the new value. */
  hueChanged(): void { this.hueEpoch = this.time; }

  /** Call when spawnRate / speed change, so a slow old interval doesn't delay the new one. */
  ratesChanged(): void {
    this.nextSpawn = Math.min(this.nextSpawn, this.time + this.spawnEvery);
    this.nextStep = Math.min(this.nextStep, this.time + this.stepEvery);
  }

  save(): EngineState {
    return {
      emitterNext: [...this.emitterNext],
      seed: this.seed,
      rngState: this.rng.getState(),
      time: this.time,
      hueEpoch: this.hueEpoch,
      nextSpawn: this.nextSpawn,
      nextStep: this.nextStep,
      particles: cloneParticles(this.sim.particles),
    };
  }

  load(s: EngineState): void {
    this.emitterKey = this.settings.emitters;
    this.emitterList = parseEmitters(this.settings.emitters);
    this.emitterNext = [...s.emitterNext];
    this.seed = s.seed;
    this.rng.setState(s.rngState);
    this.time = s.time;
    this.hueEpoch = s.hueEpoch;
    this.nextSpawn = s.nextSpawn;
    this.nextStep = s.nextStep;
    this.sim.clear();
    for (const p of s.particles) this.sim.particles.push({ ...p });
  }
}
