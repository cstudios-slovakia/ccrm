import React, { useEffect, useRef, useState } from "react";

type TextEl = HTMLInputElement | HTMLTextAreaElement;

/**
 * The title of the new task window is one line, or several: every line is its own task. This holds the
 * line list and its keyboard flow: Enter creates (`onEnter`), Shift+Enter splits the caret's line into
 * two tasks, Backspace / Delete at a line's edge joins it with its neighbour, the arrows move between
 * lines. `clearTitleDictation` runs on every edit so the "from dictation" mark goes away.
 */
export function useComposerTitleRows({
  title,
  setTitle,
  clearTitleDictation,
  onEnter,
}: {
  title: string;
  setTitle: (next: string) => void;
  clearTitleDictation: () => void;
  onEnter: () => void;
}) {
  const rows = title.split("\n");
  const singleRef = useRef<TextEl | null>(null);
  const rowRefs = useRef<Array<TextEl | null>>([]);
  const [focusedRow, setFocusedRow] = useState<number | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ index: number; caret: number; n: number } | null>(null);

  useEffect(() => {
    if (!focusRequest) return;
    const el = rows.length > 1 ? rowRefs.current[focusRequest.index] : singleRef.current;
    if (!el) return;
    el.focus();
    try {
      el.setSelectionRange(focusRequest.caret, focusRequest.caret);
    } catch {
      /* not a text field */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);

  const focusRow = (index: number, caret: number) => {
    setFocusedRow(index);
    setFocusRequest((prev) => ({ index, caret, n: (prev?.n ?? 0) + 1 }));
  };

  const setRows = (next: string[]) => {
    setTitle(next.join("\n"));
    clearTitleDictation();
  };

  /** Shift+Enter: the caret's line splits into two tasks. */
  const splitAt = (index: number, el: TextEl) => {
    const pos = el.selectionStart ?? rows[index].length;
    const end = el.selectionEnd ?? pos;
    const line = rows[index];
    const next = [...rows];
    next.splice(index, 1, line.slice(0, pos), line.slice(end));
    setRows(next);
    focusRow(index + 1, 0);
  };

  const onSingleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (e.shiftKey) splitAt(0, e.target as HTMLTextAreaElement);
    else onEnter();
  };

  const onRowKeyDown = (index: number) => (e: React.KeyboardEvent) => {
    const el = e.target as HTMLInputElement;
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) splitAt(index, el);
      else onEnter();
      return;
    }
    if (e.key === "Backspace" && index > 0 && el.selectionStart === 0 && el.selectionEnd === 0) {
      e.preventDefault();
      const caret = rows[index - 1].length;
      const next = [...rows];
      next.splice(index - 1, 2, rows[index - 1] + rows[index]);
      setRows(next);
      focusRow(next.length > 1 ? index - 1 : 0, caret);
      return;
    }
    if (e.key === "Delete" && index < rows.length - 1 && el.selectionStart === rows[index].length && el.selectionEnd === rows[index].length) {
      e.preventDefault();
      const caret = rows[index].length;
      const next = [...rows];
      next.splice(index, 2, rows[index] + rows[index + 1]);
      setRows(next);
      focusRow(next.length > 1 ? index : 0, caret);
      return;
    }
    if (e.key === "ArrowUp" && index > 0) {
      e.preventDefault();
      focusRow(index - 1, Math.min(el.selectionStart ?? 0, rows[index - 1].length));
    } else if (e.key === "ArrowDown" && index < rows.length - 1) {
      e.preventDefault();
      focusRow(index + 1, Math.min(el.selectionStart ?? 0, rows[index + 1].length));
    }
  };

  return { rows, singleRef, rowRefs, focusedRow, setFocusedRow, focusRow, setRows, onSingleKeyDown, onRowKeyDown };
}

export type ComposerTitleRows = ReturnType<typeof useComposerTitleRows>;
