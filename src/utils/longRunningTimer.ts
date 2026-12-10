/**
 * The long-running timer reminder (settings `longEntryWarnHours`, like Toggl's): a running item is
 * flagged once it has run that many hours, and again after every further such stretch. The server
 * pushes the same steps from cron (ccrm_tt_long_running_due in api/time_presence_cron.php).
 */

/** Hours between reminders, or null when they are off. Old data without the key gets the server default (10). */
export const longWarnHours = (setting: number | null | undefined): number | null => {
  if (setting === undefined) return 10;
  if (setting === null || !Number.isFinite(setting) || setting < 1) return null;
  return Math.min(48, Math.floor(setting));
};

/**
 * The latest step a running item has crossed, in hours (10, 20, …), or 0 before the first one,
 * when reminders are off, or for an unreadable start.
 */
export const longRunningStep = (startAt: string | null | undefined, nowMs: number, hours: number | null): number => {
  if (!hours || !startAt) return 0;
  const start = Date.parse(startAt);
  if (!Number.isFinite(start)) return 0;
  const k = Math.floor(Math.max(0, nowMs - start) / (hours * 3_600_000));
  return k >= 1 ? k * hours : 0;
};

const SEEN_KEY = "ccrm.tt.longRunningSeen";

/**
 * True the first time this browser tab session sees an item reach a step, so the in-app toast shows
 * once per step and not again on every render or reload of the same tab.
 */
export const claimLongRunningToast = (entryId: string, step: number, store: Pick<Storage, "getItem" | "setItem"> | null): boolean => {
  if (step <= 0) return false;
  const key = `${entryId}:${step}`;
  if (!store) return true;
  try {
    const seen: string[] = JSON.parse(store.getItem(SEEN_KEY) || "[]");
    if (Array.isArray(seen) && seen.includes(key)) return false;
    const next = [...(Array.isArray(seen) ? seen : []), key].slice(-50);
    store.setItem(SEEN_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: show the toast, it is better than staying silent.
  }
  return true;
};
