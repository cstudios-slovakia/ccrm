import React, { useState } from "react";
import { Calendar, CheckSquare, Plus, Settings } from "lucide-react";
import type { Task, UserProfile } from "../../types";
import { cn } from "../../utils/cn";
import { formatDateLocalized } from "../../utils/localTime";
import { isSuggestionConverted } from "../../utils/meetingSuggestions";
import type { MeetingTask } from "../MeetingRoomView";

type Translate = (en: string, sk: string, hu: string) => string;

/**
 * The "Task Suggestions" list of an opened meeting: each suggestion shows whether the real task exists,
 * can be assigned (which creates the task) and opens the suggestion edit panel.
 */
export const MeetingTaskSuggestions: React.FC<{
  suggestions: MeetingTask[];
  tasks: Task[];
  users: UserProfile[];
  systemLanguage: "en" | "sk" | "hu";
  /** Assign a suggestion to a user: creates the real task once. */
  onAssign: (taskId: string, username: string) => void;
  onEdit: (task: MeetingTask) => void;
  t: Translate;
}> = ({ suggestions: automatedTasks, tasks, users, systemLanguage, onAssign, onEdit, t }) => {
  const [assigningTaskId, setAssigningTaskId] = useState<string | null>(null);
  return (
          <div className="space-y-4 border-t border-gray-100 pt-4">
            <h3 className="text-ui font-bold text-gray-400 flex items-center gap-1.5">
              <CheckSquare className="h-4 w-4 text-indigo-500" />
              {t("Task Suggestions", "Návrhy úloh", "Feladatjavaslatok")}
            </h3>

            <div className="space-y-3">
              {automatedTasks.length === 0 ? (
                <p className="text-micro text-gray-400 italic text-center py-2">{t("No suggestions generated", "Neboli vygenerované žiadne návrhy", "Nincs generált javaslat")}</p>
              ) : (
                automatedTasks.map(task => {
                  const isAssigningThis = assigningTaskId === task.id;
                  const isCreated = isSuggestionConverted(task, tasks);

                  return (
                    <div key={task.id} className={cn(
                      "p-3.5 border rounded-lg space-y-3 relative group/task transition-all",
                      isCreated
                        ? "bg-emerald-50/20 border-emerald-100/60 animate-fade-in"
                        : "bg-gray-50 border-gray-100"
                    )}>

                      {/* Task details header */}
                      <div className="space-y-1 text-left">
                        <div className="flex items-start justify-between gap-1.5">
                          <h4 className="text-ui font-extrabold text-gray-800 leading-snug">
                            {task.title}
                          </h4>
                          {isCreated && (
                            <span className="shrink-0 flex items-center gap-0.5 type-overline text-emerald-600 bg-emerald-100/40 border border-emerald-200/35 px-1.5 py-0.5 rounded-md">
                              {t("Created", "Vytvorené", "Létrehozva")}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 type-overline text-gray-400">
                          <span className="flex items-center gap-0.5">
                            <Calendar className="h-3 w-3" />
                            {task.dueDate ? formatDateLocalized(task.dueDate, systemLanguage) : t("No deadline", "Bez termínu", "Nincs határidő")}
                          </span>
                          <span>•</span>
                          <span className={cn(
                            "px-1.5 py-0.5 rounded text-micro",
                            task.priority === "high" && "bg-rose-50 text-rose-700 border border-rose-200/30",
                            task.priority === "medium" && "bg-amber-50 text-amber-700 border border-amber-200/30",
                            task.priority === "low" && "bg-gray-200 text-gray-700"
                          )}>
                            {task.priority}
                          </span>
                        </div>
                      </div>

                      {/* Task Controls: Assign / Details */}
                      <div className="flex items-center justify-between pt-2 border-t border-gray-100/70 gap-2">
                        {/* Assigned user display / dropdown */}
                        <div className="relative">
                          {isCreated ? (
                            <div className="flex items-center gap-1.5">
                              <div className="h-5.5 w-5.5 rounded-full bg-emerald-100 border border-emerald-200/40 text-emerald-700 flex items-center justify-center type-overline shrink-0">
                                {task.assignedUser.substring(0, 2)}
                              </div>
                              <span className="type-overline text-gray-600">
                                {task.assignedUser}
                              </span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setAssigningTaskId(task.id)}
                              className="type-overline text-indigo-600 hover:text-indigo-800 transition-colors flex items-center gap-0.5 cursor-pointer bg-indigo-50/50 hover:bg-indigo-50 px-2.5 py-1.5 rounded-md border border-indigo-100/50"
                            >
                              <Plus className="h-3 w-3" />
                              {t("Assign to Create", "Priradiť a vytvoriť", "Hozzárendelés és létrehozás")}
                            </button>
                          )}

                          {/* Assign Dropdown Popover */}
                          {isAssigningThis && (
                            <>
                              <div className="fixed inset-0 z-40 bg-transparent" onClick={() => setAssigningTaskId(null)} />
                              <div className="absolute left-0 bottom-full mb-1.5 z-50 bg-white border border-gray-200 rounded-md shadow-xl p-1 w-40 max-h-45 overflow-y-auto">
                                {users.map(u => (
                                  <button
                                    key={u.name}
                                    type="button"
                                    onClick={() => {
                                      onAssign(task.id, u.name);
                                      setAssigningTaskId(null);
                                    }}
                                    className="w-full text-left px-2.5 py-1.5 hover:bg-gray-50 rounded-lg type-overline text-gray-700 cursor-pointer flex items-center gap-1.5"
                                  >
                                    <div className="h-4.5 w-4.5 rounded-full bg-indigo-50 border border-indigo-200/40 text-indigo-600 flex items-center justify-center text-micro font-bold">
                                      {u.name.substring(0, 2).toUpperCase()}
                                    </div>
                                    {u.name}
                                  </button>
                                ))}
                              </div>
                            </>
                          )}
                        </div>

                        {/* Edit details & Suggestion explanation */}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onEdit(task)}
                            className="type-overline text-gray-500 hover:text-gray-700 transition-colors flex items-center gap-0.5 cursor-pointer bg-gray-100 hover:bg-gray-200 px-2.5 py-1.5 rounded-md border border-gray-200"
                          >
                            <Settings className="h-3.5 w-3.5 text-gray-500" />
                            {t("Edit Details", "Upraviť detaily", "Részletek szerkesztése")}
                          </button>
                          {!isCreated && (
                            <span className="text-micro text-gray-400 italic">{t("Suggestion", "Návrh", "Javaslat")}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
  );
};
