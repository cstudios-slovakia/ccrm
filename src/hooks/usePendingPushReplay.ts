import { useEffect } from "react";

// A push that was in flight when the tab was refreshed. Replayed once the next
// page has loaded and signed in, so a reload during a freeze does not drop the
// edit. Only bodies written before this page opened are replayed.
export const PENDING_PUSH_STORAGE_KEY = "ccrm_pending_push_v1";
const pageOpenedAt = Date.now();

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

export function usePendingPushReplay(currentUser: unknown, isInitialSyncResolved: boolean): void {
  // Replay a save that was in flight when this page was reloaded. The body was
  // written before the previous page closed; a save started on this page is newer
  // than pageOpenedAt and is left for its own request.
  useEffect(() => {
    if (!currentUser || !isInitialSyncResolved) return;
    let raw: string | null = null;
    try { raw = sessionStorage.getItem(PENDING_PUSH_STORAGE_KEY); } catch { return; }
    if (!raw) return;
    let saved: { at?: number; body?: string };
    try { saved = JSON.parse(raw); } catch {
      try { sessionStorage.removeItem(PENDING_PUSH_STORAGE_KEY); } catch { /* ignore */ }
      return;
    }
    if (!saved.body || typeof saved.at !== "number" || saved.at >= pageOpenedAt) return;
    try { sessionStorage.removeItem(PENDING_PUSH_STORAGE_KEY); } catch { /* ignore */ }
    const body = replayableBody(saved.body);
    if (body === null) return;
    fetch("/sync.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    }).then((res) => {
      if (!res.ok) throw new Error(String(res.status));
    }).catch(() => {
      try { sessionStorage.setItem(PENDING_PUSH_STORAGE_KEY, raw as string); } catch { /* ignore */ }
    });
  }, [currentUser, isInitialSyncResolved]);
}
