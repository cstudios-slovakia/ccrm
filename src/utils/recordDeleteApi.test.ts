import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { DELETE_CHUNK, RECORD_DELETE_ENTITY, deleteItemsFor, isGone, requestRecordDeletes } from "./recordDeleteApi.ts";
import { clearPendingDeletions, hasPendingDeletions, isDeletionPending } from "./pendingDeletions.ts";
import { runDeleteNow, runUndoable } from "./undoable.ts";

beforeEach(() => clearPendingDeletions());

const answer = (results: unknown[], ok = true, status = 200) => async () => ({
  ok,
  status,
  json: async () => ({ success: ok, results }),
});

test("records of a mapped collection become named requests, unmapped ones none", () => {
  const items = deleteItemsFor([
    { key: "leads", records: [{ id: "l1" }, { id: "l2" }, { id: "l1" }, { name: "no id" }] },
    { key: "tasks", records: [{ id: "t1" }] },
    { key: "warehouseStock", records: [{ id: "w:i" }] },
    { key: "unifiedEntriesData:ue-x", records: [{ id: "r1" }] },
    { key: "employees", records: [{ id: 7 }] },
  ]);
  assert.deepEqual(items, [
    { entity: "lead", id: "l1" },
    { entity: "lead", id: "l2" },
    { entity: "unified_entry_row", id: "r1", registry: "ue-x" },
    { entity: "employee", id: "7" },
  ]);
});

test("every sync collection a record can be deleted from is mapped to a server entity", () => {
  for (const key of ["leads", "projects", "projectTypes", "recurringTasks", "meetingNotes", "customDashboards", "warehouses", "suppliers",
    "warehouseItems", "warehouseBatches", "warehouseMovements", "financialCategories", "financialRecords", "clientCategories", "clientContacts",
    "offerCategories", "invoicesOffers", "aiCustomTemplates", "employees", "employeeSalaries", "employeeVacations", "orders",
    "supportContracts", "tickets", "users"]) {
    assert.ok(RECORD_DELETE_ENTITY[key], key);
  }
});

test("the answer is read per record: deleted, already gone, refused", async () => {
  const items = [{ entity: "lead", id: "a" }, { entity: "lead", id: "b" }, { entity: "project", id: "c" }];
  const out = await requestRecordDeletes(items, {
    fetchImpl: answer([
      { entity: "lead", id: "a", status: "deleted" },
      { entity: "lead", id: "b", status: "not_found", message: "gone" },
      { entity: "project", id: "c", status: "refused", message: "no permission" },
    ]),
  });
  assert.deepEqual(out.map((o) => o.status), ["deleted", "not_found", "refused"]);
  assert.deepEqual(out.map(isGone), [true, true, false]);
  assert.equal(out[2].message, "no permission");
});

test("a request that fails is reported per record and never throws", async () => {
  const items = [{ entity: "lead", id: "a" }];
  const down = await requestRecordDeletes(items, { fetchImpl: async () => { throw new Error("offline"); } });
  assert.deepEqual(down.map((o) => [o.status, o.message]), [["failed", "offline"]]);
  const err = await requestRecordDeletes(items, { fetchImpl: answer([], false, 500) });
  assert.equal(err[0].status, "failed");
  assert.match(err[0].message ?? "", /500/);
});

test("a record missing from the answer is not read as deleted", async () => {
  const items = [{ entity: "lead", id: "a" }, { entity: "lead", id: "b" }];
  const out = await requestRecordDeletes(items, { fetchImpl: answer([{ entity: "lead", id: "b", status: "deleted" }]) });
  assert.deepEqual(out.map((o) => o.status), ["failed", "deleted"]);
});

test("large deletions go out in chunks", async () => {
  const items = Array.from({ length: DELETE_CHUNK * 2 + 5 }, (_, i) => ({ entity: "lead", id: `l${i}` }));
  const sizes: number[] = [];
  const out = await requestRecordDeletes(items, {
    fetchImpl: async (_url, init) => {
      const sent = JSON.parse(String(init?.body)).items as { entity: string; id: string }[];
      sizes.push(sent.length);
      return { ok: true, status: 200, json: async () => ({ results: sent.map((s) => ({ ...s, status: "deleted" })) }) };
    },
  });
  assert.deepEqual(sizes, [DELETE_CHUNK, DELETE_CHUNK, 5]);
  assert.equal(out.length, items.length);
  assert.ok(out.every(isGone));
});

// --- the undo pipeline: the request leaves when the window closes -------------------------------

const withFetch = async (reply: (items: { entity: string; id: string }[]) => unknown[], run: () => Promise<void> | void) => {
  const calls: { entity: string; id: string }[][] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const items = JSON.parse(String(init?.body)).items;
    calls.push(items);
    return { ok: true, status: 200, json: async () => ({ success: true, results: reply(items) }) };
  }) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = realFetch;
  }
  return calls;
};
const settled = () => new Promise((r) => setTimeout(r, 20));

