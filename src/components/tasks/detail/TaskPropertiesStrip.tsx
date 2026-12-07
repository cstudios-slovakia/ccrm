import React from "react";
import { Repeat } from "lucide-react";
import { replacePrimaryAssignee } from "../../../utils/taskAssignees";
import type { Task, TaskRecurrence, UserProfile } from "../../../types";
import type { Language } from "../../../utils/translations";
import type { Translate } from "../../../utils/taskLabels";
import { isDoneTaskState, localStampStr } from "../../../utils/projectTasks";
import { describeRecurrence } from "../../../utils/recurringTasks";
import { TaskAssigneeField } from "../controls/TaskAssigneeField";
import { TaskPrioritySegment } from "../controls/TaskPrioritySegment";
import { TaskStatusSelect } from "../controls/TaskStatusSelect";
import { TaskDeadlineField } from "./TaskDeadlineField";
import { TaskTimerCell } from "./TaskTimerCell";

/** Kept for old imports; the avatar now lives with the assignee field. */
export { UserAvatar } from "../controls/TaskAssigneeField";

export type TaskPropertyField = "status" | "priority" | "assignee" | "deadline" | "timer" | "repeat";

/** Today's five cells of the detail page. */
const DEFAULT_FIELDS: ReadonlyArray<TaskPropertyField> = ["status", "priority", "assignee", "deadline", "timer"];

/** One labelled cell of a properties strip. The composer and the meeting panel build their strips from it too. */
export const Cell: React.FC<{ label: React.ReactNode; className?: string; children: React.ReactNode }> = ({ label, className = "", children }) => (
  <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
    <div className="flex min-h-4.5 items-center">
      <span className="type-overline flex items-center gap-1.5 text-gray-500">{label}</span>
    </div>
    {children}
  </div>
);

/** The cells' wrapping grid, and the borderless band of the panel density (sidebar, composer, meeting panel). */
export const STRIP_GRID_CLASS = "flex flex-wrap gap-x-3 gap-y-3.5";
export const PANEL_STRIP_CLASS = `${STRIP_GRID_CLASS} border-t border-gray-200 px-5 py-4`;
/** Cell sizes of the panel density. */
export const PANEL_CELL_WIDTH = "grow basis-47";
export const PANEL_PRIORITY_CELL_WIDTH = "grow-[1.3] basis-62";

/**
 * The properties people change most: status, priority, assignee, deadline, the timer and (read-only)
 * the repeat summary. Changes go to the draft and are saved with "Save changes", like every other field
 * of the page.
 *
 * `fields` picks the cells and their order (default: the five of the detail page). `density` is `page`
 * (the bordered card under the detail header) or `panel` (the borderless band of the sidebar, the
 * composer and the meeting panel, equal-width cells).
 */
export function TaskPropertiesStrip({
  task,
  draft,
  update,
  canEdit,
  taskStates,
  taskStateColors,
  users,
  currentUserName,
  minDeadline,
  postpones,
  lang,
  t,
  fields = DEFAULT_FIELDS,
  density = "page",
  recurrence,
  quickPicks,
  dateOnly,
  overdueHint,
}: {
  task: Task;
  draft: Task;
  update: (patch: Partial<Task>) => void;
  canEdit: boolean;
  taskStates: string[];
  taskStateColors: Record<string, string>;
  users: UserProfile[];
  currentUserName: string;
  minDeadline: string;
  postpones: boolean;
  lang: Language;
  t: Translate;
  fields?: ReadonlyArray<TaskPropertyField>;
  density?: "page" | "panel";
  /** The schedule shown by the `repeat` cell (read-only, a one-line description); empty = "Does not repeat". */
  recurrence?: TaskRecurrence | null;
  /** Quick-date chips under the deadline (`TaskDeadlineField`). */
  quickPicks?: boolean;
  /** The deadline has a date only (`TaskDeadlineField`). */
  dateOnly?: boolean;
  /** Show the overdue / due-today badge above the deadline (`TaskDeadlineField`, default on). */
  overdueHint?: boolean;
}) {
  const assignee = draft.assignedUsers?.[0] || "";
  const done = isDoneTaskState(draft.status, taskStates);
  const panel = density === "panel";
  // Page: cells grow by their own proportions; panel: every cell is the same width.
  const width = (page: string) => (panel ? PANEL_CELL_WIDTH : page);

  const cells: Record<TaskPropertyField, React.ReactNode> = {
    status: (
      <Cell key="status" label={t("Status", "Stav", "Állapot")} className={width("grow basis-42")}>
        <TaskStatusSelect
          value={draft.status}
          disabled={!canEdit}
          taskStates={taskStates}
          taskStateColors={taskStateColors}
          t={t}
          onChange={(val) => {
            const isDone = isDoneTaskState(val, taskStates);
            update({
              status: val,
              completedBy: isDone ? currentUserName || undefined : undefined,
              completedAt: isDone ? localStampStr(new Date()) : undefined,
            });
          }}
        />
      </Cell>
    ),
    priority: (
      <Cell key="priority" label={t("Priority", "Priorita", "Prioritás")} className={width("grow-[1.3] basis-62")}>
        <TaskPrioritySegment value={draft.priority} disabled={!canEdit} onChange={(priority) => update({ priority })} t={t} />
      </Cell>
    ),
    assignee: (
      <Cell key="assignee" label={t("Assignee", "Riešiteľ", "Felelős")} className={width("grow basis-47")}>
        <TaskAssigneeField
          value={assignee}
          disabled={!canEdit}
          allowEmpty
          users={users}
          t={t}
          onChange={(v) => update(replacePrimaryAssignee(draft.assignedUsers, v))}
          coAssignees={{ assignedUsers: draft.assignedUsers, update }}
        />
      </Cell>
    ),
    deadline: (
      <TaskDeadlineField
        key="deadline"
        task={task}
        draft={draft}
        done={done}
        minDeadline={minDeadline}
        postpones={postpones}
        onChange={update}
        disabled={!canEdit}
        lang={lang}
        t={t}
        quickPicks={quickPicks}
        dateOnly={dateOnly}
        overdueHint={overdueHint}
        className={width("grow-[1.2] basis-55")}
      />
    ),
    timer: <TaskTimerCell key="timer" task={draft} className={width("grow basis-42")} />,
    repeat: (
      <Cell key="repeat" label={t("Repeat", "Opakovanie", "Ismétlődés")} className={width("grow basis-47")}>
        <div
          data-testid="task-properties-repeat"
          className="flex h-9 w-full items-center gap-2 rounded-md border border-gray-200 bg-gray-50 px-3 text-ui font-medium text-gray-700"
        >
          <Repeat className="size-4 shrink-0 text-gray-400" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{recurrence ? describeRecurrence(recurrence, lang) : t("Does not repeat", "Neopakuje sa", "Nem ismétlődik")}</span>
        </div>
      </Cell>
    ),
  };

  return (
    <section
      aria-label={t("Main task properties", "Hlavné vlastnosti úlohy", "A feladat fő tulajdonságai")}
      data-testid="task-detail-properties"
      className={
        panel
          ? PANEL_STRIP_CLASS
          : "flex flex-wrap gap-x-5 gap-y-4 rounded-lg border border-gray-200 bg-white px-5 py-4 shadow-2xs"
      }
    >
      {fields.map((f) => cells[f])}
    </section>
  );
}
