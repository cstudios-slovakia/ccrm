/*
  Filters, chips, counts, text search, sorting and pagination of the documents
  registry. Everything here is pure; "today" is passed in.

  Counts per group respect every filter except the group tab itself, so the tabs
  show what a click would reveal.
*/

import type {
  DocumentFilters, DocumentGroup, DocumentHitMap, DocumentPeriodPreset, DocumentSort, RegistryDocument,
} from "../../types/documents.ts";
import { DEFAULT_DOCUMENT_FILTERS } from "../../types/documents.ts";
import {
  addDays, ALL_DOCUMENT_GROUPS, dateOnly, daysBetween, identityT, kindLabel, normalizeText,
} from "./meta.ts";
import type { Translate } from "./meta.ts";
import { foldSearch, searchWords } from "../searchText.ts";

/** A fresh copy of the default (no filter) state. */
export const emptyFilters = (): DocumentFilters => ({
  ...DEFAULT_DOCUMENT_FILTERS,
  kinds: [], clientIds: [], leadIds: [], projectIds: [], taskIds: [], ticketIds: [],
  uploaders: [], formats: [], statuses: [],
});

/** The filter state with whatever `partial` sets; missing fields keep their default (old saved views stay readable). */
export const normalizeFilters = (partial: Partial<DocumentFilters> | null | undefined): DocumentFilters => ({
  ...emptyFilters(),
  ...(partial ?? {}),
});

// ---- period -----------------------------------------------------------------

/** Inclusive date range ("YYYY-MM-DD") of a period preset; a null side is open; "all" is open on both. */
export const periodRange = (
  preset: DocumentPeriodPreset,
  today: string,
  custom?: { from?: string; to?: string },
): { from: string | null; to: string | null } => {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  switch (preset) {
    case "today": return { from: today, to: today };
    case "7d": return { from: addDays(today, -7), to: today };
    case "30d": return { from: addDays(today, -30), to: today };
    case "this_quarter": {
      const qStart = Math.floor((month - 1) / 3) * 3 + 1;
      return { from: `${year}-${String(qStart).padStart(2, "0")}-01`, to: today };
    }
    case "this_year": return { from: `${year}-01-01`, to: today };
    case "last_year": return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
    case "custom": return { from: custom?.from ? dateOnly(custom.from) : null, to: custom?.to ? dateOnly(custom.to) : null };
    default: return { from: null, to: null };
  }
};

// ---- predicates -------------------------------------------------------------

const hasAny = <T,>(selected: readonly T[], value: T | undefined | null): boolean =>
  selected.length === 0 || (value !== undefined && value !== null && selected.includes(value));

const ASSIGNABLE_GROUPS: ReadonlySet<string> = new Set(["business", "attachments", "received", "project"]);

/**
 * True when assigning the document makes sense and it has no client, lead or project. Task, ticket and
 * HR documents (and expense files) belong to their own record and are never "unlinked".
 */
export const isUnlinked = (doc: RegistryDocument): boolean =>
  ASSIGNABLE_GROUPS.has(doc.group) && !doc.clientId && !doc.leadId && !doc.projectId;

const haystack = (doc: RegistryDocument): string =>
  foldSearch([
    doc.title, doc.issued?.documentNumber, doc.fileName, doc.clientName, doc.projectName,
    doc.taskTitle, doc.ticketLabel, doc.personName,
  ].filter(Boolean).join(" "));

/**
 * Text match of a document: every word of the query must occur in the title,
 * number, file name, client, project, task/ticket label or person (case- and
 * accent-insensitive). A document the server found in the indexed text (`hits`)
 * matches as well.
 */
export const matchesQuery = (doc: RegistryDocument, query: string, hits?: DocumentHitMap): boolean => {
  const words = searchWords(query);
  if (words.length === 0) return true;
  if (hits?.has(doc.indexKey ?? doc.key)) return true;
  const hay = haystack(doc);
  return words.every(w => hay.includes(w));
};

export interface FilterContext {
  /** Local "YYYY-MM-DD". Used by the period and expiring filters. */
  today: string;
  /** Server full-text hits of the current query. */
  hits?: DocumentHitMap;
}

