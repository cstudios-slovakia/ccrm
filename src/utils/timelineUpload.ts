/*
  Picking and uploading the files a history-timeline entry carries.

  Shared by the lead and the client timeline loggers: any entry (a call, an e-mail,
  a meeting, a price offer, a business document or a "Príloha") can carry several
  files. They are uploaded one by one under a per-file id prefix, so two files with
  the same name never overwrite each other on disk.
*/

import type { TimelineAttachment } from "../types";

/** What the file pickers offer. The server's own rule is a blocklist (api/auth.php). */
export const TIMELINE_UPLOAD_ACCEPT =
  ".pdf,.doc,.docx,.xls,.xlsx,.txt,.jpg,.jpeg,.png,.heic,.heif,.zip";

/** Per-file limit, the same one upload.php is deployed with. */
export const TIMELINE_UPLOAD_MAX_MB = 64;

/** "1.50 MB", the size format the timeline has always stored. */
export const formatUploadSize = (bytes: number): string => (bytes / 1024 / 1024).toFixed(2) + " MB";

interface PickedFile {
  name: string;
  size: number;
}

/**
 * Add newly picked files to the ones already chosen. Files over the limit are
 * returned in `tooBig` for the caller to report; a file already in the list (same
 * name and size) is not added twice, so picking from several folders is safe.
 */
export const mergePickedFiles = <F extends PickedFile>(
  existing: F[],
  picked: F[],
  maxMb: number = TIMELINE_UPLOAD_MAX_MB,
): { files: F[]; tooBig: F[] } => {
  const limit = maxMb * 1024 * 1024;
  const tooBig = picked.filter(file => file.size > limit);
  const files = [...existing];
  for (const file of picked) {
    if (file.size > limit) continue;
    if (files.some(f => f.name === file.name && f.size === file.size)) continue;
    files.push(file);
  }
  return { files, tooBig };
};

/** True when a drag carries files (and not, say, a dragged task card or text). */
export const dragHasFiles = (types: readonly string[] | DOMStringList | null | undefined): boolean =>
  !!types && Array.from(types as ArrayLike<string>).includes("Files");

export interface UploadedTimelineFiles {
  attachments: TimelineAttachment[];
  /** Text upload.php could read out of a file (PDF, DOCX, ...), with the file's name. */
  extracted: { name: string; text: string }[];
}

/**
 * Upload every file for one timeline entry. Throws an Error naming the file that
 * failed; nothing after it is uploaded.
 */
export const uploadTimelineFiles = async (
  files: File[],
  eventId: string,
  failedMessage: string,
): Promise<UploadedTimelineFiles> => {
  const attachments: TimelineAttachment[] = [];
  const extracted: { name: string; text: string }[] = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const formData = new FormData();
    formData.append("file", file);
    formData.append("eventId", `${eventId}-${i + 1}`);
    const res = await fetch("/upload.php", { method: "POST", body: formData });
    const data = await res.json().catch(() => ({} as Record<string, unknown>));
    if (!res.ok || !data.success) {
      throw new Error(`${file.name}: ${data.error || failedMessage}`);
    }
    const name = String(data.fileName || file.name);
    attachments.push({ name, size: formatUploadSize(file.size), path: data.filePath });
    if (data.extractedText) extracted.push({ name, text: String(data.extractedText) });
  }
  return { attachments, extracted };
};
