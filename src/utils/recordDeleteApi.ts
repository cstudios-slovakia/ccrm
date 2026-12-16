/**
 * The browser side of api/record_delete.php (docs/SYNC-SAFETY.md, phase 4).
 *
 * A save never deletes. When the user deletes a record the UI removes it at once, shows the Undo toast,
 * and when that window closes this module asks the server to delete the records it names, by id. The
 * server checks each one against what the signed-in person may delete and answers per record.
 *
 * Pure of React and of the DOM except `fetch` / `document`, so it is unit-tested with `node --test`.
 */
import { DELETE_REQUEST_TIMEOUT_MS, fetchWithTimeout, isPageClosing } from "./syncOrder.ts";

/** Sync collection key -> the entity name api/record_delete.php knows it by. */
export const RECORD_DELETE_ENTITY: Readonly<Record<string, string>> = {
  leads: "lead", // the server decides lead or client from the row itself
  projects: "project",
  projectTypes: "project_type",
  recurringTasks: "recurring_task",
  meetingNotes: "meeting",
  customDashboards: "custom_dashboard",
  warehouses: "warehouse",
  suppliers: "supplier",
  warehouseItems: "inventory_item",
  warehouseBatches: "warehouse_batch",
  warehouseMovements: "warehouse_movement",
  financialCategories: "financial_category",
  financialRecords: "financial_movement",
  clientCategories: "client_category",
  clientContacts: "client_contact",
  offerCategories: "offer_category",
  invoicesOffers: "invoice_offer",
  aiCustomTemplates: "offer_template",
  employees: "employee",
  employeeSalaries: "employee_salary",
  employeeVacations: "vacation",
  orders: "order",
  supportContracts: "support_contract",
  tickets: "ticket",
  users: "user",
};

/**
 * Collections that leave the UI without a request of this kind, and why:
 *   tasks            deleted by api/task.php (the call site's onCommit)
 *   warehouseStock   rows of a warehouse or an item; the database cascades them
 * Any other collection passed to a deletion must be in RECORD_DELETE_ENTITY: {@link deletionProblem} fails
 * the deletion otherwise, so a new collection cannot be forgotten silently.
 */
export const OWN_ENDPOINT_COLLECTIONS: ReadonlySet<string> = new Set(["tasks", "warehouseStock"]);

const UE_PREFIX = "unifiedEntriesData:";

export interface DeleteItem {
  entity: string;
  id: string;
  /** Unified entry (registry) id, for `unified_entry_row` only. */
  registry?: string;
  /**
   * `financial_movement` only: delete it only if no money is recorded against it. Set for the ledger entry an
   * invoice owns (invoiceFinanceBridge), which the tab judged unsettled from its own, possibly stale, copy.
   */
  onlyIfUnsettled?: boolean;
}

/** `kept`: the server did not delete it on purpose (a ledger entry that was settled meanwhile): not a failure. */
export type DeleteStatus = "deleted" | "not_found" | "refused" | "failed" | "kept";

export interface DeleteOutcome {
  item: DeleteItem;
  status: DeleteStatus;
  message?: string;
  /** The server's reason as a code (forbidden, in_use, ...), translated by the app; see undoMessages.ts. */
  code?: string;
}

export interface DeleteGroupInput {
  /** Sync collection key, or `unifiedEntriesData:<entryId>`. */
  key: string;
  records: ReadonlyArray<unknown>;
  /** See {@link DeleteItem.onlyIfUnsettled}. */
  onlyIfUnsettled?: boolean;
}

const idOf = (record: unknown): string | null => {
  const id = record && typeof record === "object" ? (record as { id?: unknown }).id : null;
  return id == null || id === "" ? null : String(id);
};

/** The requests a set of deleted records needs, in order, without duplicates. Unmapped collections give none. */
export function deleteItemsFor(groups: ReadonlyArray<DeleteGroupInput>): DeleteItem[] {
  const items: DeleteItem[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    let entity: string | undefined;
    let registry: string | undefined;
    if (group.key.startsWith(UE_PREFIX)) {
      entity = "unified_entry_row";
      registry = group.key.slice(UE_PREFIX.length);
    } else {
      entity = RECORD_DELETE_ENTITY[group.key];
    }
    if (!entity) continue;
    for (const record of group.records) {
      const id = idOf(record);
      if (id == null) continue;
      const mark = `${entity}\u0000${registry ?? ""}\u0000${id}`;
      if (seen.has(mark)) continue;
      seen.add(mark);
      items.push(registry ? { entity, id, registry } : group.onlyIfUnsettled ? { entity, id, onlyIfUnsettled: true } : { entity, id });
    }
  }
  return items;
}

/**
 * Why a set of deletions cannot be sent, or null when every record is either sent by name or has its own
 * endpoint. "Had records, produced no request" must never look like success: the record would leave the screen
 * and nothing would reach the server.
 */
export function deletionProblem(groups: ReadonlyArray<DeleteGroupInput>): string | null {
  for (const group of groups) {
    if (group.records.length === 0 || OWN_ENDPOINT_COLLECTIONS.has(group.key)) continue;
    if (!group.key.startsWith(UE_PREFIX) && !RECORD_DELETE_ENTITY[group.key]) {
      return `collection "${group.key}" has no delete endpoint (add it to RECORD_DELETE_ENTITY)`;
    }
    if (group.records.some((r) => idOf(r) == null)) return `a record of "${group.key}" has no id`;
  }
  return null;
}

