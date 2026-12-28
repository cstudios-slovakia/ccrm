import type { FinancialRecord, InvoiceOffer, Lead, Project, ProjectType } from "../types/index.ts";
import { projectBilling, resolveProjectValueWithSource } from "./projectBilling.ts";
import { projectExpenseCosts } from "./performance/profitability.ts";
import { projectDisplayName } from "./projects.ts";

export interface ProjectPerfFinancials {
  totalBudget: number;
  invoiced: number;
  invoicable: number;
  stillToBePaid: number;
  /** Raw sum of non-cancelled project expense records (real + planned), prior to adding labour cost. */
  ledgerCosts: number;
  /** Rounded ledger costs (`Math.round(ledgerCosts * 100) / 100`). */
  costs: number;
  currency: string;
  hasValue: boolean;
  inheritedFromLead: boolean;
}

export interface ProjectPerfIndex {
  projectTypesById: Map<string, ProjectType>;
  leadsById: Map<string, Lead>;
  activeSiblingsByLeadId: Map<string, Project[]>;
  financialRecordsByProjectId: Map<string, FinancialRecord[]>;
  invoicesByLeadId: Map<string, InvoiceOffer[]>;
  financialsByProjectId: Map<string, ProjectPerfFinancials>;
}

/**
 * Builds O(P + L + F + I) lookup maps and precomputed project financial summaries
 * with 100% parity with `resolveProjectValueWithSource`, `projectBilling`, and
 * `projectExpenseCosts`.
 */
export function buildProjectPerfIndex(
  projects: readonly Project[],
  projectTypes: readonly ProjectType[],
  leads: readonly Lead[],
  financialRecords: readonly FinancialRecord[] = [],
  defaultCurrency: string = "EUR",
  netMode: boolean = false,
  invoicesOffers: readonly InvoiceOffer[] = [],
): ProjectPerfIndex {
  const projectTypesById = new Map<string, ProjectType>();
  for (const pt of projectTypes) {
    projectTypesById.set(pt.id, pt);
  }

  const leadsById = new Map<string, Lead>();
  for (const lead of leads) {
    leadsById.set(lead.id, lead);
  }

  const activeSiblingsByLeadId = new Map<string, Project[]>();
  for (const p of projects) {
    if (p.archived || !p.leadId) continue;
    let bucket = activeSiblingsByLeadId.get(p.leadId);
    if (!bucket) {
      bucket = [];
      activeSiblingsByLeadId.set(p.leadId, bucket);
    }
    bucket.push(p);
  }

  const financialRecordsByProjectId = new Map<string, FinancialRecord[]>();
  for (const rec of financialRecords) {
    if (!rec.projectId) continue;
    let bucket = financialRecordsByProjectId.get(rec.projectId);
    if (!bucket) {
      bucket = [];
      financialRecordsByProjectId.set(rec.projectId, bucket);
    }
    bucket.push(rec);
  }

  const invoicesByLeadId = new Map<string, InvoiceOffer[]>();
  for (const doc of invoicesOffers) {
    if (!doc.leadId) continue;
    let bucket = invoicesByLeadId.get(doc.leadId);
    if (!bucket) {
      bucket = [];
      invoicesByLeadId.set(doc.leadId, bucket);
    }
    bucket.push(doc);
  }

  const financialsByProjectId = new Map<string, ProjectPerfFinancials>();
  for (const p of projects) {
    const pType = projectTypesById.get(p.projectTypeId);
    const lead = p.leadId ? leadsById.get(p.leadId) : undefined;
    const siblingProjects = p.leadId ? (activeSiblingsByLeadId.get(p.leadId) ?? []) : [];
    const leadInvoices = lead ? (invoicesByLeadId.get(lead.id) ?? []) : [];

    const contract = resolveProjectValueWithSource(p, pType, lead, defaultCurrency, {
      siblingProjects,
      projectTypes,
      netMode,
      invoicesOffers: leadInvoices,
    });
    const records = financialRecordsByProjectId.get(p.id) ?? [];
    const billing = projectBilling(contract.value, records, p.id);
    const ledgerCosts = projectExpenseCosts(records, p.id, "all");

    financialsByProjectId.set(p.id, {
      totalBudget: contract.value,
      invoiced: billing.invoiced,
      invoicable: billing.notInvoiced,
      stillToBePaid: billing.stillToBePaid,
      ledgerCosts,
      costs: Math.round(ledgerCosts * 100) / 100,
      currency: contract.currency,
      hasValue: contract.value > 0,
      inheritedFromLead: contract.inheritedFromLead,
    });
  }

  return {
    projectTypesById,
    leadsById,
    activeSiblingsByLeadId,
    financialRecordsByProjectId,
    invoicesByLeadId,
    financialsByProjectId,
  };
}

/** O(1) display name helper delegating to `projectDisplayName`. */
export function displayNameForProject(
  p: Pick<Project, "name" | "leadId"> | undefined | null,
  leadsById: ReadonlyMap<string, Pick<Lead, "id" | "name">>,
  fallback: string,
): string {
  const lead = p?.leadId ? leadsById.get(p.leadId) : undefined;
  return projectDisplayName(p, lead ? [lead] : [], fallback);
}
