/*
  Collectors of the documents registry: one per sync source, each returning
  `RegistryDocument[]` (docs/DOCUMENTS-REGISTRY.md, C2 and C5). They replace the
  row building FilesView used to do. Pure: no fetch, no clock (`today` is passed).

  Client <-> lead resolution goes through `leadClient.ts` (the `clientId` link),
  never through names. The `unassigned-docs` pseudo-lead is shown as unlinked
  (B2.3).
*/

import type { FinancialRecord, InvoiceOffer, Lead, Project, ProjectType, Ticket, TimelineAttachment } from "../../types/index.ts";
import type {
  DocumentIndexItem, DocumentIndexMap, DocumentKind, DocumentTone, ExtraRow, RegistryDocument,
} from "../../types/documents.ts";
import { isClientRecord } from "../clientRecord.ts";
import { formatBytes } from "../formatBytes.ts";
import { resolveLinkedClient } from "../leadClient.ts";
import {
  DEFAULT_INVOICE_STATUS_DEFS, DEFAULT_OFFER_STATUS_DEFS, offerStatusGroup, offerStatusLabel,
} from "../offerStatuses.ts";
import type { OfferStatusDef } from "../offerStatuses.ts";
import { collectProjectRegistryFiles, collectProjectTimelineFiles, uploadDiskName } from "../projectDocuments.ts";
import { collectLeadOfferFiles } from "../timelineFiles.ts";
import { dateOnly, formatOfFileName, groupOfKind, isDocumentKind, isoInstantToLocal, normalizeStamp, parseSizeLabel, timelineEntryLabel, utcStampToLocal } from "./meta.ts";
import type { Translate } from "./meta.ts";
import { sentState } from "./sent.ts";

/** The pseudo-lead mail filing writes unassigned documents to. Shown as unlinked. */
export const UNASSIGNED_LEAD_ID = "unassigned-docs";

export interface CollectSources {
  leads: Lead[];
  invoicesOffers?: InvoiceOffer[];
  projects?: Project[];
  projectTypes?: ProjectType[];
  financialRecords?: FinancialRecord[];
  tickets?: Ticket[];
}

export interface CollectOptions {
  t: Translate;
  /** The module's `edit` access; without it every row is read-only. Default true. */
  canEdit?: boolean;
  /** Configurable statuses of proformas / invoices and of price offers (Settings). */
  invoiceStatuses?: readonly OfferStatusDef[];
  offerStatuses?: readonly OfferStatusDef[];
  /** Local "YYYY-MM-DD"; decides whether an open invoice is overdue. Omit to skip that. */
  today?: string;
}

// ---- party resolution -------------------------------------------------------

export interface Party {
  clientId: string | null;
  clientName: string;
  leadId: string | null;
  isLead: boolean;
}

const NO_PARTY: Party = { clientId: null, clientName: "", leadId: null, isLead: false };

/**
 * Resolves lead/client ids of a source record to one `Party`. A lead linked to a
 * client yields both ids; a client record yields only `clientId`; a lead without
 * a client yields `leadId` with `isLead`. An unknown id, or the `unassigned-docs`
 * pseudo-lead, yields no party (the document shows as unlinked).
 */
