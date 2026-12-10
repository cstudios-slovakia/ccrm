import { expect, test, type Locator, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { buildSyncPayload } from './helpers/fixture';

/**
 * Every block of the description editor is its own contenteditable, so the browser alone can never select
 * across paragraphs. The editor adds its own block selection: drag from one block into another, or press
 * Ctrl+A a second time. The selected blocks can be copied, cut, deleted and typed over.
 */

const SETTLE = { timeout: 20_000 };
const TASK = 'Zavolať klientke Silvii';
const LINES = ['Prvý odsek textu', 'Druhý odsek textu', 'Tretí odsek textu', 'Štvrtý odsek textu'];

async function serveDescription(page: Page) {
  await page.route('**/sync.php**', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const payload = buildSyncPayload();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...payload,
        tasks: payload.tasks.map((task) => (task.id === 'task-1' ? { ...task, description: LINES.join('\n') } : task)),
      }),
    });
  });
}

async function openEditor(page: Page): Promise<Locator> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await startSession(page);
  await serveDescription(page);
  await gotoView(page, '#tasks');
  const tomorrowBtn = page.getByRole('button', { name: /^(Tomorrow|Zajtra|Holnap) \(\d+\)/ }).first();
  if (await tomorrowBtn.isVisible().catch(() => false)) await tomorrowBtn.click();
  const card = page.locator('[data-task-card]').filter({ hasText: TASK }).first();
  await expect(card).toBeVisible(SETTLE);
  await card.getByTitle(/^(Edit Task|Upraviť úlohu|Feladat szerkesztése)$/).locator('visible=true').first().click();
  const panel = page.getByTestId('task-side-panel');
  await expect(panel).toBeVisible(SETTLE);
  const rows = panel.locator('[data-block-row]');
  await expect(rows).toHaveCount(LINES.length, SETTLE);
  await expect(rows.first()).toContainText(LINES[0]);
  return rows;
}

const selected = (rows: Locator) =>
  rows.evaluateAll((els) => els.filter((e) => e.getAttribute('data-block-selected') === 'true').length);

test('dragging from one paragraph into another selects every block in between', async ({ page }) => {
  const rows = await openEditor(page);
  const a = (await rows.nth(0).boundingBox())!;
  const c = (await rows.nth(2).boundingBox())!;
  await page.mouse.move(a.x + 40, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 60, a.y + a.height + 4, { steps: 4 });
  await page.mouse.move(c.x + 120, c.y + c.height / 2, { steps: 8 });
  await page.mouse.up();

  await expect(rows.nth(0)).toHaveAttribute('data-block-selected', 'true');
  await expect(rows.nth(1)).toHaveAttribute('data-block-selected', 'true');
  await expect(rows.nth(2)).toHaveAttribute('data-block-selected', 'true');
  await expect(rows.nth(3)).not.toHaveAttribute('data-block-selected', 'true');

  // The highlight is one band: it also fills the gap between two selected paragraphs, and stops at the last.
  const gapFill = await rows.nth(0).evaluate((el) => {
    const after = getComputedStyle(el, '::after');
    const next = el.nextElementSibling!.getBoundingClientRect();
    return { fill: parseFloat(after.height), space: next.top - el.getBoundingClientRect().bottom, bg: after.backgroundColor };
  });
  expect(gapFill.space).toBeGreaterThan(0);
  expect(Math.abs(gapFill.fill - gapFill.space)).toBeLessThanOrEqual(1);
  expect(gapFill.bg).not.toBe('rgba(0, 0, 0, 0)');
  await expect(rows.nth(2)).not.toHaveAttribute('data-block-joined-next', 'true');

  await page.keyboard.press('Control+C');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(LINES.slice(0, 3).join('\n'));

  // A click anywhere in the text ends the block selection.
  await rows.nth(3).getByText(LINES[3]).click();
  expect(await selected(rows)).toBe(0);
});

test('selecting text inside one paragraph by dragging stays a normal text selection', async ({ page }) => {
  const rows = await openEditor(page);
  const a = (await rows.nth(0).boundingBox())!;
  await page.mouse.move(a.x + 4, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 120, a.y + a.height / 2, { steps: 6 });
  await page.mouse.up();
  expect(await selected(rows)).toBe(0);
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).not.toBe('');
});

test('Ctrl+A selects the paragraph first, then every paragraph; Backspace removes them', async ({ page }) => {
  const rows = await openEditor(page);
  await rows.nth(1).getByText(LINES[1]).click();

  await page.keyboard.press('Control+A');
  expect(await selected(rows)).toBe(0);
  expect(await page.evaluate(() => window.getSelection()?.toString().trim())).toBe(LINES[1]);

  await page.keyboard.press('Control+A');
  expect(await selected(rows)).toBe(LINES.length);

  await page.keyboard.press('Control+C');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(LINES.join('\n'));

  await page.keyboard.press('Backspace');
  await expect(page.locator('[data-block-row]')).toHaveCount(1);
  await expect(page.locator('[data-block-row]').first()).not.toContainText(LINES[0]);
  expect(await page.evaluate(() => document.activeElement?.getAttribute('contenteditable'))).toBe('true');
});

test('typing over the selected paragraphs replaces them, Escape keeps them', async ({ page }) => {
  const rows = await openEditor(page);
  await rows.nth(0).getByText(LINES[0]).click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+A');
  expect(await selected(rows)).toBe(LINES.length);

  await page.keyboard.press('Escape');
  expect(await selected(rows)).toBe(0);
  await expect(page.locator('[data-block-row]')).toHaveCount(LINES.length);

  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+A');
  expect(await selected(rows)).toBe(LINES.length);
  await page.keyboard.type('Nový text');
  await expect(page.locator('[data-block-row]')).toHaveCount(1);
  await expect(page.locator('[data-block-row]').first()).toContainText('Nový text');
});
