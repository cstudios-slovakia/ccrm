/*
  Typed fetch wrappers of `/api/documents.php` (docs/DOCUMENTS-REGISTRY.md, C4).
  The only file of the documents data layer that talks to the network; the pure
  modules take what these return.
*/

import type {
  DocumentDuplicateMatch, DocumentFilters, DocumentHitMap, DocumentIndexMap, DocumentSearchHit,
  DocumentStorageInfo, DocumentSuggestion, ExtraRow, SavedDocumentView,
} from "../../types/documents.ts";
import { normalizeFilters } from "./filter.ts";

const BASE = "/api/documents.php";

const readJson = async <T,>(res: Response): Promise<T> => {
  const body = await res.json().catch(() => null) as (T & { error?: string }) | null;
  if (!res.ok || !body) throw new Error((body as { error?: string } | null)?.error || `documents.php ${res.status}`);
  return body;
};

const get = <T,>(action: string, params: Record<string, string> = {}): Promise<T> =>
  fetch(`${BASE}?${new URLSearchParams({ action, ...params })}`, { credentials: "same-origin" }).then(r => readJson<T>(r));

const post = <T,>(action: string, body: unknown): Promise<T> =>
  fetch(`${BASE}?action=${encodeURIComponent(action)}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  }).then(r => readJson<T>(r));

/** Rows the sync data lacks: task files, ticket attachments, HR files the user may see. */
export const fetchExtraRows = async (): Promise<ExtraRow[]> => (await get<{ rows: ExtraRow[] }>("extra")).rows ?? [];

/** Index metadata for the given keys (sha256, size, pages, validity, kind override ...). */
export const fetchIndex = async (keys: string[]): Promise<DocumentIndexMap> =>
  keys.length === 0 ? {} : (await post<{ items: DocumentIndexMap }>("index", { keys })).items ?? {};

/** Full-text search over indexed text; max 200 hits. */
export const searchDocumentText = async (q: string): Promise<DocumentSearchHit[]> =>
  (await get<{ hits: DocumentSearchHit[] }>("search", { q })).hits ?? [];

/** Turns the hits list into the map `filter.ts` takes. */
export const hitsToMap = (hits: readonly DocumentSearchHit[]): DocumentHitMap =>
  new Map(hits.map(h => [h.key, { snippet: h.snippet, count: h.count, page: h.page ?? null }]));

/** The extracted text of one file, for the preview panel. */
export const fetchDocumentText = async (key: string): Promise<string> =>
  (await get<{ text: string }>("text", { key })).text ?? "";

/** Sets the type override, the end of validity and the reminder of one file. */
export const saveDocumentMeta = (
  key: string,
  meta: { docKind?: string | null; validUntil?: string | null; remindDays?: number | null },
): Promise<{ ok: boolean }> => post("meta", { key, ...meta });

/** Backfills the index in batches; call again with `next` until `done`. */
export const reindexDocuments = (cursor?: string): Promise<{ done: boolean; next?: string; indexed: number }> =>
  post("reindex", { cursor });

/** Files with the same content hash. */
export const fetchDuplicates = async (sha256: string): Promise<DocumentDuplicateMatch[]> =>
  (await get<{ matches: DocumentDuplicateMatch[] }>("duplicates", { sha256 })).matches ?? [];

/** AI suggestion of kind and owner for a file; empty `kind` when AI is off. */
export const suggestDocument = (key: string): Promise<DocumentSuggestion> => post("suggest", { key });

/** ZIP of the given files (max 200 files / 500 MB), as a Blob. */
export const zipDocuments = async (keys: string[]): Promise<Blob> => {
  const res = await fetch(`${BASE}?action=zip`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ keys }),
  });
  if (!res.ok) throw new Error(`documents.php zip ${res.status}`);
  return res.blob();
};

/** Space used by the registry's files. */
export const fetchStorage = (): Promise<DocumentStorageInfo> => get("storage");

/** Saved views of the user plus shared ones. */
export const fetchViews = async (): Promise<SavedDocumentView[]> => {
  const body = await get<{ views: Array<Omit<SavedDocumentView, "filters"> & { filters?: Partial<DocumentFilters> }> }>("views");
  return (body.views ?? []).map(v => ({ ...v, filters: normalizeFilters(v.filters) }));
};

/** Creates or updates a saved view (`id` omitted = new). */
export const saveView = (view: { id?: string; name: string; filters: DocumentFilters; shared: boolean }): Promise<{ id: string }> =>
  post("view_save", view);

export const deleteView = (id: string): Promise<{ ok: boolean }> => post("view_delete", { id });
