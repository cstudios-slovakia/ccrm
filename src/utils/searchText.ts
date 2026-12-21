/**
 * Forgiving text search, used by every search box in the app.
 *
 * Slovak, Czech and Hungarian names carry diacritics (Dávid, Šťastný, Győri). A user who types
 * "david", "stastny" or "gyori" must still find them, and the reverse: typing "Dávid" finds a
 * record saved as "David". Spaces and punctuation are ignored too: "Martin Stefkovic " (a
 * trailing space), "martin-stefkovic", "martin_stefkovic" and "martinstefkovic" all find
 * "Martin Štefkovič", and "905 123 456" finds "+421 905-123-456". So both the query and the text
 * are folded the same way before comparing: decomposed (NFD), combining marks dropped,
 * lower-cased, and everything that is not a letter or a digit removed.
 *
 * Use `foldSearch` once on the query and on each field, or `matchesSearch(query, ...fields)`.
 * Where words must stay apart (matching every word separately, keyword spotting), use
 * `foldText` and `searchWords`.
 */

/** Letters that do not decompose under NFD but are typed without the stroke on a plain keyboard. */
const EXTRA_FOLDS: Record<string, string> = { ł: "l", đ: "d", ø: "o", ß: "ss", æ: "ae", œ: "oe", ı: "i" };
const EXTRA_RE = /[łđøßæœı]/g;
/** Everything a search ignores: spaces, punctuation, symbols (- _ . , / @ + # …). */
const SEPARATORS_RE = /[^\p{L}\p{N}]+/gu;

/** Lower-cased text without diacritics, spacing kept: "Šťastný Ľudovít" → "stastny ludovit". */
export function foldText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(EXTRA_RE, (ch) => EXTRA_FOLDS[ch] ?? ch);
}

/** Text as a search compares it: "Šťastný-Ľudovít " → "stastnyludovit". */
export function foldSearch(value: unknown): string {
  return foldText(value).replace(SEPARATORS_RE, "");
}

/** The query as a search box should use it (same as `foldSearch`; kept for readability). */
export function foldQuery(query: unknown): string {
  return foldSearch(query);
}

/**
 * The words of a query, each folded like `foldSearch`, for searches where every word must match
 * on its own: "  Novák   e-mail " → ["novak", "e", "mail"]. Compare them against `foldSearch` text.
 */
export function searchWords(query: unknown): string[] {
  return foldText(query).split(SEPARATORS_RE).filter(Boolean);
}

/**
 * True when any field contains the query, ignoring case, diacritics, spaces and punctuation. An
 * empty query matches everything. Fields may be null/undefined/numbers; arrays are searched item
 * by item.
 */
export function matchesSearch(query: unknown, ...fields: unknown[]): boolean {
  return includesFolded(foldQuery(query), ...fields);
}

/** `matchesSearch` for a query folded already (with `foldQuery`), to avoid refolding it per row. */
export function includesFolded(foldedQuery: string, ...fields: unknown[]): boolean {
  if (!foldedQuery) return true;
  return fields.some((f) =>
    Array.isArray(f) ? f.some((x) => foldSearch(x).includes(foldedQuery)) : foldSearch(f).includes(foldedQuery),
  );
}
