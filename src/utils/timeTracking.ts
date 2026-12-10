/**
 * Time tracking: types and pure helpers shared by every view of the module.
 *
 * The server (`api/time_entries.php`) owns the data; this file owns how it is read:
 * durations in and out, the week and day arithmetic, totals, the stable project colour.
 * No fetching, no React — see `timeTrackingApi.ts` and `useTimeTracking.tsx`.
 *
 * The title rule: an entry linked to a task or ticket has no title of its own — `title`
 * is the linked item's, resolved live by the server, and renaming it renames THAT item.
 * Only an entry with no task and no ticket owns its text (`titleSource === "entry"`).
 */

import { addDays, isWeekend, weekdayOf, type HolidayCalendar, type HolidayOverrides } from "./holidays.ts";
import type { CostRateSource } from "./timeCost.ts";

export type TFn = (en: string, sk: string, hu: string) => string;

/** The `t(en, sk, hu)` helper for a UI language. */
export const makeT = (language: string): TFn => (en, sk, hu) => (language === "sk" ? sk : language === "hu" ? hu : en);

export type StartWhileRunning = "ask" | "switch" | "parallel";

export type TimeEntrySource =
  | "timer"
  | "manual"
  | "day"
  | "calendar"
  | "timesheet"
  | "extension"
  | "activity"
  | "toggl"
  | "clockify"
  | "ticket_legacy";

/** The outside tool an entry was imported from, or null when it was recorded in this app.
 *  An imported entry's `recordedByUserId` is whoever ran the import, not whoever did the work. */
export const importedFrom = (source: TimeEntrySource): string | null =>
  source === "toggl" ? "Toggl" : source === "clockify" ? "Clockify" : null;

export type TimeTitleSource = "task" | "ticket" | "entry";

export type TimeEntryState = "ongoing" | "paused" | "stopped";
export type TimePauseReason = "manual" | "status" | "presence";
export type TimeEndReason = "user" | "switch" | "status" | "presence" | "auto_stop";

export interface TimeEntry {
  id: string;
  userId: string;
  recordedByUserId: string;
  employeeId: string | null;
  projectId: string | null;
  projectName?: string | null;
  clientId?: string | null;
  clientName?: string | null;
  taskId: string | null;
  ticketId: string | null;
  /** What to show: the task's / ticket's title, else the entry's own text. */
  title: string;
  titleSource: TimeTitleSource;
  /** The linked task or ticket is gone; `title` is the greyed snapshot. */
  titleDeleted: boolean;
  /** The entry's OWN text; null whenever it is linked. */
  description: string | null;
  legacyNote: string | null;
  /** The Description the person typed. Allowed on linked entries too. */
  note: string | null;
  /** YYYY-MM-DD, company timezone. */
  entryDate: string;
  startAt: string | null;
  endAt: string | null;
  durationSec: number | null;
  /** Worked time in ms: the share of the person's real clock time; null while running. Pay and measure this, bill durationSec. */
  workedMs?: number | null;
  running: boolean;
  /** D6: ongoing (running), paused (closed with a resumable marker) or stopped. Older servers omit it. */
  state?: TimeEntryState;
  /** When the item was paused (= its end); null unless paused. */
  pausedAt?: string | null;
  pauseReason?: TimePauseReason | null;
  /** Stored expiry of the pause; null = the pause day's autoStopAt. */
  resumeUntil?: string | null;
  /** Effective expiry, only on the `paused` list of `GET ?running=1`. */
  pauseExpiresAt?: string | null;
  /** On a resumed entry: the entry it continues. */
  continuesId?: string | null;
  /** How the entry ended; null while running, paused or resumed. */
  endReason?: TimeEndReason | null;
  billable: boolean;
  tags: string[];
  source: TimeEntrySource;
  originType: string | null;
  originId: string | null;
  approvalStatus: string | null;
  /** True when this entry's employee has a paid salary row for the entry's month. */
  paidPayrollMonth?: boolean;
  createdAt: string;
  // Present only when the viewer may see cost (own entries always, others with time_tracking_costs).
  costRate?: number | null;
  costRateSource?: CostRateSource;
  costRateBasisDays?: number | null;
  cost?: number | null;
  billableRate?: number | null;
}

