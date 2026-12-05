// App controller: wires store, engine, renderer, history and UI together, and runs the main loop.
//
// Data flow:
//   UI edit → handlers.change → history.record (snapshot "before") → store.set
//   store change → UI sync, engine side effects, persistence
//   frame → engine.advance (draws before each step)
import { Engine, type EngineState } from "./engine";
import { formatEmitters, MAX_EMITTERS, newEmitter, parseEmitters } from "./emitters";
import { createMarkers } from "./emitter-markers";
import { MAX_RECORD_SECONDS, Recorder, canvasToBlob, initDownloads, renderOffscreen, renderSize, saveBlob, videoType } from "./export";
import { IMAGE_FIELD_KEY, ImageField, fieldFromFile } from "./imagefield";
import { History } from "./history";
import { luminance, normaliseHex } from "./colour";
import type { Look } from "./controls";
import { createGallery } from "./gallery";
import { QualityController, type RendererPref } from "./quality";
import { matchShortcut } from "./keymap";
import { BUILTIN_PRESETS, loadUserPresets, makePreset, presetSettings, saveUserPresets, type Preset } from "./presets";
import { createBrushRing, showFirstRunHint } from "./overlays";
import { loadPrefs, savePrefs } from "./prefs";
import { attachSheet } from "./sheet";
import { cellSize } from "./particles";
import { Renderer, symmetryTransforms, type Size } from "./renderer";
import { parseSeed, randomSeed } from "./rng";
import { DEFAULTS, LEGACY_STORAGE_KEY, STORAGE_KEY, loadSettings, randomSettings, type Settings } from "./settings";
import { buildShareUrl, clearHash, decodeShare, type SharedPiece } from "./share";
import { Store } from "./store";
import { prefersReducedMotion, watchTheme } from "./theme";
import { createUI, type ActionId } from "./ui";

/** Max simulation steps per animation frame; beyond this the piece runs in slow motion. */
const MAX_STEPS_PER_FRAME = 4;
/** Max frame delta in ms, so returning to a backgrounded tab doesn't cause a burst. */
const MAX_DT = 100;
/** While the pointer is held, paint a small cluster this often (ms). */
const PAINT_INTERVAL = 16;

interface Snapshot {
  settings: Settings;
  engine?: EngineState;
  image?: HTMLCanvasElement;
  world?: Size;
}

export interface DebugHandle {
  store: Store<Settings>;
  engine: Engine;
  history: History<Snapshot>;
  renderer: Renderer;
  /** Advance the simulation by `ms` in chunks of `chunk` ms, drawing as the live loop would. */
  advance(ms: number, chunk?: number): void;
  /** FNV-1a hash of the canvas pixels (for determinism checks). */
  canvasHash(): string;
  /** Go to a time in the piece (ms), as the timeline does. */
  seek(ms: number): Promise<void>;
  readonly paused: boolean;
  setPaused(p: boolean): void;
}

declare global {
  interface Window { chromatophores?: DebugHandle }
}