export const makePartyResolver = (leads: readonly Lead[]) => {
  const byId = new Map<string, Lead>();
  for (const lead of leads) byId.set(lead.id, lead);
  const cache = new Map<string, Party>();

  const fromId = (id: string | null | undefined): Party => {
    if (!id || id === UNASSIGNED_LEAD_ID) return NO_PARTY;
    const hit = cache.get(id);
    if (hit) return hit;
    const lead = byId.get(id);
    let party: Party = NO_PARTY;
    if (lead) {
      if (isClientRecord(lead)) {
        party = { clientId: lead.id, clientName: lead.name, leadId: null, isLead: false };
      } else {
        const client = (lead.clientId ? byId.get(lead.clientId) : undefined) ?? resolveLinkedClient(lead, leads as Lead[]);
        party = client
          ? { clientId: client.id, clientName: client.name, leadId: lead.id, isLead: false }
          : { clientId: null, clientName: lead.name, leadId: lead.id, isLead: true };
      }
    }
    cache.set(id, party);
    return party;
  };

  /** Combines a record's `leadId` and `clientId` (either may be empty). */
  const resolve = (leadId?: string | null, clientId?: string | null, fallbackName = ""): Party => {
    const fromLead = fromId(leadId);
    const fromClient = fromId(clientId);
    let party: Party;
    if (fromLead.clientId || fromLead.leadId) {
      party = fromLead.clientId || !fromClient.clientId ? fromLead : {
        ...fromLead, clientId: fromClient.clientId, clientName: fromClient.clientName, isLead: false,
      };
    } else {
      party = fromClient;
    }
    if (!party.clientName && !party.clientId && !party.leadId && fallbackName) {
      return { ...party, clientName: fallbackName };
    }
    return party;
  };
  return resolve;
};

export type PartyResolver = ReturnType<typeof makePartyResolver>;

// ---- helpers ----------------------------------------------------------------

/** "2026-12-04 10:30" -> "04. 12."; "" when the stamp has no date. */
export const shortDate = (stamp: string | undefined | null): string => {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(String(stamp ?? ""));
  return m ? `${m[2]}. ${m[1]}.` : "";
};

const joinNonEmpty = (parts: Array<string | undefined | null>, sep: string): string =>
  parts.map(p => String(p ?? "").trim()).filter(Boolean).join(sep);

const projectNameOf = (project: Project, resolveParty: PartyResolver, untitled: string): string => {
  const own = String(project.name ?? "").trim();
  if (own) return own;
  const party = resolveParty(project.leadId, project.clientId);
  return party.clientName || untitled;
};

const fileBase = (doc: { fileName?: string; filePath?: string; sizeLabel?: string }) => {
  const sizeBytes = parseSizeLabel(doc.sizeLabel);
  return { format: formatOfFileName(doc.fileName), sizeBytes };
};

// ---- lead / client timeline -------------------------------------------------

const timelineKind = (eventType: string, rowFileType: string): DocumentKind => {
  if (eventType === "offer") return rowFileType === "contract" ? "contract" : rowFileType === "invoice" ? "invoice" : "price_offer";
  switch (eventType) {
    case "invoice": return "invoice";
    case "advance_receipt": return "advance_receipt";
    case "proforma_invoice": return "proforma";
    case "order": return "order";
    case "delivery_note": return "delivery_note";
    default: return "attachment";
  }
};

/**
 * One row per file on any lead or client timeline entry, images included.
 * Hidden mail entries are skipped (by `collectLeadOfferFiles`); the offer value
 * is set only on offers; the `unassigned-docs` pseudo-lead's files are unlinked.
 */
export const collectTimelineDocuments = (
  leads: readonly Lead[],
  resolveParty: PartyResolver,
  options: CollectOptions,
): RegistryDocument[] => {
  const { t, canEdit = true } = options;
  const out: RegistryDocument[] = [];
  for (const lead of leads) {
    if (!lead.timeline || lead.timeline.length === 0) continue;
    const rows = collectLeadOfferFiles([lead], "");
    if (rows.length === 0) continue;
    const party = resolveParty(lead.id);
    const events = new Map(lead.timeline.map(e => [e.id, e]));
    const counters = new Map<string, number>();
    const asClient = isClientRecord(lead) && lead.id !== UNASSIGNED_LEAD_ID;
    const origin = asClient ? "client_timeline" : "lead_timeline";
    const originName = asClient
      ? t("Client timeline", "Časová os klienta", "Ügyfél idővonala")
      : t("Lead timeline", "Časová os dopytu", "Érdeklődő idővonala");
    for (const row of rows) {
      const index = counters.get(row.eventId) ?? 0;
      counters.set(row.eventId, index + 1);
      const event = events.get(row.eventId);
      const kind = timelineKind(row.eventType, row.fileType);
      const addedAt = normalizeStamp(row.uploadedAt);
      const entryTitle = String(event?.title ?? "").trim() || timelineEntryLabel(row.eventType, t);
      const date = shortDate(addedAt);
      out.push({
        key: `tl:${row.eventId}:${index}`,
        group: groupOfKind(kind),
        kind,
        origin,
        originLabel: `${originName} · ${entryTitle}${date ? `, ${date}` : ""}`,
        title: row.fileName,
        subtitle: row.fileSize || undefined,
        fileName: row.fileName,
        filePath: row.filePath,
        downloadUrl: row.filePath,
        indexKey: uploadDiskName(row.filePath),
        sizeLabel: row.fileSize || undefined,
        ...fileBase({ fileName: row.fileName, sizeLabel: row.fileSize }),
        clientId: party.clientId,
        clientName: party.clientName || undefined,
        leadId: party.leadId,
        isLead: party.isLead,
        projectId: null,
        amount: row.offerValue > 0 ? row.offerValue : null,
        addedAt,
        addedBy: event?.author || undefined,
        readOnly: !canEdit,
        ref: { eventId: row.eventId },
      });
    }
  }
  return out;
};