test("nothing is requested while the undo window is open, and Undo requests nothing at all", async () => {
  const calls = await withFetch((items) => items.map((i) => ({ ...i, status: "deleted" })), async () => {
    let state = ["a", "b"];
    let onUndo = () => {};
    (globalThis as any).window = {
      showUndoToast: (o: { onUndo: () => void }) => { onUndo = o.onUndo; },
    };
    runUndoable({
      message: "m", undoLabel: "u",
      deletions: [{ key: "leads", records: [{ id: "a" }] }],
      apply: () => { state = ["b"]; },
      revert: () => { state = ["a", "b"]; },
    });
    assert.equal(isDeletionPending("leads", "a"), true, "hidden from pulls while the window is open");
    onUndo();
    await settled();
    assert.deepEqual(state, ["a", "b"]);
    assert.equal(hasPendingDeletions(), false);
    delete (globalThis as any).window;
  });
  assert.equal(calls.length, 0);
});

test("when the window closes one request names the records of every group", async () => {
  const calls = await withFetch((items) => items.map((i) => ({ ...i, status: "deleted" })), async () => {
    let commit = () => {};
    (globalThis as any).window = {
      showUndoToast: (o: { onCommit: () => void }) => { commit = o.onCommit; },
      ccrmFlushSync: () => {},
    };
    runUndoable({
      message: "m", undoLabel: "u",
      deletions: [{ key: "projects", records: [{ id: "p1" }] }, { key: "tasks", records: [{ id: "t1" }] }, { key: "warehouseItems", records: [{ id: "i1" }, { id: "i2" }] }],
      apply: () => {},
      revert: () => {},
    });
    commit();
    await settled();
    assert.equal(hasPendingDeletions(), false, "released once the server answered");
    delete (globalThis as any).window;
  });
  assert.deepEqual(calls, [[
    { entity: "project", id: "p1" },
    { entity: "inventory_item", id: "i1" },
    { entity: "inventory_item", id: "i2" },
  ]]);
});

test("a refusal of everything puts the record back and says why", async () => {
  const toasts: string[] = [];
  let state = ["b"];
  await withFetch((items) => items.map((i) => ({ ...i, status: "refused", message: "Permission 'leads.delete' required." })), async () => {
    let commit = () => {};
    (globalThis as any).window = {
      showUndoToast: (o: { onCommit: () => void }) => { commit = o.onCommit; },
      showToast: (m: string) => { toasts.push(m); },
      dispatchEvent: () => true,
      ccrmFlushSync: () => {},
    };
    runUndoable({
      message: "m", undoLabel: "u", failureMessage: "Could not be deleted",
      deletions: [{ key: "leads", records: [{ id: "a" }] }],
      apply: () => {},
      revert: () => { state = ["a", "b"]; },
    });
    commit();
    await settled();
    delete (globalThis as any).window;
  });
  assert.deepEqual(state, ["a", "b"]);
  assert.deepEqual(toasts, ["Could not be deleted \u2014 Permission 'leads.delete' required."]);
  assert.equal(hasPendingDeletions(), false);
});

test("a partly refused request keeps what was deleted and tells the person about the rest", async () => {
  const toasts: string[] = [];
  const events: string[] = [];
  let reverted = false;
  await withFetch((items) => items.map((i, n) => (n === 0 ? { ...i, status: "deleted" } : { ...i, status: "refused", message: "still in use" })), async () => {
    let commit = () => {};
    (globalThis as any).window = {
      showUndoToast: (o: { onCommit: () => void }) => { commit = o.onCommit; },
      showToast: (m: string) => { toasts.push(m); },
      dispatchEvent: (e: { type: string }) => { events.push(e.type); return true; },
      ccrmFlushSync: () => {},
    };
    (globalThis as any).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    runUndoable({
      message: "m", undoLabel: "u", failureMessage: "Could not be deleted",
      deletions: [{ key: "leads", records: [{ id: "a" }, { id: "b" }] }],
      apply: () => {},
      revert: () => { reverted = true; },
    });
    commit();
    await settled();
    delete (globalThis as any).window;
  });
  assert.equal(reverted, false);
  assert.deepEqual(toasts, ["Could not be deleted \u2014 still in use"]);
  assert.ok(events.includes("ccrm:reload-data"));
});

test("a deletion with no undo window asks the server straight away and restores on failure", async () => {
  let state = ["a"];
  const calls = await withFetch((items) => items.map((i) => ({ ...i, status: "refused", message: "no" })), async () => {
    (globalThis as any).window = { showToast: () => {}, dispatchEvent: () => true, ccrmFlushSync: () => {} };
    runDeleteNow({
      deletions: [{ key: "clientContacts", records: [{ id: "c1" }] }],
      apply: () => { state = []; },
      revert: () => { state = ["a"]; },
    });
    assert.deepEqual(state, []);
    await settled();
    delete (globalThis as any).window;
  });
  assert.deepEqual(calls, [[{ entity: "client_contact", id: "c1" }]]);
  assert.deepEqual(state, ["a"]);
});
