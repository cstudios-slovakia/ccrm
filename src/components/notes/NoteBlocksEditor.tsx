import { BlockEditor } from "../BlockEditor";
import type { EditorBlock } from "../../utils/blockNotes";
import type { Language } from "../../utils/translations";

/**
 * The rich editor a note is edited in, on a timeline entry and in the Notes tab. It is the editor the note
 * was written in, so formatting, checklists and line breaks survive an edit instead of being flattened to
 * plain text. Uncontrolled: `initialBlocks` seeds it, `onChange` reports every change.
 */
export const NoteBlocksEditor = ({
  initialBlocks,
  onChange,
  language,
  onSubmit,
}: {
  initialBlocks: EditorBlock[];
  onChange: (blocks: EditorBlock[]) => void;
  language: Language;
  /** Ctrl/Cmd + Enter. */
  onSubmit?: () => void;
}) => (
  <div
    data-testid="note-blocks-editor"
    onKeyDown={(e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && onSubmit) {
        e.preventDefault();
        onSubmit();
      }
    }}
    className="flex max-h-80 min-h-30 cursor-text flex-col overflow-y-auto rounded-xl border-2 border-indigo-200 bg-white p-3 text-left text-ui"
  >
    <BlockEditor compact fillHeight showMarkdownExport={false} initialBlocks={initialBlocks} onChange={onChange} systemLanguage={language} />
  </div>
);
