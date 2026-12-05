import { expect, test, type Page } from "@playwright/test";

const hash = (page: Page) => page.evaluate(() => window.chromatophores!.canvasHash());
const time = (page: Page) => page.evaluate(() => window.chromatophores!.engine.time);

test.describe("timeline", () => {
  test("scrubbing back replays the same piece; forward continues it; both undoable", async ({ page, context }) => {
    await page.goto("/?debug&paused&seed=4");
    await page.evaluate(() => window.chromatophores!.advance(4000));
    const at4 = await hash(page);
    await expect(page.locator("#tlMax")).toHaveText("0:04");          // timeline caught up
    await page.locator("#tlRange").fill("2000");                       // drag back to 0:02
    await expect.poll(() => time(page)).toBe(2000);
    const at2 = await hash(page);

    // The same moment, rendered fresh from the seed, is identical
    const fresh = await context.newPage();
    await fresh.goto("/?debug&paused&seed=4");
    await fresh.evaluate(() => window.chromatophores!.advance(2000, 50));
    expect(await hash(fresh)).toBe(at2);

    await page.evaluate(() => window.chromatophores!.seek(3500));       // forward again
    await fresh.evaluate(() => window.chromatophores!.advance(1500, 50));
    expect(await hash(page)).toBe(await hash(fresh));

    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    expect(await hash(page)).toBe(at4);
    expect(await time(page)).toBe(4000);
  });
});

test.describe("rendering backends", () => {
  test("WebGL and Canvas 2D draw the same picture", async ({ page }) => {
    await page.setViewportSize({ width: 700, height: 450 });
    await page.goto("/?debug&paused&seed=21");
    const looks = [
      {},
      { shape: "arc", style: "fill", glow: true, background: "#000000", opacity: 40 },
      { shape: "diamond", lineWidth: 2, symmetry: 6, mirror: true },
      { shape: "cross", style: "fill", blend: "multiply", background: "#f4efe6", opacity: 50, pixelSize: 10 },
    ];
    for (const look of looks) {
      const diff = await page.evaluate(async look => {
        const c = window.chromatophores!;
        const canvas = document.querySelector<HTMLCanvasElement>("#canvas")!;
        const ctx = canvas.getContext("2d")!;
        const render = (backend: "canvas" | "webgl") => {
          c.store.set({ ...look } as never, "system");
          if (c.renderer.setBackend(backend) !== backend) throw new Error(`${backend} unavailable`);
          c.renderer.paintBackground(1);
          c.engine.restart(21);
          c.advance(2500, 50);
          return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        };
        const a = render("canvas"), b = render("webgl");
        let sum = 0, big = 0, n = 0;
        for (let i = 0; i < a.length; i += 4) for (let k = 0; k < 3; k++) { const d = Math.abs(a[i + k]! - b[i + k]!); sum += d; if (d > 64) big++; n++; }
        return { mean: sum / n, big: big / n };
      }, look);
      expect(diff.mean, JSON.stringify(look)).toBeLessThan(3);      // out of 255
      expect(diff.big, JSON.stringify(look)).toBeLessThan(0.01);    // < 1% of channels visibly off
    }
  });

  test("the Drawing preference switches backend and is remembered", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("radio", { name: "All controls" }).click();
    await page.locator("#p-renderer").selectOption("webgl");
    await expect(page.locator("#stats")).toContainText("WebGL");
    await page.reload();
    await expect(page.locator("#p-renderer")).toHaveValue("webgl");
    await expect(page.locator("#stats")).toContainText("WebGL");
    await page.locator("#p-renderer").selectOption("canvas");
    await expect(page.locator("#stats")).not.toContainText("WebGL");
  });
});

test.describe("installable, offline", () => {
  test("manifest and icons are served and valid", async ({ page, request }) => {
    await page.goto("/");
    const href = await page.locator('link[rel="manifest"]').getAttribute("href");
    const res = await request.get(href!);
    expect(res.ok()).toBe(true);
    const m = await res.json();
    expect(m).toMatchObject({ name: "Chromatophores", display: "standalone", start_url: "./" });
    for (const icon of m.icons) expect((await request.get(icon.src)).ok(), icon.src).toBe(true);
    expect(m.icons.some((i: { purpose?: string }) => i.purpose === "maskable")).toBe(true);
  });

  test("works offline after the first visit", async ({ page, context }) => {
    await page.goto("/");
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();                                                // now controlled by the worker
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.setOffline(true);
    await page.reload();
    await expect(page).toHaveTitle("Chromatophores");
    await expect(page.locator("#stats")).toContainText("fps");
    await page.goto("/?seed=99#garbage");                               // other URLs of the app work too
    await expect(page.locator("#stats")).toContainText("fps");
    await context.setOffline(false);
  });
});
