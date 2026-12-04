import { expect, test, type Page } from '@playwright/test';
import { startSession } from './helpers/appDriver';
import { TEST_USER } from './helpers/fixture';

/**
 * The login half of the MCP OAuth sign-in: oauth_authorize.php sends a signed-out user to
 * `/?oauth_continue=<consent page>`, and after signing in the app goes back there instead of
 * opening itself (src/utils/mcpOAuth.ts). The consent page itself is PHP and is covered by the
 * MCP probe (`npm run test:mcp -- --only=oauth`); here it is a stub.
 */

const BOOT = { timeout: 20_000 };

async function signedOut(page: Page) {
  await startSession(page);
  await page.addInitScript(() => {
    try {
      window.sessionStorage.removeItem('crm_current_user_rbac');
      window.sessionStorage.removeItem('crm_session_token');
    } catch {
      /* nothing seeded */
    }
  });
  await page.route('**/api/login.php', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, user: TEST_USER }) }),
  );
  await page.route('**/api/oauth_authorize.php**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>consent</title><h1>CONSENT STUB</h1>' }),
  );
}

async function logIn(page: Page) {
  const email = page.locator('input[type="email"]').first();
  await email.waitFor(BOOT);
  await email.fill(TEST_USER.email);
  await page.locator('input[type="password"]').first().fill('whatever');
  await page.locator('form button[type="submit"]').first().click();
}

test.describe('MCP OAuth: login hands back to the consent page', () => {
  test('after signing in, the browser returns to the consent page it came from', async ({ page }) => {
    await signedOut(page);
    const back = '/api/oauth_authorize.php?response_type=code&client_id=kpc_1&state=s%201';
    await page.goto('/?oauth_continue=' + encodeURIComponent(back), { waitUntil: 'domcontentloaded' });
    await logIn(page);
    await expect(page.getByRole('heading', { name: 'CONSENT STUB' })).toBeVisible();
    const url = new URL(page.url());
    expect(url.pathname).toBe('/api/oauth_authorize.php');
    expect(url.searchParams.get('client_id')).toBe('kpc_1');
    expect(url.searchParams.get('state')).toBe('s 1');
  });

  test('an oauth_continue pointing anywhere else is ignored and the app opens', async ({ page }) => {
    await signedOut(page);
    await page.goto('/?oauth_continue=' + encodeURIComponent('https://evil.example/api/oauth_authorize.php'), { waitUntil: 'domcontentloaded' });
    await logIn(page);
    await expect(page.locator('input[type="password"]')).toHaveCount(0, BOOT);
    const url = new URL(page.url());
    expect(url.host).not.toBe('evil.example');
    expect(url.pathname).toBe('/');
  });
});
