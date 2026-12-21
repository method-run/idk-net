import { test, expect } from '@playwright/test';
import { setupOwnerPassword, loginAsOwner, loginViaApi } from './helpers.ts';

// Smoke suite for the admin UI. The admin surface is served HTTPS-only on the admin
// listener (default :8444) under the /admin basepath; the peer listener (:8080) has
// none of these routes. playwright.config.ts points baseURL at the admin listener and
// ignores its self-signed cert. Tests run serially and share one database (reset once
// by global-setup), so the order below matters: first boot must precede setup, and
// everything after setup relies on the owner credential it creates.

test.describe('first boot (no password set)', () => {
  test('shows the setup page on first visit', async ({ page }) => {
    await page.goto('/');

    // On a fresh node the app redirects to the setup screen.
    await expect(page.getByRole('heading', { name: 'Welcome', level: 1 })).toBeVisible();
    await expect(page.locator('input#nickname')).toBeVisible();
    await expect(page.locator('input#password')).toBeVisible();
    await expect(page.locator('input#confirm')).toBeVisible();
  });
});

test.describe('auth flow', () => {
  test('setup creates the owner, auto-logs-in, and lands on Settings', async ({ page }) => {
    await setupOwnerPassword(page);

    // Setup auto-logs-in (no bounce back to login) and navigates to Settings.
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    // Logged-in header exposes the admin nav and a sign-out control.
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Friends', exact: true })).toBeVisible();
  });

  test('wrong password shows an error', async ({ page }) => {
    await page.goto('/admin/login');

    await page.fill('#password', 'wrong-password');
    await page.click('button[type="submit"]');

    await expect(page.getByRole('alert')).toHaveText('Invalid password');
  });

  test('logout returns to a logged-out state', async ({ page }) => {
    await loginAsOwner(page);

    await page.getByRole('button', { name: 'Sign out' }).click();

    // Logged-out header offers "Sign in" and hides the admin controls.
    await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  });
});

test.describe('auth gating', () => {
  test('unauthenticated request to a service is redirected', async ({ request }) => {
    const response = await request.get('/guestbook/', { maxRedirects: 0 });

    expect(response.status()).toBe(302);
    expect(response.headers()['location']).toBe('/');
  });

  test('authenticated request to the guestbook returns its HTML', async ({ request }) => {
    const loginResponse = await loginViaApi(request);
    expect(loginResponse.status()).toBe(200);

    const guestbookResponse = await request.get('/guestbook/');

    expect(guestbookResponse.status()).toBe(200);
    const html = await guestbookResponse.text();
    expect(html).toContain('Guestbook');
  });

  test('/auth/status reports a configured node', async ({ request }) => {
    const response = await request.get('/auth/status');

    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.setup).toBe(true);
    expect(typeof body.loggedIn).toBe('boolean');
  });
});

test.describe('guestbook entries', () => {
  test('submit and view a guestbook entry', async ({ page }) => {
    await loginAsOwner(page);

    // The guestbook is a separate service proxied under /guestbook/ (opened via the
    // Services page in the UI); navigate straight to it on the same authed origin.
    await page.goto('/guestbook/');
    await expect(page.getByRole('heading', { name: /Guestbook/, level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Entries', level: 2 })).toBeVisible();

    // Unique per run so the assertions don't collide with entries from other runs.
    const message = `Hello from Playwright ${Date.now()}`;
    await page.fill('#body', message);
    await page.getByRole('button', { name: /Sign Guestbook/ }).click();

    await expect(page.getByRole('status')).toContainText('Entry posted');

    const entry = page.locator('li', { hasText: message });
    await expect(entry).toBeVisible();
    // Local (owner) submissions are attributed to the "owner" username.
    await expect(entry).toContainText('owner');
  });
});

test.describe('identity and peers', () => {
  test('view identity on the home page', async ({ page }) => {
    await loginAsOwner(page);

    // Login lands on Home, where the code to share with friends lives.
    await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
    await expect(page.getByRole('img', { name: 'My code as a QR code' })).toBeVisible();

    // Show the code as text, to confirm that the node gives out its friend code.
    await page.getByText('Show the code as text').click();
    await expect(page.locator('details code')).toContainText('IDK4:');
  });

  // The Friends page takes a friend's code now, not a pasted JSON card, so this test can not
  // add a friend. The task to change it is on docs/features/add-a-friend.md.
  test.fixme('add and remove a peer', async ({ page }) => {
    await loginAsOwner(page);

    // Exercise the nav Link to reach the Friends page.
    await page.getByRole('link', { name: 'Friends', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Friends', level: 1 })).toBeVisible();

    // Build a valid contact card from our own identity: version, public_key, and
    // hash_domain must be mutually consistent (hash_domain derives from public_key,
    // and cards are v2/v3 now — a hand-written v1 card would be rejected). Empty
    // endpoints keep the add local (no outbound invite) and avoid the SSRF filter.
    const contactCard = await page.evaluate(async () => {
      const res = await fetch('/identity');
      const data = await res.json();
      return { ...data.contactCard, nickname: 'e2e-test-peer', endpoints: [] };
    });

    await page.fill('#peer-card', JSON.stringify(contactCard));
    await page.getByRole('button', { name: 'Add', exact: true }).click();

    const peer = page.locator('li', { hasText: 'e2e-test-peer' });
    await expect(peer).toBeVisible();

    // Removal asks for confirmation; auto-accept the dialog.
    page.on('dialog', (dialog) => dialog.accept());
    await peer.getByRole('button', { name: 'Remove' }).click();

    await expect(page.locator('li', { hasText: 'e2e-test-peer' })).toHaveCount(0);
  });
});
