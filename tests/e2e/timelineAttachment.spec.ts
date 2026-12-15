import { expect, test, type Page } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';

/**
 * "Príloha" (Attachment) on the lead and the client history timelines.
 *
 * Customer request: a general file attachment in the event type picker, apart from
 * Business documents. Any number of files (ZIP too), description optional. Files
 * dropped on the timeline go onto the entry being written, or open a Príloha.
 *
 * The fixture runs in Slovak.
 */

type PushedEvent = { id: string; type: string; title: string; content: string; attachments?: { name: string; path?: string }[] };

/** Every timeline event pushed to /sync.php, newest write winning per id. */
function recordSyncedEvents(page: Page) {
  const pushed = new Map<string, PushedEvent>();
  void page.route('**/sync.php**', async (route) => {
    const request = route.request();
    if (request.method() !== 'GET') {
      try {
        const body = request.postDataJSON() as { leads?: { timeline?: PushedEvent[] }[] };
        for (const lead of body?.leads ?? []) for (const ev of lead.timeline ?? []) pushed.set(ev.id, ev);
      } catch {
        /* not JSON */
      }
    }
    await route.fallback();
  });
  return pushed;
}

/** upload.php answers with the stored path of each file, as the real one does. */
async function mockUploads(page: Page) {
  let n = 0;
  await page.route('**/upload.php', async (route) => {
    n += 1;
    const body = route.request().postDataBuffer()?.toString('latin1') ?? '';
    const name = /filename="([^"]+)"/.exec(body)?.[1] ?? `file-${n}`;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, fileName: name, filePath: `/uploads/qa-${n}_${name}`, extractedText: '' }),
    });
  });
}

const typeButton = (page: Page, label: string) =>
  page.getByText('Výber typu udalosti').locator('xpath=..').getByRole('button', { name: label, exact: true });

const files = [
  { name: 'fotky-z-obhliadky.zip', mimeType: 'application/zip', buffer: Buffer.from('PK\u0003\u0004qa') },
  { name: 'podpisany-sken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 qa %%EOF') },
];

/** Drop files on the timeline the way a browser does: dragenter, dragover, drop with a DataTransfer. */
async function dropFiles(page: Page, names: string[]) {
  const dataTransfer = await page.evaluateHandle((fileNames) => {
    const dt = new DataTransfer();
    for (const name of fileNames) dt.items.add(new File(['qa'], name, { type: 'application/pdf' }));
    return dt;
  }, names);
  const zone = page.getByTestId('timeline-drop-zone');
  await zone.dispatchEvent('dragenter', { dataTransfer });
  await zone.dispatchEvent('dragover', { dataTransfer });
  await zone.dispatchEvent('drop', { dataTransfer });
}

test.describe('History timeline — Príloha', () => {
  test('a lead logs a Príloha with several files, ZIP included, without a description', async ({ page }) => {
    await startSession(page);
    const pushed = recordSyncedEvents(page);
    await mockUploads(page);
    await gotoView(page, '#lead-lead-horvath');

    await typeButton(page, 'Príloha').click();
    await page.getByTestId('timeline-file-input').setInputFiles(files);
    await expect(page.getByText('fotky-z-obhliadky.zip')).toBeVisible();
    await page.getByRole('button', { name: /Zaznamenať detaily udalosti/ }).click();

    await expect.poll(() => [...pushed.values()].find((e) => e.type === 'attachment')?.attachments?.map((a) => a.name))
      .toEqual(['fotky-z-obhliadky.zip', 'podpisany-sken.pdf']);
    const logged = [...pushed.values()].find((e) => e.type === 'attachment');
    expect(logged?.title).toBe('Pridaná príloha');
    expect(logged?.attachments?.[0]?.path).toMatch(/^\/uploads\/qa-1_/);
    await expect(page.getByRole('heading', { name: 'Pridaná príloha' })).toBeVisible();
    await page.screenshot({ path: 'test-results/timeline-attachment-lead.png', fullPage: false });
  });

  test('a Príloha without a file is refused', async ({ page }) => {
    await startSession(page);
    const pushed = recordSyncedEvents(page);
    await gotoView(page, '#lead-lead-horvath');

    await typeButton(page, 'Príloha').click();
    await page.getByRole('button', { name: /Zaznamenať detaily udalosti/ }).click();
    await expect(page.getByText('Priložte aspoň jeden súbor!')).toBeVisible();
    expect([...pushed.values()].some((e) => e.type === 'attachment')).toBe(false);
  });

  test('files dropped on the lead timeline open a Príloha with them', async ({ page }) => {
    await startSession(page);
    await gotoView(page, '#lead-lead-horvath');

    await dropFiles(page, ['zmluva.pdf']);
    await expect(page.getByTestId('timeline-file-picker').getByText('zmluva.pdf')).toBeVisible();
    await expect(typeButton(page, 'Príloha')).toHaveClass(/border-2/);
  });

  test('files dropped while a call is being written go onto the call', async ({ page }) => {
    await startSession(page);
    const pushed = recordSyncedEvents(page);
    await mockUploads(page);
    await gotoView(page, '#lead-lead-horvath');

    await typeButton(page, 'Hovor').click();
    await dropFiles(page, ['zapisnica.pdf']);
    await expect(page.getByTestId('timeline-file-picker').getByText('zapisnica.pdf')).toBeVisible();
    await page.getByPlaceholder('Uveďte podrobnosti alebo poznámky k tejto udalosti...').fill('Telefonát so zápisnicou');
    await page.getByRole('button', { name: /Zaznamenať detaily udalosti/ }).click();

    await expect.poll(() => [...pushed.values()].find((e) => e.type === 'phone' && e.content.startsWith('Telefonát so zápisnicou'))?.attachments?.map((a) => a.name))
      .toEqual(['zapisnica.pdf']);
  });

  test('a client logs a Príloha and every file is listed on the entry', async ({ page }) => {
    await startSession(page);
    const pushed = recordSyncedEvents(page);
    await mockUploads(page);
    await gotoView(page, `#client-${encodeURIComponent('Kováč Reality s.r.o.')}`);

    await typeButton(page, 'Príloha').click();
    await page.getByTestId('timeline-file-input').setInputFiles(files);
    await page.getByRole('button', { name: /Zaznamenať detaily udalosti/ }).click();

    await expect.poll(() => [...pushed.values()].find((e) => e.type === 'attachment')?.attachments?.length).toBe(2);
    await expect(page.getByText('fotky-z-obhliadky.zip').first()).toBeVisible();
    await expect(page.getByText('podpisany-sken.pdf').first()).toBeVisible();
    await page.screenshot({ path: 'test-results/timeline-attachment-client.png', fullPage: false });
  });
});
