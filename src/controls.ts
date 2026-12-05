// Panel controls, built from the settings schema.
//
// - Simple / Advanced mode: Simple shows the handful of controls that change the look most.
// - Sections collapse (state remembered).
// - Double-click a slider's label to reset it; click its value to type an exact number.
// - Lifetime is one two-handle slider (shortest ≤ longest, enforced).
// Controls never write settings: every edit goes through `change`, so it is recorded for undo.
import { MAX_STOPS, MIN_STOPS, PALETTE_LIST, formatStops, gradientFor, labToLch, parseHexList, parseStops, resolvePositions } from "./colour";
import { EMITTER_COUNT, EMITTER_RATE, formatEmitters, parseEmitters } from "./emitters";
import { BRUSH_DENSITY, BRUSH_MODES, BRUSH_SIZE, type BrushMode } from "./prefs";
import type { Particle } from "./particles";
import { drawParticles, paintBackground, paletteGradient } from "./renderer";
import {
  BACKGROUNDS, BOOLEANS, CHOICES, DEFAULTS, RANGES, SIMPLE_BOOLEANS,
  moveLifetime, toSliderValue,
  type BooleanKey, type ChoiceKey, type Group, type NumericKey, type Settings,
} from "./settings";
import type { PanelMode, Prefs } from "./prefs";
import type { Store } from "./store";

export interface ChangeMeta {
  /** Human label for the history entry, e.g. "Hue" or "Ocean palette". */
  label: string;
  /** Edits with the same key in quick succession merge into one undo step (slider drags). */
  coalesceKey: string;
}

export type Change = (patch: Partial<Settings>, meta: ChangeMeta) => void;

const CHOICE_LABELS: Record<ChoiceKey, { label: string; options: Record<string, [text: string, aria: string]> }> = {
  motion: { label: "Movement", options: { walk8: ["Walk", "Random walk"], walk4: ["Grid", "Grid walk"], flow: ["Flow", "Flow field"], orbit: ["Orbit", "Orbit"], levy: ["Lévy", "Lévy flight"], flock: ["Flock", "Flock"], image: ["Image", "Follow an image"] } },
  shape:  { label: "Shape",    options: { rect: ["■", "Square"], arc: ["●", "Circle"], diamond: ["◆", "Diamond"], cross: ["✚", "Cross"] } },
  style:  { label: "Style",    options: { stroke: ["Stroke", "Stroke"], fill: ["Fill", "Fill"] } },
  ageMode: { label: "With age", options: { saturate: ["Bloom", "Colour grows in"], fade: ["Fade", "Colour fades out"], shift: ["Shift", "Hue shifts"], darken: ["Dim", "Darkens"], steady: ["Hold", "Stays the same"] } },
  blend:  { label: "Blend",    options: { auto: ["Auto", "Auto"], normal: ["Normal", "Normal"], add: ["Add", "Add (light)"], screen: ["Screen", "Screen"], multiply: ["Mult", "Multiply (ink)"] } },
};

/** Which background the canvas currently shows, so previews can match it. */
export interface Look {
  /** CSS colour, or null when transparent. */
  bg: string | null;
  dark: boolean;
}

const GROUP_LABELS: Record<Group, string> = { colour: "Colour", emission: "Emission", motion: "Motion", pixel: "Pixel", brush: "Brush" };

const BRUSH_LABELS: Record<BrushMode, [string, string]> = {
  emit: ["Emit", "Emit: paint new pixels"], attract: ["Pull", "Attract: pull pixels in"], repel: ["Push", "Repel: push pixels away"],
  erase: ["Erase", "Erase pixels"], emitters: ["Place", "Place emitters"],
};

