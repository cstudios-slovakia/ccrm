import assert from "node:assert/strict";
import test from "node:test";
import { activeFilterCount, countByGroup, emptyFilters, filterChips, filterDocuments, isUnlinked, matchesQuery, paginate, periodRange, queryDocuments, sortDocuments } from "./filter.ts";
import { groupDocuments } from "./group.ts";
import { identityT } from "./meta.ts";
import { doc } from "./testFixtures.ts";

const TODAY = "2026-12-12";
const ctx = { today: TODAY };
const f = (over: object) => ({ ...emptyFilters(), ...over });

const DOCS = [
  doc({ key: "a", kind: "invoice", group: "business", clientId: "c1", clientName: "Šimon s.r.o.", addedAt: "2026-12-12 09:00", format: "pdf", addedBy: "Peter", amount: 100,
    status: { key: "sent", label: "Sent", tone: "warn", group: "open" }, sent: { sent: true }, currency: "EUR", issued: {} as never }),
  doc({ key: "b", kind: "proforma", group: "business", clientId: "c1", clientName: "Šimon s.r.o.", addedAt: "2026-12-05 09:00", amount: 50,
    status: { key: "draft", label: "Draft", tone: "neutral", group: "draft" }, sent: { sent: false }, issued: {} as never }),
  doc({ key: "c", kind: "received_invoice", group: "received", projectId: "p1", projectName: "Strecha", addedAt: "2025-06-01 09:00", format: "image", validUntil: "2026-12-20" }),
  doc({ key: "d", kind: "task_file", group: "work", taskId: "t1", taskTitle: "Plán", addedAt: "2026-10-01", format: "office" }),
  doc({ key: "e", kind: "attachment", group: "attachments", addedAt: "2026-12-01", title: "Zmluva.pdf", indexKey: "2026_Zmluva.pdf" }),
];

test("group tab and counts: counts ignore only the group tab", () => {
  const filters = f({ group: "business", formats: ["pdf", "image"] });
  assert.deepEqual(filterDocuments(DOCS, filters, ctx).map(d => d.key), ["a"]);
  const counts = countByGroup(DOCS, filters, ctx);
  assert.equal(counts.business, 1);
  assert.equal(counts.received, 1);
  assert.equal(counts.work, 0);
  assert.equal(counts.all, 2);
});

test("kinds, clients, projects, tasks, uploaders, statuses", () => {
  assert.deepEqual(filterDocuments(DOCS, f({ kinds: ["proforma"] }), ctx).map(d => d.key), ["b"]);
  assert.deepEqual(filterDocuments(DOCS, f({ clientIds: ["c1"] }), ctx).map(d => d.key), ["a", "b"]);
  assert.deepEqual(filterDocuments(DOCS, f({ projectIds: ["p1"] }), ctx).map(d => d.key), ["c"]);
  assert.deepEqual(filterDocuments(DOCS, f({ taskIds: ["t1"] }), ctx).map(d => d.key), ["d"]);
  assert.deepEqual(filterDocuments(DOCS, f({ uploaders: ["Peter"] }), ctx).map(d => d.key), ["a"]);
  assert.deepEqual(filterDocuments(DOCS, f({ statuses: ["draft"] }), ctx).map(d => d.key), ["b"]);
});

test("period presets", () => {
  assert.deepEqual(periodRange("this_quarter", TODAY), { from: "2026-10-01", to: TODAY });
  assert.deepEqual(periodRange("last_year", TODAY), { from: "2025-01-01", to: "2025-12-31" });
  assert.deepEqual(periodRange("7d", "2026-01-03"), { from: "2025-12-27", to: "2026-01-03" });
  assert.deepEqual(filterDocuments(DOCS, f({ period: "today" }), ctx).map(d => d.key), ["a"]);
  assert.deepEqual(filterDocuments(DOCS, f({ period: "last_year" }), ctx).map(d => d.key), ["c"]);
  assert.deepEqual(filterDocuments(DOCS, f({ period: "custom", from: "2026-12-01", to: "2026-12-05" }), ctx).map(d => d.key), ["b", "e"]);
});

