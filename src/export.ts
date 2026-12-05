// Output: PNG (as shown), hi-res PNG (re-rendered from the seed), and video recording.
//
// Saving goes through one path for every file type. Downloads are blocked inside some embeds,
// so when a direct download isn't possible the file is shown in a dialog where the browser's own
// "Save image / Save video as…" works.
import type { Look } from "./controls";
import { Engine } from "./engine";
import type { ImageField } from "./imagefield";
import { MAX_PARTICLES } from "./particles";
import { drawParticles, paintBackground, trailFade, type Size } from "./renderer";
import type { Settings } from "./settings";
import type { ClaudeDownloads } from "./types/claude";

export interface SaveDeps {
  toast: (msg: string) => void;
  /** Show a file the user can save by hand (image or video). */
  showFallback: (url: string, kind: "image" | "video") => void;
}

let downloads: ClaudeDownloads | null = null;
/** Ask an embedding host (Claude) for download rights once, early, so they're ready when needed. */
export function initDownloads(): void {
  window.claude?.use("downloads").then(d => { downloads = d; }).catch(() => {});
}

/** Save a file by the best route available here. */
export function saveBlob(blob: Blob, filename: string, kind: "image" | "video", deps: SaveDeps): void {
  const url = URL.createObjectURL(blob);
  const fallback = () => deps.showFallback(url, kind);
  if (downloads) {
    downloads.save({ filename, data: blob })
      .then(() => deps.toast(`Saved ${filename}`))
      .catch((err: { code?: string } | undefined) => { if (err?.code !== "declined") fallback(); });
  } else if (window.claude) {
    fallback(); // embedded without download rights
  } else {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    deps.toast(`Saved ${filename}`);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

export const canvasToBlob = (c: HTMLCanvasElement) =>
  new Promise<Blob>((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error("Could not encode PNG"))), "image/png"));

// ---------- hi-res ----------

export interface RenderJob {
  settings: Settings;
  seed: number;
  world: Size;
  /** Simulated time to render up to (ms). */
  time: number;
  /** Output pixels per world pixel. */
  scale: number;
  look: Look;
  image: ImageField | null;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/** The largest side we'll render (most browsers cap canvases around 16k; memory is the real limit). */
export const MAX_RENDER_SIDE = 8192;

export function renderSize(world: Size, scale: number): { width: number; height: number; scale: number } {
  const s = Math.min(scale, MAX_RENDER_SIDE / Math.max(world.width, world.height));
  return { width: Math.round(world.width * s), height: Math.round(world.height * s), scale: s };
}

const nextFrame = () => new Promise<void>(r => requestAnimationFrame(() => r()));

/**
 * Re-render a piece from its seed at a higher resolution. Deterministic: same inputs → same image.
 * Runs in slices so the page stays responsive.
 */
export async function renderOffscreen(job: RenderJob): Promise<HTMLCanvasElement> {
  const S: Settings = { ...job.settings };
  const { width, height, scale } = renderSize(job.world, job.scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  const bg = job.look.bg ? hexToRgb(job.look.bg) : null;
  paintBackground(ctx, width, height, bg, 1);
  const engine = new Engine(S, job.world, job.seed, MAX_PARTICLES);
  engine.image = job.image;
  engine.restart(job.seed);
  const centre = { x: job.world.width / 2, y: job.world.height / 2 };
  const beforeStep = () => {
    if (S.trail < 100) paintBackground(ctx, width, height, bg, trailFade(S.trail));
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawParticles(ctx, engine.sim.particles, S, job.look.dark, centre);
  };
  while (engine.time < job.time - 1e-6) {
    if (job.signal?.aborted) throw new DOMException("Render cancelled", "AbortError");
    const until = performance.now() + 30;
    while (performance.now() < until && engine.time < job.time - 1e-6) {
      engine.advance(Math.min(250, job.time - engine.time), { beforeStep });
    }
    job.onProgress?.(engine.time / job.time);
    await nextFrame();
  }
  return canvas;
}

function hexToRgb(css: string): [number, number, number] {
  const c = document.createElement("canvas").getContext("2d");
  if (!c) return [0, 0, 0];
  c.fillStyle = css;
  c.fillRect(0, 0, 1, 1);
  const d = c.getImageData(0, 0, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!];
}

// ---------- video ----------

const VIDEO_TYPES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4;codecs=avc1", "video/mp4"];

/** The best video format this browser can record, or null if it can't record canvases at all. */
export function videoType(): string | null {
  if (typeof MediaRecorder === "undefined" || typeof HTMLCanvasElement.prototype.captureStream !== "function") return null;
  return VIDEO_TYPES.find(t => MediaRecorder.isTypeSupported(t)) ?? null;
}

export const MAX_RECORD_SECONDS = 60;

export class Recorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  readonly type: string;

  constructor(type: string) { this.type = type; }

  get active(): boolean { return !!this.rec && this.rec.state === "recording"; }
  get seconds(): number { return this.active ? (performance.now() - this.startedAt) / 1000 : 0; }
  get extension(): string { return this.type.startsWith("video/mp4") ? "mp4" : "webm"; }

  start(canvas: HTMLCanvasElement, fps = 60): void {
    const stream = canvas.captureStream(fps);
    this.chunks = [];
    this.rec = new MediaRecorder(stream, { mimeType: this.type, videoBitsPerSecond: 12_000_000 });
    this.rec.ondataavailable = e => { if (e.data.size) this.chunks.push(e.data); };
    this.rec.start(1000);
    this.startedAt = performance.now();
  }

  stop(): Promise<Blob> {
    const rec = this.rec;
    if (!rec) return Promise.reject(new Error("Not recording"));
    return new Promise(resolve => {
      rec.onstop = () => {
        rec.stream.getTracks().forEach(t => t.stop());
        resolve(new Blob(this.chunks, { type: this.type.split(";")[0] }));
        this.rec = null;
      };
      rec.stop();
    });
  }
}
