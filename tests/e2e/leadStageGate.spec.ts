import { expect, test, type Locator, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

/**
 * The lead's "Fázová brána a úlohy" card: a task that locks the stage blocks the move to another
 * stage until it is done. The fixture runs in Slovak; Silvia is in the stage "accepted".
 */

const LEAD_HASH = '#lead-lead-silvia';
const NEW_TITLE = 'Podpísať preberací protokol';

const card = (page: Page) => page.getByTestId('lead-stage-gate-card');
const form = (page: Page) => page.getByTestId('lead-gate-form');

/** The stage dropdown under "Stav leadu". */
const stageSelect = (page: Page): Locator =>
  page.locator('label', { hasText: /^Stav leadu/ }).locator('xpath=..').getByRole('button').first();

/** Picks another stage; the guard either lets it through or keeps the stage where it was. */
async function moveStageTo(page: Page, stage: string) {
  await stageSelect(page).click();
  await page.getByRole('option', { name: stage, exact: true }).click();
}

test.describe('Lead stage gate card', () => {
  test('a locking task blocks the stage move until it is completed', async ({ page }) => {
    await startSession(page);
    await gotoView(page, LEAD_HASH);

    await expect(card(page).getByRole('heading', { name: 'Fázová brána a úlohy' })).toBeVisible();
    await expect(stageSelect(page)).toHaveText(/accepted/i);

    // Add a task that locks the stage.
    await form(page).getByLabel('Názov úlohy').fill(NEW_TITLE);
    await form(page).getByTestId('lead-gate-lock-switch').click();
    await expect(form(page).getByTestId('lead-gate-lock-switch')).toHaveAttribute('aria-checked', 'true');
    await form(page).getByRole('button', { name: 'Pridať úlohu fázovej brány' }).click();

    const row = card(page).getByTestId('lead-gate-task').filter({ hasText: NEW_TITLE });
    await expect(row).toBeVisible();
    await expect(row).toContainText('Zámok');
    await expect(form(page).getByLabel('Názov úlohy')).toHaveValue('');

    // The stage does not move while the task is open.
    await moveStageTo(page, 'contacted');
    await expect(stageSelect(page)).toHaveText(/accepted/i);

    // Completing the task unblocks the move.
    await row.getByRole('button', { name: /^Stav úlohy:/ }).click();
    await page.getByRole('option', { name: 'Hotová', exact: true }).click();
    await expect(row.getByRole('button', { name: 'Stav úlohy: Hotová' })).toBeVisible();

    await moveStageTo(page, 'contacted');
    await expect(stageSelect(page)).toHaveText(/contacted/i);
  });

  test('a task without the lock does not hold the stage', async ({ page }) => {
    await startSession(page);
    await gotoView(page, LEAD_HASH);

    await form(page).getByLabel('Názov úlohy').fill(NEW_TITLE);
    await expect(form(page).getByTestId('lead-gate-lock-switch')).toHaveAttribute('aria-checked', 'false');
    await form(page).getByRole('button', { name: 'Pridať úlohu fázovej brány' }).click();

    const row = card(page).getByTestId('lead-gate-task').filter({ hasText: NEW_TITLE });
    await expect(row).toBeVisible();
    await expect(row).not.toContainText('Zámok');

    await moveStageTo(page, 'contacted');
    await expect(stageSelect(page)).toHaveText(/contacted/i);
  });

  test('the form keeps the voice button and shows the assignee label and the lock hint', async ({ page }) => {
    await startSession(page);
    await gotoView(page, LEAD_HASH);

    await expect(form(page).getByTestId('voice-record-button')).toBeVisible();
    await expect(form(page).getByRole('button', { name: /Hlasom/ })).toBeVisible();
    await expect(form(page).getByText('Riešiteľ', { exact: true })).toBeVisible();
    await expect(form(page).getByText('Kým nie je táto úloha dokončená.')).toBeVisible();
  });
});
