import assert from "node:assert/strict";
import test from "node:test";
import { calendarRowCount, initialRangeView, isoWeekNumber, shiftMonth } from "./rangeCalendarMath.ts";

test("shiftMonth crosses years in both directions", () => {
  assert.deepEqual(shiftMonth(2026, 11, 1), { year: 2027, month: 0 });
  assert.deepEqual(shiftMonth(2026, 0, -1), { year: 2025, month: 11 });
  assert.deepEqual(shiftMonth(2026, 5, -30), { year: 2023, month: 11 });
  assert.deepEqual(shiftMonth(2026, 5, 0), { year: 2026, month: 5 });
});

test("calendarRowCount covers months that need 4, 5 and 6 rows", () => {
  assert.equal(calendarRowCount(2021, 1), 4); // February 2021 starts on Monday, 28 days
  assert.equal(calendarRowCount(2026, 11), 5); // December 2026
  assert.equal(calendarRowCount(2026, 7), 6); // August 2026 starts on Saturday, 31 days
  assert.equal(calendarRowCount(2026, 2), 6); // March 2026 starts on Sunday
});

test("isoWeekNumber follows ISO 8601", () => {
  assert.equal(isoWeekNumber(new Date(2026, 11, 28)), 53);
  assert.equal(isoWeekNumber(new Date(2027, 0, 3)), 53); // Sunday still in week 53 of 2026
  assert.equal(isoWeekNumber(new Date(2027, 0, 4)), 1);
  assert.equal(isoWeekNumber(new Date(2024, 11, 30)), 1); // belongs to 2025's week 1
  assert.equal(isoWeekNumber(new Date(2026, 11, 1)), 49);
});

test("initialRangeView opens on the range's start, else its end, else the current month", () => {
  const now = new Date(2026, 11, 15);
  assert.deepEqual(initialRangeView(new Date(2026, 9, 1), new Date(2026, 9, 31), now), { year: 2026, month: 9 });
  assert.deepEqual(initialRangeView(null, new Date(2026, 2, 5), now), { year: 2026, month: 2 });
  assert.deepEqual(initialRangeView(new Date(2025, 11, 31), null, now), { year: 2025, month: 11 });
  assert.deepEqual(initialRangeView(null, null, now), { year: 2026, month: 11 });
});
