import type { Lead, Project } from "../../types";
import { isClientRecord } from "../../utils/clientRecord.ts";
import { resolveLinkedClient } from "../../utils/leadClient.ts";
import { formatDuration, type TFn } from "../../utils/timeTracking.ts";

/** How many of the newest project ids count as "recent". */
export const RECENT_LIMIT = 5;

/** The client of a project, by id (its own client, or the client its lead is linked to), never by name. */
export const clientOfProject = (
  project: Project,
  leads: readonly Lead[],
  leadsById?: ReadonlyMap<string, Lead>,
): Lead | undefined => {
  const lookup = (id: string) => (leadsById ? leadsById.get(id) : leads.find((l) => l.id === id));
  if (project.clientId) {
    const c = lookup(project.clientId);
    if (c) return c;
  }
  const lead = project.leadId ? lookup(project.leadId) : undefined;
  if (!lead) return undefined;
  if (isClientRecord(lead)) return lead;
  if (lead.clientId) {
    const linked = lookup(lead.clientId);
    if (linked) return linked;
  }
  return resolveLinkedClient(lead, leads as Lead[]) ?? lead;
};

export interface PickerGroup {
  key: string;
  /** Null for the neutral group of projects without a client. */
  clientName: string | null;
  items: Project[];
}

/**
 * Each project once, under its client. Recent projects come first inside a group (newest first),
 * and groups holding a recent project come first; projects without a client sit last.
 */
export function groupProjects(
  visible: readonly Project[],
  leads: readonly Lead[],
  recentIds: readonly string[],
  nameOf: (p: Project) => string,
  leadsById?: ReadonlyMap<string, Lead>,
): PickerGroup[] {
  const map = leadsById ?? new Map(leads.map((l) => [l.id, l]));
  const rank = new Map(recentIds.slice(0, RECENT_LIMIT).map((id, i) => [id, i]));
  const labelById = new Map<string, string>();
  const byClient = new Map<string, PickerGroup>();
  for (const p of visible) {
    labelById.set(p.id, nameOf(p));
    const c = clientOfProject(p, leads, map);
    const key = c?.id ?? "_none";
    const group = byClient.get(key) ?? { key, clientName: c ? c.name ?? "" : null, items: [] };
    group.items.push(p);
    byClient.set(key, group);
  }
  const bestByKey = new Map<string, number>();
  for (const g of byClient.values()) {
    let best = Infinity;
    for (const p of g.items) {
      const r = rank.get(p.id) ?? Infinity;
      if (r < best) best = r;
    }
    bestByKey.set(g.key, best);
    g.items.sort(
      (a, b) =>
        (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) ||
        (labelById.get(a.id) ?? "").localeCompare(labelById.get(b.id) ?? ""),
    );
  }
  return [...byClient.values()].sort((a, b) => {
    if (a.clientName === null) return 1;
    if (b.clientName === null) return -1;
    const diff = (bestByKey.get(a.key) ?? Infinity) - (bestByKey.get(b.key) ?? Infinity);
    return (Number.isNaN(diff) ? 0 : diff) || (a.clientName ?? "").localeCompare(b.clientName ?? "");
  });
}

/** "Recent · 3:27 this week", "3:27 this week", "Recent · No time this week" or "No time this week". */
export function optionMeta(recent: boolean, weekSeconds: number | undefined, t: TFn): string {
  const mark = t("Recent", "Nedávne", "Legutóbbi");
  if (weekSeconds && weekSeconds > 0) {
    const time = `${formatDuration(weekSeconds)} ${t("this week", "tento týždeň", "ezen a héten")}`;
    return recent ? `${mark} · ${time}` : time;
  }
  const none = t("No time this week", "Tento týždeň bez času", "Ezen a héten nincs idő");
  return recent ? `${mark} · ${none}` : none;
}
