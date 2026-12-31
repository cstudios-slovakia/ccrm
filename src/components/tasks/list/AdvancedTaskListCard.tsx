import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive as ArchiveIcon,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  Eye,
  FileCode2,
  GitBranch,
  Hash,
  ListChecks,
  ListTree,
  Lock,
  Pencil,
  ShieldAlert,
  Sparkles,
  UserCheck,
} from "lucide-react";
import type { Task } from "../../../types";
import type { TaskChainBatchMeta } from "../../../utils/advancedTasksApi";
import { needsConclusionToFinish } from "../../../utils/taskConclusion";
import { nowLocalStamp } from "../../../utils/localTime";
import { blockNotesToPlainText } from "../../../utils/blockNotes";
import { buildRecursiveTaskTree, getTaskLockState, resolveLiveTaskDeps, rollupSubtaskCounts, type RecursiveTaskNode } from "../../../utils/taskTree";
import { TaskPillText, extractTagsFromText } from "../../TaskPillText";
import { TaskRecurringMark } from "../../TaskRecurringMark";
import { TaskWhatsAppMarks } from "../../WhatsAppChip";
import { TaskDescriptionMark } from "../../TaskDescriptionMark";
import { DeadlinePostponedBadge } from "../../TaskDeadlineExtras";
import { HoldToConfirmButton } from "../../ui/HoldToConfirm";
import { TaskActivityMarks } from "../TaskActivityMarks";
import { ConclusionChip } from "../ConclusionChip";
import { TaskPriorityFlag } from "../controls/TaskPrioritySegment";
import { TaskSelectCheckbox } from "../controls/TaskSelectCheckbox";
import { TaskStatusSelect } from "../controls/TaskStatusSelect";
import { UserAvatar } from "../controls/TaskAssigneeField";
import { TaskListRow, type TaskListRowProps } from "./TaskListRow";
import { TaskCardTimePill } from "../../timeTracking/TaskCardTimePill";

const ACTION_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-md text-gray-500 transition-all cursor-pointer hover:bg-gray-100 hover:text-gray-700 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent";

export function isAdvancedTask(
  task: Task,
  allTasks: readonly Task[],
  meta?: TaskChainBatchMeta,
): boolean {
  if (task.parentTaskId) return true;
  if (allTasks.some((t) => t.parentTaskId === task.id)) return true;
  if (!meta) return false;
  return Boolean(
    meta.totalSubtasks > 0 ||
      meta.totalPrerequisites > 0 ||
      (meta.prerequisites && meta.prerequisites.length > 0) ||
      (meta.blockingTasks && meta.blockingTasks.length > 0) ||
      meta.queuedFollowups > 0 ||
      meta.devSpecsCount > 0 ||
      (task.acceptanceCriteria?.length ?? 0) > 0,
  );
}

export interface AdvancedTaskListCardProps extends TaskListRowProps {
  allTasks: readonly Task[];
  chainMetaById: Record<string, TaskChainBatchMeta>;
  onOpenTaskById: (taskId: string) => void;
}

/**
 * Renders the standard `TaskListRow` for simple tasks, and a distinctive
 * expandable card for advanced tasks showing:
 * - Blocked by (prerequisites list with clickable titles)
 * - Blocking (downstream tasks blocked by this prerequisite)
 * - Subtask `done/total` progress bar with inline expandable recursive tree
 * - Queued "On Done" follow-ups & linked developer specs badges
 */
