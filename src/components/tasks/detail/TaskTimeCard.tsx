import React from "react";
import type { Task, UserProfile } from "../../../types";
import type { Translate } from "../../../utils/taskLabels";
import { entityAccentStyle } from "../../../utils/entityAccent";
import { useTimeTracking } from "../../../hooks/useTimeTracking";
import { useRecentProjects } from "../../../hooks/useRecentProjects";
import { TaskAddTimeLink } from "../../timeTracking/TaskTimeControls";
import { TaskTimeBreakdown } from "../../timeTracking/TaskTimeBreakdown";
import { TaskTimeTiles } from "../../timeTracking/TaskTimeTiles";
import { TimerBar } from "../../timeTracking/TimerBar";
import type { TimeDeps } from "../../timeTracking/shared";

/**
 * The task page's Time tracking card in two parts: the overview (Tracked, and the Estimate edited in
 * place) with the per-person breakdown, then the timer bar bound to this task, its project
 * pre-selected from the task. Without time tracking only the estimate is left.
 */
export function TaskTimeCard({
  draft,
  canEdit,
  users,
  timeDeps,
  onChange,
  className,
  t,
}: {
  /** The task as edited on the page (unsaved estimate and project included). */
  draft: Task;
  canEdit: boolean;
  users: UserProfile[];
  timeDeps?: TimeDeps | null;
  onChange: (patch: Partial<Task>) => void;
  className: string;
  t: Translate;
}) {
  const tt = useTimeTracking();
  const { recentProjectIds, secondsByProject } = useRecentProjects();
  const tracking = tt.enabled && tt.viewer.canEdit;
  const onEstimateChange = canEdit ? (minutes: number | null) => onChange({ estimateMinutes: minutes }) : undefined;

  return (
    <section style={entityAccentStyle("time_tracking") as React.CSSProperties} className={`${className} flex min-w-0 flex-col`} data-testid="task-time-card">
      <div className="flex flex-col gap-3 p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="type-card-title text-gray-900">
            {tracking ? t("Time tracking", "Evidencia času", "Időkövetés") : t("Estimate", "Odhad", "Becslés")}
          </h2>
          {tracking && <TaskAddTimeLink task={draft} />}
        </div>
        <TaskTimeTiles task={draft} estimateOnly={!tracking} onEstimateChange={onEstimateChange} />
        {tracking && <TaskTimeBreakdown taskId={draft.id} users={users} />}
      </div>
      {tracking && timeDeps && (
        <div className="border-t border-gray-200 bg-gray-50/60 p-3 rounded-b-lg" data-testid="task-time-tracker">
          <TimerBar
            deps={timeDeps}
            recentProjectIds={recentProjectIds}
            secondsByProject={secondsByProject}
            presetTask={draft}
            onPresetProjectChange={canEdit ? (projectId) => onChange({ relatedProjectId: projectId || undefined }) : undefined}
          />
        </div>
      )}
    </section>
  );
}
