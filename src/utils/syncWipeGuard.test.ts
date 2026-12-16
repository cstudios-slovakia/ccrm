// The client side of the 2026-12-15 incident guards: a tab pushing from empty or
// half-loaded state must not name every record deleted, a deliberate bulk delete
// still goes out, and a body replayed after a reload carries no deletions.
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { baselineOf, diffRecords, isLikelyWipe } from "./syncDiff.ts";
import {
  clearPendingDeletions,
  confirmedDeletionIds,
  forgetConfirmedDeletions,
  markDeletionPending,
  releaseDeletion,
} from "./pendingDeletions.ts";
import { replayableBody } from "../hooks/usePendingPushReplay.ts";

const records = (n: number, prefix = "ld") =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}`, name: `Record ${i}` }));

beforeEach(() => clearPendingDeletions());

test("an empty local copy against a full baseline is a wipe (the incident)", () => {
  const baseline = baselineOf(records(572));
  const { deletedIds } = diffRecords([], baseline);
  assert.equal(deletedIds.length, 572);
  assert.equal(isLikelyWipe(baseline, deletedIds), true);
});

test("every record of a small collection going at once is a wipe", () => {
  const baseline = baselineOf(records(5, "u"));
  const { deletedIds } = diffRecords([], baseline);
  assert.equal(isLikelyWipe(baseline, deletedIds), true);
});

test("nearly all of a big collection going at once is a wipe", () => {
  const all = records(100);
  const baseline = baselineOf(all);
  const { deletedIds } = diffRecords(all.slice(0, 5), baseline);
  assert.equal(deletedIds.length, 95);
  assert.equal(isLikelyWipe(baseline, deletedIds), true);
});

test("ordinary deletions are not a wipe", () => {
  const all = records(100);
  const baseline = baselineOf(all);
  assert.equal(isLikelyWipe(baseline, diffRecords(all.slice(1), baseline).deletedIds), false);
  assert.equal(isLikelyWipe(baseline, diffRecords(all.slice(50), baseline).deletedIds), false);
});

test("deleting the only one or two records of a collection is not a wipe", () => {
  for (const n of [1, 2]) {
    const baseline = baselineOf(records(n));
    assert.equal(isLikelyWipe(baseline, diffRecords([], baseline).deletedIds), false, `${n} records`);
  }
});

test("no baseline (nothing confirmed with the server yet) is never a wipe", () => {
  assert.equal(isLikelyWipe(undefined, []), false);
  assert.equal(isLikelyWipe(new Map(), []), false);
});

test("a deliberate bulk delete released by the undo window still goes out", () => {
  const all = records(30);
  const baseline = baselineOf(all);
  markDeletionPending("leads", all);
  releaseDeletion("leads", all.map((r) => r.id));
  const { deletedIds } = diffRecords([], baseline);
  assert.equal(isLikelyWipe(baseline, deletedIds, confirmedDeletionIds("leads")), false);
});

test("deliberate deletions do not cover records nobody deleted", () => {
  const all = records(30);
  const baseline = baselineOf(all);
  releaseDeletion("leads", ["ld-0"]);
  const { deletedIds } = diffRecords([], baseline);
  assert.equal(isLikelyWipe(baseline, deletedIds, confirmedDeletionIds("leads")), true);
});

test("confirmed deletions are forgotten once the server has them", () => {
  releaseDeletion("leads", ["ld-1", "ld-2"]);
  forgetConfirmedDeletions("leads", ["ld-1"]);
  assert.deepEqual([...confirmedDeletionIds("leads")], ["ld-2"]);
  forgetConfirmedDeletions("leads", ["ld-2"]);
  assert.equal(confirmedDeletionIds("leads").size, 0);
});

test("a body replayed after a reload keeps its edits and drops its deletions", () => {
  const body = JSON.stringify({ syncProtocol: 2, leads: [{ id: "ld-1" }], deleted: { leads: ["ld-2"], users: ["u-1"] } });
  const replayed = JSON.parse(replayableBody(body) as string);
  assert.deepEqual(replayed.leads, [{ id: "ld-1" }]);
  assert.equal(replayed.deleted, undefined);
  assert.equal(replayed.syncProtocol, 2);
});

test("an unreadable replay body is not sent", () => {
  assert.equal(replayableBody("{not json"), null);
  assert.equal(replayableBody("[1,2]"), null);
  assert.equal(replayableBody("null"), null);
});
