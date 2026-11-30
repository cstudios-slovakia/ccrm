import { expect, test } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

const SETTLE = { timeout: 20_000 };

test.describe('Tickets — One-click Create Lead from Ticket', () => {
  test('creates a linked pipeline lead from an unpaired ticket in one click and opens its lead detail view', async ({ page }) => {
    const ticket = {
      id: 'tck-lead-seed',
      ticketNumber: 'TCK-9042',
      subject: 'Nový dopyt z tiketu',
      title: 'Nový dopyt z tiketu',
      description: '<p>Klient chce cenovú ponuku na <b>nový modul</b>.</p>',
      status: 'open',
      priority: 'high',
      type: 'feature',
      reporterName: 'Jana Kováčová',
      reporterEmail: 'jana@acme.sk',
      reporterPhone: '+421900111222',
      createdAt: '2026-11-29 10:00:00',
      timeEntries: [],
      messages: [],
    };

    await startSession(page, { tickets: [ticket] });
    await gotoView(page, '#tickets');

    const row = page.locator('text=TCK-9042').first();
    await expect(row).toBeVisible(SETTLE);
    await row.click();

    // Both the header button and unpaired card button are available
    await expect(page.getByTestId('ticket-card-create-lead-btn')).toBeVisible(SETTLE);
    const createLeadBtn = page.getByTestId('ticket-create-lead-btn');
    await expect(createLeadBtn).toBeVisible(SETTLE);
    await createLeadBtn.click();

    // Navigates straight to the newly created lead (#leads/lead-...)
    await page.waitForFunction(() => window.location.hash.startsWith('#leads/lead-'), undefined, SETTLE);
    const leadId = await page.evaluate(() =>
      decodeURIComponent(window.location.hash.replace(/^#leads\//, '')),
    );
    expect(leadId).toMatch(/^lead-\d+/);

    // Lead detail renders with ticket subject and ticket-sourced interest note
    await expect(page.locator('main')).toContainText('Nový dopyt z tiketu', SETTLE);
    await expect(page.locator('main')).toContainText('TCK-9042', SETTLE);
  });
});
