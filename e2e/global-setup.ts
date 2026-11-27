import { execSync } from 'node:child_process';
import { request as httpsRequest } from 'node:https';

// The admin listener (self-signed HTTPS) the smoke suite targets. Kept in sync with
// baseURL in playwright.config.ts.
const ADMIN_STATUS_URL = 'https://localhost:8444/auth/status';
const READINESS_TIMEOUT_MS = 90_000;
const READINESS_POLL_INTERVAL_MS = 1_000;

/**
 * Resolve once the admin listener answers /auth/status with a 2xx.
 * `docker compose up --wait` only waits for containers to be "running", not for the
 * gateway to finish migrations + identity bootstrap + bind its listeners — so we poll
 * the real readiness signal before touching the database or running tests.
 */
function pingAdminStatus(): Promise<boolean> {
  return new Promise((resolve) => {
    // Self-signed cert on the admin listener — this is a local readiness check, not a
    // trust decision, so skip verification.
    const req = httpsRequest(ADMIN_STATUS_URL, { rejectUnauthorized: false }, (res) => {
      res.resume();
      resolve(res.statusCode !== undefined && res.statusCode >= 200 && res.statusCode < 300);
    });
    req.on('error', () => resolve(false));
    req.end();
  });
}

async function waitForGateway(): Promise<void> {
  const deadline = Date.now() + READINESS_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await pingAdminStatus()) return;

    await new Promise((r) => setTimeout(r, READINESS_POLL_INTERVAL_MS));
  }

  throw new Error(`Gateway admin listener not ready at ${ADMIN_STATUS_URL} within ${READINESS_TIMEOUT_MS}ms`);
}

/**
 * Playwright global setup: wait for the gateway, then reset databases before all tests.
 * Truncates owner_credentials, trusted_peers, and guestbook_entries so every test run
 * starts from a clean, first-boot state. node_identity is NOT truncated — it's created
 * once at gateway startup and must persist.
 * Runs once before the entire suite via playwright.config.ts globalSetup.
 */
export default async function globalSetup() {
  await waitForGateway();

  execSync(
    'docker compose exec -T gateway-db psql -U idk -d idk_gateway -c "TRUNCATE owner_credentials, trusted_peers"',
    { stdio: 'pipe' },
  );
  execSync(
    'docker compose exec -T guestbook-db psql -U idk -d idk_guestbook -c "TRUNCATE guestbook_entries"',
    { stdio: 'pipe' },
  );
}
