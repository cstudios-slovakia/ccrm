/**
 * A stable order for the rows of the timer container: the order in which the items were added.
 *
 * Pausing ends an entry and resuming starts a NEW one (`continuesId` = the paused entry), so
 * neither the entry id nor `startAt` stays put. `slots` is the remembered order of entry ids;
 * a resumed entry takes the slot of the entry it continues, a brand-new one goes to the end.
 */

interface Ordered {
  id: string;
  continuesId?: string | null;
  startAt?: string | null;
  createdAt?: string;
}

const STORAGE_KEY = "ccrm_tt_timer_order";
const MAX_SLOTS = 40;

export function orderTimers<T extends Ordered>(entries: T[], slots: string[]): { ordered: T[]; slots: string[] } {
  const pos = new Map(slots.map((id, i) => [id, i]));
  const placed: { entry: T; slot: number }[] = [];
  const fresh: T[] = [];
  for (const e of entries) {
    const slot = pos.get(e.id) ?? (e.continuesId ? pos.get(e.continuesId) : undefined);
    if (slot === undefined) fresh.push(e);
    else placed.push({ entry: e, slot });
  }
  placed.sort((a, b) => a.slot - b.slot);
  const key = (e: T) => e.startAt ?? e.createdAt ?? "";
  fresh.sort((a, b) => key(a).localeCompare(key(b)) || a.id.localeCompare(b.id));
  const ordered = [...placed.map((p) => p.entry), ...fresh];
  // Ids not shown right now keep their slot for a while (a resume can land a refresh before its
  // continuation shows up); a continued id is replaced in place; the list stays short.
  const next = [...slots];
  for (const p of placed) next[p.slot] = p.entry.id;
  next.push(...fresh.map((e) => e.id));
  return { ordered, slots: next.slice(-MAX_SLOTS) };
}

export function readTimerSlots(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function writeTimerSlots(slots: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(slots));
  } catch {
    /* storage full or blocked: the order then lasts until the page reloads */
  }
}
