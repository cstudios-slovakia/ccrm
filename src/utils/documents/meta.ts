/*
  Small shared helpers of the documents registry: kind <-> group, file formats,
  labels, text normalisation and date arithmetic. Pure; strings are produced
  through a `t(en, sk, hu)` passed in.
*/

import type { DocumentFormat, DocumentGroup, DocumentKind, RegistryDocument } from "../../types/documents.ts";

/** `t(en, sk, hu)`: picks the string of the active language. */
export type Translate = (en: string, sk: string, hu: string) => string;

/** English fallback translator, for callers that do not care about wording. */
export const identityT: Translate = (en) => en;

/** Group of each kind (C2). */
export const KIND_GROUP: Record<DocumentKind, DocumentGroup> = {
  price_offer: "business",
  proforma: "business",
  invoice: "business",
  contract: "business",
  order: "business",
  advance_receipt: "business",
  delivery_note: "business",
  received_invoice: "received",
  attachment: "attachments",
  project_file: "project",
  task_file: "work",
  ticket_file: "work",
  hr_contract: "hr",
  hr_file: "hr",
  agency_file: "hr",
};

export const ALL_DOCUMENT_KINDS = Object.keys(KIND_GROUP) as DocumentKind[];
export const ALL_DOCUMENT_GROUPS: DocumentGroup[] = ["business", "received", "attachments", "project", "work", "hr"];

/** True when `value` is one of the known kinds. */
export const isDocumentKind = (value: unknown): value is DocumentKind =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(KIND_GROUP, value);

/** The group a kind belongs to. */
export const groupOfKind = (kind: DocumentKind): DocumentGroup => KIND_GROUP[kind];

/** Kinds of documents the app issues itself; they open in their module and are never re-typed here. */
export const ISSUED_KINDS: readonly DocumentKind[] = ["price_offer", "proforma", "invoice"];

/** Readable name of a kind. */
export const kindLabel = (kind: DocumentKind, t: Translate): string => {
  switch (kind) {
    case "price_offer": return t("Price offer", "Cenová ponuka", "Árajánlat");
    case "proforma": return t("Proforma", "Zálohová faktúra", "Előlegszámla");
    case "invoice": return t("Invoice", "Faktúra", "Számla");
    case "contract": return t("Contract", "Zmluva", "Szerződés");
    case "order": return t("Order", "Objednávka", "Megrendelés");
    case "advance_receipt": return t("Advance receipt", "Doklad o preddavku", "Előlegbizonylat");
    case "delivery_note": return t("Delivery note", "Dodací list", "Szállítólevél");
    case "received_invoice": return t("Received invoice", "Prijatá faktúra", "Beérkezett számla");
    case "attachment": return t("Attachment", "Príloha", "Melléklet");
    case "project_file": return t("Project file", "Súbor projektu", "Projektfájl");
    case "task_file": return t("Task file", "Súbor úlohy", "Feladatfájl");
    case "ticket_file": return t("Ticket file", "Súbor tiketu", "Jegyfájl");
    case "hr_contract": return t("Employment contract", "Pracovná zmluva", "Munkaszerződés");
    case "hr_file": return t("HR document", "Dokument zamestnanca", "Munkavállalói dokumentum");
    case "agency_file": return t("Agency worker file", "Súbor agentúrneho pracovníka", "Ügynökségi munkavállaló fájlja");
  }
};

/** Readable name of a group (tab label). */
export const groupLabel = (group: DocumentGroup, t: Translate): string => {
  switch (group) {
    case "business": return t("Business", "Obchodné", "Üzleti");
    case "received": return t("Received", "Prijaté", "Beérkezett");
    case "attachments": return t("Attachments", "Prílohy", "Mellékletek");
    case "project": return t("Projects", "Projekty", "Projektek");
    case "work": return t("Work", "Práca", "Munka");
    case "hr": return t("HR", "Ľudské zdroje", "HR");
  }
};

/** Label of a lead timeline entry type, used for attachments and the origin line. */
export const timelineEntryLabel = (eventType: string | undefined, t: Translate): string => {
  switch (eventType) {
    case "order": return t("Order", "Objednávka", "Megrendelés");
    case "advance_receipt": return t("Advance receipt", "Doklad o preddavku", "Előlegbizonylat");
    case "invoice": return t("Invoice", "Faktúra", "Számla");
    case "proforma_invoice": return t("Proforma", "Zálohová faktúra", "Előlegszámla");
    case "delivery_note": return t("Delivery note", "Dodací list", "Szállítólevél");
    case "appointment": return t("Meeting", "Stretnutie", "Megbeszélés");
    case "phone": return t("Call", "Hovor", "Hívás");
    case "email": return t("E-mail", "E-mail", "E-mail");
    case "whatsapp": return "WhatsApp";
    case "note": return t("Note", "Poznámka", "Jegyzet");
    default: return t("Attachment", "Príloha", "Melléklet");
  }
};

