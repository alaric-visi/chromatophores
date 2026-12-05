# Chromatophores: Improvement Roadmap

Five phases, ordered so each one unlocks the next. Sizes are relative (S ≈ an evening, M ≈ a few days, L ≈ a week or more). Each phase ends with "done when" checks, so you know when it's finished.

---

## What v0.1 got wrong (the problems this plan targets)

*Items fixed in Phase 1 are struck through.*

**Usability**
- ~~Clear, Randomise and Reset are instant, single-key (C, R) and can't be undone. One stray keypress wipes a painting.~~ Now undoable (Phase 1). Single-key shortcuts remain until Phase 2.
- ~~All 20 controls show at once. A first-time visitor can't tell which three matter.~~ Fixed in v0.4.
- ~~"Life min" and "Life max" are two sliders that can cross each other (min > max). The code silently swaps them.~~ Fixed in v0.4.
- ~~There's no way to share a creation. `encodeSettings` exists, but nothing writes the URL hash.~~ Share links with seed (v0.3).
- ~~On a phone, the 268 px panel covers most of the canvas, and the 16 px-high sliders are hard to hit.~~ Fixed in v0.4.
- ~~Painting isn't discoverable: no brush cursor and no first-run hint beyond small text at the bottom of the panel.~~ Fixed in v0.4.

**Visual design**
- ~~Palettes are just `hue ± range`, so the swatch gradients don't match what gets drawn (e.g. "Ocean" shows teal-green but draws 170–230°).~~ Fixed in v0.5.
- ~~Saturation always ramps from 0 → 100% with age, so newborn pixels are grey. That's a strong look, but it's hard-wired.~~ Fixed in v0.5.
- ~~The background is tied to the UI theme. You can't paint on cream or navy without switching your OS to dark mode.~~ Fixed in v0.5.
- ~~Sliders are browser defaults. The hue slider doesn't show hues, and lightness doesn't show a gradient.~~ Fixed in v0.5.
- ~~Glow only really works in dark mode.~~ Fixed in v0.5.

**Technical limits**
- Every particle allocates an `hsl()` string and does its own `beginPath`/`stroke`. That's why the cap is 6,000 particles.
- ~~`Math.random` is used throughout, so no piece can be reproduced.~~ Seeded and deterministic (Phase 1).

---

## Phase 1 · Foundations ✅ done (v0.2)

*Goal: make the next phases cheap and safe.*

| Item | Status | What shipped |
| --- | --- | --- |
| Observable settings store | ✅ | `src/store.ts`. The UI only *reads* the store and sends edits through one `change()` path. Engine side effects and persistence subscribe to it. |
| History (undo/redo) | ✅ | `src/history.ts`. Light (settings) and full (settings + canvas + engine) snapshots. Slider drags merge into one step. ⌘/Ctrl-Z, ⇧⌘Z / Ctrl-Y, and Undo/Redo buttons with tooltips naming the action. |
| Seeded RNG | ✅ | `src/rng.ts` (mulberry32 with save/restore state) plus `src/engine.ts`, an event-timeline clock, so output doesn't depend on frame rate. `?seed=` URL param. Seed shown in the stats tooltip and PNG file name. |
| Browser smoke tests in CI | ✅ | `e2e/smoke.spec.ts`: 7 tests × light/dark. Load and paint, operate every control, persistence, pixel-exact undo of Clear, slider-drag undo, cross-timing determinism, bench. Runs in `.github/workflows/ci.yml`. |
| Perf harness | ✅ | `?bench=N` mode (`src/bench.ts`) plus `npm run bench` (table output). CI writes the table into the run summary. |

**Done-when checks:** all met. Every settings change goes through the store. Undo restores a cleared canvas pixel-for-pixel (tested). The same seed gives identical canvas hashes at different frame slicings (tested in unit and browser tests). CI is configured, but it only runs once the project is pushed to GitHub.

### Baseline performance (for Phase 5)

Headless Chromium (software rendering), default settings, 1280×800:

| Particles | fps | draw ms (mean / p95) | step ms (mean) | frame budget used |
| --- | --- | --- | --- | --- |
| 1,000 | 60 | 1.8 / 3.1 | 0.05 | 11% |
| 6,000 | 58 | 7.0 / 11.8 | 0.13 | 43% |
| 20,000 | 6 | 135 / 194 | 2.0 | 823% |
| 50,000 | 2 | 635 / 752 | 6.6 | 3,844% |

**What this tells us:** drawing is over 98% of frame cost, and the simulation is nearly free (6.6 ms for 50k particles). Draw time also grows much faster than particle count between 6k and 20k. That points to per-particle canvas calls and `hsl()` string allocation, which is exactly what Phase 5's batch drawing targets. Re-run `npm run bench -- --headed` on your own machine for numbers with a real GPU.

---

## Phase 2 · Usability ✅ done (v0.3 + v0.4)

*Goal: a first-time visitor paints something good in under 10 seconds, and nothing they do is lost by accident.*