// ---- issued documents -------------------------------------------------------

const statusTone = (group: string | null, kind: DocumentKind, overdue: boolean): DocumentTone => {
  switch (group) {
    case "won": return "ok";
    case "lost": return "bad";
    case "open": return kind === "price_offer" ? "info" : overdue ? "bad" : "warn";
    default: return "neutral";
  }
};

/**
 * Price offers, proformas and invoices as issued documents: read-only, they open
 * in their module. Status labels and tones come from the configured status list.
 */
export const collectIssuedDocuments = (
  invoicesOffers: readonly InvoiceOffer[],
  resolveParty: PartyResolver,
  options: CollectOptions,
): RegistryDocument[] => {
  const { t, today } = options;
  return invoicesOffers.map(doc => {
    const kind: DocumentKind = doc.type;
    const isOffer = doc.type === "price_offer";
    const defs = isOffer
      ? options.offerStatuses ?? DEFAULT_OFFER_STATUS_DEFS
      : options.invoiceStatuses ?? DEFAULT_INVOICE_STATUS_DEFS;
    const party = resolveParty(doc.leadId, doc.clientId, doc.clientName || "");
    const group = offerStatusGroup(doc.status, defs);
    const due = dateOnly(doc.dueDate);
    const overdue = !isOffer && group === "open" && !!today && !!due && due < today;
    const addedAt = normalizeStamp(doc.issuedAt || doc.createdAt);
    const moduleName = isOffer ? t("Price offers", "Cenové ponuky", "Árajánlatok") : t("Invoicing", "Fakturácia", "Számlázás");
    const filePath = String(doc.filePath ?? doc.externalPdfUrl ?? "").trim();
    return {
      key: `doc:${doc.id}`,
      group: groupOfKind(kind),
      kind,
      origin: isOffer ? "price_offers" : "invoicing",
      originLabel: joinNonEmpty([moduleName, shortDate(addedAt)], " · "),
      title: doc.documentNumber,
      subtitle: joinNonEmpty([doc.title, doc.subject], " — ") || undefined,
      fileName: doc.fileName || undefined,
      filePath: filePath || undefined,
      downloadUrl: filePath || undefined,
      format: "pdf" as const,
      clientId: party.clientId,
      clientName: party.clientName || doc.clientName || undefined,
      leadId: party.leadId,
      isLead: party.isLead,
      projectId: null,
      amount: Number(doc.totalPrice) || 0,
      currency: doc.currency || null,
      status: { key: doc.status, label: offerStatusLabel(doc.status, t, defs), tone: statusTone(group, kind, overdue), group },
      sent: sentState(doc, defs),
      validUntil: isOffer ? dateOnly(doc.validUntil) || null : null,
      addedAt,
      addedBy: doc.createdBy || undefined,
      readOnly: true,
      issued: doc,
      ref: { recordId: doc.id },
    };
  });
};

