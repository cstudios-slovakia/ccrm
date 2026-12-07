import { expect, test, type Page } from '@playwright/test';
import { startSession, waitForAppReady } from './helpers/appDriver';
import { TEST_USER } from './helpers/fixture';

/**
 * The unpinned sidebar expands when the pointer enters it. Nothing in it may move
 * vertically while it does, or the button under the cursor jumps away. Checked for every
 * density, with titled and untitled groups, and for the pinned rail / dock (which must not
 * expand at all, so must not move either).
 */

const GROUPS = [
  { id: 'g1', title: 'Prehľad', items: ['dashboard', 'tasks', 'time-tracking', 'whatsapp'] },
  { id: 'g2', title: '', items: ['projects', 'tickets', 'rag_ai'] },
  { id: 'g3', title: 'Obchod', items: ['leads', 'clients', 'invoices', 'orders'] },
];

function userWith(prefs: Record<string, unknown>) {
  const meta = JSON.parse(TEST_USER.metadata_json);
  meta.navLayout = GROUPS.flatMap((g) => g.items);
  meta.preferences = { ...(meta.preferences ?? {}), sidebarGroups: GROUPS, ...prefs };
  return { ...TEST_USER, metadata_json: JSON.stringify(meta) };
}

// offsetTop is the layout position: it ignores the transform of the dock's magnify/push-away
// animation, which moves items on purpose.
const tops = (page: Page) =>
  page.locator('aside[data-sidebar] [data-dock-id]').evaluateAll((els) =>
    els.map((e) => `${e.getAttribute('data-dock-id')}:${(e as HTMLElement).offsetTop}`)
  );

const CONFIGS: Array<[string, Record<string, unknown>, boolean]> = [];
for (const c of ['compact', 'comfortable', 'spacious']) {
  CONFIGS.push([`overlay ${c}`, { sidebarCompactness: c, sidebarPinned: false, sidebarUnpinnedStyle: 'overlay' }, true]);
  CONFIGS.push([`dock ${c}`, { sidebarCompactness: c, sidebarPinned: false, sidebarUnpinnedStyle: 'dock' }, false]);
  CONFIGS.push([`pinned rail ${c}`, { sidebarCompactness: c, sidebarPinned: true, sidebarPinnedCollapsed: true }, false]);
}

for (const [name, prefs, expands] of CONFIGS) {
  test(`sidebar buttons keep their position when it is hovered: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await startSession(page, { user: userWith(prefs) });
    await page.goto('/');
    await waitForAppReady(page);
    const aside = page.locator('aside[data-sidebar]');
    await expect(aside).toBeVisible();
    const before = await tops(page);
    expect(before.length).toBeGreaterThan(5);
    await aside.hover({ position: { x: 10, y: 400 } });
    if (expands) await expect(aside.getByText('Obchod', { exact: true })).toBeVisible();
    await page.waitForTimeout(500);
    expect(await tops(page)).toEqual(before);
  });
}
