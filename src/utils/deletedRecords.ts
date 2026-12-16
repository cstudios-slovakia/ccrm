// Recycle bin (sync-safety phase 2): typed client for /api/deleted_records_admin.php
// plus the pure helpers the Settings section uses. The contract lives here, in one place.

import type { Language } from "./translations";
import { localeCodeFor } from "./localTime.ts";

export const DELETED_RECORDS_ENDPOINT = "/api/deleted_records_admin.php";

// ── Contract types ──────────────────────────────────────────────────────────

export interface DeletedPerson {
  id: string;
  name: string;
}

export type NotRestorableReason = "no_snapshot" | "pruned" | "restored";

export type RestoreRefusalCode = "exists" | "already_restored" | "no_snapshot" | "pruned" | "parent_missing" | "error";

export interface DeletedItem {
  id: number;
  entity: string;
  entity_id: string;
  label: string | null;
  deleted_at: string;
  by: DeletedPerson | null;
  restored_at: string | null;
  restored_by: DeletedPerson | null;
  children: Record<string, number>;
  children_omitted: boolean;
  restorable: boolean;
  reason: NotRestorableReason | null;
}

export interface DeletedGroup {
  batch_id: string | null;
  count: number;
  restorable_count: number;
  restored_count: number;
  deleted_at: string;
  by: DeletedPerson | null;
  entities: Record<string, number>;
  items: DeletedItem[];
  items_more: boolean;
}

export interface DeletedListResponse {
  success: true;
  page: number;
  per_page: number;
  total_groups: number;
  entities: string[];
  people: DeletedPerson[];
  groups: DeletedGroup[];
}

export interface DeletedBatchResponse {
  success: true;
  batch_id: string;
  count: number;
  page: number;
  per_page: number;
  items: DeletedItem[];
}

export interface RestoredItem {
  id: number;
  entity: string;
  entity_id: string;
  label: string | null;
  children: Record<string, number>;
}

export interface SkippedItem {
  id: number;
  entity: string;
  label: string | null;
  code: Exclude<RestoreRefusalCode, "error">;
}

export interface RestoreResult {
  restored: RestoredItem[];
  skipped: SkippedItem[];
  message?: string;
}

export interface DeletedFilters {
  q: string;
  entity: string;
  by: string;
  from: string;
  to: string;
  includeRestored: boolean;
}

export const EMPTY_FILTERS: DeletedFilters = { q: "", entity: "", by: "", from: "", to: "", includeRestored: false };

/** A failed call: the HTTP status and the machine-readable code the server sent. */
export class DeletedRecordsError extends Error {
  status: number;
  code: string | null;
  constructor(status: number, code: string | null, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// ── Client ──────────────────────────────────────────────────────────────────

export function buildListQuery(filters: DeletedFilters, page: number, perPage: number): string {
  const p = new URLSearchParams({ action: "list", page: String(page), per_page: String(perPage) });
  if (filters.q.trim()) p.set("q", filters.q.trim());
  if (filters.entity) p.set("entity", filters.entity);
  if (filters.by) p.set("by", filters.by);
  if (filters.from) p.set("from", filters.from);
  if (filters.to) p.set("to", filters.to);
  p.set("include_restored", filters.includeRestored ? "1" : "0");
  return p.toString();
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    // Not JSON (a proxy page, a PHP fatal): reported by status below.
  }
  if (!res.ok || data.success !== true) {
    throw new DeletedRecordsError(
      res.status,
      typeof data.code === "string" ? data.code : null,
      typeof data.message === "string" ? data.message : `HTTP ${res.status}`,
    );
  }
  return data;
}

export async function fetchDeletedList(
  filters: DeletedFilters,
  page: number,
  perPage = 30,
  signal?: AbortSignal,
): Promise<DeletedListResponse> {
  const res = await fetch(`${DELETED_RECORDS_ENDPOINT}?${buildListQuery(filters, page, perPage)}`, {
    credentials: "same-origin",
    signal,
  });
  return (await readJson(res)) as unknown as DeletedListResponse;
}

export async function fetchDeletedBatch(
  batchId: string,
  includeRestored: boolean,
  page = 1,
  perPage = 50,
): Promise<DeletedBatchResponse> {
  const p = new URLSearchParams({
    action: "batch",
    batch_id: batchId,
    page: String(page),
    per_page: String(perPage),
    include_restored: includeRestored ? "1" : "0",
  });
  const res = await fetch(`${DELETED_RECORDS_ENDPOINT}?${p.toString()}`, { credentials: "same-origin" });
  return (await readJson(res)) as unknown as DeletedBatchResponse;
}

async function post(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch(DELETED_RECORDS_ENDPOINT, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return readJson(res);
}

export async function restoreRecord(id: number): Promise<RestoreResult> {
  const data = await post({ action: "restore", id });
  return { restored: (data.restored as RestoredItem[]) || [], skipped: [], message: data.message as string | undefined };
}

export async function restoreBatch(batchId: string): Promise<RestoreResult> {
  const data = await post({ action: "restore_batch", batch_id: batchId });
  return {
    restored: (data.restored as RestoredItem[]) || [],
    skipped: (data.skipped as SkippedItem[]) || [],
    message: data.message as string | undefined,
  };
}

// ── Texts ───────────────────────────────────────────────────────────────────

type L3 = { en: string; sk: string; hu: string };
const pick = (l: L3, lang: Language) => (lang === "sk" ? l.sk : lang === "hu" ? l.hu : l.en);

/** Slovak plural form for a count: 1 / 2-4 / 0 and 5+. */
export function skPlural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n);
  if (a === 1) return one;
  if (a >= 2 && a <= 4) return few;
  return many;
}

