import type { Language } from "./translations";

export type DevSpecStatus = "draft" | "active" | "archived";
export type DevSpecEntityType = "project" | "ticket" | "task";

export interface DevSpecAttachment {
  id: string;
  spec_id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  uploaded_by?: string;
  created_at?: string;
}

export interface DevSpecLink {
  id: string;
  spec_id: string;
  entity_type: DevSpecEntityType;
  entity_id: string;
  entity_title?: string;
  entity_status?: string;
  linked_by?: string;
  created_at?: string;
}

export interface DevSpecLinkCounts {
  projects: number;
  tickets: number;
  tasks: number;
  total: number;
}

export interface DevSpecSummary {
  id: string;
  code: string;
  title: string;
  client_id?: string | null;
  client_name?: string | null;
  status: DevSpecStatus;
  current_version: number;
  version?: number;
  viewed_version?: number;
  created_by?: string;
  updated_by?: string;
  created_at?: string;
  updated_at?: string;
  attachments_count?: number;
  link_counts?: DevSpecLinkCounts;
  last_seen_version?: number;
  has_update?: boolean;
  link_id?: string;
  linked_by?: string;
  linked_at?: string;
}

export interface DevSpec extends DevSpecSummary {
  content: string;
  attachments?: DevSpecAttachment[];
  links?: DevSpecLink[];
}

export interface DevSpecVersion {
  id: string;
  spec_id: string;
  version: number;
  title: string;
  content: string;
  change_note?: string | null;
  changed_by?: string;
  created_at: string;
}

export interface DevSpecSearchEntity {
  id: string;
  title: string;
  status: string;
}

const API_URL = "/api/dev_specs.php";

