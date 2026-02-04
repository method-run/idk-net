import { test, expect } from '@playwright/test';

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
    await page.goto('/');

    // Should see setup page
    await expect(page.locator('h1')).toHaveText('IDK-Net Setup');

    // Set up password
    await page.fill('#password', 'test-password-123');
    await page.fill('#confirm', 'test-password-123');
    await page.click('button[type="submit"]');

    // Should redirect to login
    await expect(page.locator('h1')).toHaveText('IDK-Net');
    await expect(page.locator('input#password')).toBeVisible();

    // Log in
    await page.fill('#password', 'test-password-123');
    await page.click('button[type="submit"]');

    // Should see dashboard
    await expect(page.locator('h1')).toHaveText('IDK-Net');
    await expect(page.locator('a[href="/guestbook"]')).toBeVisible();
    await expect(page.locator('button')).toHaveText('Log Out');
  });

  test('wrong password shows error', async ({ page }) => {
    await page.goto('/');

    // After setup from previous test, should see login page
    await expect(page.locator('h1')).toHaveText('IDK-Net');

    await page.fill('#password', 'wrong-password');
    await page.click('button[type="submit"]');

    await expect(page.locator('[role="alert"]')).toHaveText('Invalid password');
  });

  test('logout returns to login page', async ({ page }) => {
    await page.goto('/');

    // Login
    await page.fill('#password', 'test-password-123');
    await page.click('button[type="submit"]');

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

  test('authenticated request to /guestbook returns guestbook response', async ({ request }) => {
    // Login to get session cookie
    const loginResponse = await request.post('/auth/login', {
      data: { password: 'test-password-123' },
    });

    expect(loginResponse.status()).toBe(200);

    // Now access guestbook (request context preserves cookies)
    const guestbookResponse = await request.get('/guestbook');

    expect(guestbookResponse.status()).toBe(200);
    expect(await guestbookResponse.json()).toEqual({ message: 'Hello from Guestbook' });
  });

  test('/auth/status returns correct state', async ({ request }) => {
    const response = await request.get('/auth/status');

    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.setup).toBe(true);
    expect(typeof body.loggedIn).toBe('boolean');
  });
});
