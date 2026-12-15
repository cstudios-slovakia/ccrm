/*
  Types of the documents registry (docs/DOCUMENTS-REGISTRY.md, Part C2 and C4).

  The registry is an index over documents that stay owned by their modules.
  Every row on screen is a `RegistryDocument`; nothing in the UI reads leads,
  projects or issued documents directly.
*/

import type { InvoiceOffer } from "./index";

export type DocumentGroup = "business" | "received" | "attachments" | "project" | "work" | "hr";

export type DocumentKind =
  | "price_offer" | "proforma" | "invoice"            // issued, read-only here
  | "contract" | "order" | "advance_receipt" | "delivery_note"
  | "received_invoice" | "attachment" | "project_file"
  | "task_file" | "ticket_file" | "hr_contract" | "hr_file" | "agency_file";

export type DocumentOrigin =
  | "lead_timeline" | "client_timeline" | "invoicing" | "price_offers" | "project_slot"
  | "project_timeline" | "finance" | "task" | "ticket" | "employee" | "agency";

export type DocumentFormat = "pdf" | "image" | "office" | "zip" | "other";

export type DocumentTone = "ok" | "warn" | "bad" | "info" | "neutral";

export interface RegistryDocument {
  /** Unique and stable: "tl:<eventId>:<i>", "doc:<id>", "proj:<projectId>:<slot>:<i>", "ptl:<projectId>:<eventId>:<attr>:<i>", "fin:<id>:<i>", "tk:<ticketId>:<msgId|root>:<i>", "task:<id>", "employee:<employeeId>:<fileId>", "agency:<id>". */
  key: string;
  group: DocumentGroup;
  kind: DocumentKind;
  origin: DocumentOrigin;
  /** "Časová os klienta · Zmluva podpísaná, 04. 12." */
  originLabel: string;
  /** File name, or the document number for issued documents. */
  title: string;
  /** "1,2 MB · 14 strán" or the issued document's title. */
  subtitle?: string;
  fileName?: string;
  filePath?: string;
  downloadUrl?: string;
  /** Key in `document_index` (the basename under uploads/, or `task:<id>` ...). */
  indexKey?: string;
  sizeBytes?: number;
  sizeLabel?: string;
  format?: DocumentFormat;
  clientId?: string | null;
  clientName?: string;
  leadId?: string | null;
  /** True when the party is a lead, not (yet) a client. */
  isLead?: boolean;
  projectId?: string | null;
  projectName?: string;
  taskId?: string;
  taskTitle?: string;
  ticketId?: string;
  ticketLabel?: string;
  /** HR documents: the employee or agency worker. */
  personName?: string;
  amount?: number | null;
  currency?: string | null;
  /** `group` is the status group of an issued document ("draft" | "open" | "won" | "lost" | "cancelled"). */
  status?: { key: string; label: string; tone: DocumentTone; group?: string | null };
  sent?: { sent: boolean; at?: string | null };
  validUntil?: string | null;
  remindDays?: number | null;
  /** Local "YYYY-MM-DD HH:MM" or "YYYY-MM-DD". */
  addedAt: string;
  addedBy?: string;
  /** Issued documents, or no edit permission. */
  readOnly: boolean;
  /** The issued document itself. */
  issued?: InvoiceOffer;
  ref: { eventId?: string; projectId?: string; slotId?: string; slotCustom?: boolean; attrId?: string; recordId?: string };
}

// ---- api/documents.php responses (Part C4) -------------------------------

/** One row the sync data lacks: task files, ticket attachments not in sync, HR files. */
export interface ExtraRow {
  key: string;
  /** Id of the file in its own table (task file, agency file, employee file). */
  id?: string;
  source: "task" | "ticket" | "employee" | "agency";
  /** Defaults from the source: task -> task_file, ticket -> ticket_file, employee -> hr_file, agency -> agency_file. */
  kind?: DocumentKind;
  fileName: string;
  mime?: string;
  filePath?: string;
  downloadUrl?: string;
  sizeBytes?: number | null;
  /** UTC for every source: task and agency files are "YYYY-MM-DD HH:MM:SS" (the server converts them from the MySQL session zone); employee files are an ISO instant with "Z". The collector converts it to local. */
  addedAt: string;
  addedBy?: string;
  taskId?: string;
  taskTitle?: string;
  ticketId?: string;
  ticketLabel?: string;
  projectId?: string | null;
  projectName?: string;
  clientId?: string | null;
  clientName?: string;
  /** Employee or agency worker id and name. */
  personId?: string;
  personName?: string;
  /** Agency file category. */
  category?: string;
}

export interface DocumentIndexItem {
  sha256?: string | null;
  sizeBytes?: number | null;
  mime?: string | null;
  pageCount?: number | null;
  docKind?: string | null;
  validUntil?: string | null;
  remindDays?: number | null;
  uploadedBy?: string | null;
  /** Database time, UTC; the collector converts it to local. */
  uploadedAt?: string | null;
  hasText?: boolean;
}

export type DocumentIndexMap = Record<string, DocumentIndexItem>;

export interface DocumentSearchHit {
  key: string;
  snippet: string;
  count: number;
  page?: number | null;
}

/** Server search hits, by document key. */
export type DocumentHitMap = Map<string, { snippet: string; count: number; page?: number | null }>;

export interface DocumentStorageInfo {
  totalBytes: number;
  byGroup: Partial<Record<DocumentGroup, number>>;
  largest: { key: string; bytes: number }[];
}

export interface DocumentDuplicateMatch {
  key: string;
  fileName: string;
  clientName: string;
  addedAt: string;
}

export interface DocumentSuggestion {
  kind: DocumentKind | string;
  clientId?: string;
  projectId?: string;
  reason: string;
}

export interface SavedDocumentView {
  id: string;
  name: string;
  filters: DocumentFilters;
  shared: boolean;
  ownerUserId?: string;
}

// ---- filters --------------------------------------------------------------

export type DocumentPeriodPreset =
  | "all" | "today" | "7d" | "30d" | "this_quarter" | "this_year" | "last_year" | "custom";

export interface DocumentFilters {
  /** Group tab; "all" shows every group. */
  group: DocumentGroup | "all";
  kinds: DocumentKind[];
  /** Match `clientId` of the document. */
  clientIds: string[];
  /** Match `leadId` of the document. */
  leadIds: string[];
  projectIds: string[];
  taskIds: string[];
  ticketIds: string[];
  /** Match `addedBy`. */
  uploaders: string[];
  formats: DocumentFormat[];
  /** Status keys of issued documents. */
  statuses: string[];
  period: DocumentPeriodPreset;
  /** Inclusive "YYYY-MM-DD", used when `period` is "custom". */
  from?: string;
  to?: string;
  /** Documents with no client, lead or project. */
  onlyUnlinked: boolean;
  /** Valid-until within N days (already expired ones included); null = off. */
  expiringWithinDays: number | null;
  /** Issued documents that were not sent. */
  notSent: boolean;
  /** Free text query. */
  query: string;
}

export type DocumentSortKey = "addedAt" | "title" | "client" | "amount" | "kind" | "status";

export interface DocumentSort {
  key: DocumentSortKey;
  dir: "asc" | "desc";
}

export const DEFAULT_DOCUMENT_FILTERS: DocumentFilters = {
  group: "all",
  kinds: [],
  clientIds: [],
  leadIds: [],
  projectIds: [],
  taskIds: [],
  ticketIds: [],
  uploaders: [],
  formats: [],
  statuses: [],
  period: "all",
  onlyUnlinked: false,
  expiringWithinDays: null,
  notSent: false,
  query: "",
};
