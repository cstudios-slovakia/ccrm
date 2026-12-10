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

const ADDED_TITLES = new Set((["en", "sk", "hu"] as const).map((lang) => noteActivityTitle("added", lang)));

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
 * the timeline then stays as stored, with its one-line "Note added" traces. Once the notes are there, each
 * one stands on the timeline itself and the "Note added" traces are left out, since they would say the same
 * thing twice. "Note edited" and "Note deleted" traces stay: they are the only record of those actions.
 */
export const mergeNotesIntoTimeline = <T extends { id: string; type: string; title: string }>(
  events: T[],
  notes: Note[] | null,
  language: Language,
): (T | TimelineEvent)[] => {
  if (!notes) return events;
  const kept = events.filter((event) => !(event.type === NOTE_ACTIVITY_TYPE && ADDED_TITLES.has(event.title)));
  return [...kept, ...notes.map((note) => noteToTimelineEvent(note, language))];
};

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
