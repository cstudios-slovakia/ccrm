import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

/**
 * The new task window ("Nová úloha", src/components/QuickTaskModal.tsx and src/components/tasks/composer/):
 * title, description, the priority / assignee / deadline strip with its quick picks, the Details card
 * and the option switches. The keyboard flow (Enter, Shift+Enter, Ctrl+Enter) and "Create & next" keep
 * working, and the repeat switch still creates a series template instead of a task.
 */

const NEW_TASK_BUTTON = /^(Create New Task|Vytvoriť novú úlohu|Új feladat)$/;
const CREATE = /^(Create task|Vytvoriť úlohu|Feladat létrehozása)$/;
const CREATE_NEXT = /^(Create & next|Vytvoriť a ďalšia|Létrehozás és következő)$/;
const REPEAT_SWITCH = /Repeat|Opakovanie|Ismétlés/i;
const LEAD_TRIGGER = /^(Search…|Vyhľadať…|Keresés…)$/;
const TITLE_A = 'Pripraviť podklady pre schôdzu';
const TITLE_B = 'Poslať zápis zo schôdze';

type Pushed = { tasks: Map<string, Record<string, unknown>>; templates: Map<string, Record<string, unknown>> };

/** Every task and recurring template the app pushed to /sync.php, newest write winning per id. */
function recordSynced(page: Page): Pushed {
  const pushed: Pushed = { tasks: new Map(), templates: new Map() };
  void page.route('**/sync.php**', async (route) => {
    const request = route.request();
    if (request.method() !== 'GET') {
      try {
        const body = request.postDataJSON() as { tasks?: Record<string, unknown>[]; recurringTasks?: Record<string, unknown>[] };
        for (const task of body?.tasks ?? []) pushed.tasks.set(String(task.id), task);
        for (const tpl of body?.recurringTasks ?? []) pushed.templates.set(String(tpl.id), tpl);
      } catch {
        /* not JSON: nothing to record */
      }
    }
    await route.fallback();
  });
  return pushed;
}

const byTitle = (map: Map<string, Record<string, unknown>>, title: string) => [...map.values()].find((row) => row.title === title);

/** Opens the Tasks page's composer and returns the window. */
async function openComposer(page: Page) {
  await gotoView(page, '#tasks');
  await page.getByRole('button', { name: NEW_TASK_BUTTON }).first().click();
  // On the Tasks page the window opens in place of the closed bar (QuickTaskModal `inline`): a labelled
  // section, not a floating role="dialog"; the form is its stable handle.
  const popup = page.locator('[data-quick-task-form]');
  await expect(popup).toBeVisible();
  return popup;
}

