import { Play, Square } from "lucide-react";
import type { Task } from "../../../types";
import { useTimeTracking, useTimeTrackingClock } from "../../../hooks/useTimeTracking";
import { formatDuration } from "../../../utils/timeTracking.ts";
import { computeLiveTaskTime } from "../../../utils/taskTimeRollup.ts";
import { ClockDigits } from "../../timeTracking/ClockDigits";

/**
 * The "Time" cell of the task detail's properties strip: one control that starts the viewer's
 * timer on this task (or stops it), with the rolled-up time tracked across this task and its
 * subtasks/prerequisites/On-Done chain. Stays enabled even when the task is locked.
 */
export function TaskTimerCell({ task, className = "" }: { task: Task; className?: string }) {
  const tt = useTimeTracking();
  const { nowMs } = useTimeTrackingClock();
  if (!tt.enabled || !tt.viewer.canEdit) return null;
  const t = tt.t;
  const runningEntry = tt.running.find((e) => e.taskId === task.id) ?? null;
  const summary = computeLiveTaskTime(task, tt.totals, tt.running, nowMs);
  const tracked = summary.totalSeconds;
  const estimate = summary.effectiveEstimateSec;

  const onClick = async (anchor: Element) => {
    if (runningEntry) {
      await tt.stop(runningEntry.id);
      return;
    }
    await tt.start({ taskId: task.id, description: null, note: null, originType: "task", originId: task.id }, { anchor });
  };

  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      <div className="flex min-h-4.5 items-center justify-between gap-2">
        <span className="type-overline text-gray-500">{t("Time", "Čas", "Idő")}</span>
        <span className="type-meta font-semibold text-gray-500">
          {estimate ? t(`of ${formatDuration(estimate)}`, `z ${formatDuration(estimate)}`, `/ ${formatDuration(estimate)}`) : t("no estimate", "bez odhadu", "nincs becslés")}
        </span>
      </div>
      <button
        type="button"
        data-testid="task-detail-timer"
        aria-label={runningEntry ? t("Stop timer", "Zastaviť časovač", "Időzítő leállítása") : t("Start timer", "Spustiť časovač", "Időzítő indítása")}
        onClick={(e) => void onClick(e.currentTarget)}
        className={`flex h-9 w-full items-center gap-2 rounded-md border px-3 text-left text-ui font-medium shadow-2xs transition-all active:scale-[0.99] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring ${
          runningEntry ? "border-rose-200 bg-rose-50 hover:bg-rose-100/70" : "border-gray-200 bg-white hover:bg-gray-50"
        }`}
      >
        <span
          aria-hidden="true"
          className={`grid size-5.5 shrink-0 place-items-center rounded-full text-white shadow-xs ${runningEntry ? "bg-rose-600" : "bg-entity-solid"}`}
        >
          {runningEntry ? <Square className="size-2.5 fill-current" /> : <Play className="size-2.5 fill-current" />}
        </span>
        <span className="font-bold tabular-nums text-gray-900">
          <ClockDigits value={formatDuration(tracked)} />
        </span>
        <span className={`min-w-0 flex-1 truncate text-right ${runningEntry ? "text-rose-700" : "text-gray-500"}`}>
          {runningEntry ? t("Stop", "Zastaviť", "Leállítás") : t("Start", "Spustiť", "Indítás")}
        </span>
      </button>
    </div>
  );
}
