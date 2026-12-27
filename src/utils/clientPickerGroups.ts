/**
 * How the lead / client picker orders its list.
 *
 * Three sections, in this order:
 *   1. "recent" — what this user picked last, most recent first
 *   2. "newest" — the register by creation date, newest first
 *   3. "rest"   — the same records in the order the register already has
 *
 * The first two are paged (`CLIENT_PICKER_PAGE_SIZE` at a time). A record that
 * the newest section has already shown is hidden from the rest — see
 * `hideIfShownIn` on CustomSelect options — so expanding "newest" eats into the
 * rest instead of repeating it. A record in "recent" is in neither.
 */

export const CLIENT_PICKER_PAGE_SIZE = 10;
/** Picks remembered per user — far more than anyone pages through. */
export const RECENT_CLIENTS_LIMIT = 50;

interface Groupable {
  id: string;
  createdAt?: string | null;
}

const normalizeCreated = (l: Groupable): string =>
  l.createdAt ? l.createdAt.trim().replace(" ", "T") : "";

export function splitClientsForPicker<T extends Groupable>(
  leads: T[],
  recentIds: readonly string[] | null | undefined,
): { recent: T[]; newest: T[]; rest: T[] } {
  const byId = new Map(leads.map((l) => [l.id, l] as const));
  const recent: T[] = [];
  const taken = new Set<string>();
  for (const id of recentIds ?? []) {
    const item = byId.get(id);
    if (!item || taken.has(id)) continue;
    taken.add(id);
    recent.push(item);
  }
  const rest = leads.filter((l) => !taken.has(l.id));
  // Stable sort: records without a date keep register order among themselves.
  // Empty normalized keys sort last because "" < any non-empty ISO timestamp.
  const newest = rest
    .map((item) => ({ item, key: normalizeCreated(item) }))
    .sort((a, b) => (b.key > a.key ? 1 : b.key < a.key ? -1 : 0))
    .map((entry) => entry.item);
  return { recent, newest, rest };
}

/** Puts `id` first, drops a repeat, and caps the list. */
export function pushRecentClient(
  recentIds: readonly string[] | null | undefined,
  id: string,
  limit: number = RECENT_CLIENTS_LIMIT,
): string[] {
  const prev = recentIds ?? [];
  if (!id) return [...prev];
  return [id, ...prev.filter((x) => x !== id)].slice(0, limit);
}
