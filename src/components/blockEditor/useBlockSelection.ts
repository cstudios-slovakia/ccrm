import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { escapeHtml } from "../../utils/safeHtml.ts";
import type { EditorBlock } from "../../utils/blockNotes.ts";
import {
  coversWholeText,
  idsBetween,
  replaceSelected,
  rowIndexAtY,
  selectedBlocksText,
  textToParagraphBlocks,
} from "./blockSelectionModel.ts";

/** Attribute that marks one block's row; its value is the block id. */
export const BLOCK_ROW_ATTR = "data-block-row";

interface Options {
  containerRef: RefObject<HTMLDivElement | null>;
  blocks: EditorBlock[];
  setBlocks: Dispatch<SetStateAction<EditorBlock[]>>;
  readOnly: boolean;
  /** Puts the caret at the end of a block. */
  focusBlock: (id: string) => void;
  makeEmptyParagraph: () => EditorBlock;
  makeId: () => string;
}

const INTERACTIVE = "button, input, select, textarea, a";

/**
 * Selecting more than one block of the BlockEditor: drag from one block into another, or Ctrl/Cmd+A a
 * second time. The selected blocks are highlighted (see `selectedIds`) and can be copied, cut, deleted,
 * replaced by typing or by pasting. The container must be focusable (`tabIndex={-1}`), because that is
 * where the keyboard goes while blocks are selected.
 */
