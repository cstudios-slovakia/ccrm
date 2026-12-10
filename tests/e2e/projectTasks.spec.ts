import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { buildSyncPayload } from './helpers/fixture';

/**
 * A project's Tasks tab: tasks are written in its task composer (Enter adds one,
 * several lines add one task per line), they are ordinary synced tasks carrying
 * the project's id, and every field stays editable from the tab itself.
 *
 * The composer (TaskComposerBar + QuickTaskModal, opened inline) replaced the
 * tab's own "one per line" box in d4aaf718; like that box it drops a pasted
 * list marker ("- ", "1. ", "[ ] ") from each line.
 *
 * Pinned as a journey rather than left to the crawler because the crawler
 * would never type a line and press Enter, which is the whole feature.
 */

const PROJECT_NAME = 'Strecha Silvia — etapa 1';
const TAB = /^(Tasks|Úlohy|Feladatok)/;
const NEW_TASK_BUTTON = /^(Create New Task|Vytvoriť novú úlohu|Új feladat)$/;
/** The round complete check of a row (TaskCompleteCheck). */
const MARK_DONE = /^(Mark as done|Označiť ako hotové|Megjelölés készként)$/;
/** A missing control fails in seconds, not at the 240 s test timeout. */
const STEP = { timeout: 10_000 };

/**
 * Every task the app pushed to /sync.php, newest write winning per id. The
 * fixture discards writes, so a pull would drop the new tasks again; pulls are
 * served the fixture with the pushed tasks folded in, as a real server would.
 */
function recordSyncedTasks(page: Page) {
  const pushed = new Map<string, Record<string, unknown>>();
  // Registered after the fixture's mocks, so Playwright asks this one first.
  void page.route('**/sync.php**', async (route) => {
    const request = route.request();
    if (request.method() === 'GET' && pushed.size > 0) {
      const payload = buildSyncPayload();
      const merged = new Map<string, Record<string, unknown>>(
        (payload.tasks as unknown as Record<string, unknown>[]).map((t) => [String(t.id), t]),
      );
      for (const [id, task] of pushed) merged.set(id, { ...merged.get(id), ...task });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...payload, tasks: [...merged.values()] }),
      });
    }
    if (request.method() !== 'GET') {
      try {
        const body = request.postDataJSON() as { tasks?: Record<string, unknown>[] };
        for (const task of body?.tasks ?? []) pushed.set(String(task.id), task);
      } catch {
        /* not JSON — nothing to record */
      }
    }
    await route.fallback();
  });
  return pushed;
}

async function openProjectTasks(page: Page) {
  await gotoView(page, '#projects');
  await page.getByText(PROJECT_NAME).first().click();
  const tab = page.locator('main').getByRole('tab', { name: TAB });
  await tab.first().click();
}

/** Opens the tab's task composer and returns its form. */
async function openComposer(page: Page) {
  await page.locator('main').getByRole('button', { name: NEW_TASK_BUTTON }).first().click(STEP);
  const form = page.locator('[data-quick-task-form]');
  await expect(form).toBeVisible(STEP);
  return form;
}

const row = (page: Page, title: string) => page.locator('li').filter({ hasText: title });

test.describe('Project tasks', () => {
  test('write tasks into a project, one per line, then edit and finish one', async ({ page }) => {
    await startSession(page);
    const pushed = recordSyncedTasks(page);
    await openProjectTasks(page);

    // A task already linked to the project in the dataset is listed.
    await expect(row(page, 'Objednať krytinu')).toBeVisible();

    // One line + Enter → one task, and the composer closes back to its button.
    let form = await openComposer(page);
    const titleBox = form.locator('textarea').first();
    await titleBox.fill('QA úloha jedna', STEP);
    await titleBox.press('Enter');
    await expect(row(page, 'QA úloha jedna')).toBeVisible();
    await expect(form).toBeHidden();

    // A pasted list → one task per line, the empty line skipped, markers dropped.
    form = await openComposer(page);
    await form.locator('textarea').first().fill('- QA hromadná prvá\n1. QA hromadná druhá\n\n[ ] QA hromadná tretia', STEP);
    await form.locator('button[type="submit"]').click(STEP);
    await expect(form).toBeHidden();
    for (const title of ['QA hromadná prvá', 'QA hromadná druhá', 'QA hromadná tretia']) {
      await expect(row(page, title)).toBeVisible();
    }
    await expect(page.locator('li').filter({ hasText: /(- |1\. |\[ \] )QA hromadná/ })).toHaveCount(0);
    await page.screenshot({ path: 'test-results/project-tasks-tab.png', fullPage: false });

    // They are real tasks on the wire, linked to the project.
    await expect
      .poll(() => ['QA úloha jedna', 'QA hromadná prvá', 'QA hromadná druhá', 'QA hromadná tretia']
        .every((title) => [...pushed.values()].some((t) => t.title === title && t.relatedProjectId === 'project-1')), {
        timeout: 10_000,
      })
      .toBe(true);

    // Clicking a row opens the full task drawer; a change there is saved.
    await row(page, 'QA hromadná druhá').getByRole('button', { name: /^QA hromadná druhá/ }).click();
    const drawer = page.getByTestId('task-side-panel');
    await expect(drawer).toBeVisible();
    await page.screenshot({ path: 'test-results/project-tasks-drawer.png', fullPage: false });
    const title = drawer.getByLabel(/^(Task title|Názov úlohy|Feladat címe)$/);
    await title.fill('QA hromadná druhá — upravená');
    await drawer.locator('button[type="submit"]').click();
    await expect(drawer).toBeHidden();
    await expect(row(page, 'QA hromadná druhá — upravená')).toBeVisible();
    await expect
      .poll(() => [...pushed.values()].some((t) => t.title === 'QA hromadná druhá — upravená' && t.relatedProjectId === 'project-1'), {
        timeout: 10_000,
      })
      .toBe(true);

    // The round check finishes a task: it leaves the open list.
    await row(page, 'QA úloha jedna').getByRole('button', { name: MARK_DONE }).click();
    await expect(page.getByTestId('entity-tasks-open').locator('li').filter({ hasText: 'QA úloha jedna' })).toHaveCount(0);
    await expect
      .poll(() => {
        const task = [...pushed.values()].find((t) => t.title === 'QA úloha jedna');
        return Boolean(task?.completedAt);
      }, { timeout: 10_000 })
      .toBe(true);
  });

  test('a project-linked task shows its project on the Tasks board', async ({ page }) => {
    await startSession(page);
    await gotoView(page, '#tasks');
    // The board groups by time; the linked task is due in six days, so open the
    // team-wide board where every open task is listed.
    await page.getByRole('button', { name: /Global Tasks|Globálne úlohy|Globális feladatok/ }).first().click();
    const card = page.locator('div').filter({ hasText: 'Objednať krytinu' }).filter({ hasText: PROJECT_NAME }).first();
    await expect(page.getByText(PROJECT_NAME).first()).toBeVisible();
    await expect(card).toBeVisible();
  });
});
