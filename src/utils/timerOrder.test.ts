import assert from "node:assert/strict";
import test from "node:test";
import { orderTimers } from "./timerOrder.ts";

const ids = (list: { id: string }[]) => list.map((e) => e.id);

test("orderTimers: new items go to the end in start order", () => {
  const { ordered, slots } = orderTimers(
    [
      { id: "g", startAt: "2026-12-15T10:05:00Z" },
      { id: "f", startAt: "2026-12-15T10:00:00Z" },
    ],
    [],
  );
  assert.deepEqual(ids(ordered), ["f", "g"]);
  assert.deepEqual(slots, ["f", "g"]);
});

test("orderTimers: a resumed entry keeps the slot of the entry it continues", () => {
  const slots = ["f", "g"];
  // f was paused and resumed: a new entry f2 continues f and starts after g.
  const { ordered, slots: next } = orderTimers(
    [
      { id: "g", startAt: "2026-12-15T10:05:00Z" },
      { id: "f2", continuesId: "f", startAt: "2026-12-15T10:09:00Z" },
    ],
    slots,
  );
  assert.deepEqual(ids(ordered), ["f2", "g"]);
  assert.deepEqual(next, ["f2", "g"]);
});

test("orderTimers: a slot survives a refresh where the item is briefly missing", () => {
  const first = orderTimers([{ id: "g" }], ["f", "g"]);
  assert.deepEqual(ids(first.ordered), ["g"]);
  const second = orderTimers([{ id: "g" }, { id: "f2", continuesId: "f" }], first.slots);
  assert.deepEqual(ids(second.ordered), ["f2", "g"]);
});

test("orderTimers: a third item added later goes last", () => {
  const { ordered } = orderTimers(
    [{ id: "h", startAt: "2026-12-15T09:00:00Z" }, { id: "g" }, { id: "f" }],
    ["f", "g"],
  );
  assert.deepEqual(ids(ordered), ["f", "g", "h"]);
});
