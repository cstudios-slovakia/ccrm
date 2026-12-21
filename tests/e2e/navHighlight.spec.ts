import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession, waitForWorkspaceContent } from './helpers/appDriver';

/**
 * A record opened from a module keeps that module lit in every menu: the desktop sidebar, the
 * Start menu and the mobile dock. A detail route whose hash does not start with the module id
 * (`#lead-…`, `#project-…`, `#user-…`) used to drop the highlight (src/utils/navActive.ts).
 */

const ROUTES: Array<{ hash: string; nav: string }> = [
  { hash: '#leads', nav: 'leads' },
  { hash: '#lead-lead-silvia', nav: 'leads' },
  { hash: '#clients', nav: 'clients' },
  { hash: `#client-${encodeURIComponent('Kováč Reality s.r.o.')}`, nav: 'clients' },
  { hash: '#projects', nav: 'projects' },
  { hash: '#projects/project-1', nav: 'projects' },
  { hash: '#tasks', nav: 'tasks' },
  { hash: '#tasks?task=task-1', nav: 'tasks' },
  { hash: '#employees', nav: 'employees' },
  { hash: '#employees/emp-erik', nav: 'employees' },
  { hash: '#settings/access/users', nav: 'settings' },
  { hash: '#user-Erik', nav: 'settings' },
];

/** The nav ids marked as the open page inside `scope` (only rendered, visible entries). */
const activeIds = (page: Page, scope: string) =>
  page.evaluate((sel) => {
    return Array.from(document.querySelectorAll(`${sel} [data-nav-id][aria-current="page"]`))
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => el.getAttribute('data-nav-id'));
  }, scope);

async function openStartMenu(page: Page) {
  await page.locator('button[title]').filter({ hasText: 'START' }).first().click();
  await expect(page.getByPlaceholder(/Search modules|Hľadať v moduloch|Keresés a modulok/)).toBeVisible();
}

test.describe('Menu highlight on module and record pages', () => {
  test('desktop sidebar and Start menu keep the module lit on its records', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await startSession(page);
    for (const { hash, nav } of ROUTES) {
      await gotoView(page, hash);
      await waitForWorkspaceContent(page);
      await expect.poll(() => activeIds(page, 'aside[data-sidebar]'), { message: `sidebar on ${hash}` }).toEqual([nav]);
      await openStartMenu(page);
      await expect.poll(() => activeIds(page, 'body'), { message: `start menu on ${hash}` }).toContain(nav);
      await page.keyboard.press('Escape');
    }
  });

  test('mobile dock keeps the module lit on its records', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await startSession(page);
    for (const { hash, nav } of ROUTES) {
      await gotoView(page, hash);
      await waitForWorkspaceContent(page);
      // The mobile dock lists only the pinned modules; check the entry when it is there.
      const entry = page.locator(`[data-nav-id="${nav}"]:visible`);
      if ((await entry.count()) === 0) continue;
      await expect.poll(() => activeIds(page, 'body'), { message: `mobile dock on ${hash}` }).toEqual([nav]);
    }
  });
});
