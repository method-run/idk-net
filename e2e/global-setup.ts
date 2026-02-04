import { execSync } from 'node:child_process';

/**
 * Playwright global setup: reset gateway database before all tests.
 * Truncates owner_credentials so every test run starts from first-boot state.
 * Runs once before the entire test suite via playwright.config.ts globalSetup.
 */
export default function globalSetup() {
  execSync(
    'docker compose exec -T gateway-db psql -U idk -d idk_gateway -c "TRUNCATE owner_credentials"',
    { stdio: 'pipe' },
  );
}