// ---- projects ---------------------------------------------------------------

/**
 * Files on project slots (default, custom and "files" attributes) and on project
 * timeline entries, paired with the project and its client.
 */
export const collectProjectDocuments = (
  projects: readonly Project[],
  projectTypes: readonly ProjectType[],
  leads: readonly Lead[],
  resolveParty: PartyResolver,
  options: CollectOptions,
): RegistryDocument[] => {
  const { t, canEdit = true } = options;
  const untitledProject = t("Untitled project", "Projekt bez názvu", "Névtelen projekt");
  const opts = { untitledProject, unknownSize: "" };
  const byProject = new Map(projects.map(p => [p.id, p]));
  const out: RegistryDocument[] = [];

  const common = (projectId: string) => {
    const project = byProject.get(projectId);
    const party = project ? resolveParty(project.leadId, project.clientId) : NO_PARTY;
    return { project, party };
  };

  const slotCounters = new Map<string, number>();
  for (const row of collectProjectRegistryFiles(projects as Project[], projectTypes as ProjectType[], leads as Lead[], opts)) {
    const { project, party } = common(row.projectId);
    const ck = `${row.projectId}:${row.slotId}`;
    const index = slotCounters.get(ck) ?? 0;
    slotCounters.set(ck, index + 1);
    out.push({
      key: `proj:${row.projectId}:${row.slotId}:${index}`,
      group: "project",
      kind: "project_file",
      origin: "project_slot",
      originLabel: joinNonEmpty([row.projectName, row.slotName], " · "),
      title: row.fileName,
      subtitle: row.fileSize || undefined,
      fileName: row.fileName,
      filePath: row.filePath || undefined,
      downloadUrl: row.filePath || undefined,
      indexKey: row.filePath ? uploadDiskName(row.filePath) : undefined,
      sizeLabel: row.fileSize || undefined,
      ...fileBase({ fileName: row.fileName, sizeLabel: row.fileSize }),
      clientId: party.clientId,
      clientName: party.clientName || row.clientName || undefined,
      leadId: party.leadId,
      isLead: party.isLead,
      projectId: row.projectId,
      projectName: project ? projectNameOf(project, resolveParty, untitledProject) : row.projectName,
      addedAt: normalizeStamp(row.uploadedAt),
      readOnly: !canEdit,
      ref: { projectId: row.projectId, slotId: row.slotId, slotCustom: row.slotCustom },
    });
  }

  const tlCounters = new Map<string, number>();
  for (const row of collectProjectTimelineFiles(projects as Project[], projectTypes as ProjectType[], leads as Lead[], opts)) {
    const { project, party } = common(row.projectId);
    const ck = `${row.projectId}:${row.timelineEventId}:${row.slotId}`;
    const index = tlCounters.get(ck) ?? 0;
    tlCounters.set(ck, index + 1);
    const event = project?.timeline?.find(e => e.id === row.timelineEventId);
    out.push({
      key: `ptl:${row.projectId}:${row.timelineEventId}:${row.slotId}:${index}`,
      group: "project",
      kind: "project_file",
      origin: "project_timeline",
      originLabel: joinNonEmpty([row.projectName, row.summary], " · "),
      title: row.fileName,
      subtitle: row.fileSize || undefined,
      fileName: row.fileName,
      filePath: row.filePath || undefined,
      downloadUrl: row.filePath || undefined,
      indexKey: row.filePath ? uploadDiskName(row.filePath) : undefined,
      sizeLabel: row.fileSize || undefined,
      ...fileBase({ fileName: row.fileName, sizeLabel: row.fileSize }),
      clientId: party.clientId,
      clientName: party.clientName || row.clientName || undefined,
      leadId: party.leadId,
      isLead: party.isLead,
      projectId: row.projectId,
      projectName: project ? projectNameOf(project, resolveParty, untitledProject) : row.projectName,
      addedAt: normalizeStamp(row.uploadedAt),
      addedBy: (event as { author?: string } | undefined)?.author || undefined,
      readOnly: !canEdit,
      ref: { projectId: row.projectId, eventId: row.timelineEventId, attrId: row.slotId },
    });
  }
  return out;
};

