// --- Delta sync (protocol v2) -------------------------------------------------
// Baseline of what the server is known to hold, as id → serialised record, so a
// push can carry just the records that actually changed plus the ids that went
// away. Under v1 every save re-uploaded the entire dataset; on a real install
// that is megabytes per keystroke-level edit and it is the reason a settings
// save took ~15s on a normal office uplink.

export type RecordBaseline = Map<string, string>;

// Serialising every record on every push would be O(dataset) main-thread work.
// React state updates rebuild the array but leave untouched items as the SAME
// object, so caching by identity makes the diff cost track the edit, not the
// dataset. WeakMap so dropped records are collected with their entry.
const recordHashCache = new WeakMap<object, string>();

export const hashRecord = (record: any): string => {
  if (record === null || typeof record !== "object") return JSON.stringify(record);
  const cached = recordHashCache.get(record);
  if (cached !== undefined) return cached;
  const hash = JSON.stringify(record);
  recordHashCache.set(record, hash);
  return hash;
};

// --- Warehouse stock rows ----------------------------------------------------
// `warehouse_stock` has a composite key (warehouse_id, item_id) and no id column.
// A row without an id cannot sit in a baseline, so diffRecords() used to send the
// whole stock table, as absolute quantities, on every push from a warehouse editor.
// That silently reverted any stock change made meanwhile by MCP or another tab.
// The synthetic id `<warehouseId>:<itemId>` (sync.php emits the same on read) lets
// the diff send only the rows this tab actually changed.

export const stockRowId = (row: { warehouseId?: unknown; itemId?: unknown }): string =>
  `${String(row.warehouseId ?? "")}:${String(row.itemId ?? "")}`;

// Same object in, same object out, so hashRecord's identity cache keeps working
// and an untouched locally-created row hashes identically push after push.
const stockIdCache = new WeakMap<object, any>();

export const withStockRowIds = <T extends { warehouseId?: unknown; itemId?: unknown; id?: unknown }>(
  rows: readonly T[] | undefined,
): (T & { id: string })[] => {
  const out: (T & { id: string })[] = [];
  for (const r of rows ?? []) {
    if (!r || typeof r !== "object") continue;
    if (r.id != null && r.id !== "") {
      out.push(r as T & { id: string });
      continue;
    }
    let withId = stockIdCache.get(r);
    if (!withId) {
      withId = { ...r, id: stockRowId(r) };
      stockIdCache.set(r, withId);
    }
    out.push(withId);
  }
  return out;
};

export const baselineOf = (records: any[] | undefined): RecordBaseline => {
  const out: RecordBaseline = new Map();
  for (const r of records ?? []) {
    if (r && r.id != null) out.set(String(r.id), hashRecord(r));
  }
  return out;
};

/**
 * Records that differ from the baseline, and ids the baseline had but the current
 * list does not. A missing baseline means "we have never confirmed anything with
 * the server", so everything is treated as changed and nothing as deleted — the
 * safe direction, since inventing deletions is how data disappears.
 *
 * `holdBack` names ids whose deletion the user can still undo (see
 * pendingDeletions.ts). They are left out of `deletedIds` and kept in the next
 * baseline, so the server still holds the row — and its cascade children — until
 * the undo window closes, and a later diff still knows to delete it.
 */
export const diffRecords = (
  records: any[] | undefined,
  baseline: RecordBaseline | undefined,
  holdBack?: ReadonlySet<string>
): { changed: any[]; deletedIds: string[]; next: RecordBaseline } => {
  const list = records ?? [];
  const next = baselineOf(list);
  if (!baseline) {
    return { changed: list, deletedIds: [], next };
  }
  const changed: any[] = [];
  for (const r of list) {
    if (!r) continue;
    // A record with no id cannot be held in the baseline (which is keyed by id),
    // so there is no way to tell whether it changed — it must always be sent.
    // Skipping it, as this used to, silently dropped whole collections: user rows
    // carry no id, so every profile edit (name, password, mailbox credentials, a
    // newly added user) was diffed down to an empty array and never reached the
    // server, while the UI happily showed it as saved until the next reload.
    if (r.id == null) {
      changed.push(r);
      continue;
    }
    const id = String(r.id);
    if (baseline.get(id) !== next.get(id)) changed.push(r);
  }
  const deletedIds: string[] = [];
  for (const [id, hash] of baseline) {
    if (next.has(id)) continue;
    if (holdBack?.has(id)) {
      next.set(id, hash);
      continue;
    }
    deletedIds.push(id);
  }
  return { changed, deletedIds, next };
};

