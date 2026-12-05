// Panel chrome around the controls: header, action buttons, dialogs, toasts, banner.
// The controls themselves live in controls.ts.
import { buildControls, el, type Change, type ControlHooks, type Look } from "./controls";
import { createLogo } from "./logo";
import { SHORTCUTS, chordFor, formatChord, type CommandId } from "./keymap";
import type { Prefs } from "./prefs";
import type { Settings } from "./settings";
import type { Store } from "./store";

export type { ChangeMeta } from "./controls";

/** Everything the UI can trigger: all keyboard commands, plus Reset (button only). */
export type ActionId = Exclude<CommandId, "panel" | "help"> | "reset";

export interface UIHandlers {
  change: Change;
  actions: Record<ActionId, () => void>;
}

export interface HistoryView {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
}

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface UI {
  /** Show a short message; with an action (e.g. Undo) it stays longer and is clickable. */
  toast(msg: string, action?: ToastAction): void;
  showShortcuts(): void;
  showShareDialog(url: string): void;
  showBanner(text: string, onKeep: () => void, onRestore: () => void): void;
  hideBanner(): void;
  setStats(text: string): void;
  setSeed(seed: number): void;
  setPaused(paused: boolean): void;
  setHistory(h: HistoryView): void;
  togglePanel(): void;
  /** Show a file (image or video) the user can save by hand. */
  showFile(url: string, kind: "image" | "video"): void;
  hideSnapshot(): void;
  openExport(): void;
  /** Redraw the panel's pixel preview (background or theme changed). */
  refreshPreview(): void;
  /** Re-sync every control (after state outside the store changed, e.g. the brush). */
  sync(): void;
}

/** Panel buttons, in grid order (3 per row). */
const ACTIONS: [ActionId, string][] = [
  ["pause", "Pause"], ["clear", "Clear"], ["randomise", "Randomise"],
  ["export", "Export…"], ["share", "Share"], ["reset", "Reset"],
];

const withKey = (label: string, id: CommandId | "reset") => {
  const k = id === "reset" ? "" : chordFor(id);
  return k ? `${label} (${k})` : label;
};

function must<T extends Element>(sel: string): T {
  const e = document.querySelector<T>(sel);
  if (!e) throw new Error(`Missing element ${sel}`);
  return e;
}

