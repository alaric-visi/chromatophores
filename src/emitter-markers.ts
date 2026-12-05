// On-canvas markers for placed emitters, shown while the "Place" brush is active.
// Each marker is a real button: click to select, drag to move, arrow keys to nudge, Delete to remove.
import { el } from "./controls";
import { formatEmitters, parseEmitters, type Emitter } from "./emitters";
import type { Fit, Size } from "./renderer";

export interface MarkerHost {
  emitters(): string;
  setEmitters(encoded: string, label: string, coalesceKey: string): void;
  fit(): Fit;
  world(): Size;
  cell(): number;
  selected(): number;
  select(i: number): void;
}

export interface Markers {
  render(visible: boolean): void;
}

export function createMarkers(host: MarkerHost): Markers {
  const layer = el("div", { id: "emitters" });
  layer.setAttribute("aria-label", "Emitters");
  document.body.append(layer);

  const toScreen = (e: Emitter) => {
    const f = host.fit();
    return [e.x * f.scale + f.x, e.y * f.scale + f.y] as const;
  };
  const write = (list: Emitter[], label: string, key: string) => host.setEmitters(formatEmitters(list), label, key);

  let visible = false;
  const render = (show: boolean) => {
    visible = show;
    const list = parseEmitters(host.emitters());
    layer.hidden = !show;
    if (!show) return;
    while (layer.children.length > list.length) layer.lastElementChild!.remove();
    while (layer.children.length < list.length) layer.append(makeMarker(layer.children.length));
    list.forEach((e, i) => {
      const m = layer.children[i] as HTMLButtonElement;
      const [x, y] = toScreen(e);
      m.style.transform = `translate(${x}px, ${y}px)`;
      m.classList.toggle("on", host.selected() === i);
      m.setAttribute("aria-label", `Emitter ${i + 1}: ${e.rate} bursts a second, ${e.count} per burst${e.palette !== "main" ? `, ${e.palette} palette` : ""}. Arrow keys move, Delete removes.`);
      m.setAttribute("aria-pressed", String(host.selected() === i));
    });
  };

  function makeMarker(i: number): HTMLButtonElement {
    const m = el("button", { type: "button", className: "emitter" });
    m.addEventListener("pointerdown", ev => {
      ev.preventDefault();
      ev.stopPropagation();
      host.select(i);
      m.setPointerCapture(ev.pointerId);
      m.focus();
      const move = (pe: PointerEvent) => {
        const f = host.fit(), w = host.world(), list = parseEmitters(host.emitters()), e = list[i];
        if (!e) return;
        e.x = Math.round(Math.min(w.width, Math.max(0, (pe.clientX - f.x) / f.scale)));
        e.y = Math.round(Math.min(w.height, Math.max(0, (pe.clientY - f.y) / f.scale)));
        write(list, "Move emitter", `em:move:${i}`);
      };
      const up = () => { m.removeEventListener("pointermove", move); m.removeEventListener("pointerup", up); render(visible); };
      m.addEventListener("pointermove", move);
      m.addEventListener("pointerup", up);
      render(visible);
    });
    m.addEventListener("keydown", ev => {
      const list = parseEmitters(host.emitters()), e = list[i];
      if (!e) return;
      const step = host.cell() * (ev.shiftKey ? 5 : 1);
      const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (d[ev.key]) {
        ev.preventDefault();
        ev.stopPropagation();
        const w = host.world();
        e.x = Math.min(w.width, Math.max(0, e.x + d[ev.key]![0]));
        e.y = Math.min(w.height, Math.max(0, e.y + d[ev.key]![1]));
        write(list, "Move emitter", `em:move:${i}`);
      } else if (ev.key === "Delete" || ev.key === "Backspace") {
        ev.preventDefault();
        ev.stopPropagation();
        list.splice(i, 1);
        host.select(-1);
        write(list, "Delete emitter", `em:del:${Date.now()}`);
      }
    });
    return m;
  }

  return { render };
}
