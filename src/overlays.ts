// DOM overlays on the canvas: the brush ring (shows where and how wide painting lands) and the
// first-run "drag to paint" hint. Both ignore pointer events, so they never block painting.

export interface BrushRing {
  /** Move the ring to a screen position with a diameter in CSS px. */
  show(x: number, y: number, diameter: number, active: boolean, mode?: string): void;
  hide(): void;
}

export function createBrushRing(): BrushRing {
  const ring = document.createElement("div");
  ring.id = "brush";
  ring.setAttribute("aria-hidden", "true");
  document.body.append(ring);
  return {
    show(x, y, d, active, mode = "emit") {
      ring.dataset.mode = mode;
      ring.style.width = ring.style.height = `${d}px`;
      ring.style.transform = `translate(${x - d / 2}px, ${y - d / 2}px)`;
      ring.classList.toggle("active", active);
      ring.classList.add("on");
    },
    hide() { ring.classList.remove("on", "active"); },
  };
}

/** Shows the hint until the first stroke. `onDismiss` is called once, so the caller can remember it. */
export function showFirstRunHint(canvas: HTMLCanvasElement, onDismiss: () => void): void {
  const hint = document.createElement("div");
  hint.id = "hint";
  hint.setAttribute("role", "note");
  const coarse = window.matchMedia?.("(pointer: coarse)").matches;
  hint.innerHTML = `<span class="hint-dot" aria-hidden="true"></span>${coarse ? "Drag your finger" : "Click and drag"} to paint`;
  document.body.append(hint);
  requestAnimationFrame(() => hint.classList.add("on"));

  const dismiss = () => {
    canvas.removeEventListener("pointerdown", dismiss);
    hint.classList.remove("on");
    setTimeout(() => hint.remove(), 400);
    onDismiss();
  };
  canvas.addEventListener("pointerdown", dismiss);
}
