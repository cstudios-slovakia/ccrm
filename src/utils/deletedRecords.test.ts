import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DeletedRecordsError,
  batchTitle,
  buildListQuery,
  caveatLines,
  canRestoreItem,
  codeMessage,
  entityBreakdown,
  entityLabel,
  errorMessage,
  formatChildren,
  humanizeTable,
  incompleteCopyNote,
  isBatchGroup,
  itemTitle,
  personName,
  progressText,
  recordsCount,
  restoreCaveats,
  runBatchRestore,
  restoreSuccessText,
  skPlural,
  skippedHeading,
  EMPTY_FILTERS,
} from "./deletedRecords.ts";

test("buildListQuery sends only the filters that are set", () => {
  const q = new URLSearchParams(buildListQuery(EMPTY_FILTERS, 1, 30));
  assert.equal(q.get("action"), "list");
  assert.equal(q.get("include_restored"), "0");
  assert.equal(q.has("q"), false);
  const f = new URLSearchParams(
    buildListQuery({ q: " acme ", entity: "leads", by: "u1", from: "2026-12-01", to: "2026-12-16", includeRestored: true }, 2, 30),
  );
  assert.equal(f.get("q"), "acme");
  assert.equal(f.get("entity"), "leads");
  assert.equal(f.get("by"), "u1");
  assert.equal(f.get("page"), "2");
  assert.equal(f.get("include_restored"), "1");
});

test("a group is a batch row only with several records and a batch id", () => {
  assert.equal(isBatchGroup({ count: 38, batch_id: "b" }), true);
  assert.equal(isBatchGroup({ count: 1, batch_id: "b" }), false);
  assert.equal(isBatchGroup({ count: 5, batch_id: null }), false);
});

test("Slovak plurals", () => {
  assert.equal(skPlural(1, "záznam", "záznamy", "záznamov"), "záznam");
  assert.equal(skPlural(3, "záznam", "záznamy", "záznamov"), "záznamy");
  assert.equal(skPlural(38, "záznam", "záznamy", "záznamov"), "záznamov");
  assert.equal(recordsCount(0, "sk"), "0 záznamov");
  assert.equal(recordsCount(1, "en"), "1 record");
  assert.equal(batchTitle(38, "en"), "38 records deleted by one action");
  assert.equal(batchTitle(38, "sk"), "Jednou akciou zmazané: 38 záznamov");
});

test("restore texts", () => {
  assert.equal(restoreSuccessText(1, "sk"), "Záznam bol obnovený.");
  assert.equal(restoreSuccessText(3, "sk"), "Obnovených: 3");
  assert.equal(restoreSuccessText(3, "hu"), "Visszaállítva: 3");
  assert.equal(skippedHeading(2, "en"), "Skipped: 2");
});

test("entity labels fall back to a readable table name", () => {
  assert.equal(entityLabel("projects", "en"), "Projects");
  assert.equal(entityLabel("weird_new_table", "sk"), "weird new table");
  assert.equal(humanizeTable(""), "?");
});

test("dependent rows are listed and zero counts dropped", () => {
  assert.equal(formatChildren({ timeline_events: 12, lead_categories: 0, task_comments: 2 }, "en"), "+12 timeline entries, +2 task comments");
  assert.equal(formatChildren({}, "en"), "");
  assert.equal(formatChildren(null, "en"), "");
});

test("names, titles and breakdown", () => {
  assert.equal(itemTitle({ label: "  " }, "en"), "(no name)");
  assert.equal(itemTitle({ label: "ACME" }, "en"), "ACME");
  assert.equal(personName(null, "sk"), "Neznámy");
  assert.deepEqual(entityBreakdown({ projects: 8, leads: 30, x: 0 }), [["leads", 30], ["projects", 8]]);
});

test("canRestoreItem needs restorable and not restored", () => {
  assert.equal(canRestoreItem({ restorable: true, restored_at: null }), true);
  assert.equal(canRestoreItem({ restorable: true, restored_at: "2026-12-16T10:00:00Z" }), false);
  assert.equal(canRestoreItem({ restorable: false, restored_at: null }), false);
});

