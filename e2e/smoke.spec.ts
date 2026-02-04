import { test, expect } from '@playwright/test';

test('gateway serves hello page with IDK-Net heading', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('h1')).toHaveText('IDK-Net');
  await expect(page.locator('p')).toContainText('Your personal internet');
});

test('hello page has a guestbook link', async ({ page }) => {
  await page.goto('/');
  const link = page.locator('a[href="/guestbook"]');
  await expect(link).toBeVisible();
  await expect(link).toHaveText('Guestbook');
});

test('guestbook proxy returns hello JSON', async ({ request }) => {
  const response = await request.get('/guestbook');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ message: 'Hello from Guestbook' });
});
