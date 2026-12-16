import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { beforeEach } from "node:test";
import { DELETE_CHUNK, OWN_ENDPOINT_COLLECTIONS, RECORD_DELETE_ENTITY, deleteItemsFor, deletionProblem, isGone, requestRecordDeletes } from "./recordDeleteApi.ts";
import { onDeletionRefused } from "./pendingDeletions.ts";
import { clearPendingDeletions, hasPendingDeletions, isDeletionPending } from "./pendingDeletions.ts";
import { runDeleteNow, runUndoable } from "./undoable.ts";
import { runInSyncOrder, setPageClosing, whenWritesSettled } from "./syncOrder.ts";
import { deleteRefusalMessage } from "./undoMessages.ts";

beforeEach(() => { clearPendingDeletions(); setPageClosing(false); delete (globalThis as any).document; });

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

// --- the delete never silently does nothing ---------------------------------------------------------

test("a collection that is neither mapped nor an own-endpoint one, and a record without an id, are problems", () => {
  assert.equal(deletionProblem([{ key: "leads", records: [{ id: "a" }] }, { key: "tasks", records: [{ id: "t" }] }, { key: "warehouseStock", records: [{ id: "s" }] }]), null);
  assert.match(deletionProblem([{ key: "newCollection", records: [{ id: "a" }] }]) ?? "", /newCollection.*no delete endpoint/);
  assert.match(deletionProblem([{ key: "leads", records: [{ id: "a" }, { name: "no id" }] }]) ?? "", /no id/);
  assert.equal(deletionProblem([{ key: "newCollection", records: [] }]), null, "nothing to delete is not a problem");
  assert.equal(deletionProblem([{ key: "unifiedEntriesData:ue-1", records: [{ id: "r" }] }]), null);
});

test("an unmapped collection is refused up front: nothing leaves the screen and the person is told", () => {
  const toasts: string[] = [];
  let applied = false;
  const errors: string[] = [];
  const realError = console.error;
  console.error = (...a: unknown[]) => { errors.push(a.join(" ")); };
  (globalThis as any).window = { showToast: (m: string) => { toasts.push(m); }, showUndoToast: () => { throw new Error("no toast for a refused action"); } };
  try {
    runUndoable({ message: "m", undoLabel: "u", failureMessage: "Not deleted", deletions: [{ key: "newCollection", records: [{ id: "a" }] }], apply: () => { applied = true; }, revert: () => {} });
  } finally {
    console.error = realError;
    delete (globalThis as any).window;
  }
  assert.equal(applied, false);
  assert.deepEqual(toasts, ["Not deleted"]);
  assert.match(errors.join("\n"), /newCollection/);
  assert.equal(hasPendingDeletions(), false);
});

test("every collection key a deletion can name anywhere in src is mapped to a server entity or has its own endpoint", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const keys = new Set<string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) { walk(full); continue; }
      if (!/\.(ts|tsx)$/.test(name) || /\.test\.tsx?$/.test(name)) continue;
      const text = readFileSync(full, "utf8");
      // deletions: [{ key: "x", records ... }], deleteRecordsWithUndo({ collection: "x" ... }), cascade / alsoDelete groups,
      // deleteListRecordNow({ collection: "x" ... })
      for (const m of text.matchAll(/(?:key|collection):\s*"([A-Za-z]+)"\s*,\s*(?:records|allRecords|all|set|all:)/g)) keys.add(m[1]);
      for (const m of text.matchAll(/\{\s*collection:\s*"([A-Za-z]+)"/g)) keys.add(m[1]);
    }
  };
  walk(root);
  assert.ok(keys.size >= 15, `found only ${[...keys].join(",")}: the scan lost track of the call sites`);
  for (const key of keys) {
    assert.ok(RECORD_DELETE_ENTITY[key] || OWN_ENDPOINT_COLLECTIONS.has(key), `"${key}" is passed to a deletion but maps to no delete endpoint`);
  }
});

// --- order against saves and logout -----------------------------------------------------------------

