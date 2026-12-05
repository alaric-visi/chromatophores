import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const hash = (page: Page) => page.evaluate(() => window.chromatophores!.canvasHash());
const count = (page: Page) => page.evaluate(() => window.chromatophores!.engine.sim.count);
const advanced = (page: Page) => page.getByRole("radio", { name: "All controls" }).click();
/** PNG width/height from the IHDR header. */
const pngSize = (buf: Buffer) => ({ width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) });

test.describe("done-when: emitters + symmetry, reproduced from a link, recorded", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test("a piece made of emitters and symmetry replays exactly from its share link", async ({ page, context }) => {
    await page.goto("/?debug&paused&seed=11");
    await page.keyboard.press("5");                                    // Place emitters
    await page.mouse.click(300, 250);
    await page.mouse.click(500, 420);
    await expect(page.locator(".emitter")).toHaveCount(2);
    await page.locator("#r-symmetry").fill("4");
    await page.locator("input[data-key=mirror]").check();
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await expect(page.locator("#toastMsg")).toContainText("Link copied");
    const url = await page.evaluate(() => navigator.clipboard.readText());

    // Replay the original from its seed, then compare with the link opened elsewhere
    await page.keyboard.press("Home");
    await page.evaluate(() => window.chromatophores!.advance(3000));
    const original = await hash(page);
    expect(await page.evaluate(() => window.chromatophores!.engine.sim.particles.length)).toBeGreaterThan(20);

    const other = await context.newPage();
    await other.goto(url.replace("#", "?debug&paused#"));
    await expect(other.locator("#r-symmetry")).toHaveValue("4");
    await other.evaluate(() => window.chromatophores!.advance(3000));
    expect(await hash(other)).toBe(original);
  });

  test("record a video of it", async ({ page }) => {
    await page.goto("/?seed=11");
    await page.keyboard.press("e");
    const dlg = page.getByRole("dialog", { name: "Export" });
    await expect(dlg).toBeVisible();
    test.skip(await dlg.getByRole("button", { name: /Record video/ }).isDisabled(), "MediaRecorder unavailable in this browser");
    await dlg.getByRole("button", { name: /Record video/ }).click();
    await expect(page.locator("#rec")).toBeVisible();
    await page.waitForTimeout(1500);
    const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("v")]);
    expect(download.suggestedFilename()).toMatch(/^chromatophores-11-\d+\.(webm|mp4)$/);
    const bytes = readFileSync((await download.path())!).length;
    expect(bytes).toBeGreaterThan(1000);
    await expect(page.locator("#rec")).toBeHidden();
  });
});

test("hi-res PNG is re-rendered at the size it promises", async ({ page }) => {
  await page.goto("/?seed=3");
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Export…" }).click();
  const label = await page.locator("#exPng2Size").innerText();
  const [w, h] = label.split("×").map(v => Number(v.trim()));
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /PNG 2×/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/-2x\.png$/);
  expect(pngSize(readFileSync((await download.path())!))).toEqual({ width: w, height: h });
});

test("hi-res notes when a piece has been hand-painted", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("e");
  await expect(page.locator("#exNote")).toContainText("match the screen");
  await page.keyboard.press("Escape");
  await page.mouse.move(300, 300); await page.mouse.down(); await page.mouse.move(340, 320, { steps: 5 }); await page.mouse.up();
  await page.keyboard.press("e");
  await expect(page.locator("#exNote")).toContainText("will differ");
});

test("brush strokes are undoable; erase clears pixels and particles", async ({ page }) => {
  await page.goto("/?debug&paused&seed=5");
  await page.evaluate(() => {
    const c = window.chromatophores!, w = c.renderer.screenToWorld(400, 350);
    c.engine.sim.spawn(c.engine.world(), 200, w.x, w.y);
    c.advance(1000);
  });
  const before = await hash(page);
  await page.keyboard.press("4");                                      // Erase
  await expect(page.getByRole("radio", { name: "Erase pixels" })).toHaveAttribute("aria-checked", "true");
  const n0 = await count(page);
  await page.mouse.move(250, 350); await page.mouse.down();
  await page.mouse.move(550, 350, { steps: 30 }); await page.mouse.up();
  expect(await count(page)).toBeLessThan(n0);
  expect(await hash(page)).not.toBe(before);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await hash(page)).toBe(before);
  await expect(page.locator("#toastMsg")).toHaveText("Undid Erase");
});

