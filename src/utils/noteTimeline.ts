import type { Note, TimelineEvent } from "../types";
import type { Language } from "./translations";
import {
  isSerializedBlockArray,
  parseNotesToBlocks,
  serializeBlocksToPlainText,
  serializeTaskDescription,
  type EditorBlock,
} from "./blockNotes.ts";
import { NOTE_ACTIVITY_TYPE, noteActivityTitle } from "./noteActivity.ts";

/**
 * Notes on a timeline.
 *
 * A note is its own record (table `notes`, the Notes tab). The lead and client timelines show the same
 * records as full entries that can be written, opened, edited and deleted in place, so there is one note
 * and two places to work with it. These helpers turn a note into the timeline entry the views already
 * know how to draw, and an edited entry back into what the notes endpoint stores.
 */

const NOTE_TITLES: Record<Language, string> = { en: "Note", sk: "Poznámka", hu: "Jegyzet" };
const VOICE_NOTE: Record<Language, string> = { en: "Voice note", sk: "Hlasová poznámka", hu: "Hangjegyzet" };

// The traces a note standing on the timeline replaces: it shows its own text and says when it was edited.
const REPLACED_TITLES = new Set(
  (["en", "sk", "hu"] as const).flatMap((lang) => [noteActivityTitle("added", lang), noteActivityTitle("edited", lang)]),
);

/** The note's editor blocks: its rich form when it has one, else its plain text as paragraphs. */
export const noteBlocks = (note: Pick<Note, "content" | "blocks">): EditorBlock[] =>
  note.blocks && isSerializedBlockArray(note.blocks) ? parseNotesToBlocks(note.blocks) : parseNotesToBlocks(note.content);

/**
 * The timeline entry of a note: type `note` with its blocks as content, which is the shape the timelines
 * draw as a rich note (formatting, line breaks, the recording). The entry's id is the note's id.
 */
export const noteToTimelineEvent = (note: Note, language: Language): TimelineEvent => ({
  id: note.id,
  type: "note",
  timestamp: note.createdAt.slice(0, 16),
  title: NOTE_TITLES[language] ?? NOTE_TITLES.en,
  content: JSON.stringify(noteBlocks(note)),
  ...(note.author ? { author: note.author } : {}),
  ...(note.audioFile ? { audioFile: note.audioFile } : {}),
});

/**
 * A timeline with the record's notes in it. `notes` is null while they are not loaded (or failed to load):
 * the timeline then stays as stored, with its one-line traces. Once the notes are there, each one stands on
 * the timeline itself, at the moment it was written, and the "Note added" and "Note edited" traces are left
 * out: an "edited" row at today's date, far from the note it is about, reads as if it belonged to whatever
 * entry is next to it, and the note says itself that it was edited. "Note deleted" traces stay: they are the
 * only record that a note was there.
 *
 * The same note stored on several rows of one client (the old client form wrote a copy to each) is shown once.
 */
export const mergeNotesIntoTimeline = <T extends { id: string; type: string; title: string }>(
  events: T[],
  notes: Note[] | null,
  language: Language,
): (T | TimelineEvent)[] => {
  if (!notes) return events;
  const kept = events.filter((event) => !(event.type === NOTE_ACTIVITY_TYPE && REPLACED_TITLES.has(event.title)));
  return [...kept, ...uniqueNotes(notes).map((note) => noteToTimelineEvent(note, language))];
};

/** Notes without the copies: one per text, moment and author. The first one (the list's own record first) stays. */
export const uniqueNotes = (notes: Note[]): Note[] => {
  const seen = new Set<string>();
  return notes.filter((note) => {
    const key = `${note.createdAt}|${note.author ?? ""}|${note.content}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/**
 * A project timeline (stored newest first) with the project's notes woven in at the moment each was written.
 * The entries keep the timeline's own type: a note needs only the fields every entry has, and the view looks
 * the note up by the entry's id to draw it.
 */
export const projectTimelineWithNotes = <T extends { id: string; type: string; title: string; timestamp: string }>(
  events: T[],
  notes: Note[] | null,
  language: Language,
): T[] => {
  if (!notes) return events;
  const stamp = (value: string) => value.replace("T", " ").slice(0, 16);
  const merged = mergeNotesIntoTimeline(events, notes, language).map((entry, index) => ({ entry: entry as T, index }));
  // Stable: entries of the same minute keep their order, notes after the stored ones.
  return merged.sort((a, b) => stamp(b.entry.timestamp).localeCompare(stamp(a.entry.timestamp)) || a.index - b.index).map((item) => item.entry);
};

const FILES_TITLE: Record<Language, string> = { en: "Attachment added", sk: "Pridaná príloha", hu: "Melléklet hozzáadva" };

/**
 * A note record holds text and a recording, not files. Files picked in the log form next to a note are
 * therefore stored as an "attachment" entry of the same moment, so they are kept and listed under Files;
 * null when the form entry carries no file.
 */
export const noteFilesEvent = (event: TimelineEvent, language: Language): TimelineEvent | null => {
  const names = event.attachments?.length ? event.attachments.map((file) => file.name) : event.fileName ? [event.fileName] : [];
  if (names.length === 0) return null;
  return { ...event, type: "attachment", title: FILES_TITLE[language] ?? FILES_TITLE.en, content: names.join(", "), audioFile: undefined, transcription: undefined };
};

/** True when the note was changed after it was written. */
export const noteWasEdited = (note: Pick<Note, "createdAt" | "updatedAt">): boolean =>
  !!note.updatedAt && note.updatedAt.slice(0, 16) > note.createdAt.slice(0, 16);

/** What the notes endpoint stores for editor blocks: the plain text always, the blocks only when they add something. */
export const noteFieldsFromBlocks = (blocks: EditorBlock[], language: Language, hasAudio = false): { content: string; blocks: string | null } => {
  const serialized = serializeTaskDescription(blocks);
  const text = serializeBlocksToPlainText(blocks);
  return {
    // A recording alone is a valid note, but the endpoint needs some text to file it under.
    content: text || (hasAudio ? (VOICE_NOTE[language] ?? VOICE_NOTE.en) : ""),
    blocks: isSerializedBlockArray(serialized) ? serialized : null,
  };
};

/** True when the entry's content is rich editor blocks, so it is edited in the rich editor and not flattened. */
export const isRichNoteEvent = (event: { type: string; content?: string | null }): boolean =>
  event.type === "note" && isSerializedBlockArray(event.content);
