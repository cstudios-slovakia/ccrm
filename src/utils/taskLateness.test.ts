import assert from "node:assert/strict";
import test from "node:test";
import { formatLateness, minutesLate } from "./taskLateness.ts";

test("finished before the deadline time, or by 23:59 without one: on time", () => {
  assert.equal(minutesLate("2026-12-08", "2026-12-08 15:59", "16:00"), null);
  assert.equal(minutesLate("2026-12-08", "2026-12-08 16:00", "16:00"), null);
  assert.equal(minutesLate("2026-12-08", "2026-12-08 23:59"), null);
  assert.equal(minutesLate("2026-12-08", "2026-12-07 09:00", "10:00"), null);
});

test("the reported case: due 16:00, done 16:13 is 13 minutes late, not a day", () => {
  assert.equal(minutesLate("2026-12-08", "2026-12-08 16:13", "16:00"), 13);
  assert.equal(formatLateness(13), "13 min");
});

test("just after midnight is minutes late, not a day", () => {
  assert.equal(minutesLate("2026-12-08", "2026-12-09 00:10"), 11);
});

test("hours, then whole days that actually passed", () => {
  assert.equal(formatLateness(59), "59 min");
  assert.equal(formatLateness(60), "1 h");
  assert.equal(formatLateness(24 * 60 - 1), "23 h");
  assert.equal(formatLateness(24 * 60), "1 d");
  assert.equal(formatLateness(25 * 60), "1 d");
  assert.equal(minutesLate("2026-12-08", "2026-12-11 12:00", "12:00"), 3 * 24 * 60);
});

test("missing or unparsable input is not late", () => {
  assert.equal(minutesLate("", "2026-12-08 16:13"), null);
  assert.equal(minutesLate("2026-12-08", undefined), null);
  assert.equal(minutesLate("not a date", "2026-12-08 16:13"), null);
});