test("attract and repel change where pixels go", async ({ page }) => {
  const spread = async (key: string) => {
    await page.goto("/?debug&paused&seed=9");
    await page.keyboard.press(key);
    await page.evaluate(() => { const c = window.chromatophores!; c.engine.sim.spawn(c.engine.world(), 300, 400, 300); });
    await page.mouse.move(400, 300); await page.mouse.down();
    await page.evaluate(() => window.chromatophores!.advance(800));
    await page.mouse.up();
    return page.evaluate(() => {
      const ps = window.chromatophores!.engine.sim.particles, w = window.chromatophores!.renderer.screenToWorld(400, 300);
      return ps.reduce((s, p) => s + Math.hypot(p.x - w.x, p.y - w.y), 0) / ps.length;
    });
  };
  expect(await spread("2")).toBeLessThan(await spread("3"));
});

test("emitters: keyboard nudge and delete, editor changes rate and palette", async ({ page }) => {
  await page.goto("/");
  await advanced(page);
  await page.keyboard.press("5");
  await page.mouse.click(400, 300);
  const marker = page.locator(".emitter").first();
  const enc = () => page.evaluate(() => JSON.parse(localStorage.getItem("chromatophores") ?? "{}").emitters as string);
  await page.waitForTimeout(300);
  const x0 = Number((await enc()).split(":")[0]);
  await marker.focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(300);
  expect(Number((await enc()).split(":")[0])).toBe(x0 + 10);
  await page.locator("#em-rate").fill("8");
  await page.locator("#em-palette").selectOption("reef");
  await page.waitForTimeout(300);
  expect(await enc()).toMatch(/:8:4:reef$/);
  await marker.focus();
  await page.keyboard.press("Delete");
  await expect(page.locator(".emitter")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".emitter")).toHaveCount(1);
});

test("Alt-click places an emitter in any brush mode", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.down("Alt");
  await page.mouse.click(300, 300);
  await page.keyboard.up("Alt");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("chromatophores") ?? "{}").emitters)).toMatch(/^\d+:\d+:3:4:main$/);
});

test("dropping an image switches to the Image movement and remembers it", async ({ page }) => {
  await page.goto("/");
  await advanced(page);
  await page.evaluate(async () => {
    const c = document.createElement("canvas"); c.width = 64; c.height = 64;
    const x = c.getContext("2d")!; x.fillStyle = "#000"; x.fillRect(0, 0, 64, 64); x.fillStyle = "#fff"; x.beginPath(); x.arc(32, 32, 20, 0, 7); x.fill();
    const blob = await new Promise<Blob>(r => c.toBlob(b => r(b!), "image/png"));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], "circle.png", { type: "image/png" }));
    document.querySelector("#canvas")!.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole("radio", { name: "Follow an image" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".img-status")).toHaveText("circle.png");
  await page.reload();
  await expect(page.locator(".img-status")).toHaveText("circle.png");
  await page.getByRole("button", { name: "Clear image" }).click();
  await expect(page.locator(".img-status")).toContainText("No image yet");
});

test("palette stops can be dragged to new positions", async ({ page }) => {
  await page.goto("/");
  await advanced(page);
  await page.getByRole("radio", { name: "Custom palette" }).click();
  const handle = page.locator(".stop-handle").nth(1);
  const bar = (await page.locator(".stopbar").boundingBox())!;
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width * 0.2, hb.y + hb.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const stops = await page.evaluate(() => JSON.parse(localStorage.getItem("chromatophores") ?? "{}").customStops as string);
  expect(stops).toMatch(/@0\.(1|2)\d*/);
  await handle.focus();
  await page.keyboard.press("ArrowRight");
  await expect(handle).toHaveAttribute("aria-label", /position: (2|3)\d%/);
});

test("Replay restarts the piece from its seed", async ({ page }) => {
  await page.goto("/?debug&paused&seed=77");
  await page.evaluate(() => window.chromatophores!.advance(1500));
  const a = await hash(page);
  await page.evaluate(() => window.chromatophores!.advance(1500));
  await page.keyboard.press("Home");
  expect(await page.evaluate(() => window.chromatophores!.engine.time)).toBe(0);
  await page.evaluate(() => window.chromatophores!.advance(1500));
  expect(await hash(page)).toBe(a);
});
