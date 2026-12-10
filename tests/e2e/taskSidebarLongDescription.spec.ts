import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { buildSyncPayload } from './helpers/fixture';

/**
 * A long description must not break the Edit Task sidebar: the dialog keeps filling the viewport, the header
 * stays at the top, the footer at the bottom, and the edit pane scrolls inside.
 */

const SETTLE = { timeout: 20_000 };
const TASK = 'Zavolať klientke Silvii';

const LONG = Array.from(
  { length: 60 },
  (_, i) => `Riadok ${i + 1}: dlhý popis problému s veľa textu, ktorý sa zalamuje na viac riadkov v editore popisu úlohy.`,
).join('\n\n');

async function serveLongDescription(page: Page) {
  await page.route('**/sync.php**', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const payload = buildSyncPayload();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...payload,
        tasks: payload.tasks.map((task) => (task.id === 'task-1' ? { ...task, description: LONG } : task)),
      }),
    });
  });
}

async function openSidebar(page: Page) {
  const tomorrowBtn = page.getByRole('button', { name: /^(Tomorrow|Zajtra|Holnap) \(\d+\)/ }).first();
  if (await tomorrowBtn.isVisible().catch(() => false)) await tomorrowBtn.click();
  const card = page.locator('[data-task-card]').filter({ hasText: TASK }).first();
  await expect(card).toBeVisible(SETTLE);
  await card.getByTitle(/^(Edit Task|Upraviť úlohu|Feladat szerkesztése)$/).locator('visible=true').first().click();
  const panel = page.getByTestId('task-side-panel');
  await expect(panel).toBeVisible(SETTLE);
  return panel;
}

for (const [width, height] of [[1706, 1260], [1280, 900], [900, 900]] as const) {
  test(`long description keeps the sidebar framed at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await startSession(page);
    await serveLongDescription(page);
    await gotoView(page, '#tasks');
    const panel = await openSidebar(page);
    await expect(panel.getByText('Riadok 60:')).toBeAttached(SETTLE);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `test-results/long-desc-${width}.png` });

    const dialog = panel.getByRole('dialog');
    const box = await dialog.boundingBox();
    expect(Math.round(box?.y ?? -1)).toBe(0);
    expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(height);

    // The editor's floating parts must not make the dialog frame itself scrollable.
    const frame = await dialog.evaluate((el) => ({ top: el.scrollTop, scroll: el.scrollHeight, client: el.clientHeight }));
    expect(frame.top).toBe(0);
    expect(frame.scroll).toBe(frame.client);

    await expect(panel.getByTestId('task-drawer-save-btn')).toBeInViewport();
    const save = await panel.getByTestId('task-drawer-save-btn').boundingBox();
    expect(Math.round((save?.y ?? 0) + (save?.height ?? 0))).toBeGreaterThan(height - 120);
  });
}
