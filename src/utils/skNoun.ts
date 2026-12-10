/**
 * Slovak agreement for a noun the owner typed (custom module item names: "Licencia",
 * "Zmluva", "Priečinok", "Zariadenie"). Labels built as `Nový ${name}` read "Nový licencia";
 * this picks the gender from the ending and inflects the last word for the cases the UI uses.
 *
 * A heuristic, right for the regular patterns: feminine -a/-ia/-osť, neuter -o/-ie/-e/-um,
 * masculine otherwise. Words before the last are treated as adjectives ("Servisná zmluva").
 */
export type SkGender = "m" | "f" | "n";

function lastWord(phrase: string): string {
  const parts = phrase.trim().split(/\s+/);
  return parts[parts.length - 1] ?? "";
}

export function skGender(phrase: string): SkGender {
  const w = lastWord(phrase).toLowerCase();
  if (/(a|osť)$/.test(w)) return "f";
  if (/(o|e|um)$/.test(w)) return "n";
  return "m";
}

/** Replace the last word through `fn`, and inflect leading adjectives through `adj`. */
function inflect(phrase: string, fn: (w: string) => string, adj: (w: string) => string): string {
  const parts = phrase.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return phrase;
  const last = parts.pop()!;
  return [...parts.map(adj), fn(last)].join(" ");
}

/** Accusative ("Názov pre licenciu", "Vytvorte novú zmluvu"). Inanimate masculine and neuter keep the form. */
export function skAccusative(phrase: string): string {
  if (skGender(phrase) !== "f") return phrase;
  return inflect(
    phrase,
    (w) => (/osť$/i.test(w) ? w : w.replace(/a$/i, (m) => (m === "A" ? "U" : "u"))),
    (w) => w.replace(/á$/, "ú"),
  );
}

/** Genitive ("Presunúť do iného priečinka", "do inej zložky"). */
export function skGenitive(phrase: string): string {
  const g = skGender(phrase);
  return inflect(
    phrase,
    (w) => {
      if (g === "f") return /ia$/i.test(w) ? w.replace(/a$/i, "e") : /osť$/i.test(w) ? w + "i" : w.replace(/a$/i, "y");
      if (g === "n") return /um$/i.test(w) ? w.replace(/um$/i, "a") : w.replace(/[oe]$/i, "a");
      return /ok$/i.test(w) ? w.replace(/ok$/i, "ka") : w + "a";
    },
    (w) => w.replace(/ý$/, "ého").replace(/á$/, "ej").replace(/é$/, "ého"),
  );
}

/** Adjective in the noun's gender, nominative: `skAdj("Licencia", "Nový", "Nová", "Nové")`. */
export function skAdj(phrase: string, m: string, f: string, n: string): string {
  const g = skGender(phrase);
  return g === "f" ? f : g === "n" ? n : m;
}
