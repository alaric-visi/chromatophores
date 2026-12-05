// Performance harness. Open the app with `?bench` to run it instead of the normal UI.
//
//   ?bench=20000          particle count (default 6000)
//   &duration=5           seconds to measure (default 5, after a 1 s warm-up)
//   &shape=arc&glow=true  any setting can be overridden from the query string
//   &seed=1               fixed seed (default 1, so runs are comparable)
//
// Measures the CPU time of drawing and stepping per frame. Browsers draw to the GPU asynchronously,
// so these numbers capture the JavaScript + canvas-command cost, which is the current bottleneck.
// The result is shown on screen, logged to the console, and stored on `window.__benchResult`.
import { Engine } from "./engine";
import { Renderer } from "./renderer";
import { DEFAULTS, sanitize, type Settings } from "./settings";
import { watchTheme } from "./theme";

export interface BenchResult {
  particles: number;
  frames: number;
  seconds: number;
  fps: number;
  drawMs: { mean: number; p95: number };
  stepMs: { mean: number; p95: number };
  frameMs: { mean: number; p95: number };
  settings: Partial<Settings>;
  backend: string;
  userAgent: string;
}

declare global {
  interface Window { __benchResult?: BenchResult }
}

/** Parse setting overrides from query params (`speed=90`, `glow=true`, `shape=arc`). */
export function settingsFromParams(params: URLSearchParams): Partial<Settings> {
  const raw: Record<string, unknown> = {};
  for (const [k, v] of params) {
    if (!(k in DEFAULTS)) continue;
    const def = DEFAULTS[k as keyof Settings];
    raw[k] = typeof def === "number" ? Number(v) : typeof def === "boolean" ? v === "true" || v === "1" : v;
  }
  return sanitize(raw);
}

const stats = (xs: number[]) => {
  if (!xs.length) return { mean: 0, p95: 0 };
  const sorted = [...xs].sort((a, b) => a - b);
  const r = (n: number) => Math.round(n * 100) / 100;
  return { mean: r(xs.reduce((a, b) => a + b, 0) / xs.length), p95: r(sorted[Math.floor(sorted.length * 0.95)]!) };
};

export function runBench(canvas: HTMLCanvasElement, params: URLSearchParams): Promise<BenchResult> {
  const count = Math.max(1, Number(params.get("bench")) || 6000);
  const seconds = Math.max(1, Number(params.get("duration")) || 5);
  const overrides = settingsFromParams(params);
  const S: Settings = {
    ...DEFAULTS,
    // Long-lived, wrapping particles keep the count steady for the whole run.
    minLife: 15, maxLife: 15, wrap: true, spawnRate: 0.5, emitterCount: 1, trail: 100,
    ...overrides,
  };

  document.getElementById("panel")?.setAttribute("hidden", "");
  document.getElementById("showBtn")?.setAttribute("hidden", "");
  const out = document.getElementById("bench") as HTMLPreElement;
  out.hidden = false;
  out.textContent = `Benchmarking ${count.toLocaleString()} particles…`;

  const renderer = new Renderer(canvas);
  const backend = renderer.setBackend(params.get("renderer") === "webgl" ? "webgl" : "canvas");
  watchTheme(dark => { renderer.dark = dark; renderer.setBackground(getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#000"); });
  renderer.resize();
  const engine = new Engine(S, renderer.world, Number(params.get("seed") ?? 1) >>> 0, count + 100);
  engine.restart(engine.seed, count);

  const draws: number[] = [], steps: number[] = [], frames: number[] = [];
  const warmupMs = 1000;
  let start = 0, last = 0, drawAcc = 0;
  const draw = () => {
    const t0 = performance.now();
    renderer.draw(engine.sim.particles, S);
    drawAcc += performance.now() - t0;
  };

  return new Promise(resolve => {
    const frame = (now: number) => {
      if (!start) { start = last = now; }
      const realDt = now - last; // unclamped, for honest fps / frame-time stats
      const dt = Math.min(100, realDt);
      last = now;
      drawAcc = 0;
      const t0 = performance.now();
      engine.advance(dt, { beforeStep: draw, maxSteps: 4 });
      const total = performance.now() - t0;
      if (now - start > warmupMs) { draws.push(drawAcc); steps.push(total - drawAcc); frames.push(realDt); }

      if (now - start < warmupMs + seconds * 1000) { requestAnimationFrame(frame); return; }

      const measured = frames.reduce((a, b) => a + b, 0) / 1000;
      const result: BenchResult = {
        particles: engine.sim.count,
        frames: frames.length,
        seconds: Math.round(measured * 100) / 100,
        fps: Math.round(frames.length / measured),
        drawMs: stats(draws),
        stepMs: stats(steps),
        frameMs: stats(frames),
        settings: overrides,
        backend,
        userAgent: navigator.userAgent,
      };
      window.__benchResult = result;
      console.log("[bench]", JSON.stringify(result));
      out.textContent =
        `Chromatophores bench (${backend})\n` +
        `particles  ${result.particles.toLocaleString()}\n` +
        `fps        ${result.fps}  (${result.frames} frames / ${result.seconds}s)\n` +
        `draw ms    mean ${result.drawMs.mean}  p95 ${result.drawMs.p95}\n` +
        `step ms    mean ${result.stepMs.mean}  p95 ${result.stepMs.p95}\n` +
        `frame ms   mean ${result.frameMs.mean}  p95 ${result.frameMs.p95}` +
        (Object.keys(overrides).length ? `\nsettings   ${JSON.stringify(overrides)}` : "");
      resolve(result);
    };
    requestAnimationFrame(frame);
  });
}
