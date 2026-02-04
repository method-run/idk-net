import type { Page, APIRequestContext } from '@playwright/test';

const TEST_PASSWORD = 'test-password-123';

/**
 * Set up the owner password via the UI.
 * Navigates to /, fills the setup form, and submits.
 * Use in tests that need a configured instance.
 */
export async function setupOwnerPassword(page: Page, password = TEST_PASSWORD) {
  await page.goto('/');
  await page.fill('#password', password);
  await page.fill('#confirm', password);
  await page.click('button[type="submit"]');
}

/**
 * Log in as the owner via the UI.
 * Fills the login form and submits. Assumes setup has already been done.
 */
export async function loginAsOwner(page: Page, password = TEST_PASSWORD) {
  await page.goto('/');
  await page.fill('#password', password);
  await page.click('button[type="submit"]');
}

/**
 * Log in via the API and return the request context (which preserves cookies).
 * Useful for auth gating tests that don't need a browser.
 */
export async function loginViaApi(request: APIRequestContext, password = TEST_PASSWORD) {
  const response = await request.post('/auth/login', {
    data: { password },
  });

  return response;
}

export { TEST_PASSWORD };
