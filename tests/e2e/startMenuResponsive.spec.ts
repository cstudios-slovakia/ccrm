import { expect, test } from '@playwright/test';
import { startSession, waitForAppReady } from './helpers/appDriver';

/**
 * The Start Menu's columns follow the panel, not the viewport: beside the
 * sidebar a 1125px window leaves it ~745px, where four columns broke module
 * names in the middle of a word ("Evidenci|a času").
 */
const WIDTHS = [
  { width: 390, columns: 1 },
  { width: 700, columns: 2 },
  { width: 1125, columns: 3 },
  { width: 1366, columns: 4 },
  { width: 1920, columns: 4 },
];

for (const { width, columns } of WIDTHS) {
  test(`start menu shows ${columns} column(s) with whole words at ${width}px`, async ({ page }, testInfo) => {
    // Start wide: the START button lives in the desktop sidebar.
    await page.setViewportSize({ width: 1440, height: 1000 });
    await startSession(page);
    await page.goto('/');
    await waitForAppReady(page);
    await page.locator('button[title]').filter({ hasText: 'START' }).first().click();
    const groups = page.locator('[data-start-menu-groups]');
    await expect(groups).toBeVisible();
    await page.setViewportSize({ width, height: 1000 });

    await expect
      .poll(() =>
        groups.evaluate(
          (el) => new Set(Array.from(el.children, (c) => Math.round(c.getBoundingClientRect().left))).size,
        ),
      )
      .toBe(columns);

    const broken = await groups.evaluate((el) => {
      const out: string[] = [];
      el.querySelectorAll('[data-nav-id] span.text-ui').forEach((label) => {
        const node = label.firstChild;
        if (!node) return;
        for (const m of (node.textContent ?? '').matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, m.index);
          range.setEnd(node, m.index + m[0].length);
          const tops = new Set(Array.from(range.getClientRects(), (r) => Math.round(r.top)));
          if (tops.size > 1) out.push(m[0]);
        }
      });
      return out;
    });
    expect(broken).toEqual([]);
    await page.waitForTimeout(400); // entrance animation, for the screenshot only
    await page.screenshot({ path: testInfo.outputPath(`start-menu-${width}.png`) });
  });
}
