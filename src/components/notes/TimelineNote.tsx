import { useState } from "react";
import { Check, NotebookPen, PencilLine, Plus, Trash2, X } from "lucide-react";
import type { Note, UserProfile } from "../../types";
import type { Language } from "../../utils/translations";
import type { EntityNotesStore } from "../../utils/useEntityNotes";
import type { EditorBlock } from "../../utils/blockNotes";
import { noteBlocks, noteFieldsFromBlocks, noteWasEdited } from "../../utils/noteTimeline";
import { formatTimestampLocalized } from "../../utils/localTime";
import { trimTitle } from "../../utils/undoMessages";
import { TimelineNoteContent } from "../TimelineNoteContent";
import { TimelineCollapsible } from "../TimelineCollapsible";
import { HoldToConfirmButton } from "../ui/HoldToConfirm";
import { NoteBlocksEditor } from "./NoteBlocksEditor";

const LABELS = {
  edit: { en: "Edit note", sk: "Upraviť poznámku", hu: "Jegyzet szerkesztése" },
  delete: { en: "Delete note", sk: "Odstrániť poznámku", hu: "Jegyzet törlése" },
  save: { en: "Save", sk: "Uložiť", hu: "Mentés" },
  cancel: { en: "Cancel", sk: "Zrušiť", hu: "Mégse" },
  edited: { en: "edited", sk: "upravené", hu: "módosítva" },
  transcript: { en: "Transcript", sk: "Prepis", hu: "Átirat" },
  add: { en: "Add note", sk: "Pridať poznámku", hu: "Jegyzet hozzáadása" },
  note: { en: "Note", sk: "Poznámka", hu: "Jegyzet" },
  date: { en: "Date", sk: "Dátum", hu: "Dátum" },
  time: { en: "Time", sk: "Čas", hu: "Idő" },
} as const;

const pick = (key: keyof typeof LABELS, language: Language): string => LABELS[key][language] ?? LABELS[key].en;

const EMPTY: EditorBlock[] = [{ id: "b-1", type: "paragraph", content: "" }];
const FIELD = "h-8 rounded-md border border-gray-200 bg-white px-2 text-caption font-semibold text-gray-700 focus:border-indigo-400 focus:outline-none";
const GHOST = "flex h-8 cursor-pointer items-center gap-1 rounded-md px-3 text-ui font-semibold text-gray-600 transition-colors hover:bg-gray-100";
const SOLID =
  "flex h-8 cursor-pointer items-center gap-1 rounded-md bg-entity-solid px-3 text-ui font-semibold text-white transition-colors hover:bg-entity-solid-hover disabled:cursor-default disabled:opacity-50";

/** "edited 10. 12. 2026 15:20" under a note that was changed after it was written; nothing otherwise. */
export const NoteEditedMark = ({ note, language }: { note?: Note | null; language: Language }) =>
  note && noteWasEdited(note) ? (
    <p className="mt-1.5 text-left text-micro font-medium text-gray-400" data-testid="note-edited-mark">
      {pick("edited", language)} {formatTimestampLocalized(note.updatedAt.slice(0, 16), language)}
    </p>
  ) : null;

/**
 * A note inside a timeline card: its text as written (formatting, recording), and for people allowed to,
 * a pencil that opens it in the rich editor in place (text and moment) and a delete with Undo. It works
 * on the record's shared notes list, so the Notes tab shows the same change at once.
 */
