import assert from "node:assert/strict";
import test from "node:test";
import { sortFavorites } from "./favoritesSort.ts";

const items = [
  { id: "b", addedAt: "2026-12-02T10:00:00.000Z" },
  { id: "none", addedAt: "" },
  { id: "c", addedAt: "2026-12-03T10:00:00.000Z" },
  { id: "a", addedAt: "2026-12-01T10:00:00.000Z" },
  { id: "c2", addedAt: "2026-12-03T10:00:00.000Z" },
];

test("newest first; an undated item sits last", () => {
  assert.deepEqual(sortFavorites(items, "newest").map((i) => i.id), ["c", "c2", "b", "a", "none"]);
});

test("oldest first; an undated item sits first, ties keep stored order", () => {
  assert.deepEqual(sortFavorites(items, "oldest").map((i) => i.id), ["none", "a", "b", "c", "c2"]);
});

test("does not mutate its input", () => {
  const before = items.map((i) => i.id);
  sortFavorites(items, "oldest");
  assert.deepEqual(items.map((i) => i.id), before);
});
