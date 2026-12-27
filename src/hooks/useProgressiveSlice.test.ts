import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_PROGRESSIVE_INITIAL,
  DEFAULT_PROGRESSIVE_STEP,
  computeInitialSlice,
  computeNextSlice,
} from "./useProgressiveSlice.ts";

test("computeInitialSlice clamps to totalCount and handles zero/negative inputs", () => {
  assert.equal(computeInitialSlice(250), DEFAULT_PROGRESSIVE_INITIAL);
  assert.equal(computeInitialSlice(20, 50), 20);
  assert.equal(computeInitialSlice(0, 50), 0);
  assert.equal(computeInitialSlice(-10, 50), 0);
  assert.equal(computeInitialSlice(100, -5), 0);
  assert.equal(computeInitialSlice(100, 25.9), 25);
  assert.equal(computeInitialSlice(Number.NaN, 30), 0);
  assert.equal(computeInitialSlice(100, Number.NaN), DEFAULT_PROGRESSIVE_INITIAL);
});

test("computeNextSlice advances by step and stops at totalCount", () => {
  assert.equal(computeNextSlice(50, 200), 50 + DEFAULT_PROGRESSIVE_STEP);
  assert.equal(computeNextSlice(50, 200, 25), 75);
  assert.equal(computeNextSlice(180, 200, 50), 200);
  assert.equal(computeNextSlice(200, 200, 50), 200);
  assert.equal(computeNextSlice(250, 200, 50), 200);
  assert.equal(computeNextSlice(0, 0, 50), 0);
  assert.equal(computeNextSlice(10, 20, 0), 11);
  assert.equal(computeNextSlice(10, 20, Number.NaN), 20);
});

test("progressive slice sequence matches reset and full-load lifecycle", () => {
  const total = 130;
  let visible = computeInitialSlice(total, 50);
  assert.equal(visible, 50);

  visible = computeNextSlice(visible, total, 50);
  assert.equal(visible, 100);

  visible = computeNextSlice(visible, total, 50);
  assert.equal(visible, 130);

  visible = computeNextSlice(visible, total, 50);
  assert.equal(visible, 130);

  // Simulate resetKey change restoring initial slice size
  visible = computeInitialSlice(total, 50);
  assert.equal(visible, 50);

  // Smaller filtered result after reset
  visible = computeInitialSlice(12, 50);
  assert.equal(visible, 12);
});
