import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { buildSyncPayload } from './helpers/fixture';

/**
 * Column widths in the page lists (ui/ResizableTh, ui/ColumnResizeHandle, hooks/useStickyTableHead).
 *
 * - Double-clicking a column's resize handle fits the column to its content. It once did nothing in
 *   Leads (the second press came too late after a slow re-render), then fitted the wrong column (every
 *   leads row starts with a hidden mobile-only cell, which shifted the column count by one).
 * - A column added after the widths were stored is fitted to its content, not squeezed to a sliver.
 * - Scrolled sideways, the pinned head copy moves in the same task as the rows.
 */

test.use({ viewport: { width: 1440, height: 900 } });

async function headWidth(page: Page, colKey: string) {
  return page.locator(`thead th[data-col-key="${colKey}"]`).first().evaluate((el) => (el as HTMLElement).offsetWidth);
}

/** Elements in the column's displayed body cells whose content is clipped (an ellipsis, a cut badge). */
async function clippedInColumn(page: Page, colKey: string): Promise<string[]> {
  return page.evaluate((k) => {
    const th = document.querySelector(`.table-page-wrap thead th[data-col-key="${k}"]`) as HTMLTableCellElement;
    const shown = (tr: HTMLTableRowElement) => Array.from(tr.cells).filter((c) => getComputedStyle(c).display !== 'none');
    const index = shown(th.parentElement as HTMLTableRowElement).indexOf(th);
    const out: string[] = [];
    th.closest('table')!.querySelectorAll<HTMLTableRowElement>('tbody > tr').forEach((tr) => {
      const cells = shown(tr);
      if (cells.length <= index || cells.some((c) => c.colSpan > 1)) return;
      const cell = cells[index];
      for (const el of [cell, ...Array.from(cell.querySelectorAll<HTMLElement>('*'))]) {
        if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible') out.push((el.textContent || '').trim().slice(0, 40));
      }
    });
    return out;
  }, colKey);
}

async function dragWider(page: Page, colKey: string, by: number) {
  const th = page.locator(`thead th[data-col-key="${colKey}"]`).first();
  const box = (await th.locator('[role="separator"]').boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + by, y, { steps: 5 });
  await page.mouse.up();
}

test.describe('Column auto-fit', () => {
  for (const [hash, colKey] of [
    ['#leads', 'client'],
    ['#leads', 'city'],
    ['#projects', 'name'],
  ] as const) {
    test(`${hash} ${colKey}: double-clicking a column separator fits the column to its content`, async ({ page }) => {
      await startSession(page);
      await gotoView(page, hash);
      await expect(page.locator(`thead th[data-col-key="${colKey}"]`).first()).toBeVisible();

      // Too narrow first: the content is cut.
      await dragWider(page, colKey, -400);
      await expect.poll(() => clippedInColumn(page, colKey).then((c) => c.length), { message: 'squeezed, the column cuts its content' }).toBeGreaterThan(0);
      const narrow = await headWidth(page, colKey);

      await page.waitForTimeout(600);
      const handle = (await page.locator(`thead th[data-col-key="${colKey}"] [role="separator"]`).first().boundingBox())!;
      // The visible handle may be the sticky-head copy; click whatever sits on top at that spot.
      await page.mouse.dblclick(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await expect.poll(() => headWidth(page, colKey)).toBeGreaterThan(narrow);
      expect(await clippedInColumn(page, colKey), 'fitted, nothing in the column is cut').toEqual([]);
    });
  }

  test('#leads: a column added after the widths were stored fits its content', async ({ page }) => {
    await startSession(page);
    await page.route('**/sync.php**', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const payload: any = buildSyncPayload();
      payload.leads = payload.leads.map((l: any) => (l.id === 'lead-novak' ? { ...l, referralLeadId: 'client-kovac' } : l));
      const me = payload.users[0];
      const meta = JSON.parse(me.metadata_json);
      // Widths stored before the Referred-by column existed.
      const columnWidths = { leads: { client: 260, created: 120, city: 110, type: 120, source: 120, pm: 140, employees: 120, value: 120, state: 150 } };
      me.metadata_json = JSON.stringify({ ...meta, preferences: { ...meta.preferences, columnWidths } });
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
    });
    await gotoView(page, '#leads');
    await expect(page.locator('tbody a[data-entity-ref]', { hasText: 'Kováč Reality' })).toBeVisible();
    await expect.poll(() => headWidth(page, 'referral')).toBeGreaterThan(120);
    expect(await clippedInColumn(page, 'referral')).toEqual([]);
  });

  test('#projects: scrolled sideways, the pinned head moves in the same task as the rows', async ({ page }) => {
    await startSession(page);
    await gotoView(page, '#projects');
    const wrap = page.locator('.table-page-wrap').first();
    await expect(wrap).toHaveAttribute('data-hscroll', 'true');
    await expect(page.locator('.table-page-head-mirror')).toHaveCount(1);
    const result = await page.evaluate(() => {
      const w = document.querySelector('.table-page-wrap') as HTMLElement;
      const mirror = document.querySelector('.table-page-head-mirror') as HTMLElement;
      // A touchpad swipe over the rows: read back in the same task, before any scroll event could run.
      w.dispatchEvent(new WheelEvent('wheel', { deltaX: 180, bubbles: true, cancelable: true }));
      const afterWheel = { wrap: w.scrollLeft, mirror: mirror.scrollLeft };
      // Dragging the sticky scrollbar: its scroll handler moves the rows and the head together.
      const bar = document.querySelector('[data-sticky-hscrollbar]') as HTMLElement | null;
      const track = bar && ([bar, ...Array.from(bar.querySelectorAll<HTMLElement>('*'))].find((el) => el.scrollWidth > el.clientWidth + 1) ?? null);
      let afterBar: { wrap: number; mirror: number } | null = null;
      if (track) {
        track.scrollLeft = 40;
        track.dispatchEvent(new Event('scroll'));
        afterBar = { wrap: w.scrollLeft, mirror: mirror.scrollLeft };
      }
      return { afterWheel, afterBar };
    });
    expect(result.afterWheel.wrap).toBeGreaterThan(0);
    expect(result.afterWheel.mirror).toBe(result.afterWheel.wrap);
    if (result.afterBar) expect(result.afterBar.mirror).toBe(result.afterBar.wrap);
  });
});
