import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { User } from "lucide-react";
import type { UserProfile } from "../../types";
import type { Language } from "../../utils/translations";
import type { MentionEntity } from "../TaskPillText";
import { foldSearch } from "../../utils/searchText";

/** The team as @mention suggestions (the Notes tab's text box and the rich note editor offer the same people). */
export const userMentionEntities = (users: UserProfile[]): MentionEntity[] =>
  users
    .filter((u) => Boolean(u.name || u.email))
    .map((u) => ({
      id: String(u.id || u.email || u.name),
      name: String(u.name || u.email),
      type: "user" as const,
      detail: u.role || u.email,
    }));

// "@" at the start of a word, then the letters typed so far (the same characters the plain mention input accepts).
const TRIGGER = /(?:^|\s)@([\wÀ-ɏḀ-ỿ.-]*)$/;
const CARET_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End", "Backspace", "Delete"]);
const HEADER: Record<Language, string> = { en: "Mention", sk: "Spomenúť", hu: "Említés" };

interface Hit {
  node: Node;
  start: number;
  end: number;
  query: string;
  top: number;
  left: number;
}

/**
 * @mention suggestions for a rich (contentEditable) editor placed inside it, such as the note editor.
 *
 * The plain mention input owns a textarea; the rich editor is many editable blocks, so this wrapper watches
 * the caret instead: "@" plus a few letters opens the list at the caret, and a pick replaces what was typed
 * with "@Full Name ". The text is inserted the way typing inserts it, so the editor saves it like any other
 * edit, and the server finds the name in the note's text and notifies that person, as it does for the Notes tab.
 */
export const EditorMentions = ({ users, language, children }: { users: UserProfile[]; language: Language; children: ReactNode }) => {
  const root = useRef<HTMLDivElement>(null);
  const [hit, setHit] = useState<Hit | null>(null);
  const [index, setIndex] = useState(0);
  const entities = useMemo(() => userMentionEntities(users), [users]);

  const matches = useMemo(() => {
    if (!hit) return [];
    const q = foldSearch(hit.query);
    return entities.filter((e) => !q || foldSearch(e.name).includes(q) || foldSearch(e.detail).includes(q)).slice(0, 8);
  }, [hit, entities]);

  const read = () => {
    const selection = window.getSelection();
    const node = selection?.anchorNode;
    if (!selection || !selection.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE || !root.current?.contains(node)) return setHit(null);
    const end = selection.anchorOffset;
    const found = TRIGGER.exec((node.textContent ?? "").slice(0, end).replace(/ /g, " "));
    if (!found) return setHit(null);
    const start = end - found[1].length - 1;
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    const box = range.getBoundingClientRect();
    setIndex(0);
    setHit({ node, start, end, query: found[1], top: box.bottom + 6, left: Math.max(8, Math.min(box.left, window.innerWidth - 300)) });
  };

  const choose = (entity: MentionEntity) => {
    if (!hit) return;
    const selection = window.getSelection();
    const range = document.createRange();
    try {
      range.setStart(hit.node, hit.start);
      range.setEnd(hit.node, hit.end);
    } catch {
      return setHit(null);
    }
    selection?.removeAllRanges();
    selection?.addRange(range);
    // Typed in, not assigned: the editor's own input handling then stores it like any keystroke.
    document.execCommand("insertText", false, `@${entity.name.trim()} `);
    setHit(null);
  };

  const onKeyDownCapture = (e: KeyboardEvent) => {
    if (!hit || matches.length === 0) return;
    const pick = e.key === "Enter" || e.key === "Tab";
    if (!pick && e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Escape") return;
    // The list has the key: the editor must not also move the caret, split the block or close its form.
    e.preventDefault();
    e.stopPropagation();
    if (pick) choose(matches[Math.min(index, matches.length - 1)]);
    else if (e.key === "Escape") setHit(null);
    else setIndex((i) => (i + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
  };

  return (
    <div
      ref={root}
      className="contents"
      onInput={read}
      onClick={read}
      onKeyUp={(e) => CARET_KEYS.has(e.key) && read()}
      onBlur={() => setHit(null)}
      onKeyDownCapture={onKeyDownCapture}
    >
      {children}
      {hit &&
        matches.length > 0 &&
        createPortal(
          <div
            role="listbox"
            data-testid="editor-mentions"
            style={{ top: hit.top, left: hit.left }}
            className="fixed z-9999 max-h-64 w-72 overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 text-left shadow-xl animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between border-b border-gray-100 px-2.5 py-1 text-micro font-medium text-gray-400">
              <span className="type-overline text-gray-500">{HEADER[language] ?? HEADER.en}</span>
              <span>Tab / Enter</span>
            </div>
            {matches.map((entity, i) => (
              <button
                key={entity.id}
                type="button"
                role="option"
                aria-selected={i === index}
                // The editor keeps the caret; a click that took focus would lose the place to insert at.
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setIndex(i)}
                onClick={() => choose(entity)}
                className={`flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-ui font-semibold transition-colors ${i === index ? "bg-gray-900 text-white" : "text-gray-700 hover:bg-gray-50"}`}
              >
                <User className={`h-3.5 w-3.5 shrink-0 ${i === index ? "text-white" : "text-purple-600"}`} />
                <span className="min-w-0 flex-1 truncate">{entity.name}</span>
                {entity.detail && <span className={`max-w-28 shrink-0 truncate text-micro font-medium ${i === index ? "text-gray-300" : "text-gray-400"}`}>{entity.detail}</span>}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
};
