import assert from "node:assert/strict";
import test from "node:test";
import type { FinancialRecord, InvoiceOffer, Lead, Project, ProjectType } from "../types/index.ts";
import { projectBilling, resolveProjectValueWithSource } from "./projectBilling.ts";
import { projectExpenseCosts } from "./performance/profitability.ts";
import { projectDisplayName } from "./projects.ts";
import { buildProjectPerfIndex, displayNameForProject } from "./projectPerfIndex.ts";

const makeType = (id: string, extra: Partial<ProjectType> = {}): ProjectType => ({
  id,
  name: id,
  color: "#6366f1",
  icon: "Briefcase",
  hasTimeline: true,
  hasGantt: false,
  attributes: [],
  timelineEventTypes: [],
  ...extra,
});

const makeLead = (id: string, name: string, value?: number): Lead =>
  ({ id, name, value } as Lead);

const makeProject = (id: string, projectTypeId: string, extra: Partial<Project> = {}): Project =>
  ({
    id,
    projectTypeId,
    leadId: null,
    clientId: null,
    status: "active",
    managers: [],
    data: {},
    timeline: [],
    gantt: [],
    archived: false,
    ...extra,
  } as Project);

const makeRecord = (id: string, projectId: string, extra: Partial<FinancialRecord> = {}): FinancialRecord =>
  ({
    id,
    projectId,
    type: "income",
    status: "paid",
    title: id,
    amountPlanned: 0,
    amountReal: 0,
    issueDate: "2026-01-15",
    ...extra,
  } as FinancialRecord);

const makeInvoice = (id: string, leadId: string, extra: Partial<InvoiceOffer> = {}): InvoiceOffer =>
  ({
    id,
    leadId,
    type: "invoice",
    status: "sent",
    subtotal: 0,
    vatAmount: 0,
    totalPrice: 0,
    ...extra,
  } as InvoiceOffer);

const directFinancials = (
  p: Project,
  projects: Project[],
  projectTypes: ProjectType[],
  leads: Lead[],
  financialRecords: FinancialRecord[],
  defaultCurrency: string,
  netMode: boolean,
  invoicesOffers: InvoiceOffer[],
) => {
  const pType = projectTypes.find((pt) => pt.id === p.projectTypeId);
  const lead = p.leadId ? leads.find((l) => l.id === p.leadId) : undefined;
  const contract = resolveProjectValueWithSource(p, pType, lead, defaultCurrency, {
    siblingProjects: projects,
    projectTypes,
    netMode,
    invoicesOffers,
  });
  const billing = projectBilling(contract.value, financialRecords, p.id);
  const ledgerCosts = projectExpenseCosts(financialRecords, p.id, "all");
  return {
    totalBudget: contract.value,
    invoiced: billing.invoiced,
    invoicable: billing.notInvoiced,
    stillToBePaid: billing.stillToBePaid,
    ledgerCosts,
    costs: Math.round(ledgerCosts * 100) / 100,
    currency: contract.currency,
    hasValue: contract.value > 0,
    inheritedFromLead: contract.inheritedFromLead,
  };
};