// ---- financial records ------------------------------------------------------

const financeTone = (status: string): DocumentTone =>
  status === "paid" ? "ok" : status === "overdue" ? "bad" : status === "pending" || status === "partially_paid" ? "warn" : "neutral";

const financeStatusLabel = (status: string, t: Translate): string => {
  switch (status) {
    case "paid": return t("Paid", "Zaplatená", "Fizetve");
    case "overdue": return t("Overdue", "Po splatnosti", "Lejárt");
    case "pending": return t("Pending", "Čaká na úhradu", "Függőben");
    case "partially_paid": return t("Partially paid", "Čiastočne zaplatená", "Részben fizetve");
    case "cancelled": return t("Cancelled", "Zrušená", "Törölve");
    default: return t("Planned", "Plánovaná", "Tervezett");
  }
};

/**
 * Attachments of financial records. An expense's attachment is a received
 * invoice; any other record's attachment is a plain attachment. A file with no
 * stored path cannot be opened and is skipped.
 */
export const collectFinanceDocuments = (
  records: readonly FinancialRecord[],
  projects: readonly Project[],
  resolveParty: PartyResolver,
  options: CollectOptions,
): RegistryDocument[] => {
  const { t, canEdit = true } = options;
  const untitled = t("Untitled project", "Projekt bez názvu", "Névtelen projekt");
  const byProject = new Map(projects.map(p => [p.id, p]));
  const out: RegistryDocument[] = [];
  for (const record of records) {
    const files = (record.attachments ?? []).filter((f: TimelineAttachment) => String(f?.name ?? "").trim() && String(f?.path ?? "").trim());
    if (files.length === 0) continue;
    const kind: DocumentKind = record.type === "expense" ? "received_invoice" : "attachment";
    const party = resolveParty(null, record.clientId);
    const project = record.projectId ? byProject.get(record.projectId) : undefined;
    const addedAt = normalizeStamp(record.createdAt || record.issueDate);
    const amount = Number(record.amountReal) || Number(record.amountPlanned) || 0;
    files.forEach((file, index) => {
      const path = String(file.path).trim();
      out.push({
        key: `fin:${record.id}:${index}`,
        group: groupOfKind(kind),
        kind,
        origin: "finance",
        originLabel: joinNonEmpty([t("Finance", "Financie", "Pénzügy"), record.title], " · "),
        title: file.name,
        subtitle: String(file.size ?? "").trim() || undefined,
        fileName: file.name,
        filePath: path,
        downloadUrl: path,
        indexKey: uploadDiskName(path),
        sizeLabel: String(file.size ?? "").trim() || undefined,
        ...fileBase({ fileName: file.name, sizeLabel: file.size }),
        clientId: party.clientId,
        clientName: party.clientName || undefined,
        leadId: party.leadId,
        isLead: party.isLead,
        projectId: record.projectId || null,
        projectName: project ? projectNameOf(project, resolveParty, untitled) : undefined,
        amount,
        currency: record.currency || null,
        status: { key: record.status, label: financeStatusLabel(record.status, t), tone: financeTone(record.status) },
        addedAt,
        addedBy: record.createdBy || undefined,
        readOnly: !canEdit,
        ref: { recordId: record.id },
      });
    });
  }
  return out;
};

// ---- tickets ----------------------------------------------------------------

