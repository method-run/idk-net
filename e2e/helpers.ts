import type { Page, APIRequestContext } from '@playwright/test';

const TEST_PASSWORD = 'test-password-123';
const TEST_NICKNAME = 'e2e-node';

// The admin SPA is served under the /admin basepath (see gateway/client/src/router.tsx),
// so its client-side routes live at /admin/<route>. Root ("/") 302-redirects to /admin/.
const LOGIN_PATH = '/admin/login';

/**
 * Complete first-boot setup via the UI.
 * Navigates to / (which auto-redirects to the setup page on a fresh node), fills the
 * name + password form, and submits. Setup auto-logs-in and lands on Settings.
 * Use in the setup test; subsequent tests use loginAsOwner.
 */
export async function setupOwnerPassword(
  page: Page,
  password = TEST_PASSWORD,
  nickname = TEST_NICKNAME,
) {
  // On a fresh node the app detects setup === false and navigates to /admin/setup.
  await page.goto('/');
  await page.fill('#nickname', nickname);
  await page.fill('#password', password);
  await page.fill('#confirm', password);
  await page.click('button[type="submit"]');
}

/**
 * Log in as the owner via the UI and wait until the session is established.
 * Fills the login form and waits for the logged-in header ("Sign out") so callers
 * can safely navigate to authed pages without racing the cookie. Assumes setup is done.
 */
export async function loginAsOwner(page: Page, password = TEST_PASSWORD) {
  await page.goto(LOGIN_PATH);
  await page.fill('#password', password);
  await page.click('button[type="submit"]');
  // Successful login re-renders the header with a "Sign out" control — that's our
  // signal the session cookie is set before we navigate elsewhere.
  await page.getByRole('button', { name: 'Sign out' }).waitFor({ state: 'visible' });
}

/**
 * Log in via the API and return the response. The request context preserves the
 * session cookie, so follow-up requests are authenticated.
 * Useful for auth-gating tests that don't need a browser.
 */
export async function loginViaApi(request: APIRequestContext, password = TEST_PASSWORD) {
  const response = await request.post('/auth/login', {
    data: { password },
  });

  return response;
}

export { TEST_PASSWORD, TEST_NICKNAME };
