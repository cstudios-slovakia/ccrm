import { expect, test } from '@playwright/test';
import { gotoView, startSession } from './helpers/appDriver';
import { buildSyncPayload } from './helpers/fixture';

/**
 * A saved note reads in the timeline the way it was written.
 *
 * Reported by a customer: "when we paste a text or a note, it is sometimes saved
 * completely differently, but when we open it, the text is right". The stored note
 * was fine. The lead and client timelines drew it with their own code, which removed
 * tags with a regex: a line break inside a paragraph vanished (two words glued
 * together), `&amp;` and `&nbsp;` were printed as those codes, and formatting was lost.
 * Both timelines now render a note through `TimelineNoteContent`.
 */

const LEAD_HASH = '#lead-lead-horvath';

const NOTE_BLOCKS = [
  { id: 'b-1', type: 'paragraph', content: 'Novák &amp; syn<br>volať&nbsp;zajtra' },
  { id: 'b-2', type: 'bullet', content: 'cena &lt; 500 €, <b>súrne</b>' },
];

test.describe('Lead timeline — a pasted note', () => {
  test('entities, line breaks and formatting survive in the saved note', async ({ page }) => {
    await startSession(page);

    await page.route('**/sync.php**', (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const payload = buildSyncPayload();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...payload,
          leads: payload.leads.map((lead: { id: string; timeline?: unknown[] }) =>
            lead.id === 'lead-horvath'
              ? {
                  ...lead,
                  timeline: [
                    ...(lead.timeline ?? []),
                    {
                      id: 'ev-horvath-pasted-note',
                      type: 'note',
                      timestamp: new Date(Date.now() - 3600_000).toISOString().slice(0, 19).replace('T', ' '),
                      title: 'Pridaná interná poznámka',
                      content: JSON.stringify(NOTE_BLOCKS),
                      author: 'Erik',
                    },
                  ],
                }
              : lead,
          ),
        }),
      });
    });

    await gotoView(page, LEAD_HASH);

    const paragraph = page.getByText('Novák & syn', { exact: false }).first();
    await expect(paragraph).toBeVisible();
    // The line break is still a line break: the two lines are not glued into "synvolať".
    // (innerText, because textContent ignores a <br> and would read "synvolať" either way.)
    await expect(paragraph.locator('br')).toHaveCount(1);
    await expect(paragraph).toHaveText(/^Novák & syn\n+volať\szajtra$/, { useInnerText: true });

    // Entities are characters, not codes.
    await expect(page.getByText('&amp;')).toHaveCount(0);
    await expect(page.getByText('&nbsp;')).toHaveCount(0);
    await expect(page.getByText('cena < 500 €', { exact: false })).toBeVisible();

    // Inline formatting is kept.
    await expect(page.locator('b', { hasText: 'súrne' })).toBeVisible();
  });
});