/** Whether a document passes the filters. `ignoreGroup` skips the group tab (used by the counts). */
export const matchesFilters = (
  doc: RegistryDocument,
  f: DocumentFilters,
  ctx: FilterContext,
  ignoreGroup = false,
): boolean => {
  if (!ignoreGroup && f.group !== "all" && doc.group !== f.group) return false;
  if (!hasAny(f.kinds, doc.kind)) return false;
  if (!hasAny(f.clientIds, doc.clientId)) return false;
  if (!hasAny(f.leadIds, doc.leadId)) return false;
  if (!hasAny(f.projectIds, doc.projectId)) return false;
  if (!hasAny(f.taskIds, doc.taskId)) return false;
  if (!hasAny(f.ticketIds, doc.ticketId)) return false;
  if (!hasAny(f.uploaders, doc.addedBy)) return false;
  if (!hasAny(f.formats, doc.format)) return false;
  if (f.statuses.length > 0 && !(doc.status && f.statuses.includes(doc.status.key))) return false;
  if (f.period !== "all") {
    const { from, to } = periodRange(f.period, ctx.today, f);
    const day = dateOnly(doc.addedAt);
    if (from && (!day || day < from)) return false;
    if (to && (!day || day > to)) return false;
  }
  if (f.onlyUnlinked && !isUnlinked(doc)) return false;
  if (f.expiringWithinDays !== null) {
    const left = doc.validUntil ? daysBetween(ctx.today, dateOnly(doc.validUntil)) : null;
    if (left === null || left > f.expiringWithinDays) return false;
  }
  if (f.notSent && !(doc.sent && !doc.sent.sent)) return false;
  return matchesQuery(doc, f.query, ctx.hits);
};

/** Documents that pass the filters, in their input order. */
export const filterDocuments = (
  docs: readonly RegistryDocument[],
  f: DocumentFilters,
  ctx: FilterContext,
): RegistryDocument[] => docs.filter(d => matchesFilters(d, f, ctx));

/** Count per group tab (plus `all`), respecting every filter except the group tab itself. */
export const countByGroup = (
  docs: readonly RegistryDocument[],
  f: DocumentFilters,
  ctx: FilterContext,
): Record<DocumentGroup | "all", number> => {
  const counts = { all: 0 } as Record<DocumentGroup | "all", number>;
  for (const g of ALL_DOCUMENT_GROUPS) counts[g] = 0;
  for (const doc of docs) {
    if (!matchesFilters(doc, f, ctx, true)) continue;
    counts.all += 1;
    counts[doc.group] += 1;
  }
  return counts;
};

// ---- chips ------------------------------------------------------------------

export interface FilterChip {
  /** Stable id, e.g. "kind:invoice". */
  id: string;
  label: string;
  /** Returns the filters without this chip's value. */
  remove: (f: DocumentFilters) => DocumentFilters;
}

/** How to show an id in a chip. */
export type ChipNameResolver = (type: "client" | "lead" | "project" | "task" | "ticket", id: string) => string | undefined;

const periodLabel = (p: Exclude<DocumentPeriodPreset, "all" | "custom">, t: Translate): string => {
  switch (p) {
    case "today": return t("Today", "Dnes", "Ma");
    case "7d": return t("Last 7 days", "Posledných 7 dní", "Utolsó 7 nap");
    case "30d": return t("Last 30 days", "Posledných 30 dní", "Utolsó 30 nap");
    case "this_quarter": return t("This quarter", "Tento štvrťrok", "Ez a negyedév");
    case "this_year": return t("This year", "Tento rok", "Idén");
    case "last_year": return t("Last year", "Minulý rok", "Tavaly");
  }
};

type ListField = "kinds" | "clientIds" | "leadIds" | "projectIds" | "taskIds" | "ticketIds" | "uploaders" | "formats" | "statuses";

