import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { buildSyncPayload } from './helpers/fixture';

/**
 * The "Návrhy úloh" list of an opened meeting and the suggestion edit panel (phase 8A of
 * docs/TASK-VIEWS-REDESIGN.md). The panel shows task statuses while the stored suggestion keeps
 * `todo | in_progress | done`; "Priradiť a vytvoriť" and an assignee set in the panel both create the
 * real task (id `task-mt-<suggestion id>`), with the chosen status, priority and assignee.
 */

type Row = Record<string, unknown>;

const MEETING_ID = 'mn-suggestions';
const isoDay = (offset: number) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

const SUGGESTIONS = [
  {
    id: 'sug-1',
    title: 'Pripraviť vzorky dlažby pre klienta',
    description: 'Klient chce vidieť tri odtiene dlažby.',
    assignedUser: '',
    dueDate: isoDay(3),
    priority: 'high',
    status: 'todo',
  },
  {
    id: 'sug-2',
    title: 'Overiť dostupnosť montážnej partie',
    description: '',
    assignedUser: '',
    dueDate: '',
    priority: 'low',
    status: 'todo',
  },
];

const MEETING = {
  id: MEETING_ID,
  title: 'Porada o dlažbe',
  date: isoDay(-1),
  leadId: '',
  leadName: 'Všeobecný kontakt',
  duration: 0,
  notes: JSON.stringify([{ id: 'b-1', type: 'paragraph', content: 'Prebrali sme vzorky dlažby.' }]),
  summaryGenerated: true,
  aiSummary: { summary: 'Klient chce vzorky.', actionItems: SUGGESTIONS.map((s) => s.title), sentiment: 'positive', topics: ['dlažba'] },
  automatedTasks: SUGGESTIONS,
};

/** Serves the meeting with its saved suggestions, and records every task the app pushes. */
async function openMeeting(page: Page) {
  await startSession(page);
  const pushedTasks = new Map<string, Row>();
  // Registered after the fixture's mocks, so Playwright asks this one first.
  await page.route('**/sync.php**', async (route) => {
    const request = route.request();
    if (request.method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...buildSyncPayload(), meetingNotes: [MEETING] }),
      });
    }
    try {
      const body = request.postDataJSON() as { tasks?: Row[] };
      for (const row of body?.tasks ?? []) pushedTasks.set(String(row.id), row);
    } catch {
      /* not JSON */
    }
    return route.fallback();
  });
  await gotoView(page, `#meetings/${MEETING_ID}`);
  await expect(page.getByTestId('meeting-task-suggestions')).toBeVisible({ timeout: 15_000 });
  return pushedTasks;
}

const pick = async (page: Page, trigger: ReturnType<Page['locator']>, option: RegExp) => {
  await trigger.click();
  await page.getByRole('option', { name: option }).first().click();
};

test.describe('Meeting task suggestions', () => {
  test('the saved suggestions are listed with their badge, deadline and assign button', async ({ page }) => {
    await openMeeting(page);
    const list = page.getByTestId('meeting-task-suggestions');
    await expect(list.getByRole('heading', { name: /Návrhy úloh|Task suggestions|Feladatjavaslatok/ })).toBeVisible();
    await expect(list.getByTestId('meeting-suggestion-sug-1')).toContainText('Pripraviť vzorky dlažby pre klienta');
    await expect(list.getByTestId('meeting-suggestion-sug-1')).toContainText(/Návrh|Suggestion|Javaslat/);
    await expect(list.getByTestId('meeting-suggestion-sug-2')).toContainText(/Bez termínu|No deadline|Nincs határidő/);
    await expect(list.getByTestId('meeting-suggestion-assign-sug-2')).toHaveText(/Priradiť a vytvoriť|Assign and create|Hozzárendelés és létrehozás/);
  });

  test('editing a suggestion and saving with an assignee creates the task with the chosen status, priority and assignee', async ({ page }) => {
    const pushedTasks = await openMeeting(page);
    await page.getByTestId('meeting-suggestion-edit-sug-1').click();

    const panel = page.getByTestId('meeting-task-panel');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('meeting-task-panel-subtitle')).toContainText(/úloha ešte nie je vytvorená|not created yet|még nincs létrehozva/);
    await expect(panel.getByText(/^(Riešiteľ|Assignee|Felelős)$/).first()).toBeVisible();

    // Status: only the three mapped task states are offered.
    const triggers = panel.locator('button[aria-haspopup="listbox"]');
    await triggers.first().click();
    await expect(page.getByRole('option')).toHaveCount(3);
    await page.getByRole('option', { name: /Prebieha|In progress|Folyamatban/ }).first().click();

    await panel.getByTestId('meeting-task-priority-medium').click();
    await panel.getByTestId('meeting-task-title').fill('Pripraviť vzorky dlažby (3 odtiene)');
    await pick(page, triggers.nth(1), /Mária/);

    await page.getByTestId('meeting-task-save-btn').click();
    await expect(page.getByTestId('meeting-task-panel')).toHaveCount(0);

    await expect
      .poll(() => pushedTasks.get('task-mt-sug-1'), { timeout: 10_000 })
      .toMatchObject({ title: 'Pripraviť vzorky dlažby (3 odtiene)', status: 'In progress', priority: 'medium' });
    expect(JSON.stringify(pushedTasks.get('task-mt-sug-1'))).toContain('Mária');

    const row = page.getByTestId('meeting-suggestion-sug-1');
    await expect(row).toContainText(/Vytvorené|Created|Létrehozva/);
    await expect(row).toContainText('Mária');
  });

  test('"Priradiť a vytvoriť" creates the task in the first state, as before', async ({ page }) => {
    const pushedTasks = await openMeeting(page);
    await page.getByTestId('meeting-suggestion-assign-sug-2').click();
    await page.getByTestId('meeting-suggestion-sug-2').getByRole('button', { name: 'Erik' }).click();

    await expect
      .poll(() => pushedTasks.get('task-mt-sug-2'), { timeout: 10_000 })
      .toMatchObject({ title: 'Overiť dostupnosť montážnej partie', status: 'New', priority: 'low' });
    await expect(page.getByTestId('meeting-suggestion-sug-2')).toContainText(/Vytvorené|Created|Létrehozva/);
  });

  test('Cancel closes the panel without changing the suggestion', async ({ page }) => {
    const pushedTasks = await openMeeting(page);
    await page.getByTestId('meeting-suggestion-edit-sug-1').click();
    await page.getByTestId('meeting-task-title').fill('Zmena, ktorá sa nemá uložiť');
    await page.getByTestId('meeting-task-cancel-btn').click();
    await expect(page.getByTestId('meeting-task-panel')).toHaveCount(0);
    await expect(page.getByTestId('meeting-suggestion-sug-1')).toContainText('Pripraviť vzorky dlažby pre klienta');
    expect([...pushedTasks.keys()].filter((id) => id.startsWith('task-mt-'))).toEqual([]);
  });
});