/** The server accepts 500 records a request; stay well below it. */
export const DELETE_CHUNK = 200;

type Fetch = (input: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "status" | "json">>;

interface ServerResult {
  entity?: unknown;
  id?: unknown;
  status?: unknown;
  message?: unknown;
  code?: unknown;
}

const failedFor = (items: DeleteItem[], message: string, code = "network"): DeleteOutcome[] =>
  items.map((item) => ({ item, status: "failed" as const, message, code }));

/** What the browser lets a "keepalive" request carry in total (64 KiB for all in flight); stay below it. */
const KEEPALIVE_BUDGET = 60000;

async function sendChunk(doFetch: Fetch, chunk: DeleteItem[], body: string, keepalive: boolean, timeoutMs: number): Promise<DeleteOutcome[]> {
  try {
    // A page that is closing cannot wait for a timeout; every other request ends by itself (syncOrder.ts).
    const res = await fetchWithTimeout(
      doFetch,
      "/api/record_delete.php",
      { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive },
      isPageClosing() ? 0 : timeoutMs,
    );
    let data: { results?: ServerResult[]; message?: unknown } | null = null;
    try {
      data = await res.json();
    } catch {
      /* not JSON */
    }
    if (!res.ok || !data || !Array.isArray(data.results)) {
      const why = typeof data?.message === "string" && data.message ? data.message : `HTTP ${res.status}`;
      return failedFor(chunk, why, "http");
    }
    // The server answers in the order asked; match by entity and id all the same, so an answer that
    // left a record out (or came back reordered) never gets read as the next record's outcome.
    const answers = new Map<string, ServerResult>();
    for (const r of data.results) answers.set(`${String(r?.entity)}\u0000${String(r?.id)}`, r);
    return chunk.map((item) => {
      const r = answers.get(`${item.entity}\u0000${item.id}`);
      const status = r?.status === "deleted" || r?.status === "not_found" || r?.status === "refused" || r?.status === "kept" ? r.status : "failed";
      return {
        item,
        status,
        message: typeof r?.message === "string" && r.message ? r.message : status === "failed" ? "no answer for this record" : undefined,
        code: typeof r?.code === "string" && r.code ? r.code : status === "failed" ? "no_answer" : undefined,
      };
    });
  } catch (err) {
    return failedFor(chunk, err instanceof Error ? err.message : "network error");
  }
}

/**
 * Asks the server to delete these records. Never rejects: every record gets an outcome.
 * `deleted` and `not_found` (already gone) are done; `refused` is the server saying no (permission, a
 * row the database still needs); `failed` is a request that did not get an answer, so what happened
 * to the record is unknown.
 *
 * Chunks go one after the other, so the app can show progress and stop at the first dead connection. When
 * the tab is going away (the Undo toast commits on pagehide) a later chunk would never leave, so they are
 * all sent at once, with keepalive while they fit the browser's budget; whatever does not fit is sent plainly
 * and, if it is cut off, the record simply comes back with the next pull (a delete that fails is safe).
 */
export async function requestRecordDeletes(
  items: ReadonlyArray<DeleteItem>,
  opts: { fetchImpl?: Fetch; timeoutMs?: number } = {},
): Promise<DeleteOutcome[]> {
  const timeoutMs = opts.timeoutMs ?? DELETE_REQUEST_TIMEOUT_MS;
  const doFetch: Fetch = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const chunks: DeleteItem[][] = [];
  for (let i = 0; i < items.length; i += DELETE_CHUNK) chunks.push(items.slice(i, i + DELETE_CHUNK));
  if (isPageClosing() || isPageHidden()) {
    let budget = KEEPALIVE_BUDGET;
    const sent = chunks.map((chunk) => {
      const body = JSON.stringify({ items: chunk });
      const keepalive = body.length <= budget;
      if (keepalive) budget -= body.length;
      return sendChunk(doFetch, chunk, body, keepalive, timeoutMs);
    });
    return (await Promise.all(sent)).flat();
  }
  const outcomes: DeleteOutcome[] = [];
  for (const chunk of chunks) outcomes.push(...(await sendChunk(doFetch, chunk, JSON.stringify({ items: chunk }), false, timeoutMs)));
  return outcomes;
}

/**
 * True while the tab is hidden or closing: the moment the Undo window is committed by pagehide. A hidden tab may be
 * killed at any moment, so its requests go out at once with keepalive; only a CLOSING page (isPageClosing) skips the lane.
 */
export const isPageHidden = (): boolean => typeof document !== "undefined" && document.visibilityState === "hidden";

/** True for the two outcomes that mean the record is gone. */
export const isGone = (o: DeleteOutcome): boolean => o.status === "deleted" || o.status === "not_found";

/** True when the server deliberately left the record alone (`onlyIfUnsettled`): put it back quietly, no failure toast. */
export const isKept = (o: DeleteOutcome): boolean => o.status === "kept";
