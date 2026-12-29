import { expect, test } from '@playwright/test';
import { startSession, waitForAppReady } from './helpers/appDriver';
import { TEST_USER } from './helpers/fixture';

function userWith(prefs: Record<string, unknown>, navLayout?: string[]) {
  const meta = JSON.parse(TEST_USER.metadata_json);
  if (navLayout) meta.navLayout = navLayout;
  meta.preferences = { ...(meta.preferences ?? {}), ...prefs };
  return { ...TEST_USER, metadata_json: JSON.stringify(meta) };
}

test.describe('Floating Top-Right Bar & Bidirectional Shell Widgets', () => {
  test('top-right bar adapts width to item count and keeps Profile fixed when empty', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await startSession(page, {
      user: userWith({
        sidebarPinned: true,
        topBarItems: [],
      }),
    });
    await page.goto('/');
    await waitForAppReady(page);

    const topBar = page.locator('[data-topbar="true"]');
    await expect(topBar).toBeVisible();
    const emptyWidth = await topBar.evaluate((el) => el.getBoundingClientRect().width);
    expect(emptyWidth).toBeLessThan(80);
    await expect(topBar.getByRole('button', { name: /User Profile Menu|Menu používateľského profilu|Felhasználói profil menü/ })).toBeVisible();
  });

  test('top-left Search pill and Cmd+K open the centered Command Search Palette', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await startSession(page, { user: userWith({ sidebarPinned: true }) });
    await page.goto('/');
    await waitForAppReady(page);

    await page.getByTestId('desktop-search-trigger').click();
    const palette = page.getByTestId('global-search-palette');
    await expect(palette).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();

    await page.keyboard.press('ControlOrMeta+k');
    await expect(palette).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
  });

  test('nav item on top bar toggles icon vs icon-label in edit mode and navigates with active highlight', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await startSession(page, {
      user: userWith(
        {
          sidebarPinned: true,
          topBarItems: [{ id: 'tasks', display: 'icon-label' }],
        },
        ['dashboard', 'leads', 'clients', 'projects']
      ),
    });
    await page.goto('/');
    await waitForAppReady(page);

    const topBar = page.locator('[data-topbar="true"]');
    const tasksBtn = topBar.locator('[data-nav-id="tasks"]');
    await expect(tasksBtn).toBeVisible();
    const wideWidth = await tasksBtn.evaluate((el) => el.getBoundingClientRect().width);
    await tasksBtn.click();
    await expect(tasksBtn).toHaveAttribute('aria-current', 'page');

    // Open Edit Navigation and switch `tasks` to icon-only
    await page.locator('aside[data-sidebar]').getByTitle(/Upraviť štruktúru menu|Edit navigation layout|Navigációs elrendezés/).click();
    const chip = topBar.locator('[data-topbar-edit-item="tasks"]');
    await expect(chip).toBeVisible();
    await chip.getByRole('button', { name: /Akcie pre|Actions for|műveletek/ }).click();
    await page.getByRole('menuitemradio', { name: /Iba ikona|Icon only|Csak ikon/ }).click();

    await page.keyboard.press('Escape');
    await expect(tasksBtn).toBeVisible();
    const iconWidth = await tasksBtn.evaluate((el) => el.getBoundingClientRect().width);
    expect(iconWidth).toBeLessThan(wideWidth);
  });

  test('Widget Gallery allows duplicating a widget into both Top Bar and Floating Sidebar', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await startSession(page, {
      user: userWith({
        sidebarPinned: true,
        sidebarGroups: [{ id: 'g1', title: 'Main', items: ['dashboard', 'tasks', 'leads'] }],
        topBarItems: [{ id: 'widget:favorites', display: 'icon' }],
      }),
    });
    await page.goto('/');
    await waitForAppReady(page);

    const topBar = page.locator('[data-topbar="true"]');
    const sidebar = page.locator('aside[data-sidebar]');

    await expect(topBar.getByRole('button', { name: /Obľúbené|Favorites|Kedvencek/ })).toBeVisible();
    await sidebar.getByTitle(/Upraviť štruktúru menu|Edit navigation layout|Navigációs elrendezés/).click();

    const gallery = page.getByTestId('widget-gallery-section');
    await expect(gallery).toBeVisible();
    await page.getByTestId('gallery-add-sidebar-widget:favorites').click();

    // Still present on Top Bar AND now present in Sidebar edit panel
    await expect(topBar.locator('[data-topbar-edit-item="widget:favorites"]')).toBeVisible();
    await expect(sidebar.locator('[data-sidebar-edit-item="widget:favorites"]')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(topBar.getByRole('button', { name: /Obľúbené|Favorites|Kedvencek/ })).toBeVisible();
    await expect(sidebar.locator('[data-dock-id="widget:favorites"]')).toBeVisible();
  });

  test('moving a widget from Top Bar to Sidebar removes it from Top Bar and preserves collapsed hover stability', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await startSession(page, {
      user: userWith({
        sidebarPinned: false,
        sidebarUnpinnedStyle: 'overlay',
        sidebarGroups: [{ id: 'g1', title: 'Main', items: ['dashboard', 'tasks', 'leads', 'clients'] }],
        topBarItems: [{ id: 'widget:favorites', display: 'icon' }],
      }),
    });
    await page.goto('/');
    await waitForAppReady(page);

    const topBar = page.locator('[data-topbar="true"]');
    const sidebar = page.locator('aside[data-sidebar]');
    await sidebar.hover({ position: { x: 20, y: 400 } });
    await sidebar.getByTitle(/Upraviť štruktúru menu|Edit navigation layout|Navigációs elrendezés/).click();

    await topBar
      .locator('[data-topbar-edit-item="widget:favorites"]')
      .getByRole('button', { name: /Akcie pre|Actions for|műveletek/ })
      .click();
    await page.getByRole('menuitem', { name: /Presunúť do panela|Move to sidebar|Áthelyezés az oldalsávba/ }).click();

    await expect(topBar.locator('[data-topbar-edit-item="widget:favorites"]')).toHaveCount(0);
    await expect(sidebar.locator('[data-sidebar-edit-item="widget:favorites"]')).toBeVisible();

    // Exit edit mode and check hover offsetTop stability
    await page.keyboard.press('Escape');
    await page.mouse.move(700, 400);
    await page.waitForTimeout(350);
    const tops = () =>
      sidebar.locator('[data-dock-id]').evaluateAll((els) =>
        els.map((e) => `${e.getAttribute('data-dock-id')}:${(e as HTMLElement).offsetTop}`)
      );
    const before = await tops();
    expect(before.some((x) => x.startsWith('widget:favorites:'))).toBe(true);
    await sidebar.hover({ position: { x: 15, y: 300 } });
    await page.waitForTimeout(450);
    expect(await tops()).toEqual(before);
  });

  test('overflow horizontal scroll shows directional notification glow and clears when scrolled into view', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    const manyItems = [
      { id: 'dashboard', display: 'icon-label' },
      { id: 'tasks', display: 'icon-label' },
      { id: 'leads', display: 'icon-label' },
      { id: 'clients', display: 'icon-label' },
      { id: 'projects', display: 'icon-label' },
      { id: 'invoices', display: 'icon-label' },
      { id: 'orders', display: 'icon-label' },
      { id: 'warehouse', display: 'icon-label' },
      { id: 'widget:favorites', display: 'icon-label' },
    ];
    await startSession(page, {
      user: userWith({
        sidebarPinned: true,
        topBarItems: manyItems,
        favorites: [{ id: 'fav-1', type: 'lead', entityId: 'l1', title: 'Fav 1' }],
      }),
    });
    await page.goto('/');
    await waitForAppReady(page);

    const topBar = page.locator('[data-topbar="true"]');
    const track = topBar.locator('[data-topbar-track="true"]');
    await expect(track).toBeVisible();
    const isOverflowing = await track.evaluate((el) => el.scrollWidth > el.clientWidth + 4);
    expect(isOverflowing).toBe(true);

    // At scrollLeft=0, Favorites (at the far right) is off-screen -> right glow is active
    await expect(topBar.locator('[data-topbar-glow-right]')).toHaveAttribute('data-topbar-glow-right', 'rose');

    // Scroll all the way right -> right glow disappears as Favorites comes into view
    await track.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
      el.dispatchEvent(new Event('scroll'));
    });
    await expect(topBar.locator('[data-topbar-glow-right]')).toHaveCount(0);
    // And Tasks (with unread badge) is now off-screen left -> left indigo glow lights up
    await expect(topBar.locator('[data-topbar-glow-left]')).toHaveAttribute('data-topbar-glow-left', 'indigo');
  });
});
