/**
 * How late a task was completed, and how to say it. A task is on time when it was finished by its deadline;
 * a deadline without a time runs to 23:59. All strings are local `YYYY-MM-DD` / `HH:MM` as the tasks store them.
 */

const MINUTE = 60_000;

/** Minutes between the deadline and the completion, or null when the task was on time (or never completed). */
export function minutesLate(
  deadline: string | undefined | null,
  completedAt: string | undefined | null,
  deadlineTime?: string | null,
): number | null {
  if (!deadline || !completedAt) return null;
  const [completedDate, completedTime = "00:00"] = completedAt.split(" ");
  const limit = deadlineTime || "23:59";
  const late =
    (new Date(`${completedDate}T${completedTime.slice(0, 5)}:00`).getTime() -
      new Date(`${deadline}T${limit.slice(0, 5)}:00`).getTime()) /
    MINUTE;
  return Number.isFinite(late) && late > 0 ? Math.max(1, Math.round(late)) : null;
}

/** "13 min", "5 h" or "2 d": the largest whole unit, never rounded up into a day that did not pass. */
export function formatLateness(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / (24 * 60))} d`;
}
