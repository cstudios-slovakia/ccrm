import { expect, test } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

/**
 * The header's "Add new" menu (src/components/header/HeaderQuickAdd.tsx,
 * src/utils/quickAdd.ts). A `request` entry stores a short-lived request and
 * navigates; the view opens its own form, whether it mounts because of the
 * request or is already on screen.
 */

const TICKET_FORM = /^(Create Support Ticket|Vytvoriť podporný tiket|Támogatási jegy létrehozása)$/;

test.describe('Header: Add new', () => {
  test('lists the entries by group and opens the ticket form from another page', async ({ page }) => {
    await startSession(page);
    await gotoView(page, '#dashboard');

    await page.locator('header').getByTestId('header-quick-add').click();
    for (const id of ['task', 'lead', 'client', 'project', 'ticket', 'price_offer', 'income', 'expense']) {
      await expect(page.getByTestId(`quick-add-${id}`)).toBeVisible();
    }

    await page.getByTestId('quick-add-ticket').click();
    await expect.poll(() => new URL(page.url()).hash).toBe('#tickets');
    await expect(page.getByRole('heading', { name: TICKET_FORM })).toBeVisible();
  });

  test('opens the form at once when its view is already open', async ({ page }) => {
    await startSession(page);
    await gotoView(page, '#tickets');

    await page.locator('header').getByTestId('header-quick-add').click();
    await page.getByTestId('quick-add-ticket').click();
    await expect(page.getByRole('heading', { name: TICKET_FORM })).toBeVisible();
  });

  test('a task opens the new task window over the current page', async ({ page }) => {
    await startSession(page);
    await gotoView(page, '#dashboard');

    await page.locator('header').getByTestId('header-quick-add').click();
    await page.getByTestId('quick-add-task').click();

    const popup = page.getByRole('dialog');
    await expect(popup).toBeVisible();
    expect(new URL(page.url()).hash).toBe('#dashboard');
    // The window of the redesign: heading, dictation, the strip, the Details card and the footer.
    await expect(popup.getByRole('heading', { name: /^(New task|Nová úloha|Új feladat)$/ })).toBeVisible();
    await expect(popup.getByTestId('voice-record-button')).toBeVisible();
    await expect(popup.getByTestId('task-composer-properties')).toBeVisible();
    await expect(popup.getByTestId('task-composer-details')).toBeVisible();
    await expect(popup.getByRole('button', { name: /^(Create task|Vytvoriť úlohu|Feladat létrehozása)$/ })).toBeVisible();
    await expect(popup.getByRole('button', { name: /^(Create & next|Vytvoriť a ďalšia|Létrehozás és következő)$/ })).toBeVisible();

    await popup.getByRole('button', { name: /^(Close|Zavrieť|Bezárás)$/ }).click();
    await expect(popup).toBeHidden();
    expect(new URL(page.url()).hash).toBe('#dashboard');
  });

  test('a lead opens the quick lead / client form in place', async ({ page }) => {
    await startSession(page);
    await gotoView(page, '#dashboard');

    await page.locator('header').getByTestId('header-quick-add').click();
    await page.getByTestId('quick-add-lead').click();
    await expect(page.getByText(/^(New lead \/ client|Nový lead \/ klient|Új lead \/ ügyfél)$/)).toBeVisible();
    expect(new URL(page.url()).hash).toBe('#dashboard');
  });
});
