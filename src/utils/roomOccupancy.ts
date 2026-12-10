// What is happening in a meeting room right now: the meeting in progress (back-to-back
// bookings count as one busy stretch), the next one, how long the room stays free and the
// longest booking that could start now. Shared by the header occupancy widget, its panel
// and the dashboard widget. Pure: no React, no fetch.
import {
  atLocalMinute,
  floorToStep,
  hasMaxLimit,
  isWeekend,
  startOfLocalDay,
  type BookingInterval,
  type RoomBookingRules,
} from "./roomBooking.ts";

export type RoomNowState = "busy" | "free" | "closed";

export interface RoomNow<B extends BookingInterval> {
  state: RoomNowState;
  /** The booking in progress (state "busy"). */
  current: B | null;
  /** When the busy stretch that includes `current` ends. */
  busyUntil: number | null;
  /** The next booking that starts later today. */
  next: B | null;
  /** State "free": until when (next booking or closing time). */
  freeUntil: number | null;
  /** State "free": the step-aligned start of a booking made now. */
  startNow: number | null;
  /** State "free": the longest booking, in minutes, that can start at `startNow`. */
  bookableMinutes: number;
}

export function roomNow<B extends BookingInterval>(
  bookings: readonly B[],
  rules: RoomBookingRules,
  maxMinutes: number | null | undefined,
  now: number,
): RoomNow<B> {
  const day = startOfLocalDay(now);
  const open = atLocalMinute(day, rules.openMinute);
  const close = atLocalMinute(day, rules.closeMinute);
  const sorted = [...bookings].filter((b) => b.end > day && b.start < day + 2 * 86400000).sort((a, b) => a.start - b.start);

  const current = sorted.find((b) => b.start <= now && b.end > now) ?? null;
  let busyUntil: number | null = null;
  if (current) {
    busyUntil = current.end;
    for (const b of sorted) if (b.start <= busyUntil && b.end > busyUntil) busyUntil = b.end;
  }
  const after = busyUntil ?? now;
  const next = sorted.find((b) => b.start >= after && b !== current && b.start < close) ?? null;
  const base = { current, busyUntil, next, freeUntil: null, startNow: null, bookableMinutes: 0 };

  if (current) return { ...base, state: "busy" };
  const closedDay = !rules.allowWeekends && isWeekend(now);
  if (closedDay || now < open || now >= close) return { ...base, state: "closed" };

  const freeUntil = Math.min(next ? next.start : close, close);
  const step = Math.max(1, rules.stepMinutes);
  // The current step is bookable, but never back into a booking that just ended.
  const lastEnd = sorted.reduce((m, b) => (b.end <= now && b.end > m ? b.end : m), open);
  const startNow = Math.max(open, lastEnd, floorToStep(now, step));
  let minutes = Math.floor((freeUntil - startNow) / 60000);
  if (hasMaxLimit(maxMinutes)) minutes = Math.min(minutes, maxMinutes);
  minutes = Math.max(0, minutes - (minutes % step));
  return { ...base, state: "free", freeUntil, startNow, bookableMinutes: minutes };
}

/** How many of the given rooms are free right now. */
export const countFree = (states: ReadonlyArray<{ state: RoomNowState }>): number =>
  states.filter((s) => s.state === "free").length;
