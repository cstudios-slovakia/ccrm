/**
 * Moving the start of a RUNNING timer by hand ("I forgot to press start").
 *
 * The server (`ccrm_tt_check_running_start`) enforces the same window: the new start may go earlier
 * or later, never into the future and never more than 24 hours back. Every place that edits a running
 * timer's start asks this file first, so the message appears before the request, not after it.
 */

/** The longest a running timer's start may lie back (the server's window). */
export const MAX_RUNNING_START_BACK_MS = 24 * 60 * 60 * 1000;

/** A clock a little ahead of the server is clamped to "now" by the server; the form allows the same. */
const FUTURE_SLACK_MS = 60 * 1000;

export type RunningStartProblem = "bad_time" | "start_in_future" | "start_too_old";

/** Why `startMs` cannot be the start of a timer running at `nowMs`, or null when it can. */
export const runningStartProblem = (startMs: number, nowMs: number): RunningStartProblem | null => {
  if (!Number.isFinite(startMs)) return "bad_time";
  if (startMs - nowMs > FUTURE_SLACK_MS) return "start_in_future";
  if (nowMs - startMs > MAX_RUNNING_START_BACK_MS) return "start_too_old";
  return null;
};

/** The instant for a local date ("YYYY-MM-DD") and time ("HH:MM" or "HH:MM:SS"); NaN when either is missing or malformed. */
export const localInstantMs = (date: string, time: string): number => {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const h = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(time);
  if (!d || !h) return NaN;
  return new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(h[1]), Number(h[2]), Number(h[3] ?? 0), 0).getTime();
};

/** A start moved earlier by `minutes` (the quick "-15 min" buttons); never later than `nowMs`. */
export const shiftedStartMs = (startMs: number, minutes: number, nowMs: number): number => Math.min(nowMs, startMs - minutes * 60_000);

/** The start the form would save: unchanged to the second (the picker's precision) means "no change". */
export const startChanged = (originalIso: string | null, nextMs: number): boolean => {
  const original = originalIso ? Date.parse(originalIso) : NaN;
  if (!Number.isFinite(original)) return Number.isFinite(nextMs);
  return Math.floor(original / 1000) !== Math.floor(nextMs / 1000);
};