| Area | What shipped |
| --- | --- |
| Safer actions | Undo for Clear / Randomise / Reset (v0.2), Undo button in toasts, `?` shortcuts sheet (v0.3). Shift+C / Shift+R were dropped: with undo everywhere, single keys are fine. |
| Progressive disclosure | Simple / Advanced modes (Simple fits without scrolling). Collapsible sections that stay as you left them. Double-click a label to reset. Click a value to type it. One two-handle Lifetime slider. |
| Sharing | Share links with seed, Keep / Restore banner, clipboard fallback dialog, system share sheet on touch (v0.3). **Size-independent pieces** (v0.4): each piece has a fixed world that's scaled to fit the window, so links replay identically on any screen. |
| Discoverability | Brush ring showing where and how widely paint lands. First-run "drag to paint" hint, dismissed after the first stroke. |
| Mobile and touch | Bottom sheet below 640 px (peek / half / full; tap the handle or drag the header; remembered). Targets ≥ 40 px on coarse pointers. Two-finger tap = undo. |
| Accessibility | Native `<dialog>`s (v0.3). Panel opacity and muted text tuned for ≥ 4.5:1 contrast even over a pure black or white painting (light: 5.35:1, dark: 5.27:1). Solid panel under `prefers-reduced-transparency`. Radio-group arrow keys on segmented controls. |

