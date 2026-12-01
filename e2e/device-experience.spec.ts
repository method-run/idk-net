import { test, expect } from '@playwright/test';
import { execSync } from 'node:child_process';

// The road flow in a real browser against a real node. A device key is made in the
// page, the same way enrollment does, and its public key is put in the node's table,
// which is what redeeming a code does. Then the app reloads. It must find the key,
// show the road screen, and complete the signed sign-in against the live node. This
// cannot be a unit test: real WebCrypto, real cross-origin CORS, real signature checks.
//
// Opt-in, not in CI. Run it with --config playwright.lean.config.ts.
// Setup (build the client BEFORE starting the gateway — @fastify/static won't pick up a
// rebuild under a running process):
//   docker run -d --rm --name idknet-e2e-db -e POSTGRES_USER=idk -e POSTGRES_PASSWORD=idk \
//     -e POSTGRES_DB=idk_gateway -p 5499:5432 postgres:16-alpine
//   npm --prefix gateway/client run build
//   (cd gateway/server && DATABASE_URL=postgres://idk:idk@localhost:5499/idk_gateway \
//     GATEWAY_PORT=18080 GATEWAY_HTTPS_PORT=18443 GATEWAY_ADMIN_HTTPS_PORT=18444 IDK_DEV=1 \
//     GUESTBOOK_URL=http://localhost:19999 STATIC_DIR="$PWD/../client/dist" npx tsx src/index.ts &)
//   npx playwright test --config playwright.lean.config.ts

test('a seeded trusted device enters road mode and completes device-RPC login', async ({ page }) => {
  await page.goto('/admin/');

  // 1. Make a non-extractable P-256 key in the browser and store it, with the gateway
  //    URL (the peer door), in IndexedDB the way the app does. Return the public JWK
  //    to register it on the node.
  const publicJwk = await page.evaluate(async () => {
    const alg = { name: 'ECDSA', namedCurve: 'P-256' } as const;
    const generated = await crypto.subtle.generateKey(alg, true, ['sign', 'verify']);
    const pkcs8 = await crypto.subtle.exportKey('pkcs8', generated.privateKey);
    const privateKey = await crypto.subtle.importKey('pkcs8', pkcs8, alg, false, ['sign']);
    const keyPair = { publicKey: generated.publicKey, privateKey };
    const jwk = JSON.stringify(await crypto.subtle.exportKey('jwk', generated.publicKey));

    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('idknet-pwa', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('credential')) db.createObjectStore('credential');
        if (!db.objectStoreNames.contains('config')) db.createObjectStore('config');
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['credential', 'config'], 'readwrite');
        tx.objectStore('credential').put(keyPair, 'device-key');
        tx.objectStore('config').put('https://localhost:18443', 'gateway-url');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });

    return jwk;
  });

  // 2. Register the key on the node, which is what redeeming an enrollment code does.
  //    A JWK has no single quotes, so it is safe inside a single-quoted SQL literal.
  //    It goes in through stdin, so the braces need no shell escaping.
  execSync('docker exec -i idknet-e2e-db psql -U idk -d idk_gateway', {
    input: `INSERT INTO trusted_devices (nickname, public_key_jwk, status) VALUES ('e2e-phone', '${publicJwk}', 'active');`,
  });

  // 3. Reload: no password session and a stored key means the road screen.
  await page.reload();

  // 4. The sign-in on start runs against the real node, cross-origin from 18444 to
  //    18443 with CORS and SameSite=None. Success shows "connected".
  await expect(page.getByText('Trusted device — connected.')).toBeVisible({ timeout: 15_000 });

  // 5. The road actions are present, and the guestbook link from the node's list targets the gateway.
  await expect(page.getByRole('link', { name: 'Open guestbook' })).toHaveAttribute(
    'href',
    'https://localhost:18443/guestbook/',
  );
  await expect(page.getByRole('heading', { name: 'Make a friend' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Home address' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Update your node/ })).toHaveCount(0);
});
