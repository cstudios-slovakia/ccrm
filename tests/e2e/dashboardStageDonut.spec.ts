import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { buildSyncPayload } from './helpers/fixture';

/**
 * The "Leads by stage" donut has no Open button. Each status is a link to the
 * leads list with that pipeline stage already selected.
 *
 * The widget is opened on a custom dashboard (`#dash_<id>`), not on `#dashboard`:
 * with `NEW_DASHBOARD_EDITION` on (src/utils/dashboardSection.ts) `#dashboard`
 * shows the KPI Performance Dashboard, while custom dashboards render the same
 * widget board (`DynamicDashboardView`) in either edition.
 */

const DASHBOARD_ID = 'qa-stage-donut';

/** The fixture, plus one custom dashboard holding the "Leads by stage" widget (as built by its preset). */
async function serveDonutDashboard(page: Page) {
  // Registered after the fixture's mocks, so Playwright asks this one first.
  await page.route('**/sync.php**', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const payload = buildSyncPayload();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...payload,
        customDashboards: [
          {
            id: DASHBOARD_ID,
            name: 'QA donut',
            icon: 'LayoutDashboard',
            color: '#4f46e5',
            prompts: [],
            activeModel: 'gpt-6.1-terra',
            archived: false,
            layout: {
              widgets: [
                {
                  id: 'qa_leads_by_status',
                  presetId: 'leads_by_status',
                  type: 'chart',
                  chartType: 'doughnut',
                  renderer: 'stageDonut',
                  title: { en: 'Leads by stage', sk: 'Leady podľa fázy', hu: 'Leadek fázis szerint' },
                  size: 'md',
                  settings: { statuses: [] },
                  mapping: { labelsKey: 'status', dataKey: 'count' },
                  query: { action: 'leads_by_status', params: {} },
                },
              ],
            },
          },
        ],
      }),
    });
  });
}

test('a stage on the donut opens leads filtered to that status', async ({ page }) => {
  await startSession(page);
  await serveDonutDashboard(page);
  await gotoView(page, `dash_${DASHBOARD_ID}`);

  const card = page
    .locator('h2', { hasText: 'Leady podľa fázy' })
    .locator('xpath=ancestor::div[@data-widget-card]')
    .first();

  await expect(card.getByRole('link', { name: 'Otvoriť' })).toHaveCount(0);
  await expect(card.locator('a[href="#leads?status=new"]')).toBeVisible();
  const offerSent = card.locator('a[href="#leads?status=offer%20sent"]');
  await expect(offerSent).toBeVisible();
  await expect(offerSent.locator('svg')).toBeVisible();

  await offerSent.click();

  await expect(page).toHaveURL(/#leads\?status=offer(%20|\+)sent/);
  // The leads stage filter shows the chosen stage (it no longer carries a "(count)"); the
  // same name inside the table is a lead row's status pill, so that one is left out.
  const stageFilter = page.getByRole('button', { name: /^offer sent$/i }).and(page.locator(':not(table *)'));
  await expect(stageFilter).toBeVisible();
});
