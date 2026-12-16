import { FileX2 } from "lucide-react";
import type { Language } from "../../utils/translations";
import { formatTimestampLocalized } from "../../utils/localTime";

/**
 * The read-only trace a deleted file leaves on a lead's, client's or project's timeline
 * ("Attachment deleted" + the file name). Built by buildAttachmentDeletedTrace() in utils/timelineFiles.ts.
 */
export const AttachmentDeletedRow = ({
  title,
  content,
  timestamp,
  author,
  language,
}: {
  title: string;
  content?: string | null;
  timestamp: string;
  author?: string | null;
  language: Language;
}) => (
  <div
    data-testid="attachment-deleted-trace"
    className="flex items-start gap-3 rounded-lg border border-rose-200/70 bg-rose-50/50 px-3.5 py-2.5 text-left animate-fade-in"
  >
    <FileX2 className="mt-0.5 h-4 w-4 shrink-0 text-rose-600/70" aria-hidden />
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="text-ui font-semibold text-gray-800">{title}</span>
        <span className="text-micro font-medium text-slate-400">
          {author ? `${author} · ` : ""}
          {formatTimestampLocalized(timestamp, language)}
        </span>
      </div>
      {content && <p className="mt-0.5 truncate text-caption font-medium text-gray-500 line-through">{content}</p>}
    </div>
  </div>
);

const DELETED_LABEL: Record<string, string> = { en: "Deleted", sk: "Zmazaná", hu: "Törölve" };

/** The badge on an "Attachment added" entry whose files have all been deleted. */
export const AttachmentDeletedBadge = ({ language }: { language: Language }) => (
  <span
    data-testid="attachment-deleted-badge"
    className="inline-flex items-center gap-1 type-overline rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-rose-700"
  >
    <FileX2 className="h-3 w-3" aria-hidden />
    {DELETED_LABEL[language] ?? DELETED_LABEL.en}
  </span>
);

/** Classes for an "Attachment added" entry whose files have all been deleted: faded, text struck through. */
export const EMPTIED_ATTACHMENT_CARD = "opacity-60";
export const EMPTIED_ATTACHMENT_TEXT = "line-through decoration-slate-400";
