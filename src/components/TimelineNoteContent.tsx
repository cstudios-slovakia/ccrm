import React from "react";
import { BlockNotesPreview } from "./BlockNotesPreview";
import type { EditorBlock } from "../utils/blockNotes";

interface TimelineNoteContentProps {
  blocks: EditorBlock[];
  audioFile?: string | null;
  transcription?: string | null;
  transcriptLabel: string;
  className?: string;
}

/**
 * Read-only body of a rich "note" timeline event (lead and client timelines).
 *
 * The blocks go through `BlockNotesPreview`, the same sanitised HTML the editor
 * shows, so a saved note reads the way it was written: line breaks, entities
 * (`&amp;`, `&nbsp;`), inline formatting and links survive. The timelines used
 * to strip tags with a regex, which glued lines together and printed entities
 * as literal text.
 */
export const TimelineNoteContent: React.FC<TimelineNoteContentProps> = ({
  blocks,
  audioFile,
  transcription,
  transcriptLabel,
  className = "",
}) => (
  <div className={`space-y-2 select-text text-left ${className}`}>
    {audioFile && (
      <div className="flex items-center gap-2 p-1.5 rounded-lg bg-slate-100/80 border border-slate-200 w-fit mb-2">
        <audio src={audioFile} controls className="h-6 max-w-45 text-micro" />
        {transcription && (
          <details className="cursor-pointer">
            <summary className="type-overline text-indigo-600 hover:text-indigo-800 select-none">
              {transcriptLabel}
            </summary>
            <div className="mt-1 p-2 bg-white rounded border border-slate-100 text-micro font-medium leading-relaxed max-w-60 whitespace-pre-wrap">
              {transcription}
            </div>
          </details>
        )}
      </div>
    )}
    <BlockNotesPreview blocks={blocks} />
  </div>
);