const ENTITY_LABELS: Record<string, L3> = {
  leads: { en: "Leads and clients", sk: "Leady a klienti", hu: "Érdeklődők és ügyfelek" },
  projects: { en: "Projects", sk: "Projekty", hu: "Projektek" },
  tasks: { en: "Tasks", sk: "Úlohy", hu: "Feladatok" },
  tickets: { en: "Tickets", sk: "Tikety", hu: "Jegyek" },
  invoices: { en: "Invoices", sk: "Faktúry", hu: "Számlák" },
  contacts: { en: "Contacts", sk: "Kontakty", hu: "Kapcsolattartók" },
  employees: { en: "Employees", sk: "Zamestnanci", hu: "Munkatársak" },
  suppliers: { en: "Suppliers", sk: "Dodávatelia", hu: "Beszállítók" },
  orders: { en: "Orders", sk: "Objednávky", hu: "Rendelések" },
  meetings: { en: "Meetings", sk: "Stretnutia", hu: "Megbeszélések" },
  timeline_events: { en: "Timeline entries", sk: "Záznamy časovej osi", hu: "Idővonal-bejegyzések" },
  documents: { en: "Documents", sk: "Dokumenty", hu: "Dokumentumok" },
  files: { en: "Files", sk: "Súbory", hu: "Fájlok" },
  notes: { en: "Notes", sk: "Poznámky", hu: "Jegyzetek" },
  time_entries: { en: "Time entries", sk: "Časové záznamy", hu: "Időbejegyzések" },
  financial_movements: { en: "Financial movements", sk: "Finančné pohyby", hu: "Pénzügyi mozgások" },
  inventory_items: { en: "Stock items", sk: "Skladové položky", hu: "Raktári tételek" },
  stock_movements: { en: "Stock movements", sk: "Skladové pohyby", hu: "Készletmozgások" },
  calendar_events: { en: "Calendar events", sk: "Udalosti v kalendári", hu: "Naptárbejegyzések" },
  vacations: { en: "Vacations", sk: "Dovolenky", hu: "Szabadságok" },
  lead_categories: { en: "Category links", sk: "Zaradenia do kategórií", hu: "Kategória-hozzárendelések" },
  task_comments: { en: "Task comments", sk: "Komentáre k úlohám", hu: "Feladat-megjegyzések" },
};

/** "some_table_name" -> "some table name" for tables without a translated label. */
export function humanizeTable(table: string): string {
  return String(table || "").replace(/_/g, " ").trim() || "?";
}

export function entityLabel(table: string, lang: Language): string {
  const l = ENTITY_LABELS[table];
  return l ? pick(l, lang) : humanizeTable(table);
}