export interface TimeTrackingSettings {
  hoursBasis: "workingDays" | "fixed";
  fixedHoursPerMonth: number;
  hoursPerDay: number;
  employerMultiplier: number;
  holidayOverrides: HolidayOverrides;
  requireProjectToStop: boolean;
  requireTask: boolean;
  billableByDefault: boolean;
  autoStopAt: string | null;
  /** Hours after which (and after every multiple of which) a running timer is flagged and pushed; null = off. */
  longEntryWarnHours?: number | null;
  idleReminderMinutes?: number | null;
  lockAfterDays: number | null;
  weeklyApproval: boolean;
  rounding: { minutes: 0 | 5 | 15 | 30; mode: "nearest" | "up" };
  extension: { enabled: boolean; activityCaptureAllowed: boolean; unsortedRetentionDays: number };
  parallel: { enabled: boolean; maxParallel: number; sameProject: "differentTasks" | "never" | "always" };
  /** TT2 D7.1: the presence cycle. Server clamps: promptAfter 10–240, confirm 2–60, resume 0–120 minutes. */
  presence: PresenceSettings;
  ticketTimeVisibleToClients: boolean;
}

export interface PresenceSettings {
  enabled: boolean;
  promptAfterMinutes: number;
  confirmWindowMinutes: number;
  resumeWindowMinutes: number;
  /** Where an unanswered cycle ends its items: at the question (C7) or at the deadline. */
  trimTo: "prompt" | "deadline";
}

/** `GET time_entries.php?action=settings` → `cron` (admins / general_config only): stale = not run for 5 minutes, or never. */
export interface TimeTrackingCronStatus {
  lastRunAt: string | null;
  stale: boolean;
}

/** Mirrors ccrm_tt_default_settings() in api/time_entries_lib.php. */
export const DEFAULT_TIME_TRACKING_SETTINGS: TimeTrackingSettings = {
  hoursBasis: "workingDays",
  fixedHoursPerMonth: 168,
  hoursPerDay: 8,
  employerMultiplier: 1.352,
  holidayOverrides: {},
  requireProjectToStop: false,
  requireTask: false,
  billableByDefault: true,
  autoStopAt: "23:59",
  longEntryWarnHours: 10,
  idleReminderMinutes: 15,
  lockAfterDays: 14,
  weeklyApproval: false,
  rounding: { minutes: 0, mode: "nearest" },
  extension: { enabled: true, activityCaptureAllowed: true, unsortedRetentionDays: 30 },
  parallel: { enabled: true, maxParallel: 4, sameProject: "differentTasks" },
  presence: { enabled: true, promptAfterMinutes: 50, confirmWindowMinutes: 10, resumeWindowMinutes: 10, trimTo: "prompt" },
  ticketTimeVisibleToClients: false,
};

// ---------------------------------------------------------------------------
// Durations
// ---------------------------------------------------------------------------

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** "2:15:00" (with seconds, the running timer) or "2:15" (everywhere else). */
export const formatDuration = (sec: number | null | undefined, withSeconds = false): string => {
  const total = Math.max(0, Math.round(sec ?? 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return withSeconds ? `${h}:${pad2(m)}:${pad2(s)}` : `${h}:${pad2(m)}`;
};

/** Decimal hours for charts and CSV: 8100 -> 2.25. */
export const hoursOf = (sec: number | null | undefined): number => Math.round(((sec ?? 0) / 3600) * 100) / 100;

/**
 * What a person types into an hours field, as seconds. Accepts `1.5` and `1,5` (hours),
 * `1:30`, `90m`, `2h`, `2h 30m`, `45min`. Returns null for anything else, and for zero.
 */
export const parseDurationInput = (text: string): number | null => {
  const raw = text.trim().toLowerCase().replace(/\s+/g, "");
  if (!raw) return null;
  let seconds: number | null = null;
  let m: RegExpMatchArray | null;
  if ((m = raw.match(/^(\d{1,3}):([0-5]?\d)(?::([0-5]?\d))?$/))) {
    seconds = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
  } else if ((m = raw.match(/^(?:(\d+(?:[.,]\d+)?)h(?:ours?|rs?)?)?(?:(\d+(?:[.,]\d+)?)m(?:in(?:utes?)?)?)?$/)) && (m[1] || m[2])) {
    seconds = Number((m[1] ?? "0").replace(",", ".")) * 3600 + Number((m[2] ?? "0").replace(",", ".")) * 60;
  } else if ((m = raw.match(/^(\d+(?:[.,]\d+)?)$/))) {
    seconds = Number(m[1].replace(",", ".")) * 3600;
  }
  if (seconds === null || !Number.isFinite(seconds)) return null;
  const rounded = Math.round(seconds);
  return rounded > 0 && rounded <= 86400 ? rounded : null;
};

/** Seconds since `startAt` at `nowMs`; never counts ticks. */
export const elapsedSeconds = (startAt: string | null, nowMs: number): number =>
  startAt ? Math.max(0, Math.floor((nowMs - Date.parse(startAt)) / 1000)) : 0;

/** The seconds an entry contributes: its duration, or the running time so far. */
export const entrySeconds = (e: Pick<TimeEntry, "durationSec" | "running" | "startAt">, nowMs: number): number =>
  e.running ? elapsedSeconds(e.startAt, nowMs) : e.durationSec ?? 0;

// ---------------------------------------------------------------------------
// Dates (local calendar, YYYY-MM-DD)
// ---------------------------------------------------------------------------

export const localIsoDate = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** Today in the browser's timezone. */
export const todayIso = (now: Date = new Date()): string => localIsoDate(now);

/** Monday of the week containing `iso`. */
export const weekStart = (iso: string): string => {
  const w = weekdayOf(iso); // 0 = Sunday
  return addDays(iso, w === 0 ? -6 : 1 - w);
};

/** Mon..Sun of the week containing `iso`. */
export const weekDays = (iso: string): string[] => {
  const start = weekStart(iso);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
};

/** HH:MM of an ISO instant, in the browser's timezone. */
export const clockTime = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

/** HH:MM:SS of an ISO instant, in the browser's timezone: the value of an entry's time inputs (`step={1}`). */
export const clockTimeSec = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
};

/** The ISO instant for a local date and "HH:MM" or "HH:MM:SS". */
export const isoFromLocal = (date: string, time: string): string => {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi, s] = time.split(":").map(Number);
  return new Date(y, mo - 1, d, h || 0, mi || 0, s || 0, 0).toISOString();
};

