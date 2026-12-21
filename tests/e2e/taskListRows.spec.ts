import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { buildSyncPayload } from './helpers/fixture';

/**
 * The task list rows and the bulk bar (redesign: docs/TASK-VIEWS-REDESIGN.md, 4A). A row reads
 * select checkbox · status chip · priority flag · title and its line · assignee, with "Edit" and
 * "Archive" on hover. The square checkbox selects; the round complete check is not on this list.
 *
 * Seed data: "Objednať krytinu" (task-3) is Erik's, blocked, locking the pipeline stage;
 * "Zavolať klientke Silvii" (task-1) is Erik's and due tomorrow, patched below to require a
 * conclusion when a test asks for it.
 */

const TASK_A = 'Objednať krytinu';
const TASK_B = 'Zavolať klientke Silvii';
const FLAGGED_TASK = TASK_B;
const CONCLUSION = 'Klientka potvrdila termín obhliadky na utorok.';

const SELECT_LABEL = (title: string) => new RegExp(`^(Select|Vybrať|Kijelölés): ${title}$`);
const STATUS_CHIP = /^(Task status|Stav úlohy|Feladat állapota): /;

async function openGlobal(page: Page) {
  await startSession(page);
  await gotoView(page, '#tasks');
  await page.getByRole('button', { name: 'Globálne úlohy', exact: true }).click();
}

const row = (page: Page, title: string) => page.getByTestId('task-card').filter({ hasText: title }).first();
const selectBox = (page: Page, title: string) => page.getByRole('checkbox', { name: SELECT_LABEL(title) }).first();
const bulkBar = (page: Page) => page.getByRole('toolbar', { name: /^(Bulk actions|Hromadné akcie|Tömeges műveletek)$/ });

/** The local calendar date a number of days from today, the way the app writes a deadline. */
const localDate = (offsetDays: number) => {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Every task the app pushed to /sync.php, newest write winning. */
function recordPushes(page: Page) {
  const tasks = new Map<string, Record<string, unknown>>();
  void page.route('**/sync.php**', async (route) => {
    const request = route.request();
    if (request.method() !== 'GET') {
      try {
        const body = request.postDataJSON() as { tasks?: Record<string, unknown>[] };
        for (const task of body?.tasks ?? []) tasks.set(String(task.id), task);
      } catch {
        /* not JSON, nothing to record */
      }
    }
    await route.fallback();
  });
  return tasks;
}

const pushedByTitle = (pushed: Map<string, Record<string, unknown>>, title: string) =>
  [...pushed.values()].find((task) => task.title === title);

/** Serves the fixture with task-1 requiring a conclusion. */
async function flagTaskForConclusion(page: Page) {
  await page.route('**/sync.php**', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const payload = buildSyncPayload();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...payload,
        tasks: payload.tasks.map((task) => (task.id === 'task-1' ? { ...task, requiresConclusion: true } : task)),
      }),
    });
  });
}