test("unlinked, expiring, not sent", () => {
  // Task files (group "work") are never unlinked; only assignable groups without client/lead/project are.
  assert.deepEqual(filterDocuments(DOCS, f({ onlyUnlinked: true }), ctx).map(d => d.key), ["e"]);
  assert.equal(isUnlinked(doc({ key: "hr", kind: "hr_file", group: "hr" })), false);
  assert.equal(isUnlinked(doc({ key: "ex", kind: "received_invoice", group: "received" })), true);
  assert.deepEqual(filterDocuments(DOCS, f({ expiringWithinDays: 30 }), ctx).map(d => d.key), ["c"]);
  // Beyond N days is excluded; an already expired document is included on purpose.
  assert.deepEqual(filterDocuments([...DOCS, doc({ key: "far", validUntil: "2027-03-01" }), doc({ key: "gone", validUntil: "2026-11-01" })], f({ expiringWithinDays: 30 }), ctx).map(d => d.key), ["c", "gone"]);
  assert.deepEqual(filterDocuments(DOCS, f({ expiringWithinDays: 3 }), ctx).map(d => d.key), []);
  assert.deepEqual(filterDocuments(DOCS, f({ notSent: true }), ctx).map(d => d.key), ["b"]);
});

test("text query ignores accents, case, spaces and punctuation over names, and server hits match too", () => {
  assert.equal(matchesQuery(DOCS[0], "simon"), true);
  // Punctuation is ignored: "sro" finds "s.r.o.", "simon-sro" finds "Šimon s.r.o.".
  assert.equal(matchesQuery(DOCS[0], "SIMON sro"), true);
  assert.equal(matchesQuery(DOCS[0], "simon-sro "), true);
  assert.equal(matchesQuery(DOCS[0], "SIMON novak"), false);
  assert.equal(matchesQuery(DOCS[3], "plan"), true);
  assert.equal(matchesQuery(DOCS[2], "strecha"), true);
  assert.equal(matchesQuery(DOCS[4], "xyz"), false);
  const hits = new Map([["2026_Zmluva.pdf", { snippet: "...xyz...", count: 2, page: 1 }]]);
  assert.deepEqual(filterDocuments(DOCS, f({ query: "xyz" }), { today: TODAY, hits }).map(d => d.key), ["e"]);
});

test("chips remove their own value only", () => {
  const filters = f({ kinds: ["invoice", "proforma"], onlyUnlinked: true, query: "abc", period: "30d" });
  const chips = filterChips(filters, identityT);
  assert.equal(chips.length, 5);
  assert.equal(activeFilterCount(filters), 5);
  const after = chips[0].remove(filters);
  assert.deepEqual(after.kinds, ["proforma"]);
  assert.equal(after.onlyUnlinked, true);
  assert.equal(chips.find(c => c.id === "period")!.remove(filters).period, "all");
});

test("sort is stable and paginate clamps", () => {
  assert.deepEqual(sortDocuments(DOCS, { key: "addedAt", dir: "asc" }).map(d => d.key), ["c", "d", "e", "b", "a"]);
  assert.deepEqual(sortDocuments(DOCS, { key: "amount", dir: "desc" }).slice(0, 2).map(d => d.key), ["a", "b"]);
  // Documents without an amount sort as lowest, never as NaN.
  assert.deepEqual(sortDocuments(DOCS, { key: "amount", dir: "asc" }).slice(-2).map(d => d.key), ["b", "a"]);
  const p = paginate([1, 2, 3, 4, 5], 9, 2);
  assert.deepEqual(p, { items: [5], page: 3, pageSize: 2, total: 5, pages: 3 });
  assert.equal(paginate([], 1, 10).pages, 1);
  const q = queryDocuments(DOCS, f({ group: "business" }), ctx, { key: "addedAt", dir: "desc" }, 1, 1);
  assert.deepEqual(q.items.map(d => d.key), ["a"]);
  assert.equal(q.total, 2);
});

test("groupDocuments by client sums issued and unpaid, unlinked last", () => {
  const groups = groupDocuments(DOCS, "client", identityT, "No client");
  assert.equal(groups[0].key, "c1");
  assert.equal(groups[0].count, 2);
  assert.equal(groups[0].issuedTotal, 100); // the draft proforma does not count
  assert.equal(groups[0].unpaidTotal, 100);
  assert.equal(groups[0].currency, "EUR");
  assert.equal(groups[groups.length - 1].key, "");
  assert.equal(groups[groups.length - 1].label, "No client");
  assert.deepEqual(groupDocuments(DOCS, "kind", identityT, "-").map(g => g.key).sort(), ["attachment", "invoice", "proforma", "received_invoice", "task_file"]);
  assert.equal(groupDocuments(DOCS, "project", identityT, "No project").at(-1)!.label, "No project");
});
