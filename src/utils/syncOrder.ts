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

/**
 * Waits for every tracked action and for the queue behind it (the saves they trigger), until none is left, or
 * until `maxWaitMs` has passed: a request that hangs must not hold logout (and the person) forever. The writes
 * themselves are bounded by {@link fetchWithTimeout}; this is the second bound, for what logout waits for.
 */
export async function whenWritesSettled(maxWaitMs: number = LOGOUT_WAIT_MS): Promise<void> {
  const drain = async () => {
    for (let round = 0; round < 10; round++) {
      await Promise.allSettled([...settling]);
      await tail;
      if (settling.size === 0) return;
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gaveUp = new Promise<void>((resolve) => { timer = setTimeout(resolve, maxWaitMs); });
  try {
    await Promise.race([drain(), gaveUp]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A request of the lane that gets no answer must end by itself, or it holds every save, every delete and logout
 * behind it. A slow big install answers a save in ~15 s (syncDiff.ts), so 60 s is a connection that is gone, not a
 * slow one; a delete chunk (up to 200 records, each with its recycle-bin snapshot) gets 45 s. Hitting the limit
 * is a network failure whose outcome is unknown: the tab keeps what it was sending and retries.
 */
export const SYNC_WRITE_TIMEOUT_MS = 60_000;
export const DELETE_REQUEST_TIMEOUT_MS = 45_000;
/** How long logout waits for the writes still in the lane. */
export const LOGOUT_WAIT_MS = 20_000;

/** `fetch` that aborts (rejects) after `timeoutMs`, body included. A page that is closing passes `timeoutMs = 0`: no signal. */
export function fetchWithTimeout<R>(
  doFetch: (input: string, init?: RequestInit) => Promise<R>,
  input: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<R> {
  return doFetch(input, timeoutMs > 0 ? { ...init, signal: AbortSignal.timeout(timeoutMs) } : init);
}

/**
 * Whether this page is really going away (`pagehide`), as opposed to merely hidden (another browser tab, a locked
 * screen): only a closing page may skip the lane. App.tsx sets it from its `pagehide` handler BEFORE it commits the
 * pending Undo windows, and clears it when the page is shown again. `visibilityState` cannot tell the two apart:
 * browsers differ in whether it flips before or after `pagehide`.
 */
let closing = false;
const closingHooks = new Set<() => void>();

export const isPageClosing = (): boolean => closing;

/**
 * Registers work that is waiting in the lane and must leave now if the page closes before its turn comes (a delete
 * committed while a save is in flight). Returns the unregister function.
 */
export function onPageClosing(hook: () => void): () => void {
  closingHooks.add(hook);
  return () => void closingHooks.delete(hook);
}

export function setPageClosing(value: boolean): void {
  closing = value;
  if (!value) return;
  const hooks = [...closingHooks];
  closingHooks.clear();
  for (const hook of hooks) {
    try { hook(); } catch { /* the work reports its own failure */ }
  }
}