/**
 * Start and end instants from the entry form's date and two time fields ("HH:MM:SS",
 * or "HH:MM" where a browser drops zero seconds). A field left as it was keeps the
 * exact instant it was loaded from, so a short entry is never rebuilt with end = start,
 * which reads as "past midnight" and saves as 24 hours. An end before the start
 * crosses midnight.
 */
export const spanFromClockFields = (
  date: string,
  start: string,
  end: string,
  original: { startAt: string | null; endAt: string | null },
): { startAt: string; endAt: string } => {
  // Below the field's precision: what the instant had beyond the shown minute or second.
  const rest = (iso: string | null, field: string): number => {
    if (!iso) return 0;
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return 0;
    if (field === clockTimeSec(iso)) return ((ms % 1000) + 1000) % 1000;
    if (field === clockTime(iso)) return ((ms % 60_000) + 60_000) % 60_000;
    return 0;
  };
  const s = Date.parse(isoFromLocal(date, start)) + rest(original.startAt, start);
  let e = Date.parse(isoFromLocal(date, end)) + rest(original.endAt, end);
  if (e <= s) e += 86_400_000; // past midnight
  return { startAt: new Date(s).toISOString(), endAt: new Date(e).toISOString() };
};

/** The local date an ISO instant falls on (the entry's day as the viewer sees it). */
export const localDateOf = (iso: string): string => localIsoDate(new Date(iso));

/** The entry ends on a later local day than it starts (shown as a `+1` marker). */
export const endsNextDay = (e: Pick<TimeEntry, "startAt" | "endAt">): boolean =>
  !!e.startAt && !!e.endAt && localDateOf(e.endAt) > localDateOf(e.startAt);

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

export const totalSeconds = (entries: readonly TimeEntry[], nowMs: number): number =>
  entries.reduce((sum, e) => sum + entrySeconds(e, nowMs), 0);

export const billableSeconds = (entries: readonly TimeEntry[], nowMs: number): number =>
  entries.reduce((sum, e) => sum + (e.billable ? entrySeconds(e, nowMs) : 0), 0);

/** Share of billable time, 0–100; null with no time at all. */
export const billablePercent = (entries: readonly TimeEntry[], nowMs: number): number | null => {
  const total = totalSeconds(entries, nowMs);
  return total > 0 ? Math.round((billableSeconds(entries, nowMs) / total) * 100) : null;
};

/**
 * The sum of the cost fields the viewer was allowed to see; null when none of them was.
 * Costs carry four decimals; the sum is rounded to cents once, at the end (TIME-TRACKING-V2 D3.2).
 */
export const totalCost = (entries: readonly TimeEntry[]): number | null => {
  let any = false;
  let sum = 0;
  for (const e of entries) {
    if (typeof e.cost === "number") {
      any = true;
      sum += e.cost;
    }
  }
  return any ? Math.round(sum * 100) / 100 : null;
};

