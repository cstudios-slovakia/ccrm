import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { buildSyncPayload } from './helpers/fixture';

/**
 * Notes on the lead timeline.
 *
 * Reported by a customer with a screenshot: "Poznámka" used to be one of the event types of the log form,
 * and a note on the timeline could not be opened, read or corrected: it was a one-line "Poznámka pridaná"
 * row cut at 80 characters. Notes had moved to their own Notes tab and the timeline kept only that trace.
 *
 * Now the timeline shows the lead's notes themselves: written with the "Poznámka" event type, shown whole,
 * edited and deleted in place. They are the same records as in the Notes tab (api/notes.php), so a note
 * written in one place is there in the other.
 */

const LEAD_ID = 'lead-horvath';
const LEAD_HASH = `#lead-${LEAD_ID}`;
const SEED_TEXT =
  'poslal som realizácie cez whats app a spýtal som sa či jej projekt je ešte aktuálny, ozve sa do piatku a potom dohodneme obhliadku';

interface StoredNote {
  id: string;
  entityType: string;
  entityId: string;
  content: string;
  blocks: string | null;
  author: string | null;
  audioFile: string | null;
  createdAt: string;
  updatedAt: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const yesterday = (() => {
  const d = new Date(Date.now() - 24 * 3600_000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} 10:15`;
})();

/** An in-memory api/notes.php, and the request bodies it received. */
const mockNotes = async (page: Page) => {
  const notes: StoredNote[] = [
    {
      id: 'note-seed',
      entityType: 'lead',
      entityId: LEAD_ID,
      content: SEED_TEXT,
      blocks: null,
      author: 'Cyprián',
      audioFile: null,
      createdAt: `${yesterday}:00`,
      updatedAt: `${yesterday}:00`,
    },
  ];
  const created: Record<string, unknown>[] = [];
  const updated: Record<string, unknown>[] = [];
  await page.route('**/api/notes.php**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const reply = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'GET') {
      return reply({ notes: notes.filter((n) => n.entityId === url.searchParams.get('entity_id')) });
    }
    if (req.method() === 'DELETE') {
      const index = notes.findIndex((n) => n.id === url.searchParams.get('id'));
      if (index >= 0) notes.splice(index, 1);
      return reply({ success: true });
    }
    const body = req.postDataJSON() as Record<string, string | null>;
    if (url.searchParams.get('action') === 'update') {
      updated.push(body);
      const note = notes.find((n) => n.id === body.id)!;
      note.content = String(body.content);
      note.blocks = body.blocks ?? null;
      note.updatedAt = `${String(body.at).slice(0, 16)}:00`;
      return reply({ note });
    }
    created.push(body);
    const note: StoredNote = {
      id: `note-new-${created.length}`,
      entityType: String(body.entityType),
      entityId: String(body.entityId),
      content: String(body.content),
      blocks: body.blocks ?? null,
      author: 'Admin',
      audioFile: body.audioFile ?? null,
      createdAt: `${String(body.at).slice(0, 16)}:00`,
      updatedAt: `${String(body.at).slice(0, 16)}:00`,
    };
    notes.unshift(note);
    return reply({ note });
  });
  return { created, updated };
};

/** The lead with the one-line trace the seeded note left on its stored timeline. */
const seedTrace = (page: Page) =>
  page.route('**/sync.php**', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const payload = buildSyncPayload();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...payload,
        leads: payload.leads.map((lead: { id: string; timeline?: unknown[] }) =>
          lead.id === LEAD_ID
            ? {
                ...lead,
                timeline: [
                  ...(lead.timeline ?? []),
                  {
                    id: 'na-seed',
                    type: 'note_activity',
                    timestamp: yesterday,
                    title: 'Poznámka pridaná',
                    content: `${SEED_TEXT.slice(0, 79)}…`,
                    author: 'Cyprián',
                  },
                ],
              }
            : lead,
        ),
      }),
    });
  });

const eventTypeButton = (page: Page, name: string) =>
  page.getByText('Výber typu udalosti').locator('xpath=..').getByRole('button', { name, exact: true });

test.describe('Lead timeline — notes', () => {
  test('a note is shown whole, written from the log form, shared with the Notes tab and edited in place', async ({ page }) => {
    await startSession(page);
    await seedTrace(page);
    const requests = await mockNotes(page);

    await gotoView(page, LEAD_HASH);

    // The note itself stands on the timeline, whole; its cut "Poznámka pridaná" trace does not.
    const seeded = page.getByText(SEED_TEXT, { exact: true });
    await expect(seeded).toBeVisible();
    await expect(page.getByText('Poznámka pridaná')).toHaveCount(0);

    // "Poznámka" is an event type of the log form again, and what it logs is a note record.
    await eventTypeButton(page, 'Poznámka').click();
    const form = page.locator('form', { has: page.getByText('Výber typu udalosti') });
    await form.locator('[contenteditable="true"]').first().click();
    await page.keyboard.type('Nová poznámka z časovej osi');
    await form.locator('button[type="submit"]').click();

    await expect.poll(() => requests.created.length).toBe(1);
    expect(requests.created[0]).toMatchObject({ entityType: 'lead', entityId: LEAD_ID, content: 'Nová poznámka z časovej osi' });
    await expect(page.getByText('Nová poznámka z časovej osi', { exact: true })).toBeVisible();

    // The Notes tab shows the same two notes without reloading anything.
    await page.getByRole('tab', { name: 'Poznámky' }).click();
    await expect(page.getByText('Nová poznámka z časovej osi', { exact: true })).toBeVisible();
    await expect(page.getByText(SEED_TEXT, { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Časová os histórie' }).click();

    // Edit the seeded note where it stands.
    // (The card is found from the editor once it is open: the note's text is not on the page while it is edited.)
    const group = 'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " group ")][1]';
    await seeded.locator(group).getByTitle('Upraviť udalosť').click();
    const editor = page.getByTestId('note-blocks-editor');
    await editor.locator('[contenteditable="true"]').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' DOPLNENÉ');
    await editor.locator(group).getByRole('button', { name: 'Uložiť' }).click();

    await expect.poll(() => requests.updated.length).toBe(1);
    expect(requests.updated[0]).toMatchObject({ id: 'note-seed', content: `${SEED_TEXT} DOPLNENÉ` });
    await expect(page.getByText(`${SEED_TEXT} DOPLNENÉ`, { exact: true })).toBeVisible();
    // No "Poznámka upravená" row at today's date (it read as if it belonged to the entry next to it):
    // the note itself says that it was edited.
    await expect(page.getByTestId('note-edited-mark')).toBeVisible();
    await expect(page.getByText('Poznámka upravená')).toHaveCount(0);
  });
});
