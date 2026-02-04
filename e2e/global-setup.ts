import { execSync } from 'node:child_process';

/**
 * Playwright global setup: reset databases before all tests.
 * Truncates owner_credentials, trusted_peers, and guestbook_entries so every test run starts clean.
 * node_identity is NOT truncated — it's created once at gateway startup and must persist.
 * Runs once before the entire test suite via playwright.config.ts globalSetup.
 */
export default function globalSetup() {
  execSync(
    'docker compose exec -T gateway-db psql -U idk -d idk_gateway -c "TRUNCATE owner_credentials, trusted_peers"',
    { stdio: 'pipe' },
  );
  execSync(
    'docker compose exec -T guestbook-db psql -U idk -d idk_guestbook -c "TRUNCATE guestbook_entries"',
    { stdio: 'pipe' },
  );
}