/** Files on tickets and ticket messages. Read-only in the registry. Inline (data URL only) attachments are skipped. */
export const collectTicketDocuments = (
  tickets: readonly Ticket[],
  projects: readonly Project[],
  resolveParty: PartyResolver,
  options: CollectOptions,
): RegistryDocument[] => {
  const { t } = options;
  const untitled = t("Untitled project", "Projekt bez názvu", "Névtelen projekt");
  const byProject = new Map(projects.map(p => [p.id, p]));
  const out: RegistryDocument[] = [];
  for (const ticket of tickets) {
    const party = resolveParty(ticket.leadId, ticket.clientId);
    const project = ticket.projectId ? byProject.get(ticket.projectId) : undefined;
    const label = joinNonEmpty([ticket.ticketNumber, ticket.subject || ticket.title], " · ");
    const sources: Array<{ id: string; list: typeof ticket.attachments; at: string; by?: string }> = [
      { id: "root", list: ticket.attachments, at: ticket.createdAt, by: ticket.reporterName || undefined },
      ...(ticket.messages ?? []).map(m => ({ id: m.id, list: m.attachments, at: m.createdAt, by: m.authorName || undefined })),
    ];
    for (const src of sources) {
      (src.list ?? []).forEach((file, index) => {
        const path = String(file.path ?? file.url ?? "").trim();
        const name = String(file.name ?? "").trim();
        if (!name || !path) return;
        out.push({
          key: `tk:${ticket.id}:${src.id}:${index}`,
          group: "work",
          kind: "ticket_file",
          origin: "ticket",
          originLabel: joinNonEmpty([t("Ticket", "Tiket", "Jegy"), label], " · "),
          title: name,
          subtitle: String(file.size ?? "").trim() || undefined,
          fileName: name,
          filePath: path,
          downloadUrl: path,
          indexKey: uploadDiskName(path),
          sizeLabel: String(file.size ?? "").trim() || undefined,
          ...fileBase({ fileName: name, sizeLabel: file.size }),
          clientId: party.clientId,
          clientName: party.clientName || undefined,
          leadId: party.leadId,
          isLead: party.isLead,
          projectId: ticket.projectId || null,
          projectName: project ? projectNameOf(project, resolveParty, untitled) : undefined,
          ticketId: ticket.id,
          ticketLabel: label,
          addedAt: normalizeStamp(src.at),
          addedBy: src.by,
          readOnly: true,
          ref: { eventId: src.id === "root" ? undefined : src.id },
        });
      });
    }
  }
  return out;
};

// ---- all sources ------------------------------------------------------------

/** Every sync-sourced document, newest first. `extra` rows and `index` metadata are merged by `mergeExtras`. */
export const collectAllDocuments = (sources: CollectSources, options: CollectOptions): RegistryDocument[] => {
  const leads = sources.leads ?? [];
  const projects = sources.projects ?? [];
  const resolveParty = makePartyResolver(leads);
  const rows = [
    ...collectTimelineDocuments(leads, resolveParty, options),
    ...collectIssuedDocuments(sources.invoicesOffers ?? [], resolveParty, options),
    ...collectProjectDocuments(projects, sources.projectTypes ?? [], leads, resolveParty, options),
    ...collectFinanceDocuments(sources.financialRecords ?? [], projects, resolveParty, options),
    ...collectTicketDocuments(sources.tickets ?? [], projects, resolveParty, options),
  ];
  return rows.sort((a, b) => b.addedAt.localeCompare(a.addedAt) || a.key.localeCompare(b.key));
};

// ---- extra rows and index metadata -----------------------------------------

const DEFAULT_EXTRA_KIND: Record<ExtraRow["source"], DocumentKind> = {
  task: "task_file", ticket: "ticket_file", employee: "hr_file", agency: "agency_file",
};

