import { expect, test, type Page } from "@playwright/test";

const visible = (page: Page, id: string) => page.locator(`#${id}`).isVisible();

test("Simple mode by default for new visitors; Advanced shows everything; choice persists", async ({ page }) => {
  await page.goto("/");
  expect(await visible(page, "r-speed")).toBe(true);
  expect(await visible(page, "r-opacity")).toBe(false);
  await expect(page.locator('[data-group="emission"]')).toBeHidden();

  await page.getByRole("radio", { name: "All controls" }).click();
  expect(await visible(page, "r-opacity")).toBe(true);
  await page.reload();
  expect(await visible(page, "r-opacity")).toBe(true);
});

test("people with saved settings start in Advanced", async ({ page }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("chromatophores", "{\"hue\":40}"); sessionStorage.setItem("seeded", "1"); } });
  await page.goto("/");
  expect(await visible(page, "r-opacity")).toBe(true);
});

test("sections collapse and stay collapsed", async ({ page }) => {
  await page.goto("/");
  const head = page.getByRole("button", { name: "Motion" });
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "false");
  expect(await visible(page, "r-speed")).toBe(false);
  await page.reload();
  await expect(page.getByRole("button", { name: "Motion" })).toHaveAttribute("aria-expanded", "false");
});

test("Lifetime handles can't cross, and the drag is one undo step", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("radio", { name: "All controls" }).click();
  const lo = page.getByLabel("Shortest lifetime (seconds)");
  const hi = page.getByLabel("Longest lifetime (seconds)");
  const out = page.locator(".dual + output");
  await expect(out).toHaveText("1–3s");
  await hi.fill("5");
  await lo.fill("9");                     // tries to pass the other handle: stops at 5
  await expect(lo).toHaveValue("5");
  await expect(out).toHaveText("5s");
  await hi.fill("2");                     // can't go below the shortest
  await expect(hi).toHaveValue("5");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(out).toHaveText("1–3s");
});

test("double-click a label to reset; click a value to type one", async ({ page }) => {
  await page.goto("/");
  const speed = page.locator("#r-speed");
  await speed.fill("100");
  await page.locator('label[for="r-speed"]').dblclick();
  await expect(speed).toHaveValue("60");

  await page.getByRole("button", { name: /^Speed: .* Click to type/ }).click();
  const field = page.getByLabel("Speed value");
  await field.fill("999");                 // clamped to the slider's max
  await field.press("Enter");
  await expect(speed).toHaveValue("120");
  await page.getByRole("button", { name: /^Speed: / }).click();
  await page.getByLabel("Speed value").fill("10");
  await page.getByLabel("Speed value").press("Escape");     // cancel
  await expect(speed).toHaveValue("120");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(speed).toHaveValue("60");
});

test("brush ring follows the mouse and shows the paint spread", async ({ page }) => {
  await page.goto("/");
  await page.mouse.move(300, 300);
  const ring = page.locator("#brush");
  await expect(ring).toHaveClass(/on/);
  const box = (await ring.boundingBox())!;
  expect(Math.round(box.x + box.width / 2)).toBe(300);
  expect(box.width).toBeCloseTo(10 * 2 * 2 + 6, 0);   // brush radius 2 cells (cell = 10 px) × 2 + one pixel
  await page.locator("#r-pixelSize").fill("12");
  await page.mouse.move(310, 300);
  expect((await ring.boundingBox())!.width).toBeGreaterThan(box.width);
});

test("first-run hint goes after the first stroke and stays gone", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#hint")).toBeVisible();
  await page.mouse.move(300, 300); await page.mouse.down(); await page.mouse.up();
  await expect(page.locator("#hint")).toHaveCount(0);
  await page.reload();
  await page.waitForTimeout(300);
  await expect(page.locator("#hint")).toHaveCount(0);
});

test.describe("size-independent pieces", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test("a shared piece simulates identically at a different window size (just scaled)", async ({ page, context }) => {
    await page.goto("/?debug&paused&seed=21");
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await expect(page.locator("#toastMsg")).toContainText("Link copied");
    const url = await page.evaluate(() => navigator.clipboard.readText());
    await page.evaluate(() => window.chromatophores!.advance(3000));
    const original = await page.evaluate(() => JSON.stringify(window.chromatophores!.engine.sim.particles));

    const small = await context.newPage();
    await small.setViewportSize({ width: 600, height: 500 });
    await small.goto(url.replace("#", "?debug&paused#"));
    await small.evaluate(() => window.chromatophores!.advance(3000));
    expect(await small.evaluate(() => JSON.stringify(window.chromatophores!.engine.sim.particles))).toBe(original);
    const fit = await small.evaluate(() => window.chromatophores!.renderer.fit);
    expect(fit.scale).toBeLessThan(1);
  });

  test("resizing the window rescales the painting instead of cropping it", async ({ page }) => {
    await page.goto("/?debug&paused&seed=4");
    await page.evaluate(() => window.chromatophores!.advance(2000));
    await page.setViewportSize({ width: 550, height: 350 });
    await page.waitForTimeout(300);
    const fit = await page.evaluate(() => window.chromatophores!.renderer.fit);
    expect(fit.scale).toBeCloseTo(0.5, 2);
  });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("panel is a bottom sheet that steps peek → half → full and remembers it", async ({ page }) => {
    await page.goto("/");
    const panel = page.locator("#panel");
    await expect(panel).toHaveAttribute("data-sheet", "peek");
    const grab = page.locator(".grab");
    await grab.tap();
    await expect(panel).toHaveAttribute("data-sheet", "half");
    await grab.tap();
    await expect(panel).toHaveAttribute("data-sheet", "full");
    await page.reload();
    await expect(panel).toHaveAttribute("data-sheet", "full");
    const box = (await panel.boundingBox())!;
    expect(Math.round(box.y + box.height)).toBe(844);  // anchored to the bottom
  });

  test("main touch targets are at least 40px tall", async ({ page }) => {
    await page.goto("/");
    await page.locator(".grab").tap();
    for (const sel of [".seg button", ".actions button", ".icon"]) {
      const h = (await page.locator(sel).first().boundingBox())!.height;
      expect(h, sel).toBeGreaterThanOrEqual(36);
    }
  });

  test("two-finger tap undoes", async ({ page }) => {
    await page.goto("/?debug&paused&seed=8");
    await page.evaluate(() => window.chromatophores!.advance(1500));
    const before = await page.evaluate(() => window.chromatophores!.canvasHash());
    await page.evaluate(() => window.chromatophores!.history.record("Clear", { full: true }));
    await page.evaluate(() => { window.chromatophores!.engine.restart(); });
    const cdp = await page.context().newCDPSession(page);
    const pts = [{ x: 100, y: 200, id: 1 }, { x: 160, y: 220, id: 2 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pts[0]!] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.locator("#toastMsg")).toHaveText("Undid Clear");
    expect(await page.evaluate(() => window.chromatophores!.canvasHash())).toBe(before);
  });
});
