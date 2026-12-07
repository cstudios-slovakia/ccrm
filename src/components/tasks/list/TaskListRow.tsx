import React from "react";
import { Archive as ArchiveIcon, Calendar as CalendarIcon, CheckSquare, Eye, Hash, Lock, Pencil, UserCheck } from "lucide-react";
import type { RecurringTaskTemplate, Task, UserProfile } from "../../../types";
import type { Language } from "../../../utils/translations";
import { needsConclusionToFinish } from "../../../utils/taskConclusion";
import { nowLocalStamp } from "../../../utils/localTime";
import { blockNotesToPlainText } from "../../../utils/blockNotes";
import { TaskPillText, extractTagsFromText, type MentionEntity } from "../../TaskPillText";
import { TaskRecurringMark } from "../../TaskRecurringMark";
import { TaskWhatsAppMarks } from "../../WhatsAppChip";
import { TaskDescriptionMark } from "../../TaskDescriptionMark";
import { DeadlinePostponedBadge } from "../../TaskDeadlineExtras";
import { HoldToConfirmButton } from "../../ui/HoldToConfirm";
import { TaskActivityMarks } from "../TaskActivityMarks";
import { ConclusionAiMark } from "../ConclusionAiMark";
import { TaskPriorityFlag } from "../controls/TaskPrioritySegment";
import { TaskSelectCheckbox } from "../controls/TaskSelectCheckbox";
import { TaskStatusSelect } from "../controls/TaskStatusSelect";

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
    isTaskOverdue: (task: Task) => boolean;
    taskStates: string[];
    taskStateColors: Record<string, string>;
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
    renderTicketBadge: (task: Task, maxWidth: string) => React.ReactNode;
    renderLeadBadge: (task: Task, maxWidth: string) => React.ReactNode;
    renderProjectBadge: (task: Task, className: string) => React.ReactNode;
    renderDayChip: (dateStr: string, className: string, children: React.ReactNode) => React.ReactNode;
    renderAssigneeChips: (task: Task, className: string, opts?: { avatar?: boolean; compactRest?: boolean }) => React.ReactNode;
}

/** The round icon button of the hover actions (edit, archive). */
const ACTION_BUTTON =
    "grid size-8 shrink-0 place-items-center rounded-md text-gray-500 transition-all cursor-pointer hover:bg-gray-100 hover:text-gray-700 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent";

/**
 * One row of the task list, left to right: select checkbox, status chip, priority flag, title with the
 * client / project / deadline / badges line under it, assignee, and the hover actions "Edit" and
 * "Archive". The whole row opens the sidebar; the controls inside it do not (they are buttons, links
 * or inputs, which the row's click handler skips).
 */