/**
 * Record in the baseline a change the server made to a record during a push and
 * this tab then adopted (an auto-assigned lead owner, an auto-created project).
 * The server already holds it, so without this the next push resent the record,
 * and a role that may not write that collection was told it was unsaved work.
 * `before` is the record as it was sent (undefined for one the server created):
 * a record edited here since then keeps its entry, so the edit still goes out.
 */
export const adoptServerChange = (baseline: RecordBaseline | undefined, before: any, after: any): void => {
  if (!baseline || !after || after.id == null) return;
  const id = String(after.id);
  const synced = baseline.get(id);
  if (before === undefined ? synced !== undefined : synced !== hashRecord(before)) return;
  baseline.set(id, hashRecord(after));
};

/**
 * A push may name a whole collection deleted only when the user deleted it. A tab
 * that pushes from empty or half-loaded state (a pull whose records had not reached
 * the state yet, a stale tab after signing in again) diffs nothing against a full
 * baseline and names every record deleted; on 2026-12-15 one such push emptied an
 * install's leads, projects, employees and finances. Deletions the user made on
 * purpose (`intended`, released by the undo window) never count; the rest may not
 * remove every record of a collection of WIPE_MIN_RECORDS or more, nor
 * WIPE_FRACTION of one once WIPE_MIN_COUNT records or more go. The server keeps
 * caps of its own (sync_write_guards.php, CCRM_NAMED_WIPE_*).
 */
export const WIPE_MIN_RECORDS = 3;
export const WIPE_FRACTION = 0.9;
export const WIPE_MIN_COUNT = 20;

export const isLikelyWipe = (
  baseline: RecordBaseline | undefined,
  deletedIds: readonly string[],
  intended: ReadonlySet<string> = new Set(),
): boolean => {
  const size = baseline?.size ?? 0;
  if (size === 0 || deletedIds.length === 0) return false;
  const unexplained = deletedIds.filter((id) => !intended.has(id)).length;
  if (unexplained === 0) return false;
  if (deletedIds.length >= size && size >= WIPE_MIN_RECORDS && unexplained >= WIPE_MIN_RECORDS) return true;
  return unexplained >= WIPE_MIN_COUNT && unexplained / size >= WIPE_FRACTION;
};

/** {@link isLikelyWipe}, reported to the console so a refused push leaves a trace. */
export const refuseLikelyWipe = (
  key: string,
  baseline: RecordBaseline | undefined,
  deletedIds: readonly string[],
  intended?: ReadonlySet<string>,
): boolean => {
  if (!isLikelyWipe(baseline, deletedIds, intended)) return false;
  console.warn(`[ccrm sync] refused to delete ${deletedIds.length} of ${baseline?.size ?? 0} ${key}: the local copy looks empty or stale; pulling from the server instead.`);
  return true;
};

/** Database table named in a push response's `deleteBlocked` → the sync collection it belongs to. */
export const DELETE_BLOCKED_TABLE_TO_KEY: Record<string, string> = {
  leads: "leads", meeting_notes: "meetingNotes", users: "users",
  project_types: "projectTypes", projects: "projects",
  custom_dashboards: "customDashboards", warehouses: "warehouses",
  suppliers: "suppliers", warehouse_items: "warehouseItems",
  warehouse_batches: "warehouseBatches", warehouse_movements: "warehouseMovements",
  financial_categories: "financialCategories", client_categories: "clientCategories", client_contacts: "clientContacts", offer_categories: "offerCategories",
  financial_records: "financialRecords", invoices_offers: "invoicesOffers",
  ai_custom_templates: "aiCustomTemplates",
  employees: "employees", employee_salaries: "employeeSalaries",
  employee_vacations: "employeeVacations",
  tickets: "tickets", support_contracts: "supportContracts",
};

/** The finance blobs a push carries whole; each is left out while it still matches the server. */
export const FINANCIAL_BLOB_KEYS = ["financialTrend", "financialMode", "financialSimplifiedTable"] as const;
export type FinancialBlobKey = typeof FINANCIAL_BLOB_KEYS[number];

// Collections the delta sync tracks, plus the two blobs that are not record
// lists (settings, the role registry). A refusal tag whose collection is not
// here is one this client does not know — it is still a refused write.
const KNOWN_SKIP_COLLECTIONS = new Set([
  "leads", "tasks", "users", "roles", "meetingNotes", "customDashboards",
  "projectTypes", "projects", "warehouses", "suppliers", "warehouseItems",
  "warehouseStock", "warehouseBatches", "warehouseMovements", "financialCategories",
  "financialRecords", "invoicesOffers", "aiCustomTemplates", "clientCategories", "clientContacts", "offerCategories",
  "employees", "employeeSalaries", "employeeVacations", "orders", "tickets",
  "supportContracts", "settings", "unifiedEntries", "unifiedEntriesData",
  // The finance blobs: sync.php refuses them by bare name, like a collection.
  "financialTrend", "financialMode", "financialSimplifiedTable",
]);

