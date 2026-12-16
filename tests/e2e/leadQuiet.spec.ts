import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { buildSyncPayload } from './helpers/fixture';

/**
 * Leads without movement: the list at the top of My Tasks.
 *
 * A salesperson wants leads that have gone quiet to come back to them by themselves. The threshold is the
 * setting "Remind after days without movement" (Settings -> Leads); My Tasks starts with the open leads
 * nobody has touched for that long, each with a snooze of 7 / 14 / 21 / 28 days.
 *
 * The suite mocks /sync.php and /api/lead_quiet.php: the signed-in user is Erik, the threshold is 14 days.
 */

const pad = (n: number) => String(n).padStart(2, '0');
const daysAgo = (days: number, time = '10:00') => {
  const d = new Date(Date.now() - days * 86_400_000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`;
};

const lead = (over: Record<string, unknown>) => ({
  city: 'Bratislava',
  clientType: 'person',
  status: 'contacted',
  source: 'website',
  value: 1000,
  rating: 3,
  phone: '',
  email: '',
  address: { street: '', city: 'Bratislava', postalCode: '', country: 'Slovakia' },
  categories: [],
  timeline: [],
  ...over,
});

const QUIET = lead({ id: 'lead-quiet', name: 'Dlhé Ticho', owner: 'Erik', createdAt: daysAgo(30).slice(0, 10) });
const FRESH = lead({
  id: 'lead-fresh',
  name: 'Čerstvý Kontakt',
  owner: 'Erik',
  createdAt: daysAgo(40).slice(0, 10),
  // Old lead, but somebody phoned yesterday: that is movement.
  timeline: [{ id: 'ev-fresh', type: 'phone', timestamp: daysAgo(1), title: 'Hovor', content: '', author: 'Erik' }],
});
const NOBODY = lead({ id: 'lead-nobody', name: 'Bez Vlastníka', owner: '', createdAt: daysAgo(45).slice(0, 10) });
const OTHERS = lead({ id: 'lead-others', name: 'Cudzí Lead', owner: 'Mária', createdAt: daysAgo(50).slice(0, 10) });
const CLOSED = lead({ id: 'lead-closed', name: 'Stratený Lead', owner: 'Erik', status: 'lost', createdAt: daysAgo(60).slice(0, 10) });

const mockBackend = async (page: Page, days: number) => {
  const snoozes: Record<string, unknown>[] = [];
  await page.route('**/sync.php**', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...buildSyncPayload(), leads: [QUIET, FRESH, NOBODY, OTHERS, CLOSED] }),
    });
  });
  await page.route('**/api/lead_quiet.php**', (route) => {
    const req = route.request();
    const reply = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'GET') return reply({ days });
    const body = req.postDataJSON() as Record<string, unknown>;
    snoozes.push(body);
    return reply({ until: '2099-01-01' });
  });
  return snoozes;
};

test.describe('Leads without movement', () => {
  test('lists the quiet leads of the user and the ones nobody owns, not fresh, foreign or closed ones', async ({ page }) => {
    await startSession(page);
    await mockBackend(page, 14);
    await gotoView(page, '#tasks');

    const section = page.getByTestId('quiet-leads');
    await expect(section).toBeVisible();
    await expect(section.getByRole('heading', { name: /Leady bez pohybu\s*\(2\)/ })).toBeVisible();

    // Collapsed by default: no rows until the header is clicked.
    const toggle = page.getByTestId('quiet-leads-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(section.getByTestId('quiet-lead-row')).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');

    const rows = section.getByTestId('quiet-lead-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: 'Bez Vlastníka' })).toContainText('Bez vlastníka');
    await expect(rows.filter({ hasText: 'Dlhé Ticho' })).toContainText('30 dní bez pohybu');
    await expect(rows.filter({ hasText: 'Dlhé Ticho' })).not.toContainText('Bez vlastníka');
    for (const hidden of ['Čerstvý Kontakt', 'Cudzí Lead', 'Stratený Lead']) {
      await expect(section.getByText(hidden)).toHaveCount(0);
    }
  });

  test('a click on a row opens the lead', async ({ page }) => {
    await startSession(page);
    await mockBackend(page, 14);
    await gotoView(page, '#tasks');

    await page.getByTestId('quiet-leads-toggle').click();
    await page.getByTestId('quiet-lead-row').filter({ hasText: 'Dlhé Ticho' }).getByRole('button').first().click();
    await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#lead-lead-quiet');
  });

  test('nothing is shown while the setting is off', async ({ page }) => {
    await startSession(page);
    await mockBackend(page, 0);
    await gotoView(page, '#tasks');

    await expect(page.getByTestId('quiet-leads')).toHaveCount(0);
  });

  test('a snooze hides the lead and is saved on the server', async ({ page }) => {
    await startSession(page);
    const snoozes = await mockBackend(page, 14);
    await gotoView(page, '#tasks');

    await page.getByTestId('quiet-leads-toggle').click();
    const row = page.getByTestId('quiet-lead-row').filter({ hasText: 'Dlhé Ticho' });
    await row.getByRole('button', { name: /Odložiť/ }).click();
    await page.getByRole('option', { name: '14 dní' }).click();

    await expect(row).toHaveCount(0);
    await expect(page.getByTestId('quiet-lead-row')).toHaveCount(1);
    expect(snoozes).toEqual([{ action: 'snooze', leadId: 'lead-quiet', days: 14 }]);
  });
});
