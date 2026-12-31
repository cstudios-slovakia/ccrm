import type { Task, UserProfile } from "../../../types";
import type { Language } from "../../../utils/translations";
import type { Translate } from "../../../utils/taskLabels";
import { entityAccentStyle } from "../../../utils/entityAccent";
import { useTimeTracking } from "../../../hooks/useTimeTracking";
import { formatDuration } from "../../../utils/timeTracking.ts";
import { computeLiveTaskTime, hasRunningTaskOrRelatedTimer } from "../../../utils/taskTimeRollup.ts";
import { taskReminderSpecs } from "../../../utils/taskReminders";
import { TaskEmailReminderField } from "../../TaskEmailReminderField";
import { TaskAddTimeLink, TaskTimeControls } from "../../timeTracking/TaskTimeControls";
import { TaskTimeBreakdown } from "../../timeTracking/TaskTimeBreakdown";
import { FIELD_LABEL, INPUT, PanelFold } from "./TaskEditParts";

/**
 * "Evidencia času": start / stop with a description, the tracked and estimated tiles, the per-person
 * breakdown, "Add time manually" and the estimate field. Without time tracking only the estimate is left
 * (and the block says "Odhad"), as on the detail page. Stays usable on a read-only task (ClickUp mirrors):
 * tracking time is not editing the task.
 */
export function TaskEditTimeSection({
  draft,
  update,
  canEdit,
  users,
  t,
}: {
  draft: Task;
  update: (patch: Partial<Task>) => void;
  canEdit: boolean;
  users: UserProfile[];
  t: Translate;
}) {
  const tt = useTimeTracking();
  const tracking = tt.enabled && tt.viewer.canEdit;
  const closedSummary = computeLiveTaskTime(draft, tt.totals, [], 0);
  const estimateSec = closedSummary.effectiveEstimateSec ?? 0;
  const loggedSec = tracking ? closedSummary.totalSeconds : 0;
  const timerRunning = tracking && hasRunningTaskOrRelatedTimer(draft.id, tt.totals, tt.running);
  const estimateText = estimateSec ? t(`of ${formatDuration(estimateSec)}`, `z ${formatDuration(estimateSec)}`, `/ ${formatDuration(estimateSec)}`) : t("no estimate", "bez odhadu", "nincs becslés");
  return (
    <PanelFold
      title={tracking ? t("Time tracking", "Evidencia času", "Időkövetés") : t("Estimate", "Odhad", "Becslés")}
      summary={tracking ? `${formatDuration(loggedSec)} · ${estimateText}` : estimateText}
      defaultOpen={estimateSec > 0 || loggedSec > 0 || timerRunning}
      testId="task-edit-time-section"
    >
      <div style={entityAccentStyle("time_tracking")} className="flex flex-col gap-3">
        {tracking && (
          <div className="flex">
            <TaskAddTimeLink task={draft} />
          </div>
        )}
        <TaskTimeControls task={draft} />
        {tracking && <TaskTimeBreakdown taskId={draft.id} users={users} />}
        <label className="grid gap-1.5">
          <span className={FIELD_LABEL}>{t("Estimate (minutes)", "Odhad (minúty)", "Becslés (perc)")}</span>
          <input
            type="number"
            min={0}
            inputMode="numeric"
            disabled={!canEdit}
            placeholder={t("e.g. 90", "napr. 90", "pl. 90")}
            value={draft.estimateMinutes ?? ""}
            onChange={(e) => update({ estimateMinutes: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })}
            className={INPUT}
          />
        </label>
      </div>
    </PanelFold>
  );
}

/** "Pripomenúť mi": the e-mail reminder rows, the same field as on the detail page. */
export function TaskEditReminderSection({
  draft,
  update,
  canEdit,
  currentUserName,
  users,
  systemLanguage,
  mailConfigured,
  knownTasks,
  t,
}: {
  draft: Task;
  update: (patch: Partial<Task>) => void;
  canEdit: boolean;
  currentUserName: string;
  users: UserProfile[];
  systemLanguage: Language;
  mailConfigured?: boolean;
  knownTasks?: ReadonlyArray<Pick<Task, "emailReminders">>;
  t: Translate;
}) {
  // Open when anyone's reminder is set (the field lists a colleague's too); the summary counts mine.
  const anySet = Object.values(draft.emailReminders ?? {}).some((v) => taskReminderSpecs(v).length > 0);
  const mine = currentUserName ? taskReminderSpecs(draft.emailReminders?.[currentUserName]).length : 0;
  const summary =
    mine === 0
      ? t("none", "žiadne", "nincs")
      : t(`${mine} ${mine === 1 ? "reminder" : "reminders"}`, `${mine} ${mine === 1 ? "pripomienka" : mine < 5 ? "pripomienky" : "pripomienok"}`, `${mine} emlékeztető`);
  return (
    <PanelFold title={t("Remind me", "Pripomenúť mi", "Emlékeztess")} summary={summary} defaultOpen={anySet} testId="task-edit-reminder-section">
      <TaskEmailReminderField
        bare
        task={draft}
        onChange={(emailReminders) => update({ emailReminders })}
        currentUserName={currentUserName}
        users={users}
        systemLanguage={systemLanguage}
        t={t}
        disabled={!canEdit}
        mailConfigured={mailConfigured}
        knownTasks={knownTasks}
      />
    </PanelFold>
  );
}
