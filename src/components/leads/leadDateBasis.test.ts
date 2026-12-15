import test from "node:test";
import assert from "node:assert/strict";
import { leadDateInRange, leadDateOf } from "./leadDateBasis.ts";
import type { Lead } from "../../types";

const lead = (over: Partial<Lead> = {}): Lead =>
  ({
    id: "lead-1",
    name: "Acme",
    city: "",
    clientType: "business",
    status: "new",
    source: "web",
    owner: "Eva",
    value: 0,
    createdAt: "2026-08-21",
    timeline: [
      { id: "a", type: "offer", timestamp: "2026-09-02 10:00", title: "", content: "" },
      { id: "b", type: "offer", timestamp: "2026-10-15 09:30", title: "", content: "" },
      { id: "c", type: "status_change", timestamp: "2026-09-20 12:00", title: "", content: "" },
      { id: "d", type: "note", timestamp: "2026-11-03 08:00", title: "", content: "" },
    ],
    ...over,
  }) as Lead;

const d = (y: number, m: number, day: number) => new Date(y, m - 1, day);

test("each basis reads its own date", () => {
  const l = lead();
  assert.equal(leadDateOf(l, "created"), "2026-08-21");
  assert.equal(leadDateOf(l, "offer"), "2026-10-15");
  assert.equal(leadDateOf(l, "stage"), "2026-09-20");
  assert.equal(leadDateOf(l, "activity"), "2026-11-03");
});

test("the same range keeps or drops a lead depending on the basis", () => {
  const l = lead();
  const [start, end] = [d(2026, 10, 1), d(2026, 10, 31)];
  assert.equal(leadDateInRange(l, "offer", start, end), true);
  assert.equal(leadDateInRange(l, "created", start, end), false);
  assert.equal(leadDateInRange(l, "activity", start, end), false);
});

test("both ends are inclusive and either may be open", () => {
  const l = lead();
  assert.equal(leadDateInRange(l, "created", d(2026, 8, 21), d(2026, 8, 21)), true);
  assert.equal(leadDateInRange(l, "created", d(2026, 8, 22), null), false);
  assert.equal(leadDateInRange(l, "created", null, d(2026, 8, 20)), false);
  assert.equal(leadDateInRange(l, "created", null, null), true);
});

test("a lead without that date never matches a range", () => {
  const bare = lead({ timeline: [] });
  assert.equal(leadDateOf(bare, "offer"), null);
  assert.equal(leadDateOf(bare, "stage"), null);
  assert.equal(leadDateInRange(bare, "offer", d(2026, 1, 1), d(2026, 12, 31)), false);
  // Activity falls back to the creation date, so it always has one.
  assert.equal(leadDateOf(bare, "activity"), "2026-08-21");
});

test("an ISO creation stamp reads as its day", () => {
  assert.equal(leadDateOf(lead({ createdAt: "2026-10-31T23:10:00.000Z" }), "created"), "2026-10-31");
});
