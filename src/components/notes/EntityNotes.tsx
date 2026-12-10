import { useEffect, useMemo, useState } from "react";
import { ArrowDownUp, Check, LayoutGrid, List, NotebookPen, Pencil, Plus, Trash2, X } from "lucide-react";
import { useUserPref } from "../../utils/userPrefs";
import type { Note, NoteEntityType, UserProfile } from "../../types";
import type { Language } from "../../utils/translations";
import { TaskTagMentionInput } from "../TaskTagMentionInput";
import type { MentionEntity } from "../TaskPillText";
import type { NoteActivity } from "../../utils/noteActivity";
import { useEntityNotes, type EntityNotesStore } from "../../utils/useEntityNotes";
import { noteBlocks, noteFieldsFromBlocks } from "../../utils/noteTimeline";
import { isSerializedBlockArray, type EditorBlock } from "../../utils/blockNotes";
import { formatTimestampLocalized } from "../../utils/localTime";
import { trimTitle } from "../../utils/undoMessages";
import { BlockNotesPreview } from "../BlockNotesPreview";
import { NoteBlocksEditor } from "./NoteBlocksEditor";
import { EmptyState } from "../layout";
import { HoldToConfirmButton } from "../ui/HoldToConfirm";

const LABELS = {
  placeholder: { en: "Write a note...", sk: "Napíšte poznámku...", hu: "Írjon jegyzetet..." },
  add: { en: "Add note", sk: "Pridať poznámku", hu: "Jegyzet hozzáadása" },
  save: { en: "Save", sk: "Uložiť", hu: "Mentés" },
  cancel: { en: "Cancel", sk: "Zrušiť", hu: "Mégse" },
  edit: { en: "Edit note", sk: "Upraviť poznámku", hu: "Jegyzet szerkesztése" },
  empty: { en: "No notes yet", sk: "Zatiaľ žiadne poznámky", hu: "Még nincs jegyzet" },
  emptyBody: {
    en: "Notes are for the team: what was agreed, what to remember.",
    sk: "Poznámky sú pre tím: na čom ste sa dohodli, čo si zapamätať.",
    hu: "A jegyzetek a csapatnak szólnak: miben állapodtak meg, mire kell emlékezni.",
  },
  loadFailed: { en: "Notes could not be loaded.", sk: "Poznámky sa nepodarilo načítať.", hu: "A jegyzeteket nem sikerült betölteni." },
  retry: { en: "Try again", sk: "Skúsiť znova", hu: "Újra" },
  edited: { en: "edited", sk: "upravené", hu: "módosítva" },
  hint: { en: "Ctrl+Enter to add", sk: "Ctrl+Enter pridá", hu: "Ctrl+Enter a hozzáadáshoz" },
  grid: { en: "Grid", sk: "Mriežka", hu: "Rács" },
  list: { en: "List", sk: "Zoznam", hu: "Lista" },
  oldest: { en: "Oldest first", sk: "Od najstaršej", hu: "Legrégebbi elöl" },
  newest: { en: "Newest first", sk: "Od najnovšej", hu: "Legújabb elöl" },
} as const;

const pick = (key: keyof typeof LABELS, language: Language): string => LABELS[key][language] ?? LABELS[key].en;

/** A note written in the rich editor (on a timeline): shown and edited with its formatting. */
const isRichNote = (note: Note): boolean => isSerializedBlockArray(note.blocks);

/**
 * The notes of one record (a lead, a project, later orders ...) in their own Notes tab: a composer on top,
 * the notes below as yellow-tinted blocks, newest first. Notes are their own entity (api/notes.php), not
 * timeline events; every add, edit and delete is reported through `onActivity` so the host can leave a trace
 * on the record's timeline in the way that timeline is saved (see utils/noteActivity.ts).
 *
 * A host that also shows the notes elsewhere (the lead timeline) passes its `store`, so both places work on
 * one list; `onActivity`, `author` and the rights are then the store's own.
 */
