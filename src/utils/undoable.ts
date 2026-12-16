/**
 * Call-site helpers for "hold to confirm, then Undo".
 *
 * Three strategies (see docs/HOLD-TO-CONFIRM-INVENTORY.md):
 *
 *  A  archive           — flip fields now, Undo writes the snapshot back.
 *  B  explicit delete    — drop the record from state now; when the undo window closes
 *                          api/record_delete.php is asked to delete it (recordDeleteApi.ts).
 *                          A save never deletes (docs/SYNC-SAFETY.md, phase 4).
 *  C  direct endpoint   — hide the item now; call the endpoint only on commit.
 *
 * All three share {@link runUndoable}: apply immediately, show one Undo toast,
 * and settle exactly once.
 */
import { cancelDeletion, markDeletionPending, releaseDeletion } from "./pendingDeletions.ts";
import { deleteItemsFor, isGone, requestRecordDeletes } from "./recordDeleteApi.ts";

export interface DeletionGroup {
  /** Sync collection key ("leads", "tasks"…) or `unifiedEntryKey(id)`. */
  key: string;
  /** Snapshots of the records being removed. */
  records: ReadonlyArray<unknown>;
}

export interface UndoableOptions {
  /** Toast text, e.g. `Task "Calculation" deleted`. */
  message: string;
  undoLabel: string;
  /** Performs the action through the normal setters, so the UI updates at once. */
  apply: () => void;
  /** Puts every slice that `apply` changed back as it was. */
  revert: () => void;
  /** Strategy B: records the server is asked to delete on commit (and that pulls hide until then). */
  deletions?: ReadonlyArray<DeletionGroup>;
  /**
   * Strategy C: the deferred direct call. Runs once, on commit, before the held
   * sync deletions are released. If it throws or rejects the action is rolled
   * back (`revert`) and the failure is shown in an error toast.
   */
  onCommit?: () => void | Promise<void>;
  /** Headline of the error toast when the deferred call, or the delete request, fails. */
  failureMessage?: string;
  durationMs?: number;
}

const idsOf = (records: ReadonlyArray<unknown>): string[] =>
  records
    .map((r) => (r && typeof r === "object" ? (r as { id?: unknown }).id : null))
    .filter((id): id is string | number => id != null)
    .map(String);

export function requestSyncFlush(): void {
  if (typeof window !== "undefined") window.ccrmFlushSync?.();
}

/** Pull from the server (App.tsx listens), twice: a pull right after a push is skipped. */
function requestPull(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("ccrm:reload-data"));
  const again = setTimeout(() => {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("ccrm:reload-data"));
  }, 5000) as unknown as { unref?: () => void };
  again.unref?.(); // never keeps a test process (or Node) waiting
}

/**
 * Asks the server to delete the held records. Resolves when every one is gone; throws when none is
 * (the caller rolls the whole action back). When only some are refused the rest stay deleted: the
 * refused ones come back with the next pull, and the person is told.
 */
async function deleteOnServer(deletions: ReadonlyArray<DeletionGroup>, failureMessage?: string): Promise<void> {
  const items = deleteItemsFor(deletions);
  if (items.length === 0) return;
  const outcomes = await requestRecordDeletes(items);
  const bad = outcomes.filter((o) => !isGone(o));
  if (bad.length === 0) return;
  if (bad.length === outcomes.length) throw new Error(bad[0].message ?? "");
  for (const group of deletions) releaseDeletion(group.key, group.records.map((r) => String((r as { id?: unknown })?.id)));
  const text = [failureMessage, bad[0].message].filter(Boolean).join(" \u2014 ");
  if (text) window.showToast?.(text, "error");
  requestPull();
}

type Settle = Pick<UndoableOptions, "deletions" | "revert" | "onCommit" | "failureMessage">;

/** The action is final: run the deferred call, then ask the server to delete what is held. */
function settle(options: Settle): void {
  const deletions = options.deletions ?? [];
  const finish = () => {
    for (const group of deletions) releaseDeletion(group.key, idsOf(group.records));
    if (deletions.length) requestSyncFlush();
  };
  // The deferred call failed: the item is still on the server, so put it back and say why.
  const fail = (err: unknown) => {
    options.revert();
    for (const group of deletions) cancelDeletion(group.key, idsOf(group.records));
    const reason = err instanceof Error && err.message ? err.message : "";
    const text = [options.failureMessage, reason].filter(Boolean).join(" \u2014 ");
    if (text) window.showToast?.(text, "error");
    if (deletions.length) requestPull();
  };
  let pending: void | Promise<void>;
  try {
    pending = options.onCommit?.();
  } catch (err) {
    fail(err);
    return;
  }
  const hasItems = deleteItemsFor(deletions).length > 0;
  if (!hasItems && !(pending && typeof (pending as Promise<void>).then === "function")) {
    finish();
    return;
  }
  Promise.resolve(pending)
    .then(() => (hasItems ? deleteOnServer(deletions, options.failureMessage) : undefined))
    .then(finish, fail);
}

export function runUndoable(options: UndoableOptions): void {
  const { deletions = [] } = options;
  // Mark before applying: the record is gone from state at once, and a pull that lands before the
  // delete request must not bring it back on screen.
  for (const group of deletions) markDeletionPending(group.key, group.records);
  options.apply();

  const show = typeof window !== "undefined" ? window.showUndoToast : undefined;

  const handlers = {
    onUndo: () => {
      options.revert();
      // Cancel after the restored state has been rendered: a push that was
      // already queued reads the state refs, and must not see the record gone
      // with its hold already lifted.
      setTimeout(() => {
        for (const group of deletions) cancelDeletion(group.key, idsOf(group.records));
      }, 0);
    },
    onCommit: () => settle(options),
  };

  if (typeof show !== "function") {
    // No toast host (tests, early boot): there is nobody to press Undo, so the
    // action is final straight away rather than stuck pending forever.
    handlers.onCommit();
    return;
  }
  show({
    message: options.message,
    undoLabel: options.undoLabel,
    durationMs: options.durationMs,
    ...handlers,
  });
}

/**
 * A deletion with no Undo window (a contact removed from a company): the record leaves the screen now and
 * the server is asked right away. If the server refuses all of it, `revert` puts the record back and an
 * error toast says why.
 */
export function runDeleteNow(options: {
  deletions: ReadonlyArray<DeletionGroup>;
  apply: () => void;
  revert: () => void;
  failureMessage?: string;
}): void {
  for (const group of options.deletions) markDeletionPending(group.key, group.records);
  options.apply();
  settle(options);
}
