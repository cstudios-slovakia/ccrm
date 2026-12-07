import type {
  Task,
  TaskEmailReminder,
  TaskReminderAnchor,
  TaskReminderSpec,
  TaskReminderUnit,
  TaskReminderValue,
} from "../types";

/**
 * Task reminders ("Remind me"). The server sends them — see
 * api/task_reminders.php — and this file mirrors its schedule so the card can
 * say exactly when each reminder goes out. Keep the two in step: every rule
 * here has a twin in PHP and a case in taskReminders.test.ts.
 *
 * A user's value on a task is a list of specs (docs/TASK-NOTIFICATIONS.md C7);
 * a legacy single string ("morning" | "1h" | "1d") reads as one
 * deadline-anchored preset.
 */

export const TASK_EMAIL_REMINDERS: TaskEmailReminder[] = ["morning", "1h", "1d"];
export const TASK_REMINDER_UNITS: TaskReminderUnit[] = ["minutes", "hours", "days", "weeks"];

/** Local time a "morning" reminder goes out, and what a timeless anchor counts from. */
export const TASK_REMINDER_MORNING = "08:00";
/** Largest amount a custom reminder may carry (any unit). */
export const TASK_REMINDER_AMOUNT_MAX = 99;
/** An "after" reminder more than this late is skipped instead of sent. */
export const TASK_REMINDER_AFTER_GRACE_MS = 24 * 60 * 60 * 1000;

type ReminderTask = Pick<Task, "deadline" | "deadlineTime"> & { startDate?: string | null };

const isTime = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

const parseLocal = (date: string | null | undefined, time: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || "");
  if (!m) return null;
  const [h, min] = time.split(":").map(Number);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, min);
};

const addMinutes = (d: Date, minutes: number) => {
  const at = new Date(d.getTime());
  at.setMinutes(at.getMinutes() + minutes);
  return at;
};

const addDays = (d: Date, days: number) => {
  const at = new Date(d.getTime());
  at.setDate(at.getDate() + days);
  return at;
};

/* -------------------------------------------------------------------------- */
/*  Normalisation                                                             */
/* -------------------------------------------------------------------------- */

/** One raw spec cleaned, or null when it is not a valid reminder. */
export const normalizeTaskReminderSpec = (raw: unknown): TaskReminderSpec | null => {
  if (typeof raw === "string") {
    return (TASK_EMAIL_REMINDERS as string[]).includes(raw) ? { kind: raw as TaskEmailReminder, anchor: "deadline" } : null;
  }
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const anchor: TaskReminderAnchor = r.anchor === "start" ? "start" : "deadline";
  if ((TASK_EMAIL_REMINDERS as unknown[]).includes(r.kind)) return { kind: r.kind as TaskEmailReminder, anchor };
  if (r.kind !== "custom") return null;
  const amount = Number(r.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > TASK_REMINDER_AMOUNT_MAX) return null;
  if (!(TASK_REMINDER_UNITS as unknown[]).includes(r.unit)) return null;
  const unit = r.unit as TaskReminderUnit;
  const direction = r.direction === "after" ? "after" : "before";
  const spec: TaskReminderSpec = { kind: "custom", anchor, amount, unit, direction };
  if ((unit === "days" || unit === "weeks") && isTime(r.time)) spec.time = r.time;
  return spec;
};

/** Stable identity of a spec: two specs with the same key are the same reminder. */
export const taskReminderSpecKey = (spec: TaskReminderSpec): string => {
  if (spec.kind !== "custom") return `${spec.kind}@${spec.anchor}`;
  return `custom:${spec.amount}${spec.unit[0]}:${spec.direction}@${spec.anchor}${spec.time ? `@${spec.time}` : ""}`;
};

/** A user's stored value as a clean list of specs, duplicates dropped. */
export const taskReminderSpecs = (value: TaskReminderValue | unknown): TaskReminderSpec[] => {
  const raw = Array.isArray(value) ? value : value == null || value === "" ? [] : [value];
  const seen = new Set<string>();
  const out: TaskReminderSpec[] = [];
  for (const item of raw) {
    const spec = normalizeTaskReminderSpec(item);
    if (!spec) continue;
    const key = taskReminderSpecKey(spec);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(spec);
  }
  return out;
};

/* -------------------------------------------------------------------------- */
/*  Schedule                                                                  */
/* -------------------------------------------------------------------------- */

/** When the task itself is due: its deadline time, or the end of the day. */
export const taskDueAt = (task: Pick<Task, "deadline" | "deadlineTime">): Date | null =>
  parseLocal(task.deadline, isTime(task.deadlineTime) ? task.deadlineTime : "23:59");

/**
 * The anchor a spec counts from. A deadline is due at its time, or 23:59 when
 * it has none. A start date has no time: it counts from 08:00 and is over at
 * the end of its day, exactly like a deadline without a time.
 */
const anchorOf = (task: ReminderTask, anchor: TaskReminderAnchor) => {
  const date = anchor === "start" ? task.startDate || "" : task.deadline;
  const time = anchor === "deadline" && isTime(task.deadlineTime) ? task.deadlineTime : null;
  const end = parseLocal(date, time ?? "23:59");
  const morning = parseLocal(date, TASK_REMINDER_MORNING);
  if (!end || !morning) return null;
  return { date, time, end, morning };
};

export interface TaskReminderSchedule {
  /** When the reminder goes out. */
  at: Date;
  /** After this moment it is no longer sent: the anchor for "before", 24 h late for "after". */
  until: Date;
}

