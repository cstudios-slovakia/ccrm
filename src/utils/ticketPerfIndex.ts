import type { Lead, Project, Ticket } from "../types";

export interface TicketTypeOptionLike {
  value: string;
}

export interface TicketPerfIndex<
  TType extends TicketTypeOptionLike = TicketTypeOptionLike,
  TProject extends Pick<Project, "id" | "name" | "leadId" | "clientId"> = Project,
  TLead extends Pick<Lead, "id" | "name"> = Lead,
> {
  ticketTypesByValue: Map<string, TType>;
  projectsById: Map<string, TProject>;
  leadsById: Map<string, TLead>;
  clientByProjectId: Map<string, TLead>;
  projectNameById: Map<string, string>;
  defaultTicketType: TType | undefined;
}

/**
 * Builds O(1) lookup maps for ticket filtering, list rows, and board cards.
 * Eliminates repeated `find()` scans over projects, leads, and type options.
 */
export function buildTicketPerfIndex<
  TType extends TicketTypeOptionLike,
  TProject extends Pick<Project, "id" | "name" | "leadId" | "clientId">,
  TLead extends Pick<Lead, "id" | "name">,
>(
  ticketTypeOptions: readonly TType[],
  projects: readonly TProject[],
  leads: readonly TLead[],
  untitledLabel: string,
): TicketPerfIndex<TType, TProject, TLead> {
  const ticketTypesByValue = new Map<string, TType>();
  for (const opt of ticketTypeOptions) {
    if (!ticketTypesByValue.has(opt.value)) ticketTypesByValue.set(opt.value, opt);
  }

  const leadsById = new Map<string, TLead>();
  for (const l of leads) {
    if (l.id && !leadsById.has(l.id)) leadsById.set(l.id, l);
  }

  const projectsById = new Map<string, TProject>();
  const clientByProjectId = new Map<string, TLead>();
  const projectNameById = new Map<string, string>();
  for (const p of projects) {
    if (!p.id) continue;
    if (!projectsById.has(p.id)) projectsById.set(p.id, p);

    if (!projectNameById.has(p.id)) {
      const own = String(p.name ?? "").trim();
      const leadName = p.leadId ? String(leadsById.get(p.leadId)?.name ?? "").trim() : "";
      projectNameById.set(p.id, own || leadName || untitledLabel);
    }

    if (!clientByProjectId.has(p.id)) {
      const linkedLead =
        (p.leadId ? leadsById.get(p.leadId) : undefined) ||
        (p.clientId ? leadsById.get(p.clientId) : undefined);
      if (linkedLead) clientByProjectId.set(p.id, linkedLead);
    }
  }

  return {
    ticketTypesByValue,
    projectsById,
    leadsById,
    clientByProjectId,
    projectNameById,
    defaultTicketType: ticketTypeOptions[0],
  };
}

/** O(1) lookup for a ticket's project display name. */
export function getIndexedProjectName<
  TType extends TicketTypeOptionLike,
  TProject extends Pick<Project, "id" | "name" | "leadId" | "clientId">,
  TLead extends Pick<Lead, "id" | "name">,
>(
  index: TicketPerfIndex<TType, TProject, TLead>,
  projectId?: string | null,
): string | null {
  if (!projectId) return null;
  return index.projectNameById.get(projectId) ?? null;
}

/**
 * O(1) lookup for the client/lead associated with a ticket.
 * Precedence matches legacy scan: `tk.leadId` -> `tk.clientId` -> `project.leadId` -> `project.clientId`.
 */
export function getIndexedClientForTicket<
  TType extends TicketTypeOptionLike,
  TProject extends Pick<Project, "id" | "name" | "leadId" | "clientId">,
  TLead extends Pick<Lead, "id" | "name">,
>(
  index: TicketPerfIndex<TType, TProject, TLead>,
  tk: Pick<Ticket, "leadId" | "clientId" | "projectId">,
): TLead | null {
  if (tk.leadId) {
    const direct = index.leadsById.get(tk.leadId);
    if (direct) return direct;
  }
  if (tk.clientId) {
    const direct = index.leadsById.get(tk.clientId);
    if (direct) return direct;
  }
  if (tk.projectId) {
    return index.clientByProjectId.get(tk.projectId) ?? null;
  }
  return null;
}

/** O(1) lookup for a ticket type option, falling back to `"bug"` default option. */
export function getIndexedTicketType<
  TType extends TicketTypeOptionLike,
  TProject extends Pick<Project, "id" | "name" | "leadId" | "clientId">,
  TLead extends Pick<Lead, "id" | "name">,
>(
  index: TicketPerfIndex<TType, TProject, TLead>,
  type?: string | null,
): TType | undefined {
  return index.ticketTypesByValue.get(type || "bug") ?? index.defaultTicketType;
}
