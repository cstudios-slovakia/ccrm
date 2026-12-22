import { expect, test } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

/** The big "Open project" button above the lead's timeline: there when a project is paired, gone when not. */
test.describe('Lead: open project button', () => {
  test('a lead with a project shows the button above the tabs and it opens the project', async ({ page }) => {
    await startSession(page);
    await gotoView(page, '#lead-lead-silvia');

    const button = page.locator('[data-lead-project-buttons]').getByRole('button', { name: /Otvoriť projekt/ });
    await expect(button).toHaveCount(1);
    await expect(button).toContainText('Strecha Silvia — etapa 1');

    const box = (await button.boundingBox())!;
    const tabs = (await page.locator('#lead-detail-tabs').getByRole('tab').first().boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(tabs.y);

    await button.click();
    await expect(page).toHaveURL(/#projects\/project-1/);
  });

  test('a lead without a project shows no button', async ({ page }) => {
    await startSession(page);
    await gotoView(page, '#lead-lead-horvath');
    await expect(page.locator('#lead-detail-tabs')).toBeVisible();
    await expect(page.locator('[data-lead-project-buttons]')).toHaveCount(0);
  });
});