/** One chip per active filter value (the group tab is not a chip). */
export const filterChips = (f: DocumentFilters, t: Translate = identityT, nameOf?: ChipNameResolver): FilterChip[] => {
  const chips: FilterChip[] = [];
  const multi = (field: ListField, prefix: string, label: (v: string) => string) => {
    for (const value of f[field] as string[]) {
      chips.push({
        id: `${prefix}:${value}`,
        label: label(value),
        remove: cur => ({ ...cur, [field]: (cur[field] as string[]).filter(v => v !== value) }),
      });
    }
  };
  multi("kinds", "kind", v => kindLabel(v as never, t));
  multi("clientIds", "client", v => nameOf?.("client", v) ?? v);
  multi("leadIds", "lead", v => nameOf?.("lead", v) ?? v);
  multi("projectIds", "project", v => nameOf?.("project", v) ?? v);
  multi("taskIds", "task", v => nameOf?.("task", v) ?? v);
  multi("ticketIds", "ticket", v => nameOf?.("ticket", v) ?? v);
  multi("uploaders", "uploader", v => v);
  multi("formats", "format", v => v.toUpperCase());
  multi("statuses", "status", v => v);
  if (f.period !== "all") {
    const label = f.period === "custom"
      ? [f.from, f.to].filter(Boolean).join(" – ") || t("Custom period", "Vlastné obdobie", "Egyéni időszak")
      : periodLabel(f.period, t);
    chips.push({ id: "period", label, remove: cur => ({ ...cur, period: "all", from: undefined, to: undefined }) });
  }
  if (f.onlyUnlinked) chips.push({ id: "unlinked", label: t("Unlinked", "Nepriradené", "Nem hozzárendelt"), remove: cur => ({ ...cur, onlyUnlinked: false }) });
  if (f.expiringWithinDays !== null) {
    chips.push({
      id: "expiring",
      label: t(
        `Expiring or expired within ${f.expiringWithinDays} d`,
        `Končí alebo skončila do ${f.expiringWithinDays} dní`,
        `${f.expiringWithinDays} napon belül lejár vagy lejárt`,
      ),
      remove: cur => ({ ...cur, expiringWithinDays: null }),
    });
  }
  if (f.notSent) chips.push({ id: "not-sent", label: t("Not sent", "Neodoslané", "Nem elküldött"), remove: cur => ({ ...cur, notSent: false }) });
  if (f.query.trim()) chips.push({ id: "query", label: `"${f.query.trim()}"`, remove: cur => ({ ...cur, query: "" }) });
  return chips;
};

/** Number of active filters, group tab excluded. */
export const activeFilterCount = (f: DocumentFilters): number => filterChips(f).length;

// ---- sort and pagination ----------------------------------------------------

const sortValue = (doc: RegistryDocument, key: DocumentSort["key"]): string | number => {
  switch (key) {
    case "title": return normalizeText(doc.title);
    case "client": return normalizeText(doc.clientName ?? "");
    case "amount": return doc.amount ?? Number.NEGATIVE_INFINITY;
    case "kind": return doc.kind;
    case "status": return doc.status?.key ?? "";
    default: return doc.addedAt;
  }
};

/** A sorted copy; ties fall back to newest first, then the key, so the order is stable. */
export const sortDocuments = (docs: readonly RegistryDocument[], sort: DocumentSort): RegistryDocument[] => {
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...docs].sort((a, b) => {
    const va = sortValue(a, sort.key);
    const vb = sortValue(b, sort.key);
    const cmp = typeof va === "number" && typeof vb === "number"
      ? (va < vb ? -1 : va > vb ? 1 : 0)
      : String(va).localeCompare(String(vb));
    if (cmp !== 0) return cmp * sign;
    return b.addedAt.localeCompare(a.addedAt) || a.key.localeCompare(b.key);
  });
};

export interface Page<T> {
  items: T[];
  /** 1-based, clamped into range. */
  page: number;
  pageSize: number;
  total: number;
  pages: number;
}

/** One page of `items`; `page` is 1-based and clamped, an empty list has one empty page. */
export const paginate = <T,>(items: readonly T[], page: number, pageSize: number): Page<T> => {
  const size = Math.max(1, Math.floor(pageSize) || 1);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  return { items: items.slice((current - 1) * size, current * size), page: current, pageSize: size, total: items.length, pages };
};

/** Filter, sort and paginate in one call; `matches` is the whole filtered, sorted list. */
export const queryDocuments = (
  docs: readonly RegistryDocument[],
  f: DocumentFilters,
  ctx: FilterContext,
  sort: DocumentSort,
  page: number,
  pageSize: number,
): Page<RegistryDocument> & { matches: RegistryDocument[] } => {
  const matches = sortDocuments(filterDocuments(docs, f, ctx), sort);
  return { ...paginate(matches, page, pageSize), matches };
};
