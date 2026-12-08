/** Slovak plural form: 1 -> one, 2-4 -> few, everything else (0, 5+) -> many. */
export function slPlural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(Math.trunc(n));
  if (a === 1) return one;
  if (a >= 2 && a <= 4) return few;
  return many;
}

/** Slovak "N deň / dni / dní". */
export function slDays(n: number): string {
  return `${n} ${slPlural(n, "deň", "dni", "dní")}`;
}

/** "Annual leave (Dovolenka)" -> just the name in the UI language; plain names pass through. */
export function singleLangName(name: string, lang: string): string {
  const m = /^(.+?)\s*\(([^()]+)\)\s*$/.exec(name || "");
  // Only a bilingual "English (Slovenčina)" name: the bracket holds one to three plain words.
  // "Unpaid leave (max 5 days)" is a note, not a translation, and stays whole.
  if (!m || !/^\p{L}+(?:(?: \/ | )\p{L}+){0,2}$/u.test(m[2].trim())) return name;
  return lang === "sk" ? m[2].trim() : m[1].trim();
}
