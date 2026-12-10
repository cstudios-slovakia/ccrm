import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

/**
 * Calendar tab of Time tracking: a timed entry is moved by dragging it, like in Toggl. The tracked
 * time stays the same and the start and end follow where it is released. The backend is mocked
 * (tests/e2e/helpers/timeTrackingMock.ts); seeded "Návrh cenovej ponuky" runs today 08:00–09:30.
 */

type Update = { id?: string; startAt?: string; endAt?: string; durationSec?: number; entryDate?: string };

/** Every `update` the app posts to time_entries.php. */
function recordUpdates(page: Page): Update[] {
  const seen: Update[] = [];
  void page.route('**/api/time_entries.php**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      try {
        const body = req.postDataJSON() as Update & { action?: string };
        if (body?.action === 'update') seen.push(body);
      } catch {
        /* not JSON */
      }
    }
    await route.fallback();
  });
  return seen;
}

async function openCalendar(page: Page) {
  await gotoView(page, '#time-tracking');
  await page.getByRole('tab', { name: /Kalendár|Calendar|Naptár/ }).click();
  await expect(page.locator('[data-testid="calendar-block"][data-entry-id="te-seed-1"]')).toBeVisible();
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const localHm = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

test.describe('Time tracking calendar', () => {
  test('dragging an entry moves it two hours later and keeps its length', async ({ page }) => {
    await startSession(page);
    const updates = recordUpdates(page);
    await openCalendar(page);

    const block = page.locator('[data-testid="calendar-block"][data-entry-id="te-seed-1"]');
    const column = block.locator('xpath=ancestor::*[@data-cal-grid="hour"][1]');
    const hourPx = ((await column.boundingBox())?.height ?? 0) / 24;
    expect(hourPx).toBeGreaterThan(10);
    const box = (await block.boundingBox())!;
    // Grab the middle of the block (well above the resize handle) and release two hours lower.
    const x = box.x + box.width / 2;
    const y = box.y + Math.min(12, box.height / 3);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + hourPx, { steps: 5 });
    await page.mouse.move(x, y + 2 * hourPx, { steps: 5 });
    await page.mouse.up();

    await expect.poll(() => updates.length).toBe(1);
    const u = updates[0];
    expect(u.id).toBe('te-seed-1');
    expect(localHm(u.startAt!)).toBe('10:00');
    expect(localHm(u.endAt!)).toBe('11:30');
    expect(u.durationSec).toBe(5400);
    await expect(block).toContainText('10:00–11:30');
    // A drag is not a click: no popover opens.
    await expect(page.locator('[data-cal-popover]')).toHaveCount(0);
  });

  test('an off-grid timer entry keeps its tracked seconds when dragged', async ({ page }) => {
    await startSession(page);
    await gotoView(page, '#time-tracking');
    // Make the seed look like a real timer entry: 08:07:13–09:02:30 (55 min 17 s).
    const start = new Date();
    start.setHours(8, 7, 13, 0);
    const end = new Date(start.getTime() + 3317 * 1000);
    await page.evaluate(async ({ startAt, endAt }) => {
      await fetch('/api/time_entries.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'update', id: 'te-seed-1', startAt, endAt }) });
    }, { startAt: start.toISOString(), endAt: end.toISOString() });
    const updates = recordUpdates(page);
    await openCalendar(page);

    const block = page.locator('[data-testid="calendar-block"][data-entry-id="te-seed-1"]');
    await expect(block).toContainText('08:07–09:02');
    const column = block.locator('xpath=ancestor::*[@data-cal-grid="hour"][1]');
    const hourPx = ((await column.boundingBox())?.height ?? 0) / 24;
    const box = (await block.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + Math.min(12, box.height / 3);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 2 * hourPx, { steps: 8 });
    await page.mouse.up();

    await expect.poll(() => updates.length).toBe(1);
    const u = updates[0];
    // The start snaps to the grid where it was released (10:07 → 10:00); the length is kept to the second.
    expect(localHm(u.startAt!)).toBe('10:00');
    expect(u.durationSec).toBe(3317);
    expect(Date.parse(u.endAt!) - Date.parse(u.startAt!)).toBe(3317 * 1000);
    await expect(block).toContainText('10:00–10:55');
  });

  test('dragging an entry onto another day keeps its times of day', async ({ page }) => {
    await startSession(page);
    const updates = recordUpdates(page);
    await openCalendar(page);

    const block = page.locator('[data-testid="calendar-block"][data-entry-id="te-seed-1"]');
    // Another day of the same (Monday-first) week: the next day, or the previous one on a Sunday.
    const day = new Date();
    day.setDate(day.getDate() + (day.getDay() === 0 ? -1 : 1));
    const targetDay = ymd(day);
    const target = page.locator(`[data-cal-grid="hour"][data-cal-day="${targetDay}"]`);
    const from = (await block.boundingBox())!;
    const to = (await target.boundingBox())!;
    const y = from.y + Math.min(12, from.height / 3);
    await page.mouse.move(from.x + from.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, y, { steps: 8 });
    await page.mouse.up();

    await expect.poll(() => updates.length).toBe(1);
    expect(updates[0].entryDate).toBe(targetDay);
    expect(localHm(updates[0].startAt!)).toBe('08:00');
    expect(updates[0].durationSec).toBe(5400);
  });
});
