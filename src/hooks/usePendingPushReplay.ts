import { useEffect } from "react";

// A push that was in flight when the tab was refreshed. Replayed once the next
// page has loaded and signed in, so a reload during a freeze does not drop the
// edit. Only bodies written before this page opened are replayed.
export const PENDING_PUSH_STORAGE_KEY = "ccrm_pending_push_v1";
const pageOpenedAt = Date.now();

/**
 * Encode a pending push payload without double-JSON.stringify: `${at}\n${body}`.
 */
export function encodePendingPush(body: string, at: number = Date.now()): string {
  return `${at}\n${body}`;
}

/**
 * Decode a pending push payload. Reads the current `${at}\n${body}` format and
 * stays backwards-compatible with legacy JSON-wrapped `{ at, body }` entries.
 */
export function decodePendingPush(raw: string): { at: number; body: string } | null {
  if (!raw) return null;
  const nl = raw.indexOf("\n");
  if (nl > 0) {
    const atStr = raw.slice(0, nl);
    if (/^\d+$/.test(atStr)) {
      const at = Number(atStr);
      const body = raw.slice(nl + 1);
      if (Number.isFinite(at) && body) return { at, body };
    }
  }
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.at === "number" &&
      Number.isFinite(parsed.at) &&
      typeof parsed.body === "string" &&
      parsed.body
    ) {
      return { at: parsed.at, body: parsed.body };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * The saved body without its deletions, or null when it cannot be read. The
 * `deleted` block was worked out against what the previous page believed the
 * server held. Replayed later, possibly hours later, after colleagues changed the
 * data, it can remove records nobody deleted, so only the edits are replayed.
 */
export function replayableBody(body: string): string | null {
  try {
    const payload = JSON.parse(body);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    delete payload.deleted;
    return JSON.stringify(payload);
  } catch {
    return null;
  }
}

/** The existing "not saved" toast of the app, in en / sk / hu: a save the server refused for some records (a newer edit, no permission). */
export const NOT_SAVED_TOAST = {
  en: "Some changes were not saved on the server. They will be retried, or revert after refresh.",
  sk: "Niektoré zmeny sa na serveri neuložili. Skúsime ich znova, alebo sa po obnovení vrátia.",
  hu: "Néhány módosítás nem került a szerverre. Újrapróbáljuk, vagy frissítés után visszaállnak.",
} as const;

/** True when the answer of a save lists records the server refused (`conflicts`: a newer edit exists). */
export const answerHasConflicts = (answer: unknown): boolean => {
  const c = answer && typeof answer === "object" ? (answer as { conflicts?: unknown }).conflicts : undefined;
  return !!c && typeof c === "object" && Object.values(c as Record<string, unknown>).some((ids) => Array.isArray(ids) && ids.length > 0);
};

export function usePendingPushReplay(currentUser: unknown, isInitialSyncResolved: boolean, onRefused?: () => void): void {
  // Replay a save that was in flight when this page was reloaded. The body was
  // written before the previous page closed; a save started on this page is newer
  // than pageOpenedAt and is left for its own request.
  useEffect(() => {
    if (!currentUser || !isInitialSyncResolved) return;
    let raw: string | null = null;
    try { raw = sessionStorage.getItem(PENDING_PUSH_STORAGE_KEY); } catch { return; }
    if (!raw) return;
    const saved = decodePendingPush(raw);
    if (!saved) {
      try { sessionStorage.removeItem(PENDING_PUSH_STORAGE_KEY); } catch { /* ignore */ }
      return;
    }
    if (saved.at >= pageOpenedAt) return;
    try { sessionStorage.removeItem(PENDING_PUSH_STORAGE_KEY); } catch { /* ignore */ }
    const body = replayableBody(saved.body);
    if (body === null) return;
    fetch("/sync.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    }).then(async (res) => {
      if (!res.ok) throw new Error(String(res.status));
      // The body keeps its `recordBase` (an hours-old save without one could overwrite newer edits), so the server may refuse a
      // record that was edited since, or one this very save had already written before the page died. Say so instead of
      // dropping it silently: the app's own pull follows and shows what the server holds.
      let answer: unknown = null;
      try { answer = await res.json(); } catch { /* not JSON: nothing to report */ }
      if (answerHasConflicts(answer)) { try { onRefused?.(); } catch { /* a toast must not queue the replay again */ } }
    }).catch(() => {
      try { sessionStorage.setItem(PENDING_PUSH_STORAGE_KEY, raw as string); } catch { /* ignore */ }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the toast callback is read once, when the replay runs
  }, [currentUser, isInitialSyncResolved]);
}
