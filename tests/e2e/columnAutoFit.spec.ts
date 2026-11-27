import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

/**
 * Double-clicking a column's resize handle fits the column to its content (ui/ResizableTh).
 * It once worked in Projects and did nothing in Leads: the first press stored the widths, the
 * heavy leads view re-rendered for longer than the double-press window, and the second press was
 * taken for a new drag.
 */

test.use({ viewport: { width: 1440, height: 900 } });

async function headWidth(page: Page, colKey: string) {
  return page.locator(`thead th[data-col-key="${colKey}"]`).first().evaluate((el) => (el as HTMLElement).offsetWidth);
}

async function doubleClickHandle(page: Page, colKey: string) {
  // The visible handle may be the sticky-head copy; click whatever sits on top at that spot.
  const box = (await page.locator(`thead th[data-col-key="${colKey}"] [role="separator"]`).first().boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
}

test.describe('Column auto-fit', () => {
for (const [hash, colKey] of [
  ['#leads', 'city'],
  ['#projects', 'name'],
] as const) {
  test(`${hash}: double-clicking a column separator fits the column to its content`, async ({ page }) => {
    await startSession(page);
    await gotoView(page, hash);
    const th = page.locator(`thead th[data-col-key="${colKey}"]`).first();
    await expect(th).toBeVisible();

    // Make the column far too wide first, by dragging its handle.
    const box = (await th.locator('[role="separator"]').boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 300, y, { steps: 5 });
    await page.mouse.up();
    const wide = await headWidth(page, colKey);
    expect(wide, 'the drag widened the column').toBeGreaterThan(300);

    await page.waitForTimeout(600);
    await doubleClickHandle(page, colKey);
    await expect.poll(() => headWidth(page, colKey), { message: 'the double-click shrank the column to its content' }).toBeLessThan(wide - 100);
  });
}
});
