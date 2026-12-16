import type { Locator, Page, Route } from '@playwright/test';
import { buildSyncPayload } from './fixture';
import { RECORD_DELETE_ENTITY } from '../../../src/utils/recordDeleteApi';

/**
 * Clears the 500 ms hold with room to spare. The app measures the hold on animation
 * frames, and a runner with three browsers on four cores delivers some of them
 * 150 ms late, so 650 ms was not enough there (undo toasts that never appeared,
 * deletes that never happened). Pass a smaller number to test an early release.
 */
export const HOLD_OK_MS = 1200;
export const SHORT_HOLD_MS = 100;

/**
 * Presses and holds an element like a user would: hover → mouse down → wait →
 * mouse up. Pass a smaller number to check that an early release does nothing.
 */
export async function holdToConfirm(locator: Locator, ms = HOLD_OK_MS): Promise<void> {
  const page = locator.page();
  await locator.scrollIntoViewIfNeeded();
  await locator.hover();
  await page.mouse.down();
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

/** Keyboard hold: focus the element, hold Space, release. */
export async function holdWithKeyboard(locator: Locator, ms = HOLD_OK_MS, key = 'Space'): Promise<void> {
  const page = locator.page();
  await locator.focus();
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
}

export interface SyncCapture {
  /** Every POST body sent to /sync.php, in order. */
  pushes: any[];
  /** Every body sent to /api/record_delete.php, in order (a deletion is a request of its own). */
  deleteRequests: { items: { entity: string; id: string; registry?: string }[] }[];
  /** Ids the app asked the server to delete from this sync collection so far. */
  deletedIds: (collection: string) => string[];
  /** True once the app asked the server to delete this id of this collection. */
  hasDeleted: (collection: string, id: string) => boolean;
  /** True when any save carried a `deleted` block: it must never happen. */
  pushedDeletions: () => boolean;
  /** Whether any push still carried the record in a collection array. */
  carried: (collection: string, id: string) => boolean;
}

/**
 * Replaces the fixture's /sync.php mock and records what the app sends: saves to
 * /sync.php (`pushes`, delta protocol v2, never carrying a deletion) and deletions to
 * /api/record_delete.php (`deleteRequests`, answered as deleted). Call AFTER
 * startSession(), since the most recently registered route wins.
 */
export async function captureSync(
  page: Page,
  protocol: 1 | 2 = 2,
  mutate?: (payload: ReturnType<typeof buildSyncPayload>) => void,
): Promise<SyncCapture> {
  const pushes: any[] = [];
  const deleteRequests: SyncCapture['deleteRequests'] = [];
  await page.route('**/api/record_delete.php', (route: Route) => {
    let body: any = { items: [] };
    try {
      body = route.request().postDataJSON();
    } catch {
      /* not JSON */
    }
    deleteRequests.push(body);
    const results = (body.items ?? []).map((item: any) => ({ entity: item.entity, id: item.id, status: 'deleted', message: '' }));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, deleted: results.length, results }),
    });
  });
  await page.route('**/sync.php**', (route: Route) => {
    const request = route.request();
    if (request.method() === 'GET') {
      const payload = buildSyncPayload();
      mutate?.(payload);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...payload, syncProtocol: protocol }),
      });
    }
    try {
      pushes.push(request.postDataJSON());
    } catch {
      /* not JSON */
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, serverTime: new Date().toISOString(), dataVersion: 1 }),
    });
  });
  const deletedIds = (collection: string) =>
    deleteRequests.flatMap((r) =>
      (r.items ?? []).filter((i) => i.entity === RECORD_DELETE_ENTITY[collection]).map((i) => String(i.id)),
    );
  return {
    pushes,
    deleteRequests,
    deletedIds,
    hasDeleted: (collection, id) => deletedIds(collection).includes(id),
    pushedDeletions: () => pushes.some((p) => p?.deleted != null),
    carried: (collection, id) =>
      pushes.some((p) => Array.isArray(p?.[collection]) && p[collection].some((r: any) => r?.id === id)),
  };
}

/** The undo toast and its parts. */
export const undoToast = (page: Page) => page.getByTestId('undo-toast');
export const undoButton = (page: Page) => page.getByTestId('undo-toast-undo');

/** Records every request made to a direct endpoint (strategy C). */
export async function captureRequests(page: Page, glob: string, method?: string) {
  const seen: { url: string; method: string; body: unknown }[] = [];
  page.on('request', (req) => {
    if (method && req.method() !== method) return;
    if (!new RegExp(glob.replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*')).test(req.url())) return;
    let body: unknown = null;
    try {
      body = req.postDataJSON();
    } catch {
      body = req.postData();
    }
    seen.push({ url: req.url(), method: req.method(), body });
  });
  return seen;
}

/**
 * Measures the Undo window from the page's own clock: the moment the toast was mounted, not the moment Playwright
 * noticed it. On a loaded runner a hold, a `toBeVisible()` and a fixed wait can add up to more than the margin a test
 * leaves, so "the delete is not sent yet" is only asserted while the toast is provably younger than `maxAgeMs`.
 * Call once per page, before the toast appears.
 */
export async function trackUndoToastAge(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __undoShownAt?: number | null };
    w.__undoShownAt = null;
    new MutationObserver(() => {
      const shown = document.querySelector('[data-testid="undo-toast"]') !== null;
      if (shown && w.__undoShownAt == null) w.__undoShownAt = performance.now();
      if (!shown) w.__undoShownAt = null;
    }).observe(document.body, { childList: true, subtree: true });
  });
  /** Milliseconds since the toast was mounted, or null while there is none. */
  const age = () =>
    page.evaluate(() => {
      const at = (window as unknown as { __undoShownAt?: number | null }).__undoShownAt;
      return at == null ? null : performance.now() - at;
    });
  return {
    age,
    /**
     * Polls until the toast is `untilMs` old (or gone) and fails if `sent()` is true while the toast is younger
     * than `maxAgeMs`: the request left before its window could have closed.
     */
    async expectNotSentBefore(maxAgeMs: number, sent: () => boolean, untilMs: number) {
      for (;;) {
        const wasSent = sent();
        const at = await age();
        if (at == null) return; // toast gone: undone or expired
        if (wasSent && at < maxAgeMs) throw new Error(`the delete request was sent while the Undo toast was only ${Math.round(at)} ms old (window ${maxAgeMs} ms)`);
        if (at >= untilMs) return;
        await page.waitForTimeout(150);
      }
    },
  };
}
