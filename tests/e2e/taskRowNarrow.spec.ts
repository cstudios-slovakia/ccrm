import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

/**
 * A task row lays itself out by its own width. At 1024px My Tasks and Global Tasks put the list in a
 * column of about 420px, but the row used to follow the whole workspace's width and drew its wide layout
 * there: the title collapsed to nothing and the date, tags and assignee piled up beside each other.
 * The title must always get a readable width and the row must never overflow sideways.
 */

const SIZES = [[1024, 800], [1280, 900], [1920, 1080], [2452, 1100]] as const;

async function checkFirstRow(page: Page) {
  const card = page.locator('[data-task-card]').first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  const title = card.locator('span.break-words[title]').first();
  const box = (await title.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(150);
  const overflow = await card.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

for (const [width, height] of SIZES) {
  test(`My Tasks rows keep a readable title at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await startSession(page);
    await gotoView(page, '#tasks');
    await checkFirstRow(page);
  });

  test(`Global Tasks rows keep a readable title at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await startSession(page);
    await gotoView(page, '#tasks');
    await page.getByRole('button', { name: 'Globálne úlohy', exact: true }).click();
    await checkFirstRow(page);
  });
}
