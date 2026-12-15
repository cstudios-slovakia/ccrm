/*
  Files attached to a lead timeline event, as the documents registry sees them.

  An offer (and the other paperwork events) can carry several files in
  `attachments`. `fileName` / `fileSize` / `filePath` only mirror the first one,
  for readers written before multi-file support. The registry used to list that
  one field, so a price offer with a document and two images showed only the
  document — and deleting that row deleted the event, because the row's id was
  the event's id. A file is not the offer. Removing one leaves the event.
*/

import type { TimelineAttachment, TimelineEvent } from "../types";

export interface TimelineFileCarrier {
  id: string;
  fileName?: string;
  fileSize?: string;
  filePath?: string;
  attachments?: TimelineAttachment[];
}

/** Every file on an event. The attachments list wins; a legacy single file is the fallback. */
export const timelineEventFiles = (event: TimelineFileCarrier): TimelineAttachment[] => {
  const listed = (event.attachments ?? []).filter(file => String(file?.name ?? "").trim().length > 0);
  if (listed.length > 0) {
    return listed.map(file => ({
      name: file.name,
      size: file.size,
      // Same address the registry and the download link use, so removing a
      // file that was stored without a path still finds it.
      path: String(file.path ?? "").trim() || `/uploads/${event.id}_${file.name}`,
    }));
  }
  const name = String(event.fileName ?? "").trim();
  if (!name) return [];
  return [{
    name,
    size: event.fileSize,
    path: String(event.filePath ?? "").trim() || `/uploads/${event.id}_${name}`,
  }];
};

/**
 * Drop one file from an event. The event itself stays, with or without files
 * left on it. The legacy single-file fields follow the first remaining file,
 * or are cleared when nothing is left, so an old reader cannot resurrect the
 * file that was just removed.
 */
export const detachTimelineFile = <E extends TimelineFileCarrier>(
  event: E,
  target: { path?: string; name?: string },
): E => {
  const path = String(target.path ?? "").trim();
  const name = String(target.name ?? "").trim();
  if (!path && !name) return event;

  let dropped = false;
  const remaining = timelineEventFiles(event).filter(file => {
    if (dropped) return true;
    const filePath = String(file.path ?? "").trim();
    const hit = path ? filePath === path : file.name === name;
    if (!hit) return true;
    dropped = true;
    return false;
  });
  if (!dropped) return event;

  const next = remaining[0];
  return {
    ...event,
    attachments: remaining,
    fileName: next?.name,
    fileSize: next?.size,
    filePath: next?.path,
  };
};

/**
 * Deleting a file leaves a trace on the timeline: a read-only "Attachment deleted" entry with the
 * file's name, at the moment of the deletion and by whoever did it. Without it the timeline kept
 * saying "Attachment added" as if nothing had happened. The server writes the same entry when the
 * MCP deletes a file (ccrm_delete_lead_event_file_for_user()).
 */
export const ATTACHMENT_DELETED_TYPE = "attachment_deleted";

export const isAttachmentDeletedTrace = (event: { type: string }): boolean => event.type === ATTACHMENT_DELETED_TYPE;

const DELETED_TITLES: Record<"en" | "sk" | "hu", string> = {
  en: "Attachment deleted",
  sk: "Príloha zmazaná",
  hu: "Melléklet törölve",
};

export const attachmentDeletedTitle = (language: string): string =>
  DELETED_TITLES[language as keyof typeof DELETED_TITLES] ?? DELETED_TITLES.en;

export interface AttachmentDeletedTrace {
  id: string;
  type: typeof ATTACHMENT_DELETED_TYPE;
  /** Local wall-clock "YYYY-MM-DD HH:MM". */
  timestamp: string;
  title: string;
  /** The deleted file's name. */
  content: string;
  author?: string;
}

/** The trace for one deleted file. `now` and `suffix` are parameters so the result is deterministic under test. */
export const buildAttachmentDeletedTrace = (input: {
  fileName: string;
  language: string;
  now: string;
  suffix: string;
  author?: string;
}): AttachmentDeletedTrace => ({
  id: `ad-${input.suffix}`,
  type: ATTACHMENT_DELETED_TYPE,
  timestamp: input.now.replace("T", " ").slice(0, 16),
  title: attachmentDeletedTitle(input.language),
  content: input.fileName,
  ...(input.author ? { author: input.author } : {}),
});

