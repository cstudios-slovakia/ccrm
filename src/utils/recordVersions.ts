// --- Record versions (docs/SYNC-SAFETY.md, phase 6) ----------------------------------------------
// The server counts every write of a record in a `version`. A pull returns the version of each record
// it returns (`recordVersions[collection][id]`); a save carries, for each record it sends, the version
// this tab last held (`recordBase[collection][id]`). The server writes a record only while its stored
// version still equals that number; otherwise it skips the record AND its child lists (managers, Gantt
// rows, categories, lines) and reports it in `conflicts`, which the tab already answers with a pull
// and the "not saved" toast. A record this tab has no version for is sent without one and is left to
// the clock guard, as before.
//
// The versions live beside the baseline (App.tsx `recordVersionsRef`), never inside the records the UI
// edits. Pure of React and the DOM, so it is unit-tested with `node --test`.

/** Collection key -> record id -> the version this tab last held. */
export type RecordVersions = { [collection: string]: Map<string, number> };

/** The collections the server versions (`ccrm_rv_tables()` in public/api/record_versions.php). */
export const VERSIONED_COLLECTIONS = [
  "leads", "projects", "employees", "employeeSalaries", "financialRecords",
  "invoicesOffers", "meetingNotes", "warehouseMovements", "orders", "tickets",
] as const;

const isVersion = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

const mapOf = (raw: unknown): Map<string, number> => {
  const out = new Map<string, number>();
  if (raw && typeof raw === "object") {
    for (const [id, v] of Object.entries(raw as { [id: string]: unknown })) if (isVersion(v)) out.set(id, v);
  }
  return out;
};

/** What a pull says: it replaces everything (a pull re-anchors the whole baseline). A server without versions answers nothing, which means no checks. */
export const adoptPulledVersions = (raw: unknown): RecordVersions => {
  const out: RecordVersions = {};
  if (!raw || typeof raw !== "object") return out;
  for (const key of VERSIONED_COLLECTIONS) {
    const m = mapOf((raw as { [key: string]: unknown })[key]);
    if (m.size) out[key] = m;
  }
  return out;
};

/**
 * `recordBase` of a save: the version this tab holds for each record the save carries. Read when the save
 * RUNS in the lane, after the answer of the save before it was adopted, so two quick edits of one record
 * carry consecutive versions (src/utils/syncPushOrder.test.ts pins the order). Undefined when there is
 * nothing to prove (an old server, a tab that has not pulled versions, only new records).
 */
export const recordBaseFor = (
  payload: { [key: string]: unknown },
  versions: RecordVersions,
): { [collection: string]: { [id: string]: number } } | undefined => {
  let out: { [collection: string]: { [id: string]: number } } | undefined;
  for (const key of VERSIONED_COLLECTIONS) {
    const known = versions[key];
    const list = payload[key];
    if (!known || !Array.isArray(list)) continue;
    for (const rec of list) {
      const id = rec && typeof rec === "object" ? (rec as { id?: unknown }).id : undefined;
      if (id == null) continue;
      const v = known.get(String(id));
      if (v === undefined) continue;
      out = out ?? {};
      (out[key] = out[key] ?? {})[String(id)] = v;
    }
  }
  return out;
};

/**
 * Adopt what the server answered a save with: the versions of the records it wrote (or found already
 * current). Only those ids move; every other record keeps the version the tab last pulled, because the
 * tab has not seen it change. A conflicted record never appears in the answer, so it keeps its old version
 * and the pull that follows replaces it.
 */
export const adoptWrittenRecordVersions = (versions: RecordVersions, written: unknown): RecordVersions => {
  if (!written || typeof written !== "object") return versions;
  const next: RecordVersions = { ...versions };
  for (const key of VERSIONED_COLLECTIONS) {
    const incoming = mapOf((written as { [key: string]: unknown })[key]);
    if (!incoming.size) continue;
    const merged = new Map(next[key] ?? []);
    for (const [id, v] of incoming) merged.set(id, v);
    next[key] = merged;
  }
  return next;
};
