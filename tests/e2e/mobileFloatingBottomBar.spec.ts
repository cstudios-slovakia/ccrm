import { expect, test } from '@playwright/test';
import { startSession, waitForAppReady } from './helpers/appDriver';
import { TEST_USER } from './helpers/fixture';

function userWith(prefs: Record<string, unknown>, navLayout?: string[]) {
  const meta = JSON.parse(TEST_USER.metadata_json);
  if (navLayout) meta.navLayout = navLayout;
  meta.preferences = { ...(meta.preferences ?? {}), ...prefs };
  return { ...TEST_USER, metadata_json: JSON.stringify(meta) };
}

test.describe('Foldable-aware Floating Mobile Bottom Bar & Desktop Mobile-Bar Editor', () => {
  test('narrow Fold cover screen (344×882) fits 5 curated icon-only defaults + fixed Start launcher', async ({ page }) => {
    await page.setViewportSize({ width: 344, height: 882 });
    await startSession(page, { user: userWith({ sidebarPinned: true }) });
    await page.goto('/');
    await waitForAppReady(page);

    const bar = page.locator('[data-mobile-bottom-bar="true"]');
    await expect(bar).toBeVisible();
    await expect(page.locator('aside[data-sidebar]')).toBeHidden();

    const box = (await bar.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(4);
    expect(box.x + box.width).toBeLessThanOrEqual(340);

    for (const id of ['dashboard', 'tasks', 'leads', 'clients', 'projects']) {
      await expect(bar.locator(`[data-nav-id="${id}"]`)).toBeVisible();
    }

    const startBtn = bar.getByRole('button', { name: /Open Start Menu|Otvoriť Štart menu|Start menü megnyitása/ });
    await expect(startBtn).toBeVisible();
    await startBtn.click();
    await expect(page.locator('[data-start-menu]')).toBeVisible();
  });

  test('phone (390×844) shows directional notification glow when badged module is scrolled off-screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await startSession(page, {
      user: userWith({
        mobileNavItems: ['dashboard', 'leads', 'clients', 'projects', 'invoices', 'orders', 'warehouse', 'files', 'tasks'],
      }),
    });
    await page.goto('/');
    await waitForAppReady(page);

    const bar = page.locator('[data-mobile-bottom-bar="true"]');
    const track = bar.locator('[data-topbar-track="true"]');
    await expect(track).toBeVisible();
    const isOverflowing = await track.evaluate((el) => el.scrollWidth > el.clientWidth + 4);
    expect(isOverflowing).toBe(true);

    // `tasks` has overdue badge > 0 in fixture and sits far right -> right indigo glow lights up
    await expect(bar.locator('[data-topbar-glow-right]')).toHaveAttribute('data-topbar-glow-right', 'indigo');

    await track.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
      el.dispatchEvent(new Event('scroll'));
    });
    await expect(bar.locator('[data-topbar-glow-right]')).toHaveCount(0);
  });

  test('unfolded foldables (717×829 & 840×850) use compacted left floating rail + compact search + floating top bar', async ({ page }) => {
    await startSession(page, { user: userWith({ sidebarPinned: true }) });
    await page.goto('/');

    for (const vp of [
      { width: 717, height: 829 },
      { width: 840, height: 850 },
    ]) {
      await page.setViewportSize(vp);
      await waitForAppReady(page);

      await expect(page.locator('[data-mobile-bottom-bar="true"]')).toBeHidden();
      const sidebar = page.locator('aside[data-sidebar]');
      await expect(sidebar).toBeVisible();
      const sBox = (await sidebar.boundingBox())!;
      // Compacted left rail (w-16 = 64px) even though sidebarPinned is true on desktop
      expect(sBox.width).toBeLessThanOrEqual(80);

      // Compact icon-only Search pill top-left
      const searchBtn = page.getByTestId('desktop-search-trigger');
      await expect(searchBtn).toBeVisible();
      const qBox = (await searchBtn.boundingBox())!;
      expect(qBox.width).toBeLessThanOrEqual(56);

      // Floating top-right bar with Profile visible inside viewport
      const profile = page.locator('[data-topbar="true"]').getByRole('button', {
        name: /User Profile Menu|Menu používateľského profilu|Felhasználói profil menü/,
      });
      await expect(profile).toBeVisible();
      const pBox = (await profile.boundingBox())!;
      expect(pBox.x + pBox.width).toBeLessThanOrEqual(vp.width);
    }
  });

  test('live fold/unfold resize transitions cleanly across all 3 tiers', async ({ page }) => {
    await startSession(page, { user: userWith({ sidebarPinned: true }) });
    await page.goto('/');
    await waitForAppReady(page);

    await page.setViewportSize({ width: 344, height: 882 });
    await expect(page.locator('[data-mobile-bottom-bar="true"]')).toBeVisible();
    await expect(page.locator('aside[data-sidebar]')).toBeHidden();

    await page.setViewportSize({ width: 717, height: 829 });
    await expect(page.locator('[data-mobile-bottom-bar="true"]')).toBeHidden();
    await expect(page.locator('aside[data-sidebar]')).toBeVisible();

    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator('aside[data-sidebar]')).toBeVisible();
    const wideW = await page.locator('aside[data-sidebar]').evaluate((el) => el.getBoundingClientRect().width);
    expect(wideW).toBeGreaterThan(200);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('[data-mobile-bottom-bar="true"]')).toBeVisible();
    await expect(page.locator('aside[data-sidebar]')).toBeHidden();
  });

  test('desktop Edit Mode manages bottom Mobile Bar independently and strictly rejects widgets', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await startSession(page, {
      user: userWith(
        {
          sidebarPinned: true,
          sidebarGroups: [{ id: 'g1', title: 'Main', items: ['dashboard', 'tasks', 'leads', 'clients'] }],
          mobileNavItems: ['dashboard', 'tasks'],
        },
        ['dashboard', 'tasks', 'leads', 'clients', 'projects']
      ),
    });
    await page.goto('/');
    await waitForAppReady(page);

    const sidebar = page.locator('aside[data-sidebar]');
    await sidebar.getByTitle(/Upraviť štruktúru menu|Edit navigation layout|Navigációs elrendezés/).click();

    const mobileBar = page.locator('[data-mobilebar="true"]');
    await expect(mobileBar).toBeVisible();
    await expect(mobileBar.locator('[data-mobilebar-start-locked="true"]')).toBeVisible();

    // Drag `leads` from Sidebar -> bottom Mobile Bar (independent copy: stays in Sidebar!)
    const leadsRow = sidebar.locator('[data-sidebar-edit-item="leads"]');
    const dtMod = await page.evaluateHandle(() => new DataTransfer());
    await leadsRow.dispatchEvent('dragstart', { dataTransfer: dtMod });
    await mobileBar.dispatchEvent('dragenter', { dataTransfer: dtMod });
    await mobileBar.dispatchEvent('dragover', { dataTransfer: dtMod });
    await mobileBar.dispatchEvent('drop', { dataTransfer: dtMod });
    await leadsRow.dispatchEvent('dragend', { dataTransfer: dtMod });

    await expect(mobileBar.locator('[data-mobilebar-edit-item="leads"]')).toBeVisible();
    await expect(sidebar.locator('[data-sidebar-edit-item="leads"]')).toBeVisible();

    // Attempt to drag a widget (`widget:favorites`) from Widget Gallery -> Mobile Bar (must be rejected)
    const favWidget = page.locator('[data-gallery-widget="widget:favorites"]');
    const dtW = await page.evaluateHandle(() => new DataTransfer());
    await favWidget.dispatchEvent('dragstart', { dataTransfer: dtW });
    await mobileBar.dispatchEvent('dragenter', { dataTransfer: dtW });
    await mobileBar.dispatchEvent('dragover', { dataTransfer: dtW });
    await mobileBar.dispatchEvent('drop', { dataTransfer: dtW });
    await favWidget.dispatchEvent('dragend', { dataTransfer: dtW });

    await expect(mobileBar.locator('[data-mobilebar-edit-item="widget:favorites"]')).toHaveCount(0);

    // Close edit mode, fold down to phone width, and confirm `leads` appears on the mobile pill
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('[data-mobile-bottom-bar="true"] [data-nav-id="leads"]')).toBeVisible();
  });
});