/** App callbacks for things that aren't Settings (the brush, emitter selection, the image). */
export interface ControlHooks {
  onBrush(): void;
  chooseImage(): void;
  clearImage(): void;
  imageName(): string | null;
  selectedEmitter(): number;
  selectEmitter(i: number): void;
  setRenderer(pref: "auto" | "canvas" | "webgl"): void;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

const advanced = <T extends HTMLElement>(e: T, isAdvanced: boolean): T => {
  if (isAdvanced) e.dataset.advanced = "";
  return e;
};

/** A segmented radio group. Used for settings and for the panel mode. */
function segmented<V extends string>(
  label: string, values: readonly V[], labels: Record<string, [string, string]>,
  get: () => V, set: (v: V) => void, syncers: (() => void)[],
): HTMLElement {
  const seg = el("div", { className: "seg", role: "radiogroup" });
  seg.setAttribute("aria-label", label);
  const buttons = values.map(v => {
    const [text, aria] = labels[v]!;
    const b = el("button", { type: "button", textContent: text, title: aria });
    b.setAttribute("role", "radio");
    b.setAttribute("aria-label", aria);
    b.addEventListener("click", () => set(v));
    return [v, b] as const;
  });
  // Arrow keys move between options, as in a native radio group
  seg.addEventListener("keydown", e => {
    const i = buttons.findIndex(([, b]) => b === document.activeElement);
    if (i < 0 || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const n = (i + (e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
    buttons[n]![1].focus();
    set(buttons[n]![0]);
  });
  seg.append(...buttons.map(([, b]) => b));
  syncers.push(() => buttons.forEach(([v, b]) => {
    const on = get() === v;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", String(on));
    b.tabIndex = on ? 0 : -1;
  }));
  return seg;
}

export interface Controls {
  sync(): void;
  setMode(mode: PanelMode): void;
  /** Redraw the preview (e.g. after the background or theme changed outside the store). */
  refreshPreview(): void;
}

export function buildControls(panel: HTMLElement, store: Store<Settings>, change: Change, prefs: Prefs, savePrefs: () => void, look: () => Look, hooks: ControlHooks): Controls {
  const S = store.get();
  const syncers: (() => void)[] = [];
  let previewRefresh = () => {};
  const sync = () => syncers.forEach(f => f());
  const section = (g: Group) => {
    const e = panel.querySelector<HTMLElement>(`[data-group="${g}"]`);
    if (!e) throw new Error(`Missing section ${g}`);
    return e;
  };

  // ---------- slider row ----------
  const rangeRow = (key: NumericKey) => {
    const spec = RANGES[key];
    const id = `r-${key}`;
    const fmt = (v: number) => (spec.format ? spec.format(v) : String(v));
    const input = el("input", { type: "range", id, min: String(spec.min), max: String(spec.max), step: String(spec.step ?? 1) });
    input.dataset.key = key;
    input.addEventListener("input", () => change({ [key]: parseFloat(input.value) }, { label: spec.label, coalesceKey: `range:${key}` }));

    const label = el("label", { htmlFor: id, title: "Double-click to reset" }, spec.label);
    label.addEventListener("dblclick", e => {
      e.preventDefault();
      change({ [key]: DEFAULTS[key] }, { label: `Reset ${spec.label}`, coalesceKey: `reset:${key}` });
    });

    // The value doubles as a button: click it to type an exact number.
    const value = el("button", { type: "button", className: "val", title: "Click to type a value" });
    const cell = el("span", { className: "val-cell" }, value);
    value.addEventListener("click", () => {
      const field = el("input", { type: "number", className: "val-input", min: String(spec.min), max: String(spec.max), step: String(spec.step ?? 1), value: String(S[key]) });
      field.setAttribute("aria-label", `${spec.label} value`);
      let done = false;
      const finish = (commit: boolean) => {
        if (done) return;
        done = true;
        const v = parseFloat(field.value);
        cell.replaceChildren(value);
        if (commit && Number.isFinite(v)) change({ [key]: toSliderValue(key, v) }, { label: spec.label, coalesceKey: `type:${key}` });
        value.focus();
      };
      field.addEventListener("keydown", e => {
        if (e.key === "Enter") { e.preventDefault(); finish(true); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
      });
      field.addEventListener("blur", () => finish(true));
      cell.replaceChildren(field);
      field.focus();
      field.select();
    });

    syncers.push(() => {
      input.value = String(S[key]);
      input.style.setProperty("--pct", `${((S[key] - spec.min) / (spec.max - spec.min)) * 100}%`);
      const bg = trackBackground(key, S);
      if (bg) { input.style.setProperty("--track-bg", bg); input.dataset.track = ""; }
      value.textContent = fmt(S[key]);
      value.setAttribute("aria-label", `${spec.label}: ${fmt(S[key])}. Click to type a value`);
    });
    const row = advanced(el("div", { className: "row" }, label, input, cell), !spec.simple);
    if (key === "hueRange") row.dataset.hueOnly = "";
    if (key === "hue") syncers.push(() => {
      // With a list palette, Hue rotates the palette rather than choosing a colour
      const text = S.palette === "hue" ? spec.label : "Hue shift";
      if (label.textContent !== text) label.textContent = text;
    });
    return row;
  };

  // ---------- two-handle lifetime slider ----------
  const lifetimeRow = () => {
    const spec = RANGES.minLife;
    const mk = (key: "minLife" | "maxLife", aria: string) => {
      const i = el("input", { type: "range", id: `r-${key}`, min: String(spec.min), max: String(spec.max), step: String(spec.step ?? 1) });
      i.dataset.key = key;
      i.setAttribute("aria-label", aria);
      return i;
    };
    const lo = mk("minLife", "Shortest lifetime (seconds)");
    const hi = mk("maxLife", "Longest lifetime (seconds)");
    const fill = el("span", { className: "dual-fill" });
    const wrap = el("div", { className: "dual" }, el("span", { className: "dual-track" }, fill), lo, hi);
    const out = el("output", { className: "val-text" });
    out.setAttribute("for", "r-minLife r-maxLife");
    const onInput = (handle: "min" | "max", input: HTMLInputElement) => () => {
      // Raise the handle being dragged so it can always be grabbed again when both meet.
      lo.style.zIndex = handle === "min" ? "3" : "2";
      hi.style.zIndex = handle === "max" ? "3" : "2";
      const next = moveLifetime(S, handle, parseFloat(input.value));
      input.value = String(handle === "min" ? next.minLife : next.maxLife); // snap back if it hit the other handle
      change(next, { label: "Lifetime", coalesceKey: "range:lifetime" });
    };
    lo.addEventListener("input", onInput("min", lo));
    hi.addEventListener("input", onInput("max", hi));
    const label = el("label", { htmlFor: "r-minLife", title: "Double-click to reset" }, "Lifetime");
    label.addEventListener("dblclick", e => {
      e.preventDefault();
      change({ minLife: DEFAULTS.minLife, maxLife: DEFAULTS.maxLife }, { label: "Reset Lifetime", coalesceKey: "reset:lifetime" });
    });
    syncers.push(() => {
      lo.value = String(S.minLife);
      hi.value = String(S.maxLife);
      const pct = (v: number) => ((v - spec.min) / (spec.max - spec.min)) * 100;
      fill.style.left = `${pct(Math.min(S.minLife, S.maxLife))}%`;
      fill.style.right = `${100 - pct(Math.max(S.minLife, S.maxLife))}%`;
      out.textContent = S.minLife === S.maxLife ? `${S.minLife}s` : `${S.minLife}–${S.maxLife}s`;
    });
    return el("div", { className: "row" }, label, wrap, out);
  };

  /** A small dropdown for choices with long names (Blend). */
  const selectRow = (key: ChoiceKey) => {
    const meta = CHOICE_LABELS[key];
    const id = `s-${key}`;
    const select = el("select", { id, className: "select" });
    for (const v of CHOICES[key]) select.append(el("option", { value: v, textContent: meta.options[v]![1] }));
    select.addEventListener("change", () => change({ [key]: select.value } as Partial<Settings>, { label: `${meta.label}: ${meta.options[select.value]![1]}`, coalesceKey: `seg:${key}` }));
    syncers.push(() => { if (select.value !== S[key]) select.value = S[key]; });
    return el("div", { className: "row" }, el("label", { htmlFor: id }, meta.label), select);
  };

  const segRow = (key: ChoiceKey) => {
    const meta = CHOICE_LABELS[key];
    const seg = segmented(meta.label, CHOICES[key] as readonly string[], meta.options, () => S[key],
      v => { if (S[key] !== v) change({ [key]: v } as Partial<Settings>, { label: `${meta.label}: ${meta.options[v]![1]}`, coalesceKey: `seg:${key}` }); },
      syncers);
    if (key === "motion") seg.classList.add("wrap");
    else if (CHOICES[key].length > 4) seg.classList.add("compact");
    return el("div", { className: "row" }, el("label", {}, meta.label), seg);
  };

  const toggles = (keys: BooleanKey[]) => el("div", { className: "toggles" }, ...keys.map(key => {
    const cb = el("input", { type: "checkbox" });
    cb.dataset.key = key;
    cb.addEventListener("change", () => change({ [key]: cb.checked }, { label: BOOLEANS[key], coalesceKey: `bool:${key}` }));
    syncers.push(() => { cb.checked = S[key]; });
    return advanced(el("label", {}, cb, ` ${BOOLEANS[key]}`), !SIMPLE_BOOLEANS.includes(key));
  }));

  // ---------- palettes ----------
  const paletteTiles = () => {
    const box = el("div", { className: "swatches", role: "radiogroup" });
    box.setAttribute("aria-label", "Palette");
    const caption = el("div", { className: "swatch-name", "ariaHidden": "true" } as Partial<HTMLDivElement>);
    const nameOf = (id: string) => id === "hue" ? "Hue ± spread" : id === "custom" ? "Custom" : PALETTE_LIST.find(p => p.id === id)?.name ?? id;
    let hovering: string | null = null;
    const setCaption = () => { caption.textContent = nameOf(hovering ?? S.palette); };
    const tile = (id: string, bg: () => string, onPick: () => void) => {
      const b = el("button", { type: "button", className: `tile tile-${id}` });
      b.setAttribute("role", "radio");
      b.setAttribute("aria-label", `${nameOf(id)} palette`);
      b.dataset.palette = id;
      b.addEventListener("click", onPick);
      for (const ev of ["pointerenter", "focus"]) b.addEventListener(ev, () => { hovering = id; setCaption(); });
      for (const ev of ["pointerleave", "blur"]) b.addEventListener(ev, () => { hovering = null; setCaption(); });
      syncers.push(() => {
        b.style.background = bg();
        const on = S.palette === id;
        b.classList.toggle("on", on);
        b.setAttribute("aria-checked", String(on));
      });
      return b;
    };
    for (const p of PALETTE_LIST) {
      const css = gradientFor(p.stops).css("135deg");
      box.append(tile(p.id, () => css, () => change({ palette: p.id, hue: 0 }, { label: `${p.name} palette`, coalesceKey: "palette" })));
    }
    box.append(tile("hue",
      () => `linear-gradient(135deg, hsl(${S.hue - S.hueRange} 90% 55%), hsl(${S.hue} 90% 55%), hsl(${S.hue + S.hueRange} 90% 55%))`,
      () => change({ palette: "hue" }, { label: "Hue palette", coalesceKey: "palette" })));
    box.append(tile("custom", () => gradientFor(S.customStops.split(",")).css("135deg"), () => {
      if (S.palette === "custom") return;
      // Start a custom palette from the one you're looking at, so it can be tweaked
      const g = paletteGradient(S);
      const seed = g ? g.stops.join(",") : S.customStops;
      change({ palette: "custom", customStops: S.palette === "hue" ? S.customStops : seed, hue: 0 }, { label: "Custom palette", coalesceKey: "palette" });
    }));
    syncers.push(setCaption);
    return el("div", {}, box, caption);
  };

  const customEditor = () => {
    const stopsBox = el("div", { className: "stops" });
    const add = el("button", { type: "button", className: "mini", textContent: "+", title: "Add a colour" });
    const remove = el("button", { type: "button", className: "mini", textContent: "−", title: "Remove the last colour" });
    const paste = el("button", { type: "button", className: "mini wide", textContent: "Paste…", title: "Paste hex colours or a coolors.co link" });
    const pasteField = el("input", { type: "text", className: "paste", placeholder: "#264653, #2a9d8f, … or a coolors link" });
    pasteField.setAttribute("aria-label", "Paste colours");
    pasteField.hidden = true;
    // Stops are "#hex" or "#hex@pos"; pickers edit the colour and keep the position
    const stops = () => S.customStops.split(",");
    const colourOf = (tok: string) => tok.split("@")[0]!;
    const withColour = (tok: string, c: string) => (tok.includes("@") ? `${c}@${tok.split("@")[1]}` : c);
    const setStops = (list: string[], label: string, key: string) => change({ customStops: list.join(",") }, { label, coalesceKey: key });
    // Adding/removing resets positions to even spacing (simplest predictable behaviour)
    add.addEventListener("click", () => { const l = stops().map(colourOf); if (l.length < MAX_STOPS) setStops([...l, l[l.length - 1]!], "Add colour", "stops:add"); });
    remove.addEventListener("click", () => { const l = stops().map(colourOf); if (l.length > MIN_STOPS) setStops(l.slice(0, -1), "Remove colour", "stops:remove"); });
    paste.addEventListener("click", () => { pasteField.hidden = false; pasteField.value = ""; pasteField.focus(); });
    pasteField.addEventListener("keydown", e => {
      if (e.key === "Escape") { e.stopPropagation(); pasteField.hidden = true; paste.focus(); }
      if (e.key !== "Enter") return;
      const list = parseHexList(pasteField.value);
      pasteField.classList.toggle("invalid", !list);
      if (list) { setStops(list, "Paste colours", "stops:paste"); pasteField.hidden = true; paste.focus(); }
    });
    syncers.push(() => {
      const l = stops();
      // Rebuild the pickers only when the count changes, so an open colour picker isn't destroyed
      if (stopsBox.children.length !== l.length) {
        stopsBox.replaceChildren(...l.map((_, i) => {
          const input = el("input", { type: "color", className: "stop" });
          input.setAttribute("aria-label", `Colour ${i + 1}`);
          input.addEventListener("input", () => { const n = stops(); n[i] = withColour(n[i]!, input.value); setStops(n, "Edit colour", `stops:${i}`); });
          return input;
        }));
      }
      l.forEach((c, i) => { const inp = stopsBox.children[i] as HTMLInputElement; if (inp.value !== colourOf(c)) inp.value = colourOf(c); });
      add.disabled = l.length >= MAX_STOPS;
      remove.disabled = l.length <= MIN_STOPS;
    });
    // Draggable stop positions on a live gradient bar
    const bar = el("div", { className: "stopbar" });
    bar.setAttribute("aria-label", "Colour stop positions");
    const handles: HTMLButtonElement[] = [];
    const setPos = (i: number, pos: number) => {
      const parsed = parseStops(S.customStops);
      if (!parsed) return;
      const p = resolvePositions(parsed);
      const lo = i === 0 ? 0 : p[i - 1]!, hi = i === p.length - 1 ? 1 : p[i + 1]!;
      p[i] = Math.min(hi, Math.max(lo, pos));
      change({ customStops: formatStops(parsed.map((s, k) => ({ colour: s.colour, pos: +p[k]!.toFixed(3) }))) }, { label: "Move colour stop", coalesceKey: `stops:pos:${i}` });
    };
    syncers.push(() => {
      const parsed = parseStops(S.customStops);
      if (!parsed) return;
      const pos = resolvePositions(parsed);
      bar.style.background = gradientFor(S.customStops.split(",")).css();
      while (handles.length < parsed.length) {
        const i = handles.length;
        const h = el("button", { type: "button", className: "stop-handle" });
        h.addEventListener("pointerdown", e => {
          e.preventDefault();
          h.setPointerCapture(e.pointerId);
          const move = (ev: PointerEvent) => { const r = bar.getBoundingClientRect(); setPos(i, (ev.clientX - r.left) / r.width); };
          const up = () => { h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); };
          h.addEventListener("pointermove", move);
          h.addEventListener("pointerup", up);
        });
        h.addEventListener("keydown", e => {
          const d = e.key === "ArrowLeft" ? -0.02 : e.key === "ArrowRight" ? 0.02 : 0;
          if (!d) return;
          e.preventDefault();
          const p = resolvePositions(parseStops(S.customStops)!);
          setPos(i, p[i]! + d);
        });
        handles.push(h);
        bar.append(h);
      }
      handles.forEach((h, i) => {
        h.hidden = i >= parsed.length;
        if (i >= parsed.length) return;
        h.style.left = `${pos[i]! * 100}%`;
        h.style.background = parsed[i]!.colour;
        h.setAttribute("aria-label", `Colour ${i + 1} position: ${Math.round(pos[i]! * 100)}%. Arrow keys move it.`);
      });
    });
    const row = el("div", { className: "custom-editor" }, bar, stopsBox, add, remove, paste, pasteField);
    row.dataset.customOnly = "";
    return advanced(row, true);
  };

  const backgroundRow = () => {
    const box = el("div", { className: "bgs", role: "radiogroup" });
    box.setAttribute("aria-label", "Background");
    const buttons = BACKGROUNDS.map(b => {
      const btn = el("button", { type: "button", className: `bg-dot bg-${b.value.replace("#", "")}`, title: b.name });
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-label", b.name);
      if (b.value.startsWith("#")) btn.style.background = b.value;
      btn.addEventListener("click", () => change({ background: b.value }, { label: `Background: ${b.name}`, coalesceKey: "background" }));
      return [b.value, btn] as const;
    });
    const picker = el("input", { type: "color", className: "bg-dot bg-pick", title: "Any colour" });
    picker.setAttribute("aria-label", "Custom background colour");
    picker.addEventListener("input", () => change({ background: picker.value }, { label: "Background colour", coalesceKey: "background" }));
    box.append(...buttons.map(([, b]) => b), picker);
    syncers.push(() => {
      let matched = false;
      for (const [v, b] of buttons) {
        const on = S.background === v;
        matched ||= on;
        b.classList.toggle("on", on);
        b.setAttribute("aria-checked", String(on));
      }
      picker.classList.toggle("on", !matched);
      if (!matched && S.background.startsWith("#")) picker.value = S.background;
    });
    return el("div", { className: "row" }, el("label", {}, "Background"), box);
  };

  // ---------- live preview of the pixel style ----------
  const previewStrip = () => {
    const canvas = el("canvas", { className: "preview" });
    canvas.setAttribute("aria-hidden", "true");
    const W = 240, H = 46;
    const fake: Particle[] = Array.from({ length: 9 }, (_, i) => ({
      x: 0, y: H / 2, life: 1000, age: 150 + i * 87, h: 0, t: i / 8, r: 0, dir: 0, spin: 1, g: -1,
    }));
    let pending = false;
    const render = () => {
      pending = false;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== W * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const { bg, dark } = look();
      paintBackground(ctx, canvas.width, canvas.height, bg ? rgbOf(bg) : null, 1);
      canvas.classList.toggle("transparent", bg === null);
      const step = Math.min(30, Math.max(S.pixelSize + S.gap, 14));
      fake.forEach((p, i) => {
        p.x = W / 2 + (i - 4) * step;
        p.h = (S.hue + (i / 8 * 2 - 1) * S.hueRange + 360) % 360;
      });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Opacity is boosted so the preview stays readable at low settings (it shows shape and colour)
      drawParticles(ctx, fake, { ...S, opacity: Math.max(S.opacity, 70) }, dark);
    };
    const schedule = () => { if (!pending) { pending = true; requestAnimationFrame(render); } };
    syncers.push(schedule);
    previewRefresh = schedule;
    return el("div", { className: "preview-wrap" }, canvas);
  };

  // ---------- drawing backend (a preference, not part of the art) ----------
  const rendererRow = () => {
    const sel = el("select", { id: "p-renderer", className: "select" });
    sel.append(
      el("option", { value: "auto", textContent: "Auto (adapts to this device)" }),
      el("option", { value: "canvas", textContent: "Canvas 2D" }),
      el("option", { value: "webgl", textContent: "WebGL (GPU)" }),
    );
    sel.addEventListener("change", () => {
      prefs.renderer = sel.value as "auto" | "canvas" | "webgl";
      savePrefs();
      hooks.setRenderer(prefs.renderer);
    });
    syncers.push(() => { if (sel.value !== prefs.renderer) sel.value = prefs.renderer; });
    return advanced(el("div", { className: "row" }, el("label", { htmlFor: "p-renderer" }, "Drawing"), sel), true);
  };

  // ---------- image (for the "image" movement) ----------
  const imageRow = () => {
    const status = el("span", { className: "img-status" });
    const choose = el("button", { type: "button", className: "mini wide", textContent: "Choose image…" });
    const clear = el("button", { type: "button", className: "mini wide", textContent: "Clear image" });
    choose.addEventListener("click", () => hooks.chooseImage());
    clear.addEventListener("click", () => hooks.clearImage());
    syncers.push(() => {
      const name = hooks.imageName();
      status.textContent = name ? name : "No image yet: following Flow. You can also drop one on the canvas.";
      clear.hidden = !name;
    });
    const row = el("div", { className: "image-row" }, choose, clear, status);
    row.dataset.motionImage = "";
    return row;
  };

  // ---------- brush ----------
  const brushRows = () => {
    const b = prefs.brush;
    const setMode = (m: BrushMode) => { b.mode = m; savePrefs(); hooks.onBrush(); sync(); };
    const seg = segmented("Brush", BRUSH_MODES, BRUSH_LABELS, () => b.mode, setMode, syncers);
    seg.classList.add("compact");
    const slider = (label: string, id: string, spec: { min: number; max: number }, get: () => number, set: (v: number) => void, adv: boolean) => {
      const input = el("input", { type: "range", id, min: String(spec.min), max: String(spec.max), step: "1" });
      const out = el("output", { className: "val-text" });
      input.addEventListener("input", () => { set(parseFloat(input.value)); savePrefs(); hooks.onBrush(); sync(); });
      syncers.push(() => {
        input.value = String(get());
        input.style.setProperty("--pct", `${((get() - spec.min) / (spec.max - spec.min)) * 100}%`);
        out.textContent = String(get());
      });
      return advanced(el("div", { className: "row" }, el("label", { htmlFor: id }, label), input, out), adv);
    };
    const hint = el("p", { className: "brush-hint" });
    syncers.push(() => {
      hint.textContent = {
        emit: "Drag to paint. With a pen, pressure sets density.",
        attract: "Hold to pull nearby pixels towards the brush.",
        repel: "Hold to push nearby pixels away.",
        erase: "Drag to erase pixels and paint.",
        emitters: "Click the canvas to place an emitter (up to 12). Drag one to move it. Alt-click places one in any mode.",
      }[b.mode];
    });
    return [
      el("div", { className: "row" }, el("label", {}, "Mode"), seg),
      slider("Size", "b-size", BRUSH_SIZE, () => b.size, v => { b.size = v; }, false),
      slider("Density", "b-density", BRUSH_DENSITY, () => b.density, v => { b.density = v; }, true),
      hint,
      emitterEditor(),
    ];
  };

  // ---------- selected emitter ----------
  const emitterEditor = () => {
    const title = el("div", { className: "em-title" });
    const mk = (label: string, id: string, spec: { min: number; max: number; step?: number }, field: "rate" | "count") => {
      const input = el("input", { type: "range", id, min: String(spec.min), max: String(spec.max), step: String(spec.step ?? 1) });
      const out = el("output", { className: "val-text" });
      input.addEventListener("input", () => update(e => { e[field] = parseFloat(input.value); }, label, `em:${field}`));
      syncers.push(() => {
        const e = current();
        if (!e) return;
        input.value = String(e[field]);
        input.style.setProperty("--pct", `${((e[field] - spec.min) / (spec.max - spec.min)) * 100}%`);
        out.textContent = field === "rate" ? `${e.rate}/s` : String(e.count);
      });
      return el("div", { className: "row" }, el("label", { htmlFor: id }, label), input, out);
    };
    const pal = el("select", { id: "em-palette", className: "select" });
    pal.append(el("option", { value: "main", textContent: "Same as the piece" }), ...PALETTE_LIST.map(p => el("option", { value: p.id, textContent: p.name })));
    pal.addEventListener("change", () => update(e => { e.palette = pal.value; }, "Emitter palette", "em:palette"));
    const del = el("button", { type: "button", className: "mini wide", textContent: "Delete emitter" });
    del.addEventListener("click", () => {
      const i = hooks.selectedEmitter(), list = parseEmitters(S.emitters);
      if (i < 0 || i >= list.length) return;
      list.splice(i, 1);
      hooks.selectEmitter(-1);
      change({ emitters: formatEmitters(list) }, { label: "Delete emitter", coalesceKey: `em:del:${Date.now()}` });
    });
    const current = () => parseEmitters(S.emitters)[hooks.selectedEmitter()];
    const update = (fn: (e: NonNullable<ReturnType<typeof current>>) => void, label: string, key: string) => {
      const i = hooks.selectedEmitter(), list = parseEmitters(S.emitters), e = list[i];
      if (!e) return;
      fn(e);
      change({ emitters: formatEmitters(list) }, { label, coalesceKey: `${key}:${i}` });
    };
    const box = el("div", { className: "em-editor" },
      title,
      mk("Rate", "em-rate", EMITTER_RATE, "rate"),
      mk("Per burst", "em-count", EMITTER_COUNT, "count"),
      el("div", { className: "row" }, el("label", { htmlFor: "em-palette" }, "Palette"), pal),
      del);
    syncers.push(() => {
      const list = parseEmitters(S.emitters), e = list[hooks.selectedEmitter()];
      box.hidden = prefs.brush.mode !== "emitters" || !e;
      title.textContent = e ? `Emitter ${hooks.selectedEmitter() + 1} of ${list.length}` : "";
      if (e && pal.value !== e.palette) pal.value = e.palette;
    });
    return box;
  };

  const rangesIn = (g: Group) =>
    (Object.keys(RANGES) as NumericKey[]).filter(k => RANGES[k].group === g && !RANGES[k].dual).map(rangeRow);

  // ---------- sections (collapsible) ----------
  const groups: Group[] = ["colour", "emission", "motion", "pixel", "brush"];
  for (const g of groups) {
    const sec = section(g);
    const id = `sec-${g}`;
    const head = el("button", { type: "button", className: "sec-head", textContent: GROUP_LABELS[g] });
    head.setAttribute("aria-controls", id);
    const body = el("div", { className: "sec-body", id });
    sec.replaceChildren(el("h2", {}, head), body);
    const apply = () => {
      const collapsed = prefs.collapsed.includes(g);
      sec.classList.toggle("collapsed", collapsed);
      head.setAttribute("aria-expanded", String(!collapsed));
    };
    head.addEventListener("click", () => {
      prefs.collapsed = prefs.collapsed.includes(g) ? prefs.collapsed.filter(x => x !== g) : [...prefs.collapsed, g];
      apply();
      savePrefs();
    });
    apply();
  }
  const body = (g: Group) => section(g).querySelector<HTMLElement>(".sec-body")!;
  body("colour").append(paletteTiles(), customEditor(), ...rangesIn("colour"), advanced(segRow("ageMode"), true), backgroundRow());
  body("emission").append(...rangesIn("emission"), lifetimeRow());
  advanced(section("emission"), true);
  body("motion").append(segRow("motion"), imageRow(), ...rangesIn("motion"), toggles(["glow", "mirror", "wrap", "attract"]));
  body("brush").append(...brushRows());
  body("pixel").append(previewStrip(), segRow("shape"), segRow("style"), ...rangesIn("pixel"), advanced(selectRow("blend"), true), rendererRow());
  // Rows that only apply to one kind of palette
  syncers.push(() => {
    panel.dataset.palette = S.palette === "hue" ? "hue" : S.palette === "custom" ? "custom" : "list";
    panel.dataset.motion = S.motion;
    panel.dataset.brush = prefs.brush.mode;
  });

  // ---------- Simple / Advanced ----------
  const modeLabels = { simple: ["Simple", "Simple controls"], advanced: ["Advanced", "All controls"] } as Record<string, [string, string]>;
  const modeBox = panel.querySelector<HTMLElement>(".mode");
  const setMode = (mode: PanelMode) => {
    prefs.mode = mode;
    panel.classList.toggle("simple", mode === "simple");
    savePrefs();
    sync();
  };
  modeBox?.prepend(segmented("Panel mode", ["simple", "advanced"] as const, modeLabels, () => prefs.mode, setMode, syncers));
  panel.classList.toggle("simple", prefs.mode === "simple");

  store.subscribe(sync);
  sync();
  return { sync, setMode, refreshPreview: () => previewRefresh() };
}

/** "#rrggbb" or "rgb(…)" → RGB triple (via a 1×1 canvas, so any CSS colour works). */
function rgbOf(css: string): [number, number, number] {
  const c = document.createElement("canvas").getContext("2d");
  if (!c) return [0, 0, 0];
  c.fillStyle = css; c.fillRect(0, 0, 1, 1);
  const d = c.getImageData(0, 0, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!];
}

/** A slider track that shows what the slider does, for the sliders where that's possible. */
function trackBackground(key: NumericKey, S: Settings): string | null {
  const g = paletteGradient(S);
  const mid = g ? labToLch(g.at(0.5)) : null;
  const midCss = mid ? `oklch(0.65 ${mid[1].toFixed(3)} ${((mid[2] + S.hue) % 360).toFixed(1)})` : `hsl(${S.hue} 90% 55%)`;
  switch (key) {
    case "hue":
      return "linear-gradient(to right, hsl(0 90% 55%), hsl(60 90% 55%), hsl(120 90% 55%), hsl(180 90% 55%), hsl(240 90% 55%), hsl(300 90% 55%), hsl(360 90% 55%))";
    case "light":
      return g && mid
        ? `linear-gradient(to right in oklab, oklch(0.25 ${mid[1].toFixed(3)} ${mid[2].toFixed(1)}), oklch(0.95 ${(mid[1] * 0.4).toFixed(3)} ${mid[2].toFixed(1)}))`
        : `linear-gradient(to right, hsl(${S.hue} 90% 20%), hsl(${S.hue} 90% 50%), hsl(${S.hue} 90% 80%))`;
    case "opacity":
      return `linear-gradient(to right, transparent, ${midCss}), repeating-conic-gradient(#8885 0 25%, transparent 0 50%) 0 0 / 8px 8px`;
    case "hueRange":
      return `linear-gradient(to right, hsl(${S.hue} 90% 55%), hsl(${S.hue + 60} 90% 55%), hsl(${S.hue + 120} 90% 55%), hsl(${S.hue + 180} 90% 55%))`;
    default:
      return null;
  }
}
