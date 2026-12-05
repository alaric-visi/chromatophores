# Chromatophores

> **Zero-dependency generative pixel-walk painting engine** — deterministic seeded particle simulation, OKLab perceptual colour palettes, hybrid batched Canvas 2D + WebGL2 SDF rendering, timeline scrubbing, and single-file PWA distribution.

![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![Rendering](https://img.shields.io/badge/Renderer-Canvas%202D%20%2B%20WebGL2%20SDF-10B981)
![PWA](https://img.shields.io/badge/Build-Single--File%20%2B%20PWA-F59E0B)
![Tests](https://img.shields.io/badge/Tests-Vitest%20%2B%20Playwright-7C3AED)

![Chromatophores — Aurora preset in dark mode](docs/screenshots/hero-aurora.png)

Chromatophores is an interactive generative art studio built on an HTML `<canvas>`. Coloured pixels random-walk, flow, orbit, flock, leap (Lévy flight), or trace image contours across a discrete cell grid while leaving luminous or ink-like trails. Every piece is driven by a **deterministic event-driven simulation clock** and a seedable PRNG, so the same seed, world dimensions, and settings replay bit-for-bit identically across devices, frame rates, and high-resolution exports.

---

## Table of Contents

- [Visual Showcase](#visual-showcase)
- [Technical Architecture](#technical-architecture)
  - [Data Flow](#data-flow)
  - [Module Map](#module-map)
- [Core Subsystems](#core-subsystems)
  - [1. Deterministic Event-Driven Simulation Engine](#1-deterministic-event-driven-simulation-engine)
  - [2. Perceptual Colour Engine (OKLab / OKLCH)](#2-perceptual-colour-engine-oklab--oklch)
  - [3. Hybrid Batched Canvas 2D & WebGL2 SDF Renderer](#3-hybrid-batched-canvas-2d--webgl2-sdf-renderer)
  - [4. Adaptive Quality Controller](#4-adaptive-quality-controller)
  - [5. Observable Store, Dual-Tier Undo & Timeline Scrubbing](#5-observable-store-dual-tier-undo--timeline-scrubbing)
  - [6. Versioned Share-Link Codec & World Scaling](#6-versioned-share-link-codec--world-scaling)
  - [7. Export Pipeline & Single-File PWA Build](#7-export-pipeline--single-file-pwa-build)
- [Performance Benchmarks](#performance-benchmarks)
- [Creative Tools & Controls](#creative-tools--controls)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [URL Parameters & Debug API](#url-parameters--debug-api)
- [Getting Started & Development](#getting-started--development)
- [Testing & Verification](#testing--verification)
- [Release History](#release-history)

---

## Visual Showcase

| Advanced Mode — *Neon orbit* (Diamond Stroke + Add Blend) | Light Mode — *Ink on paper* (Multiply Blend on `#f4efe6`) |
| :---: | :---: |
| ![Neon orbit in Advanced mode](docs/screenshots/advanced-neon-orbit.png) | ![Ink on paper in Light mode](docs/screenshots/light-ink-paper.png) |

| Built-in Presets Gallery (12 Live-Rendered Seeded Thumbnails) | Mobile Responsive Bottom Sheet (*Tidepool*) |
| :---: | :---: |
| ![Presets gallery dialog](docs/screenshots/presets-gallery.png) | <img src="docs/screenshots/mobile-tidepool.png" alt="Mobile bottom sheet UI" width="260" /> |

---

## Technical Architecture

Chromatophores enforces a strict boundary between **pure deterministic simulation** (zero DOM references), **stateless/hybrid rendering**, and **reactive UI chrome**.

### Data Flow

```text
UI edit ──► handlers.change() ──► history.record("before") ──► store.set(patch)
                                                                      │
            ┌────────────────────────────┬────────────────────────────┤
            ▼                            ▼                            ▼
        UI sync                 engine side effects              localStorage
   (controls, preview,     (hue epoch, grid re-snap,        (chromatophores:settings,
    palette-coloured logo)   emitter schedule sync)          separate from UI prefs)

requestAnimationFrame ──► QualityController.sample(workMs, dt)
                      ──► Engine.advance(dt, { beforeStep: () => renderer.draw(), maxSteps: 4 })
                              └── discrete event loop: [spawn | emitter | draw → sim.step] × n
```

### Module Map

```text
index.html                  Minimal page shell (canvas, panel, timeline, toast, native <dialog>s)
vite.config.ts              Single-file bundle (vite-plugin-singlefile) + versioned SW generator
public/                     manifest.webmanifest, SVG & PNG icons (standard + maskable)
src/
├── main.ts                 Bootstrap: mounts app, or lazy-loads benchmark harness on ?bench
├── app.ts                  Controller: RAF loop, pointer/pen input, actions, window.chromatophores
├── store.ts                Observable in-place settings store with change notifications
├── settings.ts             Settings schema, defaults, slider bounds (RANGES), sanitisation
├── engine.ts               Deterministic event-queue clock & EngineState serialisation
├── rng.ts                  Seedable Mulberry32 PRNG with explicit getState() / setState()
├── particles.ts            Pure particle simulation (7 motion models, spawning, culling; no DOM)
├── renderer.ts             World→screen contain fit, backgrounds, blends, batched Canvas 2D path draw
├── gl-renderer.ts          WebGL2 instanced-quad SDF renderer composited onto the 2D trail buffer
├── quality.ts              Rendering-only adaptive quality controller (EMA budget + WebGL A/B trial)
├── colour.ts               OKLab/OKLCH transforms, gamut-fitting hex conversion, 12 palettes
├── emitters.ts             Placed emitter model + compact string codec persisted in Settings
├── emitter-markers.ts      Interactive on-canvas emitter handles (drag, keyboard nudge/delete)
├── imagefield.ts           160 px brightness & gradient field for Image contour movement
├── history.ts              Dual-tier undo/redo stack (light settings vs. full canvas + engine state)
├── share.ts                Versioned base64url URL-hash codec (v2, v1 & legacy compatible)
├── presets.ts              12 built-in seeded presets, user presets storage & validated JSON I/O
├── gallery.ts              Presets modal rendering live 6 s deterministic thumbnails per preset
├── controls.ts             Schema-driven panel: palette tiles, stop editor, Simple/Advanced, preview
├── ui.ts                   Panel chrome, action buttons, undoable toasts, dialogs, share banner
├── prefs.ts                UI preferences (mode, collapsed sections, sheet height, hint seen)
├── sheet.ts                Touch bottom-sheet controller for viewports < 640 px
├── overlays.ts             Pointer brush ring & first-run hint overlay
├── logo.ts                 5×5 pixel brand mark dynamically tinted from the active palette
├── keymap.ts               Single-source keyboard shortcut table (drives handler + ? modal)
├── theme.ts                System / embedding-host light & dark theme synchronisation
├── export.ts               PNG download, deterministic 2×/4× offscreen replay, MediaRecorder video
├── bench.ts                On-demand ?bench performance harness
├── sw-source.js            Offline-first service worker template (cache version stamped at build)
└── style.css               Design tokens, WCAG-AA contrast glass panel, responsive sheet layout
tests/                      Vitest unit suites (14 test files)
e2e/                        Playwright browser test suites (6 spec files)
scripts/bench.mjs           Headless / headed Chromium benchmark runner
```

---

## Core Subsystems

### 1. Deterministic Event-Driven Simulation Engine

`Engine.advance(dt)` (`src/engine.ts`) avoids variable-timestep integration drift by treating simulation updates as discrete events on a monotonic simulated timeline:

- **Scheduled events:** Global bursts fire every `1000 / spawnRate` ms, placed emitters fire on independent `1000 / emitter.rate` ms schedules, and particle movement steps fire every `1000 / speed` ms. Events are dequeued in strict chronological order.
- **Frame-rate independence:** Because event order depends only on `(seed, settings, worldSize, simulatedTime)`, advancing 10 seconds in 16 ms slices or 32 ms slices yields the exact same particle state and canvas hash.
- **Graceful overload:** When more than `MAX_STEPS_PER_FRAME = 4` steps are due in a single animation frame (or after tab switching, capped at `MAX_DT = 100` ms), simulated time halts at the last processed event. Slow devices run in smooth slow motion rather than dropping steps or breaking determinism.
- **PRNG (`src/rng.ts`):** Uses a 32-bit **Mulberry32** generator exposing `getState()` / `setState()` so full undo snapshots resume the exact random stream.
- **Particle model (`src/particles.ts`):** Grid-snapped (`cellSize = pixelSize + gap`) with up to `MAX_PARTICLES = 6000` active particles by default. Each particle stores its birth palette coordinate `t ∈ [0, 1]` and accumulated hue drift `r`, so changing palettes recolours live particles immediately without restarting.
- **Seven movement rules:**
  1. `walk` (8-way Moore neighbourhood random walk)
  2. `walk4` (4-way orthogonal grid walk)
  3. `flow` (smooth trigonometric pseudo-noise vector field `field(x, y, t)` quantised to 8 compass headings)
  4. `orbit` (persistent heading `dir` with per-particle `spin ∈ {-1, +1}` curvature)
  5. `levy` (random walk with heavy-tailed long-distance leaps)
  6. `flock` (local neighbourhood heading alignment & steering)
  7. `image` (gradient-following along contours of a downsampled 160 px luminance map stored in `ImageField`)

### 2. Perceptual Colour Engine (OKLab / OKLCH)

`src/colour.ts` implements Björn Ottosson's **OKLab** and **OKLCH** colour spaces in pure TypeScript:

- **Perceptually uniform interpolation:** All 12 curated palettes (`Ember`, `Ocean`, `Aurora`, `Violet`, `Gold`, `Prism`, `Moss`, `Sakura`, `Neon`, `Rust`, `Ink`, `Reef`) and user-defined custom palettes (2–8 positioned stops) interpolate in OKLab. Panel swatch tiles use CSS `in oklab` gradients from the exact same stops so previews match canvas output.
- **Gamut-preserving hex conversion:** `oklchToHex(L, C, H)` maps out-of-gamut colours back into sRGB using a 12-iteration binary search on chroma `C` while holding lightness `L` and hue `H` constant — avoiding the hue shifts caused by naive RGB channel clipping. Pre-converting to `#rrggbb` also avoids repeated CSS `oklch()` parsing inside tight Canvas draw loops.
- **Colour-with-age envelopes:** Over each particle's normalised lifetime `u = age / life`, an opacity envelope `√sin(π·u)` prevents harsh popping, while `ageMode` modulates colour via `Bloom`, `Fade`, `Shift` (+90° hue rotation), `Dim`, or `Hold`.
- **Background & contrast decoupling:** Canvas backgrounds (`theme`, `Paper`, `Mist`, `Slate`, `Navy`, `Black`, `transparent`, or arbitrary hex) are decoupled from the light/dark UI theme. Relative WCAG luminance (`luminance(hex) < 0.18`) automatically steers `Auto` blend mode and light-background halo multiplication.

### 3. Hybrid Batched Canvas 2D & WebGL2 SDF Renderer

Chromatophores supports two interchangeable rendering backends that share a single persistent 2D trail canvas:

- **Batched Canvas 2D (`src/renderer.ts`, default):** Instead of issuing `O(N)` `fillStyle`/`fill()` calls per step, particles are bucketed by cached colour string and quantised alpha level into shared `Path2D` / subpath batches. This cuts draw calls from tens of thousands to a few hundred per frame.
- **WebGL2 Instanced SDF Backend (`src/gl-renderer.ts`):** Renders all particles in a single instanced draw call (`gl.drawArraysInstanced`) using an offscreen WebGL2 context:
  - Per-instance attributes: `center (vec2)` and `colour (vec4)` packed into a reusable `Float32Array`.
  - Fragment shader evaluates exact **Signed Distance Functions (SDFs)** for `rect`, `arc`, `diamond`, and `cross` (both filled and stroked via `abs(d) - lineWidth * 0.5`), antialiased in device-pixel units (`clamp(0.5 - d / px, 0.0, 1.0)`) with premultiplied alpha.
  - The WebGL2 layer is composited onto the main 2D canvas using the active `globalCompositeOperation` (`source-over`, `lighter`, `screen`, `multiply`). Trails, erasing, undo image captures, PNG/video export, and symmetry therefore behave identically across both backends.
  - Automated tests verify visual parity between Canvas 2D and WebGL2 (**mean channel difference < 3/255**).
- **Symmetry:** 1–8-fold rotational symmetry plus optional horizontal mirroring is applied at draw time (`symmetryTransforms`), keeping particle trails continuous.

### 4. Adaptive Quality Controller

`QualityController` (`src/quality.ts`) monitors an exponential moving average (`α = 0.08`) of per-frame CPU work time (`simulate + draw`) against a 12 ms over-budget threshold and 5 ms recovery threshold:

1. **Step 1 (`Auto` mode only):** After 1.5 s of sustained overload, runs a 2-second **WebGL2 trial**. WebGL2 is kept only if `ema < baseline * 0.85` on the user's actual hardware (preventing regressions on software-rasterised GPUs).
2. **Step 2:** Caps backing-store resolution to `1×` DPR instead of `2×` (75% fewer shaded pixels on Retina/HiDPI displays).
3. **Step 3:** Disables glow halos.

When frame work stays below 5 ms for 6 s, quality steps back up automatically. Because adaptive quality never alters `Engine` or `ParticleSystem`, seeds and share links remain deterministic. It is automatically disabled when `?debug` is active.

### 5. Observable Store, Dual-Tier Undo & Timeline Scrubbing

- **Store (`src/store.ts`):** Patches `Settings` in place and broadcasts changes to UI sync, engine side effects, and debounced `localStorage` persistence (`chromatophores:settings`). UI preferences (`chromatophores:ui`) are stored separately so panel layout never pollutes share links or undo history.
- **Dual-tier undo/redo (`src/history.ts`):**
  - *Light snapshots* store `Settings` only. Repeated edits to the same control within 1 s coalesce into a single undo entry (so dragging a slider undoes in one step).
  - *Full snapshots* (Clear, Randomise, Reset, Brush strokes, Preset loads, Timeline seeks) capture `Settings`, complete `EngineState` (all particles, RNG state, event timers), and an offscreen copy of the 2D canvas bitmap.
  - Bounded to **100 total entries** and **8 full canvas snapshots** to cap memory usage.
- **Timeline scrubber:** Tracks current simulated time and high-water mark. Scrubbing backward deterministically replays from `t = 0` using the piece's seed (notifying the user if hand-painting or mid-piece edits caused divergence). Each seek is itself an undoable step.

### 6. Versioned Share-Link Codec & World Scaling

- **Compact URL hash (`src/share.ts`):** Encodes `{ v: 2, seed, w, h, s: diffFromDefaults(settings) }` as URL-safe base64 (`~60–120` chars) in `location.hash`, stripping any `?` query parameters so debug flags never leak. Backward-compatible with v1 (`v0.3–v0.4`) and legacy pre-v1 links.
- **Non-destructive preview banner:** Opening a shared link displays a banner offering **Keep these settings** or **Restore mine** without overwriting local preferences until the user decides.
- **Resolution-independent worlds (`fitWorld`):** Every piece simulates in a fixed world coordinate space (`w × h`) captured at creation time and stored in share links. The renderer scales and centres that world (`contain` fit) inside any viewport, so a shared piece replays identically on a 390 px phone or a 4K monitor, and resizing the browser rescales rather than cropping.

### 7. Export Pipeline & Single-File PWA Build

- **Exports (`src/export.ts`):**
  - **PNG (`S`):** Instant snapshot of the current canvas (`chromatophores-<seed>-<timestamp>.png`, preserving alpha when background is `Transparent`).
  - **Hi-Res PNG 2× / 4× (`E`):** Deterministically replays the piece offscreen from its seed up to `8192 × 8192` px with live progress feedback.
  - **Video Recording (`V`):** Captures the live canvas stream via `MediaRecorder` (WebM or Safari MP4) for up to 60 s.
- **Build (`vite.config.ts`):** Uses `vite-plugin-singlefile` to inline all JS and CSS into a single portable `dist/index.html` (~122 kB, ~41 kB gzipped) that works directly from `file://`, alongside a build-versioned service worker (`dist/sw.js`), `manifest.webmanifest`, and icons for offline-capable PWA installation over HTTP(S).

---

## Performance Benchmarks

Measured in headless Chromium on a CPU-only machine comparing unbatched vs. batched Canvas 2D rendering:

| Active Particles | Before Batching | After Batching (Canvas 2D) |
| ---: | ---: | ---: |
| 6,000 | 4.2 ms · 60 fps | **1.9 ms · 60 fps** |
| 20,000 | 97.0 ms · 9 fps | **5.2 ms · 58 fps** |
| 50,000 | 257.0 ms · 4 fps | **50.0 ms · 7 fps** |

Run benchmarks locally (including GPU-accelerated headed comparisons between Canvas 2D and WebGL2):

```bash
npm run bench                                              # default 1k / 6k / 20k / 50k (headless)
npm run bench -- --headed 6000 20000 50000                 # real GPU window (Canvas 2D)
BENCH_QUERY="renderer=webgl" npm run bench -- --headed 6000 20000 50000
BENCH_QUERY="shape=arc&glow=true" npm run bench -- 6000 20000
```

Set `CHROMIUM_PATH` to point the benchmark runner at an existing Chrome/Chromium binary instead of Playwright's bundled browser.

---

## Creative Tools & Controls

- **Simple / Advanced panel:** New visitors start in **Simple** mode (palette, hue shift, background, movement, speed, symmetry, trail, glow, mirror, pixel shape/style/size, brush). **Advanced** reveals hue drift, lightness, opacity, colour-with-age, blend mode, emission rates, two-handle lifetime range, wrap edges, follow cursor, line width, gap, brush density, and drawing backend selection.
- **Precision slider interactions:** Double-click any slider label to reset to default; click any numeric readout to type an exact value (`Enter` to apply, `Esc` to cancel). Slider tracks dynamically preview hue spectra, palette lightness, and opacity.
- **Five brush modes (keys `1`–`5`):**
  - `1` **Emit** — paint new particles (pen pressure scales density)
  - `2` **Pull** — attract nearby particles while held
  - `3` **Push** — repel nearby particles while held
  - `4` **Erase** — remove particles and paint across all symmetry copies
  - `5` **Place** — place up to 12 autonomous emitters (`Alt-click` in any mode also places one; drag or use arrow keys / `Shift`+arrows to nudge; `Delete` to remove)
- **Custom palettes (`+` tile):** 2–8 draggable gradient stops (keyboard-accessible with `←`/`→`), colour pickers, and **Paste…** support for hex lists or `coolors.co` URLs.
- **Mobile & touch UX:** Below 640 px width, the side panel converts to a draggable 3-detent bottom sheet (`peek` / `half` / `full`) with ≥ 40 px touch targets and **two-finger tap to undo**.

---

## Keyboard Shortcuts

Press `?` in the app to open the live shortcuts sheet (generated directly from `src/keymap.ts`).

| Shortcut | Action |
| --- | --- |
| `⌘Z` / `Ctrl+Z` | Undo |
| `⇧⌘Z` / `Ctrl+Shift+Z` / `Ctrl+Y` | Redo |
| `Space` | Play / Pause |
| `C` · `R` · `P` | Clear (new seed) · Randomise · Presets gallery |
| `1` – `5` | Brush mode: Emit · Pull · Push · Erase · Place emitter |
| `S` · `E` · `V` · `L` | Save PNG · Export dialog (2×/4×) · Record video · Copy share link |
| `Home` | Replay current piece from `t = 0` |
| `H` · `F` · `?` | Toggle panel · Fullscreen · Shortcuts dialog |
| `Esc` | Close active dialog |

---

## URL Parameters & Debug API

| Parameter | Behaviour |
| --- | --- |
| `?seed=1234` | Start with a specific 32-bit seed |
| `?paused` | Launch paused at `t = 0` |
| `?renderer=webgl` / `canvas` | Force a specific rendering backend for the session |
| `?nosw` | Skip service worker registration |
| `?bench=20000&duration=5` | Run the in-app benchmark harness (accepts setting overrides, e.g. `&shape=arc`) |
| `?debug` | Disables adaptive quality and exposes `window.chromatophores` |
| `#<base64url>` | Load a shared piece (settings + seed + world dimensions) |

When `?debug` is present, `window.chromatophores` exposes:

```ts
interface DebugHandle {
  store: Store<Settings>;
  engine: Engine;
  history: History<Snapshot>;
  renderer: Renderer;
  advance(ms: number, chunk?: number): void; // deterministic stepped advance + draw
  seek(ms: number): Promise<void>;           // jump to any point on the timeline
  canvasHash(): string;                      // FNV-1a hash of canvas pixel buffer
  readonly paused: boolean;
  setPaused(p: boolean): void;
}
```

---

## Getting Started & Development

**Prerequisites:** Node.js `^20.19.0` or `>=22.12.0` (required by Vite 8 / Rolldown).

```bash
git clone https://github.com/alaric-visi/chromatophores.git
cd chromatophores
npm install
npx playwright install chromium   # once, for E2E tests and benchmarks

npm run dev                       # Vite dev server with HMR
npm run build                     # typecheck + production single-file & PWA build → dist/
npm run preview                   # serve dist/ locally (http://localhost:4173)
```

---

## Testing & Verification

| Command | Scope |
| --- | --- |
| `npm run typecheck` | Strict `tsc --noEmit` across `src/`, `tests/`, `e2e/`, and `scripts/` |
| `npm test` | Vitest unit suite: OKLab/OKLCH colour maths, Mulberry32 RNG, deterministic engine clock, particle rules, dual-tier undo history, share codec, presets validation, keymap, adaptive quality, renderer parity |
| `npm run e2e` | Production build + Playwright browser tests across light/dark modes, share round-trips, panel interactions, and mobile bottom-sheet/touch gestures |
| `npm run bench` | Builds and benchmarks 1k / 6k / 20k / 50k particles |
| `npm run check` | Runs `typecheck` → `test` → `e2e` |

---

## Release History

- **v1.0 — Fast & Installable:** Batched Canvas 2D rendering (20k particles: 9 → 58 fps), WebGL2 instanced SDF backend with Canvas 2D pixel-parity verification, rendering-only adaptive quality controller, deterministic timeline scrubber, and installable offline PWA alongside the single-file bundle.
- **v0.6 — Create:** 5 brush modes with pen pressure & undoable strokes, up to 12 placed emitters, 1–8-fold symmetry & mirror, Lévy / Flock / Image contour movements, draggable custom palette stops, and hi-res 2×/4× offscreen PNG + video export.
- **v0.5 — Look:** OKLab/OKLCH colour engine, 12 curated palettes, custom palette editor with Coolors/hex paste, colour-with-age modes, theme-independent backgrounds (incl. transparent), blend modes, live pixel preview, and presets gallery with deterministic rendered thumbnails.
- **v0.4 — Simple:** Simple/Advanced modes, collapsible sections, two-handle lifetime slider, double-click reset & click-to-type values, brush ring, mobile bottom sheet with two-finger-tap undo, WCAG-AA contrast, and resolution-independent world scaling.
- **v0.3 — Sharing:** Versioned base64url share links with Keep/Restore banner, unified `?` shortcuts modal, undoable toasts, and native `<dialog>` modals.
- **v0.2 — Deterministic Core:** Renamed from *Pixel Drift*; introduced observable store, dual-tier undo/redo, deterministic event-queue engine, Playwright E2E suite, and benchmark harness.
- **v0.1 — TypeScript Port:** Modular TypeScript port of the original single-file canvas toy.

See [ROADMAP.md](ROADMAP.md) for future plans.
