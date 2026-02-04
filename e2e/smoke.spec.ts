import { test, expect } from '@playwright/test';
import { setupOwnerPassword, loginAsOwner, loginViaApi, TEST_PASSWORD } from './helpers.ts';

test.describe('first boot (no password set)', () => {
  test('shows setup page on first visit', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('h1')).toHaveText('IDK-Net Setup');
    await expect(page.locator('input#password')).toBeVisible();
    await expect(page.locator('input#confirm')).toBeVisible();
  });
});

test.describe('auth flow', () => {
  test('complete setup and login flow', async ({ page }) => {
    await setupOwnerPassword(page);

    // Should redirect to login after setup
    await expect(page.locator('h1')).toHaveText('IDK-Net');
    await expect(page.locator('input#password')).toBeVisible();

    // Log in
    await page.fill('#password', TEST_PASSWORD);
    await page.click('button[type="submit"]');

    // Should see dashboard
    await expect(page.locator('h1')).toHaveText('IDK-Net');
    await expect(page.locator('a[href="/guestbook"]')).toBeVisible();
    await expect(page.locator('button:has-text("Log Out")')).toBeVisible();
  });

  test('wrong password shows error', async ({ page }) => {
    await page.goto('/');

    await page.fill('#password', 'wrong-password');
    await page.click('button[type="submit"]');

    await expect(page.locator('[role="alert"]')).toHaveText('Invalid password');
  });

  test('logout returns to login page', async ({ page }) => {
    await loginAsOwner(page);

    // Should see dashboard
    await expect(page.locator('a[href="/guestbook"]')).toBeVisible();

    // Logout
    await page.click('button:has-text("Log Out")');

    // Should see login page
    await expect(page.locator('input#password')).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toHaveText('Log In');
  });
});

test.describe('auth gating', () => {
  test('unauthenticated request to /guestbook returns 302', async ({ request }) => {
    const response = await request.get('/guestbook', {
      maxRedirects: 0,
    });

    expect(response.status()).toBe(302);
    expect(response.headers()['location']).toBe('/login');
  });

  test('authenticated request to /guestbook returns guestbook HTML', async ({ request }) => {
    const loginResponse = await loginViaApi(request);
    expect(loginResponse.status()).toBe(200);

    const guestbookResponse = await request.get('/guestbook');

    expect(guestbookResponse.status()).toBe(200);
    const html = await guestbookResponse.text();
    expect(html).toContain('Guestbook');
  });

  test('/auth/status returns correct state', async ({ request }) => {
    const response = await request.get('/auth/status');

    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.setup).toBe(true);
    expect(typeof body.loggedIn).toBe('boolean');
  });
});

test.describe('guestbook entries', () => {
  test('submit and view guestbook entry', async ({ page }) => {
    await loginAsOwner(page);

    // Navigate to guestbook
    await page.click('a[href="/guestbook"]');
    await expect(page.locator('h1')).toHaveText('Guestbook');

    // Should show empty state
    await expect(page.locator('text=No entries yet')).toBeVisible();

    // Submit an entry
    await page.fill('#body', 'Hello from Playwright!');
    await page.click('button[type="submit"]');

    // Should see the entry
    await expect(page.locator('li')).toHaveCount(1);
    await expect(page.locator('li')).toContainText('Hello from Playwright!');
    await expect(page.locator('li')).toContainText('owner');
  });
});

test.describe('identity and peers', () => {
  test('view identity on settings page', async ({ page }) => {
    await loginAsOwner(page);

    // Navigate to settings
    await page.click('button:has-text("Settings")');
    await expect(page.locator('h1')).toHaveText('Settings');

    // Should see identity info
    await expect(page.locator('code')).toContainText('ed25519:');
    await expect(page.locator('img[alt="Contact card QR code"]')).toBeVisible();
  });

  test('add and remove peer', async ({ page }) => {
    await loginAsOwner(page);
    await page.click('button:has-text("Settings")');

    // Should show no peers
    await expect(page.locator('text=No peers yet')).toBeVisible();

    // Add a peer
    const contactCard = JSON.stringify({
      version: 1,
      nickname: 'test-peer',
      public_key: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      endpoints: [],
    });

    await page.fill('#peer-card', contactCard);
    await page.click('button:has-text("Add Peer")');

    // Should see the peer
    await expect(page.locator('li')).toHaveCount(1);
    await expect(page.locator('li')).toContainText('test-peer');

    // Remove the peer
    await page.click('button:has-text("Remove")');
    await expect(page.locator('text=No peers yet')).toBeVisible();
  });
});