export function startApp(canvas: HTMLCanvasElement, params: URLSearchParams): void {
  const storage = safeStorage();
  const shared = decodeShare(location.hash);
  const store = new Store<Settings>(shared?.settings ?? loadSettings("", storage));
  const S = store.get();
  const renderer = new Renderer(canvas);
  const engine = new Engine(S, renderer.world, shared?.seed ?? parseSeed(params.get("seed")) ?? randomSeed());
  const hasSaved = (() => { try { return !!(storage?.getItem(STORAGE_KEY) ?? storage?.getItem(LEGACY_STORAGE_KEY)); } catch { return false; } })();
  const prefs = loadPrefs(storage, hasSaved);
  const persistPrefs = () => savePrefs(prefs);
  /** True while a shared piece is open and the user hasn't chosen Keep / Restore yet. */
  let sharedPending = false;
  /** The piece has been hand-painted or edited since it started (so a re-render from the seed will differ). */
  let pieceDirty = false;
  /** Timeline: the furthest point reached in this piece, and whether a seek is running. */
  let highWater = 0;
  let seeking = false;
  /** Selected emitter (index), for the editor and markers. */
  let selectedEmitter = -1;

  // ---------- image field (for the "image" movement) ----------
  const IMAGE_NAME_KEY = `${IMAGE_FIELD_KEY}:name`;
  let imageName: string | null = null;
  try {
    const raw = storage?.getItem(IMAGE_FIELD_KEY);
    engine.image = raw ? ImageField.deserialise(raw) : null;
    imageName = engine.image ? storage?.getItem(IMAGE_NAME_KEY) ?? "Image" : null;
  } catch { /* storage blocked */ }

  let paused = params.has("paused") || prefersReducedMotion();

  // ---------- canvas background (separate from the UI theme) ----------
  let themeDark = document.documentElement.classList.contains("dark");
  const themeBg = () => getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#000";
  /** The canvas background in effect, and whether it counts as dark (glow adds light on dark). */
  function look(): Look {
    if (S.background === "transparent") return { bg: null, dark: themeDark };
    const hex = S.background === "theme" ? normaliseHex(themeBg()) ?? "#000000" : S.background;
    return { bg: hex, dark: luminance(hex) < 0.18 };
  }
  function applyBackground() {
    const l = look();
    renderer.setBackground(l.bg);
    renderer.dark = l.dark;
  }
  let paintAcc = 0, fpsT = 0, fpsN = 0;

  const draw = () => renderer.draw(engine.sim.particles, S);

  // ---------- history ----------
  const history = new History<Snapshot>({
    capture: full => full
      ? { settings: store.snapshot(), engine: engine.save(), image: renderer.captureImage(), world: { ...renderer.world } }
      : { settings: store.snapshot() },
    restore: (snap, full) => {
      if (sharedPending) { sharedPending = false; ui.hideBanner(); clearHash(); } // undo/redo ends "shared" mode
      store.set(snap.settings, "history"); // settings first: their side effects are overwritten below
      if (full && snap.engine && snap.image) {
        if (snap.world) renderer.setWorld(snap.world);
        engine.load(snap.engine);
        renderer.restoreImage(snap.image);
        ui.setSeed(engine.seed);
      }
      pieceDirty = true;
      markers?.render(prefs.brush.mode === "emitters");
    },
  });

  // ---------- persistence ----------
  let persistTimer: ReturnType<typeof setTimeout> | undefined;
  let persistPending = false;
  const writeNow = () => {
    clearTimeout(persistTimer);
    if (!persistPending) return;
    persistPending = false;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(S)); } catch { /* storage blocked */ }
  };
  const persist = () => {
    if (sharedPending) return; // don't overwrite the user's own settings until they choose
    persistPending = true;
    clearTimeout(persistTimer);
    persistTimer = setTimeout(writeNow, 250);
  };
  // Don't lose the last change if the tab is closed or reloaded within the debounce window
  window.addEventListener("pagehide", writeNow);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") writeNow(); });

  // ---------- store side effects ----------
  store.subscribe((_s, changed) => {
    if (changed.has("background")) { applyBackground(); renderer.paintBackground(1); }
    if (changed.has("hue")) engine.hueChanged();
    if (changed.has("pixelSize") || changed.has("gap")) engine.sim.resnap();
    if (changed.has("spawnRate") || changed.has("speed")) engine.ratesChanged();
    if (changed.has("emitters")) {
      if (selectedEmitter >= parseEmitters(S.emitters).length) selectedEmitter = -1;
      markers?.render(prefs.brush.mode === "emitters");
    }
    pieceDirty = true;
    persist();
  });

  // ---------- actions ----------
  /**
   * Begin a new piece: blank canvas, fresh seed, t = 0. Its world is the current window size,
   * unless given (a shared piece keeps its creator's world so it replays identically).
   */
  const newPiece = (seed = randomSeed(), world?: Size | null) => {
    renderer.setWorld(world ?? renderer);
    renderer.paintBackground(1);
    engine.restart(seed);
    ui.setSeed(seed);
    pieceDirty = false;
    highWater = 0;
    markers?.render(prefs.brush.mode === "emitters");
  };

  /** Run a destructive action as one undoable step, with Undo offered in the toast. */
  const destructive = (label: string, fn: () => void, toastMsg = label) => {
    history.record(label, { full: true });
    fn();
    ui.toast(toastMsg, { label: "Undo", run: undo });
  };

  // ---------- sharing ----------
  const share = async () => {
    const url = buildShareUrl(location.href, S, engine.seed, renderer.world);
    const touch = window.matchMedia?.("(pointer: coarse)").matches;
    if (touch && navigator.share) {
      try { await navigator.share({ title: "Chromatophores", url }); return; }
      catch (e) { if ((e as DOMException)?.name === "AbortError") return; }
    }
    try {
      await navigator.clipboard.writeText(url);
      ui.toast("Link copied. It replays this piece from the start");
    } catch {
      ui.showShareDialog(url); // clipboard blocked (e.g. inside an embed): let the user copy it
    }
  };

  /** Leave "shared piece" mode, keeping whatever settings are current. */
  const keepShared = () => {
    sharedPending = false;
    ui.hideBanner();
    clearHash();
    persist();
  };

  const openShared = (piece: SharedPiece, initial: boolean) => {
    // Set before applying, so the shared settings never overwrite the user's saved ones.
    sharedPending = true;
    if (!initial) { // (on first load, the shared settings + seed were already used to start)
      destructive("Open shared piece", () => {
        store.set(piece.settings, "system");
        newPiece(piece.seed ?? randomSeed(), piece.world);
      }, "Opened shared piece");
    }
    ui.showBanner(
      `Shared piece${piece.seed !== null ? ` · seed ${piece.seed}` : ""}`,
      keepShared,
      () => {
        sharedPending = false;
        clearHash();
        destructive("Restore my settings", () => { store.set(loadSettings("", storage)); newPiece(); }, "Restored your settings");
      },
    );
  };

  const togglePause = () => {
    paused = !paused;
    ui.setPaused(paused);
    ui.toast(paused ? "Paused" : "Playing");
  };

  const undo = () => { const l = history.undo(); ui.toast(l ? `Undid ${l}` : "Nothing to undo"); };
  const redo = () => { const l = history.redo(); ui.toast(l ? `Redid ${l}` : "Nothing to redo"); };

  const fullscreen = () => {
    const fail = () => ui.toast("Fullscreen isn't allowed here");
    try {
      const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
      p?.catch?.(fail);
    } catch { fail(); }
  };

  const actions: Record<ActionId, () => void> = {
    pause: togglePause,
    clear: () => destructive("Clear", () => newPiece(), "Cleared"),
    randomise: () => destructive("Randomise", () => { store.set(randomSettings()); newPiece(); }, "Randomised"),
    reset: () => destructive("Reset", () => { store.set(DEFAULTS); newPiece(); }, "Reset to defaults"),
    undo,
    redo,
    save: () => void savePNG(),
    share: () => void share(),
    presets: () => gallery.open(),
    fullscreen,
    export: () => openExport(),
    record: () => void toggleRecording(),
    replay: () => destructive("Replay", () => newPiece(engine.seed, { ...renderer.world }), "Replaying from the start"),
    brushEmit: () => setBrush("emit"),
    brushAttract: () => setBrush("attract"),
    brushRepel: () => setBrush("repel"),
    brushErase: () => setBrush("erase"),
    brushEmitters: () => setBrush("emitters"),
  };

  const ui = createUI(store, {
    change: (patch, meta) => {
      const isNoop = (Object.keys(patch) as (keyof Settings)[]).every(k => Object.is(S[k], patch[k]));
      if (isNoop) return;
      // A new background repaints the canvas, so record the pixels too (full entry) to make it undoable
      history.record(meta.label, "background" in patch ? { full: true } : { coalesceKey: meta.coalesceKey });
      store.set(patch, "user");
      if (sharedPending) keepShared(); // tweaking a shared piece means keeping it
    },
    actions,
  }, prefs, persistPrefs, look, {
    onBrush: () => { markers?.render(prefs.brush.mode === "emitters"); },
    chooseImage: () => pickImage(),
    clearImage: () => {
      engine.image = null;
      imageName = null;
      try { localStorage.removeItem(IMAGE_FIELD_KEY); localStorage.removeItem(IMAGE_NAME_KEY); } catch { /* blocked */ }
      ui.sync();
      ui.toast("Image cleared: following Flow");
    },
    imageName: () => imageName,
    selectedEmitter: () => selectedEmitter,
    selectEmitter: i => { selectedEmitter = i; ui.sync(); markers?.render(prefs.brush.mode === "emitters"); },
    setRenderer: pref => {
      quality.setPref(pref);
      ui.toast(pref === "auto" ? "Drawing: Auto" : `Drawing: ${renderer.backend === "webgl" ? "WebGL" : "Canvas 2D"}${pref === "webgl" && renderer.backend !== "webgl" ? " (WebGL isn't available here)" : ""}`);
    },
  });

  // ---------- adaptive quality (rendering only; off in ?debug so tests stay pixel-exact) ----------
  const urlRenderer = params.get("renderer");
  const rendererPref: RendererPref = urlRenderer === "webgl" || urlRenderer === "canvas" ? urlRenderer : prefs.renderer;
  const adaptive = !params.has("debug");
  let qualityLabel = "";
  const quality = new QualityController(renderer, rendererPref, st => {
    qualityLabel = `${st.backend === "webgl" ? " · WebGL" : ""}${st.reduced ? " · performance mode" : ""}`;
  }, undefined, () => { renderer.resize(); markers.render(prefs.brush.mode === "emitters"); });
  qualityLabel = renderer.backend === "webgl" ? " · WebGL" : "";

  const setBrush = (mode: typeof prefs.brush.mode) => {
    prefs.brush.mode = mode;
    persistPrefs();
    ui.sync();
    markers?.render(mode === "emitters");
    ui.toast({ emit: "Brush: emit", attract: "Brush: attract", repel: "Brush: repel", erase: "Brush: erase", emitters: "Brush: place emitters" }[mode]);
  };

  // ---------- emitters ----------
  const changeSettings = (patch: Partial<Settings>, label: string, key: string) => {
    history.record(label, { coalesceKey: key });
    store.set(patch, "user");
    if (sharedPending) keepShared();
  };
  const markers = createMarkers({
    emitters: () => S.emitters,
    setEmitters: (enc, label, key) => changeSettings({ emitters: enc }, label, key),
    fit: () => renderer.fit,
    world: () => renderer.world,
    cell: () => cellSize(S),
    selected: () => selectedEmitter,
    select: i => { selectedEmitter = i; ui.sync(); },
  });
  const placeEmitter = (x: number, y: number) => {
    const list = parseEmitters(S.emitters);
    if (list.length >= MAX_EMITTERS) { ui.toast(`Up to ${MAX_EMITTERS} emitters`); return; }
    list.push(newEmitter(Math.round(x), Math.round(y)));
    selectedEmitter = list.length - 1;
    changeSettings({ emitters: formatEmitters(list) }, "Place emitter", `em:add:${Date.now()}`);
    ui.toast(`Emitter ${list.length} placed`);
    ui.sync();
  };

  // ---------- image field ----------
  const loadImageFile = async (file: File) => {
    try {
      const field = await fieldFromFile(file);
      engine.image = field;
      imageName = file.name;
      try { localStorage.setItem(IMAGE_FIELD_KEY, field.serialise()); localStorage.setItem(IMAGE_NAME_KEY, file.name); } catch { /* too big or blocked */ }
      if (S.motion !== "image") changeSettings({ motion: "image" }, "Movement: Follow an image", "seg:motion");
      ui.sync();
      ui.toast("Pixels now follow the image's outlines");
    } catch {
      ui.toast("Couldn't read that image");
    }
  };
  const pickImage = () => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept: "image/*" });
    input.addEventListener("change", () => { const f = input.files?.[0]; if (f) void loadImageFile(f); });
    input.click();
  };
  canvas.addEventListener("dragover", e => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); });
  canvas.addEventListener("drop", e => {
    const f = [...(e.dataTransfer?.files ?? [])].find(x => x.type.startsWith("image/"));
    if (!f) return;
    e.preventDefault();
    void loadImageFile(f);
  });
  attachSheet(document.querySelector<HTMLElement>("#panel")!, prefs, persistPrefs);
  // ---------- presets ----------
  let userPresets: Preset[] = loadUserPresets(storage);
  const gallery = createGallery(document.querySelector<HTMLDialogElement>("#presetsDlg")!, {
    builtins: BUILTIN_PRESETS,
    getUser: () => userPresets,
    setUser: list => { userPresets = list; saveUserPresets(list); },
    apply: p => destructive(`Preset: ${p.name}`, () => {
      if (sharedPending) keepShared();
      store.set(presetSettings(p, S));
      newPiece(p.seed);
    }, `Loaded "${p.name}"`),
    saveCurrent: name => {
      const p = makePreset(name, S, engine.seed);
      userPresets = [...userPresets, p];
      saveUserPresets(userPresets);
      return p;
    },
    themeLook: () => ({ bg: normaliseHex(themeBg()), dark: themeDark }),
    toast: msg => ui.toast(msg),
  });

  history.onChange(() => ui.setHistory(history));
  ui.setHistory(history);
  ui.setPaused(paused);

  // ---------- export ----------
  initDownloads();
  const saveDeps = { toast: (m: string) => ui.toast(m), showFallback: (url: string, kind: "image" | "video") => ui.showFile(url, kind) };
  const fileBase = () => `chromatophores-${engine.seed}-${Date.now()}`;
  const savePNG = async () => saveBlob(await canvasToBlob(canvas), `${fileBase()}.png`, "image", saveDeps);

  const exDlg = document.querySelector<HTMLDialogElement>("#exportDlg")!;
  const exBtn = (id: string) => exDlg.querySelector<HTMLButtonElement>(id)!;
  const exNote = exDlg.querySelector<HTMLElement>("#exNote")!;
  const exProgress = exDlg.querySelector<HTMLElement>("#exProgress")!;
  /** Device pixels per world pixel on screen; "2×" means twice that. */
  const screenScale = () => renderer.fit.scale * renderer.dpr;
  let rendering: AbortController | null = null;

  const openExport = () => {
    for (const k of [2, 4]) {
      const r = renderSize(renderer.world, screenScale() * k);
      exDlg.querySelector<HTMLElement>(`#exPng${k}Size`)!.textContent = `${r.width} × ${r.height}`;
    }
    exNote.textContent = pieceDirty
      ? "Hi-res images are re-rendered from the seed with the current settings. This piece has been painted by hand or edited since it began, so the hi-res version will differ from the screen."
      : "Hi-res images are re-rendered from the seed, so they match the screen at a higher resolution.";
    const vt = videoType();
    exBtn("#exVideo").disabled = !vt;
    exDlg.querySelector<HTMLElement>("#exVideoNote")!.textContent = vt ? `${vt.startsWith("video/mp4") ? "MP4" : "WebM"}, up to ${MAX_RECORD_SECONDS} s` : "Not supported in this browser";
    ui.openExport();
  };

  const hiRes = async (factor: number) => {
    if (rendering) return;
    rendering = new AbortController();
    const buttons = [...exDlg.querySelectorAll<HTMLButtonElement>(".export-grid button")];
    buttons.forEach(b => { b.disabled = true; });
    exProgress.hidden = false;
    const bar = exProgress.firstElementChild as HTMLElement;
    try {
      const out = await renderOffscreen({
        settings: { ...S }, seed: engine.seed, world: { ...renderer.world }, time: engine.time,
        scale: screenScale() * factor, look: look(), image: engine.image,
        onProgress: f => { bar.style.width = `${Math.round(f * 100)}%`; },
        signal: rendering.signal,
      });
      saveBlob(await canvasToBlob(out), `${fileBase()}-${factor}x.png`, "image", saveDeps);
    } catch (err) {
      if ((err as DOMException)?.name !== "AbortError") ui.toast("Couldn't render at that size here");
    } finally {
      rendering = null;
      exProgress.hidden = true;
      bar.style.width = "0";
      buttons.forEach(b => { b.disabled = false; });
      exBtn("#exVideo").disabled = !videoType();
    }
  };
  exDlg.addEventListener("close", () => rendering?.abort());
  exBtn("#exPng").addEventListener("click", () => { exDlg.close(); void savePNG(); });
  exBtn("#exPng2").addEventListener("click", () => void hiRes(2));
  exBtn("#exPng4").addEventListener("click", () => void hiRes(4));
  exBtn("#exVideo").addEventListener("click", () => { exDlg.close(); void toggleRecording(); });
  exBtn("#exReplay").addEventListener("click", () => { exDlg.close(); actions.replay(); });

  // ---------- timeline ----------
  const tl = document.querySelector<HTMLElement>("#timeline")!;
  const tlRange = document.querySelector<HTMLInputElement>("#tlRange")!;
  const tlNow = document.querySelector<HTMLElement>("#tlNow")!;
  const tlMax = document.querySelector<HTMLElement>("#tlMax")!;
  const clock = (ms: number) => { const t = Math.floor(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
  let scrubbing = false;
  const updateTimeline = () => {
    highWater = Math.max(highWater, engine.time);
    if (scrubbing || seeking) return;
    tlRange.max = String(Math.round(highWater));
    tlRange.value = String(Math.round(engine.time));
    tlRange.style.setProperty("--pct", `${highWater ? (engine.time / highWater) * 100 : 0}%`);
    tlNow.textContent = clock(engine.time);
    tlMax.textContent = clock(highWater);
  };
  const nextFrame = () => new Promise<void>(r => requestAnimationFrame(() => r()));
  /**
   * Go to a time in the piece. Forward: simulate on from here (keeps everything). Back: replay
   * from the seed (deterministic, so it's the same piece, unless it was hand-painted or edited).
   */
  const seek = async (target: number) => {
    if (seeking) return;
    target = Math.max(0, Math.min(target, highWater));
    if (Math.abs(target - engine.time) < 1) return;
    seeking = true;
    tl.classList.add("busy");
    history.record("Seek", { full: true });
    const back = target < engine.time;
    if (back) { renderer.paintBackground(1); engine.restart(engine.seed); }
    while (engine.time < target - 1e-6) {
      const until = performance.now() + 30;
      while (performance.now() < until && engine.time < target - 1e-6) engine.advance(Math.min(250, target - engine.time), { beforeStep: draw });
      tlNow.textContent = clock(engine.time);
      await nextFrame();
    }
    seeking = false;
    tl.classList.remove("busy");
    updateTimeline();
    if (back && pieceDirty) ui.toast("Replayed from the seed with the current settings. Hand-painting isn't included", { label: "Undo", run: undo });
  };
  tlRange.addEventListener("input", () => {
    scrubbing = true;
    tlNow.textContent = clock(+tlRange.value);
    tlRange.style.setProperty("--pct", `${highWater ? (+tlRange.value / highWater) * 100 : 0}%`);
  });
  tlRange.addEventListener("change", () => { scrubbing = false; void seek(+tlRange.value); });

  // ---------- video recording ----------
  const recBadge = document.querySelector<HTMLElement>("#rec")!;
  const recTime = document.querySelector<HTMLElement>("#recTime")!;
  let recorder: Recorder | null = null;
  let recTimer: ReturnType<typeof setInterval> | undefined;
  const toggleRecording = async () => {
    if (recorder?.active) {
      clearInterval(recTimer);
      recBadge.hidden = true;
      const r = recorder;
      recorder = null;
      const blob = await r.stop();
      saveBlob(blob, `${fileBase()}.${r.extension}`, "video", saveDeps);
      return;
    }
    const type = videoType();
    if (!type) { ui.toast("This browser can't record the canvas"); return; }
    recorder = new Recorder(type);
    try { recorder.start(canvas); } catch { recorder = null; ui.toast("Couldn't start recording here"); return; }
    if (paused) togglePause();
    recBadge.hidden = false;
    recTime.textContent = "0:00";
    recTimer = setInterval(() => {
      const t = Math.floor(recorder?.seconds ?? 0);
      recTime.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
      if (t >= MAX_RECORD_SECONDS) void toggleRecording();
    }, 250);
    ui.toast("Recording. Press V or Stop to finish");
  };
  document.querySelector<HTMLButtonElement>("#recStop")!.addEventListener("click", () => void toggleRecording());

  // ---------- pointer / brush ----------
  const ptr = engine.pointer;
  const B = prefs.brush;
  const ring = createBrushRing();
  /** Brush radius in world px. */
  const brushRadius = () => B.size * cellSize(S);
  const ringDiameter = () => (brushRadius() * 2 + S.pixelSize) * renderer.fit.scale;
  let pressure = 1;
  const setPointer = (e: PointerEvent) => {
    const w = renderer.screenToWorld(e.clientX, e.clientY);
    ptr.x = w.x; ptr.y = w.y; ptr.inside = true;
    pressure = e.pointerType === "pen" ? 0.3 + 1.7 * (e.pressure || 0.5) : 1;
    if (e.pointerType === "touch" || B.mode === "emitters") ring.hide();
    else ring.show(e.clientX, e.clientY, ringDiameter(), ptr.down, B.mode);
  };

  /** Erase at a point and at every symmetric copy of it, on the canvas and in the simulation. */
  const eraseAt = (x: number, y: number) => {
    const r = brushRadius() + S.pixelSize;
    const c = { x: renderer.world.width / 2, y: renderer.world.height / 2 };
    for (const [a, flip] of symmetryTransforms(S)) {
      const dx = x - c.x, dy = y - c.y;
      const rx = dx * Math.cos(a) - dy * Math.sin(a), ry = dx * Math.sin(a) + dy * Math.cos(a);
      const px = c.x + (flip ? -rx : rx), py = c.y + ry;
      engine.erase(px, py, r);
      renderer.eraseCircle(px, py, r);
    }
  };

  const applyForce = () => {
    engine.force = ptr.down && (B.mode === "attract" || B.mode === "repel")
      ? { x: ptr.x, y: ptr.y, radius: brushRadius() * 2, sign: B.mode === "attract" ? 1 : -1 }
      : null;
  };

  // Two-finger tap = undo (touch screens). Track touches to tell a tap from a pinch or a stroke.
  const touches = new Map<number, { x: number; y: number }>();
  let twoFinger: { at: number; moved: boolean } | null = null;
  let strokeRecorded = false;

  canvas.addEventListener("pointermove", e => {
    const t = touches.get(e.pointerId);
    if (t && twoFinger && Math.hypot(e.clientX - t.x, e.clientY - t.y) > 12) twoFinger.moved = true;
    setPointer(e);
    if (!ptr.down) return;
    if (B.mode === "erase") eraseAt(ptr.x, ptr.y);
    applyForce();
  });
  canvas.addEventListener("pointerdown", e => {
    if (e.pointerType === "touch") {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) {
        // A second finger: this is a gesture, not a stroke
        twoFinger = { at: performance.now(), moved: false };
        ptr.down = false;
        engine.force = null;
        if (strokeRecorded) { history.discardLast(); strokeRecorded = false; }
        return;
      }
      if (touches.size > 2) { twoFinger = null; return; }
    }
    setPointer(e);
    if (e.altKey || B.mode === "emitters") { placeEmitter(ptr.x, ptr.y); return; }
    // Every stroke is one undoable step (pixels included)
    history.record({ emit: "Brush stroke", attract: "Attract", repel: "Repel", erase: "Erase", emitters: "" }[B.mode], { full: true });
    strokeRecorded = true;
    pieceDirty = true;
    ptr.down = true;
    canvas.setPointerCapture(e.pointerId);
    if (B.mode === "emit") engine.paint(ptr.x, ptr.y, Math.max(1, Math.round(B.density * 3 * pressure)));
    else if (B.mode === "erase") eraseAt(ptr.x, ptr.y);
    applyForce();
    ring.show(e.clientX, e.clientY, ringDiameter(), true, B.mode);
  });
  const lift = (e: PointerEvent) => {
    touches.delete(e.pointerId);
    if (twoFinger && touches.size === 0) {
      const quick = performance.now() - twoFinger.at < 350;
      if (quick && !twoFinger.moved) undo();
      twoFinger = null;
    }
    ptr.down = false;
    strokeRecorded = false;
    engine.force = null;
    if (e.pointerType !== "touch" && B.mode !== "emitters") ring.show(e.clientX, e.clientY, ringDiameter(), false, B.mode);
  };
  canvas.addEventListener("pointerup", lift);
  canvas.addEventListener("pointercancel", e => { touches.delete(e.pointerId); twoFinger = null; ptr.down = false; engine.force = null; });
  canvas.addEventListener("pointerleave", () => { ptr.inside = false; ring.hide(); });

  if (!prefs.hintSeen) showFirstRunHint(canvas, () => { prefs.hintSeen = true; persistPrefs(); });

  // ---------- keyboard ----------
  window.addEventListener("keydown", e => {
    if (document.querySelector("dialog[open]")) return; // dialogs handle their own keys (Esc closes)
    const t = e.target as HTMLElement | null;
    if (t instanceof HTMLInputElement && t.type !== "range" && t.type !== "checkbox") return;
    const id = matchShortcut(e);
    if (!id) return;
    if (id === "pause" && t instanceof HTMLButtonElement) return; // let Space press a focused button
    e.preventDefault();
    if (id === "panel") ui.togglePanel();
    else if (id === "help") ui.showShortcuts();
    else actions[id]();
  });

  // Pasting a share link into the address bar of an open tab only changes the hash.
  window.addEventListener("hashchange", () => {
    const piece = decodeShare(location.hash);
    if (piece) openShared(piece, false);
  });

  // ---------- resize / theme ----------
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { renderer.resize(); markers.render(B.mode === "emitters"); }, 80);
  });

  watchTheme(dark => {
    themeDark = dark;
    applyBackground();
    if (S.background === "theme") renderer.paintBackground(1); // old pixels were tuned for the other background
    ui.refreshPreview();
  });

  // ---------- main loop ----------
  let last = performance.now();
  function frame(now: number) {
    const dt = Math.min(MAX_DT, now - last);
    last = now;
    if (!paused && !seeking) {
      if (ptr.down && B.mode === "emit") {
        paintAcc += dt;
        const n = Math.max(1, Math.round(B.density * pressure));
        while (paintAcc >= PAINT_INTERVAL) { engine.paint(ptr.x, ptr.y, n, brushRadius()); paintAcc -= PAINT_INTERVAL; }
      }
      const t0 = performance.now();
      engine.advance(dt, { beforeStep: draw, maxSteps: MAX_STEPS_PER_FRAME });
      if (adaptive && !seeking) quality.sample(performance.now() - t0, dt);
    }
    if (fpsN % 15 === 0) updateTimeline();
    fpsN++; fpsT += dt;
    if (fpsT > 500) {
      const fps = Math.round((fpsN * 1000) / fpsT);
      fpsN = 0; fpsT = 0;
      ui.setStats(`${engine.sim.count} px · ${fps} fps${qualityLabel}${paused ? " · paused" : ""}`);
    }
    requestAnimationFrame(frame);
  }

  // ---------- debug handle (?debug) ----------
  if (params.has("debug")) {
    window.chromatophores = {
      store, engine, history, renderer,
      advance(ms, chunk = 1000 / 60) {
        for (let done = 0; done < ms; done += chunk) engine.advance(Math.min(chunk, ms - done), { beforeStep: draw });
      },
      canvasHash: () => hashPixels(renderer.ctx.getImageData(0, 0, canvas.width, canvas.height).data),
      seek: (ms: number) => seek(ms),
      get paused() { return paused; },
      setPaused(p) { if (p !== paused) togglePause(); },
    };
  }

  // ---------- installable app / offline ----------
  registerServiceWorker(params, msg => ui.toast(msg, { label: "Reload", run: () => location.reload() }));
  const installBtn = document.querySelector<HTMLButtonElement>("#exInstall")!;
  let installPrompt: (Event & { prompt(): Promise<void> }) | null = null;
  window.addEventListener("beforeinstallprompt", e => {
    e.preventDefault();
    installPrompt = e as Event & { prompt(): Promise<void> };
    installBtn.hidden = false;
  });
  installBtn.addEventListener("click", () => { void installPrompt?.prompt(); installPrompt = null; installBtn.hidden = true; });
  window.addEventListener("appinstalled", () => { installBtn.hidden = true; ui.toast("Installed"); });

  // ---------- start ----------
  applyBackground();
  renderer.resize();
  newPiece(engine.seed, shared?.world);
  if (shared) openShared(shared, true);
  ui.sync();
  requestAnimationFrame(t => { last = t; requestAnimationFrame(frame); });
}

/**
 * Register the service worker (offline + installable) when served over http(s). Skipped for the
 * single file opened from disk, in dev, and with ?nosw. Tells the user when an update has
 * taken over, so they can reload into it.
 */
function registerServiceWorker(params: URLSearchParams, onUpdate: (msg: string) => void): void {
  if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol) || import.meta.env.DEV || params.has("nosw")) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController) onUpdate(`Chromatophores was updated (v${__APP_VERSION__} → newer)`);
  });
  navigator.serviceWorker.register("./sw.js").catch(() => { /* blocked (e.g. some embeds): app still works online */ });
}

/** FNV-1a over a byte array, as 8 hex digits. */
export function hashPixels(data: Uint8ClampedArray): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) { h ^= data[i]!; h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function safeStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}
