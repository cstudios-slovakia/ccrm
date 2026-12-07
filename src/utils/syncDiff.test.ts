import assert from "node:assert/strict";
import test from "node:test";
import { adoptServerChange, baselineOf, diffRecords, omitUnchangedGithubPairing, skipHoldsBaseline, skipIsLostWork, skippedCollection, stockRowId, withStockRowIds } from "./syncDiff.ts";

test("a reason suffix belongs to its collection", () => {
  assert.equal(skippedCollection("users:nameTaken"), "users");
  assert.equal(skippedCollection("users:emailTaken"), "users");
  assert.equal(skippedCollection("users:account"), "users");
  assert.equal(skippedCollection("leads:outside-scope"), "leads");
  assert.equal(skippedCollection("tasks:outside-scope"), "tasks");
  assert.equal(skippedCollection("employees:userId"), "employees");
  assert.equal(skippedCollection("settings:ORDER_STATUSES"), "settings");
  assert.equal(skippedCollection("leads:clients"), "leads");
  assert.equal(skippedCollection("leads:clients:delete"), "leads");
  assert.equal(skippedCollection("customDashboards:home:delete"), "customDashboards");
  assert.equal(skippedCollection("users:delete"), "users");
});

test("a refusal holds that collection's baseline", () => {
  const skipped = new Set(["users:nameTaken", "leads:outside-scope"]);
  assert.equal(skipHoldsBaseline(skipped, "users"), true);
  assert.equal(skipHoldsBaseline(skipped, "leads"), true);
  assert.equal(skipHoldsBaseline(skipped, "tasks"), false);
  assert.equal(skipHoldsBaseline(new Set(["leads:clients:delete"]), "leads"), true);
});

test("reason suffixes and unknown tags are unsaved work", () => {
  const payload = { users: [{ id: "u1", name: "A" }], leads: [], settings: { orderStatuses: [] } };
  for (const tag of ["users:nameTaken", "users:emailTaken", "users:account", "employees:userId", "tasks:outside-scope"]) {
    assert.equal(skipIsLostWork(tag, payload), true, tag);
  }
  assert.equal(skipIsLostWork("nope:whatever", payload), true);
  assert.equal(skipIsLostWork("settings:ORDER_STATUSES", payload), true);
  assert.equal(skipIsLostWork("settings:ORDER_STATUSES", {}), false);
  // A bare collection this push did not change stays quiet.
  assert.equal(skipIsLostWork("leads", payload), false);
  assert.equal(skipIsLostWork("leads:outside-scope", payload), true);
  assert.equal(skipIsLostWork("users:delete", { deleted: { users: ["u1"] } }), true);
  assert.equal(skipIsLostWork("users:delete", { users: [{ id: "u1" }] }), false);
  assert.equal(skipIsLostWork("leads:clients:delete", { deleted: { leads: ["l1"] } }), true);
});

test("an untouched custom-entry map is not unsaved work", () => {
  // What a restricted role's push carries when it changed nothing (seen on the live demo).
  assert.equal(skipIsLostWork("unifiedEntriesData", { unifiedEntriesData: {} }), false);
  assert.equal(skipIsLostWork("unifiedEntriesData", { unifiedEntriesData: { e1: [] } }), false);
  assert.equal(skipIsLostWork("unifiedEntriesData", { unifiedEntriesData: { e1: [{ id: "r1" }] } }), true);
  assert.equal(skipIsLostWork("unifiedEntriesData:delete", { deleted: { unifiedEntriesData: { e1: ["r1"] } } }), true);
  assert.equal(skipIsLostWork("unifiedEntriesData:delete", { deleted: {} }), false);
});

