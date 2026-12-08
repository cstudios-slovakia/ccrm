// Pure scheduling logic for the Meeting rooms module ("Zasadačky").
//
// Every time here is a JS Date / epoch ms. Wall-clock rules (bookable hours,
// weekends, recurrence on "every Monday at 11:00") are evaluated in the
// runtime's local time zone, which in the browser is the user's. The server
// repeats the same checks in public/api/rooms_lib.php against the company's
// time zone; keep the two in step (docs/MEETING-ROOMS.md lists the rules).

export type RoomBookingRules = {
  /** Minutes after local midnight when booking opens (default 8:00). */
  openMinute: number;
  /** Minutes after local midnight when booking closes (default 18:00). */
  closeMinute: number;
  /** Granularity of start times and durations in the UI, in minutes. */
  stepMinutes: number;
  /** How many days ahead the first occurrence may start (0 = today only). */
  maxDaysAhead: number;
  allowWeekends: boolean;
};

export const DEFAULT_ROOM_BOOKING_RULES: RoomBookingRules = {
  openMinute: 8 * 60,
  closeMinute: 18 * 60,
  stepMinutes: 30,
  maxDaysAhead: 30,
  allowWeekends: false,
};

/** Hard cap on how many occurrences one recurring booking may create. */
export const MAX_SERIES_OCCURRENCES = 200;
/** A series may not run further than this many days past its first occurrence. */
export const MAX_SERIES_SPAN_DAYS = 366;

export type BookingInterval = { start: number; end: number };

export type BookingLike = BookingInterval & {
  id?: string;
  roomId: string;
};

export type RoomLike = {
  id: string;
  active: boolean;
  /** 0 or null = no limit. */
  maxMinutes: number | null;
};

/** Error codes shared with the server (public/api/rooms.php returns the same strings). */
export type BookingErrorCode =
  | "invalid_range"
  | "in_past"
  | "too_long"
  | "outside_hours"
  | "weekend"
  | "too_far_ahead"
  | "room_inactive"
  | "conflict";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const toMs = (value: Date | number | string): number =>
  value instanceof Date ? value.getTime() : typeof value === "number" ? value : new Date(value).getTime();

/** Half-open intervals: a booking ending at 10:00 does not collide with one starting at 10:00. */
export function intervalsOverlap(a: BookingInterval, b: BookingInterval): boolean {
  return a.start < b.end && b.start < a.end;
}

export function findConflict<T extends BookingLike>(
  bookings: readonly T[],
  roomId: string,
  interval: BookingInterval,
  ignoreIds: readonly string[] = []
): T | null {
  for (const b of bookings) {
    if (b.roomId !== roomId) continue;
    if (b.id && ignoreIds.includes(b.id)) continue;
    if (intervalsOverlap(b, interval)) return b;
  }
  return null;
}

