/**
 * How an overdue, unfinished task looks in the task calendars (My calendar and
 * Global tasks: month grid, week grid, day view). The marker is a solid rose
 * pill; `animate-overdue-pulse` (src/index.css) flashes it twice at the start of
 * every minute and then stays still, so it draws the eye without blinking all
 * the time. One CSS animation per pill, no timers. Reduced motion and print get
 * the static marker only.
 */
export const OVERDUE_PULSE_CLASS =
  "animate-overdue-pulse motion-reduce:animate-none print:animate-none";

/** Month and week grid pill of an overdue task (replaces the priority colours). */
export const OVERDUE_PILL_CLASS = `bg-rose-600 text-white border-rose-700 ${OVERDUE_PULSE_CLASS}`;

/** Time label next to an overdue task in the day view. */
export const OVERDUE_DAY_TIME_CLASS = `rounded px-1 py-0.5 bg-rose-600 text-white ${OVERDUE_PULSE_CLASS}`;

/** Task card wrapper of an overdue task in the day view. */
export const OVERDUE_DAY_CARD_CLASS = "rounded-md border-l-4 border-rose-600 overflow-hidden";
