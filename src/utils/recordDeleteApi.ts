/**
 * The browser side of api/record_delete.php (docs/SYNC-SAFETY.md, phase 4).
 *
 * A save never deletes. When the user deletes a record the UI removes it at once, shows the Undo toast,
 * and when that window closes this module asks the server to delete the records it names, by id. The
 * server checks each one against what the signed-in person may delete and answers per record.
 *
 * Pure of React and of the DOM except `fetch` / `document`, so it is unit-tested with `node --test`.
 */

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

// Collections that leave the UI without a request of this kind, and why:
//   tasks            deleted by api/task.php (undoable.ts onCommit)
//   warehouseStock   rows of a warehouse or an item; the database cascades them

const UE_PREFIX = "unifiedEntriesData:";

export interface DeleteItem {
  entity: string;
  id: string;
  /** Unified entry (registry) id, for `unified_entry_row` only. */
  registry?: string;
}

export type DeleteStatus = "deleted" | "not_found" | "refused" | "failed";

export interface DeleteOutcome {
  item: DeleteItem;
  status: DeleteStatus;
  message?: string;
}

export interface DeleteGroupInput {
  /** Sync collection key, or `unifiedEntriesData:<entryId>`. */
  key: string;
  records: ReadonlyArray<unknown>;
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
      items.push(registry ? { entity, id, registry } : { entity, id });
    }
  }
  return items;
}

/** The server accepts 500 records a request; stay well below it. */
export const DELETE_CHUNK = 200;

type Fetch = (input: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "status" | "json">>;

interface ServerResult {
  entity?: unknown;
  id?: unknown;
  status?: unknown;
  message?: unknown;
}

const failedFor = (items: DeleteItem[], message: string): DeleteOutcome[] =>
  items.map((item) => ({ item, status: "failed" as const, message }));

/**
 * Asks the server to delete these records. Never rejects: every record gets an outcome.
 * `deleted` and `not_found` (already gone) are done; `refused` is the server saying no (permission, a
 * row the database still needs); `failed` is a request that did not get an answer, so what happened
 * to the record is unknown.
 */
export async function requestRecordDeletes(
  items: ReadonlyArray<DeleteItem>,
  opts: { fetchImpl?: Fetch } = {},
): Promise<DeleteOutcome[]> {
  const doFetch: Fetch = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const outcomes: DeleteOutcome[] = [];
  for (let i = 0; i < items.length; i += DELETE_CHUNK) {
    const chunk = items.slice(i, i + DELETE_CHUNK);
    const body = JSON.stringify({ items: chunk });
    try {
      const res = await doFetch("/api/record_delete.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        // The tab is going away (the Undo toast commits on pagehide): let the request finish anyway.
        keepalive: typeof document !== "undefined" && document.visibilityState === "hidden" && body.length < 60000,
      });
      let data: { results?: ServerResult[]; message?: unknown } | null = null;
      try {
        data = await res.json();
      } catch {
        /* not JSON */
      }
      if (!res.ok || !data || !Array.isArray(data.results)) {
        const why = typeof data?.message === "string" && data.message ? data.message : `HTTP ${res.status}`;
        outcomes.push(...failedFor(chunk, why));
        continue;
      }
      // The server answers in the order asked; match by entity and id all the same, so an answer that
      // left a record out (or came back reordered) never gets read as the next record's outcome.
      const answers = new Map<string, ServerResult>();
      for (const r of data.results) answers.set(`${String(r?.entity)}\u0000${String(r?.id)}`, r);
      for (const item of chunk) {
        const r = answers.get(`${item.entity}\u0000${item.id}`);
        const status = r?.status === "deleted" || r?.status === "not_found" || r?.status === "refused" ? r.status : "failed";
        outcomes.push({
          item,
          status,
          message: typeof r?.message === "string" && r.message ? r.message : status === "failed" ? "no answer for this record" : undefined,
        });
      }
    } catch (err) {
      outcomes.push(...failedFor(chunk, err instanceof Error ? err.message : "network error"));
    }
  }
  return outcomes;
}

/** True for the two outcomes that mean the record is gone. */
export const isGone = (o: DeleteOutcome): boolean => o.status === "deleted" || o.status === "not_found";
