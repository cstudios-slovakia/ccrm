import { expect, test } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

/**
 * Global Tasks is a 50/50 split like My Tasks: the task buckets on the left, the team workload on the
 * right. A fixed 340-480px left column used to squeeze the task rows until their titles, badges and
 * tags collapsed into a narrow strip.
 */

for (const [width, height] of [[1440, 900], [1920, 1080], [2452, 1100]] as const) {
  test(`Global Tasks splits into two equal columns at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await startSession(page);
    await gotoView(page, '#tasks');
    await page.getByRole('button', { name: 'Globálne úlohy', exact: true }).click();

    const split = page.getByTestId('global-tasks-split');
    await expect(split).toBeVisible({ timeout: 20_000 });
    const [left, right] = await split.evaluate((el) =>
      Array.from(el.children).map((c) => Math.round(c.getBoundingClientRect().width)),
    );
    expect(left).toBeGreaterThan(400);
    expect(Math.abs(left - right)).toBeLessThanOrEqual(2);
  });
}
