import React, { useState } from "react";
import { CalendarDays, Check, CheckSquare, Pencil, UserPlus } from "lucide-react";
import type { Task, UserProfile } from "../../types";
import { formatDateLocalized } from "../../utils/localTime";
import { isSuggestionConverted } from "../../utils/meetingSuggestions";
import { TaskPriorityFlag } from "../tasks/controls/TaskPrioritySegment";
import { UserAvatar } from "../tasks/controls/TaskAssigneeField";
import type { MeetingTask } from "../MeetingRoomView";

type Translate = (en: string, sk: string, hu: string) => string;

const PILL = "inline-flex h-5.5 shrink-0 items-center gap-1.5 rounded-md border px-2 type-meta font-semibold whitespace-nowrap";

/**
 * "Návrhy úloh": the task suggestions of an opened meeting, one row each (artboard `Meeting` of
 * docs/TASK-VIEWS-REDESIGN.md). A created suggestion shows "Vytvorené", its date and its assignee; an
 * open one shows the "Návrh" badge, its deadline and "Priradiť a vytvoriť", which creates the real task.
 */
export const MeetingTaskSuggestions: React.FC<{
  suggestions: MeetingTask[];
  tasks: Task[];
  users: UserProfile[];
  systemLanguage: "en" | "sk" | "hu";
  /** Assign a suggestion to a user: creates the real task once. */
  onAssign: (taskId: string, username: string) => void;
  onEdit: (task: MeetingTask) => void;
  /** The suggestion whose edit panel is open; its pencil stays lit. */
  editingId?: string | null;
  t: Translate;
}> = ({ suggestions, tasks, users, systemLanguage, onAssign, onEdit, editingId = null, t }) => {
  const [assigningTaskId, setAssigningTaskId] = useState<string | null>(null);
  const editLabel = t("Edit Details", "Upraviť detaily", "Részletek szerkesztése");

  return (
    <section
      aria-labelledby="meeting-suggestions-title"
      data-testid="meeting-task-suggestions"
      className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-5 shadow-2xs"
    >
      <div className="flex items-center gap-2">
        <h2 id="meeting-suggestions-title" className="type-card-title mr-auto flex items-center gap-2 text-gray-900">
          <CheckSquare className="size-4 text-gray-400" aria-hidden="true" />
          {t("Task suggestions", "Návrhy úloh", "Feladatjavaslatok")}
        </h2>
        <span className="inline-flex h-5 items-center rounded-full border border-gray-200 bg-gray-100 px-2 type-meta font-semibold tabular-nums text-gray-600">
          {suggestions.length}
        </span>
      </div>

      {suggestions.length === 0 ? (
        <p className="py-2 text-center type-meta italic text-gray-400">
          {t("No suggestions generated", "Neboli vygenerované žiadne návrhy", "Nincs generált javaslat")}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {suggestions.map((task) => {
            const isCreated = isSuggestionConverted(task, tasks);
            const isAssigningThis = assigningTaskId === task.id;
            const editing = editingId === task.id;
            return (
              <li
                key={task.id}
                data-testid={`meeting-suggestion-${task.id}`}
                className="flex flex-col gap-2 border-t border-gray-200 py-3"
              >
                <div className="flex items-center gap-2">
                  <TaskPriorityFlag priority={task.priority} t={t} className="size-3.5" />
                  <span className="min-w-0 flex-1 truncate text-body font-semibold text-gray-900" title={task.title}>
                    {task.title}
                  </span>
                  {isCreated ? (
                    <span className={`${PILL} border-emerald-200 bg-emerald-50 text-emerald-700`}>
                      <Check className="size-3" aria-hidden="true" />
                      {t("Created", "Vytvorené", "Létrehozva")}
                    </span>
                  ) : (
                    <span className={`${PILL} border-gray-200 bg-gray-100 text-gray-600`}>{t("Suggestion", "Návrh", "Javaslat")}</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 type-meta">
                  <span className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums text-gray-500">
                    <CalendarDays className="size-3" aria-hidden="true" />
                    {task.dueDate ? formatDateLocalized(task.dueDate, systemLanguage) : t("No deadline", "Bez termínu", "Nincs határidő")}
                  </span>
                  <span className="flex-1" />

                  {isCreated ? (
                    task.assignedUser && (
                      <span className="inline-flex items-center gap-1.5 text-gray-600">
                        <UserAvatar name={task.assignedUser} className="size-5.5" />
                        {task.assignedUser}
                      </span>
                    )
                  ) : (
                    <div className="relative">
                      <button
                        type="button"
                        data-testid={`meeting-suggestion-assign-${task.id}`}
                        onClick={() => setAssigningTaskId(task.id)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2.5 type-meta font-semibold text-gray-700 shadow-2xs transition-all hover:bg-gray-50 hover:text-gray-900 active:scale-[0.98] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring"
                      >
                        <UserPlus className="size-3.5" aria-hidden="true" />
                        {t("Assign and create", "Priradiť a vytvoriť", "Hozzárendelés és létrehozás")}
                      </button>

                      {isAssigningThis && (
                        <>
                          <div className="fixed inset-0 z-40 bg-transparent" onClick={() => setAssigningTaskId(null)} />
                          <div className="absolute right-0 bottom-full z-50 mb-1.5 max-h-45 w-48 overflow-y-auto rounded-md border border-gray-200 bg-white p-1 shadow-lg">
                            {users.map((u) => (
                              <button
                                key={u.name}
                                type="button"
                                onClick={() => {
                                  onAssign(task.id, u.name);
                                  setAssigningTaskId(null);
                                }}
                                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left type-meta text-gray-700 hover:bg-gray-50 cursor-pointer"
                              >
                                <UserAvatar name={u.name} className="size-4.5" />
                                {u.name}
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    data-testid={`meeting-suggestion-edit-${task.id}`}
                    aria-label={editLabel}
                    title={editLabel}
                    onClick={() => onEdit(task)}
                    className={`grid size-8 shrink-0 place-items-center rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring ${
                      editing ? "bg-entity-subtle text-entity-text" : "text-gray-500 hover:bg-gray-100 hover:text-gray-800"
                    }`}
                  >
                    <Pencil className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
