import assert from "node:assert/strict";
import test from "node:test";
import type { TimelineEvent } from "../types";
import { isInheritedMail, leadMailSource } from "./leadMailSource.ts";
import { mergeLeadTimeline } from "./mailTimeline.ts";

const ev = (id: string, over: Partial<TimelineEvent> = {}): TimelineEvent => ({
  id, type: "email", timestamp: "2026-12-01 10:00", title: id, content: "", ...over,
});
const client = {
  id: "client-1", name: "Acme", email: "info@acme.sk",
  timeline: [ev("email-1"), ev("note-1", { type: "note" })],
};
const lead = { id: "lead-1", name: "Acme web", clientId: "client-1", email: "" };

test("a lead without an e-mail shows its client's address and filed messages, not its notes", () => {
  const source = leadMailSource(lead, [lead, client]);
  assert.equal(source.address, "info@acme.sk");
  assert.equal(source.clientName, "Acme");
  assert.deepEqual(source.filed.map((e) => e.id), ["email-1"]);
  assert.ok(source.filed.every(isInheritedMail));
  assert.ok(!isInheritedMail(client.timeline[0]), "the client's own entry is not touched");
});

test("a lead with its own e-mail borrows nothing", () => {
  const own = { ...lead, email: " eva@x.sk " };
  assert.deepEqual(leadMailSource(own, [own, client]), { address: "eva@x.sk", clientName: null, filed: [] });
});

test("a same-name client without a link is never used", () => {
  const unlinked = { ...lead, name: "Acme", clientId: null };
  assert.deepEqual(leadMailSource(unlinked, [unlinked, client]), { address: "", clientName: null, filed: [] });
  assert.equal(leadMailSource({ ...lead, clientId: "gone" }, [client]).address, "");
  assert.equal(leadMailSource(null, [client]).address, "");
});

test("mail filed on a sibling lead counts only when it uses the client's address", () => {
  const same = { id: "lead-2", clientId: "client-1", email: "INFO@acme.sk", timeline: [ev("email-2")] };
  const other = { id: "lead-3", clientId: "client-1", email: "eva@acme.sk", timeline: [ev("email-3")] };
  const ids = leadMailSource(lead, [lead, client, same, other]).filed.map((e) => e.id);
  assert.deepEqual(ids.sort(), ["email-1", "email-2"]);
});

test("a client without an address still shows what was filed under it", () => {
  const source = leadMailSource(lead, [lead, { ...client, email: "" }, { id: "lead-2", clientId: "client-1", email: "", timeline: [ev("email-2")] }]);
  assert.equal(source.address, "");
  assert.deepEqual(source.filed.map((e) => e.id), ["email-1"]);
});

test("the live copy of a borrowed message does not duplicate it, and a hidden one stays out", () => {
  const { filed } = leadMailSource(lead, [lead, { ...client, timeline: [ev("email-1"), ev("email-9", { hidden: true })] }]);
  const live = ["email-1", "email-9", "email-5"].map((id) => ev(id, { inheritedFromClient: "Acme" }));
  const merged = mergeLeadTimeline(filed, live);
  assert.deepEqual(merged.map((e) => e.id), ["email-1", "email-5"]);
  assert.ok(merged.every(isInheritedMail));
});