export const TaskListRow: React.FC<TaskListRowProps> = ({
    task,
    selectedTaskIds,
    freshTaskIds,
    isDoneState,
    isTaskOverdue,
    taskStates,
    taskStateColors,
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
    renderTicketBadge,
    renderLeadBadge,
    renderProjectBadge,
    renderDayChip,
    renderAssigneeChips,
}) => {
    const isSelected = selectedTaskIds.has(task.id);
    const isClosed = isDoneState(task.status);
    const canEdit = mayEditTask(task);
    const overdue = !isClosed && isTaskOverdue(task);
    const hasAssignees = (task.assignedUsers || []).some(Boolean);

    const changeStatus = async (newStatus: string) => {
        // A task that requires a conclusion is only completed once one is written.
        let conclusion: string | undefined;
        if (needsConclusionToFinish(task, newStatus, taskStates)) {
            const written = await askConclusion(task);
            if (written === null) return;
            conclusion = written;
        }

        const completedAtStr = isDoneState(newStatus) ? nowLocalStamp() : undefined;
        const completedByName = isDoneState(newStatus) ? currentUser?.name || defaultUserName : undefined;

        setTasks((prev) =>
            prev.map((tk) =>
                tk.id === task.id
                    ? {
                          ...tk,
                          status: newStatus,
                          completedBy: completedByName,
                          completedAt: completedAtStr,
                          ...(conclusion !== undefined ? { conclusion } : {}),
                      }
                    : tk,
            ),
        );
    };

    const extraTags = (() => {
        if (!task.tags || task.tags.length === 0) return [];
        const textTags = new Set([
            ...extractTagsFromText(task.title || "").map((tg) => tg.toLowerCase()),
            ...extractTagsFromText(blockNotesToPlainText(task.description || "")).map((tg) => tg.toLowerCase()),
            ...extractTagsFromText(task.conclusion || "").map((tg) => tg.toLowerCase()),
        ]);
        return task.tags.filter((tg) => !textTags.has(tg.toLowerCase()));
    })();

    const editLabel = canEdit ? t("Edit Task", "Upraviť úlohu", "Feladat szerkesztése") : t("View Task", "Zobraziť úlohu", "Feladat megtekintése");
    const archiveLabel = mayArchiveTask(task) ? t("Archive Task", "Archivovať úlohu", "Feladat archiválása") : archiveDeniedHint();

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
            className={`group relative flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-gray-100 px-4 py-2 text-ui transition-colors last:border-b-0 cursor-pointer ws-sm:flex-nowrap ${
                isSelected
                    ? "bg-entity-subtle/70"
                    : freshTaskIds.has(task.id)
                      ? "bg-entity-subtle hover:bg-entity-muted/60 shadow-[inset_3px_0_0_var(--entity-accent)]"
                      : "bg-white hover:bg-gray-50"
            }`}
        >
            {task.isLocking && <div className="absolute top-0 right-0 w-1 h-full bg-rose-500" />}

            <TaskSelectCheckbox checked={isSelected} onChange={() => handleToggleSelect(task.id)} taskTitle={task.title} t={t} />

            <TaskStatusSelect
                variant="chip"
                value={task.status}
                disabled={!canEdit}
                onChange={changeStatus}
                taskStates={taskStates}
                taskStateColors={taskStateColors}
                t={t}
                className="shrink-0"
            />

            <TaskPriorityFlag priority={task.priority} t={t} />

            {/* Title and the line under it. On a narrow workspace this block drops to its own full-width line. */}
            <div className="order-last flex min-w-0 basis-full flex-col gap-0.5 ws-sm:order-none ws-sm:flex-1 ws-sm:basis-0">
                <span
                    onClick={() => setEditingTask(task)}
                    className={`block cursor-pointer break-words font-semibold leading-snug transition-colors line-clamp-2 ws-sm:line-clamp-1 ${
                        isClosed ? "text-gray-400 line-through decoration-gray-400 hover:text-gray-600" : "text-gray-900 hover:text-entity-text"
                    }`}
                    title={task.title}
                >
                    <TaskPillText text={task.title} onTagClick={handleTagClick} knownEntities={mentionEntities} />
                </span>

                <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-micro text-gray-500">
                    {renderLeadBadge(task, "max-w-35")}
                    {renderTicketBadge(task, "max-w-45")}
                    {renderProjectBadge(
                        task,
                        "font-semibold flex items-center gap-1 px-1.5 py-0.5 rounded-md truncate max-w-35 shrink-0 border",
                    )}

                    {renderDayChip(
                        task.deadline,
                        `inline-flex items-center gap-1 rounded font-medium tabular-nums ${overdue ? "text-rose-600" : "text-gray-500"}`,
                        <>
                            <CalendarIcon className="size-3 shrink-0" />
                            <span>
                                {formatTaskDate(task.deadline)} · {formatTimeDisplay(task.deadlineTime || "23:59")}
                            </span>
                        </>,
                    )}
                    <DeadlinePostponedBadge task={task} language={systemLanguage} t={t} compact />

                    {task.isLocking && (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-rose-600">
                            <Lock className="size-3 shrink-0" />
                            {t("Blocks stage", "Blokuje fázu", "Szakaszt blokkol")}
                        </span>
                    )}

                    <TaskRecurringMark task={task} templates={recurringTasks} language={systemLanguage} t={t} />
                    <TaskActivityMarks
                        task={task}
                        onClick={() => {
                            setOpenChatWithTask(true);
                            setEditingTask(task);
                        }}
                    />
                    <TaskWhatsAppMarks task={task} userLanguage={systemLanguage} showNote={false} />
                    <TaskDescriptionMark
                        description={task.description}
                        label={t("Has a description", "Má popis", "Van leírása")}
                        onTagClick={handleTagClick}
                        knownEntities={mentionEntities}
                    />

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
                            {task.assignedUsers?.[0] ? ` · ${task.assignedUsers[0]}` : ""}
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
                                `Megbízó: ${task.createdBy}. Kattintson a szűréshez.`,
                            )}
                            className={`font-bold text-micro px-1.5 py-0.5 rounded border cursor-pointer shrink-0 transition-colors flex items-center gap-1 ${
                                assignerSel.includes(task.createdBy || "")
                                    ? "bg-amber-100 text-amber-800 border-amber-300 ring-1 ring-amber-400"
                                    : "bg-amber-50/80 text-amber-700 border-amber-200/80 hover:bg-amber-100"
                            }`}
                        >
                            <UserCheck className="w-2.5 h-2.5 text-amber-600" />
                            <span>
                                {t("From:", "Zadal:", "Megbízó:")} {task.createdBy}
                            </span>
                        </button>
                    )}

                    {task.conclusion && (
                        <span
                            className="inline-flex items-center gap-1 text-micro font-medium text-emerald-700 bg-emerald-50/80 border border-emerald-200/60 rounded-md px-1.5 py-0.5 truncate max-w-60 ws-sm:max-w-45"
                            title={`${t("Conclusion", "Záver", "Összegzés")}: ${task.conclusion}`}
                        >
                            <CheckSquare className="h-2.5 w-2.5 text-emerald-600 shrink-0" />
                            <span className="font-bold text-emerald-800 shrink-0">{t("Conclusion", "Záver", "Összegzés")}:</span>
                            <ConclusionAiMark task={task} t={t} compact />
                            <span className="truncate">
                                <TaskPillText text={task.conclusion} onTagClick={handleTagClick} knownEntities={mentionEntities} />
                            </span>
                        </span>
                    )}

                    {extraTags.map((tag) => (
                        <button
                            key={tag}
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                handleTagClick(tag);
                            }}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-micro font-bold bg-entity-subtle text-entity-text border border-entity-border hover:opacity-80 transition-all cursor-pointer"
                        >
                            <Hash className="w-2.5 h-2.5" />
                            <span>{tag}</span>
                        </button>
                    ))}
                </div>
            </div>

            {/* Assignee: a fixed column on a wide workspace, its own line under the title on a narrow one. */}
            {hasAssignees ? (
                <div className="order-last flex w-full min-w-0 shrink-0 items-center gap-1.5 text-ui text-gray-600 ws-sm:order-none ws-sm:w-40">
                    {renderAssigneeChips(task, "inline-flex min-w-0 items-center gap-1.5 rounded-md", { avatar: true, compactRest: true })}
                </div>
            ) : (
                <span aria-hidden="true" className="hidden w-40 shrink-0 ws-sm:block" />
            )}

            {/* Hover and focus reveal the actions on a wide workspace; a narrow one (touch) always shows them. */}
            <div className="ml-auto flex shrink-0 items-center gap-0.5 transition-opacity ws-sm:ml-0 ws-sm:[@media(hover:hover)]:opacity-0 ws-sm:[@media(hover:hover)]:group-focus-within:opacity-100 ws-sm:[@media(hover:hover)]:group-hover:opacity-100">
                <button
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        setEditingTask(task);
                    }}
                    className={ACTION_BUTTON}
                    title={editLabel}
                >
                    {canEdit ? <Pencil className="size-3.5" /> : <Eye className="size-3.5" />}
                </button>
                <HoldToConfirmButton
                    tone="archive"
                    lang={systemLanguage}
                    what={task.title}
                    onConfirm={() => handleArchiveTask(task)}
                    className={ACTION_BUTTON}
                    disabled={!mayArchiveTask(task)}
                    title={archiveLabel}
                >
                    <ArchiveIcon className="size-3.5" />
                </HoldToConfirmButton>
            </div>
        </div>
    );
};
