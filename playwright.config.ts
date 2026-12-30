import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: "http://localhost:1420",
    headless: true,
    channel: "msedge",
    viewport: { width: 1280, height: 840 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    actionTimeout: 10_000,
  },
  projects: [
    {
      name: "msedge",
      use: {
        browserName: "chromium",
        channel: "msedge",
        headless: true,
      },
    },
  ],
  webServer: {
    command: "npm.cmd run dev -- --host 127.0.0.1",
    url: "http://localhost:1420",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
