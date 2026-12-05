import { describe, expect, it } from "vitest";
import { QualityController } from "../src/quality";
import type { Renderer } from "../src/renderer";

/** A stand-in renderer: WebGL availability and per-backend cost are configurable. */
function fake(webglAvailable: boolean) {
  const r = {
    backend: "canvas" as "canvas" | "webgl", dprCap: 2, halos: true, resizes: 0,
    setBackend(want: "canvas" | "webgl") { this.backend = want === "webgl" && webglAvailable ? "webgl" : "canvas"; return this.backend; },
    resize() { this.resizes++; },
  };
  return r;
}
/** Feed frames of a given cost for `ms` milliseconds. */
const feed = (q: QualityController, ms: number, cost: () => number) => { for (let t = 0; t < ms; t += 16) q.sample(cost(), 16); };

describe("QualityController", () => {
  it("leaves things alone when there's headroom", () => {
    const r = fake(true);
    const q = new QualityController(r as unknown as Renderer, "auto", () => {}, () => 2, () => r.resize());
    feed(q, 20000, () => 4);
    expect(r).toMatchObject({ backend: "canvas", dprCap: 2, halos: true });
  });

  it("Auto tries WebGL under load and keeps it when it's faster", () => {
    const r = fake(true);
    const q = new QualityController(r as unknown as Renderer, "auto", () => {}, () => 2, () => r.resize());
    feed(q, 6000, () => (r.backend === "webgl" ? 4 : 30));
    expect(r.backend).toBe("webgl");
    expect(r.dprCap).toBe(2); // WebGL alone fixed it
  });

  it("rejects WebGL when it isn't faster here, then lowers resolution, then halos", () => {
    const r = fake(true);
    const q = new QualityController(r as unknown as Renderer, "auto", () => {}, () => 2, () => r.resize());
    feed(q, 4000, () => 30);
    expect(r.backend).toBe("canvas");          // trial failed → back to canvas
    feed(q, 2000, () => 30);
    expect(r.dprCap).toBe(1);
    expect(r.resizes).toBe(1);
    feed(q, 2000, () => 30);
    expect(r.halos).toBe(false);
    expect(q.state.reduced).toBe(true);
  });

  it("recovers step by step when headroom returns", () => {
    const r = fake(false);
    const q = new QualityController(r as unknown as Renderer, "canvas", () => {}, () => 2, () => r.resize());
    feed(q, 5000, () => 30);
    expect(r).toMatchObject({ dprCap: 1, halos: false });
    feed(q, 7000, () => 2);
    expect(r.halos).toBe(true);
    feed(q, 7000, () => 2);
    expect(r.dprCap).toBe(2);
    expect(q.state.reduced).toBe(false);
  });

  it("Canvas preference never switches to WebGL; WebGL preference starts there", () => {
    const a = fake(true);
    feed(new QualityController(a as unknown as Renderer, "canvas", () => {}, () => 1, () => a.resize()), 6000, () => 30);
    expect(a.backend).toBe("canvas");
    const b = fake(true);
    new QualityController(b as unknown as Renderer, "webgl", () => {}, () => 1, () => b.resize());
    expect(b.backend).toBe("webgl");
  });

  it("doesn't lower resolution on 1× screens", () => {
    const r = fake(false);
    const q = new QualityController(r as unknown as Renderer, "auto", () => {}, () => 1, () => r.resize());
    feed(q, 3000, () => 30);
    expect(r.dprCap).toBe(2);
    expect(r.halos).toBe(false);
  });
});
