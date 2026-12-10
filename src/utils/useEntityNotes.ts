import { useCallback, useEffect, useRef, useState } from "react";
import type { Note, NoteEntityType } from "../types";
import type { Language } from "./translations";
import { createNote, deleteNote, listNotes, updateNote } from "./notesApi";
import { buildNoteActivity, type NoteActivity, type NoteAction } from "./noteActivity";
import { nowLocalDateTime } from "./localTime";
import { runUndoable } from "./undoable";
import { singleMessage, trimTitle, undoLabel } from "./undoMessages";

const MESSAGES = {
  saveFailed: { en: "The note could not be saved.", sk: "Poznámku sa nepodarilo uložiť.", hu: "A jegyzetet nem sikerült menteni." },
  deleteFailed: { en: "The note could not be deleted.", sk: "Poznámku sa nepodarilo zmazať.", hu: "A jegyzetet nem sikerült törölni." },
} as const;

const traceSuffix = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export interface EntityNotesStore {
  notes: Note[];
  status: "loading" | "ready" | "failed";
  /** A save is on its way to the server. */
  busy: boolean;
  load: () => void;
  /** Adds a note; resolves to it, or to null when the save failed (the user has been told). */
  add: (content: string, extra?: { blocks?: string | null; audioFile?: string | null; at?: string }) => Promise<Note | null>;
  /** Changes a note; resolves to the saved note, or to null when the save failed. */
  update: (note: Note, content: string, extra?: { blocks?: string | null; createdAt?: string }) => Promise<Note | null>;
  /** Removes a note with an Undo; the server delete runs when the undo window closes. */
  remove: (note: Note) => void;
}

/**
 * The notes of one record, held once so every place that shows them (the Notes tab, the timeline) reads and
 * changes the same list. Every add, edit and delete is reported through `onActivity` once the server has it,
 * so the host can leave a trace on the record's timeline in the way that timeline is saved.
 */
export const useEntityNotes = ({
  entityType,
  entityId,
  language,
  author,
  canEdit,
  canDelete,
  onActivity,
  disabled = false,
}: {
  entityType: NoteEntityType;
  /** Empty while no record is open. */
  entityId: string;
  language: Language;
  /** The signed-in user's name, put on the trace entry. */
  author?: string;
  canEdit: boolean;
  canDelete: boolean;
  /** `forEntityId` is the record the note belongs to, which need not be the one open by the time a delete commits. */
  onActivity?: (trace: NoteActivity, forEntityId: string) => void;
  /** No loading and no writes: the record cannot hold notes yet, or another store already serves it. */
  disabled?: boolean;
}): EntityNotesStore => {
  const [notes, setNotes] = useState<Note[]>([]);
  const [status, setStatus] = useState<EntityNotesStore["status"]>("loading");
  const [busy, setBusy] = useState(false);
  const off = disabled || !entityId;
  const current = useRef({ entityId, onActivity });
  current.current = { entityId, onActivity };

  const load = useCallback(() => {
    if (off) return;
    setStatus("loading");
    listNotes(entityType, entityId)
      .then((rows) => {
        // The answer of a record the user has already left must not land on the next one.
        if (current.current.entityId !== entityId) return;
        setNotes(rows);
        setStatus("ready");
      })
      .catch(() => current.current.entityId === entityId && setStatus("failed"));
  }, [entityType, entityId, off]);

  useEffect(() => {
    setNotes([]);
    load();
  }, [load]);

  const fail = (key: keyof typeof MESSAGES, err: unknown) => {
    const reason = err instanceof Error && err.message ? ` ${err.message}` : "";
    window.showToast?.(`${MESSAGES[key][language] ?? MESSAGES[key].en}${reason}`, "error");
  };

  const report = (action: NoteAction, text: string) =>
    current.current.onActivity?.(buildNoteActivity({ action, text, language, now: nowLocalDateTime(), suffix: traceSuffix(), author }), entityId);

  const add: EntityNotesStore["add"] = async (content, extra = {}) => {
    const text = content.trim();
    if (!text || busy || !canEdit || off) return null;
    const { at, ...fields } = extra;
    setBusy(true);
    try {
      const note = await createNote(entityType, entityId, text, at || nowLocalDateTime(), fields);
      if (current.current.entityId === entityId) setNotes((prev) => [note, ...prev]);
      report("added", note.content);
      return note;
    } catch (err) {
      fail("saveFailed", err);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const update: EntityNotesStore["update"] = async (note, content, extra = {}) => {
    const text = content.trim();
    if (!text || busy || !canEdit || off) return null;
    setBusy(true);
    try {
      const saved = await updateNote(note.id, text, nowLocalDateTime(), extra);
      setNotes((prev) => prev.map((n) => (n.id === saved.id ? saved : n)));
      report("edited", saved.content);
      return saved;
    } catch (err) {
      fail("saveFailed", err);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const remove: EntityNotesStore["remove"] = (note) => {
    if (!canDelete || off) return;
    const index = notes.findIndex((n) => n.id === note.id);
    runUndoable({
      message: singleMessage(language, "note", "delete", trimTitle(note.content)),
      undoLabel: undoLabel(language),
      apply: () => setNotes((prev) => prev.filter((n) => n.id !== note.id)),
      revert: () =>
        setNotes((prev) => {
          if (prev.some((n) => n.id === note.id)) return prev;
          const next = [...prev];
          next.splice(Math.min(Math.max(index, 0), next.length), 0, note);
          return next;
        }),
      // The server delete runs only when the undo window closes; a failure puts the note back.
      onCommit: async () => {
        await deleteNote(note.id);
        report("deleted", note.content);
      },
      failureMessage: MESSAGES.deleteFailed[language] ?? MESSAGES.deleteFailed.en,
    });
  };

  return { notes, status, busy, load, add, update, remove };
};
