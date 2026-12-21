/**
 * Leads whose stage is not (or no longer) one of the configured stages.
 *
 * A lead stores its stage as free text (`lead.status`). A rename, an import, an API call or a stage
 * that was deleted in Settings can leave a lead with a text no configured stage matches. The lists
 * group leads by configured stage, so such a lead used to appear in no group at all while the
 * "of N leads" counter still counted it. These leads now get a group and a filter option of their
 * own. It is NOT a stage: nothing is stored under it, a lead cannot be moved onto it, and it
 * disappears as soon as the lead is given a real stage.
 */

/** Filter / group key of the "uncategorized" bucket. Never stored on a lead; cannot clash with a stage name. */
export const UNCATEGORIZED_STATE = "__uncategorized__";

/** Lower-cased, trimmed stage name, the form every stage map in Settings is keyed by. */
const stageKey = (value: string | undefined | null) => (value || "").trim().toLowerCase();

/** The configured stages as a set of lower-cased names, built once per list render. */
export function configuredStageSet(leadStates: readonly string[]): Set<string> {
  return new Set(leadStates.map(stageKey));
}

/** True when the lead's stage matches no configured stage (an empty stage counts: it is in no group either). */
export function isUncategorizedLead(lead: { status?: string | null }, configured: ReadonlySet<string>): boolean {
  return !configured.has(stageKey(lead.status));
}

/** The stage a lead is filed under for filtering: its own (lower-cased), or the uncategorized bucket. */
export function leadFilingKey(lead: { status?: string | null }, configured: ReadonlySet<string>): string {
  return isUncategorizedLead(lead, configured) ? UNCATEGORIZED_STATE : stageKey(lead.status);
}

/** Heading of the bucket in the list, the board and the stage filter. */
export function uncategorizedLabel(t: (en: string, sk: string, hu: string) => string): string {
  return t("Uncategorized", "Bez fázy", "Besorolatlan");
}

/** Neutral grey for the bucket's dot and heading (it has no configured colour). */
export const UNCATEGORIZED_COLOR = "#94a3b8";
