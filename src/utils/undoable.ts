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
import { cancelDeletion, markDeletionPending, notifyDeletionRefused, releaseDeletion } from "./pendingDeletions.ts";
import { deleteItemsFor, deletionProblem, isGone, isKept, requestRecordDeletes, type DeleteItem } from "./recordDeleteApi.ts";
import { isPageClosing, onPageClosing, runInSyncOrder, trackSettling } from "./syncOrder.ts";
import { asLang, deleteRefusalMessage, type Lang } from "./undoMessages.ts";

export interface DeletionGroup {
  /** Sync collection key ("leads", "tasks"…) or `unifiedEntryKey(id)`. */
  key: string;
  /** Snapshots of the records being removed. */
  records: ReadonlyArray<unknown>;
  /** Ledger entries of invoices: the server keeps one that was settled meanwhile (see recordDeleteApi.ts). */
  onlyIfUnsettled?: boolean;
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
  /** Language of the refusal reasons the server gives (default: Slovak, the app's default). */
  lang?: Lang;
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
async function deleteOnServer(
  items: ReadonlyArray<DeleteItem>,
  deletions: ReadonlyArray<DeletionGroup>,
  failureMessage: string | undefined,
  lang: Lang,
): Promise<void> {
  const outcomes = await requestRecordDeletes(items);
  // `kept`: the server left a record alone on purpose (an invoice's ledger entry that was settled meanwhile). It
  // is no failure and needs no toast; the pull brings the server's copy back.
  if (outcomes.some(isKept)) requestPull();
  const bad = outcomes.filter((o) => !isGone(o) && !isKept(o));
  if (bad.length === 0) return;
  const reason = deleteRefusalMessage(lang, bad[0].code, bad[0].message);
  // The records that stay: whoever waited for their deletion (the invoice ledger) must not act on it.
  const stays = new Set(bad.map((o) => `${o.item.entity}\u0000${o.item.id}`));
  for (const group of deletions) {
    notifyDeletionRefused(group.key, deleteItemsFor([group]).filter((i) => stays.has(`${i.entity}\u0000${i.id}`)).map((i) => i.id));
  }
  if (bad.length === outcomes.length) throw new Error(reason);
  for (const group of deletions) releaseDeletion(group.key, group.records.map((r) => String((r as { id?: unknown })?.id)));
  const text = [failureMessage, reason].filter(Boolean).join(" \u2014 ");
  if (text) window.showToast?.(text, "error");
  requestPull();
}

type Settle = Pick<UndoableOptions, "deletions" | "revert" | "onCommit" | "failureMessage" | "lang">;

const isThenable = (value: unknown): value is Promise<void> =>
  Boolean(value) && typeof (value as Promise<void>).then === "function";

/**
 * The action is final: run the deferred call, then ask the server to delete what is held.
 *
 * Deletions go through the tab's one ordered lane (syncOrder.ts): the request leaves after every save
 * already queued has finished, and saves queued later wait for it, so a save in flight cannot put the
 * record back after the delete answered, and logout (which waits for the lane) cannot cut it off. A tab
 * that is closing does not wait: the request goes out at once with keepalive.
 */
function settle(options: Settle): void {
  const deletions = options.deletions ?? [];
  const lang = options.lang ?? asLang(undefined);
  const finish = () => {
    for (const group of deletions) releaseDeletion(group.key, idsOf(group.records));
    if (deletions.length) requestSyncFlush();
  };
  // The deferred call failed: the item is still on the server, so put it back and say why.
  const fail = (err: unknown) => {
    options.revert();
    for (const group of deletions) cancelDeletion(group.key, idsOf(group.records));
    const reason = err instanceof Error && err.message ? err.message : "";
    for (const group of deletions) notifyDeletionRefused(group.key, idsOf(group.records));
    const text = [options.failureMessage, reason].filter(Boolean).join(" \u2014 ");
    if (text) window.showToast?.(text, "error");
    if (deletions.length) requestPull();
  };
  // Records that produce no request (an unmapped collection, a record without an id) are not "deleted
  // without a request": the action fails, nothing leaves the screen for good, and the console names why.
  const problem = deletionProblem(deletions);
  if (problem) {
    console.error(`[ccrm] deletion not sent: ${problem}`);
    fail(new Error(""));
    return;
  }
  const items = deleteItemsFor(deletions);
  if (deletions.length === 0) {
    let pending: void | Promise<void>;
    try {
      pending = options.onCommit?.();
    } catch (err) {
      fail(err);
      return;
    }
    if (!isThenable(pending)) {
      finish();
      return;
    }
    trackSettling(Promise.resolve(pending).then(finish, fail));
    return;
  }
  if (!options.onCommit && items.length === 0) {
    finish(); // only collections the database removes by itself (stock rows of a deleted item)
    return;
  }
  const task = async () => {
    await options.onCommit?.();
    if (items.length) await deleteOnServer(items, deletions, options.failureMessage, lang);
  };
  trackSettling(runDeleteInOrder(task).then(finish, fail));
}

/**
 * Runs a delete in the lane, behind the saves already queued. Only a page that is CLOSING skips the wait (a page
 * that is merely hidden, another browser tab, still has time, and an unordered delete is the race the lane exists
 * to close). A closing page cannot wait for its turn: a delete committed before `pagehide` and still queued starts
 * the moment the page closes (App.tsx sets the flag first, then commits the pending Undo windows), and the lane then
 * finds it already running.
 */
function runDeleteInOrder<T>(task: () => Promise<T>): Promise<T> {
  if (isPageClosing()) return task();
  let started: Promise<T> | null = null;
  const start = () => (started ??= task());
  const stop = onPageClosing(() => void start());
  return runInSyncOrder(start).finally(stop);
}

/** A deletion that cannot be sent is refused up front: nothing leaves the screen, the person is told. */
function refuseUnsendable(deletions: ReadonlyArray<DeletionGroup>, failureMessage?: string): boolean {
  const problem = deletionProblem(deletions);
  if (!problem) return false;
  console.error(`[ccrm] deletion not sent: ${problem}`);
  if (failureMessage && typeof window !== "undefined") window.showToast?.(failureMessage, "error");
  return true;
}

export function runUndoable(options: UndoableOptions): void {
  const { deletions = [] } = options;
  if (refuseUnsendable(deletions, options.failureMessage)) return;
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
  lang?: Lang;
}): void {
  if (refuseUnsendable(options.deletions, options.failureMessage)) return;
  for (const group of options.deletions) markDeletionPending(group.key, group.records);
  options.apply();
  settle(options);
}
