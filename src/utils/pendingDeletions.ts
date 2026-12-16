/**
 * Records that were deleted in the UI but whose deletion is not confirmed by the server yet:
 * the undo window is still open, or the delete request (api/record_delete.php) is in flight.
 *
 * A record removed from React state is hidden from server pulls while it is held here, so a
 * poll answering before the delete lands does not bring it back on screen. A save never
 * carries the deletion (docs/SYNC-SAFETY.md, phase 4): the request is made by
 * recordDeleteApi.ts when the undo window closes.
 *
 *   - Undo puts the snapshot back into state and cancels the hold;
 *   - the delete request answering (any outcome) releases the hold: a deleted record is gone
 *     from the next pull, a refused one comes back with it. "Next" means a pull that STARTED after the
 *     answer ({@link beginPull}): one already in flight was answered before the delete and still lists
 *     the record, so a released id stays hidden from pulls until the first pull that began after it.
 *
 * Pure module (no React, no DOM) so it can be unit-tested with `node --test`.
 * Keys are the sync collection names ("leads", "tasks"...); unified-entry rows
 * use `unifiedEntriesData:<entryId>` (see {@link unifiedEntryKey}).
 */
type IdRecord = { id?: unknown };

const registry = new Map<string, Map<string, unknown>>();

/** Released holds: key -> id -> the release number, hidden from pulls that began before it. */
const released = new Map<string, Map<string, number>>();
let releaseSeq = 0;

/** Call when a pull STARTS and give the result to {@link withoutPendingDeletions} when its answer is applied. */
export const beginPull = (): number => releaseSeq;

const UE_PREFIX = "unifiedEntriesData:";

/** Registry key for the rows of one unified entry. */
export const unifiedEntryKey = (entryId: string): string => `${UE_PREFIX}${entryId}`;

/** The unified-entry id a registry key refers to, or null for a plain collection. */
export const parseUnifiedEntryKey = (key: string): string | null =>
  key.startsWith(UE_PREFIX) ? key.slice(UE_PREFIX.length) : null;

const idOf = (record: unknown): string | null => {
  const id = record && typeof record === "object" ? (record as IdRecord).id : null;
  return id == null ? null : String(id);
};

/** Hides these records from pulls until their deletion is confirmed or undone. */
export function markDeletionPending(key: string, records: ReadonlyArray<unknown>): void {
  let bucket = registry.get(key);
  for (const record of records) {
    const id = idOf(record);
    if (id == null) continue;
    if (!bucket) {
      bucket = new Map();
      registry.set(key, bucket);
    }
    bucket.set(id, record);
  }
}

const drop = (key: string, ids: Iterable<string | number>): void => {
  const bucket = registry.get(key);
  if (!bucket) return;
  for (const id of ids) bucket.delete(String(id));
  if (bucket.size === 0) registry.delete(key);
};

/**
 * The deletion is settled (confirmed, or refused and about to be pulled back): stop holding the records, except
 * against a pull that began before this moment (see the header).
 */
export function releaseDeletion(key: string, ids: Iterable<string | number>): void {
  const list = [...ids].map(String);
  drop(key, list);
  if (list.length === 0) return;
  const seq = ++releaseSeq;
  let bucket = released.get(key);
  if (!bucket) released.set(key, (bucket = new Map()));
  for (const id of list) bucket.set(id, seq);
}

/** The user pressed Undo: the deletion never happens. */
export function cancelDeletion(key: string, ids: Iterable<string | number>): void {
  drop(key, ids);
}

type RefusedListener = (key: string, ids: string[]) => void;
const refusedListeners = new Set<RefusedListener>();

/**
 * Tells whoever derives something from a deletion (the invoice ledger waits for its invoices to be gone) that the
 * server did NOT delete these records, or that the deletion failed: they stay, so the derived work must not run.
 * Returns the unsubscribe function.
 */
export function onDeletionRefused(listener: RefusedListener): () => void {
  refusedListeners.add(listener);
  return () => void refusedListeners.delete(listener);
}

export function notifyDeletionRefused(key: string, ids: Iterable<string | number>): void {
  const list = [...ids].map(String);
  if (list.length === 0) return;
  for (const listener of [...refusedListeners]) {
    try { listener(key, list); } catch { /* a listener never blocks the others */ }
  }
}

export function isDeletionPending(key: string, id: string | number): boolean {
  return registry.get(key)?.has(String(id)) ?? false;
}

/** Ids whose deletion is currently held back for one collection. */
export function pendingDeletionIds(key: string): ReadonlySet<string> {
  const bucket = registry.get(key);
  return bucket ? new Set(bucket.keys()) : EMPTY;
}

/** Snapshots of the records held back for one collection. */
export function pendingDeletionRecords(key: string): unknown[] {
  const bucket = registry.get(key);
  return bucket ? [...bucket.values()] : [];
}

export function hasPendingDeletions(): boolean {
  return registry.size > 0;
}

/** Test helper / logout: forget everything without committing or cancelling. */
export function clearPendingDeletions(): void {
  registry.clear();
  released.clear();
  releaseSeq = 0;
}

/** Ids hidden from a pull that started at `pullStart`: the pending ones and those released after it started. */
function hiddenFor(key: string, pullStart: number | undefined): ReadonlySet<string> {
  const bucket = released.get(key);
  if (bucket) {
    for (const [id, seq] of [...bucket]) if (pullStart === undefined || seq <= pullStart) bucket.delete(id);
    if (bucket.size === 0) released.delete(key);
  }
  const pending = pendingDeletionIds(key);
  const late = released.get(key);
  if (!late || late.size === 0) return pending;
  return new Set([...pending, ...late.keys()]);
}

const EMPTY: ReadonlySet<string> = new Set();

/**
 * A server pull for the poller. The server still holds the records the user just
 * deleted, so applying its answer as-is would resurrect them on screen for the
 * length of the undo window, and a pull in flight when the delete was answered would
 * do it again afterwards. `pullStart` is {@link beginPull} taken when this pull began.
 * Returns the same object when nothing is held.
 */
export function withoutPendingDeletions<T extends Record<string, any>>(data: T, pullStart?: number): T {
  if ((registry.size === 0 && released.size === 0) || !data || typeof data !== "object") return data;
  let out: Record<string, any> | null = null;
  const own = () => (out ??= { ...data });
  for (const key of new Set([...registry.keys(), ...released.keys()])) {
    if (key.startsWith(UE_PREFIX)) {
      const entryId = key.slice(UE_PREFIX.length);
      const rows = data.unifiedEntriesData?.[entryId];
      if (Array.isArray(rows)) {
        const hidden = hiddenFor(key, pullStart);
        const kept = rows.filter((r: unknown) => {
          const id = idOf(r);
          return id == null || !hidden.has(id);
        });
        if (kept.length !== rows.length) {
          const target = own();
          target.unifiedEntriesData = { ...(target.unifiedEntriesData ?? data.unifiedEntriesData), [entryId]: kept };
        }
      }
      continue;
    }
    const list = data[key];
    if (!Array.isArray(list)) continue;
    const hidden = hiddenFor(key, pullStart);
    const kept = list.filter((r: unknown) => {
      const id = idOf(r);
      return id == null || !hidden.has(id);
    });
    if (kept.length !== list.length) own()[key] = kept;
  }
  return (out ?? data) as T;
}
