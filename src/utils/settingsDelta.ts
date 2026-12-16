/**
 * Which settings a save may carry (docs/SYNC-SAFETY.md, phase 4).
 *
 * A save used to carry the whole settings block, and every finance blob, on every push: any push from a tab
 * whose settings were still defaults (not loaded, a session ended and renewed, a closure older than the last
 * pull) reset what the install had configured, silently (2026-12-14, 2026-12-15). Now a key goes out only
 * when this tab changed it since the server last told it the value, and nothing goes out for a signed-in
 * user whose tab has not completed a pull, or from a render older than the last pull. The server checks the
 * same thing from its side (api/settings_write_guard.php).
 *
 * Pure module so it is unit-tested with `node --test`.
 */
export interface SettingsBaseline {
  /** Who this tab was signed in as when the baseline was taken. */
  userId: string;
  /** The pull the baseline belongs to (see {@link settingsEligible}). */
  epoch: number;
  /** key -> JSON of the value the server last gave this tab (or this tab last saved). */
  sigs: Record<string, string>;
}

/** Sent whole whenever it is non-empty: a user action that has nothing to compare with. */
const ALWAYS = new Set(["clearSecrets"]);

const sigOf = (value: unknown): string => JSON.stringify(value ?? null) ?? "null";

export function settingsSigs(block: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(block)) if (!ALWAYS.has(key)) out[key] = sigOf(value);
  return out;
}

export function takeSettingsBaseline(block: Record<string, unknown>, userId: string, epoch: number): SettingsBaseline {
  return { userId, epoch, sigs: settingsSigs(block) };
}

/**
 * Whether this save may carry settings at all: the tab completed a pull for this user, and the render the
 * save is built from is the one after the latest pull (an older closure holds values from before it).
 */
export function settingsEligible(
  baseline: SettingsBaseline | null,
  ctx: { userId: string; renderEpoch: number; currentEpoch: number },
): baseline is SettingsBaseline {
  return baseline !== null
    && baseline.userId === ctx.userId
    && baseline.epoch === ctx.currentEpoch
    && ctx.renderEpoch === ctx.currentEpoch;
}

/** The keys of `block` this tab changed since the baseline, or undefined when there is nothing to send. */
export function changedSettings(
  block: Record<string, any>,
  baseline: SettingsBaseline | null,
  ctx: { userId: string; renderEpoch: number; currentEpoch: number },
): Record<string, unknown> | undefined {
  if (!settingsEligible(baseline, ctx)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(block)) {
    if (ALWAYS.has(key)) {
      if (Array.isArray(value) && value.length > 0) out[key] = value;
      continue;
    }
    if (baseline.sigs[key] !== sigOf(value)) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * The versions this tab echoes (`settingsBase`) after a save was answered: what it held, plus the versions
 * of exactly the stored settings that save wrote (`settingsWritten`, any block: the settings block, the
 * finance blobs, the employee settings, the roles). Never the versions of other keys: the tab has not seen
 * them change, so it must not claim to have loaded them. Without this, the second edit of the same key
 * (a finance table saved, then a row deleted; bank anchors cleared; the mode switched back) echoed the
 * version from before the first edit, which the server read as a stale tab's reset and refused.
 */
export function adoptWrittenVersions(
  current: Record<string, string> | null,
  written: unknown,
): Record<string, string> | null {
  if (!written || typeof written !== "object" || Array.isArray(written)) return current;
  const next: Record<string, string> = { ...(current ?? {}) };
  for (const [key, version] of Object.entries(written as Record<string, unknown>)) {
    if (typeof version === "string") next[key] = version;
  }
  return next;
}

/** The baseline after a save was stored: the keys that went out are now what the server holds. */
export function advanceSettingsBaseline(baseline: SettingsBaseline, sent: Record<string, unknown>): SettingsBaseline {
  const sigs = { ...baseline.sigs };
  for (const [key, value] of Object.entries(sent)) if (!ALWAYS.has(key)) sigs[key] = sigOf(value);
  return { ...baseline, sigs };
}

/**
 * The role registry a save carries: only when it differs from what the server last gave this tab (or this tab last
 * saved), never before a pull. A save used to echo the roles whole on every push, so an administrator whose copy
 * was a little behind (a colleague saved roles, a deploy migrated the registry) was refused, with the "not saved"
 * toast, for saving something that had nothing to do with roles.
 */
export function rolesToSend<T>(roles: T, baselineSig: string | null): T | undefined {
  if (baselineSig === null) return undefined;
  return JSON.stringify(roles ?? null) === baselineSig ? undefined : roles;
}
