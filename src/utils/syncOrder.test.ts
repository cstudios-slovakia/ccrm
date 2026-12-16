import assert from "node:assert/strict";
import test from "node:test";
import { fetchWithTimeout, isPageClosing, onPageClosing, runInSyncOrder, setPageClosing, syncTail, trackSettling, whenWritesSettled } from "./syncOrder.ts";

const gate = () => {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
};

test("tasks run one after the other, in the order they were queued, even when an earlier one is slow", async () => {
  const log: string[] = [];
  const slow = gate();
  const a = runInSyncOrder(async () => { log.push("save:start"); await slow.promise; log.push("save:end"); });
  const b = runInSyncOrder(async () => { log.push("delete"); });
  const c = runInSyncOrder(async () => { log.push("save 2"); });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(log, ["save:start"], "the delete waits for the save in flight");
  slow.open();
  await Promise.all([a, b, c]);
  assert.deepEqual(log, ["save:start", "save:end", "delete", "save 2"]);
});

test("a task that throws does not block the next one, and its own caller sees the error", async () => {
  const failing = runInSyncOrder(async () => { throw new Error("boom"); });
  const next = runInSyncOrder(() => "ran");
  await assert.rejects(failing, /boom/);
  assert.equal(await next, "ran");
  await syncTail();
});

test("whenWritesSettled waits for a tracked action registered before its first await, and for the queue behind it", async () => {
  const log: string[] = [];
  const slow = gate();
  const action = trackSettling(runInSyncOrder(async () => { await slow.promise; log.push("delete answered"); }).then(() => {
    // what finish() does: the save that follows the delete is queued from inside the settle
    void runInSyncOrder(async () => { log.push("follow-up save"); });
  }));
  let logoutAt = -1;
  const waiting = whenWritesSettled().then(() => { logoutAt = log.length; });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(logoutAt, -1, "logout is still waiting");
  slow.open();
  await Promise.all([action, waiting]);
  assert.deepEqual(log, ["delete answered", "follow-up save"]);
  assert.equal(logoutAt, 2, "logout ran after the delete and the save behind it");
});

test("logout does not wait forever for a request that never answers", async () => {
  const hung = trackSettling(new Promise<void>(() => {}));
  void hung;
  const began = Date.now();
  await whenWritesSettled(60);
  assert.ok(Date.now() - began < 1000, "gave up after its bound");
});

test("a request with no answer is aborted after its timeout and the lane moves on", async () => {
  const hungFetch = (_input: string, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted"))));
  const log: string[] = [];
  const hung = runInSyncOrder(async () => {
    try {
      await fetchWithTimeout(hungFetch, "/sync.php", { method: "POST" }, 30);
    } catch {
      log.push("hung push ended");
    }
  });
  const next = runInSyncOrder(async () => { log.push("next save"); });
  await Promise.all([hung, next]);
  assert.deepEqual(log, ["hung push ended", "next save"]);
});

test("a closing page sends no signal: it cannot wait for a timeout", async () => {
  let seen: RequestInit | undefined;
  await fetchWithTimeout(async (_u, init) => { seen = init; return "ok"; }, "/x", { keepalive: true }, 0);
  assert.equal(seen?.signal, undefined);
  assert.equal(seen?.keepalive, true);
});

test("setPageClosing starts the work that waits in the lane, once, and sets the flag first", () => {
  const seen: boolean[] = [];
  const off = onPageClosing(() => { seen.push(isPageClosing()); });
  const never = onPageClosing(() => { throw new Error("unregistered hook must not run"); });
  never();
  setPageClosing(true);
  setPageClosing(true);
  assert.deepEqual(seen, [true]);
  setPageClosing(false);
  assert.equal(isPageClosing(), false);
  off();
});
