import test from "node:test";
import assert from "node:assert/strict";
import { isRichNoteEvent, mergeNotesIntoTimeline, noteBlocks, noteFieldsFromBlocks, noteToTimelineEvent } from "./noteTimeline.ts";
import type { Note } from "../types";

const note = (over: Partial<Note> = {}): Note => ({
  id: "note-1",
  entityType: "lead",
  entityId: "lead-1",
  content: "Novák & syn\nvolať zajtra",
  blocks: null,
  author: "Cyprián",
  audioFile: null,
  createdAt: "2026-12-03 17:25:00",
  updatedAt: "2026-12-03 17:25:00",
  ...over,
});

test("a plain note becomes a timeline note entry with its whole text, one paragraph per line", () => {
  const event = noteToTimelineEvent(note(), "sk");
  assert.equal(event.id, "note-1");
  assert.equal(event.type, "note");
  assert.equal(event.timestamp, "2026-12-03 17:25");
  assert.equal(event.title, "Poznámka");
  assert.equal(event.author, "Cyprián");
  const blocks = JSON.parse(event.content);
  assert.deepEqual(blocks.map((b: { content: string }) => b.content), ["Novák &amp; syn", "volať zajtra"]);
  assert.equal(isRichNoteEvent(event), true);
});

test("a rich note keeps its blocks and its recording", () => {
  const rich = JSON.stringify([{ id: "b1", type: "todo", content: "<b>súrne</b>", checked: true }]);
  const event = noteToTimelineEvent(note({ blocks: rich, audioFile: "/uploads/a.webm" }), "en");
  assert.equal(event.content, rich);
  assert.equal(event.audioFile, "/uploads/a.webm");
  assert.equal(noteBlocks(note({ blocks: "not json" }))[0].content, "Novák &amp; syn");
});

test("loaded notes stand on the timeline and replace their 'Note added' traces only", () => {
  const events = [
    { id: "e1", type: "phone", title: "Call" },
    { id: "na-1", type: "note_activity", title: "Poznámka pridaná" },
    { id: "na-2", type: "note_activity", title: "Note edited" },
    { id: "na-3", type: "note_activity", title: "Jegyzet törölve" },
  ];
  assert.equal(mergeNotesIntoTimeline(events, null, "sk"), events);
  const merged = mergeNotesIntoTimeline(events, [note()], "sk");
  assert.deepEqual(merged.map((e) => e.id), ["e1", "na-2", "na-3", "note-1"]);
});

test("editor blocks are stored as plain text, plus the blocks only when they carry formatting", () => {
  const plain = noteFieldsFromBlocks([{ id: "a", type: "paragraph", content: "Novák &amp; syn" }], "sk");
  assert.deepEqual(plain, { content: "Novák & syn", blocks: null });

  const richBlocks = [{ id: "a", type: "paragraph" as const, content: "<b>súrne</b> volať" }];
  const rich = noteFieldsFromBlocks(richBlocks, "sk");
  assert.equal(rich.content, "súrne volať");
  assert.equal(rich.blocks, JSON.stringify(richBlocks));

  const empty = [{ id: "a", type: "paragraph" as const, content: "" }];
  assert.equal(noteFieldsFromBlocks(empty, "sk").content, "");
  assert.equal(noteFieldsFromBlocks(empty, "sk", true).content, "Hlasová poznámka");
});

test("only a note entry with block content counts as rich", () => {
  assert.equal(isRichNoteEvent({ type: "note", content: "Owner assigned to X" }), false);
  assert.equal(isRichNoteEvent({ type: "phone", content: '[{"id":"a","type":"paragraph","content":"x"}]' }), false);
});