test.describe('New task window', () => {
  test('is built from the properties strip and the Details card, without the old section headings', async ({ page }) => {
    await startSession(page);
    const popup = await openComposer(page);

    await expect(popup.getByTestId('task-composer-properties')).toBeVisible();
    await expect(popup.getByTestId('task-composer-details')).toBeVisible();
    await expect(popup.getByRole('heading', { name: /^(Details|Detaily|Részletek)$/ })).toBeVisible();
    const detailsToggle = popup.getByTestId('task-composer-details-toggle');
    await expect(detailsToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(popup.getByTestId('task-composer-details').getByRole('button', { name: LEAD_TRIGGER })).toHaveCount(0);
    await detailsToggle.click();
    await expect(detailsToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(popup.getByTestId('task-composer-details').getByRole('button', { name: LEAD_TRIGGER })).toBeVisible();
    await expect(popup.getByText(/^(When|Kedy|Mikor)$/)).toHaveCount(0);
    await expect(popup.getByText(/^(Who and what for|Kto a k čomu|Ki és mihez)$/)).toHaveCount(0);
    await expect(popup.getByText(/^(Options|Možnosti|Beállítások)$/)).toHaveCount(0);
    // Today, tomorrow and +1 week are always offered; Friday only when it is neither today nor tomorrow.
    await expect(popup.getByTestId('quick-deadline-today')).toBeVisible();
    await expect(popup.getByTestId('quick-deadline-tomorrow')).toBeVisible();
    await expect(popup.getByTestId('quick-deadline-plusWeek')).toBeVisible();
    await page.screenshot({ path: 'test-results/task-composer-window.png' });
  });

  test('Ctrl+Enter creates the task from any field', async ({ page }) => {
    await startSession(page);
    const pushed = recordSynced(page);
    const popup = await openComposer(page);

    await popup.locator('textarea').first().fill(TITLE_A);
    await popup.getByTestId('task-composer-priority-high').click();
    await page.keyboard.press('Control+Enter');

    await expect(popup).toBeHidden();
    await expect.poll(() => byTitle(pushed.tasks, TITLE_A)?.priority).toBe('high');
  });

  test('Enter creates the task; Shift+Enter splits the line into two tasks', async ({ page }) => {
    await startSession(page);
    const pushed = recordSynced(page);
    const popup = await openComposer(page);

    const title = popup.locator('textarea').first();
    await title.fill(TITLE_A);
    await title.press('Shift+Enter');
    // The second line is now its own numbered row, focused for typing.
    const second = popup.getByLabel(/^(Task 2|Úloha 2|2\. feladat)$/);
    await expect(second).toBeFocused();
    await page.keyboard.type(TITLE_B);
    await page.keyboard.press('Enter');

    await expect(popup).toBeHidden();
    await expect.poll(() => byTitle(pushed.tasks, TITLE_A)).toBeTruthy();
    await expect.poll(() => byTitle(pushed.tasks, TITLE_B)).toBeTruthy();
  });

  test('a quick pick sets the deadline', async ({ page }) => {
    await startSession(page);
    const pushed = recordSynced(page);
    const popup = await openComposer(page);

    await popup.locator('textarea').first().fill(TITLE_A);
    const tomorrow = popup.getByTestId('quick-deadline-tomorrow');
    await tomorrow.click();
    await expect(tomorrow).toHaveAttribute('aria-pressed', 'true');
    const expected = await page.evaluate(() => {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    });
    await popup.getByRole('button', { name: CREATE }).click();

    await expect(popup).toBeHidden();
    await expect.poll(() => byTitle(pushed.tasks, TITLE_A)?.deadline).toBe(expected);
  });

  test('Create & next keeps the lead and the assignee and clears the title', async ({ page }) => {
    await startSession(page);
    const pushed = recordSynced(page);
    const popup = await openComposer(page);

    const details = popup.getByTestId('task-composer-details');
    await details.getByTestId('task-composer-details-toggle').click();
    await details.getByRole('button', { name: LEAD_TRIGGER }).click();
    await page.getByRole('option', { name: /Alfa Partner/ }).first().click();

    const title = popup.locator('textarea').first();
    await title.fill(TITLE_A);
    await popup.getByRole('button', { name: CREATE_NEXT }).click();

    // Still open for the next task, with an empty title.
    await expect(popup).toBeVisible();
    await expect(title).toHaveValue('');
    await expect.poll(() => byTitle(pushed.tasks, TITLE_A)).toBeTruthy();

    await title.fill(TITLE_B);
    await popup.getByRole('button', { name: CREATE }).click();
    await expect(popup).toBeHidden();
    await expect.poll(() => byTitle(pushed.tasks, TITLE_B)).toBeTruthy();

    const first = byTitle(pushed.tasks, TITLE_A)!;
    const next = byTitle(pushed.tasks, TITLE_B)!;
    expect(first.relatedLeadId).toBeTruthy();
    expect(next.relatedLeadId).toBe(first.relatedLeadId);
    expect(next.assignedUsers).toEqual(first.assignedUsers);
    expect(next.owner).toBe(first.owner);
  });

  test('the repeat switch creates a series template, with only the time in the deadline cell', async ({ page }) => {
    await startSession(page);
    const pushed = recordSynced(page);
    const popup = await openComposer(page);

    await popup.locator('textarea').first().fill(TITLE_A);
    await popup.getByTestId('task-composer-details-toggle').click();
    await popup.getByRole('switch', { name: REPEAT_SWITCH }).click();
    // The dates come from the rule: no quick dates, no "Create & next".
    await expect(popup.getByTestId('quick-deadline-today')).toHaveCount(0);
    await expect(popup.getByRole('button', { name: CREATE_NEXT })).toHaveCount(0);
    await expect(popup.getByTestId('task-composer-properties').getByText(/^(Time|Čas|Időpont)$/)).toBeVisible();

    await popup.getByRole('button', { name: /^(Create recurring task|Vytvoriť opakovanú úlohu|Ismétlődő feladat létrehozása)$/ }).click();
    await expect(popup).toBeHidden();
    await expect.poll(() => byTitle(pushed.templates, TITLE_A)).toBeTruthy();
    expect(byTitle(pushed.tasks, TITLE_A)).toBeUndefined();
  });

  test('Escape closes the window', async ({ page }) => {
    await startSession(page);
    const popup = await openComposer(page);
    await page.keyboard.press('Escape');
    await expect(popup).toBeHidden();
  });

  test('description editor auto-creates bullet/checklist/numbered lists and continues/exits on Enter', async ({ page }) => {
    await startSession(page);
    const popup = await openComposer(page);

    const desc = popup.locator('#nt-desc');
    const first = desc.locator('[contenteditable="true"]').first();
    await first.click();

    // 1. `- ` bullet list -> Enter continues -> Enter on empty exits
    await page.keyboard.type('- First bullet');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Second bullet');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(desc.locator('[data-block-row]')).toHaveCount(3);
    await expect(desc.getByText('First bullet')).toBeVisible();
    await expect(desc.getByText('Second bullet')).toBeVisible();
    // Third block is now back to a normal paragraph (no bullet dot inside row 3)
    await expect(desc.locator('span.rounded-full.bg-slate-900')).toHaveCount(2);

    // 2. `* ` bullet shortcut
    await page.keyboard.type('* Star item');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(desc.locator('span.rounded-full.bg-slate-900')).toHaveCount(3);

    // 3. `[ ] ` checklist -> Enter continues -> Enter on empty exits
    await page.keyboard.type('[ ] Check one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Check two');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(desc.locator('input[type="checkbox"]')).toHaveCount(2);

    // 4. `( ) ` checklist shortcut
    await page.keyboard.type('( ) Paren check');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(desc.locator('input[type="checkbox"]')).toHaveCount(3);

    // 5. `1. ` numbered list -> Enter continues with `2.`
    await page.keyboard.type('1. Step one');
    await page.keyboard.press('Enter');
    await expect(desc.getByText('1.')).toBeVisible();
    await expect(desc.getByText('2.')).toBeVisible();
  });
});
