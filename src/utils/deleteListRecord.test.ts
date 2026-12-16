import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { deleteListRecordNow } from "./deleteListRecord.ts";
import { clearPendingDeletions, hasPendingDeletions } from "./pendingDeletions.ts";

beforeEach(() => clearPendingDeletions());
const settled = () => new Promise((r) => setTimeout(r, 20));

const run = async (status: "deleted" | "refused", collection: string) => {
  const realFetch = globalThis.fetch;
  const bodies: unknown[] = [];
  const toasts: string[] = [];
  globalThis.fetch = (async (_u: unknown, init?: RequestInit) => {
    const items = JSON.parse(String(init?.body)).items;
    bodies.push(items);
    return { ok: true, status: 200, json: async () => ({ results: items.map((i: object) => ({ ...i, status, code: status === "refused" ? "forbidden" : undefined })) }) };
  }) as typeof fetch;
  (globalThis as any).window = { showToast: (m: string) => { toasts.push(m); }, dispatchEvent: () => true, ccrmFlushSync: () => {} };
  let list = [{ id: "a" }, { id: "b" }, { id: "c" }];
  let applied = 0;
  try {
    deleteListRecordNow({
      collection, all: list, target: list[1], lang: "en",
      setRecords: (updater) => { list = updater(list); }, onApplied: () => { applied++; },
    });
    const afterApply = list.map((r) => r.id).join("");
    await settled();
    return { afterApply, final: list.map((r) => r.id).join(""), bodies, toasts, applied };
  } finally {
    globalThis.fetch = realFetch;
    delete (globalThis as any).window;
  }
};

test("a ticket removed from the list is deleted on the server right away", async () => {
  const out = await run("deleted", "tickets");
  assert.equal(out.afterApply, "ac");
  assert.equal(out.final, "ac");
  assert.deepEqual(out.bodies, [[{ entity: "ticket", id: "b" }]]);
  assert.equal(out.applied, 1);
  assert.equal(hasPendingDeletions(), false);
});

test("a support contract the server refuses comes back at its place, with the reason", async () => {
  const out = await run("refused", "supportContracts");
  assert.deepEqual(out.bodies, [[{ entity: "support_contract", id: "b" }]]);
  assert.equal(out.final, "abc");
  assert.deepEqual(out.toasts, ["Could not be deleted \u2014 You do not have permission for this."]);
});
