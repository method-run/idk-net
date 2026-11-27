import { defineConfig } from '@playwright/test';

// Lean config: drives a gateway run locally with npx tsx, serving the built client, and
// a throwaway postgres. No docker compose, no globalSetup. Used by the road flow test,
// which seeds a device key directly. It points at the admin door and skips certificate checks.
export default defineConfig({
  testDir: './e2e',
  testMatch: 'device-experience.spec.ts',
  timeout: 30_000,
  fullyParallel: false,
  use: {
    baseURL: 'https://localhost:18444',
    ignoreHTTPSErrors: true,
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
