import { defineConfig } from '@playwright/test';

// Browsers come from nixpkgs playwright-driver via PLAYWRIGHT_BROWSERS_PATH (flake.nix).
export default defineConfig({
  testDir: '.',
  testMatch: 'browser.spec.ts',
  workers: 1,
  timeout: 30_000,
});