/** "+12 Timeline entries, +2 Category links" for the dependent rows restored with a record. */
export function formatChildren(children: Record<string, number> | null | undefined, lang: Language): string {
  const parts = Object.entries(children || {})
    .filter(([, n]) => n > 0)
    .map(([table, n]) => `+${n} ${entityLabel(table, lang).toLowerCase()}`);
  return parts.join(", ");
}

const REASON_TEXT: Record<string, L3> = {
  no_snapshot: { en: "No snapshot kept", sk: "Bez uloženej kópie", hu: "Nincs mentett másolat" },
  pruned: { en: "Too old", sk: "Príliš starý", hu: "Túl régi" },
  restored: { en: "Restored", sk: "Obnovený", hu: "Visszaállítva" },
};

export function reasonLabel(reason: string | null, lang: Language): string {
  return reason && REASON_TEXT[reason] ? pick(REASON_TEXT[reason], lang) : "";
}

const REASON_HINT: Record<string, L3> = {
  no_snapshot: {
    en: "This record was deleted before the recycle bin kept copies, so it cannot be restored.",
    sk: "Tento záznam bol zmazaný skôr, než kôš ukladal kópie, preto sa nedá obnoviť.",
    hu: "Ez a rekord még azelőtt törlődött, hogy a kuka másolatot őrzött volna, ezért nem állítható vissza.",
  },
  pruned: {
    en: "The copy was removed after 30 days, so it cannot be restored.",
    sk: "Kópia sa po 30 dňoch odstránila, preto sa záznam nedá obnoviť.",
    hu: "A másolat 30 nap után törlődött, ezért a rekord nem állítható vissza.",
  },
  restored: {
    en: "This record has already been restored.",
    sk: "Tento záznam už bol obnovený.",
    hu: "Ez a rekord már vissza lett állítva.",
  },
};

export function reasonHint(reason: string | null, lang: Language): string {
  return reason && REASON_HINT[reason] ? pick(REASON_HINT[reason], lang) : "";
}

const CODE_TEXT: Record<string, L3> = {
  exists: {
    en: "A record with the same id already exists, so nothing was restored.",
    sk: "Záznam s rovnakým ID už existuje, preto sa nič neobnovilo.",
    hu: "Már létezik ilyen azonosítójú rekord, ezért nem történt visszaállítás.",
  },
  already_restored: {
    en: "This record has already been restored.",
    sk: "Tento záznam už bol obnovený.",
    hu: "Ez a rekord már vissza lett állítva.",
  },
  no_snapshot: {
    en: "No copy of this record was kept, so it cannot be restored.",
    sk: "Kópia tohto záznamu sa neuložila, preto sa nedá obnoviť.",
    hu: "Ennek a rekordnak nem maradt másolata, ezért nem állítható vissza.",
  },
  pruned: {
    en: "The copy is older than 30 days and was removed.",
    sk: "Kópia je staršia ako 30 dní a bola odstránená.",
    hu: "A másolat 30 napnál régebbi, ezért törlődött.",
  },
  parent_missing: {
    en: "The record it belongs to no longer exists. Restore that one first.",
    sk: "Záznam, ku ktorému patrí, už neexistuje. Najprv obnovte ten.",
    hu: "A rekord szülője már nem létezik. Először azt állítsa vissza.",
  },
  error: {
    en: "The record could not be restored.",
    sk: "Záznam sa nepodarilo obnoviť.",
    hu: "A rekordot nem sikerült visszaállítani.",
  },
  forbidden: {
    en: "You are not allowed to view or restore deleted records.",
    sk: "Na zobrazenie alebo obnovu zmazaných záznamov nemáte oprávnenie.",
    hu: "Nincs jogosultsága a törölt rekordok megtekintéséhez vagy visszaállításához.",
  },
  signed_out: {
    en: "Your session has ended. Sign in again.",
    sk: "Platnosť prihlásenia skončila. Prihláste sa znova.",
    hu: "A munkamenet lejárt. Jelentkezzen be újra.",
  },
  generic: {
    en: "Something went wrong. Try again.",
    sk: "Niečo sa pokazilo. Skúste to znova.",
    hu: "Valami hiba történt. Próbálja újra.",
  },
};

