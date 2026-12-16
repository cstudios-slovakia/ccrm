import { useEffect } from "react";

// A push that was in flight when the tab was refreshed. Replayed once the next
// page has loaded and signed in, so a reload during a freeze does not drop the
// edit. Only bodies written before this page opened are replayed.
export const PENDING_PUSH_STORAGE_KEY = "ccrm_pending_push_v1";
const pageOpenedAt = Date.now();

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
    fetch("/sync.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: saved.body,
    }).then((res) => {
      if (!res.ok) throw new Error(String(res.status));
    }).catch(() => {
      try { sessionStorage.setItem(PENDING_PUSH_STORAGE_KEY, raw as string); } catch { /* ignore */ }
    });
  }, [currentUser, isInitialSyncResolved]);
}