export const EntityNotes = ({
  entityType,
  entityId,
  language,
  author,
  users = [],
  canEdit,
  canDelete,
  onActivity,
  unavailable,
  store,
}: {
  entityType: NoteEntityType;
  entityId: string;
  language: Language;
  /** The signed-in user's name, put on the trace entry. */
  author?: string;
  /** Optional team users list for @mention autocomplete. */
  users?: UserProfile[];
  canEdit: boolean;
  canDelete: boolean;
  /** Called with the trace entry of an add / edit / delete, once it has gone through on the server. */
  onActivity?: (trace: NoteActivity) => void;
  /** A reason the record cannot hold notes yet (a project that is not saved); shown instead of the tab. */
  unavailable?: string;
  /** The record's notes when the host already holds them (see useEntityNotes); without it the tab loads its own. */
  store?: EntityNotesStore;
}) => {
  const own = useEntityNotes({ entityType, entityId, language, author, canEdit, canDelete, onActivity, disabled: !!store || !!unavailable });
  const notesStore = store ?? own;
  const { notes, status, busy, load } = notesStore;
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  // The blocks of a rich note being edited; null while a plain note is.
  const [editBlocks, setEditBlocks] = useState<EditorBlock[] | null>(null);
  const [view, setView] = useUserPref("notesView");
  const [sort, setSort] = useUserPref("notesSort");
  const mentionEntities = useMemo<MentionEntity[]>(
    () =>
      users
        .filter((u) => Boolean(u.name || u.email))
        .map((u) => ({
          id: String(u.id || u.email || u.name),
          name: String(u.name || u.email),
          type: "user" as const,
          detail: u.role || u.email,
        })),
    [users],
  );
  const shown = useMemo(
    () => [...notes].sort((a, b) => (sort === "newest" ? -1 : 1) * a.createdAt.localeCompare(b.createdAt)),
    [notes, sort],
  );

  useEffect(() => {
    setDraft("");
    setEditingId(null);
  }, [entityType, entityId]);

  const add = async () => {
    if (await notesStore.add(draft)) setDraft("");
  };

  const startEdit = (note: Note) => {
    setEditingId(note.id);
    setEditDraft(note.content);
    setEditBlocks(isRichNote(note) ? noteBlocks(note) : null);
  };

  const saveEdit = async (note: Note) => {
    const fields = editBlocks ? noteFieldsFromBlocks(editBlocks, language) : { content: editDraft.trim(), blocks: null };
    if (!fields.content) return;
    if (fields.content === note.content && (fields.blocks ?? null) === (note.blocks ?? null)) {
      setEditingId(null);
      return;
    }
    if (await notesStore.update(note, fields.content, { blocks: fields.blocks })) setEditingId(null);
  };

  const remove = (note: Note) => notesStore.remove(note);

  if (unavailable) {
    return <p className="type-meta text-gray-500">{unavailable}</p>;
  }

  const submitOnCtrlEnter = (action: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      action();
    }
  };

  return (
    <div className="flex flex-col gap-4 text-left">
      {canEdit && (
        <div className="flex flex-col gap-2">
          <TaskTagMentionInput
            multiline
            rows={3}
            maxLength={20000}
            disabled={busy}
            value={draft}
            onChange={setDraft}
            mentionEntities={mentionEntities}
            placeholder={pick("placeholder", language)}
            ariaLabel={pick("placeholder", language)}
            onKeyDown={submitOnCtrlEnter(add)}
            className="w-full resize-y rounded-lg border border-yellow-200 bg-yellow-50/60 px-3 py-2 text-ui font-medium text-gray-800 placeholder:text-yellow-700/50 focus:border-yellow-400 focus:bg-yellow-50 focus:outline-none"
          />
          <div className="flex items-center justify-end gap-3">
            <span className="type-meta text-gray-400">{pick("hint", language)}</span>
            <button
              type="button"
              disabled={busy || !draft.trim()}
              onClick={add}
              className="flex h-9 cursor-pointer items-center gap-1.5 rounded-md bg-entity-solid px-4 text-ui font-semibold text-white shadow-xs hover:bg-entity-solid-hover disabled:cursor-default disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              {pick("add", language)}
            </button>
          </div>
        </div>
      )}

      {status === "failed" && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-ui font-semibold text-rose-700">
          <span>{pick("loadFailed", language)}</span>
          <button type="button" onClick={load} className="cursor-pointer rounded-md px-2 py-1 hover:bg-rose-100">
            {pick("retry", language)}
          </button>
        </div>
      )}

      {status === "ready" && notes.length === 0 && (
        <EmptyState icon={<NotebookPen />} title={pick("empty", language)} body={pick("emptyBody", language)} />
      )}

      {notes.length > 0 && (
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setSort(sort === "newest" ? "oldest" : "newest")}
            className="flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2.5 text-caption font-semibold text-gray-600 hover:bg-gray-50"
          >
            <ArrowDownUp className="h-3.5 w-3.5" />
            {pick(sort === "newest" ? "newest" : "oldest", language)}
          </button>
          <div className="flex rounded-md border border-gray-200 bg-white p-0.5" role="group">
            {(["grid", "list"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                title={pick(v, language)}
                aria-label={pick(v, language)}
                onClick={() => setView(v)}
                className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded ${view === v ? "bg-yellow-100 text-yellow-900" : "text-gray-400 hover:text-gray-700"}`}
              >
                {v === "grid" ? <LayoutGrid className="h-4 w-4" /> : <List className="h-4 w-4" />}
              </button>
            ))}
          </div>
        </div>
      )}

      <ul className={view === "list" ? "flex flex-col gap-3" : "grid grid-cols-1 items-start gap-3 ws-md:grid-cols-2 ws-xl:grid-cols-3"}>
        {shown.map((note) => {
          const editing = editingId === note.id;
          const wasEdited = note.updatedAt !== note.createdAt;
          return (
            <li key={note.id} className="group relative rounded-lg border border-yellow-200 bg-yellow-50 p-3.5 shadow-2xs">
              {editing ? (
                <div className="flex flex-col gap-2">
                  {editBlocks ? (
                    <NoteBlocksEditor initialBlocks={editBlocks} onChange={setEditBlocks} language={language} onSubmit={() => saveEdit(note)} />
                  ) : (
                    <TaskTagMentionInput
                      multiline
                      autoFocus
                      rows={4}
                      maxLength={20000}
                      disabled={busy}
                      value={editDraft}
                      onChange={setEditDraft}
                      mentionEntities={mentionEntities}
                      ariaLabel={pick("edit", language)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setEditingId(null);
                        submitOnCtrlEnter(() => saveEdit(note))(e);
                      }}
                      className="w-full resize-y rounded-md border border-yellow-300 bg-white px-3 py-2 text-ui font-medium text-gray-800 focus:border-yellow-400 focus:outline-none"
                    />
                  )}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="flex h-8 cursor-pointer items-center gap-1 rounded-md px-3 text-ui font-semibold text-gray-600 hover:bg-yellow-100"
                    >
                      <X className="h-3.5 w-3.5" />
                      {pick("cancel", language)}
                    </button>
                    <button
                      type="button"
                      disabled={busy || (!editBlocks && !editDraft.trim())}
                      onClick={() => saveEdit(note)}
                      className="flex h-8 cursor-pointer items-center gap-1 rounded-md bg-entity-solid px-3 text-ui font-semibold text-white hover:bg-entity-solid-hover disabled:cursor-default disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                      {pick("save", language)}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {note.audioFile && <audio src={note.audioFile} controls className="mb-2 h-8 max-w-full" />}
                  {isRichNote(note) ? (
                    <div className="break-words text-left select-text">
                      <BlockNotesPreview blocks={noteBlocks(note)} />
                    </div>
                  ) : (
                    <p className="whitespace-pre-wrap break-words text-ui font-medium leading-relaxed text-gray-800 select-text">{note.content}</p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 text-micro font-medium text-yellow-800/70">
                    {note.author && <span className="font-semibold">{note.author}</span>}
                    <span>{formatTimestampLocalized(note.createdAt.slice(0, 16), language)}</span>
                    {wasEdited && <span>· {pick("edited", language)}</span>}
                  </div>
                  {(canEdit || canDelete) && (
                    <div className="absolute right-2 top-2 flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                      {canEdit && (
                        <button
                          type="button"
                          aria-label={pick("edit", language)}
                          title={pick("edit", language)}
                          onClick={() => startEdit(note)}
                          className="cursor-pointer rounded-md p-1.5 text-yellow-800/70 hover:bg-yellow-100 hover:text-yellow-900"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                      )}
                      {canDelete && (
                        <HoldToConfirmButton
                          tone="danger"
                          lang={language}
                          what={trimTitle(note.content)}
                          onConfirm={() => remove(note)}
                          className="rounded-md p-1.5 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </HoldToConfirmButton>
                      )}
                    </div>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
};