test("an untouched client-contact list is not unsaved work", () => {
  // Every push carries clientContacts (usually []), and sync.php names it for any
  // role without edit (or delete) on Clients. Read as an unknown tag, it warned an
  // employee on every push, starting right after login.
  assert.equal(skipIsLostWork("clientContacts", { clientContacts: [] }), false);
  assert.equal(skipIsLostWork("clientContacts:delete", { clientContacts: [] }), false);
  assert.equal(skipIsLostWork("clientContacts", { clientContacts: [{ id: "c1" }] }), true);
  assert.equal(skipIsLostWork("clientContacts:delete", { deleted: { clientContacts: ["c1"] } }), true);
  assert.equal(skipHoldsBaseline(new Set(["clientContacts:delete"]), "clientContacts"), true);
});

test("a refused finance blob counts only when the push sent it", () => {
  assert.equal(skipIsLostWork("financialTrend", {}), false);
  assert.equal(skipIsLostWork("financialTrend", { financialTrend: { currentBankBalance: 5 } }), true);
  assert.equal(skipIsLostWork("financialMode", { financialMode: "simplified" }), true);
});

test("a tasks refusal covers the recurring templates", () => {
  // sync.php refuses recurringTasks under the `tasks` tag.
  assert.equal(skipIsLostWork("tasks", { tasks: [], recurringTasks: [{ id: "rt1" }] }), true);
  assert.equal(skipIsLostWork("tasks", { tasks: [], recurringTasks: [] }), false);
  assert.equal(skipIsLostWork("tasks:delete", { deleted: { recurringTasks: ["rt1"] } }), true);
  assert.equal(skipHoldsBaseline(new Set(["tasks"]), "recurringTasks"), true);
  assert.equal(skipHoldsBaseline(new Set(["tasks:outside-scope"]), "recurringTasks"), true);
  assert.equal(skipHoldsBaseline(new Set(["leads"]), "recurringTasks"), false);
});

test("a refused registry counts only when the push changed it", () => {
  // Every push carries the registry whole, so App.tsx drops it from the payload it
  // checks when it still matches what the server sent. Without that, a user with no
  // general_config edit was warned on every push, starting right after login.
  const registry = [{ id: "e1", name: "Cars" }];
  assert.equal(skipIsLostWork("unifiedEntries", { unifiedEntries: registry }), true);
  assert.equal(skipIsLostWork("unifiedEntries", { unifiedEntries: undefined }), false);
});

// Stored-vs-derived audit W2: stock rows have no id of their own, so every push used
// to re-send the whole stock table as absolute numbers and revert concurrent changes.

test("an unchanged stock row is not re-sent", () => {
  // As sync.php returns them: with the synthetic id.
  const server = [
    { warehouseId: "wh-1", itemId: "it-1", quantity: 10, reservedQuantity: 0, location: null, id: "wh-1:it-1" },
    { warehouseId: "wh-1", itemId: "it-2", quantity: 4, reservedQuantity: 0, location: null, id: "wh-1:it-2" },
  ];
  const baseline = baselineOf(withStockRowIds(server));
  // A lead edit elsewhere: the stock list is untouched.
  assert.deepEqual(diffRecords(withStockRowIds(server), baseline).changed, []);
  // A receipt on it-2 only.
  const edited = [server[0], { ...server[1], quantity: 7 }];
  const { changed } = diffRecords(withStockRowIds(edited), baseline);
  assert.equal(changed.length, 1);
  assert.equal(changed[0].itemId, "it-2");
  assert.equal(changed[0].quantity, 7);
});

test("a stock row created in this tab gets a stable id and is sent once", () => {
  const local = { warehouseId: "wh-2", itemId: "it-9", quantity: 3, reservedQuantity: 0 };
  const first = withStockRowIds([local]);
  assert.equal(first[0].id, "wh-2:it-9");
  assert.equal(first[0].id, stockRowId(local));
  // Same source object, same normalised object: the baseline hash matches next time.
  assert.equal(withStockRowIds([local])[0], first[0]);
  const sent = diffRecords(first, new Map());
  assert.equal(sent.changed.length, 1);
  assert.deepEqual(diffRecords(withStockRowIds([local]), sent.next).changed, []);
});