test("buildProjectPerfIndex matches direct helpers across sibling inheritance, explicit 0, netMode, archived siblings, and missing lead", () => {
  const projectTypes = [
    makeType("t-money", {
      attributes: [{ id: "fee", name: "Fee", type: "money", required: false }],
    }),
    makeType("t-plain"),
  ];

  const leads = [
    makeLead("l-shared", "Shared Client", 5000),
    makeLead("l-explicit-zero", "Zero Client", 3000),
    makeLead("l-net", "Net Client", 1200),
    makeLead("l-arch-only", "Archived Only Client", 900),
    makeLead("l-with-explicit-sibling", "Mixed Sibling Client", 4000),
  ];

  const projects = [
    // Two active projects sharing l-shared without explicit values: only earliest inherits 5000.
    makeProject("p-shared-2", "t-plain", { leadId: "l-shared", createdAt: "2026-02-01" }),
    makeProject("p-shared-1", "t-plain", { leadId: "l-shared", createdAt: "2026-01-01" }),
    // Explicit value 0 overrides lead value 3000.
    makeProject("p-zero", "t-plain", { leadId: "l-explicit-zero", value: 0 }),
    // netMode converts matching gross invoice (1200 = 1000 + 200 VAT) to net 1000.
    makeProject("p-net", "t-plain", { leadId: "l-net" }),
    // Archived sibling alongside active sibling: archived must not inherit.
    makeProject("p-arch-with-active", "t-plain", { leadId: "l-shared", archived: true, createdAt: "2025-12-01" }),
    // Archived project with NO active siblings: matches direct resolveProjectValueWithSource parity.
    makeProject("p-arch-alone", "t-plain", { leadId: "l-arch-only", archived: true }),
    // Sibling with explicit money attribute blocks other sibling from inheriting lead value.
    makeProject("p-sib-explicit", "t-money", {
      leadId: "l-with-explicit-sibling",
      data: { fee: { amount: 2500, currency: "CZK" } },
    }),
    makeProject("p-sib-empty", "t-plain", { leadId: "l-with-explicit-sibling" }),
    // Missing / deleted leadId.
    makeProject("p-missing-lead", "t-plain", { leadId: "l-deleted", name: "Orphan" }),
    // Null leadId with no name.
    makeProject("p-no-lead", "t-plain", { leadId: null }),
  ];

  const financialRecords = [
    makeRecord("r1", "p-shared-1", { type: "income", status: "paid", amountReal: 2000 }),
    makeRecord("r2", "p-shared-1", { type: "income", status: "pending", amountPlanned: 1000 }),
    makeRecord("r3", "p-shared-1", { type: "income", status: "cancelled", amountPlanned: 9999 }),
    makeRecord("r4", "p-shared-1", { type: "expense", status: "paid", amountReal: 350.25 }),
    makeRecord("r5", "p-shared-1", { type: "expense", status: "pending", amountPlanned: 149.75 }),
    makeRecord("r6", "p-net", { type: "income", status: "partially_paid", amountReal: 400, amountPlanned: 1000 }),
    makeRecord("r7", "p-zero", { type: "expense", status: "paid", amountReal: 120.456 }),
    makeRecord("r8", "p-missing-lead", { type: "expense", status: "paid", amountReal: 75 }),
    // Unrelated record with no projectId must be ignored safely.
    { ...makeRecord("r-no-proj", "", { type: "income", amountReal: 500 }), projectId: undefined },
  ];

  const invoicesOffers = [
    makeInvoice("inv-1", "l-net", { status: "sent", subtotal: 1000, vatAmount: 200, totalPrice: 1200 }),
    makeInvoice("inv-cancelled", "l-shared", { status: "cancelled", subtotal: 100, vatAmount: 20, totalPrice: 5000 }),
  ];

  for (const netMode of [false, true]) {
    const idx = buildProjectPerfIndex(projects, projectTypes, leads, financialRecords, "EUR", netMode, invoicesOffers);

    assert.equal(idx.projectTypesById.size, projectTypes.length);
    assert.equal(idx.leadsById.size, leads.length);

    for (const p of projects) {
      const actual = idx.financialsByProjectId.get(p.id);
      const expected = directFinancials(p, projects, projectTypes, leads, financialRecords, "EUR", netMode, invoicesOffers);
      assert.deepEqual(actual, expected, `mismatch for ${p.id} (netMode=${netMode})`);

      assert.equal(
        displayNameForProject(p, idx.leadsById, "Fallback"),
        projectDisplayName(p, leads, "Fallback"),
        `displayName mismatch for ${p.id}`,
      );
    }

    // Spot-check key domain behaviors
    assert.equal(idx.financialsByProjectId.get("p-shared-1")?.inheritedFromLead, true);
    assert.equal(idx.financialsByProjectId.get("p-shared-1")?.totalBudget, 5000);
    assert.equal(idx.financialsByProjectId.get("p-shared-1")?.invoiced, 3000);
    assert.equal(idx.financialsByProjectId.get("p-shared-1")?.invoicable, 2000);
    assert.equal(idx.financialsByProjectId.get("p-shared-1")?.stillToBePaid, 3000);
    assert.equal(idx.financialsByProjectId.get("p-shared-1")?.costs, 500);
    assert.equal(idx.financialsByProjectId.get("p-shared-2")?.totalBudget, 0);
    assert.equal(idx.financialsByProjectId.get("p-shared-2")?.inheritedFromLead, false);
    assert.equal(idx.financialsByProjectId.get("p-zero")?.totalBudget, 0);
    assert.equal(idx.financialsByProjectId.get("p-zero")?.hasValue, false);
    assert.equal(idx.financialsByProjectId.get("p-zero")?.costs, 120.46);
    assert.equal(idx.financialsByProjectId.get("p-arch-with-active")?.totalBudget, 0);
    assert.equal(idx.financialsByProjectId.get("p-sib-explicit")?.currency, "CZK");
    assert.equal(idx.financialsByProjectId.get("p-sib-empty")?.totalBudget, 0);
    assert.equal(idx.financialsByProjectId.get("p-net")?.totalBudget, netMode ? 1000 : 1200);
  }
});

test("displayNameForProject handles undefined/null project and missing lead cleanly", () => {
  const leadsById = new Map<string, Lead>([["l1", makeLead("l1", "Acme")]]);
  assert.equal(displayNameForProject(null, leadsById, "Untitled"), "Untitled");
  assert.equal(displayNameForProject(undefined, leadsById, "Untitled"), "Untitled");
  assert.equal(displayNameForProject({ name: "Custom", leadId: "l1" }, leadsById, "Untitled"), "Custom");
  assert.equal(displayNameForProject({ name: "   ", leadId: "l1" }, leadsById, "Untitled"), "Acme");
  assert.equal(displayNameForProject({ name: "", leadId: "missing" }, leadsById, "Untitled"), "Untitled");
});
