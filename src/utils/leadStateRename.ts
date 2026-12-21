/**
 * Renaming a lead stage (Settings → pipeline stages).
 *
 * A stage name is free text: the stage list keeps it as typed ("Akceptovaná"), every per-stage map
 * (colour, group, parent, SLA, follow-up) is keyed by its LOWER-CASED name, and a lead stores
 * whatever text it was given ("Akceptovaná", "akceptovaná", " akceptovaná "). A rename therefore
 * has to find all of these by lower-cased comparison. Matching the exact text silently left
 * behind the leads with another spelling and the settings keyed by the lower-cased name: they
 * ended up on a stage that no longer existed and dropped out of the lists.
 */

export const stageKey = (value: string | null | undefined): string => (value || "").trim().toLowerCase();

/** The stage list with the renamed stage in place; every entry that is the old name in any case is replaced. */
export function renameInStageList(list: readonly string[], oldName: string, next: string): string[] {
  const old = stageKey(oldName);
  return list.map((s) => (stageKey(s) === old ? next : s));
}

/** A per-stage map (colour, group, SLA, follow-up flag) with the old stage's entry moved to the new name. */
export function renameStageMapKey<T>(map: Record<string, T>, oldName: string, next: string): Record<string, T> {
  const old = stageKey(oldName);
  const oldKeys = Object.keys(map).filter((k) => stageKey(k) === old);
  if (oldKeys.length === 0 || (oldKeys.length === 1 && oldKeys[0] === next)) return map;
  const out = { ...map };
  const value = out[oldKeys.includes(old) ? old : oldKeys[0]];
  oldKeys.forEach((k) => delete out[k]);
  out[next] = value;
  return out;
}

/** The parent map (child -> parent) with the renamed stage as a child and as a parent. */
export function renameInStageParents(parents: Record<string, string>, oldName: string, next: string): Record<string, string> {
  const old = stageKey(oldName);
  const out: Record<string, string> = {};
  Object.entries(parents).forEach(([child, parent]) => {
    out[stageKey(child) === old ? next : child] = stageKey(parent) === old ? next : parent;
  });
  return out;
}

/** A lead after the rename: its stage, and its own follow-up ticks (keyed by stage), moved to the new name. */
export function renameInLead<L extends { status: string; followUps?: Record<string, unknown> }>(lead: L, oldName: string, next: string): L {
  const old = stageKey(oldName);
  let out = lead;
  if (stageKey(lead.status) === old) out = { ...out, status: next };
  if (out.followUps) {
    const keys = Object.keys(out.followUps).filter((k) => stageKey(k) === old);
    if (keys.length > 0) {
      const followUps = { ...out.followUps };
      const value = followUps[keys.includes(old) ? old : keys[0]];
      keys.forEach((k) => delete followUps[k]);
      followUps[next] = value;
      out = { ...out, followUps };
    }
  }
  return out;
}