test("the delete request waits for a save in flight, and a save queued meanwhile waits for the delete", async () => {
  const log: string[] = [];
  let finishSave!: () => void;
  const save = runInSyncOrder(() => new Promise<void>((resolve) => { log.push("save sent"); finishSave = () => { log.push("save answered"); resolve(); }; }));
  const calls = await withFetch((items) => items.map((i) => ({ ...i, status: "not_found" })), async () => {
    let commit = () => {};
    (globalThis as any).window = { showUndoToast: (o: { onCommit: () => void }) => { commit = o.onCommit; }, ccrmFlushSync: () => {} };
    runUndoable({ message: "m", undoLabel: "u", deletions: [{ key: "leads", records: [{ id: "a" }] }], apply: () => {}, revert: () => {} });
    commit();
    const later = runInSyncOrder(async () => { log.push("save 2 sent"); });
    await settled();
    assert.deepEqual(log, ["save sent"], "no delete request while the save is in flight");
    finishSave();
    await Promise.all([save, later]);
    await settled();
    delete (globalThis as any).window;
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(log, ["save sent", "save answered", "save 2 sent"]);
});

test("logout waits for the delete whose Undo window just closed", async () => {
  let answered = false;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const items = JSON.parse(String(init?.body)).items;
    await new Promise((r) => setTimeout(r, 30));
    answered = true;
    return { ok: true, status: 200, json: async () => ({ success: true, results: items.map((i: object) => ({ ...i, status: "deleted" })) }) };
  }) as typeof fetch;
  try {
    let commit = () => {};
    (globalThis as any).window = { showUndoToast: (o: { onCommit: () => void }) => { commit = o.onCommit; }, ccrmFlushSync: () => {} };
    runUndoable({ message: "m", undoLabel: "u", deletions: [{ key: "leads", records: [{ id: "a" }] }], apply: () => {}, revert: () => {} });
    commit(); // what commitAll() does just before logout
    assert.equal(answered, false);
    await whenWritesSettled();
    assert.equal(answered, true, "the session is only ended after the answer");
  } finally {
    globalThis.fetch = realFetch;
    delete (globalThis as any).window;
  }
});

test("a tab that is closing sends every chunk at once, with keepalive while they fit", async () => {
  const items = Array.from({ length: DELETE_CHUNK * 3 }, (_, i) => ({ entity: "lead", id: `l${i}` }));
  const sent: { size: number; keepalive: boolean | undefined }[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  (globalThis as any).document = { visibilityState: "hidden" };
  try {
    const out = await requestRecordDeletes(items, {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body)).items as { entity: string; id: string }[];
        sent.push({ size: body.length, keepalive: init?.keepalive });
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return { ok: true, status: 200, json: async () => ({ results: body.map((s) => ({ ...s, status: "deleted" })) }) };
      },
    });
    assert.equal(out.length, items.length);
    assert.ok(out.every(isGone));
  } finally {
    delete (globalThis as any).document;
  }
  assert.equal(sent.length, 3);
  assert.equal(maxInFlight, 3, "the chunks are not sent one after the other");
  assert.ok(sent.every((s) => s.keepalive === true), JSON.stringify(sent));
});

test("the server's refusal code is translated, an unknown code falls back to the server's text", () => {
  assert.equal(deleteRefusalMessage("sk", "forbidden"), "Na toto nemáte oprávnenie.");
  assert.equal(deleteRefusalMessage("hu", "in_use"), "Más rekordok még használják.");
  assert.equal(deleteRefusalMessage("en", "own_account"), "You cannot remove your own account.");
  assert.equal(deleteRefusalMessage("en", "something_new", "Server says no"), "Server says no");
  assert.equal(deleteRefusalMessage("sk", undefined, undefined), "");
});

test("the refusal text of the server reaches the toast in the person's language", async () => {
  const toasts: string[] = [];
  await withFetch((items) => items.map((i) => ({ ...i, status: "refused", code: "forbidden", message: "Your role may not delete records of leads" })), async () => {
    let commit = () => {};
    (globalThis as any).window = {
      showUndoToast: (o: { onCommit: () => void }) => { commit = o.onCommit; },
      showToast: (m: string) => { toasts.push(m); }, dispatchEvent: () => true, ccrmFlushSync: () => {},
    };
    runUndoable({ message: "m", undoLabel: "u", lang: "hu", failureMessage: "A törlés nem sikerült", deletions: [{ key: "leads", records: [{ id: "a" }] }], apply: () => {}, revert: () => {} });
    commit();
    await settled();
    delete (globalThis as any).window;
  });
  assert.deepEqual(toasts, ["A törlés nem sikerült \u2014 Ehhez nincs jogosultsága."]);
});

// --- review round 2: lane, closing page, timeouts, kept ledger entries ----------------------------------------

test("hidden: the request is not sent before the save in flight is answered", async () => {
  let sentBeforeAnswer = false;
  let finishSave!: () => void;
  const save = runInSyncOrder(() => new Promise<void>((resolve) => { finishSave = resolve; }));
  (globalThis as any).document = { visibilityState: "hidden" };
  await withFetch((items) => items.map((i) => ({ ...i, status: "deleted" })), async () => {
    let commit = () => {};
    (globalThis as any).window = { showUndoToast: (o: { onCommit: () => void }) => { commit = o.onCommit; }, ccrmFlushSync: () => {} };
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (...a: Parameters<typeof fetch>) => { sentBeforeAnswer = true; return realFetch(...a); }) as typeof fetch;
    runUndoable({ message: "m", undoLabel: "u", deletions: [{ key: "leads", records: [{ id: "a" }] }], apply: () => {}, revert: () => {} });
    commit();
    await settled();
    assert.equal(sentBeforeAnswer, false, "a hidden tab is not a closing one: the delete waits its turn");
    finishSave();
    await save;
    await settled();
    assert.equal(sentBeforeAnswer, true);
    delete (globalThis as any).window;
  });
});

