import { runDeleteNow } from "./undoable.ts";
import { reinsertAt, removeByIds } from "./undoableList.ts";
import { deleteFailedMessage, type Lang } from "./undoMessages.ts";

type Id = string | number;

/**
 * Deletes one record of a sync collection right away, for flows that ask for confirmation themselves (a
 * `window.confirm`) or have none: it leaves the list now and the server is asked at once
 * (api/record_delete.php). If the server refuses, the record is put back at its place and the usual "could
 * not be deleted" toast says so. A save never deletes (docs/SYNC-SAFETY.md, phase 4), so a bare
 * `setList(filter)` would only hide the record until the next pull.
 */
export function deleteListRecordNow<T extends { id?: Id | null }>(opts: {
  /** Sync collection key: "tickets", "supportContracts"… */
  collection: string;
  /** The full list the record sits in, for its place. */
  all: ReadonlyArray<T>;
  target: T;
  setRecords: (updater: (prev: T[]) => T[]) => void;
  lang: Lang;
  /** Runs right after the record left the list (close a detail pane…). */
  onApplied?: () => void;
  failureMessage?: string;
}): void {
  const id = String(opts.target.id);
  const { removed } = removeByIds(opts.all, [id], (r) => r.id);
  runDeleteNow({
    deletions: [{ key: opts.collection, records: [opts.target] }],
    apply: () => {
      opts.setRecords((prev) => prev.filter((r) => String(r.id) !== id));
      opts.onApplied?.();
    },
    revert: () => opts.setRecords((prev) => reinsertAt(prev, removed, (r) => r.id)),
    failureMessage: opts.failureMessage ?? deleteFailedMessage(opts.lang),
    lang: opts.lang,
  });
}