/** A unique enough id suffix for a trace written in the browser. */
export const attachmentTraceSuffix = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * True for an "Attachment added" entry whose files have all been deleted. The entry stays on the
 * timeline (it records that something was attached), drawn as inactive and struck through. Only the
 * "Príloha" entry, whose whole point is its files: an offer or a meeting stays what it was without them.
 */
export const isEmptiedAttachmentEntry = (event: TimelineFileCarrier & { type: string }): boolean =>
  event.type === "attachment" && timelineEventFiles(event).length === 0;

/**
 * Detach one file from an entry of a timeline and put the deletion trace at the top (timelines are
 * stored newest first). Nothing changes, trace included, when the entry or the file is not there.
 */
export const detachTimelineFileWithTrace = <E extends TimelineFileCarrier>(
  timeline: E[],
  eventId: string,
  target: { path?: string; name?: string },
  trace: E | AttachmentDeletedTrace,
): E[] => {
  let changed = false;
  const next = timeline.map(event => {
    if (event.id !== eventId) return event;
    const detached = detachTimelineFile(event, target);
    if (detached !== event) changed = true;
    return detached;
  });
  return changed ? [trace as unknown as E, ...next] : timeline;
};

/**
 * The registry's coarse grouping of a timeline file. A price offer keeps the
 * category it was filed under; an invoice or advance receipt is an invoice;
 * every other entry (a "Príloha", a meeting, a call, an order, a delivery note)
 * is an attachment.
 */
export type TimelineRegistryFileType = "offer" | "contract" | "invoice" | "attachment";

export const timelineRegistryFileType = (
  event: { type: string; fileType?: string },
): TimelineRegistryFileType => {
  if (event.type === "offer") {
    return event.fileType === "contract" || event.fileType === "invoice" ? event.fileType : "offer";
  }
  if (event.type === "invoice" || event.type === "advance_receipt" || event.type === "proforma_invoice") return "invoice";
  return "attachment";
};

export interface LeadOfferRegistryFile {
  id: string;
  /** The timeline event this file belongs to. Deleting the file must not delete it. */
  eventId: string;
  /** The entry's own type ("offer", "attachment", "appointment", "order", ...), for its label. */
  eventType: string;
  fileName: string;
  fileSize: string;
  fileType: TimelineRegistryFileType;
  filePath: string;
  clientName: string;
  uploadedAt: string;
  offerValue: number;
  summary: string;
}

type OfferTimelineEvent = TimelineFileCarrier & Pick<TimelineEvent, "timestamp" | "amount" | "content" | "hidden"> & {
  type: string;
  fileType?: string;
};

/**
 * One documents-registry row per file on any timeline entry, images included.
 * It used to read price offers only, so a file filed as a "Príloha", on a
 * meeting or a call, or as an order / invoice / delivery note never reached the
 * registry. An entry with no files is absent here and still lives on the
 * timeline; a mail entry the user removed from the timeline stays out too.
 */
export const collectLeadOfferFiles = (
  leads: { name: string; timeline?: OfferTimelineEvent[] }[],
  unknownSize: string,
): LeadOfferRegistryFile[] => {
  const rows: LeadOfferRegistryFile[] = [];
  for (const lead of leads) {
    for (const event of lead.timeline ?? []) {
      if (event.hidden) continue;
      const files = timelineEventFiles(event);
      if (files.length === 0) continue;
      const fileType = timelineRegistryFileType(event);
      files.forEach((file, index) => {
        const filePath = String(file.path ?? "").trim() || `/uploads/${event.id}_${file.name}`;
        rows.push({
          id: `${event.id}::${index}::${filePath}`,
          eventId: event.id,
          eventType: event.type,
          fileName: file.name,
          fileSize: String(file.size ?? "").trim() || unknownSize,
          fileType,
          filePath,
          clientName: lead.name,
          uploadedAt: event.timestamp,
          offerValue: event.type === "offer" ? Number(event.amount) || 0 : 0,
          summary: event.content || "",
        });
      });
    }
  }
  return rows;
};
