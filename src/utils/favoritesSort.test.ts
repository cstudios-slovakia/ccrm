import assert from "node:assert/strict";
import test from "node:test";
import { sortFavorites } from "./favoritesSort.ts";

const items = [
  { id: "b", createdAt: "2026-12-02T10:00:00.000Z" },
  { id: "none", createdAt: "" },
  { id: "c", createdAt: "2026-12-03T10:00:00.000Z" },
  { id: "a", createdAt: "2026-12-01T10:00:00.000Z" },
  { id: "c2", createdAt: "2026-12-03T10:00:00.000Z" },
];
const dateOf = (i: { createdAt: string }) => i.createdAt;

test("newest first; an undated item sits last", () => {
  assert.deepEqual(sortFavorites(items, "newest", dateOf).map((i) => i.id), ["c", "c2", "b", "a", "none"]);
});

test("oldest first; an undated item still sits last, ties keep stored order", () => {
  assert.deepEqual(sortFavorites(items, "oldest", dateOf).map((i) => i.id), ["a", "b", "c", "c2", "none"]);
});

test("does not mutate its input", () => {
  const before = items.map((i) => i.id);
  sortFavorites(items, "oldest", dateOf);
  assert.deepEqual(items.map((i) => i.id), before);
});