const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "svg", "tif", "tiff", "avif"]);
const OFFICE_EXT = new Set(["doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "csv", "txt", "rtf"]);
const ZIP_EXT = new Set(["zip", "rar", "7z", "gz", "tar", "tgz"]);

/** The lower-case extension of a file name or path, without the dot ("" when none). */
export const fileExtension = (name: string | undefined | null): string => {
  const base = String(name ?? "").split(/[?#]/)[0].split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
};

/** pdf / image / office / zip / other, from the extension. */
export const formatOfFileName = (name: string | undefined | null): DocumentFormat => {
  const ext = fileExtension(name);
  if (ext === "pdf") return "pdf";
  if (IMAGE_EXT.has(ext)) return "image";
  if (OFFICE_EXT.has(ext)) return "office";
  if (ZIP_EXT.has(ext)) return "zip";
  return "other";
};

/** "1.5 MB" / "320 KB" / "12 Bytes" -> bytes; undefined when it cannot be read. */
export const parseSizeLabel = (label: string | undefined | null): number | undefined => {
  const m = /^\s*([\d.,]+)\s*(bytes?|b|kb|mb|gb|tb)\s*$/i.exec(String(label ?? ""));
  if (!m) return undefined;
  const value = Number(m[1].replace(",", "."));
  if (!Number.isFinite(value)) return undefined;
  const unit = m[2].toLowerCase();
  const pow = unit.startsWith("t") ? 4 : unit.startsWith("g") ? 3 : unit.startsWith("m") ? 2 : unit.startsWith("k") ? 1 : 0;
  return Math.round(value * Math.pow(1024, pow));
};

/** Lower-case, accent-free text for case- and accent-insensitive matching. */
export const normalizeText = (value: unknown): string =>
  String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** "YYYY-MM-DD" part of a stamp ("YYYY-MM-DD HH:MM", ISO, or a bare date). */
export const dateOnly = (stamp: string | undefined | null): string => String(stamp ?? "").trim().slice(0, 10);

/** Stamps from the server may carry a "T"; the registry stores "YYYY-MM-DD HH:MM". */
export const normalizeStamp = (stamp: string | undefined | null): string =>
  String(stamp ?? "").trim().replace("T", " ").slice(0, 16);

/**
 * An ISO instant with "Z" or an offset (employee files: `new Date().toISOString()`) as the local
 * "YYYY-MM-DD HH:MM". A stamp without a zone is already local and is only normalized.
 */
export const isoInstantToLocal = (stamp: string | undefined | null): string => {
  const text = String(stamp ?? "").trim();
  if (/T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const d = new Date(text);
    if (!Number.isNaN(d.getTime())) {
      const p = (n: number) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    }
  }
  return normalizeStamp(text);
};

const MS_PER_DAY = 86_400_000;

const dayNumber = (date: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / MS_PER_DAY;
};

/** Whole days from `from` to `to` (both "YYYY-MM-DD"); null if either is not a date. */
export const daysBetween = (from: string, to: string): number | null => {
  const a = dayNumber(from);
  const b = dayNumber(to);
  return a === null || b === null ? null : Math.round(b - a);
};

/** `date` plus `days` ("YYYY-MM-DD"); not affected by the time zone. */
export const addDays = (date: string, days: number): string => {
  const n = dayNumber(date);
  if (n === null) return date;
  return new Date((n + days) * MS_PER_DAY).toISOString().slice(0, 10);
};

/** The party a document belongs to: its client, else its lead, else null. */
export const partyKey = (doc: Pick<RegistryDocument, "clientId" | "leadId">): string | null =>
  doc.clientId || doc.leadId || null;

/**
 * A database time ("YYYY-MM-DD HH:MM:SS", stored in UTC) as the registry's local
 * "YYYY-MM-DD HH:MM". A bare date, or text that is not a stamp, is returned as is.
 *
 * @param offsetMinutes minutes to add to UTC (default: the browser's offset); tests pass one
 */
export const utcStampToLocal = (stamp: string | undefined | null, offsetMinutes?: number): string => {
  const text = String(stamp ?? "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(text);
  if (!m) return text;
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  const offset = offsetMinutes ?? -new Date(utc).getTimezoneOffset();
  return new Date(utc + offset * 60000).toISOString().replace("T", " ").slice(0, 16);
};
