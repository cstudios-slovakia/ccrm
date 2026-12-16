import type { Lead } from "../../types";
import { leadLastActivity } from "../../utils/quietLeads.ts";

/**
 * Which date of a lead the list's date filter looks at. One filter, one calendar; this is the
 * choice at the top of its dropdown.
 *  - created:  when the lead was added (the "Dátum vytvorenia" column)
 *  - offer:    its newest price offer (the filter's original and only meaning until now)
 *  - activity: its newest movement of any kind, the same rule as the "leads without movement" reminder
 *  - stage:    when it last moved to another pipeline stage
 */
export type LeadDateBasis = "created" | "offer" | "activity" | "stage";

export const LEAD_DATE_BASES: LeadDateBasis[] = ["created", "offer", "activity", "stage"];

export const isLeadDateBasis = (v: unknown): v is LeadDateBasis => LEAD_DATE_BASES.includes(v as LeadDateBasis);

type Translate = (en: string, sk: string, hu: string) => string;

/** The long label (in the dropdown) and the short one (in front of the range on the filter button). */
export const leadDateBasisLabel = (basis: LeadDateBasis, t: Translate, short = false): string => {
  switch (basis) {
    case "created":
      return short ? t("Created", "Vytvorené", "Létrehozva") : t("Date created", "Dátum vytvorenia", "Létrehozás dátuma");
    case "offer":
      return short ? t("Offer", "Ponuka", "Ajánlat") : t("Last offer sent", "Posledná ponuka odoslaná", "Utolsó ajánlat elküldve");
    case "activity":
      return short ? t("Activity", "Aktivita", "Aktivitás") : t("Last activity", "Posledná aktivita", "Utolsó aktivitás");
    case "stage":
      return short ? t("Stage change", "Zmena fázy", "Fázisváltás") : t("Last stage change", "Posledná zmena fázy", "Utolsó fázisváltás");
  }
};

/** "YYYY-MM-DD" at the start of a stored stamp ("2026-10-31", "2026-10-31 14:05", "2026-10-31T14:05:00Z"); null when unreadable. */
const ymdOf = (value: unknown): string | null => {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  return m ? m[1] : null;
};

/** The calendar day ("YYYY-MM-DD") of a Date on the browser's clock. */
export const localYmd = (d: Date): string => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** The newest timeline event of one type, as a day; null when the lead has none. */
const newestEventDay = (lead: Lead, type: string): string | null => {
  let best = "";
  for (const ev of lead.timeline || []) {
    if (ev.type !== type) continue;
    const day = ymdOf(ev.timestamp);
    if (day && day > best) best = day;
  }
  return best || null;
};

/** The day this lead counts under for the chosen date; null when it has none (no offer yet, never changed stage). */
export function leadDateOf(lead: Lead, basis: LeadDateBasis): string | null {
  switch (basis) {
    case "created":
      return ymdOf(lead.createdAt);
    case "offer":
      return newestEventDay(lead, "offer");
    case "stage":
      return newestEventDay(lead, "status_change");
    case "activity":
      return ymdOf(leadLastActivity(lead).at);
  }
}

/** Is the lead's date inside the range (both ends inclusive, either may be open)? A lead without that date is not. */
export function leadDateInRange(lead: Lead, basis: LeadDateBasis, start: Date | null, end: Date | null): boolean {
  const day = leadDateOf(lead, basis);
  if (!day) return false;
  if (start && day < localYmd(start)) return false;
  if (end && day > localYmd(end)) return false;
  return true;
}