export function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** The same local calendar day shifted by `days`, DST-safe (never adds 24 h blindly). */
export function addLocalDays(ms: number, days: number): number {
  const d = new Date(ms);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/** Local wall-clock instant on the day of `dayMs` at `minute` after midnight. */
export function atLocalMinute(dayMs: number, minute: number): number {
  const d = new Date(startOfLocalDay(dayMs));
  d.setHours(Math.floor(minute / 60), minute % 60, 0, 0);
  return d.getTime();
}

export function localMinuteOfDay(ms: number): number {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
}

/** ISO weekday, Monday = 1 … Sunday = 7. */
export function isoWeekday(ms: number): number {
  const day = new Date(ms).getDay();
  return day === 0 ? 7 : day;
}

export const isWeekend = (ms: number): boolean => isoWeekday(ms) >= 6;

/** Whole local calendar days from `fromMs`'s day to `toMs`'s day. */
export function localDayDiff(fromMs: number, toMsValue: number): number {
  return Math.round((startOfLocalDay(toMsValue) - startOfLocalDay(fromMs)) / DAY);
}

export function floorToStep(ms: number, stepMinutes: number): number {
  const minute = localMinuteOfDay(ms);
  return atLocalMinute(ms, minute - (minute % Math.max(1, stepMinutes)));
}

export const hasMaxLimit = (maxMinutes: number | null | undefined): maxMinutes is number =>
  typeof maxMinutes === "number" && maxMinutes > 0;

/** The duration chips the dialog offers: never longer than the room allows or the bookable window. */
export function durationOptions(
  maxMinutes: number | null | undefined,
  rules: RoomBookingRules = DEFAULT_ROOM_BOOKING_RULES
): number[] {
  const window = rules.closeMinute - rules.openMinute;
  const base = [30, 60, 90, 120, 180, 240, 480, 720, 1440];
  if (rules.stepMinutes < 30) base.unshift(rules.stepMinutes);
  // A custom maximum (say 2 h 30 min) is offered as its own chip, so the room's limit is bookable.
  if (hasMaxLimit(maxMinutes) && !base.includes(maxMinutes)) base.push(maxMinutes);
  base.sort((a, b) => a - b);
  return base.filter(
    (m) =>
      m >= rules.stepMinutes &&
      m % rules.stepMinutes === 0 &&
      m <= window &&
      (!hasMaxLimit(maxMinutes) || m <= maxMinutes)
  );
}

export type ValidateInput = {
  interval: BookingInterval;
  room: RoomLike;
  rules: RoomBookingRules;
  now: number;
  /**
   * Set when editing: the stored start. An already running reservation may
   * keep its past start (only its end or title changes).
   */
  existingStart?: number;
  /** Series occurrences after the first may run past the look-ahead window. */
  skipLookAhead?: boolean;
};

/** First rule a booking breaks, in the order the UI explains them; null when it is fine. */
export function validateBooking(input: ValidateInput): BookingErrorCode | null {
  const { interval, room, rules, now } = input;
  const { start, end } = interval;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return "invalid_range";
  if (!room.active) return "room_inactive";
  const keepsRunningStart = input.existingStart !== undefined && input.existingStart === start;
  if (!keepsRunningStart && start < floorToStep(now, rules.stepMinutes)) return "in_past";
  if (end <= now) return "in_past";
  if (hasMaxLimit(room.maxMinutes) && end - start > room.maxMinutes * MINUTE) return "too_long";
  if (!rules.allowWeekends && isWeekend(start)) return "weekend";
  if (localDayDiff(start, end - 1) !== 0) return "outside_hours";
  const startMinute = localMinuteOfDay(start);
  const endMinute = startMinute + Math.round((end - start) / MINUTE);
  if (startMinute < rules.openMinute || endMinute > rules.closeMinute) return "outside_hours";
  if (!input.skipLookAhead && localDayDiff(now, start) > rules.maxDaysAhead) return "too_far_ahead";
  return null;
}

/** Candidate start times of a day, every `stepMinutes` within the bookable window. */
export function dayStartTimes(dayMs: number, rules: RoomBookingRules): number[] {
  const out: number[] = [];
  for (let m = rules.openMinute; m < rules.closeMinute; m += Math.max(1, rules.stepMinutes)) {
    out.push(atLocalMinute(dayMs, m));
  }
  return out;
}

export function bookingsOnDay<T extends BookingInterval>(bookings: readonly T[], dayMs: number): T[] {
  const from = startOfLocalDay(dayMs);
  const to = addLocalDays(from, 1);
  return bookings.filter((b) => b.start < to && b.end > from);
}

/** Starts on `dayMs` where a booking of `durationMinutes` fits: inside hours, not past, not busy. */
export function freeStartTimes(
  dayMs: number,
  durationMinutes: number,
  busy: readonly BookingInterval[],
  rules: RoomBookingRules,
  now: number
): number[] {
  const earliest = floorToStep(now, rules.stepMinutes);
  return dayStartTimes(dayMs, rules).filter((s) => {
    const e = s + durationMinutes * MINUTE;
    if (s < earliest) return false;
    if (localMinuteOfDay(s) + durationMinutes > rules.closeMinute) return false;
    return !busy.some((b) => intervalsOverlap(b, { start: s, end: e }));
  });
}

/** The first free start at or after `fromMs` on the same day, or else the first one earlier that day. */
export function nextFreeStart(
  fromMs: number,
  durationMinutes: number,
  busy: readonly BookingInterval[],
  rules: RoomBookingRules,
  now: number
): number | null {
  const free = freeStartTimes(fromMs, durationMinutes, busy, rules, now);
  return free.find((s) => s >= fromMs) ?? free[0] ?? null;
}

export type DayAvailability = "free" | "partial" | "full" | "closed";

/**
 * How booked a day is for one room, for the month pop-over dots.
 * "closed": past, weekend when weekends are off, or beyond the look-ahead window.
 * "full": no free slot of one step is left.
 */
export function dayAvailability(
  dayMs: number,
  roomBookings: readonly BookingInterval[],
  rules: RoomBookingRules,
  now: number
): DayAvailability {
  const diff = localDayDiff(now, dayMs);
  if (diff < 0 || diff > rules.maxDaysAhead) return "closed";
  if (!rules.allowWeekends && isWeekend(dayMs)) return "closed";
  const free = freeStartTimes(dayMs, rules.stepMinutes, bookingsOnDay(roomBookings, dayMs), rules, now);
  if (free.length === 0) return "full";
  const windowStart = Math.max(atLocalMinute(dayMs, rules.openMinute), floorToStep(now, rules.stepMinutes));
  const windowEnd = atLocalMinute(dayMs, rules.closeMinute);
  const totalSlots = Math.max(0, Math.ceil((windowEnd - windowStart) / (rules.stepMinutes * MINUTE)));
  return free.length >= totalSlots ? "free" : "partial";
}

/** Share of bookable time taken (0..1) across the given days, for the "occupancy this week" tile. */
export function occupancyRatio(
  days: readonly number[],
  roomCount: number,
  bookings: readonly BookingInterval[],
  rules: RoomBookingRules
): number {
  if (roomCount <= 0) return 0;
  let capacity = 0;
  let taken = 0;
  for (const day of days) {
    if (!rules.allowWeekends && isWeekend(day)) continue;
    const open = atLocalMinute(day, rules.openMinute);
    const close = atLocalMinute(day, rules.closeMinute);
    capacity += (close - open) * roomCount;
    for (const b of bookings) {
      const s = Math.max(b.start, open);
      const e = Math.min(b.end, close);
      if (e > s) taken += e - s;
    }
  }
  return capacity > 0 ? Math.min(1, taken / capacity) : 0;
}

/** occupancyRatio over rooms that each keep their own hours and weekend rule. */
export function roomsOccupancyRatio(
  days: readonly number[],
  rooms: ReadonlyArray<{ rules: RoomBookingRules; bookings: readonly BookingInterval[] }>
): number {
  let capacity = 0;
  let taken = 0;
  for (const room of rooms) {
    for (const day of days) {
      if (!room.rules.allowWeekends && isWeekend(day)) continue;
      const open = atLocalMinute(day, room.rules.openMinute);
      const close = atLocalMinute(day, room.rules.closeMinute);
      capacity += close - open;
      for (const b of room.bookings) {
        const s = Math.max(b.start, open);
        const e = Math.min(b.end, close);
        if (e > s) taken += e - s;
      }
    }
  }
  return capacity > 0 ? Math.min(1, taken / capacity) : 0;
}

// ── Recurrence ───────────────────────────────────────────────────────────────

export type RecurrenceFreq = "daily" | "weekly" | "biweekly" | "monthly";

export type RecurrenceRule = {
  freq: RecurrenceFreq;
  /** ISO weekdays (1 = Monday) for weekly / biweekly; defaults to the first occurrence's weekday. */
  weekdays?: number[];
  /** Last day (local, YYYY-MM-DD, inclusive) … */
  until?: string | null;
  /** … or the total number of occurrences, the first one included. */
  count?: number | null;
};

export function parseLocalDate(ymd: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || "");
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

export function formatLocalDate(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Every occurrence of a recurring booking, the first one included, keeping the
 * local wall-clock time across DST changes. Weekend days are skipped when the
 * rules forbid weekends (daily skips them; weekly simply never picks them).
 */
export function expandRecurrence(
  first: BookingInterval,
  rule: RecurrenceRule | null | undefined,
  options: { allowWeekends: boolean; maxOccurrences?: number; maxSpanDays?: number } = { allowWeekends: false }
): BookingInterval[] {
  const durationMs = first.end - first.start;
  if (!rule) return [{ ...first }];
  const cap = Math.min(options.maxOccurrences ?? MAX_SERIES_OCCURRENCES, MAX_SERIES_OCCURRENCES);
  const count = rule.count && rule.count > 0 ? Math.min(rule.count, cap) : cap;
  const spanEnd = addLocalDays(startOfLocalDay(first.start), options.maxSpanDays ?? MAX_SERIES_SPAN_DAYS);
  const untilDay = rule.until ? parseLocalDate(rule.until) : null;
  const lastDay = untilDay !== null ? Math.min(untilDay, spanEnd) : spanEnd;
  if (!rule.count && untilDay === null) return [{ ...first }];
  const minuteOfDay = localMinuteOfDay(first.start);
  const firstDay = startOfLocalDay(first.start);
  const at = (day: number) => {
    const start = atLocalMinute(day, minuteOfDay);
    return { start, end: start + durationMs };
  };

  const out: BookingInterval[] = [{ ...first }];
  const push = (day: number): boolean => {
    if (day <= firstDay) return true;
    if (day > lastDay || out.length >= count) return false;
    if (!options.allowWeekends && isWeekend(day)) return true;
    out.push(at(day));
    return out.length < count;
  };

  if (rule.freq === "daily") {
    for (let i = 1, day = addLocalDays(firstDay, 1); day <= lastDay; i++, day = addLocalDays(firstDay, i)) {
      if (!push(day)) break;
    }
  } else if (rule.freq === "weekly" || rule.freq === "biweekly") {
    const interval = rule.freq === "biweekly" ? 2 : 1;
    const wanted = (rule.weekdays && rule.weekdays.length ? rule.weekdays : [isoWeekday(first.start)])
      .filter((w) => w >= 1 && w <= 7)
      .sort((a, b) => a - b);
    const weekStart = addLocalDays(firstDay, 1 - isoWeekday(firstDay));
    outer: for (let week = 0; ; week += interval) {
      const monday = addLocalDays(weekStart, week * 7);
      if (monday > lastDay) break;
      for (const w of wanted) {
        const day = addLocalDays(monday, w - 1);
        if (day <= firstDay) continue;
        if (!push(day)) break outer;
      }
    }
  } else if (rule.freq === "monthly") {
    const base = new Date(firstDay);
    const dom = base.getDate();
    for (let i = 1; i < 1000; i++) {
      const d = new Date(base.getFullYear(), base.getMonth() + i, 1);
      const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      if (dom > daysInMonth) continue; // 31st: skip months without one
      d.setDate(dom);
      if (d.getTime() > lastDay) break;
      if (!push(d.getTime())) break;
    }
  }
  return out;
}

export type SeriesScope = "one" | "following" | "all";

/** Which series members an edit or cancel touches, given the chosen scope. */
export function seriesMembers<T extends BookingInterval & { id: string }>(
  series: readonly T[],
  target: T,
  scope: SeriesScope
): T[] {
  if (scope === "one") return series.filter((b) => b.id === target.id);
  if (scope === "following") return series.filter((b) => b.start >= target.start);
  return [...series];
}