export function createUI(store: Store<Settings>, h: UIHandlers, prefs: Prefs, savePrefs: () => void, look: () => Look, hooks: ControlHooks): UI {
  const panel = must<HTMLElement>("#panel");
  const stats = must<HTMLElement>("#stats");
  const toastEl = must<HTMLElement>("#toast");
  const toastMsg = must<HTMLElement>("#toastMsg");
  const toastAction = must<HTMLButtonElement>("#toastAction");
  const shot = must<HTMLDialogElement>("#shot");
  const shotImg = must<HTMLImageElement>("#shotImg");
  const shareDlg = must<HTMLDialogElement>("#shareDlg");
  const shareUrl = must<HTMLInputElement>("#shareUrl");
  const keysDlg = must<HTMLDialogElement>("#keysDlg");
  const presetsDlg = must<HTMLDialogElement>("#presetsDlg");
  const exportDlg = must<HTMLDialogElement>("#exportDlg");
  const shotVideo = must<HTMLVideoElement>("#shotVideo");
  const shotHint = must<HTMLElement>("#shotHint");
  const banner = must<HTMLElement>("#banner");
  const controls = buildControls(panel, store, h.change, prefs, savePrefs, look, hooks);
  panel.querySelector("h1")?.prepend(createLogo(store));

  const buttons = {} as Record<ActionId, HTMLButtonElement>;
  const makeButton = (id: ActionId, label: string) => {
    const b = el("button", { type: "button", textContent: label });
    b.dataset.action = id;
    b.title = withKey(label.replace(/[↶↷]/g, "").trim(), id);
    b.addEventListener("click", () => h.actions[id]());
    buttons[id] = b;
    return b;
  };

  const historyBox = must<HTMLElement>(".history");
  historyBox.append(makeButton("undo", "↶ Undo"), makeButton("redo", "Redo ↷"));
  const actionsBox = must<HTMLElement>(".actions");
  for (const [id, label] of ACTIONS) actionsBox.append(makeButton(id, label));

  // --- panel chrome ---
  const togglePanel = () => {
    const hidden = panel.classList.toggle("hidden");
    panel.toggleAttribute("inert", hidden);
  };
  const headButton = (sel: string, id: CommandId, label: string, fn: () => void) => {
    const b = must<HTMLButtonElement>(sel);
    b.title = withKey(label, id);
    b.addEventListener("click", fn);
  };
  headButton("#hideBtn", "panel", "Hide controls", togglePanel);
  headButton("#showBtn", "panel", "Show controls", togglePanel);
  headButton("#fsBtn", "fullscreen", "Fullscreen", () => h.actions.fullscreen());
  headButton("#presetsBtn", "presets", "Presets gallery", () => h.actions.presets());

  // --- dialogs ---
  // Clicking the backdrop (outside the dialog box) closes any dialog.
  for (const d of [shot, shareDlg, keysDlg, presetsDlg, exportDlg]) {
    d.addEventListener("click", e => {
      const r = d.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (!inside && e.target === d) d.close();
    });
  }
  const openModal = (d: HTMLDialogElement) => { if (!d.open) d.showModal(); };
  const hideSnapshot = () => shot.close();
  shot.addEventListener("close", () => { shotVideo.pause(); });

  // Shortcuts sheet, generated from the same table the key handler uses.
  const keysList = must<HTMLElement>("#keysList");
  let lastGroup = "";
  for (const sc of SHORTCUTS) {
    if (sc.group !== lastGroup) { keysList.append(el("h3", {}, sc.group)); lastGroup = sc.group; }
    const chords = el("span", { className: "chords" });
    sc.chords.forEach((c, i) => {
      if (i) chords.append(el("span", {}, "or"));
      chords.append(el("kbd", {}, formatChord(c)));
    });
    keysList.append(chords, el("span", {}, sc.label));
  }
  keysList.append(el("span", { className: "chords" }, el("kbd", {}, "Esc")), el("span", {}, "Close a dialog"));
  must<HTMLButtonElement>("#helpBtn").addEventListener("click", () => openModal(keysDlg));

  must<HTMLButtonElement>("#shareCopy").addEventListener("click", async () => {
    shareUrl.select();
    try { await navigator.clipboard.writeText(shareUrl.value); toast("Link copied"); shareDlg.close(); }
    catch { toast("Press ⌘C / Ctrl+C to copy"); }
  });

  // --- toast ---
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let toastRun: (() => void) | null = null;
  toastAction.addEventListener("click", () => {
    const run = toastRun;
    hideToast();
    run?.();
  });
  function hideToast() {
    toastEl.classList.remove("show", "has-action");
    toastRun = null;
  }
  const toast = (msg: string, action?: ToastAction) => {
    toastMsg.textContent = msg;
    toastAction.hidden = !action;
    toastAction.textContent = action?.label ?? "";
    toastRun = action?.run ?? null;
    toastEl.classList.toggle("has-action", !!action);
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, action ? 5000 : 1400);
  };

  // --- shared-piece banner ---
  const bannerText = must<HTMLElement>("#bannerText");
  const bannerKeep = must<HTMLButtonElement>("#bannerKeep");
  const bannerRestore = must<HTMLButtonElement>("#bannerRestore");
  const hideBanner = () => { banner.hidden = true; bannerKeep.onclick = bannerRestore.onclick = null; };

  return {
    refreshPreview: () => controls.refreshPreview(),
    sync: () => controls.sync(),
    toast,
    togglePanel,
    hideSnapshot,
    hideBanner,
    showShortcuts: () => openModal(keysDlg),
    showShareDialog: url => { shareUrl.value = url; openModal(shareDlg); shareUrl.select(); },
    showBanner: (text, onKeep, onRestore) => {
      bannerText.textContent = text;
      bannerKeep.onclick = () => { hideBanner(); onKeep(); };
      bannerRestore.onclick = () => { hideBanner(); onRestore(); };
      banner.hidden = false;
    },
    setStats: text => { stats.textContent = text; },
    setSeed: seed => { stats.title = `Seed ${seed}`; stats.dataset.seed = String(seed); },
    setPaused: paused => { buttons.pause.textContent = paused ? "Play" : "Pause"; },
    setHistory: v => {
      buttons.undo.disabled = !v.canUndo;
      buttons.redo.disabled = !v.canRedo;
      buttons.undo.title = v.undoLabel ? withKey(`Undo ${v.undoLabel}`, "undo") : "Nothing to undo";
      buttons.redo.title = v.redoLabel ? withKey(`Redo ${v.redoLabel}`, "redo") : "Nothing to redo";
    },
    showFile: (url, kind) => {
      shotImg.hidden = kind !== "image";
      shotVideo.hidden = kind !== "video";
      if (kind === "image") shotImg.src = url; else { shotVideo.src = url; void shotVideo.play().catch(() => {}); }
      shotHint.innerHTML = `Right-click (or long-press) and choose <b>Save ${kind === "image" ? "image" : "video"}</b>.`;
      openModal(shot);
    },
    openExport: () => openModal(exportDlg),
  };
}
