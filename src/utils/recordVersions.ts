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

/** The versions this tab holds, shared by the app and the fetch tap below (App.tsx's `recordVersionsRef` IS this object). */
export const recordVersionStore: { current: RecordVersions } = { current: {} };

// --- What this tab dropped, and when (a pull that started earlier must not undo it) ------------------
// A full pull carries the versions as they were when it BEGAN. If the tab drops a base while that pull is in flight
// (an `api/*` call of its own moved the record, or a save answer said "drop it") and the pull then lands, adopting
// its snapshot would put the old version back, and the next edit of the record would be refused for nothing.
// Every drop is therefore logged with a sequence number; a pull remembers the number when it started and, when
// it is adopted, leaves without a base every record dropped after that.
type DropIds = { [collection: string]: ReadonlyArray<string> | "*" | undefined };

let dropSeq = 0;
const dropLog: Array<{ seq: number; at: number; ids: DropIds }> = [];
const DROP_LOG_MS = 10 * 60 * 1000; // far beyond the longest request timeout: an older entry cannot belong to a pull still in flight

/** Take this when a pull STARTS; hand it to {@link withoutDroppedSince} when its versions are adopted. */
export const versionDropMark = (): number => dropSeq;

/** Pure: the versions without the given records. */
const withoutRecords = (versions: RecordVersions, ids: DropIds | undefined): RecordVersions => {
  if (!ids || typeof ids !== "object") return versions;
  let next = versions;
  for (const key of VERSIONED_COLLECTIONS) {
    const drop = ids[key];
    const held = next[key];
    if (!drop || !held) continue;
    if (next === versions) next = { ...versions };
    if (drop === "*") { delete next[key]; continue; }
    const kept = new Map(held);
    for (const id of drop) kept.delete(String(id));
    if (kept.size) next[key] = kept; else delete next[key];
  }
  return next;
};

/** Forget the version of the given records: the next save of one is sent without a base and behaves as before record versions. Logged, so a pull already in flight does not bring them back. */
export const dropRecordVersions = (versions: RecordVersions, ids: DropIds | undefined, now = Date.now()): RecordVersions => {
  if (ids && typeof ids === "object") {
    const clean: DropIds = {};
    for (const key of VERSIONED_COLLECTIONS) if (ids[key]) clean[key] = ids[key];
    if (Object.keys(clean).length) {
      dropLog.push({ seq: ++dropSeq, at: now, ids: clean });
      while (dropLog.length && now - dropLog[0].at > DROP_LOG_MS) dropLog.shift();
    }
  }
  return withoutRecords(versions, ids);
};

/** `versions` (what a pull brought) without the records the tab dropped after `since` (see {@link versionDropMark}). */
export const withoutDroppedSince = (versions: RecordVersions, since: number | undefined): RecordVersions => {
  if (since === undefined) return versions;
  let next = versions;
  for (const entry of dropLog) if (entry.seq > since) next = withoutRecords(next, entry.ids);
  return next;
};

/** Forget the logged drops (tests). */
export const resetVersionDropLog = (): void => { dropLog.length = 0; dropSeq = 0; };

/** The ids of a `recordBase` (what a save carried), as the shape `dropRecordVersions` takes. */
const sentIds = (sent: unknown): { [collection: string]: string[] } => {
  const out: { [collection: string]: string[] } = {};
  if (sent && typeof sent === "object") for (const [key, m] of Object.entries(sent as { [k: string]: unknown })) if (m && typeof m === "object") out[key] = Object.keys(m as object);
  return out;
};

/**
 * What a save leaves the tab holding. The answer of a save that came back (`answer` is its JSON body) hands over
 * the versions it wrote. Everything else (a timeout, a dropped connection, an error status, a body that could not
 * be read) leaves the tab not knowing whether the server committed and bumped, so the bases that save carried are
 * dropped: the retry goes without them and behaves as before record versions, instead of refusing itself and
 * discarding what was typed since. The answer of the retry brings fresh versions.
 */
export const settleRecordVersions = (versions: RecordVersions, sent: unknown, answer: unknown): RecordVersions => {
  const body = answer && typeof answer === "object" ? (answer as { recordVersions?: unknown; recordVersionsDrop?: unknown }) : undefined;
  if (!body || !body.recordVersions || typeof body.recordVersions !== "object") return dropRecordVersions(versions, sentIds(sent));
  const adopted = adoptWrittenRecordVersions(versions, body.recordVersions);
  // Rows the save derived from the tab's edit (a salary expense, a ticket a task resolved): the tab has not seen their content, so it holds no base for them.
  return body.recordVersionsDrop && typeof body.recordVersionsDrop === "object" ? dropRecordVersions(adopted, body.recordVersionsDrop as DropIds) : adopted;
};

/** The response header `X-Record-Versions` (api/record_versions.php): records a request of this tab bumped on the server. */
export const dropAnnouncedVersions = (versions: RecordVersions, header: string | null | undefined): RecordVersions => {
  if (!header) return versions;
  try {
    const parsed = JSON.parse(header);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? dropRecordVersions(versions, parsed) : versions;
  } catch {
    return versions;
  }
};
