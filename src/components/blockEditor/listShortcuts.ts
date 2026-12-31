import type { EditorBlock } from "../../utils/blockNotes.ts";
import { escapeHtml, htmlToText } from "../../utils/safeHtml.ts";

export interface ListShortcutMatch {
  type: "bullet" | "number" | "todo";
  checked?: boolean;
  content: string;
  insertNext: boolean;
}

export function isListBlockType(type: EditorBlock["type"]): boolean {
  return type === "bullet" || type === "number" || type === "todo";
}

function normalizePlainText(html: string): string {
  const raw = (html || "").replace(/<br\s*\/?>/gi, "\n");
  return htmlToText(raw)
    .replace(/&nbsp;/gi, " ")
    .replace(/[\u00A0\u200B]/g, " ");
}

export function isBlockContentEmpty(html: string): boolean {
  return normalizePlainText(html).trim() === "";
}

/**
 * Matches markdown-style list/checklist prefixes typed at the start of a block.
 * - `space`: fires immediately when the user types the trailing space after a marker
 *   (`- `, `* `, `1. `, `1) `, `[ ] `, `[] `, `( ) `, `() `, `[x] `, `(x) `, `- [ ] `).
 * - `enter`: fires when the user presses Enter on a marker with or without text.
 *   Bare markers convert the current block in place (`insertNext: false`); markers
 *   followed by text convert the block AND open a new matching list item (`insertNext: true`).
 */
export function matchListShortcut(
  html: string,
  currentType: EditorBlock["type"],
  trigger: "space" | "enter",
): ListShortcutMatch | null {
  if (currentType !== "paragraph" && currentType !== "bullet") {
    return null;
  }

  const text = normalizePlainText(html);

  if (trigger === "space") {
    // Checklist markers: allowed on paragraph and bullet (so `- [ ] ` upgrades cleanly).
    const todoUnchecked = text.match(/^(?:[-*]\s+)?(?:\[\s?\]|\(\s?\))\s(.*)$/s);
    if (todoUnchecked) {
      return {
        type: "todo",
        checked: false,
        content: escapeHtml(todoUnchecked[1]),
        insertNext: false,
      };
    }
    const todoChecked = text.match(/^(?:[-*]\s+)?(?:\[[xX]\]|\([xX]\))\s(.*)$/s);
    if (todoChecked) {
      return {
        type: "todo",
        checked: true,
        content: escapeHtml(todoChecked[1]),
        insertNext: false,
      };
    }
    if (currentType === "paragraph") {
      const bullet = text.match(/^[-*]\s(.*)$/s);
      if (bullet) {
        return {
          type: "bullet",
          content: escapeHtml(bullet[1]),
          insertNext: false,
        };
      }
      const num = text.match(/^1[.)]\s(.*)$/s);
      if (num) {
        return {
          type: "number",
          content: escapeHtml(num[1]),
          insertNext: false,
        };
      }
    }
    return null;
  }

  // trigger === "enter"
  const bareUnchecked = text.match(/^(?:[-*]\s+)?(?:\[\s?\]|\(\s?\))\s*$/);
  if (bareUnchecked) {
    return { type: "todo", checked: false, content: "", insertNext: false };
  }
  const bareChecked = text.match(/^(?:[-*]\s+)?(?:\[[xX]\]|\([xX]\))\s*$/);
  if (bareChecked) {
    return { type: "todo", checked: true, content: "", insertNext: false };
  }
  const textUnchecked = text.match(/^(?:[-*]\s+)?(?:\[\s?\]|\(\s?\))\s+(.+)$/s);
  if (textUnchecked) {
    return {
      type: "todo",
      checked: false,
      content: escapeHtml(textUnchecked[1].trim()),
      insertNext: true,
    };
  }
  const textChecked = text.match(/^(?:[-*]\s+)?(?:\[[xX]\]|\([xX]\))\s+(.+)$/s);
  if (textChecked) {
    return {
      type: "todo",
      checked: true,
      content: escapeHtml(textChecked[1].trim()),
      insertNext: true,
    };
  }

  if (currentType === "paragraph") {
    if (/^[-*]\s*$/.test(text)) {
      return { type: "bullet", content: "", insertNext: false };
    }
    const bulletText = text.match(/^[-*]\s+(.+)$/s);
    if (bulletText) {
      return {
        type: "bullet",
        content: escapeHtml(bulletText[1].trim()),
        insertNext: true,
      };
    }
    if (/^1[.)]\s*$/.test(text)) {
      return { type: "number", content: "", insertNext: false };
    }
    const numText = text.match(/^1[.)]\s+(.+)$/s);
    if (numText) {
      return {
        type: "number",
        content: escapeHtml(numText[1].trim()),
        insertNext: true,
      };
    }
  }

  return null;
}
