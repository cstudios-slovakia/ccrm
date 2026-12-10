import assert from "node:assert/strict";
import { test } from "node:test";
import type { EditorBlock } from "../../utils/blockNotes.ts";
import {
  coversWholeText,
  idsBetween,
  replaceSelected,
  rowIndexAtY,
  selectedBlocksText,
  textToParagraphBlocks,
} from "./blockSelectionModel.ts";

const p = (id: string, content = ""): EditorBlock => ({ id, type: "paragraph", content });
const empty = () => p("new");

test("idsBetween works in both directions and ignores unknown ids", () => {
  const order = ["a", "b", "c", "d"];
  assert.deepEqual(idsBetween(order, "b", "d"), ["b", "c", "d"]);
  assert.deepEqual(idsBetween(order, "d", "b"), ["b", "c", "d"]);
  assert.deepEqual(idsBetween(order, "c", "c"), ["c"]);
  assert.deepEqual(idsBetween(order, "a", "zzz"), []);
});

test("rowIndexAtY puts the pointer in the row, the gap to the next row, and clamps at both ends", () => {
  const rects = [{ bottom: 30 }, { bottom: 80 }, { bottom: 120 }];
  assert.equal(rowIndexAtY(rects, -50), 0);
  assert.equal(rowIndexAtY(rects, 10), 0);
  assert.equal(rowIndexAtY(rects, 40), 1); // gap below row 0 belongs to row 1
  assert.equal(rowIndexAtY(rects, 100), 2);
  assert.equal(rowIndexAtY(rects, 900), 2);
  assert.equal(rowIndexAtY([], 5), -1);
});

test("coversWholeText ignores whitespace and accepts an empty block", () => {
  assert.equal(coversWholeText("Hello world", "Hello  world\n"), true);
  assert.equal(coversWholeText("Hello", "Hello world"), false);
  assert.equal(coversWholeText("", ""), true);
  assert.equal(coversWholeText("", "text"), false);
});

test("replaceSelected deletes the selected blocks and focuses the block before them", () => {
  const blocks = [p("a"), p("b"), p("c"), p("d")];
  const r = replaceSelected(blocks, ["b", "c"], [], empty);
  assert.deepEqual(r.blocks.map((b) => b.id), ["a", "d"]);
  assert.equal(r.focusId, "a");
});

test("replaceSelected focuses the next block when the selection starts the note", () => {
  const r = replaceSelected([p("a"), p("b"), p("c")], ["a", "b"], [], empty);
  assert.deepEqual(r.blocks.map((b) => b.id), ["c"]);
  assert.equal(r.focusId, "c");
});

test("replaceSelected never leaves the editor empty", () => {
  const r = replaceSelected([p("a"), p("b")], ["a", "b"], [], empty);
  assert.deepEqual(r.blocks.map((b) => b.id), ["new"]);
  assert.equal(r.focusId, "new");
});

test("replaceSelected puts the replacement where the first selected block was", () => {
  const r = replaceSelected([p("a"), p("b"), p("c"), p("d")], ["b", "c"], [p("x"), p("y")], empty);
  assert.deepEqual(r.blocks.map((b) => b.id), ["a", "x", "y", "d"]);
  assert.equal(r.focusId, "y");
});

test("selectedBlocksText copies only the selected blocks, one line each", () => {
  const blocks = [p("a", "One"), p("b", "Two &amp; <b>bold</b>"), p("c", "Three")];
  assert.equal(selectedBlocksText(blocks, ["b", "c"]), "Two & bold\nThree");
});

test("textToParagraphBlocks makes one escaped paragraph per line", () => {
  let n = 0;
  const blocks = textToParagraphBlocks("a<b\r\nc", () => `id${n++}`);
  assert.deepEqual(blocks.map((b) => [b.id, b.content]), [["id0", "a&lt;b"], ["id1", "c"]]);
});
