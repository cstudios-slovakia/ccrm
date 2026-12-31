import type { Task } from "../types";
import { elapsedSeconds, type TimeEntry } from "./timeTracking.ts";
import type { TaskTimeRollup, TimeTotals } from "./timeTrackingApi.ts";

export interface LiveTaskTimeSummary {
  /** Grand total (direct + subtasks + prerequisites + followups, including live running timers). */
  totalSeconds: number;
  directSeconds: number;
  subtasksSeconds: number;
  prerequisitesSeconds: number;
  followupsSeconds: number;
  /** Seconds contributed by currently running timers on the task itself. */
  runningDirectSeconds: number;
  /** Seconds contributed by currently running timers on related subtasks/prerequisites/followups. */
  runningRelatedSeconds: number;
  /** True when any timer is running on this task or any visible related task. */
  hasRunning: boolean;
  /** True when there is any time (closed or running) on subtasks, prerequisites, or followups. */
  hasRelatedTime: boolean;
  /** True when this task has a rollup entry (subtasks, prerequisites, or spawned followups exist). */
  hasRollup: boolean;
  /** Own estimate in seconds, or null if not set. */
  ownEstimateSec: number | null;
  /** Sum of related tasks' estimates in seconds (0 if none). */
  relatedEstimateSec: number;
  /** Own estimate when set, else fallback sum of related estimates when > 0, else null. */
  effectiveEstimateSec: number | null;
  /** True when `effectiveEstimateSec` came from related tasks because the parent has no own estimate. */
  estimateFromRelated: boolean;
  /** All unique task IDs included in this rollup (direct + visible related). */
  allTaskIds: string[];
}

export function getRollupRelatedIds(
  taskId: string,
  totals: Pick<TimeTotals, "taskRollups">,
): { subtasks: Set<string>; prerequisites: Set<string>; followups: Set<string> } {
  const rollup: TaskTimeRollup | undefined = totals.taskRollups?.[taskId];
  return {
    subtasks: new Set((rollup?.relatedTaskIds?.subtasks ?? []).filter((id) => id && id !== taskId)),
    prerequisites: new Set((rollup?.relatedTaskIds?.prerequisites ?? []).filter((id) => id && id !== taskId)),
    followups: new Set((rollup?.relatedTaskIds?.followups ?? []).filter((id) => id && id !== taskId)),
  };
}

/**
 * Checks whether any running timer belongs to `taskId` or any visible related task
 * without needing `nowMs` (safe outside ClockCtx leaf components).
 */
export function hasRunningTaskOrRelatedTimer(
  taskId: string,
  totals: Pick<TimeTotals, "taskRollups">,
  running: readonly Pick<TimeEntry, "taskId">[],
): boolean {
  if (running.length === 0) return false;
  const rel = getRollupRelatedIds(taskId, totals);
  for (const e of running) {
    if (!e.taskId) continue;
    if (
      e.taskId === taskId ||
      rel.subtasks.has(e.taskId) ||
      rel.prerequisites.has(e.taskId) ||
      rel.followups.has(e.taskId)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Combines closed server totals (with rolled-up subtask/prerequisite/On-Done buckets)
 * and live running timers into one consistent summary used by cards, drawers, and detail views.
 */
export function computeLiveTaskTime(
  task: Pick<Task, "id" | "estimateMinutes">,
  totals: Pick<TimeTotals, "byTask" | "taskRollups">,
  running: readonly Pick<TimeEntry, "taskId" | "startAt">[],
  nowMs: number,
): LiveTaskTimeSummary {
  const rollup = totals.taskRollups?.[task.id];
  const rel = getRollupRelatedIds(task.id, totals);

  let directSeconds = rollup ? rollup.directSeconds : (totals.byTask[task.id] ?? 0);
  let subtasksSeconds = rollup ? rollup.subtasksSeconds : 0;
  let prerequisitesSeconds = rollup ? rollup.prerequisitesSeconds : 0;
  let followupsSeconds = rollup ? rollup.followupsSeconds : 0;

  let runningDirectSeconds = 0;
  let runningRelatedSeconds = 0;
  let hasRunning = false;

  for (const e of running) {
    if (!e.taskId) continue;
    const isDirect = e.taskId === task.id;
    const isSub = !isDirect && rel.subtasks.has(e.taskId);
    const isPre = !isDirect && !isSub && rel.prerequisites.has(e.taskId);
    const isFol = !isDirect && !isSub && !isPre && rel.followups.has(e.taskId);
    if (!isDirect && !isSub && !isPre && !isFol) continue;

    hasRunning = true;
    const sec = nowMs > 0 ? elapsedSeconds(e.startAt, nowMs) : 0;
    if (isDirect) {
      directSeconds += sec;
      runningDirectSeconds += sec;
    } else if (isSub) {
      subtasksSeconds += sec;
      runningRelatedSeconds += sec;
    } else if (isPre) {
      prerequisitesSeconds += sec;
      runningRelatedSeconds += sec;
    } else {
      followupsSeconds += sec;
      runningRelatedSeconds += sec;
    }
  }

  const ownEstimateSec =
    task.estimateMinutes && task.estimateMinutes > 0 ? Math.round(task.estimateMinutes * 60) : null;
  const relatedEstimateSec =
    rollup && rollup.relatedEstimateMinutes > 0 ? Math.round(rollup.relatedEstimateMinutes * 60) : 0;
  const estimateFromRelated = ownEstimateSec === null && relatedEstimateSec > 0;
  const effectiveEstimateSec = ownEstimateSec ?? (relatedEstimateSec > 0 ? relatedEstimateSec : null);

  const totalSeconds = directSeconds + subtasksSeconds + prerequisitesSeconds + followupsSeconds;
  const hasRelatedTime = subtasksSeconds > 0 || prerequisitesSeconds > 0 || followupsSeconds > 0;
  const allTaskIds = [task.id, ...rel.subtasks, ...rel.prerequisites, ...rel.followups];

  return {
    totalSeconds,
    directSeconds,
    subtasksSeconds,
    prerequisitesSeconds,
    followupsSeconds,
    runningDirectSeconds,
    runningRelatedSeconds,
    hasRunning,
    hasRelatedTime,
    hasRollup: Boolean(rollup),
    ownEstimateSec,
    relatedEstimateSec,
    effectiveEstimateSec,
    estimateFromRelated,
    allTaskIds,
  };
}
