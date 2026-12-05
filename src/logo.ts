// The panel's mark: a 5×5 grid of pixels in the current palette. A few cells slowly "drift"
// (fade in and out), like the canvas itself. It recolours whenever the palette changes, and
// is still when reduced motion is requested.
import { labToLch } from "./colour";
import { paletteGradient } from "./renderer";
import type { Settings } from "./settings";
import type { Store } from "./store";

const SVG = "http://www.w3.org/2000/svg";
/** Opacity per cell: a soft diagonal drift from top-left to bottom-right, with a few gaps. */
const PATTERN = [
  1, .8, .5, 0, .25,
  .8, 1, .7, .4, 0,
  .45, .7, 1, .75, .4,
  0, .4, .75, 1, .8,
  .25, 0, .45, .8, 1,
];
/** Cells that animate (index → animation delay, seconds). */
const DRIFTERS: Record<number, number> = { 3: 0, 9: 1.3, 15: 2.1, 21: 0.7, 4: 2.9, 20: 1.8 };

export function createLogo(store: Store<Settings>): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 25 25");
  svg.setAttribute("class", "logo");
  svg.setAttribute("aria-hidden", "true");
  const cells = PATTERN.map((o, i) => {
    const r = document.createElementNS(SVG, "rect");
    r.setAttribute("x", String((i % 5) * 5 + 0.5));
    r.setAttribute("y", String(Math.floor(i / 5) * 5 + 0.5));
    r.setAttribute("width", "4");
    r.setAttribute("height", "4");
    r.setAttribute("rx", "0.8");
    r.style.opacity = String(o || 0.12);
    if (i in DRIFTERS) { r.classList.add("drift"); r.style.animationDelay = `${DRIFTERS[i]}s`; }
    svg.append(r);
    return r;
  });
  const paint = () => {
    const S = store.get();
    const g = paletteGradient(S);
    cells.forEach((r, i) => {
      const t = ((i % 5) + Math.floor(i / 5)) / 8; // along the diagonal
      if (g) {
        const [L, C, H] = labToLch(g.at(t));
        r.style.fill = `oklch(${Math.min(0.85, Math.max(0.45, L)).toFixed(3)} ${C.toFixed(3)} ${((H + S.hue) % 360).toFixed(1)})`;
      } else {
        r.style.fill = `hsl(${(S.hue + (t * 2 - 1) * S.hueRange + 360) % 360} 85% 55%)`;
      }
    });
  };
  store.subscribe((_s, changed) => {
    if (changed.has("palette") || changed.has("customStops") || changed.has("hue") || changed.has("hueRange")) paint();
  });
  paint();
  return svg;
}