async function parseJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok || (data && data.ok === false)) {
    const err = new Error(data?.error || `HTTP ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export function getDevSpecTemplate(lang: Language): string {
  if (lang === "sk") {
    return `## Cieľ
Stručne popíšte, aký problém alebo požiadavku táto špecifikácia rieši.

## Dotknuté časti systému
- Modul / obrazovka:
- Backend / API:
- Databáza:

## Funkčná špecifikácia
1. Popis správania pre používateľa
2. Validácie a chybové stavy
3. Oprávnenia a viditeľnosť

## Akceptačné kritériá
- [ ] Hlavný scenár funguje podľa zadania
- [ ] Ošetrené hraničné stavy a validácie
- [ ] Testované na desktope aj mobile
`;
  }
  if (lang === "hu") {
    return `## Cél
Röviden írja le, milyen problémát vagy igényt old meg ez a specifikáció.

## Érintett rendszerelemek
- Modul / képernyő:
- Backend / API:
- Adatbázis:

## Funkcionális specifikáció
1. Felhasználói működés leírása
2. Validációk és hibaállapotok
3. Jogosultságok és láthatóság

## Elfogadási kritériumok
- [ ] A fő folyamat a leírás szerint működik
- [ ] A szélsőséges esetek és validációk kezelve vannak
- [ ] Asztali és mobil nézetben tesztelve
`;
  }
  return `## Goal
Briefly describe the problem or requirement this specification addresses.

## Affected System Areas
- Module / screen:
- Backend / API:
- Database:

## Functional Specification
1. Expected user behavior
2. Validations and error states
3. Permissions and visibility

## Acceptance Criteria
- [ ] Primary flow works as specified
- [ ] Edge cases and validations are handled
- [ ] Tested on desktop and mobile
`;
}

export function devSpecDownloadUrl(id: string, format: "md" | "pdf", version?: number): string {
  const qs = new URLSearchParams({ action: "download", id, format });
  if (version) qs.set("version", String(version));
  return `${API_URL}?${qs.toString()}`;
}

export function devSpecAttachmentUrl(attachmentId: string): string {
  return `${API_URL}?action=download_attachment&id=${encodeURIComponent(attachmentId)}`;
}

export async function listDevSpecs(params?: {
  status?: string;
  client_id?: string;
  search?: string;
}): Promise<{ items: DevSpecSummary[]; total: number }> {
  const qs = new URLSearchParams({ action: "list" });
  if (params?.status) qs.set("status", params.status);
  if (params?.client_id) qs.set("client_id", params.client_id);
  if (params?.search) qs.set("search", params.search);
  const res = await fetch(`${API_URL}?${qs.toString()}`, { credentials: "same-origin" });
  return parseJson(res);
}

export async function getDevSpec(id: string, version?: number): Promise<{ spec: DevSpec }> {
  const qs = new URLSearchParams({ action: "get", id });
  if (version) qs.set("version", String(version));
  const res = await fetch(`${API_URL}?${qs.toString()}`, { credentials: "same-origin" });
  return parseJson(res);
}

export async function getDevSpecVersions(id: string): Promise<{ versions: DevSpecVersion[] }> {
  const qs = new URLSearchParams({ action: "versions", id });
  const res = await fetch(`${API_URL}?${qs.toString()}`, { credentials: "same-origin" });
  return parseJson(res);
}

export async function listDevSpecsForEntity(
  entityType: DevSpecEntityType,
  entityId: string,
): Promise<{ items: DevSpecSummary[] }> {
  const qs = new URLSearchParams({ action: "for_entity", entity_type: entityType, entity_id: entityId });
  const res = await fetch(`${API_URL}?${qs.toString()}`, { credentials: "same-origin" });
  return parseJson(res);
}

export async function searchDevSpecEntities(
  entityType: DevSpecEntityType,
  q: string,
): Promise<{ items: DevSpecSearchEntity[] }> {
  const qs = new URLSearchParams({ action: "search_entities", entity_type: entityType, q });
  const res = await fetch(`${API_URL}?${qs.toString()}`, { credentials: "same-origin" });
  return parseJson(res);
}

export async function createDevSpec(payload: {
  title: string;
  content: string;
  client_id?: string | null;
  status?: DevSpecStatus;
  change_note?: string;
  links?: Array<{ entity_type: DevSpecEntityType; entity_id: string }>;
}): Promise<{ spec: DevSpec }> {
  const res = await fetch(API_URL, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "create", ...payload }),
  });
  return parseJson(res);
}

export async function updateDevSpec(
  id: string,
  payload: {
    title?: string;
    content?: string;
    client_id?: string | null;
    status?: DevSpecStatus;
    change_note?: string;
  },
): Promise<{ spec: DevSpec }> {
  const res = await fetch(API_URL, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "update", id, ...payload }),
  });
  return parseJson(res);
}

export async function deleteDevSpec(
  id: string,
  hardDelete = false,
): Promise<{ ok: boolean; deleted?: boolean; spec?: DevSpec }> {
  const res = await fetch(API_URL, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "delete", id, hard_delete: hardDelete }),
  });
  return parseJson(res);
}

export async function uploadDevSpecAttachment(specId: string, file: File): Promise<{ attachment: DevSpecAttachment }> {
  const fd = new FormData();
  fd.append("action", "upload_attachment");
  fd.append("spec_id", specId);
  fd.append("file", file);
  const res = await fetch(API_URL, {
    method: "POST",
    credentials: "same-origin",
    body: fd,
  });
  return parseJson(res);
}

export async function deleteDevSpecAttachment(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(API_URL, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "delete_attachment", id }),
  });
  return parseJson(res);
}

export async function linkDevSpec(
  specId: string,
  entityType: DevSpecEntityType,
  entityId: string,
): Promise<{ ok: boolean }> {
  const res = await fetch(API_URL, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "link", spec_id: specId, entity_type: entityType, entity_id: entityId }),
  });
  return parseJson(res);
}

export async function unlinkDevSpec(
  specId: string,
  entityType: DevSpecEntityType,
  entityId: string,
): Promise<{ ok: boolean }> {
  const res = await fetch(API_URL, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "unlink", spec_id: specId, entity_type: entityType, entity_id: entityId }),
  });
  return parseJson(res);
}

export async function markDevSpecRead(specId: string, version?: number): Promise<{ ok: boolean; last_seen_version: number }> {
  const res = await fetch(API_URL, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "mark_read", spec_id: specId, version }),
  });
  return parseJson(res);
}
