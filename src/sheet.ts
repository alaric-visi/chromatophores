// On small screens the panel becomes a bottom sheet with three heights: peek (header only),
// half, and full. Drag the header to resize (it snaps to the nearest height), or tap / press
// the grab handle to step through them. The chosen height is remembered.
import type { Prefs, SheetState } from "./prefs";

export const SHEET_QUERY = "(max-width: 640px)";
const ORDER: SheetState[] = ["peek", "half", "full"];

/** Pixel height of each sheet state for a given viewport height and header height. */
export function sheetHeights(viewH: number, peekH: number): Record<SheetState, number> {
  return { peek: peekH, half: Math.round(viewH * 0.5), full: viewH - 48 };
}

/** The state whose height is nearest to `h`. */
export function nearestSheet(h: number, heights: Record<SheetState, number>): SheetState {
  return ORDER.reduce((best, s) => (Math.abs(heights[s] - h) < Math.abs(heights[best] - h) ? s : best), "peek");
}

export function attachSheet(panel: HTMLElement, prefs: Prefs, save: () => void): void {
  const mq = window.matchMedia(SHEET_QUERY);
  const header = panel.querySelector<HTMLElement>("header")!;
  const grab = panel.querySelector<HTMLButtonElement>(".grab")!;
  const peekHeight = () => header.offsetHeight + (panel.querySelector<HTMLElement>(".mode")?.offsetHeight ?? 0) + 4;

  const apply = () => {
    if (mq.matches) {
      panel.dataset.sheet = prefs.sheet;
      panel.style.setProperty("--peek-h", `${peekHeight()}px`);
    } else {
      delete panel.dataset.sheet;
    }
    grab.setAttribute("aria-label", `Resize controls (now ${prefs.sheet === "peek" ? "minimised" : prefs.sheet === "half" ? "half height" : "full height"})`);
  };
  const set = (s: SheetState) => { prefs.sheet = s; save(); apply(); };
  const next = () => set(ORDER[(ORDER.indexOf(prefs.sheet) + 1) % ORDER.length]!);

  let suppressClick = false; // a drag that started on the handle shouldn't also count as a tap
  grab.addEventListener("click", () => { if (suppressClick) { suppressClick = false; return; } next(); });

  // Drag anywhere on the header (except its buttons) to resize
  let drag: { y: number; h: number; id: number; moved: boolean } | null = null;
  header.addEventListener("pointerdown", e => {
    if (!mq.matches || (e.target as HTMLElement).closest("button:not(.grab)")) return;
    // Capture only once it's clearly a drag, so a plain tap still clicks the grab handle.
    drag = { y: e.clientY, h: panel.getBoundingClientRect().height, id: e.pointerId, moved: false };
  });
  header.addEventListener("pointermove", e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dy) > 6) {
      drag.moved = true;
      header.setPointerCapture(e.pointerId);
      panel.classList.add("dragging");
    }
    if (drag.moved) panel.style.height = `${Math.max(peekHeight(), Math.min(window.innerHeight - 48, drag.h - dy))}px`;
  });
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { moved } = drag;
    drag = null;
    panel.classList.remove("dragging");
    if (moved) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      const h = panel.getBoundingClientRect().height;
      panel.style.height = "";
      set(nearestSheet(h, sheetHeights(window.innerHeight, peekHeight())));
    }
    // (a tap without movement on the grab handle is handled by its click listener)
  };
  header.addEventListener("pointerup", end);
  header.addEventListener("pointercancel", end);

  mq.addEventListener?.("change", apply);
  window.addEventListener("resize", apply);
  apply();
}
