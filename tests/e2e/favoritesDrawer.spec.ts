import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

/**
 * The favorites panel under the heart in the header: newest/oldest sorting and
 * a grid/list switch (a customer request). The fixture runs in Slovak.
 */

const panel = (page: Page) => page.getByRole('dialog', { name: 'Panel obľúbených položiek' });

async function pinTwoLeads(page: Page) {
  await gotoView(page, '#leads');
  const pin = () => page.locator('tbody button[title="Pridať do obľúbených"]:visible').first().click();
  await pin();
  // addedAt is a millisecond timestamp: keep the two pins apart.
  await page.waitForTimeout(30);
  await pin();
}

async function openPanel(page: Page) {
  await page.getByRole('button', { name: 'Obľúbené položky' }).first().click();
  await expect(panel(page)).toBeVisible();
}

const titles = (page: Page, kind: 'grid' | 'list') =>
  panel(page).locator(`[data-favorite-item="${kind}"] h4`).allInnerTexts();

test('favorites panel sorts newest/oldest and switches between grid and list', async ({ page }) => {
  await startSession(page);
  await pinTwoLeads(page);
  await openPanel(page);

  const dialog = panel(page);
  await expect(dialog.locator('[data-favorite-item="grid"]')).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: 'Najnovšie' })).toHaveAttribute('aria-pressed', 'true');
  const newestFirst = await titles(page, 'grid');
  await page.screenshot({ path: 'test-results/favorites-grid.png' });

  await dialog.getByRole('button', { name: 'Najstaršie' }).click();
  await expect.poll(() => titles(page, 'grid')).toEqual([...newestFirst].reverse());

  await dialog.getByRole('button', { name: 'Zoznam' }).click();
  await expect(dialog.locator('[data-favorite-item="list"]')).toHaveCount(2);
  await expect(dialog.locator('[data-favorite-item="grid"]')).toHaveCount(0);
  expect(await titles(page, 'list')).toEqual([...newestFirst].reverse());
  // The list shows when each record was created, not when it was pinned (today).
  const created = await dialog.locator('[data-favorite-created]').allInnerTexts();
  expect(created).toHaveLength(2);
  expect(created).not.toContain(new Date().toLocaleDateString('sk-SK'));
  await page.screenshot({ path: 'test-results/favorites-list.png' });

  // Both choices are user preferences: they survive closing and reopening.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await openPanel(page);
  await expect(panel(page).locator('[data-favorite-item="list"]')).toHaveCount(2);
  await expect(panel(page).getByRole('button', { name: 'Najstaršie' })).toHaveAttribute('aria-pressed', 'true');
});
