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
  /** Records of this action whose saved copy is incomplete (a very large record: some dependent rows were not kept). */
  omitted_count?: number;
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
  /** Dependent rows that could not be put back, per table (a parent they need is gone). */
  children_lost?: Record<string, number>;
  /** Links to other records that stayed empty because the record they pointed at is gone. */
  cleared_references?: number;
  /** The saved copy was incomplete when the record was deleted (it was too large to keep in full). */
  children_omitted?: boolean;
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

/** Progress of a batch restore: records handled so far out of the total that were waiting. */
export type RestoreProgress = (done: number, total: number) => void;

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

type PostFn = (body: Record<string, unknown>) => Promise<Record<string, unknown>>;

/** Records restored per request: a whole wipe is thousands, one request would time out. */
export const RESTORE_CHUNK = 100;

/**
 * Restores everything one action deleted, one chunk per request: the server restores the next
 * `RESTORE_CHUNK` records (its own transaction, safe to repeat) and says where to continue, until it is
 * done; then a final pass puts the "set empty" links back. `postFn` is injectable for tests.
 */
export async function runBatchRestore(batchId: string, onProgress?: RestoreProgress, postFn: PostFn = post): Promise<RestoreResult> {
  const restored: RestoredItem[] = [];
  const skipped: SkippedItem[] = [];
  let after = 0;
  let total = 0;
  let handled = 0;
  for (let guard = 0; guard < 5000; guard++) {
    const data = await postFn({ action: "restore_batch", batch_id: batchId, after_id: after, limit: RESTORE_CHUNK });
    if (guard === 0) total = Number(data.total) || 0;
    const got = (data.restored as RestoredItem[]) || [];
    const skip = (data.skipped as SkippedItem[]) || [];
    restored.push(...got);
    skipped.push(...skip);
    handled += got.length + skip.length;
    onProgress?.(Math.min(handled, total || handled), total || handled);
    const next = Number(data.next_after_id) || 0;
    if (data.done === true) break;
    if (next <= after) break; // the server made no progress: stop instead of looping forever
    after = next;
  }
  // The final pass: references a record's delete emptied (a task's client) are put back on rows restored in later chunks.
  let relinkAfter = 0;
  for (let guard = 0; guard < 5000; guard++) {
    const data = await postFn({ action: "relink_batch", batch_id: batchId, after_id: relinkAfter });
    const next = Number(data.next_after_id) || 0;
    if (data.done === true || next <= relinkAfter) break;
    relinkAfter = next;
  }
  return { restored, skipped, message: `${restored.length} restored.` };
}

export async function restoreBatch(batchId: string, onProgress?: RestoreProgress): Promise<RestoreResult> {
  return runBatchRestore(batchId, onProgress);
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

// ── What a restore could not do completely ──────────────────────────────────

export interface RestoreCaveats {
  /** Links to other records that stayed empty (the record they pointed at is gone). */
  clearedLinks: number;
  /** Dependent rows that could not be put back. */
  lostRows: number;
  /** Restored records whose saved copy was incomplete from the start. */
  incompleteRecords: number;
}

export function restoreCaveats(r: Pick<RestoreResult, "restored">): RestoreCaveats {
  let clearedLinks = 0;
  let lostRows = 0;
  let incompleteRecords = 0;
  for (const it of r.restored) {
    clearedLinks += it.cleared_references || 0;
    lostRows += Object.values(it.children_lost || {}).reduce((a, n) => a + n, 0);
    if (it.children_omitted) incompleteRecords += 1;
  }
  return { clearedLinks, lostRows, incompleteRecords };
}

/** The warning lines under a restore result; empty when everything came back whole. */
export function caveatLines(c: RestoreCaveats, lang: Language): string[] {
  const lines: string[] = [];
  if (c.incompleteRecords > 0) {
    lines.push(
      pick(
        {
          en: `${c.incompleteRecords} restored record(s) were too large to be saved in full when they were deleted: part of their dependent rows (for example timeline entries) did not come back.`,
          sk: `Počet obnovených záznamov, ktoré boli pri zmazaní príliš veľké na uloženie celé: ${c.incompleteRecords}. Časť ich závislých riadkov (napríklad záznamy časovej osi) sa nevrátila.`,
          hu: `${c.incompleteRecords} visszaállított rekord törléskor túl nagy volt a teljes mentéshez: a függő sorok egy része (például idővonal-bejegyzések) nem tért vissza.`,
        },
        lang,
      ),
    );
  }
  if (c.lostRows > 0) {
    lines.push(
      pick(
        {
          en: `${c.lostRows} dependent row(s) could not be put back because a record they need no longer exists.`,
          sk: `Počet závislých riadkov, ktoré sa nepodarilo vrátiť, lebo záznam, ktorý potrebujú, už neexistuje: ${c.lostRows}.`,
          hu: `${c.lostRows} függő sort nem sikerült visszaállítani, mert a hozzájuk szükséges rekord már nem létezik.`,
        },
        lang,
      ),
    );
  }
  if (c.clearedLinks > 0) {
    lines.push(
      pick(
        {
          en: `${c.clearedLinks} link(s) to other records stayed empty because the record they pointed at is gone.`,
          sk: `Počet odkazov na iné záznamy, ktoré ostali prázdne, lebo záznam, na ktorý smerovali, je preč: ${c.clearedLinks}.`,
          hu: `${c.clearedLinks} másik rekordra mutató hivatkozás üres maradt, mert a rekord, amelyre mutatott, már nincs meg.`,
        },
        lang,
      ),
    );
  }
  return lines;
}

/** Warning for a confirm dialog when the saved copy of a record (or of some records of an action) is incomplete. */
export function incompleteCopyNote(count: number, lang: Language): string {
  if (count <= 0) return "";
  return pick(
    {
      en:
        count === 1
          ? "This record was too large to be saved in full. It comes back, but part of its dependent rows (for example timeline entries) will be missing."
          : `${count} of these records were too large to be saved in full. They come back, but part of their dependent rows (for example timeline entries) will be missing.`,
      sk:
        count === 1
          ? "Tento záznam bol príliš veľký na uloženie celý. Obnoví sa, ale časť jeho závislých riadkov (napríklad záznamy časovej osi) bude chýbať."
          : `Počet záznamov, ktoré boli príliš veľké na uloženie celé: ${count}. Obnovia sa, ale časť ich závislých riadkov (napríklad záznamy časovej osi) bude chýbať.`,
      hu:
        count === 1
          ? "Ez a rekord túl nagy volt a teljes mentéshez. Visszaáll, de a függő sorok egy része (például idővonal-bejegyzések) hiányozni fog."
          : `${count} rekord túl nagy volt a teljes mentéshez. Visszaállnak, de a függő soraik egy része (például idővonal-bejegyzések) hiányozni fog.`,
    },
    lang,
  );
}

export function incompleteCopyLabel(lang: Language): string {
  return pick({ en: "Incomplete copy", sk: "Neúplná kópia", hu: "Hiányos másolat" }, lang);
}

/** "Restoring: 300 / 1370" while a batch restore runs. */
export function progressText(done: number, total: number, lang: Language): string {
  const head = pick({ en: "Restoring", sk: "Obnovuje sa", hu: "Visszaállítás" }, lang);
  return `${head}: ${done} / ${total}`;
}