/**
 * When one spec fires on this task, or null when its anchor date is missing.
 *
 * Presets keep the old deadline rules relative to the chosen anchor: "1 hour
 * before" a timeless anchor goes out in the morning; "1 day before" goes out the
 * previous day at the anchor's time, or in the morning; "in the morning" of an
 * anchor timed before 08:00 goes out an hour before it.
 * Custom minutes/hours count from the anchor's time, or 08:00 on a timeless
 * anchor; custom days/weeks go out at `time`, else the anchor's time, else 08:00.
 */
export const taskReminderSpecSchedule = (task: ReminderTask, spec: TaskReminderSpec): TaskReminderSchedule | null => {
  const a = anchorOf(task, spec.anchor);
  if (!a) return null;
  const base = a.time ? a.end : a.morning;
  let at: Date;

  switch (spec.kind) {
    case "1h":
      at = a.time ? addMinutes(a.end, -60) : a.morning;
      break;
    case "1d":
      at = addDays(base, -1);
      break;
    case "morning":
      at = a.end <= a.morning ? addMinutes(a.end, -60) : a.morning;
      break;
    case "custom": {
      const sign = spec.direction === "after" ? 1 : -1;
      if (spec.unit === "minutes" || spec.unit === "hours") {
        at = addMinutes(base, sign * spec.amount * (spec.unit === "hours" ? 60 : 1));
      } else {
        const days = spec.amount * (spec.unit === "weeks" ? 7 : 1);
        const time = spec.time ?? a.time ?? TASK_REMINDER_MORNING;
        const day = parseLocal(a.date, time);
        if (!day) return null;
        at = addDays(day, sign * days);
      }
      if (spec.direction === "after") return { at, until: new Date(at.getTime() + TASK_REMINDER_AFTER_GRACE_MS) };
      break;
    }
    default:
      return null;
  }
  return { at, until: a.end };
};

/**
 * Legacy single-preset schedule against the deadline (what a stored string
 * means). Kept for callers that still think in one preset.
 */
export const taskReminderSendAt = (task: Pick<Task, "deadline" | "deadlineTime">, when: TaskEmailReminder): Date | null =>
  taskReminderSpecSchedule(task, { kind: when, anchor: "deadline" })?.at ?? null;

export type TaskReminderState =
  | { state: "scheduled"; at: Date }
  | { state: "due-now"; at: Date }
  | { state: "missed"; at: Date }
  | { state: "no-date"; anchor: TaskReminderAnchor };

/** What a spec will do from `now`: go out later, go out right away, or not at all. */
export const taskReminderState = (task: ReminderTask, spec: TaskReminderSpec, now: Date = new Date()): TaskReminderState => {
  const s = taskReminderSpecSchedule(task, spec);
  if (!s) return { state: "no-date", anchor: spec.anchor };
  if (now < s.at) return { state: "scheduled", at: s.at };
  if (now < s.until) return { state: "due-now", at: s.at };
  return { state: "missed", at: s.at };
};

/* -------------------------------------------------------------------------- */
/*  Editing                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The task's reminder map with `userName`'s value replaced, or removed when it
 * is null or an empty list. Never touches another user's reminders.
 */
export const withTaskReminder = (
  reminders: Task["emailReminders"],
  userName: string,
  value: TaskReminderValue | null,
): Task["emailReminders"] => {
  const next = { ...(reminders || {}) };
  if (value && (!Array.isArray(value) || value.length > 0)) next[userName] = value;
  else delete next[userName];
  return Object.keys(next).length ? next : undefined;
};

/** `list` with `spec` added, or removed when it is already there. */
export const toggleTaskReminderSpec = (list: TaskReminderSpec[], spec: TaskReminderSpec): TaskReminderSpec[] => {
  const key = taskReminderSpecKey(spec);
  return list.some((s) => taskReminderSpecKey(s) === key)
    ? list.filter((s) => taskReminderSpecKey(s) !== key)
    : [...list, spec];
};

/**
 * The first custom reminder `userName` set on any of `tasks` — the fallback
 * for "last custom reminder" when the browser has none remembered.
 */
export const firstCustomTaskReminder = (
  tasks: ReadonlyArray<Pick<Task, "emailReminders">> | undefined,
  userName: string,
): TaskReminderSpec | null => {
  if (!tasks || !userName) return null;
  for (const task of tasks) {
    const found = taskReminderSpecs(task.emailReminders?.[userName]).find((s) => s.kind === "custom");
    if (found) return found;
  }
  return null;
};

/** localStorage key under which the card remembers a user's last custom reminder. */
export const lastCustomReminderStorageKey = (userName: string) => `ccrm.lastCustomReminder.${userName}`;

/**
 * Whether Settings → Email Server has an outgoing mail server the reminders can
 * be sent through. Mirrors ccrm_system_mail_configured() in
 * api/mail_broker.php, which api/task_reminders.php uses to skip every
 * reminder when this is false.
 * Secrets arrive masked, which still counts as filled in.
 */
export const isSystemMailConfigured = (config: Record<string, any> | null | undefined): boolean => {
  if (!config) return false;
  const provider = config.emailProvider ?? config.provider ?? "smtp";
  if (provider === "exchange") {
    return String(config.exchMailbox ?? "") !== "" && String(config.exchPassword ?? "") !== "";
  }
  return String(config.smtpHost ?? "") !== "" && Number(config.smtpPort ?? 0) > 0;
};
