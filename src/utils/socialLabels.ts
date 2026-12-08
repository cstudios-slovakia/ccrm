import { slPlural } from "./slPlural";
type Lang = "en" | "sk" | "hu" | string;

/** Visible label of a social post status (the stored value stays English). */
export function socialStatusLabel(status: string, lang: Lang): string {
  const names: Record<string, [string, string, string]> = {
    published: ["Published", "Publikované", "Közzétett"],
    scheduled: ["Scheduled", "Naplánované", "Ütemezett"],
    draft: ["Draft", "Koncept", "Piszkozat"],
  };
  const row = names[status];
  if (!row) return status;
  return lang === "sk" ? row[1] : lang === "hu" ? row[2] : row[0];
}

/** "1 post", "2 posts"; Slovak 1 príspevok, 2-4 príspevky, 5+ príspevkov; Hungarian does not inflect. */
export function postsCountLabel(n: number, lang: Lang): string {
  if (lang === "sk") return `${n} ${slPlural(n, "príspevok", "príspevky", "príspevkov")}`;
  if (lang === "hu") return `${n} bejegyzés`;
  return `${n} ${n === 1 ? "post" : "posts"}`;
}
