// The client side of the 2026-12-15 incident, after phase 4 of docs/SYNC-SAFETY.md: a save never carries a
// deletion, whatever state the tab is in, and a body replayed after a reload carries none either.
import assert from "node:assert/strict";
import test from "node:test";
import { baselineOf, diffRecords } from "./syncDiff.ts";
import { replayableBody } from "../hooks/usePendingPushReplay.ts";

const records = (n: number, prefix = "ld") =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}`, name: `Record ${i}` }));

test("an empty local copy against a full baseline sends nothing and names nothing deleted (the incident)", () => {
  const baseline = baselineOf(records(572));
  const out = diffRecords([], baseline);
  assert.deepEqual(out.changed, []);
  assert.equal("deletedIds" in out, false);
});

test("a half-loaded copy sends only what it changed", () => {
  const server = records(10);
  const baseline = baselineOf(server);
  const out = diffRecords([server[0], { ...server[1], name: "Edited" }], baseline);
  assert.deepEqual(out.changed.map((r) => r.id), ["ld-1"]);
});

test("a body replayed after a reload carries no deletions", () => {
  const body = JSON.stringify({ syncProtocol: 2, leads: [{ id: "a" }], deleted: { leads: ["b", "c"] } });
  const out = JSON.parse(replayableBody(body) as string);
  assert.equal("deleted" in out, false);
  assert.deepEqual(out.leads, [{ id: "a" }]);
  assert.equal(replayableBody("not json"), null);
});
