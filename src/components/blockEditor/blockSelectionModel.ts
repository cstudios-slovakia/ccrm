import { serializeBlocksToPlainText, type EditorBlock } from "../../utils/blockNotes.ts";
import { escapeHtml } from "../../utils/safeHtml.ts";

/**
 * Pure helpers for selecting several blocks of the BlockEditor at once.
 *
 * Every block is its own `contenteditable`, and a browser selection can never leave the editing host
 * it started in, so a drag or Ctrl+A stops at the paragraph border. The editor therefore keeps its own
 * "selected blocks" state (like Notion); this file is the part of it that needs no DOM.
 */

/** Ids from `a` to `b` inclusive, in document order, whichever way round they were given. */
export const idsBetween = (order: string[], a: string, b: string): string[] => {
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  if (i < 0 || j < 0) return [];
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
};

/**
 * Index of the row the pointer is "in" at height `y`: a pointer in the gap between two rows belongs to
 * the lower one, above the first row to the first, below the last to the last. Rows are in top-to-bottom order.
 */
export const rowIndexAtY = (rects: Array<{ bottom: number }>, y: number): number => {
  if (rects.length === 0) return -1;
  for (let i = 0; i < rects.length; i++) {
    if (y < rects[i].bottom) return i;
  }
  return rects.length - 1;
};

/** True when the browser selection `selected` already spans the whole text of a block (or the block is empty). */
export const coversWholeText = (selected: string, blockText: string): boolean => {
  const squash = (s: string) => s.replace(/[\s ]+/g, "");
  const full = squash(blockText);
  return full === "" || squash(selected) === full;
};

export interface ReplaceResult {
  blocks: EditorBlock[];
  /** Block that should receive the caret afterwards. */
  focusId: string;
}

/**
 * Takes the selected blocks out and puts `replacement` where the first of them was. An editor never ends
 * up empty: when nothing is left, `makeEmpty()` supplies the one blank paragraph.
 */
export const replaceSelected = (
  blocks: EditorBlock[],
  selectedIds: Iterable<string>,
  replacement: EditorBlock[],
  makeEmpty: () => EditorBlock,
): ReplaceResult => {
  const selected = new Set(selectedIds);
  const firstIdx = blocks.findIndex((b) => selected.has(b.id));
  if (firstIdx < 0) {
    return { blocks, focusId: blocks[blocks.length - 1]?.id ?? "" };
  }
  const before = blocks.slice(0, firstIdx).filter((b) => !selected.has(b.id));
  const after = blocks.slice(firstIdx).filter((b) => !selected.has(b.id));
  let inserted = replacement;
  if (inserted.length === 0 && before.length === 0 && after.length === 0) inserted = [makeEmpty()];
  const next = [...before, ...inserted, ...after];
  const focusId =
    inserted.length > 0
      ? inserted[inserted.length - 1].id
      : (before[before.length - 1] ?? after[0]).id;
  return { blocks: next, focusId };
};

/** Plain text of the selected blocks, one line per block, for the clipboard. */
export const selectedBlocksText = (blocks: EditorBlock[], selectedIds: Iterable<string>): string => {
  const selected = new Set(selectedIds);
  return serializeBlocksToPlainText(blocks.filter((b) => selected.has(b.id)));
};

/** Pasted text as paragraph blocks, one per line. */
export const textToParagraphBlocks = (text: string, makeId: () => string): EditorBlock[] =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => ({ id: makeId(), type: "paragraph" as const, content: escapeHtml(line) }));