export const TimelineNoteBody = ({
  note,
  store,
  language,
  users,
  canEdit,
  canDelete,
  fadeClassName,
}: {
  note: Note;
  store: EntityNotesStore;
  language: Language;
  users?: UserProfile[];
  canEdit: boolean;
  canDelete: boolean;
  /** The fade over a long note's clipped edge; it has to match the host card's background. */
  fadeClassName?: string;
}) => {
  const [expanded, setExpanded] = useState(false);
  const [blocks, setBlocks] = useState<EditorBlock[] | null>(null);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");

  const start = () => {
    setBlocks(noteBlocks(note));
    setDate(note.createdAt.slice(0, 10));
    setTime(note.createdAt.slice(11, 16));
  };

  const save = async () => {
    if (!blocks) return;
    const fields = noteFieldsFromBlocks(blocks, language, !!note.audioFile);
    if (!fields.content) return;
    // A half-filled date or time keeps the moment the note had.
    const moved = date && time && `${date} ${time}` !== note.createdAt.slice(0, 16) ? { createdAt: `${date} ${time}` } : {};
    if (fields.content === note.content && (fields.blocks ?? null) === (note.blocks ?? null) && !moved.createdAt) return setBlocks(null);
    if (await store.update(note, fields.content, { blocks: fields.blocks, ...moved })) setBlocks(null);
  };

  if (blocks) {
    return (
      <div className="space-y-2 animate-in fade-in duration-150" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap gap-2">
          <input type="date" aria-label={pick("date", language)} value={date} onChange={(e) => setDate(e.target.value)} className={FIELD} />
          <input type="time" aria-label={pick("time", language)} value={time} onChange={(e) => setTime(e.target.value)} className={FIELD} />
        </div>
        <NoteBlocksEditor initialBlocks={blocks} onChange={setBlocks} language={language} users={users} onSubmit={save} />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setBlocks(null)} className={GHOST}>
            <X className="h-3.5 w-3.5" />
            {pick("cancel", language)}
          </button>
          <button type="button" disabled={store.busy} onClick={save} className={SOLID}>
            <Check className="h-3.5 w-3.5" />
            {pick("save", language)}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="timeline-note" onClick={(e) => e.stopPropagation()}>
      {/* Clipped like every other timeline entry while it is read; the editor above is never clipped. */}
      <TimelineCollapsible language={language} isExpanded={expanded} onToggle={() => setExpanded((open) => !open)} fadeClassName={fadeClassName}>
        <TimelineNoteContent blocks={noteBlocks(note)} audioFile={note.audioFile} transcriptLabel={pick("transcript", language)} />
      </TimelineCollapsible>
      <div className="flex items-end justify-between gap-2">
        <NoteEditedMark note={note} language={language} />
        {(canEdit || canDelete) && (
          <div className="ml-auto flex items-center gap-0.5 transition-opacity pointer-fine:opacity-40 pointer-fine:group-hover:opacity-100 pointer-fine:focus-within:opacity-100">
            {canEdit && (
              <button
                type="button"
                onClick={start}
                title={pick("edit", language)}
                aria-label={pick("edit", language)}
                className="cursor-pointer rounded-lg p-1 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600"
              >
                <PencilLine className="h-3.5 w-3.5" />
              </button>
            )}
            {canDelete && (
              <HoldToConfirmButton
                tone="danger"
                lang={language}
                what={trimTitle(note.content)}
                onConfirm={() => store.remove(note)}
                title={pick("delete", language)}
                className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </HoldToConfirmButton>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * A note as a whole timeline card, for a timeline that has no card of its own to put it in (a project's):
 * who wrote it and when on top, then the note with its edit and delete.
 */
export const TimelineNoteCard = (props: Parameters<typeof TimelineNoteBody>[0]) => (
  <div className="group relative flex gap-3.5 rounded-lg border border-yellow-200 bg-yellow-50/60 p-4 text-ui font-medium shadow-2xs animate-fade-in">
    <div className="shrink-0 self-start rounded-md border border-yellow-200 bg-white p-2 shadow-2xs">
      <NotebookPen className="h-4 w-4 text-yellow-700" />
    </div>
    <div className="min-w-0 flex-1 text-left">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3">
        <span className="text-ui font-semibold text-gray-900">
          {pick("note", props.language)}
          {props.note.author && <span className="ml-2 text-micro font-medium text-slate-400">{props.note.author}</span>}
        </span>
        <span className="text-micro font-medium text-slate-400">{formatTimestampLocalized(props.note.createdAt.slice(0, 16), props.language)}</span>
      </div>
      <TimelineNoteBody fadeClassName="from-yellow-50 via-yellow-50/70" {...props} />
    </div>
  </div>
);

/**
 * "Add note" above a timeline whose own form has no note type (a project's event types are its own):
 * the button opens the rich editor, and the saved note lands on the timeline and in the Notes tab.
 */
export const TimelineNoteComposer = ({ store, language, users }: { store: EntityNotesStore; language: Language; users?: UserProfile[] }) => {
  const [blocks, setBlocks] = useState<EditorBlock[] | null>(null);

  const save = async () => {
    const fields = noteFieldsFromBlocks(blocks ?? [], language);
    if (fields.content && (await store.add(fields.content, { blocks: fields.blocks }))) setBlocks(null);
  };

  if (!blocks) {
    return (
      <button
        type="button"
        onClick={() => setBlocks(EMPTY)}
        className="flex h-9 w-fit cursor-pointer items-center gap-1.5 rounded-md border border-yellow-200 bg-yellow-50 px-3 text-ui font-semibold text-yellow-900 transition-colors hover:bg-yellow-100 active:scale-[0.98]"
      >
        <NotebookPen className="h-4 w-4" />
        {pick("add", language)}
      </button>
    );
  }

  return (
    <div className="space-y-2 rounded-lg border border-yellow-200 bg-yellow-50/60 p-3 animate-in fade-in duration-150">
      <NoteBlocksEditor initialBlocks={blocks} onChange={setBlocks} language={language} users={users} onSubmit={save} />
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setBlocks(null)} className={GHOST}>
          <X className="h-3.5 w-3.5" />
          {pick("cancel", language)}
        </button>
        <button type="button" disabled={store.busy} onClick={save} className={SOLID}>
          <Plus className="h-3.5 w-3.5" />
          {pick("add", language)}
        </button>
      </div>
    </div>
  );
};