test("a delete committed before pagehide and still queued leaves the moment the page closes", async () => {
  let sent = 0;
  let finishSave!: () => void;
  const save = runInSyncOrder(() => new Promise<void>((resolve) => { finishSave = resolve; }));
  await withFetch((items) => items.map((i) => ({ ...i, status: "deleted" })), async () => {
    let commit = () => {};
    (globalThis as any).window = { showUndoToast: (o: { onCommit: () => void }) => { commit = o.onCommit; }, ccrmFlushSync: () => {} };
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (...a: Parameters<typeof fetch>) => { sent++; return realFetch(...a); }) as typeof fetch;
    runUndoable({ message: "m", undoLabel: "u", deletions: [{ key: "leads", records: [{ id: "a" }] }], apply: () => {}, revert: () => {} });
    commit();
    await settled();
    assert.equal(sent, 0, "queued behind the save");
    setPageClosing(true); // what App.tsx does on pagehide, before it commits the pending Undo windows
    await settled();
    assert.equal(sent, 1, "sent at once, the save is still in flight");
    finishSave();
    await save;
    await settled();
    assert.equal(sent, 1, "the lane does not send it a second time");
    delete (globalThis as any).window;
  });
});

test("a delete committed on pagehide (flag set first) skips the lane even though visibilityState is still visible", async () => {
  let finishSave!: () => void;
  const save = runInSyncOrder(() => new Promise<void>((resolve) => { finishSave = resolve; }));
  (globalThis as any).document = { visibilityState: "visible" };
  const calls = await withFetch((items) => items.map((i) => ({ ...i, status: "deleted" })), async () => {
    let commit = () => {};
    (globalThis as any).window = { showUndoToast: (o: { onCommit: () => void }) => { commit = o.onCommit; }, ccrmFlushSync: () => {} };
    runUndoable({ message: "m", undoLabel: "u", deletions: [{ key: "leads", records: [{ id: "a" }] }], apply: () => {}, revert: () => {} });
    setPageClosing(true);
    commit();
    await settled();
    delete (globalThis as any).window;
  });
  assert.equal(calls.length, 1, "sent while the save is still in flight");
  finishSave();
  await save;
});

test("a delete request that gets no answer ends as a network failure, and the lane moves on", async () => {
  const hung = (_input: string, init?: RequestInit) =>
    new Promise<never>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("timeout"))));
  const out = await requestRecordDeletes([{ entity: "lead", id: "a" }], { fetchImpl: hung as never, timeoutMs: 25 });
  assert.deepEqual(out.map((o) => [o.status, o.code]), [["failed", "network"]]);
});

test("onlyIfUnsettled travels with the record, and a kept answer is neither a failure nor a toast", async () => {
  assert.deepEqual(deleteItemsFor([{ key: "financialRecords", records: [{ id: "fr-inv-1" }], onlyIfUnsettled: true }]), [{ entity: "financial_movement", id: "fr-inv-1", onlyIfUnsettled: true }]);
  assert.deepEqual(deleteItemsFor([{ key: "financialRecords", records: [{ id: "fr-9" }] }]), [{ entity: "financial_movement", id: "fr-9" }]);
  const toasts: string[] = [];
  const events: string[] = [];
  let reverted = false;
  await withFetch((items) => items.map((i) => ({ ...i, status: "kept", code: "settled", message: "kept" })), async () => {
    (globalThis as any).window = { showToast: (m: string) => { toasts.push(m); }, dispatchEvent: (e: { type: string }) => { events.push(e.type); return true; }, ccrmFlushSync: () => {} };
    (globalThis as any).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    runDeleteNow({ deletions: [{ key: "financialRecords", records: [{ id: "fr-inv-1" }], onlyIfUnsettled: true }], apply: () => {}, revert: () => { reverted = true; }, failureMessage: "failed" });
    await settled();
    delete (globalThis as any).window;
  });
  assert.deepEqual(toasts, [], "no failure noise");
  assert.equal(reverted, false);
  assert.ok(events.includes("ccrm:reload-data"), "the server's copy of the entry comes back with a pull");
  assert.equal(hasPendingDeletions(), false);
});

test("the records a partial refusal leaves are announced, so the invoice ledger does not delete their movements", async () => {
  const announced: [string, string[]][] = [];
  const off = onDeletionRefused((key, ids) => announced.push([key, ids]));
  await withFetch((items) => items.map((i, n) => (n === 0 ? { ...i, status: "deleted" } : { ...i, status: "refused", code: "in_use", message: "no" })), async () => {
    let commit = () => {};
    (globalThis as any).window = { showUndoToast: (o: { onCommit: () => void }) => { commit = o.onCommit; }, showToast: () => {}, dispatchEvent: () => true, ccrmFlushSync: () => {} };
    (globalThis as any).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    runUndoable({ message: "m", undoLabel: "u", deletions: [{ key: "invoicesOffers", records: [{ id: "i1" }, { id: "i2" }] }], apply: () => {}, revert: () => {} });
    commit();
    await settled();
    delete (globalThis as any).window;
  });
  off();
  assert.deepEqual(announced, [["invoicesOffers", ["i2"]]]);
});
