import assert from "node:assert/strict";
import test from "node:test";
import { readReturnRoute, returnKind, returnLabel, safeReturnRoute, withReturn } from "./returnRoute.ts";

const t = (en: string) => en;

test("a link from a record page carries that page as its origin", () => {
  assert.equal(withReturn("projects/p1", "#lead-42"), "projects/p1?from=lead-42");
  assert.equal(withReturn("#projects/p1?tab=tickets", "#lead-42?tab=notes"), "projects/p1?tab=tickets&from=lead-42%3Ftab%3Dnotes");
});

test("a link from a list or another non-record page carries nothing", () => {
  assert.equal(withReturn("projects/p1", "#leads"), "projects/p1");
  assert.equal(withReturn("projects/p1", "#settings/leads"), "projects/p1");
  assert.equal(withReturn("projects/p1", "#orders/new?customer=x"), "projects/p1");
});

test("a link to the same record (another tab) carries nothing", () => {
  assert.equal(withReturn("projects/p1?tab=orders", "#projects/p1?tab=tickets"), "projects/p1?tab=orders");
});

test("following the link straight back does not grow the chain", () => {
  const onProject = `#${withReturn("projects/p1", "#lead-42")}`;
  assert.equal(withReturn("lead-42", onProject), "lead-42");
  // lead → project → ticket, then the ticket's project link: back on the project, still returning to the lead.
  const onTicket = `#${withReturn("tickets/t1", onProject)}`;
  const backOnProject = withReturn("projects/p1?tab=tickets", onTicket);
  assert.equal(readReturnRoute(backOnProject), "lead-42");
});

test("the chain unwinds one step per back", () => {
  const onProject = withReturn("projects/p1", "#lead-42");
  const onTicket = withReturn("tickets/t1", `#${onProject}`);
  assert.equal(readReturnRoute(onTicket), onProject);
  assert.equal(readReturnRoute(onProject), "lead-42");
});

test("only record pages inside the app are accepted as an origin", () => {
  assert.equal(safeReturnRoute("javascript:alert(1)"), null);
  assert.equal(safeReturnRoute("https://evil.example/#lead-1"), null);
  assert.equal(safeReturnRoute("leads"), null);
  assert.equal(safeReturnRoute("#client-Acme%20s.r.o."), "client-Acme%20s.r.o.");
  assert.equal(readReturnRoute("#projects/p1?from=dashboard"), null);
});

test("kinds and labels", () => {
  assert.equal(returnKind("leads/abc"), "lead");
  assert.equal(returnKind("clients/Acme"), "client");
  assert.equal(returnKind("project-1"), "project");
  assert.equal(returnKind("ticket-1"), "ticket");
  assert.equal(returnKind("orders/o1?from=lead-1"), "order");
  assert.equal(returnKind("orders/new"), null);
  assert.equal(returnLabel("lead-1", t), "Back to lead");
  assert.equal(returnLabel("tickets/t1", t), "Back to ticket");
  assert.equal(returnLabel(null, t), null);
});
