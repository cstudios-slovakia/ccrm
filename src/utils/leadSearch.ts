import type { Lead, ProjectAttribute } from "../types";
import { leadMatchesCustomFieldQuery } from "./leadAttributes.ts";
import { foldSearch, searchWords } from "./searchText.ts";

interface SearchContext {
  leadAttributes: readonly ProjectAttribute[];
  resolveContactName: (id: string) => string | null | undefined;
}

/** True when one folded piece of the query is found in any searchable field of the lead. */
function fieldHit(lead: Lead, piece: string, ctx: SearchContext): boolean {
  return (
    foldSearch(lead.id).includes(piece) ||
    foldSearch(lead.name).includes(piece) ||
    foldSearch(lead.contactPerson).includes(piece) ||
    foldSearch(lead.city).includes(piece) ||
    foldSearch(lead.owner).includes(piece) ||
    (lead.assignedEmployees || []).some((n) => foldSearch(n).includes(piece)) ||
    foldSearch(lead.email).includes(piece) ||
    foldSearch(lead.phone).includes(piece) ||
    leadMatchesCustomFieldQuery(lead, ctx.leadAttributes, piece, (id) => ctx.resolveContactName(id) || "")
  );
}

/**
 * The leads-list search box. A lead matches when the whole query is found in one field (so
 * "905 123 456" finds a phone number), or when every word of the query is found in some field, in
 * any order and across fields ("Balog Ákos" finds "Ákos Balog"; "Stano Svit" finds a lead of
 * company Svit whose contact is Stano). Fields: id (`lead-vt-769`), name, contact person, city,
 * owner, assigned employees, e-mail, phone and custom fields.
 */
export function leadMatchesSearch(lead: Lead, rawQuery: string, ctx: SearchContext): boolean {
  const whole = foldSearch(rawQuery);
  if (!whole) return true;
  if (fieldHit(lead, whole, ctx)) return true;
  const words = searchWords(rawQuery).map(foldSearch).filter(Boolean);
  return words.length > 1 && words.every((w) => fieldHit(lead, w, ctx));
}