test.describe('Tasks → list rows and bulk bar', () => {
  test('a row carries the checkbox, status chip, priority flag, title, deadline and the hover actions', async ({ page }) => {
    await openGlobal(page);
    const card = row(page, TASK_A);
    await expect(card).toBeVisible();

    await expect(card.getByRole('checkbox', { name: SELECT_LABEL(TASK_A) })).toBeVisible();
    await expect(card.getByRole('button', { name: STATUS_CHIP })).toBeVisible();
    await expect(card.getByRole('img', { name: /^(Priority|Priorita|Prioritás): / })).toBeVisible();
    await expect(card.getByTestId('task-day-filter-chip')).toBeVisible();
    // The task locks its pipeline stage: rose badge on the line under the title.
    await expect(card.getByText(/^(Blocks stage|Blokuje fázu|Szakaszt blokkol)$/)).toBeVisible();

    await card.hover();
    await expect(card.getByTitle(/^(Edit Task|Upraviť úlohu|Feladat szerkesztése|View Task|Zobraziť úlohu|Feladat megtekintése)$/)).toBeVisible();
    await expect(card.getByRole('button', { name: /^(Archive|Archivovať|Archiválás): / })).toBeVisible();
  });

  test('a click on the row opens the sidebar; the checkbox and the status chip do not', async ({ page }) => {
    await openGlobal(page);
    // The sidebar is the only place with the "copy link" button.
    const sidebar = page.getByTestId('task-drawer-copy-link-btn');

    await selectBox(page, TASK_A).check();
    await expect(sidebar).toHaveCount(0);

    await row(page, TASK_A).getByRole('button', { name: STATUS_CHIP }).click();
    await page.keyboard.press('Escape');
    await expect(sidebar).toHaveCount(0);

    await row(page, TASK_A).getByText(TASK_A).first().click();
    await expect(sidebar.first()).toBeVisible();
  });

  test('only the square checkbox selects: the bar counts the ticked rows and clears', async ({ page }) => {
    await openGlobal(page);
    await expect(bulkBar(page)).toHaveCount(0);

    // Clicking the row body does not tick it.
    await row(page, TASK_A).getByText(TASK_A).first().click();
    await page.keyboard.press('Escape');
    await expect(selectBox(page, TASK_A)).not.toBeChecked();

    await selectBox(page, TASK_A).check();
    await selectBox(page, TASK_B).check();
    await expect(bulkBar(page)).toContainText(/2 (vybrané|selected|kiválasztva)/);

    await bulkBar(page).getByRole('button', { name: /^(Clear selection|Zrušiť výber|Kijelölés törlése)$/ }).click();
    await expect(bulkBar(page)).toHaveCount(0);
    await expect(selectBox(page, TASK_A)).not.toBeChecked();
  });

  test('bulk priority: two selected rows both become High', async ({ page }) => {
    await startSession(page);
    const pushes = recordPushes(page);
    await gotoView(page, '#tasks');
    await page.getByRole('button', { name: 'Globálne úlohy', exact: true }).click();

    // Both tasks must start below High: a task that already is High changes nothing and is
    // (rightly) never pushed. TASK_B is High in the fixture, so the second task is a medium one.
    const MEDIUM_TASK = 'Pripraviť cenovú ponuku';
    await selectBox(page, TASK_A).check();
    await selectBox(page, MEDIUM_TASK).check();
    await bulkBar(page).getByRole('button', { name: /^(Priority|Priorita|Prioritás)$/ }).click();
    await bulkBar(page).getByRole('menuitem', { name: /^(High|Vysoká|Magas)$/ }).click();

    await expect.poll(() => pushedByTitle(pushes, TASK_A)?.priority).toBe('high');
    await expect.poll(() => pushedByTitle(pushes, MEDIUM_TASK)?.priority).toBe('high');
  });

  test('bulk deadline: "Tomorrow" in the popover moves both rows to tomorrow', async ({ page }) => {
    await startSession(page);
    const pushes = recordPushes(page);
    await gotoView(page, '#tasks');
    await page.getByRole('button', { name: 'Globálne úlohy', exact: true }).click();

    await selectBox(page, TASK_A).check();
    await selectBox(page, TASK_B).check();
    await bulkBar(page).getByRole('button', { name: /^(Reschedule|Termín|Átütemezés)$/ }).click();

    const popover = bulkBar(page).getByRole('menu', { name: /^(Set deadline|Nastaviť termín|Határidő beállítása)$/ });
    await expect(popover).toBeVisible();
    await expect(popover.getByRole('button', { name: /^(\+1 week|\+1 týždeň|\+1 hét)$/ })).toBeVisible();
    await expect(popover.getByRole('button', { name: /^(Pick a date…|Vybrať dátum…|Dátum választása…)$/ })).toBeVisible();
    await popover.getByRole('button', { name: /^(Tomorrow|Zajtra|Holnap)$/ }).click();

    await expect.poll(() => pushedByTitle(pushes, TASK_A)?.deadline).toBe(localDate(1));
    await expect.poll(() => pushedByTitle(pushes, TASK_B)?.deadline).toBe(localDate(1));
  });

  test('the row status chip: finishing a task that needs a conclusion asks for it first', async ({ page }) => {
    await startSession(page);
    await flagTaskForConclusion(page);
    const pushes = recordPushes(page);
    await gotoView(page, '#tasks');
    await page.getByRole('button', { name: 'Globálne úlohy', exact: true }).click();

    await row(page, FLAGGED_TASK).getByRole('button', { name: STATUS_CHIP }).click();
    await page.getByRole('option', { name: /^(Done|Hotová|Kész)$/ }).click();

    const dialog = page.getByTestId('task-conclusion-dialog');
    await expect(dialog).toBeVisible();
    const confirm = dialog.getByRole('button', { name: /Complete task|Dokončiť úlohu|Feladat befejezése/ });
    await expect(confirm).toBeDisabled();

    // Backing out leaves the task as it was.
    await dialog.getByRole('button', { name: /^(Cancel|Zrušiť|Mégse)$/ }).click();
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(400);
    expect(pushedByTitle(pushes, FLAGGED_TASK)?.status ?? 'New').not.toBe('Done');

    // With a conclusion it completes, and completedAt is stamped.
    await row(page, FLAGGED_TASK).getByRole('button', { name: STATUS_CHIP }).click();
    await page.getByRole('option', { name: /^(Done|Hotová|Kész)$/ }).click();
    await dialog.locator('textarea').fill(CONCLUSION);
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => pushedByTitle(pushes, FLAGGED_TASK)?.status).toBe('Done');
    expect(pushedByTitle(pushes, FLAGGED_TASK)?.conclusion).toBe(CONCLUSION);
    expect(String(pushedByTitle(pushes, FLAGGED_TASK)?.completedAt ?? '')).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  });
});
