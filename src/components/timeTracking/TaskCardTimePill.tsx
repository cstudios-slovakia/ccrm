import { Clock } from "lucide-react";
import type { Task } from "../../types";
import { useTimeTracking, useTimeTrackingClock } from "../../hooks/useTimeTracking";
import { formatDuration } from "../../utils/timeTracking.ts";
import { computeLiveTaskTime, hasRunningTaskOrRelatedTimer } from "../../utils/taskTimeRollup.ts";
import { ClockDigits } from "./ClockDigits";

function buildTooltip(
  t: (en: string, sk: string, hu: string) => string,
  summary: ReturnType<typeof computeLiveTaskTime>,
): string {
  if (!summary.hasRelatedTime) {
    return `${t("Tracked", "Sledované", "Rögzített")}: ${formatDuration(summary.totalSeconds)}`;
  }
  const parts = [`${t("Direct", "Priamo", "Közvetlen")}: ${formatDuration(summary.directSeconds)}`];
  if (summary.subtasksSeconds > 0) parts.push(`${t("Subtasks", "Podúlohy", "Alfeladatok")}: ${formatDuration(summary.subtasksSeconds)}`);
  if (summary.prerequisitesSeconds > 0) parts.push(`${t("Prerequisites", "Predpoklady", "Előfeltételek")}: ${formatDuration(summary.prerequisitesSeconds)}`);
  if (summary.followupsSeconds > 0) parts.push(`${t("On-Done", "Po dokončení", "Kész után")}: ${formatDuration(summary.followupsSeconds)}`);
  return parts.join(" · ");
}

function LiveRunningTimePill({ task }: { task: Pick<Task, "id" | "estimateMinutes"> }) {
  const tt = useTimeTracking();
  const { nowMs } = useTimeTrackingClock();
  const summary = computeLiveTaskTime(task, tt.totals, tt.running, nowMs);
  return (
    <span
      data-testid={`task-time-pill-${task.id}`}
      title={buildTooltip(tt.t, summary)}
      className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 font-semibold tabular-nums text-rose-700"
    >
      <Clock className="size-3 shrink-0" />
      <ClockDigits value={formatDuration(summary.totalSeconds)} />
    </span>
  );
}

/**
 * Compact rolled-up tracked-time pill for advanced task list cards.
 * Subscribes to the 1 Hz clock only while a timer is actually running on the
 * task or one of its visible related tasks.
 */
export function TaskCardTimePill({ task }: { task: Pick<Task, "id" | "estimateMinutes"> }) {
  const tt = useTimeTracking();
  if (!tt.enabled) return null;
  const isRunning = hasRunningTaskOrRelatedTimer(task.id, tt.totals, tt.running);
  if (isRunning) {
    return <LiveRunningTimePill task={task} />;
  }
  const summary = computeLiveTaskTime(task, tt.totals, [], 0);
  if (summary.totalSeconds <= 0) return null;
  return (
    <span
      data-testid={`task-time-pill-${task.id}`}
      title={buildTooltip(tt.t, summary)}
      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-semibold tabular-nums text-slate-700"
    >
      <Clock className="size-3 shrink-0 text-slate-500" />
      <span>{formatDuration(summary.totalSeconds)}</span>
    </span>
  );
}
