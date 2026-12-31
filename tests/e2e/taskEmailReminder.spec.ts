import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { buildSyncPayload } from './helpers/fixture';

/**
 * "Notify me about the task by e-mail" in the task drawers. The server sends
 * the mail (api/task_reminders.php); here we check that the choice is made in
 * both drawers, travels to /sync.php as `emailReminders` keyed by the signed-in
 * user, and never disturbs a colleague's own reminder on the same task.
 */

const EDIT_TASK = 'Zavolať klientke Silvii'; // fixture task-1, due tomorrow 10:00, carries Mária's reminder
const NEW_TASK = 'Skontrolovať dodávku škridiel';

/** Every task the app pushed to /sync.php, newest write winning per id. */
function recordSyncedTasks(page: Page) {
  const pushed = new Map<string, Record<string, unknown>>();
  void page.route('**/sync.php**', async (route) => {
    const request = route.request();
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

/**
 * Opens the drawer of the fixture task due tomorrow. The Tomorrow list starts
 * collapsed on My Calendar, so it is expanded first.
 */
async function openEditDrawer(page: Page) {
  await page.getByRole('button', { name: /^(Tomorrow|Zajtra|Holnap) \(\d+\)/ }).first().click();
  // A task is a list row now; its checkbox is named for it. The row has a pencil for each
  // breakpoint, only one of them shown.
  const row = page.locator('div.group').filter({ has: page.getByLabel(new RegExp(`^(Select|Vybrať|Kijelölés): ${EDIT_TASK}$`)) }).last();
  await row.getByTitle(/^(Edit Task|Upraviť úlohu|Feladat szerkesztése)$/).filter({ visible: true }).click();
  return page.getByTestId('task-side-panel');
}

const pushedByTitle = (pushed: Map<string, Record<string, unknown>>, title: string) =>
  [...pushed.values()].find((task) => task.title === title);

test.describe('Task e-mail reminder', () => {
  test('the edit drawer sets my reminder and keeps a colleague’s', async ({ page }) => {
    await startSession(page);
    const pushed = recordSyncedTasks(page);
    await gotoView(page, '#tasks');

    const drawer = await openEditDrawer(page);
    const field = drawer.getByTestId('task-email-reminder');

    await expect(field).toContainText('Mária');
    const morning = field.getByTestId('task-email-reminder-morning');
    const hour = field.getByTestId('task-email-reminder-1h');
    await expect(morning).toHaveAttribute('aria-checked', 'false');

    // Rows are a multi-select: two presets at once, each with its own time.
    await morning.click();
    await hour.click();
    await expect(morning).toHaveAttribute('aria-checked', 'true');
    await expect(hour).toHaveAttribute('aria-checked', 'true');
    // The fixture task is due tomorrow at 10:00, so "1 hour before" fires at 09:00.
    await expect(field.getByTestId('task-email-reminder-when-1h-deadline')).toContainText('09:00');
    await expect(field.getByTestId('task-email-reminder-when-morning-deadline')).toContainText('08:00');
    await expect(field.getByTestId('task-email-reminder-hint')).toContainText('erik@crm.com');
    await field.scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'test-results/task-email-reminder-edit.png' });

    // Unticking one leaves the other.
    await morning.click();
    await expect(morning).toHaveAttribute('aria-checked', 'false');

    await drawer.getByRole('button', { name: /Save Changes|Uložiť zmeny|Módosítások mentése/ }).click();
    await expect
      .poll(() => pushedByTitle(pushed, EDIT_TASK)?.emailReminders)
      .toEqual({ Mária: '1d', Erik: [{ kind: '1h', anchor: 'deadline' }] });
  });

  test('a preset counts from the start date, and a custom reminder can be added and re-offered', async ({ page }) => {
    await startSession(page);
    const pushed = recordSyncedTasks(page);
    await gotoView(page, '#tasks');

    const drawer = await openEditDrawer(page);
    const field = drawer.getByTestId('task-email-reminder');

    // The Start | Deadline switch picks the anchor and ticks the row.
    await field.getByTestId('task-email-reminder-anchor-morning-start').click();
    await expect(field.getByTestId('task-email-reminder-anchor-morning-start')).toHaveAttribute('aria-checked', 'true');
    await expect(field.getByTestId('task-email-reminder-morning')).toHaveAttribute('aria-checked', 'true');
    await expect(field.getByTestId('task-email-reminder-when-morning-start')).toBeVisible();

    // Custom: 3 days before the deadline, from the inline editor.
    await field.getByTestId('task-email-reminder-add-custom').click();
    const amount = field.getByTestId('task-email-reminder-custom-amount');
    await amount.fill('3');
    await field.getByTestId('task-email-reminder-custom-unit').selectOption('days');
    await amount.press('Enter');
    const customRow = field.getByTestId('task-email-reminder-row-custom-3d-before-deadline');
    await expect(customRow).toBeVisible();
    await expect(field.getByTestId('task-email-reminder-last-custom')).toHaveCount(0);

    // Removed, it comes back as the dashed "last custom" suggestion; one click re-adds it.
    await field.getByTestId('task-email-reminder-remove-custom-3d-before-deadline').click();
    await expect(customRow).toHaveCount(0);
    const suggestion = field.getByTestId('task-email-reminder-last-custom');
    await expect(suggestion).toBeVisible();
    await suggestion.click();
    await expect(customRow).toBeVisible();

    await drawer.getByRole('button', { name: /Save Changes|Uložiť zmeny|Módosítások mentése/ }).click();
    await expect
      .poll(() => pushedByTitle(pushed, EDIT_TASK)?.emailReminders)
      .toEqual({
        Mária: '1d',
        Erik: [
          { kind: 'morning', anchor: 'start' },
          { kind: 'custom', anchor: 'deadline', amount: 3, unit: 'days', direction: 'before' },
        ],
      });
  });

  test('the Tasks page form creates the task with my reminder', async ({ page }) => {
    await startSession(page);
    const pushed = recordSyncedTasks(page);
    await gotoView(page, '#tasks');

    await page.getByRole('button', { name: /Create New Task|Vytvoriť novú úlohu|Új feladat/ }).first().click();
    const popup = page.locator('[data-quick-task-form]');
    await popup.locator('textarea').first().fill(NEW_TASK);

    await popup.getByTestId('task-composer-details-toggle').click();
    const field = popup.getByTestId('task-email-reminder');
    // The composer's option row: a switch, then a "when" dropdown under it.
    await field.getByTestId('task-email-reminder-toggle').click();
    await expect(field.getByTestId('task-email-reminder-toggle')).toHaveAttribute('aria-checked', 'true');
    await field.getByRole('button', { name: /Morning of the due day|Ráno v deň termínu|A határidő napján reggel/ }).click();
    await page.getByRole('option', { name: /1 day before|1 deň pred|1 nappal/ }).click();
    await expect(field).toContainText(/1 day before|1 deň pred|1 nappal/);

    await popup.getByRole('button', { name: /^(Create task|Vytvoriť úlohu|Feladat létrehozása)$/ }).click();
    await expect.poll(() => pushedByTitle(pushed, NEW_TASK)?.emailReminders).toEqual({ Erik: '1d' });
  });

  // The header's "Add new" → Task is a popup over whatever page is open: it
  // must not navigate to the Tasks board.
  test('the header button opens the popup without leaving the page', async ({ page }) => {
    await startSession(page);
    const pushed = recordSyncedTasks(page);
    await gotoView(page, '#dashboard');

    await page.locator('header').getByTestId('header-quick-add').click();
    await page.getByTestId('quick-add-task').click();
    const popup = page.getByRole('dialog');
    await expect(popup).toBeVisible();
    expect(new URL(page.url()).hash).toBe('#dashboard');

    await popup.locator('textarea').first().fill(NEW_TASK);
    await popup.getByRole('button', { name: /^(Create task|Vytvoriť úlohu|Feladat létrehozása)$/ }).click();
    await expect(popup).toBeHidden();
    await expect.poll(() => pushedByTitle(pushed, NEW_TASK)).toBeTruthy();
    expect(new URL(page.url()).hash).toBe('#dashboard');
  });

  // The server skips every reminder when no outgoing mail server is set up, so
  // the drawer must say that rather than promise a mail that never comes.
  test('warns when no outgoing mail server is set up', async ({ page }) => {
    await startSession(page);
    await page.route('**/sync.php**', (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const payload = buildSyncPayload();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...payload, settings: { ...payload.settings, integrationsConfig: { emailProvider: 'smtp', smtpHost: '' } } }),
      });
    });
    await gotoView(page, '#tasks');

    const drawer = await openEditDrawer(page);
    const field = drawer.getByTestId('task-email-reminder');
    await field.getByTestId('task-email-reminder-morning').click();
    const hint = field.getByTestId('task-email-reminder-hint');
    await expect(hint).toContainText(/Email Server|E-mailový server|E-mail szerver/);
    await expect(hint).not.toContainText('erik@crm.com');
  });

  test('unticking removes only my reminder', async ({ page }) => {
    await startSession(page);
    const pushed = recordSyncedTasks(page);
    await gotoView(page, '#tasks');

    const drawer = await openEditDrawer(page);
    const toggle = drawer.getByTestId('task-email-reminder-morning');

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(drawer.getByTestId('task-email-reminder-when-morning-deadline')).toHaveCount(0);

    await drawer.getByRole('button', { name: /Save Changes|Uložiť zmeny|Módosítások mentése/ }).click();
    await expect.poll(() => pushedByTitle(pushed, EDIT_TASK)?.emailReminders).toEqual({ Mária: '1d' });
  });
});
