import { test } from "node:test";
import assert from "node:assert/strict";
import { formatEstimateMinutes, parseEstimateMinutes } from "./taskEstimate.ts";

test("parseEstimateMinutes reads clock, unit and bare-hour shapes", () => {
  assert.equal(parseEstimateMinutes("1:30"), 90);
  assert.equal(parseEstimateMinutes("0:45"), 45);
  assert.equal(parseEstimateMinutes("1h 30m"), 90);
  assert.equal(parseEstimateMinutes("45m"), 45);
  assert.equal(parseEstimateMinutes("1,5h"), 90);
  assert.equal(parseEstimateMinutes("2"), 120);
  assert.equal(parseEstimateMinutes("40h"), 2400);
});

test("parseEstimateMinutes: empty or zero clears, garbage is undefined", () => {
  assert.equal(parseEstimateMinutes(""), null);
  assert.equal(parseEstimateMinutes("   "), null);
  assert.equal(parseEstimateMinutes("0"), null);
  assert.equal(parseEstimateMinutes("abc"), undefined);
  assert.equal(parseEstimateMinutes("1:75"), undefined);
});

test("formatEstimateMinutes round-trips with the parser", () => {
  assert.equal(formatEstimateMinutes(90), "1:30");
  assert.equal(formatEstimateMinutes(2400), "40:00");
  assert.equal(formatEstimateMinutes(null), "");
  assert.equal(parseEstimateMinutes(formatEstimateMinutes(135)), 135);
});
