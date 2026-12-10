import { test } from "node:test";
import assert from "node:assert/strict";
import { claimLongRunningToast, longRunningStep, longWarnHours } from "./longRunningTimer.ts";

const H = 3_600_000;
const start = "2026-12-10T08:00:00.000Z";
const at = (hours: number) => Date.parse(start) + hours * H;

test("longWarnHours: old data defaults to 10, null or nonsense is off, clamped to 48", () => {
  assert.equal(longWarnHours(undefined), 10);
  assert.equal(longWarnHours(null), null);
  assert.equal(longWarnHours(0), null);
  assert.equal(longWarnHours(8.7), 8);
  assert.equal(longWarnHours(99), 48);
});

test("longRunningStep: 0 before the first step, then every multiple", () => {
  assert.equal(longRunningStep(start, at(9.99), 10), 0);
  assert.equal(longRunningStep(start, at(10), 10), 10);
  assert.equal(longRunningStep(start, at(19.5), 10), 10);
  assert.equal(longRunningStep(start, at(20), 10), 20);
  assert.equal(longRunningStep(start, at(30), null), 0);
  assert.equal(longRunningStep(null, at(30), 10), 0);
  assert.equal(longRunningStep("not a date", at(30), 10), 0);
});

test("claimLongRunningToast: once per item and step", () => {
  const map = new Map<string, string>();
  const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
  assert.equal(claimLongRunningToast("te-1", 10, store), true);
  assert.equal(claimLongRunningToast("te-1", 10, store), false);
  assert.equal(claimLongRunningToast("te-1", 20, store), true);
  assert.equal(claimLongRunningToast("te-2", 10, store), true);
  assert.equal(claimLongRunningToast("te-3", 0, store), false);
  assert.equal(claimLongRunningToast("te-4", 10, null), true);
});
