import { test } from "node:test";
import assert from "node:assert/strict";
import { allowedQuickAdd, QUICK_ADD_DEFS, storeQuickAddRequest, takeQuickAddRequest } from "./quickAdd.ts";

const memoryStore = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    size: () => data.size,
  };
};

test("every entry that navigates has a hash, and ids are unique", () => {
  for (const d of QUICK_ADD_DEFS) {
    if (d.via !== "direct") assert.ok(d.hash, `${d.id} needs a hash`);
  }
  assert.equal(new Set(QUICK_ADD_DEFS.map((d) => d.id)).size, QUICK_ADD_DEFS.length);
});

test("an entry needs the route open, its module visible and the edit right", () => {
  const allowed = allowedQuickAdd(
    {
      canOpenRoute: (r) => r !== "tickets",
      canEdit: (p) => p !== "financial",
    },
    ["warehouse"],
  );
  assert.ok(allowed.includes("lead"));
  assert.ok(allowed.includes("order"));
  assert.ok(!allowed.includes("ticket"), "route closed");
  assert.ok(!allowed.includes("income") && !allowed.includes("expense"), "view-only financial");
  assert.ok(!allowed.includes("goods_receipt") && !allowed.includes("warehouse_item"), "module hidden");
});

test("a request is taken once, only by a view that owns that form", () => {
  const store = memoryStore();
  storeQuickAddRequest("goods_receipt", store, 1_000);
  assert.equal(takeQuickAddRequest(["ticket"], store, 1_500), null, "another view leaves it alone");
  assert.equal(takeQuickAddRequest(["goods_receipt"], store, 2_000), "goods_receipt");
  assert.equal(takeQuickAddRequest(["goods_receipt"], store, 2_100), null, "consumed");
});

test("a stale request is dropped instead of opening a form on a later visit", () => {
  const store = memoryStore();
  storeQuickAddRequest("income", store, 1_000);
  assert.equal(takeQuickAddRequest(["income"], store, 1_000 + 60_000), null);
  assert.equal(store.size(), 0);
});

test("garbage in storage is ignored", () => {
  const store = memoryStore();
  store.setItem("ccrm_quick_add_request", "{not json");
  assert.equal(takeQuickAddRequest(["income"], store, 1), null);
});
