import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { buildSyncPayload } from './helpers/fixture';

/**
 * Referrals: Kováč Reality (a client) referred the lead Novák Stavby. Novák's project has no referral of
 * its own and inherits the lead's. The referrer shows as a column in both lists, as a chip under the
 * lead's and the project's name, and in the Referrals card of all three detail pages.
 */

test.use({ viewport: { width: 1440, height: 900 } });

async function start(page: Page) {
  await startSession(page);
  // Registered after the session mock, so this GET wins and the mock still handles every write.
  await page.route('**/sync.php**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const payload: any = buildSyncPayload();
    payload.leads = payload.leads.map((l: any) => (l.id === 'lead-novak' ? { ...l, referralLeadId: 'client-kovac' } : l));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
  });
}

test.describe('Referrals', () => {
  test('the leads list shows who referred a lead', async ({ page }) => {
    await start(page);
    await gotoView(page, '#leads');
    const row = page.locator('tbody tr', { hasText: 'Novák Stavby' }).first();
    await expect(row.locator('a[data-entity-ref]', { hasText: 'Kováč Reality' })).toBeVisible();
  });

  test('the lead detail names the referrer beside the name and in the Referrals card', async ({ page }) => {
    await start(page);
    await gotoView(page, '#lead-lead-novak');
    await expect(page.getByTestId('referral-chip')).toContainText('Kováč Reality');
    await expect(page.getByTestId('referrals-card')).toContainText('Kováč Reality');
  });

  test('a project inherits its lead referral', async ({ page }) => {
    await start(page);
    await gotoView(page, '#projects/project-2');
    await expect(page.getByTestId('referral-chip')).toContainText('Kováč Reality');
    await expect(page.getByTestId('referrals-card')).toContainText('Kováč Reality');
    // The empty picker names the inherited referrer, and nothing but the name.
    await expect(page.getByRole('button', { name: /^Kováč Reality s\.r\.o\./ }).first()).toBeVisible();
    await expect(page.getByText(/Z leadu|From the lead|A leadből/)).toHaveCount(0);
  });

  test('the client detail lists whom the client referred, with their projects', async ({ page }) => {
    await start(page);
    await gotoView(page, `#client-${encodeURIComponent('Kováč Reality s.r.o.')}`);
    const card = page.getByTestId('referrals-card');
    await expect(card).toContainText('Novák Stavby');
    await expect(card.locator('a[href="#projects/project-2"]')).toBeVisible();
  });
});