/** entries -> { date -> entries }, entries of a day newest first (running one on top). */
export const groupByDay = (entries: readonly TimeEntry[]): Map<string, TimeEntry[]> => {
  const out = new Map<string, TimeEntry[]>();
  for (const e of entries) {
    const list = out.get(e.entryDate);
    if (list) list.push(e);
    else out.set(e.entryDate, [e]);
  }
  for (const list of out.values()) {
    list.sort((a, b) => Number(b.running) - Number(a.running) || (b.startAt ?? b.createdAt).localeCompare(a.startAt ?? a.createdAt));
  }
  return out;
};

/**
 * What makes two entries "the same work" for the count badge in the List view. The grouped row
 * shows the first entry's description and "Recorded by", so entries that differ there stay apart.
 */
const sameWork = (a: TimeEntry, b: TimeEntry): boolean =>
  a.title === b.title &&
  a.projectId === b.projectId &&
  a.taskId === b.taskId &&
  a.ticketId === b.ticketId &&
  a.billable === b.billable &&
  a.userId === b.userId &&
  a.recordedByUserId === b.recordedByUserId &&
  (a.note ?? "") === (b.note ?? "") &&
  !a.running &&
  !b.running;

/** Consecutive identical entries collapsed into one row with a count. */
export const collapseIdentical = (entries: readonly TimeEntry[]): { entry: TimeEntry; members: TimeEntry[] }[] => {
  const out: { entry: TimeEntry; members: TimeEntry[] }[] = [];
  for (const e of entries) {
    const last = out[out.length - 1];
    if (last && sameWork(last.entry, e)) last.members.push(e);
    else out.push({ entry: e, members: [e] });
  }
  return out;
};

// ---------------------------------------------------------------------------
// Targets and the day strip
// ---------------------------------------------------------------------------

/** The hours a person should log in the given days: working days (holidays excluded) x hoursPerDay. */
export const targetSeconds = (calendar: HolidayCalendar, days: readonly string[], hoursPerDay: number): number =>
  days.filter((d) => calendar.isWorkingDay(d)).length * hoursPerDay * 3600;

export type DayDot = "met" | "short" | "empty";

/** The dot under a day in the strip: emerald at/above target, amber under it, grey with nothing logged. */
export const dayDot = (loggedSec: number, targetSec: number): DayDot =>
  loggedSec <= 0 ? "empty" : loggedSec >= targetSec && targetSec > 0 ? "met" : "short";

/** A day that is not a working day by default (weekend) — for callers that have no calendar yet. */
export const isDefaultOffDay = (iso: string): boolean => isWeekend(iso);

// ---------------------------------------------------------------------------
// Project colour
// ---------------------------------------------------------------------------

const PROJECT_PALETTE = ["#0d9488", "#4f6edb", "#d97706", "#7c3aed", "#e11d48", "#0284c7", "#65a30d", "#c026d3"] as const;

/** A stable colour per project id from a fixed 8-colour palette: the same project, the same colour, everywhere. */
export const projectColor = (projectId: string | null | undefined): string => {
  if (!projectId) return "#94a3b8";
  let h = 0;
  for (let i = 0; i < projectId.length; i++) h = (h * 31 + projectId.charCodeAt(i)) >>> 0;
  return PROJECT_PALETTE[h % PROJECT_PALETTE.length];
};

// ---------------------------------------------------------------------------
// Link rules
// ---------------------------------------------------------------------------

/**
 * Whether the entry's title is the entry's own text. False for task- and ticket-linked
 * entries, whose title belongs to the linked item.
 */
export const hasOwnTitle = (e: Pick<TimeEntry, "titleSource">): boolean => e.titleSource === "entry";

/**
 * Linking a standalone entry drops its own description. The user is asked first when that
 * text is not empty and differs from the new title.
 */
export const needsLinkConfirmation = (ownText: string | null | undefined, newTitle: string): boolean => {
  const own = (ownText ?? "").trim();
  return own !== "" && own.toLowerCase() !== newTitle.trim().toLowerCase();
};

/** Error codes the API answers with -> the sentence key the UI shows (see timeTrackingApi.ts). */
export const TIME_ERROR_CODES = [
  "forbidden",
  "forbidden_project",
  "forbidden_ticket",
  "task_not_found",
  "ticket_not_found",
  "project_not_found",
  "task_project_mismatch",
  "project_required",
  "task_required",
  "already_running",
  "end_before_start",
  "duration_required",
  "duration_out_of_range",
  "bad_time",
  "not_found",
  "save_failed",
  "name_required",
  "type_not_found",
  "client_not_found",
] as const;
