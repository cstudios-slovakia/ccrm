import assert from "node:assert/strict";
import test from "node:test";
import type { FinancialRecord, InvoiceOffer, Lead, Project } from "../types";
import {
  buildActiveSiblingsByLeadId,
  buildFinancialsByProjectId,
  buildInvoicesByLeadId,
  buildLeadIndex,
  buildProjectIndex,
  filterScopeOptions,
  formatDateFast,
  partitionScopeOptions,
  projectScopeLabel,
  resolveClientForRecord,
  resolveLeadForProject,
} from "./financePerfIndex.ts";

const lead = (id: string, name: string, extra: Partial<Lead> = {}): Lead =>
  ({ id, name, status: "new", value: 0, ...extra } as Lead);

const project = (id: string, extra: Partial<Project> = {}): Project =>
  ({ id, status: "active", ...extra } as Project);

test("index builders and O(1) lead/client resolvers", () => {
  const leads = [
    lead("l1", "Alpha", { city: "Bratislava" }),
    lead("c1", "Beta Client", { city: "Kosice" }),
    lead("l2", "Archived Lead", { archived: true }),
  ];
  const projects = [
    project("p1", { leadId: "l1", clientId: "c1" }),
    project("p2", { clientId: "c1" }),
    project("p3", { leadId: "l1", archived: true }),
    project("p4"),
  ];

  const projectsById = buildProjectIndex(projects);
  const leadsById = buildLeadIndex(leads);

  assert.equal(projectsById.get("p1")?.id, "p1");
  assert.equal(resolveLeadForProject(projects[0], leadsById)?.id, "l1");
  assert.equal(resolveLeadForProject(projects[1], leadsById)?.id, "c1");
  assert.equal(resolveLeadForProject(projects[3], leadsById), undefined);

  assert.equal(resolveClientForRecord({ clientId: "c1" }, projects[3], leadsById)?.id, "c1");
  assert.equal(resolveClientForRecord({ clientId: null }, projects[0], leadsById)?.id, "c1");
  assert.equal(resolveClientForRecord({ clientId: null }, project("px", { leadId: "l1" }), leadsById)?.id, "l1");
  assert.equal(projectScopeLabel(projects[0], leadsById), "Alpha (p1)");
  assert.equal(projectScopeLabel(projects[3], leadsById), "Projekt p4");

  const siblings = buildActiveSiblingsByLeadId(projects);
  assert.deepEqual(siblings.get("l1")?.map((p) => p.id), ["p1"]);
  assert.equal(siblings.get("l2"), undefined);
});

test("financial and invoice grouping helpers", () => {
  const records = [
    { id: "r1", projectId: "p1" },
    { id: "r2", projectId: "p1" },
    { id: "r3", projectId: null },
  ] as FinancialRecord[];
  const finByProj = buildFinancialsByProjectId(records);
  assert.deepEqual(finByProj.get("p1")?.map((r) => r.id), ["r1", "r2"]);
  assert.equal(finByProj.size, 1);

  const invoices = [
    { id: "i1", leadId: "l1" },
    { id: "i2", leadId: "" },
  ] as InvoiceOffer[];
  const invByLead = buildInvoicesByLeadId(invoices);
  assert.deepEqual(invByLead.get("l1")?.map((i) => i.id), ["i1"]);
  assert.equal(invByLead.size, 1);
});

test("filterScopeOptions excludes archived clients and matches folded text", () => {
  const leads = [
    lead("c1", "Kováč s.r.o.", { city: "Košice" }),
    lead("c2", "Hidden", { archived: true }),
  ];
  const projects = [project("proj-99", { clientId: "c1" })];
  const leadsById = buildLeadIndex(leads);

  const all = filterScopeOptions(projects, leads, leadsById, "");
  assert.equal(all.projects.length, 1);
  assert.equal(all.leads.length, 1);

  const byFolded = filterScopeOptions(projects, leads, leadsById, "kovac");
  assert.equal(byFolded.projects.length, 1);
  assert.equal(byFolded.leads.length, 1);

  const byId = filterScopeOptions(projects, leads, leadsById, "proj-99");
  assert.equal(byId.projects.length, 1);
  assert.equal(byId.leads.length, 0);
});

test("partitionScopeOptions caps combined projects and clients to limit", () => {
  const projects = Array.from({ length: 45 }, (_, i) => project(`p${i}`));
  const leads = Array.from({ length: 40 }, (_, i) => lead(`l${i}`, `Lead ${i}`));

  const first = partitionScopeOptions(projects, leads, 60);
  assert.equal(first.visibleProjects.length, 45);
  assert.equal(first.visibleLeads.length, 15);
  assert.equal(first.visibleCount, 60);
  assert.equal(first.totalCount, 85);
  assert.equal(first.remainingCount, 25);
  assert.equal(first.hasMore, true);

  const all = partitionScopeOptions(projects, leads, 120);
  assert.equal(all.visibleProjects.length, 45);
  assert.equal(all.visibleLeads.length, 40);
  assert.equal(all.hasMore, false);
  assert.equal(all.remainingCount, 0);
});

test("formatDateFast matches regional formats without Date allocation", () => {
  assert.equal(formatDateFast("2026-07-05T14:22:00Z", "sk"), "5. 7. 2026");
  assert.equal(formatDateFast("2026-07-05", "hu"), "2026. 07. 05.");
  assert.equal(formatDateFast("2026-07-05", "en"), "05/07/2026");
  assert.equal(formatDateFast("", "en"), "");
  assert.equal(formatDateFast("invalid", "sk"), "invalid");
});
