import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { holdToConfirm } from './helpers/hold';

/**
 * The Edit Task sidebar (docs/TASK-VIEWS-REDESIGN.md, package 2A): two panes from 1024 px (edit pane and
 * "Aktivita a chat" side by side), two tabs below, saving from the footer, archive in the "…" menu, the
 * repeat switch that reveals the recurrence fields, and a series template that opens without an activity pane.
 */

const SETTLE = { timeout: 20_000 };
const TASK = 'Zavolať klientke Silvii';
const SERIES_TASK = 'Pravidelná týždenná záloha';
const SAVE = /^(Save changes|Save Changes|Uložiť zmeny|Módosítások mentése)$/;

/** Every task the app pushed to /sync.php, newest write winning. */
function recordTasks(page: Page) {
  const pushed = new Map<string, Record<string, unknown>>();
  void page.route('**/sync.php**', async (route) => {
    const request = route.request();
    if (request.method() !== 'GET') {
      try {
        const body = request.postDataJSON() as { tasks?: Record<string, unknown>[] };
        for (const task of body?.tasks ?? []) pushed.set(String(task.id), task);
      } catch {
        /* not JSON: nothing to record */
      }
    }
    await route.fallback();
  });
  return pushed;
}

/** Opens the sidebar of the fixture task due tomorrow (the Tomorrow list starts collapsed). */
async function openSidebar(page: Page, title = TASK) {
  const tomorrowBtn = page.getByRole('button', { name: /^(Tomorrow|Zajtra|Holnap) \(\d+\)/ }).first();
  if (await tomorrowBtn.isVisible().catch(() => false)) await tomorrowBtn.click();
  const card = page.locator('[data-task-card]').filter({ hasText: title }).first();
  await expect(card).toBeVisible(SETTLE);
  await card.getByTitle(/^(Edit Task|Upraviť úlohu|Feladat szerkesztése)$/).locator('visible=true').first().click();
  const panel = page.getByTestId('task-side-panel');
  await expect(panel).toBeVisible(SETTLE);
  return panel;
}

test.describe('Edit task sidebar', () => {
  test('two panes side by side at 1280 px, no tabs, and the old chat toggle is gone', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await startSession(page);
    await gotoView(page, '#tasks');
    const panel = await openSidebar(page);

    const dialog = panel.getByRole('dialog');
    const box = await dialog.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(1000);
    expect(box?.width ?? 0).toBeLessThanOrEqual(1030);

    await expect(page.getByTestId('task-side-panel-tab-details')).toBeHidden();
    const activity = page.getByTestId('task-activity-panel');
    await expect(activity).toBeVisible(SETTLE);
    const editPane = panel.getByTestId('task-detail-properties');
    const [a, e] = [await activity.boundingBox(), await editPane.boundingBox()];
    expect(a && e && a.x >= e.x + e.width - 1).toBeTruthy();

    await expect(page.getByTestId('task-drawer-chat-toggle')).toHaveCount(0);
    await expect(panel.getByTestId('task-drawer-save-btn')).toBeVisible();
  });

  test('two tabs at 900 px: the chat is one tap away and keeps its state', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 900 });
    await startSession(page);
    await gotoView(page, '#tasks');
    const panel = await openSidebar(page);

    const detailsTab = page.getByTestId('task-side-panel-tab-details');
    const activityTab = page.getByTestId('task-side-panel-tab-activity');
    await expect(detailsTab).toBeVisible(SETTLE);
    await expect(activityTab).toBeVisible();
    await expect(page.getByTestId('task-activity-panel')).toBeHidden();
    await expect(panel.getByTestId('task-detail-properties')).toBeVisible();

    await activityTab.click();
    await expect(page.getByTestId('task-activity-panel')).toBeVisible(SETTLE);
    await expect(panel.getByTestId('task-detail-properties')).toBeHidden();

    await detailsTab.click();
    await expect(panel.getByTestId('task-detail-properties')).toBeVisible();
  });

  test('"Uložiť zmeny" saves the edit and closes the sidebar', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await startSession(page);
    const pushed = recordTasks(page);
    await gotoView(page, '#tasks');
    const panel = await openSidebar(page);

    await panel.getByLabel(/^(Task title|Názov úlohy|Feladat címe)$/).fill(`${TASK} — upravené`);
    await panel.getByRole('button', { name: SAVE }).click();

    await expect(panel).toBeHidden(SETTLE);
    await expect
      .poll(() => [...pushed.values()].some((task) => task.title === `${TASK} — upravené`), { timeout: 10_000 })
      .toBe(true);
  });

  test('archive lives in the "…" menu and keeps the edits made in the sidebar', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await startSession(page);
    const pushed = recordTasks(page);
    await gotoView(page, '#tasks');
    const panel = await openSidebar(page);

    // No archive or delete button in the footer any more
    await expect(panel.getByTestId('task-panel-footer').getByRole('button', { name: /Archiv|Odstr|Delete/i })).toHaveCount(0);

    await panel.getByLabel(/^(Task title|Názov úlohy|Feladat címe)$/).fill(`${TASK} — archív`);
    await panel.getByTestId('task-detail-more-btn').click();
    await holdToConfirm(page.getByTestId('task-detail-archive'));

    await expect
      .poll(
        () => {
          const task = [...pushed.values()].find((tk) => tk.title === `${TASK} — archív`);
          return task ? task.archived : null;
        },
        { timeout: 10_000 },
      )
      .toBe(true);
  });

  test('the repeat switch reveals the recurrence fields', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await startSession(page);
    await gotoView(page, '#tasks');
    const panel = await openSidebar(page);

    await expect(panel.getByTestId('task-recurrence-preview')).toHaveCount(0);
    const repeatSwitch = panel.getByRole('switch', { name: /Make this task repeat|Nastaviť opakovanie úlohy|Feladat ismétlődővé tétele/i });
    await expect(repeatSwitch).toBeVisible();
    await repeatSwitch.click();
    await expect(repeatSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByTestId('task-recurrence-preview')).toBeVisible();
    // The deadline moves into the schedule: only the time of day stays editable
    await expect(panel.getByText(/^(Deadline time|Čas termínu|Határidő időpontja)$/i).first()).toBeVisible();

    await repeatSwitch.click();
    await expect(panel.getByTestId('task-recurrence-preview')).toHaveCount(0);
  });

  test('a series template opens as "Opakovaná úloha" without an activity pane', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await startSession(page);
    await gotoView(page, '#tasks');
    await openSidebar(page, SERIES_TASK);

    await page.getByRole('button', { name: /Edit series|Upraviť sériu|Sorozat szerkesztése/i }).click();
    const header = page.getByTestId('task-panel-header');
    await expect(header.getByText(/Recurring task|Opakovaná úloha|Ismétlődő feladat/i).first()).toBeVisible(SETTLE);
    await expect(page.getByTestId('task-drawer-repeat-settings')).toBeVisible();
    await expect(page.getByTestId('task-activity-panel')).toHaveCount(0);
    await expect(page.getByTestId('task-side-panel-tab-details')).toHaveCount(0);
    // No status, timer or archive on a template
    await expect(page.getByTestId('task-detail-timer')).toHaveCount(0);
    await page.getByTestId('task-detail-more-btn').click().catch(() => undefined);
    await expect(page.getByTestId('task-detail-archive')).toHaveCount(0);
  });
});
