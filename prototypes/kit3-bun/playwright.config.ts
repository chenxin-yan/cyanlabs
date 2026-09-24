import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "browser.spec.ts",
  workers: 1,
  timeout: 30_000,
  use: { launchOptions: { executablePath: process.env.CHROMIUM_PATH } },
});
