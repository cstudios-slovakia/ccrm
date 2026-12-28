import type { FinancialRecord, InvoiceOffer, Lead, Project, ProjectType } from "../types";
import type { Language } from "./translations";
import { foldQuery, includesFolded } from "./searchText.ts";

export const SCOPE_SELECT_INITIAL_OPTIONS = 60;
export const SCOPE_SELECT_STEP_OPTIONS = 60;

/** Pre-indexes projects by `id` for O(1) lookups. */
export function buildProjectIndex(projects: readonly Project[]): Map<string, Project> {
  const map = new Map<string, Project>();
  for (const p of projects) map.set(p.id, p);
  return map;
}

/** Pre-indexes leads/clients by `id` for O(1) lookups. */
export function buildLeadIndex(leads: readonly Lead[]): Map<string, Lead> {
  const map = new Map<string, Lead>();
  for (const l of leads) map.set(l.id, l);
  return map;
}

/** Pre-indexes project types by `id` for O(1) lookups. */
export function buildProjectTypesById(projectTypes: readonly ProjectType[]): Map<string, ProjectType> {
  const map = new Map<string, ProjectType>();
  for (const pt of projectTypes) map.set(pt.id, pt);
  return map;
}

/** Groups non-archived projects by `leadId` so sibling inheritance checks run in O(1). */
export function buildActiveSiblingsByLeadId(projects: readonly Project[]): Map<string, Project[]> {
  const map = new Map<string, Project[]>();
  for (const p of projects) {
    if (p.archived || !p.leadId) continue;
    const list = map.get(p.leadId);
    if (list) list.push(p);
    else map.set(p.leadId, [p]);
  }
  return map;
}

/** Groups financial records by `projectId` for O(1) per-project billing lookups. */
export function buildFinancialsByProjectId(records: readonly FinancialRecord[]): Map<string, FinancialRecord[]> {
  const map = new Map<string, FinancialRecord[]>();
  for (const rec of records) {
    if (!rec.projectId) continue;
    const list = map.get(rec.projectId);
    if (list) list.push(rec);
    else map.set(rec.projectId, [rec]);
  }
  return map;
}

/** Groups invoices/offers by `leadId` for O(1) per-lead document lookups. */
export function buildInvoicesByLeadId(invoicesOffers: readonly InvoiceOffer[]): Map<string, InvoiceOffer[]> {
  const map = new Map<string, InvoiceOffer[]>();
  for (const io of invoicesOffers) {
    if (!io.leadId) continue;
    const list = map.get(io.leadId);
    if (list) list.push(io);
    else map.set(io.leadId, [io]);
  }
  return map;
}

/** Resolves the lead/client attached to a project using an O(1) Map lookup. */
export function resolveLeadForProject(
  project: Project | undefined | null,
  leadsById: ReadonlyMap<string, Lead>,
): Lead | undefined {
  if (!project) return undefined;
  return (
    (project.leadId ? leadsById.get(project.leadId) : undefined) ??
    (project.clientId ? leadsById.get(project.clientId) : undefined)
  );
}

/** Resolves the client attached to a financial record (falling back to the project's client/lead) in O(1). */
export function resolveClientForRecord(
  rec: Pick<FinancialRecord, "clientId">,
  project: Project | undefined | null,
  leadsById: ReadonlyMap<string, Lead>,
): Lead | undefined {
  return (
    (rec.clientId ? leadsById.get(rec.clientId) : undefined) ??
    (project?.clientId ? leadsById.get(project.clientId) : undefined) ??
    (project?.leadId ? leadsById.get(project.leadId) : undefined)
  );
}

/** Display title for a project scope badge/search haystack using an O(1) Map lookup. */
export function projectScopeLabel(
  project: Project | undefined | null,
  leadsById: ReadonlyMap<string, Lead>,
  fallbackId?: string,
): string {
  if (!project) return fallbackId ? `Projekt ${fallbackId.slice(0, 8)}` : "";
  const lead = resolveLeadForProject(project, leadsById);
  return lead ? `${lead.name} (${project.id.slice(0, 8)})` : `Projekt ${project.id.slice(0, 8)}`;
}

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

/**
 * Allocation-free localized calendar date formatter matching `formatDateLocalized`
 * default `{ day: "numeric", month: "numeric", year: "numeric" }` without creating
 * thousands of `Date` / `Intl.DateTimeFormat` instances during memo computation.
 */
export function formatDateFast(dateStr: string | undefined | null, lang: Language): string {
  if (!dateStr) return "";
  const s = dateStr.slice(0, 10);
  const parts = s.split("-");
  if (parts.length !== 3) return dateStr;
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!y || !m || !d) return dateStr;
  if (lang === "sk") return `${d}. ${m}. ${y}`;
  if (lang === "hu") return `${y}. ${pad2(m)}. ${pad2(d)}.`;
  return `${pad2(d)}/${pad2(m)}/${y}`;
}

/** Filters scope selector projects and non-archived clients using pre-indexed `leadsById`. */
export function filterScopeOptions(
  projects: readonly Project[],
  leads: readonly Lead[],
  leadsById: ReadonlyMap<string, Lead>,
  search: string,
): { projects: Project[]; leads: Lead[] } {
  const q = foldQuery(search);
  const visibleLeads = leads.filter((l) => !l.archived);
  if (!q) return { projects: projects as Project[], leads: visibleLeads };
  const matchedProjects = projects.filter((p) => {
    const lead = resolveLeadForProject(p, leadsById);
    return includesFolded(q, lead?.name, lead?.city, p.id);
  });
  const matchedLeads = visibleLeads.filter((l) => includesFolded(q, l.name, l.city, l.phone, l.email));
  return { projects: matchedProjects, leads: matchedLeads };
}

/** Caps rendered scope options across Projects + Clients to `limit` total items. */
export function partitionScopeOptions(
  filteredProjects: readonly Project[],
  filteredLeads: readonly Lead[],
  limit: number,
): {
  visibleProjects: readonly Project[];
  visibleLeads: readonly Lead[];
  totalCount: number;
  visibleCount: number;
  hasMore: boolean;
  remainingCount: number;
} {
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : SCOPE_SELECT_INITIAL_OPTIONS;
  const totalCount = filteredProjects.length + filteredLeads.length;
  const visibleProjects = filteredProjects.length <= safeLimit ? filteredProjects : filteredProjects.slice(0, safeLimit);
  const remainingForLeads = Math.max(0, safeLimit - visibleProjects.length);
  const visibleLeads = filteredLeads.length <= remainingForLeads ? filteredLeads : filteredLeads.slice(0, remainingForLeads);
  const visibleCount = visibleProjects.length + visibleLeads.length;
  const remainingCount = Math.max(0, totalCount - visibleCount);
  return {
    visibleProjects,
    visibleLeads,
    totalCount,
    visibleCount,
    hasMore: remainingCount > 0,
    remainingCount,
  };
}
