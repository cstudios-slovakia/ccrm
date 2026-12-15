import { expect, test } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

/**
 * Overlays close when the user presses outside them (and on Escape).
 * The Leads date filter used to stay open until its own button was pressed again.
 */
test.describe('outside press closes overlays', () => {
  test('leads date-filter popup', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await startSession(page);
    await gotoView(page, '#leads');

    const trigger = page.locator('button[title^="Filter podľa dátumu"], button[title^="Date filter"], button[title^="Dátumszűrő"]').first();
    const popup = page.locator('.rounded-\\[24px\\].shadow-2xl').filter({ hasText: /\d{4}/ }).first();

    await trigger.click();
    await expect(popup).toBeVisible();

    // A press inside (its left padding) keeps it open.
    await popup.click({ position: { x: 8, y: 40 } });
    await expect(popup).toBeVisible();

    // A press on empty page space closes it.
    await page.mouse.click(5, 450);
    await expect(popup).toBeHidden();

    // Its own button still toggles (press on the button must not close and re-open).
    await trigger.click();
    await expect(popup).toBeVisible();
    await trigger.click();
    await expect(popup).toBeHidden();

    // Escape closes it too.
    await trigger.click();
    await expect(popup).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(popup).toBeHidden();
  });
});