test("a project save carries the GitHub pairing only when this tab changed it", () => {
  const project = { id: "p1", name: "Shop", githubRepo: "acme/shop", githubBranch: null };
  const baseline = baselineOf([project]);
  // Untouched here (a colleague may have changed it meanwhile): both keys are left out.
  const renamed = { ...project, name: "Shop 2" };
  const [untouched] = omitUnchangedGithubPairing([renamed], baseline);
  assert.equal("githubRepo" in untouched, false);
  assert.equal("githubBranch" in untouched, false);
  assert.equal(untouched.name, "Shop 2");
  assert.equal("githubRepo" in renamed, true, "the state object itself is not mutated");
  // Changed here, including cleared: the key is sent.
  const [edited] = omitUnchangedGithubPairing([{ ...project, githubRepo: "acme/other" }], baseline);
  assert.equal(edited.githubRepo, "acme/other");
  const [cleared] = omitUnchangedGithubPairing([{ ...project, githubRepo: null }], baseline);
  assert.equal(cleared.githubRepo, null);
  // "" and null are the same empty value; a project the baseline does not know goes out whole.
  const [empty] = omitUnchangedGithubPairing([{ ...project, githubBranch: "" }], baseline);
  assert.equal("githubBranch" in empty, false);
  const fresh = { id: "p2", githubRepo: "acme/new" };
  assert.deepEqual(omitUnchangedGithubPairing([fresh], baseline), [fresh]);
  assert.deepEqual(omitUnchangedGithubPairing([renamed], undefined), [renamed]);
});

test("an order whose project link is set, changed or cleared goes out in the next push", () => {
  const server = [
    { id: "o1", orderNumber: "OBJ-1", projectId: null },
    { id: "o2", orderNumber: "OBJ-2", projectId: "p1" },
    { id: "o3", orderNumber: "OBJ-3", projectId: "p1" },
  ];
  const baseline = baselineOf(server);
  // The same moves the order editor and the project's Orders tab make: a spread copy with the new link.
  const local = [{ ...server[0], projectId: "p2" }, { ...server[1], projectId: null }, server[2]];
  const { changed, deletedIds } = diffRecords(local, baseline);
  assert.deepEqual(changed.map((o) => [o.id, o.projectId]), [["o1", "p2"], ["o2", null]]);
  assert.deepEqual(deletedIds, []);
});

test("a server-assigned owner joins the baseline, so the next push does not resend the lead", () => {
  const sent = { id: "l1", name: "Acme", owner: "" };
  const baseline = baselineOf([sent]);
  const adopted = { ...sent, owner: "Eva" };
  adoptServerChange(baseline, sent, adopted);
  assert.deepEqual(diffRecords([adopted], baseline).changed, []);
});

test("a lead edited since the push keeps its old entry and still goes out", () => {
  const sent = { id: "l1", name: "Acme", owner: "" };
  const baseline = baselineOf([sent]);
  const editedHere = { ...sent, name: "Acme Ltd" };
  const adopted = { ...editedHere, owner: "Eva" };
  adoptServerChange(baseline, editedHere, adopted);
  assert.deepEqual(diffRecords([adopted], baseline).changed, [adopted]);
});

test("a project the server created joins the baseline once, and only when it is new", () => {
  const baseline = baselineOf([{ id: "p0", name: "Old" }]);
  const created = { id: "p1", name: "Auto" };
  adoptServerChange(baseline, undefined, created);
  assert.deepEqual(diffRecords([{ id: "p0", name: "Old" }, created], baseline).changed, []);
  adoptServerChange(baseline, undefined, { id: "p0", name: "Overwritten" });
  assert.equal(baseline.get("p0"), JSON.stringify({ id: "p0", name: "Old" }));
  adoptServerChange(undefined, undefined, created); // no baseline yet: nothing to record
});
