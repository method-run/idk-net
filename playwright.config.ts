import { defineConfig } from '@playwright/test';

// CI smoke config: drives the admin UI against the docker compose stack
// (npm run test:e2e). The admin surface is served HTTPS-only on the admin
// listener (:8444) under /admin/ with a self-signed cert, so we target that
// origin and ignore the cert. The opt-in device-experience spec has its own
// config (playwright.lean.config.ts) and is excluded here via testMatch.
export default defineConfig({
  testDir: './e2e',
  testMatch: 'smoke.spec.ts',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: 'https://localhost:8444',
    ignoreHTTPSErrors: true,
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
  ],
});
