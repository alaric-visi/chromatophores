import { defineConfig, devices } from "@playwright/test";

// E2E tests run against the production build (`dist/`), served by `vite preview`.
// Run `npm run e2e` (builds first). Set CHROMIUM_PATH to use an existing Chromium binary
// instead of the one installed by `npx playwright install chromium`.
const executablePath = process.env.CHROMIUM_PATH || undefined;
const PORT = 4173;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1100, height: 700 },
    trace: "retain-on-failure",
    launchOptions: { executablePath },
  },
  projects: [
    { name: "chromium-light", use: { ...devices["Desktop Chrome"], viewport: { width: 1100, height: 700 }, colorScheme: "light" } },
    { name: "chromium-dark", use: { ...devices["Desktop Chrome"], viewport: { width: 1100, height: 700 }, colorScheme: "dark" } },
  ],
  webServer: {
    command: `npx vite preview --port ${PORT} --strictPort`,
    port: PORT,
    reuseExistingServer: !process.env.CI,
  },
});
