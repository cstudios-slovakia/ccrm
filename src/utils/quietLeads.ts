/*
  Leads without movement ("quiet leads"): open leads nobody has touched for N days.

  Movement is the newest of
    - any timeline event of the lead (calls, e-mails, notes, offers, WhatsApp,
      appointments, stage changes, note traces ...),
    - the lead's newest note in the `notes` table and the newest task created for
      or completed on the lead (both reach the browser as `lead.linkedActivity`,
      computed by the server because the browser does not hold other people's
      tasks or the notes of every lead),
    - the lead's creation date, as the fallback for a lead nothing ever happened to.
  `leads.updated_at` is deliberately not used: any save, sync or snooze would count.

  THE SAME RULE LIVES IN PHP: public/api/lead_quiet_lib.php (ccrm_lead_quiet_list) feeds
  the bell notification and the daily digest. The two must stay equivalent: change one,
  change the other.
*/

import type { Lead } from "../types";
import { isClientRecord } from "./clientRecord.ts";
import { isClosedLeadState } from "./leadSla.ts";

/** The snooze choices, in days. The server accepts exactly these. */
export const QUIET_SNOOZE_DAYS = [7, 14, 21, 28] as const;

const DAY_MS = 86400000;

/** Calendar days since the epoch for "YYYY-MM-DD..."; null when unreadable. */
const toDayNumber = (value: string | undefined | null): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? "").trim());
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(ms) ? null : Math.round(ms / DAY_MS);
};

/** The reminder threshold, cleaned up: a positive whole number of days, or 0 for "off". */
export const normalizeQuietDays = (raw: unknown): number => {
  const n = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.floor(n), 3650);
};

/** "YYYY-MM-DD HH:MM" (seconds and a "T" separator dropped) so stamps compare as text. */
const stampOf = (value: unknown): string => {
  const s = String(value ?? "").trim().replace("T", " ").slice(0, 16);
  return toDayNumber(s) === null ? "" : s;
};

/** Today as "YYYY-MM-DD" on the browser's clock. */
export const todayYmd = (now: Date = new Date()): string => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
};

/** "YYYY-MM-DD" `days` after `from` ("YYYY-MM-DD"). */
export const addDaysYmd = (from: string, days: number): string => {
  const base = toDayNumber(from);
  if (base === null) return from;
  const d = new Date((base + days) * DAY_MS);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
};

/** What the newest movement was: a timeline event type, or where else it came from. */
export type QuietActivityKind = string;

export interface LeadActivity {
  /** "YYYY-MM-DD HH:MM" (or just the date for the creation fallback). */
  at: string;
  /** A timeline event type, "note" / "task" (linked records) or "created". */
  kind: QuietActivityKind;
}

/** The newest movement of the lead. Always defined: it falls back to the creation date. */
export const leadLastActivity = (lead: Lead): LeadActivity => {
  let best: LeadActivity = { at: stampOf(lead.createdAt), kind: "created" };
  const consider = (at: string, kind: string) => {
    if (at && at >= best.at) best = { at, kind };
  };
  (lead.timeline || []).forEach((ev) => consider(stampOf(ev.timestamp), String(ev.type || "note")));
  if (lead.linkedActivity) consider(stampOf(lead.linkedActivity.at), lead.linkedActivity.kind);
  return best;
};

export interface QuietLead {
  lead: Lead;
  /** Whole days since the newest movement. */
  daysQuiet: number;
  lastActivity: LeadActivity;
  /** Nobody is on the lead: it is listed for everyone who can see it. */
  noOwner: boolean;
}

export interface QuietLeadsInput {
  leads: Lead[];
  /** Days without movement after which a lead is quiet; 0 = the feature is off. */
  thresholdDays: number;
  /** "YYYY-MM-DD", passed in so callers share one clock and tests do not depend on the date. */
  today: string;
  /** The signed-in user's name (owner and assignees are stored as names). */
  userName: string;
  leadStageGroups?: Record<string, string>;
  leadStateParents?: Record<string, string>;
}

const nameKey = (value: unknown): string => String(value ?? "").trim().toLowerCase();

/** True when nobody is on the lead (no owner, no assigned employee). */
export const isLeadUnowned = (lead: Lead): boolean =>
  nameKey(lead.owner) === "" && !(lead.assignedEmployees || []).some((n) => nameKey(n) !== "");

/** True while the lead is snoozed on `today` (the snooze ends on the day it names). */
export const isLeadSnoozed = (lead: Lead, today: string): boolean => {
  const until = toDayNumber(lead.quietSnoozeUntil);
  const now = toDayNumber(today);
  return until !== null && now !== null && until > now;
};

/**
 * The quiet leads this user should see, most quiet first.
 *
 * Not a client (a `client-*` id or a positive adjustment), not in a closed stage,
 * not snoozed. A lead with an owner or assignees shows only to those people; a lead
 * with nobody on it shows to everyone who can see it (the browser only holds the
 * leads the user may see). Never filters by role.
 */
export const computeQuietLeads = ({
  leads,
  thresholdDays,
  today,
  userName,
  leadStageGroups = {},
  leadStateParents = {},
}: QuietLeadsInput): QuietLead[] => {
  const threshold = normalizeQuietDays(thresholdDays);
  const todayDay = toDayNumber(today);
  if (!threshold || todayDay === null) return [];
  const me = nameKey(userName);
  const out: QuietLead[] = [];
  for (const lead of leads) {
    if (isClientRecord(lead)) continue;
    if (isClosedLeadState(lead.status, leadStageGroups, leadStateParents)) continue;
    if (isLeadSnoozed(lead, today)) continue;
    const noOwner = isLeadUnowned(lead);
    const mine = nameKey(lead.owner) === me || (lead.assignedEmployees || []).some((n) => nameKey(n) === me);
    if (!noOwner && !(me !== "" && mine)) continue;
    const lastActivity = leadLastActivity(lead);
    const lastDay = toDayNumber(lastActivity.at);
    if (lastDay === null) continue;
    const daysQuiet = Math.max(0, todayDay - lastDay);
    if (daysQuiet < threshold) continue;
    out.push({ lead, daysQuiet, lastActivity, noOwner });
  }
  return out.sort((a, b) => b.daysQuiet - a.daysQuiet || a.lead.name.localeCompare(b.lead.name));
};
