import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildTicketPerfIndex,
  getIndexedClientForTicket,
  getIndexedProjectName,
  getIndexedTicketType,
} from "./ticketPerfIndex.ts";

const typeOptions = [
  { value: "bug", label: "Bug" },
  { value: "question", label: "Question" },
  { value: "billing", label: "Billing" },
];

const leads = [
  { id: "lead-1", name: "Direct Lead" },
  { id: "client-1", name: "Direct Client" },
  { id: "lead-proj", name: "Project Lead" },
  { id: "client-proj", name: "Project Client" },
];

const projects = [
  { id: "p-named", name: "Acme Portal", leadId: "lead-proj", clientId: "client-proj" },
  { id: "p-unnamed", name: "   ", leadId: "lead-proj", clientId: "client-proj" },
  { id: "p-client-only", name: "", leadId: "missing", clientId: "client-proj" },
  { id: "p-empty", name: "", leadId: undefined, clientId: undefined },
];

test("buildTicketPerfIndex populates O(1) maps accurately", () => {
  const idx = buildTicketPerfIndex(typeOptions, projects, leads, "Untitled");
  assert.equal(idx.ticketTypesByValue.get("billing")?.label, "Billing");
  assert.equal(idx.projectsById.get("p-named")?.name, "Acme Portal");
  assert.equal(idx.leadsById.get("client-1")?.name, "Direct Client");
  assert.equal(idx.clientByProjectId.get("p-named")?.id, "lead-proj");
  assert.equal(idx.clientByProjectId.get("p-client-only")?.id, "client-proj");
  assert.equal(idx.clientByProjectId.get("p-empty"), undefined);
});

test("getIndexedProjectName matches display-name fallback rules", () => {
  const idx = buildTicketPerfIndex(typeOptions, projects, leads, "Untitled");
  assert.equal(getIndexedProjectName(idx, "p-named"), "Acme Portal");
  assert.equal(getIndexedProjectName(idx, "p-unnamed"), "Project Lead");
  assert.equal(getIndexedProjectName(idx, "p-client-only"), "Untitled");
  assert.equal(getIndexedProjectName(idx, "p-empty"), "Untitled");
  assert.equal(getIndexedProjectName(idx, "missing"), null);
  assert.equal(getIndexedProjectName(idx, null), null);
});

test("getIndexedClientForTicket enforces leadId > clientId > project.leadId > project.clientId precedence", () => {
  const idx = buildTicketPerfIndex(typeOptions, projects, leads, "Untitled");

  assert.equal(
    getIndexedClientForTicket(idx, { leadId: "lead-1", clientId: "client-1", projectId: "p-named" })?.id,
    "lead-1",
  );
  assert.equal(
    getIndexedClientForTicket(idx, { leadId: "missing", clientId: "client-1", projectId: "p-named" })?.id,
    "client-1",
  );
  assert.equal(
    getIndexedClientForTicket(idx, { leadId: undefined, clientId: "missing", projectId: "p-named" })?.id,
    "lead-proj",
  );
  assert.equal(
    getIndexedClientForTicket(idx, { leadId: undefined, clientId: undefined, projectId: "p-client-only" })?.id,
    "client-proj",
  );
  assert.equal(
    getIndexedClientForTicket(idx, { leadId: undefined, clientId: undefined, projectId: "p-empty" }),
    null,
  );
  assert.equal(
    getIndexedClientForTicket(idx, { leadId: undefined, clientId: undefined, projectId: "missing" }),
    null,
  );
});

test("getIndexedTicketType falls back to bug/default option", () => {
  const idx = buildTicketPerfIndex(typeOptions, projects, leads, "Untitled");
  assert.equal(getIndexedTicketType(idx, "question")?.label, "Question");
  assert.equal(getIndexedTicketType(idx, "unknown")?.label, "Bug");
  assert.equal(getIndexedTicketType(idx, undefined)?.label, "Bug");
});
