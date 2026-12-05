import { expect, test, type Page } from "@playwright/test";

/** Collect uncaught errors and console errors for the whole test. */
function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(`pageerror: ${e.message}`));
  page.on("console", m => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
  return errors;
}

/** How many canvas pixels differ from the top-left (background) pixel, sampled on a grid. */
async function inkedPixels(page: Page): Promise<number> {
  return page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>("#canvas")!;
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    const [r, g, b] = [d[0], d[1], d[2]];
    let n = 0;
    for (let i = 0; i < d.length; i += 4 * 7) if (d[i] !== r || d[i + 1] !== g || d[i + 2] !== b) n++;
    return n;
  });
}

const hash = (page: Page) => page.evaluate(() => window.chromatophores!.canvasHash());

// Each test gets a fresh browser context, so localStorage starts empty.

test("loads, animates and paints without errors", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/");
  await expect(page).toHaveTitle("Chromatophores");
  await expect(page.locator("#stats")).toContainText("fps", { timeout: 3000 });
  await page.waitForTimeout(800);
  expect(await inkedPixels(page)).toBeGreaterThan(0);

  const count = async () => Number((await page.locator("#stats").innerText()).split(" ")[0]);
  const before = await count();
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(500, 400, { steps: 25 });
  await page.mouse.up();
  await page.waitForTimeout(700);
  expect(await count()).toBeGreaterThan(before);
  expect(errors).toEqual([]);
});

test("every control can be operated without errors", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/");
  const panel = page.locator("#panel");
  await page.getByRole("radio", { name: "All controls" }).click(); // Advanced mode shows everything

  for (const tile of await panel.locator(".swatches .tile").all()) {
    await tile.click();
    await expect(tile).toHaveAttribute("aria-checked", "true");
  }
  for (const dot of await panel.locator("button.bg-dot").all()) {
    await dot.click();
    await expect(dot).toHaveAttribute("aria-checked", "true");
  }
  for (const blend of ["normal", "add", "screen", "multiply", "auto"]) await panel.locator("#s-blend").selectOption(blend);
  for (const radio of await panel.locator(".seg button").all()) {
    await radio.click();
    await expect(radio).toHaveAttribute("aria-checked", "true");
  }
  for (const box of await panel.locator("input[type=checkbox]").all()) {
    await box.check(); await box.uncheck();
  }
  for (const range of await panel.locator("input[type=range]:not(.dual input):visible").all()) {
    const [min, max] = await Promise.all([range.getAttribute("min"), range.getAttribute("max")]);
    await range.fill(max!);
    await expect(range).toHaveValue(max!);
    await range.fill(min!);
  }
  await page.waitForTimeout(500);
  for (const label of ["Pause", "Play", "Randomise", "Reset", "Clear"]) {
    await panel.getByRole("button", { name: label, exact: true }).click();
  }
  await page.keyboard.press("h");
  await expect(panel).toHaveClass(/hidden/);
  await page.keyboard.press("h");
  await expect(panel).not.toHaveClass(/hidden/);
  expect(errors).toEqual([]);
});

test("settings persist across reloads", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("radio", { name: "Orbit" }).click();
  await page.locator("#r-pixelSize").fill("12");
  await page.waitForTimeout(400); // persistence is debounced
  await page.reload();
  await expect(page.getByRole("radio", { name: "Orbit" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#r-pixelSize")).toHaveValue("12");
});

test("undo restores a cleared canvas exactly; redo clears it again", async ({ page }) => {
  await page.goto("/?debug&paused&seed=7");
  await page.evaluate(() => window.chromatophores!.advance(3000));
  const painted = await hash(page);
  expect(await inkedPixels(page)).toBeGreaterThan(0);

  await page.keyboard.press("c");
  expect(await inkedPixels(page)).toBe(0);

  await page.keyboard.press("ControlOrMeta+z");
  expect(await hash(page)).toBe(painted);
  await expect(page.locator("#toast")).toHaveText("Undid Clear");

  await page.keyboard.press("ControlOrMeta+Shift+z");
  expect(await inkedPixels(page)).toBe(0);
});

test("undo reverts settings changes; a slider drag is one step", async ({ page }) => {
  await page.goto("/?debug&paused");
  const speed = page.locator("#r-speed");
  const original = await speed.inputValue();
  for (const v of ["70", "80", "90", "100"]) await speed.fill(v);
  await page.getByRole("radio", { name: "Circle" }).click();

  const undo = page.getByRole("button", { name: /Undo/ });
  await undo.click();
  await expect(page.getByRole("radio", { name: "Square" })).toHaveAttribute("aria-checked", "true");
  await undo.click();
  await expect(speed).toHaveValue(original);
  await expect(undo).toBeDisabled();
});

test("same seed renders identical frames regardless of frame timing", async ({ browser }) => {
  const render = async (chunk: number, seed = 1234) => {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.goto(`/?debug&paused&seed=${seed}`);
    await page.evaluate(c => window.chromatophores!.advance(4000, c), chunk);
    const h = await hash(page);
    await page.close();
    return h;
  };
  const [a, b, other] = await Promise.all([render(16.7), render(43), render(16.7, 99)]);
  expect(b).toBe(a);
  expect(other).not.toBe(a); // proves the canvases weren't trivially identical (e.g. blank)
});

test("bench mode produces a result", async ({ page }) => {
  await page.goto("/?bench=2000&duration=1");
  const result = await page.waitForFunction(() => window.__benchResult, null, { timeout: 10_000 });
  const r = await result.jsonValue();
  expect(r!.particles).toBeGreaterThan(1900);
  expect(r!.frames).toBeGreaterThan(0);
  await expect(page.locator("#bench")).toContainText("draw ms");
});
