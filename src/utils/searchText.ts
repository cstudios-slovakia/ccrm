/**
 * Accent- and case-insensitive text search, used by every search box in the app.
 *
 * Slovak, Czech and Hungarian names carry diacritics (Dávid, Šťastný, Győri). A user who types
 * "david", "stastny" or "gyori" must still find them, and the reverse: typing "Dávid" finds a
 * record saved as "David". So both the query and the text are folded the same way before
 * comparing: decomposed (NFD), combining marks dropped, lower-cased.
 *
 * Use `foldSearch` once on the query and on each field, or `matchesSearch(query, ...fields)`.
 */

/** Letters that do not decompose under NFD but are typed without the stroke on a plain keyboard. */
const EXTRA_FOLDS: Record<string, string> = { ł: "l", đ: "d", ø: "o", ß: "ss", æ: "ae", œ: "oe", ı: "i" };
const EXTRA_RE = /[łđøßæœı]/g;

/** Lower-cased text without diacritics: "Šťastný Ľudovít" → "stastny ludovit". */
export function foldSearch(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(EXTRA_RE, (ch) => EXTRA_FOLDS[ch] ?? ch);
}

/** The query as a search box should use it: folded and trimmed. */
export function foldQuery(query: unknown): string {
  return foldSearch(query).trim();
}

/**
 * True when any field contains the query, ignoring case and diacritics. An empty query matches
 * everything. Fields may be null/undefined/numbers; arrays are searched item by item.
 */
export function matchesSearch(query: unknown, ...fields: unknown[]): boolean {
  const q = foldQuery(query);
  if (!q) return true;
  return fields.some((f) => (Array.isArray(f) ? f.some((x) => foldSearch(x).includes(q)) : foldSearch(f).includes(q)));
}

/** `matchesSearch` for a query folded already (with `foldQuery`), to avoid refolding it per row. */
export function includesFolded(foldedQuery: string, ...fields: unknown[]): boolean {
  if (!foldedQuery) return true;
  return fields.some((f) =>
    Array.isArray(f) ? f.some((x) => foldSearch(x).includes(foldedQuery)) : foldSearch(f).includes(foldedQuery),
  );
}
