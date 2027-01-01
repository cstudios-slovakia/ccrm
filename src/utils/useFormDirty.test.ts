import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateDirtySnapshot, type DirtyTrackerState } from "./useFormDirty.ts";

const empty: DirtyTrackerState = { sessionKey: null, baseline: null };

test("evaluateDirtySnapshot stays clean when inactive", () => {
  const r1 = evaluateDirtySnapshot(empty, null, '{"a":1}');
  assert.equal(r1.isDirty, false);
  assert.deepEqual(r1.next, { sessionKey: null, baseline: null });

  const r2 = evaluateDirtySnapshot(r1.next, undefined, '{"a":2}');
  assert.equal(r2.isDirty, false);
  assert.deepEqual(r2.next, { sessionKey: null, baseline: null });
});

test("evaluateDirtySnapshot captures baseline cleanly on session start", () => {
  const start = evaluateDirtySnapshot(empty, "lead-1", '{"name":"Acme"}');
  assert.equal(start.isDirty, false);
  assert.deepEqual(start.next, { sessionKey: "lead-1", baseline: '{"name":"Acme"}' });
});

test("evaluateDirtySnapshot marks dirty on mutation and clean on revert", () => {
  const start = evaluateDirtySnapshot(empty, "lead-1", '{"name":"Acme"}');
  const changed = evaluateDirtySnapshot(start.next, "lead-1", '{"name":"Acme Corp"}');
  assert.equal(changed.isDirty, true);
  assert.equal(changed.next.baseline, '{"name":"Acme"}');

  const reverted = evaluateDirtySnapshot(changed.next, "lead-1", '{"name":"Acme"}');
  assert.equal(reverted.isDirty, false);
});

test("evaluateDirtySnapshot resets baseline cleanly when switching records", () => {
  const start = evaluateDirtySnapshot(empty, "lead-1", '{"name":"Acme"}');
  const changed = evaluateDirtySnapshot(start.next, "lead-1", '{"name":"Acme Corp"}');
  assert.equal(changed.isDirty, true);

  const switched = evaluateDirtySnapshot(changed.next, "lead-2", '{"name":"Beta"}');
  assert.equal(switched.isDirty, false);
  assert.deepEqual(switched.next, { sessionKey: "lead-2", baseline: '{"name":"Beta"}' });
});

test("evaluateDirtySnapshot clears state when exiting edit mode", () => {
  const start = evaluateDirtySnapshot(empty, "lead-1", '{"name":"Acme"}');
  const changed = evaluateDirtySnapshot(start.next, "lead-1", '{"name":"Acme Corp"}');
  assert.equal(changed.isDirty, true);

  const exited = evaluateDirtySnapshot(changed.next, null, "");
  assert.equal(exited.isDirty, false);
  assert.deepEqual(exited.next, { sessionKey: null, baseline: null });
});