/**
 * The collection a `permissionSkipped` tag belongs to.
 * `settings:DIVISIONS` → settings, `leads:clients` and `customDashboards:home`
 * (with or without `:delete`) → the parent list, `users:nameTaken` → users.
 */
export const skippedCollection = (tag: string): string => {
  if (tag.startsWith("settings:")) return "settings";
  const body = tag.endsWith(":delete") ? tag.slice(0, -":delete".length) : tag;
  if (body === "leads:clients") return "leads";
  if (body === "customDashboards:home") return "customDashboards";
  const colon = body.indexOf(":");
  return colon === -1 ? body : body.slice(0, colon);
};

/**
 * Payload sections a refusal of a collection also covers. sync.php refuses the
 * recurring task templates under the `tasks` tag (same module gate), so a refused
 * template edit used to advance its baseline and vanish with nothing said.
 */
const SKIP_ALSO_COVERS: { [collection: string]: string[] } = { tasks: ["recurringTasks"] };
const sectionsOf = (col: string): string[] => [col, ...(SKIP_ALSO_COVERS[col] ?? [])];

/** Keep the previous baseline for this collection: the server did not store it. */
export const skipHoldsBaseline = (skipped: ReadonlySet<string>, key: string): boolean => {
  for (const tag of skipped) {
    if (sectionsOf(skippedCollection(tag)).includes(key)) return true;
  }
  return false;
};

/**
 * Whether the user should be told this tag is unsaved work.
 * A bare collection the push did not touch stays quiet (the server names the
 * collection whenever a write was refused, including an empty one). A reason
 * suffix (`users:nameTaken`, `leads:outside-scope`, `employees:userId`) is
 * lost work. A tag this client does not recognise is lost work too — treating
 * it as success is how a refused edit stays on screen with nothing said.
 */
export const skipIsLostWork = (tag: string, payload: { [key: string]: unknown }): boolean => {
  const col = skippedCollection(tag);
  if (!KNOWN_SKIP_COLLECTIONS.has(col)) return true;
  if (col === "settings") return payload.settings != null;
  const bare = tag === col || tag === `${col}:delete`
    || tag === "leads:clients" || tag === "leads:clients:delete"
    || tag === "customDashboards:home" || tag === "customDashboards:home:delete";
  if (!bare) return true;
  if (tag.endsWith(":delete")) {
    const deleted = payload.deleted;
    return deleted != null && typeof deleted === "object"
      && sectionsOf(col).some((key) => carriesWork((deleted as { [key: string]: unknown })[key]));
  }
  return sectionsOf(col).some((key) => carriesWork(payload[key]));
};

/**
 * Whether a payload section holds anything to save. `unifiedEntriesData` (and its
 * deletions) is a map of entry id → rows, so a push that changed nothing sends
 * `{}` or `{ id: [] }` — that is not work, and counting it as such warned every
 * restricted user on every push.
 */
const carriesWork = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.length > 0;
  if (value != null && typeof value === "object") return Object.values(value).some(carriesWork);
  return value != null;
};

/**
 * The GitHub pairing of a project travels in a save only when this tab changed it. A project record is
 * sent whole, and a tab that has not pulled a colleague's pairing yet would otherwise overwrite it with
 * the old value on any unrelated edit. The baseline holds the record as last synced: a pairing key equal
 * to it was not changed here and is left out (sync.php treats an absent key as "unchanged"). A project
 * with no baseline entry is new and goes out whole.
 */
export const omitUnchangedGithubPairing = (changed: any[], baseline: RecordBaseline | undefined): any[] => {
  if (!baseline) return changed;
  return changed.map((project) => {
    const synced = project && typeof project === "object" && project.id != null ? baseline.get(String(project.id)) : undefined;
    if (synced === undefined) return project;
    let stored: any;
    try {
      stored = JSON.parse(synced);
    } catch {
      return project;
    }
    let out = project;
    for (const key of ["githubRepo", "githubBranch"]) {
      if (key in project && (project[key] || null) === (stored?.[key] || null)) {
        if (out === project) out = { ...project };
        delete out[key];
      }
    }
    return out;
  });
};
