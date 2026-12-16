import assert from "node:assert/strict";
import test from "node:test";
import { adoptPulledVersions, adoptWrittenRecordVersions, recordBaseFor, VERSIONED_COLLECTIONS, type RecordVersions } from "./recordVersions.ts";
import { runInSyncOrder } from "./syncOrder.ts";

test("a pull is adopted whole: only whole numbers of known collections count", () => {
  const v = adoptPulledVersions({ leads: { a: 3, b: "x", c: -1, d: 1.5, e: 0 }, projects: { p: 7 }, notACollection: { z: 1 } });
  assert.deepEqual([...v.leads], [["a", 3], ["e", 0]]);
  assert.deepEqual([...v.projects], [["p", 7]]);
  assert.equal(v.notACollection, undefined);
  assert.deepEqual(adoptPulledVersions(undefined), {}, "an older server sends none: no checks");
  assert.deepEqual(adoptPulledVersions("junk"), {});
});

test("the save carries the version for every record that has one, and nothing for new records", () => {
  const versions = adoptPulledVersions({ leads: { L1: 4, L2: 0 }, invoicesOffers: { I1: 9 } });
  const base = recordBaseFor({
    leads: [{ id: "L1" }, { id: "L2" }, { id: "NEW" }],
    invoicesOffers: [{ id: "I1" }],
    projects: [{ id: "P1" }], // a tab that holds no version for it
    tasks: [{ id: "T1" }], // not a versioned collection
  }, versions);
  assert.deepEqual(base, { leads: { L1: 4, L2: 0 }, invoicesOffers: { I1: 9 } });
  assert.equal(recordBaseFor({ leads: [{ id: "NEW" }] }, versions), undefined, "nothing to prove: no recordBase at all");
  assert.equal(recordBaseFor({ leads: [{ id: "L1" }] }, {}), undefined, "a tab that pulled no versions sends none");
});

test("a numeric id is matched as text", () => {
  const base = recordBaseFor({ orders: [{ id: 12 }] }, adoptPulledVersions({ orders: { "12": 2 } }));
  assert.deepEqual(base, { orders: { "12": 2 } });
});

test("an answer moves only the ids it names; a conflicted record keeps its old version", () => {
  const before = adoptPulledVersions({ leads: { A: 1, B: 1 } });
  const after = adoptWrittenRecordVersions(before, { leads: { A: 2 }, tickets: { T: 5 } });
  assert.equal(after.leads.get("A"), 2);
  assert.equal(after.leads.get("B"), 1, "B was not written by this save");
  assert.equal(after.tickets.get("T"), 5);
  assert.equal(before.leads.get("A"), 1, "the previous map is not mutated");
  assert.equal(adoptWrittenRecordVersions(before, undefined), before);
  assert.equal(adoptWrittenRecordVersions(before, { leads: { A: "x" } }).leads.get("A"), 1);
});

test("the client lists exactly the collections the server versions", async () => {
  const { readFileSync } = await import("node:fs");
  const { dirname, join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const php = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "public", "api", "record_versions.php"), "utf8");
  const body = /function ccrm_rv_tables\(\): array \{\s*return \[([\s\S]*?)\];/.exec(php)?.[1] ?? "";
  const keys = [...body.matchAll(/'(\w+)'\s*=>\s*'\w+'/g)].map((m) => m[1]);
  assert.deepEqual([...VERSIONED_COLLECTIONS].sort(), keys.sort());
});

test("two saves of one record queued back to back: the second proves the version the first one produced", async () => {
  let versions: RecordVersions = adoptPulledVersions({ projects: { P: 3 } });
  const sent: (number | undefined)[] = [];
  // What pushStateToServer does: the task runs in the lane, reads the version at its start, then adopts the answer.
  const save = (answer: number) => runInSyncOrder(async () => {
    sent.push(recordBaseFor({ projects: [{ id: "P" }] }, versions)?.projects?.P);
    await new Promise((r) => setTimeout(r, 15)); // the request
    versions = adoptWrittenRecordVersions(versions, { projects: { P: answer } });
  });
  await Promise.all([save(4), save(5), save(6)]);
  assert.deepEqual(sent, [3, 4, 5]);
  assert.equal(versions.projects.get("P"), 6);
});
