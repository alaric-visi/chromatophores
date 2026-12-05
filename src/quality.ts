// Adaptive quality. Watches how long each frame's work takes and, when it's consistently over
// budget, steps down rendering cost; when there's plenty of headroom again, it steps back up.
//
// It only ever changes *how* things are drawn, never the simulation, so seeds, share links and
// replays stay exact on any machine.
//
// Steps, cheapest-to-try first:
//   1. Auto renderer: try WebGL for a couple of seconds and keep it only if it's measurably faster
//      on this machine (on a real GPU it usually is; under software rendering it isn't).
//   2. Render at 1× device pixels instead of 2× (a quarter of the pixels on high-DPI screens).
//   3. Skip glow halos.
import type { Renderer } from "./renderer";

export type RendererPref = "auto" | "canvas" | "webgl";

export interface QualityState {
  backend: "canvas" | "webgl";
  /** Any step-down in effect (shown as "performance mode"). */
  reduced: boolean;
}

const OVER_MS = 12;          // work per frame above this is "over budget" (16.7 ms frame, leave room)
const UNDER_MS = 5;          // below this is "plenty of headroom"
const ESCALATE_AFTER = 1500; // ms of sustained overload before stepping down
const RECOVER_AFTER = 6000;  // ms of sustained headroom before stepping back up
const TRIAL_MS = 2000;       // how long to try WebGL before judging it

export class QualityController {
  private ema = 0;
  private over = 0;
  private under = 0;
  private trial: { until: number; baseline: number } | null = null;
  private webglRejected = false;
  private now = 0;

  constructor(
    private readonly renderer: Renderer,
    private pref: RendererPref,
    private readonly onChange: (s: QualityState) => void,
    private readonly devicePixelRatio = () => window.devicePixelRatio || 1,
    private readonly resize: () => void = () => renderer.resize(),
  ) {
    this.applyPref();
  }

  get state(): QualityState {
    return { backend: this.renderer.backend, reduced: this.renderer.dprCap < 2 && this.devicePixelRatio() > 1 || !this.renderer.halos };
  }

  setPref(pref: RendererPref): void {
    this.pref = pref;
    this.trial = null;
    this.webglRejected = false;
    this.applyPref();
    this.onChange(this.state);
  }

  private applyPref(): void {
    this.renderer.setBackend(this.pref === "webgl" ? "webgl" : "canvas");
  }

  /** Report one frame: `workMs` = time spent simulating + drawing, `dt` = frame interval. */
  sample(workMs: number, dt: number): void {
    this.now += dt;
    this.ema = this.ema ? this.ema * 0.92 + workMs * 0.08 : workMs;

    if (this.trial) {
      if (this.now < this.trial.until) return;
      const better = this.ema < this.trial.baseline * 0.85;
      if (!better) { this.renderer.setBackend("canvas"); this.webglRejected = true; }
      this.trial = null;
      this.over = this.under = 0;
      this.onChange(this.state);
      return;
    }

    if (this.ema > OVER_MS) { this.over += dt; this.under = 0; }
    else if (this.ema < UNDER_MS) { this.under += dt; this.over = 0; }
    else { this.over = 0; this.under = 0; }

    if (this.over > ESCALATE_AFTER) { this.over = 0; this.stepDown(); }
    else if (this.under > RECOVER_AFTER) { this.under = 0; this.stepUp(); }
  }

  private stepDown(): void {
    const r = this.renderer;
    if (this.pref === "auto" && r.backend === "canvas" && !this.webglRejected) {
      if (r.setBackend("webgl") === "webgl") { this.trial = { until: this.now + TRIAL_MS, baseline: this.ema }; this.onChange(this.state); return; }
      this.webglRejected = true;
    }
    if (r.dprCap > 1 && this.devicePixelRatio() > 1) { r.dprCap = 1; this.resize(); }
    else if (r.halos) r.halos = false;
    else return;
    this.onChange(this.state);
  }

  private stepUp(): void {
    const r = this.renderer;
    if (!r.halos) r.halos = true;
    else if (r.dprCap < 2) { r.dprCap = 2; this.resize(); }
    else return;
    this.onChange(this.state);
  }
}
