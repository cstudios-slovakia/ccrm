import test from "node:test";
import assert from "node:assert/strict";
import { MAX_RUNNING_START_BACK_MS, localInstantMs, runningStartProblem, shiftedStartMs, startChanged } from "./runningStart.ts";

const now = Date.UTC(2026, 11, 2, 12, 0, 0);
const minute = 60_000;

test("a start earlier today is fine", () => {
  assert.equal(runningStartProblem(now - 90 * minute, now), null);
  assert.equal(runningStartProblem(now, now), null);
});

test("a start in the future is refused, a few seconds of clock drift are not", () => {
  assert.equal(runningStartProblem(now + 30_000, now), null);
  assert.equal(runningStartProblem(now + 5 * minute, now), "start_in_future");
});

test("a start more than 24 hours back is refused, exactly 24 hours is not", () => {
  assert.equal(runningStartProblem(now - MAX_RUNNING_START_BACK_MS, now), null);
  assert.equal(runningStartProblem(now - MAX_RUNNING_START_BACK_MS - 1000, now), "start_too_old");
});

test("an unparseable instant is a bad time", () => {
  assert.equal(runningStartProblem(Number.NaN, now), "bad_time");
});

test("localInstantMs reads a local date and time, and rejects anything else", () => {
  const ms = localInstantMs("2026-12-02", "09:05");
  const d = new Date(ms);
  assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()], [2026, 11, 2, 9, 5, 0]);
  assert.ok(Number.isNaN(localInstantMs("", "09:05")));
  assert.ok(Number.isNaN(localInstantMs("2026-12-02", "")));
  assert.ok(Number.isNaN(localInstantMs("02.12.2026", "09:05")));
});

test("quick shifts go earlier and stop at now", () => {
  assert.equal(shiftedStartMs(now - 10 * minute, 15, now), now - 25 * minute);
  assert.equal(shiftedStartMs(now + 5 * minute, 0, now), now);
});

test("the form saves nothing when the start is unchanged to the minute", () => {
  const started = new Date(now - 42 * minute - 17_000).toISOString();
  const sameMinute = Math.floor((now - 42 * minute - 17_000) / minute) * minute;
  assert.equal(startChanged(started, sameMinute), false);
  assert.equal(startChanged(started, sameMinute - minute), true);
  assert.equal(startChanged(null, sameMinute), true);
});
