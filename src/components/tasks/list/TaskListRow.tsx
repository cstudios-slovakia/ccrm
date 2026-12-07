import React from "react";
import { Archive as ArchiveIcon, CheckSquare, Clock, Eye, Hash, Pencil, UserCheck } from "lucide-react";
import type { RecurringTaskTemplate, Task, UserProfile } from "../../../types";
import type { Language } from "../../../utils/translations";
import { needsConclusionToFinish } from "../../../utils/taskConclusion";
import { nowLocalStamp } from "../../../utils/localTime";
import { extractTagsFromText } from "../../TaskPillText";
import { TaskPillText, type MentionEntity } from "../../TaskPillText";
import { TaskRecurringMark } from "../../TaskRecurringMark";
import { TaskWhatsAppMarks } from "../../WhatsAppChip";
import { TaskDescriptionMark } from "../../TaskDescriptionMark";
import { DeadlinePostponedBadge } from "../../TaskDeadlineExtras";
import { CustomSelect } from "../../ui/CustomSelect";
import { HoldToConfirmButton } from "../../ui/HoldToConfirm";
import { blockNotesToPlainText } from "../../../utils/blockNotes";
import { TaskActivityMarks } from "../TaskActivityMarks";
import { ConclusionAiMark } from "../ConclusionAiMark";

type Translate = (en: string, sk: string, hu: string) => string;

/**
 * Everything one row of the task list reads from the dashboard: the task, the selection, the
 * permission checks and the render helpers that the dashboard shares with its other lists.
 */
export interface TaskListRowProps {
    task: Task;
    selectedTaskIds: Set<string>;
    freshTaskIds: Set<string>;
    isDoneState: (status: string) => boolean;
    taskStates: string[];
    taskStateColors: Record<string, string>;
    stateLabel: (state: string) => string;
    systemLanguage: Language;
    t: Translate;
    currentUser?: UserProfile;
    defaultUserName: string;
    myName: string;
    recurringTasks?: RecurringTaskTemplate[];
    mentionEntities: MentionEntity[];
    assignerSel: string[];
    setTasks: React.Dispatch<React.SetStateAction<Task[]>>;
    setEditingTask: (task: Task) => void;
    setOpenChatWithTask: (open: boolean) => void;
    askConclusion: (task: Task) => Promise<string | null>;
    handleToggleSelect: (taskId: string) => void;
    handleTagClick: (tag: string) => void;
    handleAssignerClick: (name: string) => void;
    handleArchiveTask: (task: Task) => void;
    mayEditTask: (task: Task) => boolean;
    mayArchiveTask: (task: Task) => boolean;
    archiveDeniedHint: () => string;
    isDelegatedByMe: (task: Task) => boolean;
    formatTaskDate: (dateStr: string) => string;
    formatTimeDisplay: (timeStr?: string) => string;
    renderPriorityIcon: (priority: Task["priority"], className?: string) => React.ReactNode;
    renderTicketBadge: (task: Task, maxWidth: string) => React.ReactNode;
    renderLeadBadge: (task: Task, maxWidth: string) => React.ReactNode;
    renderProjectBadge: (task: Task, className: string) => React.ReactNode;
    renderDayChip: (dateStr: string, className: string, children: React.ReactNode) => React.ReactNode;
    renderAssigneeChips: (task: Task, className: string) => React.ReactNode;
}

