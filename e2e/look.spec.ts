import { expect, test, type Page } from "@playwright/test";

const advanced = (page: Page) => page.getByRole("radio", { name: "All controls" }).click();
const hash = (page: Page) => page.evaluate(() => window.chromatophores!.canvasHash());
const pixelAt = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const c = document.querySelector<HTMLCanvasElement>("#canvas")!;
  return Array.from(c.getContext("2d")!.getImageData(x!, y!, 1, 1).data);
}, [x, y]);

test("choosing a palette changes the canvas, the logo and the caption", async ({ page }) => {
  await page.goto("/?debug&paused&seed=3");
  await page.evaluate(() => window.chromatophores!.advance(1500));
  const before = await hash(page);
  const logoBefore = await page.locator(".logo rect").first().evaluate(r => getComputedStyle(r).fill);
  await page.getByRole("radio", { name: "Ocean palette" }).click();
  await expect(page.locator(".swatch-name")).toHaveText("Ocean");
  await page.evaluate(() => window.chromatophores!.advance(500));
  expect(await hash(page)).not.toBe(before);
  expect(await page.locator(".logo rect").first().evaluate(r => getComputedStyle(r).fill)).not.toBe(logoBefore);
  await page.getByRole("radio", { name: "Neon palette" }).hover();
  await expect(page.locator(".swatch-name")).toHaveText("Neon");
});

test("custom palette: starts from the current palette, accepts pasted colours, edits are undoable", async ({ page }) => {
  await page.goto("/");
  await advanced(page);
  await page.getByRole("radio", { name: "Ocean palette" }).click();
  await page.getByRole("radio", { name: "Custom palette" }).click();
  const stops = page.locator(".custom-editor .stop");
  await expect(stops).toHaveCount(3);
  await expect(stops.first()).toHaveValue("#1e88e5");                     // copied from Ocean

  await page.getByRole("button", { name: "Paste…" }).click();
  await page.getByLabel("Paste colours").fill("https://coolors.co/264653-2a9d8f-e9c46a-f4a261-e76f51");
  await page.getByLabel("Paste colours").press("Enter");
  await expect(stops).toHaveCount(5);
  await expect(stops.nth(4)).toHaveValue("#e76f51");

  await page.getByRole("button", { name: "+" }).click();
  await expect(stops).toHaveCount(6);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(stops).toHaveCount(5);
});

test("Hue palette still uses Hue ± spread; list palettes turn Hue into a shift", async ({ page }) => {
  await page.goto("/");
  await advanced(page);
  await expect(page.locator('label[for="r-hue"]')).toHaveText("Hue shift");
  await expect(page.locator("#r-hueRange")).toBeHidden();
  await page.getByRole("radio", { name: "Hue ± spread palette" }).click();
  await expect(page.locator('label[for="r-hue"]')).toHaveText("Hue");
  await expect(page.locator("#r-hueRange")).toBeVisible();
});

test("background is independent of the theme, transparent works, and changing it is undoable", async ({ page }) => {
  await page.goto("/?debug&paused&seed=9");
  await page.evaluate(() => window.chromatophores!.advance(2000));
  const painted = await hash(page);
  await page.getByRole("radio", { name: "Paper" }).click();
  expect(await pixelAt(page, 5, 5)).toEqual([0xf4, 0xef, 0xe6, 255]);
  await page.getByRole("radio", { name: "Transparent (for PNG export)" }).click();
  expect((await pixelAt(page, 5, 5))[3]).toBe(0);
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  expect(await hash(page)).toBe(painted);                               // pixels back, not just settings
});

test("slider tracks show their effect", async ({ page }) => {
  await page.goto("/");
  await advanced(page);
  expect(await page.locator("#r-hue").evaluate(e => e.style.getPropertyValue("--track-bg"))).toContain("hsl(");
  expect(await page.locator("#r-opacity").evaluate(e => e.style.getPropertyValue("--track-bg"))).toContain("conic");
  const pct = () => page.locator("#r-speed").evaluate(e => e.style.getPropertyValue("--pct"));
  const before = await pct();
  await page.locator("#r-speed").fill("120");
  expect(await pct()).toBe("100%");
  expect(before).not.toBe("100%");
});

test("pixel preview redraws when the style changes", async ({ page }) => {
  await page.goto("/");
  const shot = () => page.locator("canvas.preview").evaluate((c: HTMLCanvasElement) => c.toDataURL());
  await page.waitForTimeout(100);
  const a = await shot();
  await page.getByRole("radio", { name: "Circle" }).click();
  await page.waitForTimeout(100);
  expect(await shot()).not.toBe(a);
});

test.describe("presets", () => {
  test("gallery renders thumbnails; loading a preset applies it and can be undone", async ({ page }) => {
    await page.goto("/?debug&paused&seed=2");
    await page.keyboard.press("p");
    const dlg = page.getByRole("dialog", { name: "Presets" });
    await expect(dlg).toBeVisible();
    await expect(dlg.locator(".preset")).toHaveCount(12);
    // thumbnails are actually rendered (not blank)
    await expect.poll(() => dlg.locator("canvas.thumb").nth(2).evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let n = 0; for (let i = 0; i < d.length; i += 4 * 5) if (d[i] !== d[0] || d[i + 1] !== d[1]) n++;
      return n;
    }), { timeout: 5000 }).toBeGreaterThan(50);

    const before = await hash(page);
    await page.getByRole("button", { name: "Load preset: Ink on paper" }).click();
    await expect(dlg).toBeHidden();
    await expect(page.getByRole("radio", { name: "Ink palette" })).toHaveAttribute("aria-checked", "true");
    await expect(page.locator(".bgs [aria-label=Paper]")).toHaveAttribute("aria-checked", "true");
    expect(await page.evaluate(() => window.chromatophores!.engine.seed)).toBe(3313);
    await page.locator("#toast").getByRole("button", { name: "Undo" }).click();
    expect(await hash(page)).toBe(before);
  });

  test("save your own, it persists, export and import it, delete it", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("radio", { name: "Sakura palette" }).click();
    await page.getByRole("button", { name: "Presets", exact: true }).click();
    await page.getByLabel("Preset name").fill("Pink walk");
    await page.getByRole("button", { name: "Save current" }).click();
    await expect(page.getByRole("button", { name: "Load preset: Pink walk" })).toBeVisible();

    await page.reload();
    await page.keyboard.press("p");
    await expect(page.getByRole("button", { name: "Load preset: Pink walk" })).toBeVisible();

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export", exact: true }).click()]);
    const file = await download.path();
    await page.getByRole("button", { name: "Delete preset: Pink walk" }).click();
    await expect(page.locator("#userPresetEmpty")).toBeVisible();

    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Import…" }).click()]);
    await chooser.setFiles(file);
    await expect(page.getByRole("button", { name: "Load preset: Pink walk" })).toBeVisible();
    await expect(page.locator("#toastMsg")).toHaveText("Imported 1 preset");
  });
});

test("v0.4 share links (no palette) still open with their original colours", async ({ page }) => {
  const v1 = Buffer.from(JSON.stringify({ v: 1, seed: 5, s: { hue: 200 } })).toString("base64url");
  await page.goto(`/#${v1}`);
  await expect(page.getByRole("radio", { name: "Hue ± spread palette" })).toHaveAttribute("aria-checked", "true");
});
