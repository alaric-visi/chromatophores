// Presets gallery dialog. Each thumbnail is the preset actually rendered: its seed and settings are
// simulated for a few seconds in a small world, so the thumbnail is the piece the preset starts.
// Thumbnails render one per frame so opening the gallery never stalls the painting.
import type { Look } from "./controls";
import { el } from "./controls";
import { Engine } from "./engine";
import { exportPresets, importPresets, type Preset } from "./presets";
import { drawParticles, paintBackground, trailFade } from "./renderer";
import { normaliseHex, luminance } from "./colour";
import { DEFAULTS, type Settings } from "./settings";

const THUMB_W = 200, THUMB_H = 125;
const WORLD = { width: 400, height: 250 };
const SIM_MS = 6000;

export interface GalleryHandlers {
  builtins: readonly Preset[];
  getUser(): Preset[];
  setUser(list: Preset[]): void;
  apply(p: Preset): void;
  saveCurrent(name: string): Preset;
  themeLook(): Look;
  toast(msg: string): void;
}

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Render a preset's opening seconds into a canvas. */
export function renderThumb(canvas: HTMLCanvasElement, p: Preset, theme: Look): void {
  const S: Settings = { ...DEFAULTS, ...p.settings };
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = THUMB_W * dpr;
  canvas.height = THUMB_H * dpr;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const bgHex = S.background === "theme" ? (theme.bg ? normaliseHex(theme.bg) : null) : S.background === "transparent" ? null : S.background;
  const bg = bgHex ? rgb(bgHex) : null;
  const dark = bgHex ? luminance(bgHex) < 0.18 : theme.dark;
  canvas.classList.toggle("transparent", !bg);
  const scale = (THUMB_W * dpr) / WORLD.width;
  paintBackground(ctx, canvas.width, canvas.height, bg, 1);
  const engine = new Engine(S, WORLD, p.seed);
  engine.restart(p.seed);
  engine.advance(SIM_MS, {
    beforeStep: () => {
      if (S.trail < 100) paintBackground(ctx, canvas.width, canvas.height, bg, trailFade(S.trail));
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      drawParticles(ctx, engine.sim.particles, S, dark, { x: WORLD.width / 2, y: WORLD.height / 2 });
    },
  });
}

export interface Gallery {
  open(): void;
}

export function createGallery(dlg: HTMLDialogElement, h: GalleryHandlers): Gallery {
  const builtinGrid = dlg.querySelector<HTMLElement>("#presetGrid")!;
  const userGrid = dlg.querySelector<HTMLElement>("#userPresetGrid")!;
  const empty = dlg.querySelector<HTMLElement>("#userPresetEmpty")!;
  const nameField = dlg.querySelector<HTMLInputElement>("#presetName")!;
  const queue: [HTMLCanvasElement, Preset][] = [];
  let rendering = false;

  const pump = () => {
    const job = queue.shift();
    if (!job) { rendering = false; return; }
    if (dlg.open) renderThumb(job[0], job[1], h.themeLook());
    else queue.unshift(job); // paused while closed; resumes on open
    if (dlg.open) requestAnimationFrame(pump); else rendering = false;
  };
  const enqueue = (c: HTMLCanvasElement, p: Preset) => {
    queue.push([c, p]);
    if (!rendering) { rendering = true; requestAnimationFrame(pump); }
  };

  const card = (p: Preset, onDelete?: () => void) => {
    const canvas = el("canvas", { className: "thumb" });
    canvas.setAttribute("aria-hidden", "true");
    const btn = el("button", { type: "button", className: "preset" }, canvas, el("span", { className: "preset-name" }, p.name));
    btn.setAttribute("aria-label", `Load preset: ${p.name}`);
    btn.addEventListener("click", () => { dlg.close(); h.apply(p); });
    const wrap = el("div", { className: "preset-wrap" }, btn);
    if (onDelete) {
      const del = el("button", { type: "button", className: "preset-del", textContent: "×", title: `Delete ${p.name}` });
      del.setAttribute("aria-label", `Delete preset: ${p.name}`);
      del.addEventListener("click", onDelete);
      wrap.append(del);
    }
    enqueue(canvas, p);
    return wrap;
  };

  const renderUser = () => {
    const list = h.getUser();
    userGrid.replaceChildren(...list.map(p => card(p, () => {
      h.setUser(h.getUser().filter(x => x.id !== p.id));
      renderUser();
      h.toast(`Deleted "${p.name}"`);
    })));
    empty.hidden = list.length > 0;
  };

  let built = false;
  const build = () => {
    builtinGrid.replaceChildren(...h.builtins.map(p => card(p)));
    renderUser();
    built = true;
  };

  dlg.querySelector<HTMLFormElement>("#presetSave")!.addEventListener("submit", e => {
    e.preventDefault();
    const p = h.saveCurrent(nameField.value);
    nameField.value = "";
    renderUser();
    h.toast(`Saved "${p.name}"`);
  });

  dlg.querySelector<HTMLButtonElement>("#presetExport")!.addEventListener("click", () => {
    const list = h.getUser();
    if (!list.length) { h.toast("No presets of your own to export yet"); return; }
    const blob = new Blob([exportPresets(list)], { type: "application/json" });
    const a = el("a", { href: URL.createObjectURL(blob), download: "chromatophores-presets.json" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    h.toast(`Exported ${list.length} preset${list.length === 1 ? "" : "s"}`);
  });

  const fileInput = dlg.querySelector<HTMLInputElement>("#presetFile")!;
  dlg.querySelector<HTMLButtonElement>("#presetImport")!.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    const found = importPresets(await file.text());
    if (!found) { h.toast("That file doesn't contain any Chromatophores presets"); return; }
    h.setUser([...h.getUser(), ...found]);
    renderUser();
    h.toast(`Imported ${found.length} preset${found.length === 1 ? "" : "s"}`);
  });

  return {
    open() {
      if (!built) build();
      if (!dlg.open) dlg.showModal();
      if (queue.length && !rendering) { rendering = true; requestAnimationFrame(pump); }
    },
  };
}
