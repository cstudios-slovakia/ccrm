// Date arithmetic for the range-picker calendar (RangeCalendar.tsx), kept pure so it can be tested.

/** The month `delta` months away. Works on year/month only, so 31 January + 1 is February, not March. */
export const shiftMonth = (year: number, month: number, delta: number): { year: number; month: number } => {
  const total = year * 12 + month + delta;
  return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 };
};

/**
 * The month a range calendar opens on: where the chosen range starts (or ends, when only the end is
 * set), so a range in October is not hidden behind the current month; the current month with no range.
 */
export const initialRangeView = (
  start: Date | null,
  end: Date | null,
  now: Date = new Date(),
): { year: number; month: number } => {
  const base = start ?? end ?? now;
  return { year: base.getFullYear(), month: base.getMonth() };
};

/** Week rows a Monday-first month grid needs: 4 to 6. */
export const calendarRowCount = (year: number, month: number): number => {
  const padding = (new Date(year, month, 1).getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  return Math.ceil((padding + days) / 7);
};

/** ISO 8601 week number of a date (weeks start on Monday; week 1 holds the first Thursday). */
export const isoWeekNumber = (date: Date): number => {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart) / 86400000 + 1) / 7);
};