export const TaskListRow: React.FC<TaskListRowProps> = ({
    task,
    selectedTaskIds,
    freshTaskIds,
    isDoneState,
    taskStates,
    taskStateColors,
    stateLabel,
    systemLanguage,
    t,
    currentUser,
    defaultUserName,
    myName,
    recurringTasks,
    mentionEntities,
    assignerSel,
    setTasks,
    setEditingTask,
    setOpenChatWithTask,
    askConclusion,
    handleToggleSelect,
    handleTagClick,
    handleAssignerClick,
    handleArchiveTask,
    mayEditTask,
    mayArchiveTask,
    archiveDeniedHint,
    isDelegatedByMe,
    formatTaskDate,
    formatTimeDisplay,
    renderPriorityIcon,
    renderTicketBadge,
    renderLeadBadge,
    renderProjectBadge,
    renderDayChip,
    renderAssigneeChips,
}) => {
    const isSelected = selectedTaskIds.has(task.id);
    const isClosed = isDoneState(task.status);

    return (
        <div
                onClick={(e) => {
                // Portalled dropdowns bubble through React but sit outside this row.
                if (!e.currentTarget.contains(e.target as Node)) return;
                if ((e.target as HTMLElement).closest("button, a, input, select, label, textarea, [role='listbox'], [role='option']")) return;
                setEditingTask(task);
            }}
            data-task-card=""
            data-testid="task-card"
            className={`group px-3.5 py-2.5 transition-colors border-b border-gray-100 last:border-b-0 flex items-start justify-between gap-3 text-ui cursor-pointer ${
                isSelected
                    ? "bg-entity-subtle/70"
                    : freshTaskIds.has(task.id)
                      ? "bg-entity-subtle hover:bg-entity-muted/60 shadow-[inset_3px_0_0_var(--entity-accent)]"
                      : "bg-white hover:bg-gray-50"
            } relative`}
        >
            {task.isLocking && (
                <div className="absolute top-0 right-0 w-1 h-full bg-rose-500" />
            )}

            {/* Left checkbox */}
            <div className="pt-0.5 shrink-0">
                <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={(e) => {
                        e.stopPropagation();
                        handleToggleSelect(task.id);
                    }}
                    className="h-3.5 w-3.5 rounded border-gray-300 text-entity-text focus:ring-entity-ring cursor-pointer accent-entity-solid shrink-0 block"
                    aria-label={`Select ${task.title}`}
                />
            </div>

            {/* Main task body */}
            <div className="flex-1 min-w-0 flex flex-col gap-1.5 ws-sm:gap-1">
                {/* Top Row:
                    - On mobile (<sm): Status dropdown + Priority Icon on Left, Quick action buttons on Right
                    - On desktop (sm+): Status dropdown + Priority Icon + Title inline
                */}
                <div className="flex items-center justify-between ws-sm:justify-start gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0 flex-1 ws-sm:flex-initial">
                        <div
                            className="w-24 shrink-0"
                            style={
                                {
                                    "--task-status-bg": `${taskStateColors[task.status] || "#64748b"}15`,
                                    "--task-status-color": taskStateColors[task.status] || "#64748b",
                                    "--task-status-border": `${taskStateColors[task.status] || "#64748b"}35`,
                                } as React.CSSProperties
                            }
                        >
                            <CustomSelect
                                value={task.status}
                                disabled={!mayEditTask(task)}
                                size="sm"
                                onChange={async (newStatus) => {
                                    // A task that requires a conclusion is only
                                    // completed once one is written.
                                    let conclusion: string | undefined;
                                    if (needsConclusionToFinish(task, newStatus, taskStates)) {
                                        const written = await askConclusion(task);
                                        if (written === null) return;
                                        conclusion = written;
                                    }

                                    const completedAtStr = isDoneState(newStatus) ? nowLocalStamp() : undefined;
                                    const completedByName = isDoneState(newStatus)
                                        ? currentUser?.name || defaultUserName
                                        : undefined;

                                    setTasks((prev) =>
                                        prev.map((t) =>
                                            t.id === task.id
                                                ? {
                                                      ...t,
                                                      status: newStatus,
                                                      completedBy: completedByName,
                                                      completedAt: completedAtStr,
                                                      ...(conclusion !== undefined ? { conclusion } : {}),
                                                  }
                                                : t,
                                        ),
                                    );
                                }}
                                className="!bg-[var(--task-status-bg)] !text-[var(--task-status-color)] !border-[var(--task-status-border)] type-overline !py-0.5 !px-2 truncate"
                                options={taskStates.map((st) => ({ value: st, label: stateLabel(st), color: taskStateColors[st] || "#64748b" }))}
                            />
                        </div>

                        {renderPriorityIcon(task.priority, "h-3.5 w-3.5 shrink-0")}

                        {/* Desktop-only Title: inline with status dropdown */}
                        <span
                            onClick={() => setEditingTask(task)}
                            className={`hidden ws-sm:inline font-semibold truncate cursor-pointer transition-colors ${
                                isClosed
                                    ? "text-gray-400 line-through decoration-gray-400 hover:text-gray-600"
                                    : "text-gray-900 hover:text-entity-text"
                            }`}
                            title={task.title}
                        >
                            <TaskPillText
                                text={task.title}
                                onTagClick={handleTagClick}
                                knownEntities={mentionEntities}
                            />
                        </span>
                    </div>

                    {/* Mobile-only Quick Action Buttons placed at top right next to status */}
                    <div className="flex ws-sm:hidden items-center gap-0.5 shrink-0">
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                setEditingTask(task);
                            }}
                            className="p-1 hover:bg-slate-100 active:scale-95 rounded-md text-slate-400 hover:text-slate-600 transition-all cursor-pointer"
                            title={
                                mayEditTask(task)
                                    ? t("Edit Task", "Upraviť úlohu", "Feladat szerkesztése")
                                    : t("View Task", "Zobraziť úlohu", "Feladat megtekintése")
                            }
                        >
                            {mayEditTask(task) ? <Pencil className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                        <HoldToConfirmButton
                            tone="archive"
                            lang={systemLanguage}
                            what={task.title}
                            onConfirm={() => handleArchiveTask(task)}
                            className="p-1 hover:bg-slate-100 active:scale-95 rounded-md text-slate-400 hover:text-slate-600 transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-35"
                            disabled={!mayArchiveTask(task)}
                            title={
                                mayArchiveTask(task)
                                    ? t(
                                          "Archive Task",
                                          "Archivovať úlohu",
                                          "Feladat archiválása",
                                      )
                                    : archiveDeniedHint()
                            }
                        >
                            <ArchiveIcon className="h-3.5 w-3.5" />
                        </HoldToConfirmButton>
                    </div>
                </div>

                {/* Mobile-only Dedicated Title Row (Full width, maximum visibility, no truncation pressure) */}
                <div className="ws-sm:hidden w-full">
                    <span
                        onClick={() => setEditingTask(task)}
                        className={`font-semibold text-ui leading-snug cursor-pointer transition-colors break-words line-clamp-3 block ${
                            isClosed
                                ? "text-gray-400 line-through decoration-gray-400 hover:text-gray-600"
                                : "text-gray-900 hover:text-entity-text"
                        }`}
                        title={task.title}
                    >
                        <TaskPillText
                            text={task.title}
                            onTagClick={handleTagClick}
                            knownEntities={mentionEntities}
                        />
                    </span>
                </div>

                {/* Line 2: Everything else (delegated badge, lead/client, project, due date/time, assignee) */}
                <div className="flex items-center gap-1.5 ws-sm:gap-2 flex-wrap min-w-0 text-micro">
                    {isDelegatedByMe(task) && (
                        <span
                            title={t(
                                "You created this task for someone else. It stays on your calendar so you can follow it up.",
                                "Túto úlohu ste vytvorili pre niekoho iného. Vo vašom kalendári zostáva, aby ste ju mohli sledovať.",
                                "Ezt a feladatot másnak hozta létre. A naptárában marad, hogy nyomon követhesse.",
                            )}
                            className="font-bold uppercase px-1.5 py-0.5 rounded border bg-violet-50 text-violet-600 border-violet-200 cursor-help shrink-0"
                        >
                            {t("Delegated", "Delegované", "Delegálva")}
                            {task.assignedUsers?.[0]
                                ? ` · ${task.assignedUsers[0]}`
                                : ""}
                        </span>
                    )}

                    {task.createdBy && task.createdBy !== myName && (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                handleAssignerClick(task.createdBy!);
                            }}
                            title={t(
                                `Assigned by ${task.createdBy}. Click to filter.`,
                                `Zadal ${task.createdBy}. Kliknutím filtrujte.`,
                                `Megbízó: ${task.createdBy}. Kattintson a szűréshez.`
                            )}
                            className={`font-bold text-micro px-1.5 py-0.5 rounded border cursor-pointer shrink-0 transition-colors flex items-center gap-1 ${
                                assignerSel.includes(task.createdBy || "")
                                    ? "bg-amber-100 text-amber-800 border-amber-300 ring-1 ring-amber-400"
                                    : "bg-amber-50/80 text-amber-700 border-amber-200/80 hover:bg-amber-100"
                            }`}
                        >
                            <UserCheck className="w-2.5 h-2.5 text-amber-600" />
                            <span>{t("From:", "Zadal:", "Megbízó:")} {task.createdBy}</span>
                        </button>
                    )}

                    {renderTicketBadge(task, "max-w-45")}
                    <TaskWhatsAppMarks task={task} userLanguage={systemLanguage} showNote={false} />

                    {renderLeadBadge(task, "max-w-35")}

                    <TaskRecurringMark task={task} templates={recurringTasks} language={systemLanguage} t={t} />

                    {renderProjectBadge(
                        task,
                        "font-semibold flex items-center gap-1 px-1.5 py-0.5 rounded-md truncate max-w-35 shrink-0 border",
                    )}

                    {renderDayChip(
                        task.deadline,
                        "inline-flex items-center gap-1 bg-entity-subtle px-2 py-0.5 rounded-md border border-entity-border text-entity-text font-semibold tabular-nums",
                        <>
                            <Clock className="h-2.5 w-2.5 shrink-0 text-entity-text" />
                            <span>
                                {formatTaskDate(task.deadline)} ·{" "}
                                {formatTimeDisplay(task.deadlineTime || "23:59")}
                            </span>
                        </>,
                    )}
                    <DeadlinePostponedBadge task={task} language={systemLanguage} t={t} compact />

                    {renderAssigneeChips(
                        task,
                        "font-bold text-slate-600 flex items-center gap-1 bg-slate-100 px-1.5 py-0.5 rounded-md truncate max-w-30 border border-slate-200",
                    )}

                    <TaskDescriptionMark
                        description={task.description}
                        label={t("Has a description", "Má popis", "Van leírása")}
                        onTagClick={handleTagClick}
                        knownEntities={mentionEntities}
                    />
                    <TaskActivityMarks task={task} onClick={() => { setOpenChatWithTask(true); setEditingTask(task); }} />
                    {task.conclusion && (
                        <span
                            className="inline-flex items-center gap-1 text-micro font-medium text-emerald-700 bg-emerald-50/80 border border-emerald-200/60 rounded-md px-1.5 py-0.5 truncate max-w-60 ws-sm:max-w-45"
                            title={`${t("Conclusion", "Záver", "Összegzés")}: ${task.conclusion}`}
                        >
                            <CheckSquare className="h-2.5 w-2.5 text-emerald-600 shrink-0" />
                            <span className="font-bold text-emerald-800 shrink-0">
                                {t("Conclusion", "Záver", "Összegzés")}:
                            </span>
                            <ConclusionAiMark task={task} t={t} compact />
                            <span className="truncate">
                                <TaskPillText
                                    text={task.conclusion}
                                    onTagClick={handleTagClick}
                                    knownEntities={mentionEntities}
                                />
                            </span>
                        </span>
                    )}
                    {task.tags && task.tags.length > 0 && (() => {
                        const textTags = new Set([
                            ...extractTagsFromText(task.title || "").map((t) => t.toLowerCase()),
                            ...extractTagsFromText(blockNotesToPlainText(task.description || "")).map((t) => t.toLowerCase()),
                            ...extractTagsFromText(task.conclusion || "").map((t) => t.toLowerCase()),
                        ]);
                        const extraTags = task.tags.filter((t) => !textTags.has(t.toLowerCase()));
                        if (extraTags.length === 0) return null;
                        return extraTags.map((tag) => (
                            <button
                                key={tag}
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleTagClick(tag);
                                }}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-micro font-bold bg-[#ff5d00]/10 text-[#ff5d00] border border-[#ff5d00]/25 hover:bg-[#ff5d00]/20 transition-all cursor-pointer"
                            >
                                <Hash className="w-2.5 h-2.5" />
                                <span>{tag}</span>
                            </button>
                        ));
                    })()}
                </div>
            </div>

            {/* Desktop-only right side quick action buttons */}
            <div className="hidden ws-sm:flex items-center gap-0.5 shrink-0 pt-0.5">
                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        setEditingTask(task);
                    }}
                    className="p-1 hover:bg-slate-100 active:scale-95 rounded-md text-slate-400 hover:text-slate-600 transition-all cursor-pointer"
                    title={
                        mayEditTask(task)
                            ? t("Edit Task", "Upraviť úlohu", "Feladat szerkesztése")
                            : t("View Task", "Zobraziť úlohu", "Feladat megtekintése")
                    }
                >
                    {mayEditTask(task) ? <Pencil className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
                <HoldToConfirmButton
                    tone="archive"
                    lang={systemLanguage}
                    what={task.title}
                    onConfirm={() => handleArchiveTask(task)}
                    className="p-1 hover:bg-slate-100 active:scale-95 rounded-md text-slate-400 hover:text-slate-600 transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-35"
                    disabled={!mayArchiveTask(task)}
                    title={
                        mayArchiveTask(task)
                            ? t(
                                  "Archive Task",
                                  "Archivovať úlohu",
                                  "Feladat archiválása",
                              )
                            : archiveDeniedHint()
                    }
                >
                    <ArchiveIcon className="h-3.5 w-3.5" />
                </HoldToConfirmButton>
            </div>
        </div>
    );
};
