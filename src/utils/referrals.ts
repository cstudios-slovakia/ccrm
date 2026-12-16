/**
 * Referrals: who brought a lead, a client or a project to us, and whom a client brought.
 *
 * A lead and a project each carry `referralLeadId`, the id of a row of the shared `leads` list. That
 * row can be a client, or a pipeline lead belonging to one. Both mean the same person here, so every
 * id is folded into its **party**: a client row stands for itself, a lead stands for the client it is
 * linked to (`clientId`, else the same-name fallback of `resolveLinkedClient`), and a lead without a
 * client stands for itself. "Referred by Acme" therefore reads the same whichever Acme row was picked,
 * and Acme's detail page lists everything that any of its rows referred.
 *
 * A project without a referral of its own inherits the one of the lead it is paired with, so projects
 * converted before projects had the field still count.
 */
import type { Lead, Project } from "../types/index.ts";
import { isClientRecord } from "./clientRecord.ts";

type LeadRow = Pick<Lead, "id" | "name"> & Partial<Pick<Lead, "clientId" | "clientUnlinked" | "adjustment" | "referralLeadId" | "city">>;
type ProjectRow = Pick<Project, "id" | "name"> & Partial<Pick<Project, "leadId" | "clientId" | "referralLeadId">>;

/** One party a referrer brought, with its projects. `party` is null for a project paired with nobody. */
export interface ReferredParty<L extends LeadRow = Lead, P extends ProjectRow = Project> {
  key: string;
  party: L | null;
  /** The party's own lead rows that carry the referral (not the client row itself). */
  leads: L[];
  projects: P[];
}

export interface ReferralIndex<L extends LeadRow = Lead, P extends ProjectRow = Project> {
  row: (id: string | null | undefined) => L | null;
  /** The party row id a leads row stands for; an unknown id stands for itself. */
  partyIdOf: (id: string | null | undefined) => string | null;
  /** The referrer party of a lead (its own `referralLeadId`). */
  referrerOfLead: (lead: L) => L | null;
  /** The referrer party of a project: its own referral, else its paired lead's. */
  referrerOfProject: (project: P) => L | null;
  /** The party a project belongs to (its paired lead's party), or null. */
  partyOfProject: (project: P) => string | null;
  /** Everyone who referred this party (through any of its rows or projects). */
  referrersOf: (partyId: string | null | undefined) => L[];
  /** Everyone this party referred, grouped by the referred party. Never contains the party itself. */
  referredBy: (partyId: string | null | undefined) => ReferredParty<L, P>[];
}

const nameKey = (name?: string | null): string => (name || "").trim().toLowerCase();

export function buildReferralIndex<L extends LeadRow, P extends ProjectRow>(
  leads: readonly L[],
  projects: readonly P[],
): ReferralIndex<L, P> {
  const byId = new Map<string, L>();
  const clientByName = new Map<string, L>();
  for (const l of leads) {
    if (!l.id) continue;
    byId.set(l.id, l);
    if (isClientRecord(l)) {
      const k = nameKey(l.name);
      if (k && !clientByName.has(k)) clientByName.set(k, l);
    }
  }

  const row = (id: string | null | undefined) => (id ? byId.get(id) ?? null : null);
  const partyIdOf = (id: string | null | undefined): string | null => {
    if (!id) return null;
    const r = byId.get(id);
    if (!r || isClientRecord(r)) return id;
    if (r.clientId && byId.has(r.clientId)) return r.clientId;
    if (r.clientUnlinked) return id; // unlinked from its client on purpose: no name fallback
    return clientByName.get(nameKey(r.name))?.id ?? id;
  };

  const referralOfProject = (p: P): string | null =>
    (p.referralLeadId || "").trim() || (row(p.leadId || p.clientId)?.referralLeadId || "").trim() || null;
  const partyOfProject = (p: P) => partyIdOf(p.leadId || p.clientId);

  const referred = new Map<string, Map<string, ReferredParty<L, P>>>();
  const referrers = new Map<string, Set<string>>();
  const groupFor = (referrerId: string, key: string, party: L | null) => {
    let groups = referred.get(referrerId);
    if (!groups) referred.set(referrerId, (groups = new Map()));
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, party, leads: [], projects: [] }));
    return g;
  };
  const link = (referredPartyId: string | null, referrerId: string) => {
    if (!referredPartyId) return;
    let s = referrers.get(referredPartyId);
    if (!s) referrers.set(referredPartyId, (s = new Set()));
    s.add(referrerId);
  };

  for (const l of leads) {
    const ref = partyIdOf(l.referralLeadId);
    const self = partyIdOf(l.id);
    if (!ref || !self || ref === self) continue;
    const g = groupFor(ref, self, row(self));
    if (l.id !== self) g.leads.push(l);
    link(self, ref);
  }
  for (const p of projects) {
    const ref = partyIdOf(referralOfProject(p));
    if (!ref) continue;
    const self = partyOfProject(p);
    if (self === ref) continue;
    groupFor(ref, self ?? `project:${p.id}`, self ? row(self) : null).projects.push(p);
    link(self, ref);
  }

  return {
    row,
    partyIdOf,
    referrerOfLead: (l) => {
      const ref = partyIdOf(l.referralLeadId);
      return ref && ref !== partyIdOf(l.id) ? row(ref) : null;
    },
    referrerOfProject: (p) => {
      const ref = partyIdOf(referralOfProject(p));
      return ref && ref !== partyOfProject(p) ? row(ref) : null;
    },
    partyOfProject,
    referrersOf: (id) => {
      const s = id ? referrers.get(id) : undefined;
      return s ? Array.from(s, (r) => row(r)).filter((r): r is L => !!r) : [];
    },
    referredBy: (id) => {
      const groups = id ? referred.get(id) : undefined;
      if (!groups) return [];
      return Array.from(groups.values()).sort((a, b) =>
        (a.party?.name || a.projects[0]?.name || "").localeCompare(b.party?.name || b.projects[0]?.name || ""),
      );
    },
  };
}

/** The label of a referrer in a list or chip: name, and the city when there is one. */
export const referrerLabel = (r: Pick<Lead, "name"> & Partial<Pick<Lead, "city">>): string =>
  r.city ? `${r.name} (${r.city})` : r.name || "";