/** Turns one `extra` row of `documents.php` into a `RegistryDocument`. */
export const extraRowToDocument = (row: ExtraRow, options: CollectOptions): RegistryDocument => {
  const { t, canEdit = true } = options;
  const kind: DocumentKind = row.kind && isDocumentKind(row.kind) ? row.kind : DEFAULT_EXTRA_KIND[row.source];
  const sourceName =
    row.source === "task" ? t("Task", "Úloha", "Feladat")
    : row.source === "ticket" ? t("Ticket", "Tiket", "Jegy")
    : row.source === "employee" ? t("Employee", "Zamestnanec", "Munkavállaló")
    : t("Agency worker", "Agentúrny pracovník", "Ügynökségi munkavállaló");
  const detail = row.source === "task" ? row.taskTitle : row.source === "ticket" ? row.ticketLabel : row.personName;
  const origin = row.source === "task" ? "task" : row.source === "ticket" ? "ticket" : row.source === "employee" ? "employee" : "agency";
  return {
    key: row.key,
    group: groupOfKind(kind),
    kind,
    origin,
    originLabel: joinNonEmpty([sourceName, detail], " · "),
    title: row.fileName,
    fileName: row.fileName,
    filePath: row.filePath,
    downloadUrl: row.downloadUrl ?? row.filePath,
    indexKey: row.key,
    sizeBytes: row.sizeBytes ?? undefined,
    sizeLabel: row.sizeBytes ? formatBytes(row.sizeBytes, 1) : undefined,
    format: formatOfFileName(row.fileName),
    clientId: row.clientId ?? null,
    clientName: row.clientName || undefined,
    leadId: null,
    projectId: row.projectId ?? null,
    projectName: row.projectName || undefined,
    taskId: row.taskId,
    taskTitle: row.taskTitle,
    ticketId: row.ticketId,
    ticketLabel: row.ticketLabel,
    personName: row.personName,
    addedAt: row.source === "task" || row.source === "agency" ? utcStampToLocal(row.addedAt) : row.source === "employee" ? isoInstantToLocal(row.addedAt) : normalizeStamp(row.addedAt),
    addedBy: row.addedBy,
    readOnly: row.source === "ticket" ? true : !canEdit,
    ref: {},
  };
};

/**
 * Adds the index metadata of one file to its row: exact size and page count (the
 * subtitle), validity, an overridden kind ("Zmeniť typ", never on issued
 * documents), the uploader, and, for project slot files, the real upload time.
 */
export const applyIndexItem = (doc: RegistryDocument, item: DocumentIndexItem | undefined, t: Translate): RegistryDocument => {
  if (!item) return doc;
  const next: RegistryDocument = { ...doc };
  if (item.sizeBytes && item.sizeBytes > 0) {
    next.sizeBytes = item.sizeBytes;
    next.sizeLabel = formatBytes(item.sizeBytes, 1);
  }
  if (!doc.issued) {
    const sub = joinNonEmpty([
      next.sizeLabel,
      item.pageCount && item.pageCount > 0 ? `${item.pageCount} ${t("pages", "strán", "oldal")}` : "",
    ], " · ");
    if (sub) next.subtitle = sub;
    if (item.docKind && isDocumentKind(item.docKind) && item.docKind !== doc.kind) {
      next.kind = item.docKind;
      next.group = groupOfKind(item.docKind);
    }
  }
  if (item.validUntil) next.validUntil = dateOnly(item.validUntil);
  if (item.remindDays != null) next.remindDays = item.remindDays;
  if (!next.addedBy && item.uploadedBy) next.addedBy = item.uploadedBy;
  if (item.uploadedAt && (doc.origin === "project_slot" || !doc.addedAt)) next.addedAt = utcStampToLocal(item.uploadedAt);
  return next;
};

/**
 * Merges the server's `extra` rows (task files, HR files, ticket files missing
 * from sync) into the sync-sourced rows and applies `index` metadata to all of
 * them. A row whose key is already present is not added twice. Pure: nothing is
 * fetched; the caller passes what `api.ts` returned.
 */
export const mergeExtras = (
  rows: readonly RegistryDocument[],
  extra: readonly ExtraRow[],
  index: DocumentIndexMap,
  options: CollectOptions,
): RegistryDocument[] => {
  const seen = new Set(rows.map(r => r.key));
  const all = [...rows];
  for (const row of extra) {
    if (!row?.key || seen.has(row.key)) continue;
    seen.add(row.key);
    all.push(extraRowToDocument(row, options));
  }
  return all
    .map(doc => applyIndexItem(doc, index[doc.indexKey ?? doc.key], options.t))
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt) || a.key.localeCompare(b.key));
};