test("error codes map to translated text, English only for the generic error", () => {
  assert.equal(codeMessage("exists", "sk"), "Záznam s rovnakým ID už existuje, preto sa nič neobnovilo.");
  assert.equal(codeMessage("unknown-code", "en"), "Something went wrong. Try again.");
  assert.match(errorMessage(new DeletedRecordsError(403, null, "Forbidden"), "en"), /not allowed/);
  assert.match(errorMessage(new DeletedRecordsError(401, null, "x"), "en"), /Sign in/);
  assert.equal(errorMessage(new DeletedRecordsError(409, "pruned", "English log text"), "en"), "The copy is older than 30 days and was removed.");
  assert.match(errorMessage(new DeletedRecordsError(409, "error", "db gone"), "en"), /\(db gone\)/);
  assert.equal(errorMessage(new Error("net"), "hu"), "Valami hiba történt. Próbálja újra.");
});

test("a batch restore runs chunk after chunk until the server says done, then the final link pass", async () => {
  const calls: Record<string, unknown>[] = [];
  const total = 5;
  const post = async (body: Record<string, unknown>) => {
    calls.push(body);
    if (body.action === "relink_batch") return { success: true, relinked: 0, next_after_id: 0, done: true };
    const after = Number(body.after_id);
    // 5 records, 2 per chunk: ids 1..5
    const ids = [1, 2, 3, 4, 5].filter((i) => i > after).slice(0, 2);
    const next = ids.length ? ids[ids.length - 1] : after;
    return {
      success: true,
      total: [1, 2, 3, 4, 5].filter((i) => i > after).length,
      restored: ids.map((id) => ({ id, entity: "leads", entity_id: `l${id}`, label: null, children: {} })),
      skipped: [],
      next_after_id: next,
      done: next >= total,
    };
  };
  const progress: Array<[number, number]> = [];
  const r = await runBatchRestore("b1", (d, t) => progress.push([d, t]), post);
  assert.equal(r.restored.length, 5);
  assert.deepEqual(
    calls.map((c) => [c.action, c.after_id]),
    [
      ["restore_batch", 0],
      ["restore_batch", 2],
      ["restore_batch", 4],
      ["relink_batch", 0],
    ],
  );
  assert.deepEqual(progress[progress.length - 1], [5, 5]);
});

test("a batch restore stops when the server makes no progress instead of looping forever", async () => {
  let n = 0;
  const post = async (body: Record<string, unknown>) => {
    n++;
    if (body.action === "relink_batch") return { success: true, next_after_id: 0, done: true };
    return { success: true, total: 3, restored: [], skipped: [], next_after_id: 0, done: false };
  };
  const r = await runBatchRestore("b1", undefined, post);
  assert.equal(r.restored.length, 0);
  assert.ok(n < 10);
});

test("what a restore could not do completely is said, in three languages", () => {
  const c = restoreCaveats({
    restored: [
      { id: 1, entity: "leads", entity_id: "a", label: null, children: {}, cleared_references: 2, children_omitted: true },
      { id: 2, entity: "tasks", entity_id: "b", label: null, children: {}, children_lost: { timeline_events: 3 } },
      { id: 3, entity: "tasks", entity_id: "c", label: null, children: {} },
    ],
  });
  assert.deepEqual(c, { clearedLinks: 2, lostRows: 3, incompleteRecords: 1 });
  for (const lang of ["en", "sk", "hu"] as const) {
    const lines = caveatLines(c, lang);
    assert.equal(lines.length, 3);
    assert.ok(lines.every((l) => /\d/.test(l)));
  }
  assert.deepEqual(caveatLines({ clearedLinks: 0, lostRows: 0, incompleteRecords: 0 }, "en"), []);
  assert.equal(incompleteCopyNote(0, "en"), "");
  assert.match(incompleteCopyNote(1, "sk"), /príliš veľký/);
  assert.match(incompleteCopyNote(4, "hu"), /4 rekord/);
  assert.equal(progressText(300, 1370, "en"), "Restoring: 300 / 1370");
});