**Done-when checks:**
- *No action loses work without an undo:* met.
- *Lighthouse accessibility score ≥ 95 on mobile:* not measured yet (Lighthouse couldn't be run in the build session). Run `npx lighthouse <url> --only-categories=accessibility --preset=desktop` and the mobile equivalent.
- *Five people paint and share without help:* that needs real people. Worth doing before Phase 3, because what confuses them should shape the visual work.

**Carried into Phase 3:** custom-styled single sliders (thumb size on touch is still the browser default, and only the hit area grew).

---

## Phase 3 · Visual design ✅ done (v0.5)

*Goal: give Chromatophores its own visual identity, and make the controls part of the art.*

| Area | What shipped |
| --- | --- |
| Colour system v2 | 12 OKLab palettes whose tiles are drawn from the same stops with the same interpolation (output matches preview). Hue ± spread kept as the "H" palette (old pieces unchanged). Custom palettes of 2–8 stops: colour pickers, add/remove, paste a hex list or coolors link. Changing palette recolours live pixels. |
| Age colour | *Bloom* (original) · *Fade* · *Shift* · *Dim* · *Hold*. |
| Background | Separate from the UI theme: Follow theme, Paper, Mist, Slate, Navy, Black, Transparent (alpha PNGs), or any colour. Undoable, including the pixels it replaced. |
| Blend | Auto (original), Normal, Add, Screen, Multiply. The glow halo multiplies on light backgrounds, so Glow works in light mode. |
| Controls as feedback | Custom sliders (track shows a spectrum, lightness ramp or opacity checkerboard, else a value fill). Live pixel preview strip drawn by the real renderer. Palette caption names the hovered or chosen palette. Clear active rings in both themes. |
| Identity | A 5×5 pixel logo coloured by the current palette, with a few cells slowly drifting (still under reduced motion). Monospace values. Quieter stats. |
| Presets | 12 curated presets (look + seed), each thumbnail genuinely rendered from its seed. Save your own, delete, export/import JSON (validated). `P` shortcut. Loading is undoable. |
| Compatibility | Share links are now v2. v1 links and older saved settings open with the H palette, so they look exactly as before. Random draws happen in the same order, so old seeds reproduce. |

**Done-when checks:**
- *Every palette preview matches its output:* met by construction (shared stops and interpolation), and checked by a test that a palette stop renders as itself.
- *A light-mode painting can look as rich as a dark one:* Paper + Multiply ("Ink on paper", "Rust circuit", "Moss garden").
- *The panel looks designed:* judged from screenshots in light, dark and on a phone. Worth your own look.

**Not done in Phase 3:** dragging palette stops. Done in Phase 4 (v0.6).

**Performance:** list-palette colours are converted to hex in JS (with gamut fitting) and cached on a fine grid. Drawing 6k particles is now **4.7 ms vs 7.0 ms** at the Phase 1 baseline. The ≥ 20k drop-off is unchanged and remains Phase 5's job.

---

## Phase 4 · Creative tools ✅ done (v0.6)

*Goal: move it from a toy toward an instrument.*

| Area | What shipped |
| --- | --- |
| Brush | Emit · Pull · Push · Erase · Place (keys 1–5), size and density, pen pressure → density. Erase works across every symmetric copy, on pixels and particles. Every stroke is one undo step (a two-finger tap discards the half-started stroke before undoing). |
| Emitters | Up to 12. Each has a rate, a per-burst count and an optional palette. Place by brush or Alt-click. Drag, arrow-key nudge, Delete. Stored in Settings, so links, presets and undo carry them. Scheduled on the engine's event timeline, so they're deterministic. |
| Symmetry | 1–8 rotations plus mirror around the world centre, applied at draw time. Trails stay continuous with no extra simulation, and preset thumbnails and hi-res renders include it. |
| Movement | Lévy flight (heavy-tailed leaps), Flock (steer with neighbours on a coarse grid), Image (follow brightness contours of a dropped picture; falls back to Flow without one). |
| Palette stops | Draggable / arrow-key positions on a gradient bar, stored as `#hex@pos`. Old evenly-spaced lists are unchanged. |
| Recording | WebM/MP4 via `captureStream` + `MediaRecorder`, up to 60 s. |
| Hi-res | 2× / 4× PNG re-rendered offscreen from the seed (≤ 8192 px), in slices with progress and cancel-on-close. The dialog says whether it will match the screen (it won't if the piece was hand-painted or edited mid-way). |
| Replay | Home key / Export dialog: restart the current piece from its seed, undoably. |

**Done-when checks:**
- *A piece built from placed emitters and symmetry, recorded as video, and reproduced exactly from its share link:* met. A browser test builds one (2 emitters, 4-fold mirror), shares it, replays it, and gets an identical canvas hash from the link. Another test records it to a WebM.

**Not done:**
- *GIF export:* needs an encoder library. WebM/MP4 covers the use case, and most tools convert those to GIF.
- *Interactive timeline scrubbing:* the pieces needed for it exist (deterministic replay to any time is what the hi-res renderer does), but a scrub bar that re-simulates on drag needs Phase 5's speed to feel good. Moved to Phase 5.
- Hand-painted strokes aren't in share links. Recording input events per seed could make even painted pieces replayable (future idea).

---

## Phase 5 · Performance and delivery ✅ shipped (v1.0); one check open

*Goal: 50k+ particles at 60 fps on a mid-range laptop, installable and offline.*

| Item | Status | Notes |
| --- | --- | --- |
| Batch drawing | ✅ | Group by (colour, opacity level) into one `Path2D` per group. The before/after benchmark found the real culprit: past ~10k pixels the browser's drawing-command buffer overflowed, so 3.3× more particles cost 23× more time. Result: **20k: 97 → 5 ms (9 → 58 fps); 50k: 257 → 50 ms.** |
| WebGL2 backend | ✅ optional | Instanced quads with SDF shapes (rect/arc/diamond/cross, fill or stroke, antialiased), symmetry via per-copy matrices, glow as a separate pass, composited onto the 2D canvas with the same blend. So trails, undo, erase, export and recording are unchanged. **Parity test:** mean difference < 3/255 across stroke, fill+glow, 6-fold mirror and multiply-on-paper. |
| Adaptive quality | ✅ | Rendering-only: try WebGL (Auto) → 1× pixels → no halos, with hysteresis and step-back-up. Seeds and links stay exact. |
| Timeline scrub | ✅ (from Phase 4) | Rewind = deterministic replay from the seed (tested pixel-identical to a fresh render). Fast-forward continues. Undoable. |
| PWA | ✅ | Manifest, maskable icons, service worker (network-first page, cache-first assets, per-build cache), update notice, Install button. Tested offline. The single-file `index.html` still works on its own. |
| Struct-of-arrays particles | ⏸ not done | Stepping is 6 ms at 50k (a third of a frame) and isn't the bottleneck. It would also churn every engine/undo/test that treats particles as objects. Revisit if GPU benchmarks show stepping dominating. |
| OffscreenCanvas worker | ⏸ not done | Undo snapshots, erase, recording and export all read the main canvas synchronously. Moving rendering to a worker means making those async. The deterministic engine makes it feasible later, but it's a big, risky change for a gain that only matters when the main thread is busy. |

**Done-when:**
- *Canvas 2D and WebGL look the same:* met, with an automated parity test.
- *≥ 50k particles at 16 ms/frame on the reference machine:* **not verified.** My only test environment is headless Chromium with *software* rendering (llvmpipe). There, Canvas 2D reaches 50k at 50 ms, and WebGL is slower still, because every frame's GL→2D copy becomes a CPU readback there. That says nothing about a real GPU, where the copy stays on the graphics card. Run the two `npm run bench -- --headed` commands in the README on a mid-range laptop to settle it. Auto mode will already pick WebGL there if it wins.

---

## Suggested order and milestones

| Milestone | Contains | Why then |
| --- | --- | --- |
| **v0.2 "Foundations"** ✅ | Phase 1 (store, undo/redo, seeds, CI, bench) | Lost work was the biggest UX risk, and it's now fixed. |
| **v0.3 "Share"** ✅ | Shortcuts sheet, share link (settings + seed), Undo button in toasts | Quick wins built directly on Phase 1. |
| **v0.4 "Simple"** ✅ | The rest of Phase 2 (simple/advanced mode, dual Lifetime slider, brush cursor, first-run hint, mobile bottom sheet, size-independent pieces) | First impressions and mobile. |
| **v0.5 "Beautiful"** ✅ | Phase 3 | Needs the store (presets) and seeds (thumbnails). |
| **v0.6 "Instrument"** ✅ | Phase 4 | Needs seeds, the store and good performance for recording. |
| **v1.0** ✅ | Phase 5 + polish | Performance work is safest once features have settled. One check open: the 50k GPU benchmark (see Phase 5). |

Phase 5's batch-drawing item is cheap and independent. If particle counts start to limit the design work in Phase 3, pull it forward.
