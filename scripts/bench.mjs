// Runs the ?bench harness in headless Chromium for several particle counts and prints a table.
//
//   npm run bench                       # default counts: 1000 6000 20000 50000
//   npm run bench -- 6000 100000        # custom counts
//   npm run bench -- --headed           # visible window (real GPU; numbers closer to a user's)
//   BENCH_QUERY="shape=arc&glow=true" npm run bench    # extra settings for every run
//
// Headless Chromium usually renders in software, so compare runs against each other on the same
// machine rather than reading the numbers as absolute.
import { chromium } from "@playwright/test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const headed = args.includes("--headed");
const counts = args.filter(a => /^\d+$/.test(a)).map(Number);
if (!counts.length) counts.push(1000, 6000, 20000, 50000);
const extra = process.env.BENCH_QUERY ? `&${process.env.BENCH_QUERY}` : "";
const duration = Number(process.env.BENCH_SECONDS || 4);

const file = resolve("dist/index.html");
if (!existsSync(file)) {
  console.error("dist/index.html not found: run `npm run build` first (or use `npm run bench`, which builds).");
  process.exit(1);
}

const browser = await chromium.launch({ headless: !headed, executablePath: process.env.CHROMIUM_PATH || undefined });
const rows = [];
for (const n of counts) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const url = `${pathToFileURL(file).href}?bench=${n}&duration=${duration}&seed=1${extra}`;
  await page.goto(url);
  const handle = await page.waitForFunction(() => window.__benchResult, null, { timeout: (duration + 30) * 1000 });
  const r = await handle.jsonValue();
  rows.push({
    backend: r.backend,
    particles: r.particles,
    fps: r.fps,
    "draw ms (mean)": r.drawMs.mean,
    "draw ms (p95)": r.drawMs.p95,
    "step ms (mean)": r.stepMs.mean,
    "step ms (p95)": r.stepMs.p95,
    "frame budget used": `${Math.round(((r.drawMs.mean + r.stepMs.mean) / 16.7) * 100)}%`,
  });
  process.stdout.write(`  ${n.toLocaleString()} particles done\n`);
  await page.close();
}
await browser.close();
console.log(`\nChromatophores bench (${headed ? "headed" : "headless"}, ${duration}s per run${extra ? `, ${extra.slice(1)}` : ""})`);
console.table(rows);