/** A refusal code (from a skipped row or a 409) as a translated sentence. */
export function codeMessage(code: string | null | undefined, lang: Language): string {
  return pick(CODE_TEXT[code && CODE_TEXT[code] ? code : "generic"], lang);
}

/**
 * Any failure as text for the person. 403 and 401 get their own wording; a coded refusal is
 * translated; only the generic `error` code shows the server's English sentence.
 */
export function errorMessage(err: unknown, lang: Language): string {
  if (err instanceof DeletedRecordsError) {
    if (err.status === 403) return codeMessage("forbidden", lang);
    if (err.status === 401) return codeMessage("signed_out", lang);
    if (err.code === "error") {
      const base = codeMessage("error", lang);
      return err.message && !/^HTTP \d+$/.test(err.message) ? `${base} (${err.message})` : base;
    }
    if (err.code && CODE_TEXT[err.code]) return codeMessage(err.code, lang);
  }
  return codeMessage("generic", lang);
}

export function recordsCount(n: number, lang: Language): string {
  if (lang === "sk") return `${n} ${skPlural(n, "záznam", "záznamy", "záznamov")}`;
  if (lang === "hu") return `${n} rekord`;
  return `${n} ${n === 1 ? "record" : "records"}`;
}

/** Heading of a batch row: "38 records deleted by one action". */
export function batchTitle(count: number, lang: Language): string {
  if (lang === "sk") return `Jednou akciou zmazané: ${recordsCount(count, lang)}`;
  if (lang === "hu") return `${recordsCount(count, lang)} törölve egy művelettel`;
  return `${recordsCount(count, lang)} deleted by one action`;
}

/** A group is a batch row when more than one record went in one action. */
export function isBatchGroup(g: Pick<DeletedGroup, "count" | "batch_id">): boolean {
  return g.count > 1 && !!g.batch_id;
}

export function itemTitle(item: Pick<DeletedItem, "label">, lang: Language): string {
  const l = (item.label || "").trim();
  return l || pick({ en: "(no name)", sk: "(bez názvu)", hu: "(név nélkül)" }, lang);
}

export function personName(p: DeletedPerson | null | undefined, lang: Language): string {
  return p && p.name ? p.name : pick({ en: "Unknown", sk: "Neznámy", hu: "Ismeretlen" }, lang);
}

/** Entity chips of a batch, largest first: [["leads", 30], ["projects", 8]]. */
export function entityBreakdown(entities: Record<string, number>): [string, number][] {
  return Object.entries(entities || {})
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** ISO UTC timestamp as a local date and 24h time ("16. 12. 2026 11:11"). */
export function formatWhen(iso: string | null | undefined, lang: Language): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const loc = localeCodeFor(lang);
  const date = d.toLocaleDateString(loc, { day: "numeric", month: "numeric", year: "numeric" });
  const time = d.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${date} ${time}`;
}

/** Whether a "Restore" button makes sense for a row. */
export function canRestoreItem(item: Pick<DeletedItem, "restorable" | "restored_at">): boolean {
  return item.restorable && !item.restored_at;
}

export interface RestoreSummary {
  restoredCount: number;
  skipped: SkippedItem[];
}

export function summarizeRestore(r: RestoreResult): RestoreSummary {
  return { restoredCount: r.restored.length, skipped: r.skipped };
}

/** Success line after a restore: "Record restored." / "Restored: 3". */
export function restoreSuccessText(restoredCount: number, lang: Language): string {
  if (restoredCount === 1) return pick({ en: "Record restored.", sk: "Záznam bol obnovený.", hu: "A rekord vissza lett állítva." }, lang);
  if (lang === "sk") return `Obnovených: ${restoredCount}`;
  if (lang === "hu") return `Visszaállítva: ${restoredCount}`;
  return `Restored: ${restoredCount}`;
}

export function skippedHeading(count: number, lang: Language): string {
  if (lang === "sk") return `Preskočených: ${count}`;
  if (lang === "hu") return `Kihagyva: ${count}`;
  return `Skipped: ${count}`;
}
