import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

/**
 * Notes on the client and the project timeline, and @mentions in the rich note editor.
 *
 * The lead timeline got its notes back first (leadTimelineNotes.spec.ts). The owner then asked for the same
 * on clients and projects, and for mentions in the timeline's editor: a note stands on the timeline whole,
 * is written, edited and deleted there, and is the same record the Notes tab shows. An edit no longer leaves
 * a "Poznámka upravená" row at today's date, which read as if it belonged to the entry next to it; the note
 * says itself that it was edited.
 */

const CLIENT_ID = 'client-kovac';
const CLIENT_NAME = 'Kováč Reality s.r.o.';
const PROJECT_ID = 'project-1';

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

const seed = (id: string, entityType: string, entityId: string, content: string): StoredNote => ({
  id,
  entityType,
  entityId,
  content,
  blocks: null,
  author: 'Erik',
  audioFile: null,
  createdAt: '2026-11-02 09:30:00',
  updatedAt: '2026-11-02 09:30:00',
});

/** An in-memory api/notes.php, and the request bodies it received. */
const mockNotes = async (page: Page, notes: StoredNote[]) => {
  const created: Record<string, unknown>[] = [];
  const updated: Record<string, unknown>[] = [];
  await page.route('**/api/notes.php**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const reply = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'GET') {
      return reply({ notes: notes.filter((n) => n.entityType === url.searchParams.get('entity_type') && n.entityId === url.searchParams.get('entity_id')) });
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
      ...seed(`note-new-${created.length}`, String(body.entityType), String(body.entityId), String(body.content)),
      blocks: body.blocks ?? null,
      createdAt: `${String(body.at).slice(0, 16)}:00`,
      updatedAt: `${String(body.at).slice(0, 16)}:00`,
    };
    notes.unshift(note);
    return reply({ note });
  });
  return { created, updated };
};

test.describe('Client and project timelines — notes', () => {
  test('client: a note is written from the log form with a mention, shown in the Notes tab and edited in place', async ({ page }) => {
    await startSession(page);
    const requests = await mockNotes(page, [seed('note-client', 'lead', CLIENT_ID, 'Klient chce ponuku do piatku')]);

    await gotoView(page, `#client-${encodeURIComponent(CLIENT_NAME)}`);

    // The client's note stands on the timeline with its whole text.
    const seeded = page.getByTestId('timeline-note').filter({ hasText: 'Klient chce ponuku do piatku' });
    await expect(seeded).toBeVisible();

    // Write a note from the log form; "@" offers the team and a pick puts the full name into the text.
    const form = page.locator('form', { has: page.getByText('Výber typu udalosti') });
    await form.getByRole('button', { name: 'Poznámka', exact: true }).click();
    await form.locator('[contenteditable="true"]').first().click();
    await page.keyboard.type('Prosím over @Már');
    const suggestions = page.getByTestId('editor-mentions');
    await expect(suggestions.getByRole('option')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(suggestions).toHaveCount(0);
    await page.keyboard.type('ešte dnes');
    await form.locator('button[type="submit"]').click();

    await expect.poll(() => requests.created.length).toBe(1);
    expect(requests.created[0]).toMatchObject({ entityType: 'lead', entityId: CLIENT_ID, content: 'Prosím over @Mária ešte dnes' });
    await expect(page.getByTestId('timeline-note').filter({ hasText: 'Prosím over @Mária ešte dnes' })).toBeVisible();

    // The Notes tab shows the same two notes.
    await page.getByRole('tab', { name: 'Poznámky' }).click();
    await expect(page.getByText('Prosím over @Mária ešte dnes', { exact: true })).toBeVisible();
    await expect(page.getByText('Klient chce ponuku do piatku', { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Časová os histórie' }).click();

    // Edit the seeded note where it stands: no "edited" row appears, the note carries the mark itself.
    await seeded.getByTitle('Upraviť poznámku').click();
    const editor = page.getByTestId('note-blocks-editor');
    await editor.locator('[contenteditable="true"]').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' DOPLNENÉ');
    await page.getByRole('button', { name: 'Uložiť', exact: true }).click();

    await expect.poll(() => requests.updated.length).toBe(1);
    expect(requests.updated[0]).toMatchObject({ id: 'note-client', content: 'Klient chce ponuku do piatku DOPLNENÉ' });
    const edited = page.getByTestId('timeline-note').filter({ hasText: 'Klient chce ponuku do piatku DOPLNENÉ' });
    await expect(edited).toBeVisible();
    await expect(edited.getByTestId('note-edited-mark')).toBeVisible();
    await expect(page.getByText('Poznámka upravená')).toHaveCount(0);
  });

  test('project: notes stand on the timeline, are added above it and edited in place', async ({ page }) => {
    await startSession(page);
    const requests = await mockNotes(page, [seed('note-project', 'project', PROJECT_ID, 'Lešenie objednané na pondelok')]);

    await gotoView(page, `#projects/${PROJECT_ID}?tab=timeline`);

    const seeded = page.getByTestId('timeline-note').filter({ hasText: 'Lešenie objednané na pondelok' });
    await expect(seeded).toBeVisible();

    await page.getByRole('button', { name: 'Pridať poznámku', exact: true }).click();
    await page.getByTestId('note-blocks-editor').locator('[contenteditable="true"]').first().click();
    await page.keyboard.type('Stavebný denník doplniť');
    await page.getByRole('button', { name: 'Pridať poznámku', exact: true }).click();

    await expect.poll(() => requests.created.length).toBe(1);
    expect(requests.created[0]).toMatchObject({ entityType: 'project', entityId: PROJECT_ID, content: 'Stavebný denník doplniť' });
    await expect(page.getByTestId('timeline-note').filter({ hasText: 'Stavebný denník doplniť' })).toBeVisible();
    // The note is on the timeline itself, so its "added" trace is not drawn next to it.
    await expect(page.getByText('Poznámka pridaná')).toHaveCount(0);

    await seeded.getByTitle('Upraviť poznámku').click();
    await page.getByTestId('note-blocks-editor').locator('[contenteditable="true"]').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' ráno');
    await page.getByRole('button', { name: 'Uložiť', exact: true }).click();

    await expect.poll(() => requests.updated.length).toBe(1);
    expect(requests.updated[0]).toMatchObject({ id: 'note-project', content: 'Lešenie objednané na pondelok ráno' });
    await expect(page.getByTestId('timeline-note').filter({ hasText: 'Lešenie objednané na pondelok ráno' })).toBeVisible();
  });
});
