import assert from "node:assert/strict";
import test from "node:test";
import { runInSyncOrder, syncTail, trackSettling, whenWritesSettled } from "./syncOrder.ts";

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