export function useBlockSelection(options: Options) {
  const { containerRef, blocks, readOnly } = options;
  const [selectedIds, setSelectedIdsState] = useState<string[]>([]);
  const selectedRef = useRef<string[]>([]);
  const optsRef = useRef(options);
  optsRef.current = options;

  const setSelected = (ids: string[]) => {
    const same = ids.length === selectedRef.current.length && ids.every((id, i) => id === selectedRef.current[i]);
    if (same) return;
    selectedRef.current = ids;
    setSelectedIdsState(ids);
  };

  // A selected block that no longer exists (deleted, replaced from outside) drops out of the selection.
  useEffect(() => {
    if (selectedRef.current.length === 0) return;
    const alive = new Set(blocks.map((b) => b.id));
    setSelected(selectedRef.current.filter((id) => alive.has(id)));
  }, [blocks]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || readOnly) {
      setSelected([]);
      return;
    }

    const rows = () => Array.from(container.querySelectorAll<HTMLElement>(`[${BLOCK_ROW_ATTR}]`));
    const order = () => optsRef.current.blocks.map((b) => b.id);
    const clear = () => setSelected([]);

    const selectAll = () => {
      const ids = order();
      setSelected(ids);
      window.getSelection()?.removeAllRanges();
      container.focus({ preventScroll: true });
    };

    const apply = (replacement: EditorBlock[]) => {
      const o = optsRef.current;
      const result = replaceSelected(o.blocks, selectedRef.current, replacement, o.makeEmptyParagraph);
      o.setBlocks(result.blocks);
      clear();
      o.focusBlock(result.focusId);
    };

    // --- Mouse: dragging from one block into another ---------------------------------------------------
    let dragCleanup: (() => void) | null = null;

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      clear();
      dragCleanup?.();
      const target = e.target as Element | null;
      const row = target?.closest<HTMLElement>(`[${BLOCK_ROW_ATTR}]`);
      if (!row || !container.contains(row) || target?.closest(INTERACTIVE)) return;
      const anchor = row.getAttribute(BLOCK_ROW_ATTR) ?? "";
      let multi = false;

      const blockSelectStart = (ev: Event) => ev.preventDefault();
      const onMove = (ev: MouseEvent) => {
        const list = rows();
        const rects = list.map((r) => r.getBoundingClientRect());
        const idx = rowIndexAtY(rects, ev.clientY);
        const anchorIdx = list.indexOf(row);
        if (idx < 0) return;
        if (!multi) {
          if (idx === anchorIdx) return; // still selecting text inside the first block
          multi = true;
          document.addEventListener("selectstart", blockSelectStart);
        }
        const current = list[idx].getAttribute(BLOCK_ROW_ATTR) ?? anchor;
        setSelected(idsBetween(order(), anchor, current));
        window.getSelection()?.removeAllRanges();
        if (document.activeElement !== container) container.focus({ preventScroll: true });
      };
      const onUp = () => dragCleanup?.();
      dragCleanup = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        document.removeEventListener("selectstart", blockSelectStart);
        dragCleanup = null;
      };
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    };

    // A click anywhere else, or the caret landing in a block, ends the block selection.
    const onDocMouseDown = (e: MouseEvent) => {
      if (selectedRef.current.length && !container.contains(e.target as Node)) clear();
    };
    const onFocusIn = (e: FocusEvent) => {
      if (selectedRef.current.length && e.target !== container) clear();
    };

    // --- Keyboard --------------------------------------------------------------------------------------
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const target = e.target as Element | null;

      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "a") {
        if (optsRef.current.blocks.length < 2) return;
        if (target === container) {
          e.preventDefault();
          selectAll();
          return;
        }
        // The first Ctrl+A selects the text of the block (native); the second selects every block.
        const host = target?.closest<HTMLElement>('[contenteditable="true"]');
        if (!host || !container.contains(host)) return;
        const sel = window.getSelection();
        const inside = Boolean(sel && sel.rangeCount && host.contains(sel.anchorNode));
        const text = host.textContent ?? "";
        if (coversWholeText(inside ? (sel?.toString() ?? "") : "", text) && (inside || text.trim() === "")) {
          e.preventDefault();
          e.stopPropagation();
          selectAll();
        }
        return;
      }

      if (target !== container || selectedRef.current.length === 0 || mod) return;
      const ids = selectedRef.current;
      switch (e.key) {
        case "Backspace":
        case "Delete":
          e.preventDefault();
          apply([]);
          return;
        case "Escape":
        case "ArrowUp":
        case "ArrowLeft":
          e.preventDefault();
          clear();
          optsRef.current.focusBlock(ids[0]);
          return;
        case "ArrowDown":
        case "ArrowRight":
        case "Enter":
          e.preventDefault();
          clear();
          optsRef.current.focusBlock(ids[ids.length - 1]);
          return;
      }
      if (e.key.length === 1 && !e.altKey) {
        // Typing over the selection replaces it, like in any text field.
        e.preventDefault();
        apply([{ id: optsRef.current.makeId(), type: "paragraph", content: escapeHtml(e.key) }]);
      }
    };

    // --- Clipboard -------------------------------------------------------------------------------------
    const onCopy = (e: ClipboardEvent) => {
      if (e.target !== container || selectedRef.current.length === 0) return;
      e.preventDefault();
      e.clipboardData?.setData("text/plain", selectedBlocksText(optsRef.current.blocks, selectedRef.current));
    };
    const onCut = (e: ClipboardEvent) => {
      if (e.target !== container || selectedRef.current.length === 0) return;
      onCopy(e);
      apply([]);
    };
    const onPaste = (e: ClipboardEvent) => {
      if (e.target !== container || selectedRef.current.length === 0) return;
      e.preventDefault();
      const text = e.clipboardData?.getData("text/plain") ?? "";
      apply(text ? textToParagraphBlocks(text, optsRef.current.makeId) : []);
    };

    container.addEventListener("mousedown", onMouseDown);
    container.addEventListener("keydown", onKeyDown, true);
    container.addEventListener("focusin", onFocusIn);
    container.addEventListener("copy", onCopy);
    container.addEventListener("cut", onCut);
    container.addEventListener("paste", onPaste);
    document.addEventListener("mousedown", onDocMouseDown);
    return () => {
      dragCleanup?.();
      container.removeEventListener("mousedown", onMouseDown);
      container.removeEventListener("keydown", onKeyDown, true);
      container.removeEventListener("focusin", onFocusIn);
      container.removeEventListener("copy", onCopy);
      container.removeEventListener("cut", onCut);
      container.removeEventListener("paste", onPaste);
      document.removeEventListener("mousedown", onDocMouseDown);
    };
  }, [readOnly, containerRef]);

  return { selectedIds };
}
