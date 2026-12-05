import { expect, test, type Page } from "@playwright/test";

const hash = (page: Page) => page.evaluate(() => window.chromatophores!.canvasHash());
const inked = (page: Page) => page.evaluate(() => {
  const c = document.querySelector<HTMLCanvasElement>("#canvas")!;
  const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4 * 7) if (d[i] !== d[0] || d[i + 1] !== d[1] || d[i + 2] !== d[2]) n++;
  return n;
});
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("chromatophores") ?? "null"));
/** Open a share link with test switches added to the query string (share links have none). */
const withQuery = (url: string, q: string) => url.replace("#", `?${q}#`);

test.describe("share links", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test("copy a link; opening it reproduces the piece exactly", async ({ page, context }) => {
    await page.goto("/?debug&paused&seed=5");
    await page.getByRole("radio", { name: "Orbit" }).click();
    await page.getByRole("radio", { name: "Circle" }).click();
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await expect(page.locator("#toastMsg")).toContainText("Link copied");
    const url = await page.evaluate(() => navigator.clipboard.readText());
    expect(new URL(url).search).toBe("");

    // The original piece, replayed from t = 0
    await page.evaluate(() => { window.chromatophores!.engine.restart(); });
    await page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>("#canvas")!;
      const ctx = c.getContext("2d")!; ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--bg"); ctx.fillRect(0, 0, c.width, c.height); ctx.restore();
    });
    await page.evaluate(() => window.chromatophores!.advance(3000));

    const other = await context.newPage(); // same viewport + colour scheme as the original
    await other.goto(withQuery(url, "debug&paused"));
    await expect(other.getByRole("radio", { name: "Orbit" })).toHaveAttribute("aria-checked", "true");
    await expect(other.locator("#banner")).toContainText("seed 5");
    await other.evaluate(() => window.chromatophores!.advance(3000));
    expect(await hash(other)).toBe(await hash(page));
    await other.close();
  });

  test("a shared link doesn't overwrite your saved settings until you keep it", async ({ page, context }) => {
    await page.goto("/");
    await page.locator("#r-pixelSize").fill("20");          // my settings
    await page.waitForTimeout(400);
    await page.getByRole("radio", { name: "Grid walk" }).click();
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const url = await page.evaluate(() => navigator.clipboard.readText());
    await page.getByRole("radio", { name: "Random walk" }).click();
    await page.waitForTimeout(400);
    expect((await saved(page)).motion).toBe("walk8");

    const p2 = await context.newPage();
    await p2.goto(url);
    await expect(p2.locator("#banner")).toBeVisible();
    await expect(p2.getByRole("radio", { name: "Grid walk" })).toHaveAttribute("aria-checked", "true");
    await p2.waitForTimeout(400);
    expect((await saved(p2)).motion).toBe("walk8");          // untouched

    await p2.getByRole("button", { name: "Restore mine" }).click();
    await expect(p2.locator("#banner")).toBeHidden();
    await expect(p2.getByRole("radio", { name: "Random walk" })).toHaveAttribute("aria-checked", "true");
    await expect(p2.locator("#r-pixelSize")).toHaveValue("20");
    expect(new URL(p2.url()).hash).toBe("");

    await p2.goto(url);
    await p2.getByRole("button", { name: "Keep these settings" }).click();
    await p2.waitForTimeout(400);
    expect((await saved(p2)).motion).toBe("walk4");
  });

  test("falls back to a copyable dialog when the clipboard is blocked", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("blocked")) } });
    });
    await page.goto("/");
    await page.keyboard.press("l");
    const dlg = page.getByRole("dialog", { name: "Share this piece" });
    await expect(dlg).toBeVisible();
    expect(await dlg.getByRole("textbox").inputValue()).toContain("#");
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
  });

  test("pasting a share link into an open tab opens it, and that is undoable", async ({ page }) => {
    await page.goto("/?seed=1");
    await page.getByRole("radio", { name: "Diamond" }).click();
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const url = await page.evaluate(() => navigator.clipboard.readText());
    await page.getByRole("radio", { name: "Square" }).click();

    await page.evaluate(h => { location.hash = h; }, new URL(url).hash);
    await expect(page.getByRole("radio", { name: "Diamond" })).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("#banner")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByRole("radio", { name: "Square" })).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("#banner")).toBeHidden();
  });
});

test("the toast's Undo button restores a cleared canvas", async ({ page }) => {
  await page.goto("/?debug&paused&seed=3");
  await page.evaluate(() => window.chromatophores!.advance(2000));
  const before = await hash(page);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  expect(await inked(page)).toBe(0);
  await page.locator("#toast").getByRole("button", { name: "Undo" }).click();
  expect(await hash(page)).toBe(before);
});

test("shortcuts sheet lists the shortcuts and blocks them while open", async ({ page }) => {
  await page.goto("/?debug&paused&seed=3");
  await page.evaluate(() => window.chromatophores!.advance(1500));
  await page.keyboard.press("?");
  const dlg = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dlg).toBeVisible();
  for (const label of ["Undo", "Redo", "Copy share link", "Fullscreen"]) await expect(dlg).toContainText(label);

  await page.keyboard.press("c");                       // must not clear behind the dialog
  expect(await inked(page)).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();

  await page.getByRole("button", { name: /Shortcuts/ }).click();
  await expect(dlg).toBeVisible();
});
