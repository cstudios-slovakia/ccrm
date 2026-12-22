import { useCallback, useMemo, useState, type RefObject } from "react";
import type { UserProfile } from "../../types";
import { foldSearch } from "../../utils/searchText";

/** The "@name" being typed right before the caret. */
const MENTION_AT_CARET = /(?:^|\s)@([^\s@]{0,25})$/;

/** "@" picker of people for a textarea; shared by the task chat composer and the comment edit box. */
export function useMentionPicker(
  users: UserProfile[],
  inputRef: RefObject<HTMLTextAreaElement | null>,
  value: string,
  setValue: (value: string) => void
) {
  const [query, setQuery] = useState<string | null>(null);

  const candidates = useMemo(() => {
    if (query === null) return [];
    const q = foldSearch(query);
    return users.filter((u) => foldSearch(u.name).includes(q)).slice(0, 6);
  }, [query, users]);

  const close = useCallback(() => setQuery(null), []);

  const handleChange = (next: string) => {
    setValue(next);
    const caret = inputRef.current?.selectionStart ?? next.length;
    const match = next.slice(0, caret).match(MENTION_AT_CARET);
    setQuery(match ? match[1] : null);
  };

  const insert = (name: string) => {
    const el = inputRef.current;
    const caret = el?.selectionStart ?? value.length;
    const before = value.slice(0, caret).replace(/@([^\s@]{0,25})$/, () => `@${name} `);
    setValue(before + value.slice(caret));
    setQuery(null);
    setTimeout(() => {
      if (!el) return;
      el.focus();
      el.selectionStart = el.selectionEnd = before.length;
    }, 0);
  };

  return { open: query !== null, candidates, handleChange, insert, close };
}
