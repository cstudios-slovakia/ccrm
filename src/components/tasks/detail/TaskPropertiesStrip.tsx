import React from "react";
import { Flag } from "lucide-react";
import { replacePrimaryAssignee } from "../../../utils/taskAssignees";
import { TaskCoAssignees } from "../TaskCoAssignees";
import type { Task, UserProfile } from "../../../types";
import type { Language } from "../../../utils/translations";
import { taskPriorityLabel, taskStateLabel, type Translate } from "../../../utils/taskLabels";
import { isDoneTaskState, localStampStr } from "../../../utils/projectTasks";
import { initials } from "../../timeTracking/shared";
import { CustomSelect } from "../../ui/CustomSelect";
import { TaskDeadlineField } from "./TaskDeadlineField";
import { TaskTimerCell } from "./TaskTimerCell";

const PRIORITY_ON: Record<string, string> = {
  low: "text-gray-700 ring-gray-300",
  medium: "text-amber-700 ring-amber-300",
  high: "text-rose-700 ring-rose-300",
};

const Cell: React.FC<{ label: React.ReactNode; className?: string; children: React.ReactNode }> = ({ label, className = "", children }) => (
  <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
    <div className="flex min-h-4.5 items-center">
      <span className="type-overline text-gray-500">{label}</span>
    </div>
    {children}
  </div>
);

export const UserAvatar: React.FC<{ name: string; className?: string }> = ({ name, className = "size-5.5" }) => (
  <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full bg-entity-subtle text-micro font-bold text-entity-text ${className}`}>
    {initials(name)}
  </span>
);

const trigger =
  "h-9 w-full gap-2 rounded-md border px-3 text-left text-ui font-medium shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring";

/**
 * The card under the task detail's header with the properties people change most: status,
 * priority, assignee, deadline and the timer. Changes go to the draft and are saved with
 * "Save changes", like every other field of the page.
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
}) {
  const statusColor = taskStateColors[draft.status] || "#64748b";
  const assignee = draft.assignedUsers?.[0] || "";
  const done = isDoneTaskState(draft.status, taskStates);

  return (
    <section
      aria-label={t("Main task properties", "Hlavné vlastnosti úlohy", "A feladat fő tulajdonságai")}
      data-testid="task-detail-properties"
      className="flex flex-wrap gap-x-5 gap-y-4 rounded-lg border border-gray-200 bg-white px-5 py-4 shadow-2xs"
    >
      <Cell label={t("Status", "Stav", "Állapot")} className="grow basis-42">
        <CustomSelect
          unstyled
          value={draft.status}
          disabled={!canEdit}
          onChange={(val) => {
            const isDone = isDoneTaskState(val, taskStates);
            update({
              status: val,
              completedBy: isDone ? currentUserName || undefined : undefined,
              completedAt: isDone ? localStampStr(new Date()) : undefined,
            });
          }}
          options={taskStates.map((st) => ({ value: st, label: taskStateLabel(st, t), color: taskStateColors[st] || "#64748b" }))}
          className={`${trigger} justify-between font-semibold text-gray-900`}
          style={{
            backgroundColor: `color-mix(in srgb, ${statusColor} 10%, transparent)`,
            borderColor: `color-mix(in srgb, ${statusColor} 32%, transparent)`,
          }}
        />
      </Cell>

      <Cell label={t("Priority", "Priorita", "Prioritás")} className="grow-[1.3] basis-62">
        <div role="group" aria-label={t("Priority", "Priorita", "Prioritás")} className="flex h-9 gap-0.5 rounded-lg border border-gray-200 bg-gray-100 p-0.5">
          {(["low", "medium", "high"] as const).map((prio) => {
            const on = draft.priority === prio;
            return (
              <button
                key={prio}
                type="button"
                aria-pressed={on}
                disabled={!canEdit}
                data-testid={`task-detail-priority-${prio}`}
                onClick={() => update({ priority: prio })}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-md text-ui font-semibold transition-all cursor-pointer disabled:cursor-not-allowed ${
                  on ? `bg-white shadow-2xs ring-1 ${PRIORITY_ON[prio]}` : "text-gray-600 hover:bg-white/60 hover:text-gray-900"
                }`}
              >
                {on && prio === "high" && <Flag className="size-3.5" />}
                {taskPriorityLabel(prio, t)}
              </button>
            );
          })}
        </div>
      </Cell>

      <Cell label={t("Assignee", "Riešiteľ", "Felelős")} className="grow basis-47">
        <CustomSelect
          unstyled
          searchable
          value={assignee}
          disabled={!canEdit}
          onChange={(v) => update(replacePrimaryAssignee(draft.assignedUsers, v))}
          options={[
            { value: "", label: t("Unassigned", "Nepriradený", "Kijelöletlen") },
            ...users.map((u) => ({ value: u.name, label: u.name, icon: <UserAvatar name={u.name} />, searchText: `${u.name} ${u.role}` })),
            ...(assignee && !users.some((u) => u.name === assignee) ? [{ value: assignee, label: assignee, icon: <UserAvatar name={assignee} /> }] : []),
          ]}
          className={`${trigger} justify-between border-gray-200 bg-white text-gray-800 hover:bg-gray-50`}
        />
        <TaskCoAssignees assignedUsers={draft.assignedUsers} users={users} canEdit={canEdit} update={update} t={t} />
      </Cell>

      <TaskDeadlineField
        task={task}
        draft={draft}
        done={done}
        minDeadline={minDeadline}
        postpones={postpones}
        onChange={update}
        disabled={!canEdit}
        lang={lang}
        t={t}
        className="grow-[1.2] basis-55"
      />

      <TaskTimerCell task={draft} className="grow basis-42" />
    </section>
  );
}
