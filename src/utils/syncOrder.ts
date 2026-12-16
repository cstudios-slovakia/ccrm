/**
 * One ordered lane for everything this tab writes to the server (docs/SYNC-SAFETY.md, phase 4).
 *
 * A save and a delete request are different endpoints, so without an order they race: a delete that
 * answers `not_found` while an in-flight save then upserts the record brings it back; a delete sent
 * after logout is a 401 and the record returns after the next login. Everything that writes goes
 * through {@link runInSyncOrder}: saves (App.tsx pushStateToServer) and the delete requests of
 * undoable.ts. Each task starts when the one before it has finished, whatever its outcome.
 * {@link whenWritesSettled} is what logout waits for.
 *
 * Pure of React and the DOM, so it is unit-tested with `node --test`.
 */
let tail: Promise<void> = Promise.resolve();
const settling = new Set<Promise<unknown>>();

/** Runs `task` after every task queued before it has finished; a failure of one never blocks the next. */
export function runInSyncOrder<T>(task: () => Promise<T> | T): Promise<T> {
  const run = tail.then(task, task) as Promise<T>;
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Resolves when everything queued so far has finished. */
export const syncTail = (): Promise<void> => tail;

/**
 * Registers an action that is final but not yet answered (a delete whose Undo window closed): logout waits
 * for it. Registered synchronously by the caller, before the first await, so `whenWritesSettled` cannot miss it.
 */
export function trackSettling<T>(promise: Promise<T>): Promise<T> {
  settling.add(promise);
  const done = () => void settling.delete(promise);
  promise.then(done, done);
  return promise;
}

/** Waits for every tracked action and for the queue behind it (the saves they trigger), until none is left. */
export async function whenWritesSettled(): Promise<void> {
  for (let round = 0; round < 10; round++) {
    await Promise.allSettled([...settling]);
    await tail;
    if (settling.size === 0) return;
  }
}