export const AdvancedTaskListCard: React.FC<AdvancedTaskListCardProps> = (props) => {
  const { allTasks, chainMetaById, onOpenTaskById, ...rowProps } = props;
  const {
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
  } = rowProps;

  const meta = chainMetaById[task.id];
  const [expanded, setExpanded] = useState(false);
  const [collapsedChildIds, setCollapsedChildIds] = useState<Set<string>>(() => new Set());

  const advanced = isAdvancedTask(task, allTasks, meta);
  const parentTask = useMemo(
    () => (task.parentTaskId ? allTasks.find((tk) => tk.id === task.parentTaskId) : undefined),
    [allTasks, task.parentTaskId],
  );

  const subtreeNodes = useMemo(() => {
    if (!expanded) return [];
    const built = buildRecursiveTaskTree(
      allTasks.filter((tk) => tk.id === task.id || tk.parentTaskId),
      allTasks,
    );
    const rootNode = built.find((n) => n.task.id === task.id);
    return rootNode ? rootNode.children : [];
  }, [expanded, allTasks, task.id]);

  if (!advanced) {
    return <TaskListRow {...rowProps} />;
  }

  const rollup = rollupSubtaskCounts(allTasks, task.id, isDoneState);
  const hasSubtasks = rollup.total > 0;
  const subtaskPct = hasSubtasks ? Math.round((rollup.done / rollup.total) * 100) : 0;

  const prerequisites = resolveLiveTaskDeps(meta?.prerequisites, allTasks, isDoneState);
  const blockingTasks = resolveLiveTaskDeps(meta?.blockingTasks, allTasks, isDoneState);
  const hasDepStrip =
    prerequisites.length > 0 || blockingTasks.length > 0 || (meta?.openPrerequisiteTitles?.length ?? 0) > 0;

  const isSelected = selectedTaskIds.has(task.id);
  const isClosed = isDoneState(task.status);
  const canEdit = mayEditTask(task);
  const overdue = !isClosed && isTaskOverdue(task);
  const hasAssignees = (task.assignedUsers || []).some(Boolean);
  const lockState = getTaskLockState(task, allTasks, chainMetaById, isDoneState);
  const isBlocked = lockState.isLocked;

  const changeTaskStatus = async (target: Task, newStatus: string) => {
    let conclusion: string | undefined;
    if (needsConclusionToFinish(target, newStatus, taskStates)) {
      const written = await askConclusion(target);
      if (written === null) return;
      conclusion = written;
    }
    const completedAtStr = isDoneState(newStatus) ? nowLocalStamp() : undefined;
    const completedByName = isDoneState(newStatus) ? currentUser?.name || defaultUserName : undefined;
    setTasks((prev) =>
      prev.map((tk) =>
        tk.id === target.id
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

  const editLabel = canEdit
    ? t("Edit Task", "Upraviť úlohu", "Feladat szerkesztése")
    : t("View Task", "Zobraziť úlohu", "Feladat megtekintése");
  const archiveLabel = mayArchiveTask(task)
    ? t("Archive Task", "Archivovať úlohu", "Feladat archiválása")
    : archiveDeniedHint();

  const toggleChildCollapse = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCollapsedChildIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderInlineSubtask = (node: RecursiveTaskNode): React.ReactNode => {
    const sub = node.task;
    const subClosed = isDoneState(sub.status);
    const subCanEdit = mayEditTask(sub);
    const subMeta = chainMetaById[sub.id];
    const subRollup = rollupSubtaskCounts(allTasks, sub.id, isDoneState);
    const hasKids = node.children.length > 0;
    const kidsCollapsed = collapsedChildIds.has(sub.id);
    const indentClass =
      node.depth <= 1 ? "pl-3" : node.depth === 2 ? "pl-7" : node.depth === 3 ? "pl-11" : "pl-14";

    const subPrereqs = resolveLiveTaskDeps(subMeta?.prerequisites, allTasks, isDoneState);
    const subBlocking = resolveLiveTaskDeps(subMeta?.blockingTasks, allTasks, isDoneState);
    const subLock = getTaskLockState(sub, allTasks, chainMetaById, isDoneState);

    return (
      <div key={sub.id} data-testid={`inline-subtask-row-${sub.id}`}>
        <div
          onClick={(e) => {
            if (!e.currentTarget.contains(e.target as Node)) return;
            if ((e.target as HTMLElement).closest("button, a, input, select, label, textarea, [role='listbox'], [role='option']")) return;
            setEditingTask(sub);
          }}
          className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-slate-200/70 first:border-t-0 py-2 pr-4 text-ui transition hover:bg-indigo-50/40 cursor-pointer row-sm:flex-nowrap ${indentClass}`}
        >
          <div className="flex shrink-0 items-center gap-1">
            {hasKids ? (
              <button
                type="button"
                onClick={(e) => toggleChildCollapse(sub.id, e)}
                className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-gray-400 hover:bg-gray-200 hover:text-gray-700"
              >
                {kidsCollapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </button>
            ) : (
              <CornerDownRight className="size-3.5 shrink-0 text-slate-300" />
            )}
            <TaskStatusSelect
              variant="chip"
              size="sm"
              value={sub.status}
              disabled={!subCanEdit || subLock.isLocked}
              onChange={(st) => void changeTaskStatus(sub, st)}
              taskStates={taskStates}
              taskStateColors={taskStateColors}
              t={t}
              className="shrink-0"
            />
          </div>

          {subLock.isLocked && (
            <span
              data-testid={`subtask-locked-badge-${sub.id}`}
              title={
                subLock.openPrerequisites.length > 0
                  ? `${t("Locked until done", "Zamknuté do dokončenia", "Zárolva amíg kész")}: ${subLock.openPrerequisites.map((p) => p.title).join(", ")}`
                  : t("Locked by prerequisite", "Zamknuté predchádzajúcou úlohou", "Előfeltétel miatt zárolva")
              }
              className="inline-flex shrink-0 items-center gap-0.5 rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-micro font-bold text-amber-900"
            >
              <Lock className="size-2.5" />
            </span>
          )}

          <TaskPriorityFlag priority={sub.priority} t={t} />

          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span
              className={`truncate font-medium ${
                subClosed ? "text-gray-400 line-through" : "text-gray-800"
              }`}
              title={sub.title}
            >
              {sub.title}
            </span>
            {subRollup.total > 0 && (
              <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-micro font-semibold tabular-nums text-slate-600">
                <ListTree className="size-2.5" />
                {subRollup.done}/{subRollup.total}
              </span>
            )}
            {subPrereqs.some((p) => !p.isDone) && (
              <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-micro font-semibold text-amber-800 border border-amber-200">
                <AlertTriangle className="size-2.5" />
                {subPrereqs.filter((p) => !p.isDone).map((p) => p.title).join(", ")}
              </span>
            )}
            {subBlocking.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 text-micro font-semibold text-indigo-700 border border-indigo-200">
                <ShieldAlert className="size-2.5" />
                {t("Blocks", "Blokuje", "Blokkolja")}: {subBlocking.map((b) => b.title).join(", ")}
              </span>
            )}
            {(subMeta?.queuedFollowups ?? 0) > 0 && (
              <span className="inline-flex items-center gap-1 rounded bg-violet-50 px-1.5 py-0.5 text-micro font-semibold text-violet-700 border border-violet-200">
                <Sparkles className="size-2.5" />
                {subMeta?.queuedFollowups} {t("on done", "po dokončení", "kész után")}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2 text-micro text-gray-500">
            <span className="tabular-nums">{formatTaskDate(sub.deadline)}</span>
            {sub.assignedUsers?.[0] && <UserAvatar name={sub.assignedUsers[0]} className="size-5" />}
          </div>
        </div>

        {hasKids && !kidsCollapsed && node.children.map((ch) => renderInlineSubtask(ch))}
      </div>
    );
  };

  return (
    <div className="task-row-box w-full min-w-0 border-b border-slate-200/80 bg-slate-50/60 px-3 py-2 last:border-b-0">
      <div
        data-task-card=""
        data-testid="advanced-task-card"
        className={`group relative overflow-hidden rounded-md border border-l-4 shadow-[0_1px_2px_rgba(15,23,42,0.14),0_2px_4px_-1px_rgba(15,23,42,0.09)] transition-all hover:shadow-[0_2px_5px_rgba(15,23,42,0.18),0_4px_8px_-2px_rgba(15,23,42,0.10)] ${
          isBlocked
            ? "border-amber-300/90 border-l-amber-500"
            : "border-indigo-200/90 border-l-indigo-500"
        } ${
          isSelected
            ? "bg-entity-subtle/70"
            : freshTaskIds.has(task.id)
              ? "bg-entity-subtle"
              : "bg-white"
        }`}
      >
        {task.isLocking && <div className="absolute right-0 top-0 h-full w-1 bg-rose-500" />}

        {/* Main card row */}
        <div
          onClick={(e) => {
            if (!e.currentTarget.contains(e.target as Node)) return;
            if ((e.target as HTMLElement).closest("button, a, input, select, label, textarea, [role='listbox'], [role='option']")) return;
            setEditingTask(task);
          }}
          className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-ui transition-colors cursor-pointer hover:bg-slate-50/80 row-sm:flex-nowrap"
        >
          <TaskSelectCheckbox checked={isSelected} onChange={() => handleToggleSelect(task.id)} taskTitle={task.title} t={t} />

          {hasSubtasks ? (
            <button
              type="button"
              data-testid={`expand-subtasks-btn-${task.id}`}
              onClick={(e) => {
                e.stopPropagation();
                setExpanded((v) => !v);
              }}
              aria-expanded={expanded}
              title={
                expanded
                  ? t("Collapse subtasks", "Zbaliť podúlohy", "Alfeladatok összecsukása")
                  : t("Expand subtasks", "Rozbaliť podúlohy", "Alfeladatok kibontása")
              }
              className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
            >
              {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            </button>
          ) : (
            <span className="grid size-6 shrink-0 place-items-center rounded-md bg-indigo-50/70 text-indigo-500">
              <GitBranch className="size-3.5" />
            </span>
          )}

          <TaskStatusSelect
            variant="chip"
            value={task.status}
            disabled={!canEdit || lockState.isLocked}
            onChange={(st) => void changeTaskStatus(task, st)}
            taskStates={taskStates}
            taskStateColors={taskStateColors}
            t={t}
            className="shrink-0"
          />

          <TaskPriorityFlag priority={task.priority} t={t} />

          <div className="order-last flex min-w-0 basis-full flex-col gap-1 row-sm:order-none row-sm:flex-1 row-sm:basis-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              {lockState.isLocked && (
                <span
                  data-testid="task-locked-badge"
                  title={
                    lockState.openPrerequisites.length > 0
                      ? `${t("Locked until done", "Zamknuté do dokončenia", "Zárolva amíg kész")}: ${lockState.openPrerequisites.map((p) => p.title).join(", ")}`
                      : t("Locked by prerequisite", "Zamknuté predchádzajúcou úlohou", "Előfeltétel miatt zárolva")
                  }
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-micro font-bold uppercase text-amber-900"
                >
                  <Lock className="size-3" />
                  {t("Locked", "Zamknuté", "Zárolva")}
                </span>
              )}
              {parentTask && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenTaskById(parentTask.id);
                  }}
                  className="inline-flex cursor-pointer items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-micro font-medium text-slate-600 hover:bg-slate-200"
                >
                  ↳ {parentTask.title}
                </button>
              )}
              <span
                onClick={() => setEditingTask(task)}
                className={`cursor-pointer break-words font-semibold leading-snug transition-colors line-clamp-2 row-sm:line-clamp-1 ${
                  isClosed ? "text-gray-400 line-through decoration-gray-400 hover:text-gray-600" : "text-gray-900 hover:text-entity-text"
                }`}
                title={task.title}
              >
                <TaskPillText text={task.title} onTagClick={handleTagClick} knownEntities={mentionEntities} />
              </span>
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-micro text-gray-500">
              {hasSubtasks && (
                <button
                  type="button"
                  data-testid={`subtask-progress-pill-${task.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpanded((v) => !v);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-indigo-200 bg-indigo-50/70 px-1.5 py-0.5 font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  <ListTree className="size-3 shrink-0" />
                  <span className="tabular-nums">
                    {rollup.done}/{rollup.total}
                  </span>
                  <span className="inline-block h-1.5 w-10 overflow-hidden rounded-full bg-indigo-200/70">
                    <span
                      className={`block h-full rounded-full ${subtaskPct === 100 ? "bg-emerald-500" : "bg-indigo-500"}`}
                      style={{ width: `${subtaskPct}%` }}
                    />
                  </span>
                </button>
              )}

              {(meta?.queuedFollowups ?? 0) > 0 && (
                <span
                  title={(meta?.queuedFollowupTitles ?? []).join(" · ")}
                  className="inline-flex items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-1.5 py-0.5 font-semibold text-violet-700"
                >
                  <Sparkles className="size-3 shrink-0" />
                  <span>
                    {meta!.queuedFollowups} {t("on done", "po dokončení", "kész után")}
                    {meta?.queuedFollowupTitles?.[0] ? ` · ${meta.queuedFollowupTitles[0]}` : ""}
                  </span>
                </span>
              )}

              {(task.acceptanceCriteria?.length ?? 0) > 0 && (() => {
                const list = task.acceptanceCriteria!;
                const done = list.filter((c) => c.done).length;
                const allDone = done === list.length;
                return (
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-semibold tabular-nums ${
                      allDone
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : "border-slate-200 bg-slate-50 text-slate-700"
                    }`}
                    title={t("Acceptance criteria", "Akceptačné kritériá", "Elfogadási kritériumok")}
                  >
                    <ListChecks className="size-3 shrink-0 text-emerald-600" />
                    <span>{done}/{list.length}</span>
                  </span>
                );
              })()}

              {(meta?.devSpecsCount ?? 0) > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-700">
                  <FileCode2 className="size-3 shrink-0 text-indigo-600" />
                  <span>{meta!.devSpecsCount} spec</span>
                  {meta?.hasSpecUpdate && (
                    <span className="size-1.5 rounded-full bg-amber-500" title={t("Spec updated", "Špecifikácia aktualizovaná", "Specifikáció frissítve")} />
                  )}
                </span>
              )}

              <TaskCardTimePill task={task} />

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
                <span className="shrink-0 cursor-help rounded border border-violet-200 bg-violet-50 px-1.5 py-0.5 font-bold uppercase text-violet-600">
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
                  className={`flex shrink-0 cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 text-micro font-bold transition-colors ${
                    assignerSel.includes(task.createdBy || "")
                      ? "border-amber-300 bg-amber-100 text-amber-800 ring-1 ring-amber-400"
                      : "border-amber-200/80 bg-amber-50/80 text-amber-700 hover:bg-amber-100"
                  }`}
                >
                  <UserCheck className="h-2.5 w-2.5 text-amber-600" />
                  <span>
                    {t("From:", "Zadal:", "Megbízó:")} {task.createdBy}
                  </span>
                </button>
              )}

              {task.conclusion && (
                <ConclusionChip
                  task={task}
                  t={t}
                  onTagClick={handleTagClick}
                  knownEntities={mentionEntities}
                  iconClassName="h-2.5 w-2.5"
                  className="inline-flex max-w-60 items-center gap-1 truncate rounded-md border border-emerald-200/60 bg-emerald-50/80 px-1.5 py-0.5 text-micro font-medium text-emerald-700 row-sm:max-w-45"
                />
              )}

              {extraTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleTagClick(tag);
                  }}
                  className="inline-flex cursor-pointer items-center gap-0.5 rounded border border-entity-border bg-entity-subtle px-1.5 py-0.5 text-micro font-bold text-entity-text transition-all hover:opacity-80"
                >
                  <Hash className="h-2.5 w-2.5" />
                  <span>{tag}</span>
                </button>
              ))}
            </div>
          </div>

          {hasAssignees ? (
            <div className="order-last flex w-full min-w-0 shrink-0 items-center gap-1.5 text-ui text-gray-600 row-sm:order-none row-sm:w-40">
              {renderAssigneeChips(task, "inline-flex min-w-0 items-center gap-1.5 rounded-md", { avatar: true, compactRest: true })}
            </div>
          ) : (
            <span aria-hidden="true" className="hidden w-40 shrink-0 row-sm:block" />
          )}

          <div className="ml-auto flex shrink-0 items-center gap-0.5 transition-opacity row-sm:ml-0 row-sm:[@media(hover:hover)]:opacity-0 row-sm:[@media(hover:hover)]:group-focus-within:opacity-100 row-sm:[@media(hover:hover)]:group-hover:opacity-100">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                window.location.hash = `#tasks/advanced/${encodeURIComponent(task.id)}`;
              }}
              className={ACTION_BUTTON}
              title={t("Open flow builder", "Otvoriť tok úloh", "Folyamat szerkesztése")}
            >
              <GitBranch className="size-3.5 text-indigo-600" />
            </button>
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

        {/* Dependency strip: Blocked by (prerequisites) & Blocking (downstream tasks) */}
        {hasDepStrip && (
          <div
            className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t px-4 py-1.5 text-micro ${
              isBlocked
                ? "border-amber-100 bg-amber-50/50"
                : "border-indigo-100/80 bg-indigo-50/40"
            }`}
          >
            {(prerequisites.length > 0 || (meta?.openPrerequisiteTitles?.length ?? 0) > 0) && (
              <div className="flex flex-wrap items-center gap-1.5" data-testid="task-blocked-by-strip">
                <span className="inline-flex items-center gap-1 font-bold uppercase tracking-wide text-amber-800">
                  <AlertTriangle className="size-3" />
                  {t("Blocked by", "Blokujú", "Blokkolja")}:
                </span>
                {prerequisites.length > 0
                  ? prerequisites.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenTaskById(p.id);
                        }}
                        className={`inline-flex max-w-60 cursor-pointer items-center gap-1 truncate rounded-md border px-2 py-0.5 font-semibold transition ${
                          p.isDone
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700 line-through"
                            : "border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100"
                        }`}
                      >
                        {p.isDone && <CheckCircle2 className="size-3 shrink-0" />}
                        <span className="truncate">{p.title}</span>
                      </button>
                    ))
                  : (meta?.openPrerequisiteTitles ?? []).map((title, idx) => (
                      <span
                        key={`${title}-${idx}`}
                        className="inline-flex max-w-60 items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 font-semibold text-amber-900"
                      >
                        <span className="truncate">{title}</span>
                      </span>
                    ))}
              </div>
            )}

            {blockingTasks.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5" data-testid="task-blocking-strip">
                <span className="inline-flex items-center gap-1 font-bold uppercase tracking-wide text-indigo-700">
                  <ShieldAlert className="size-3" />
                  {t("Blocking", "Blokuje", "Ezt blokkolja")}:
                </span>
                {blockingTasks.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenTaskById(b.id);
                    }}
                    className={`inline-flex max-w-60 cursor-pointer items-center gap-1 truncate rounded-md border px-2 py-0.5 font-semibold transition ${
                      b.isDone
                        ? "border-slate-200 bg-slate-100 text-slate-500 line-through"
                        : "border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
                    }`}
                  >
                    <span className="truncate">{b.title}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Inline expandable recursive subtasks */}
        {expanded && hasSubtasks && (
          <div className="border-t border-indigo-100 bg-slate-50/70" data-testid={`inline-subtasks-${task.id}`}>
            {subtreeNodes.map((ch) => renderInlineSubtask(ch))}
          </div>
        )}
      </div>
    </div>
  );
};
