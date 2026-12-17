import { defineConfig } from "@playwright/test";

/**
 * SeventhStump — Phase 2 E2E smoke config.
 * Auto-starts the Vite dev server on :5173 (reuses an already-running one),
 * headless Chromium, single worker for deterministic bundle-fetch assertions.
 */
export default defineConfig({
  testDir: "./tests",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5173",
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:5173",
    reuseExistingServer: true,
    timeout: 120_000,
    stdout: "ignore",
  },
});