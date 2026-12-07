import React from "react";
import {
  Archive as ArchiveIcon,
  Calendar,
  ChevronDown,
  CornerDownRight,
  Eye,
  Lock,
  MessageSquare,
  Pencil,
  Trash2,
} from "lucide-react";
import type { RecurringTaskTemplate, Task, UserProfile } from "../../../types";
import type { Language } from "../../../utils/translations";
import type { Translate } from "../../../utils/taskLabels";
import type { TaskDateBasis } from "../../../utils/projectTasks";
import { isDoneTaskState } from "../../../utils/projectTasks";
import { isClickUpTask } from "../../../utils/clickupTasks";
import { canDeleteTask, canEditTask, type TaskAccess } from "../../../utils/taskSelectors";
import { TaskPillText } from "../../TaskPillText";
import { TaskWhatsAppMarks } from "../../WhatsAppChip";
import { ClickUpTaskBadge } from "../../projects/ClickUpTaskBadge";
import { TaskRecurringMark } from "../../TaskRecurringMark";
import { TaskDescriptionMark } from "../../TaskDescriptionMark";
import { DeadlinePostponedBadge } from "../../TaskDeadlineExtras";
import { HoldToConfirmButton } from "../../ui/HoldToConfirm";
import { EntityBadge } from "../../tremor/EntityBadge";
import { TaskActivityMarks } from "../TaskActivityMarks";
import { TaskCompleteCheck } from "../controls/TaskCompleteCheck";
import { TaskPriorityFlag } from "../controls/TaskPrioritySegment";
import { TaskStatusSelect } from "../controls/TaskStatusSelect";

/** Everything a row reads from the panel that is the same for every row. */
export interface EntityTaskRowContext {
  t: Translate;
  userLanguage: Language;
  locale: string;
  taskStates: string[];
  taskStateColors: Record<string, string>;
  taskAccess: TaskAccess;
  currentUser?: UserProfile;
  recurringTemplates: RecurringTaskTemplate[];
  dateBasis: TaskDateBasis;
  /** "YYYY-MM-DD HH:mm" of now, to tell an overdue deadline. */
  nowStamp: string;
  multipleClickUpLists: boolean;
  recentIds: Set<string>;
  collapsedParents: Set<string>;
  onToggleParent: (taskId: string) => void;
  onToggleDone: (task: Task) => void;
  onChangeStatus: (task: Task, status: string) => void;
  /** Opens the sidebar; `chat` opens it on the "Activity & chat" tab. */
  onOpen: (task: Task, chat?: boolean) => void;
  onDelete: (task: Task) => void;
  getCreatedLabel: (task: Task) => string;
}

export interface EntityTaskRowProps {
  task: Task;
  ctx: EntityTaskRowContext;
  orphanParentTitle?: string;
  subtaskCount?: number;
  isSubtask?: boolean;
}

/** Quiet icon button of the hover actions (the artboard's 32 px ghost buttons). */
const ACTION_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-md text-gray-500 transition-all cursor-pointer hover:bg-gray-100 hover:text-gray-700 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring";

const formatDeadline = (task: Task, locale: string) => {
  const [y, m, d] = (task.deadline || "").split("-").map(Number);
  if (!y || !m || !d) return task.deadline;
  const day = new Date(y, m - 1, d).toLocaleDateString(locale, { day: "numeric", month: "numeric", year: "numeric" });
  return task.deadlineTime ? `${day} · ${task.deadlineTime}` : day;
};

/**
 * One task of an entity's Tasks tab (Entity artboard), left to right: round complete check, priority
 * flag, title (the marks line under it), status chip, deadline, and the hover actions Activity & chat /
 * Edit / Delete. ClickUp rows keep their badge and stay read-only.
 */
export const EntityTaskRow: React.FC<EntityTaskRowProps> = ({ task, ctx, orphanParentTitle, subtaskCount = 0, isSubtask }) => {
  const { t, userLanguage, taskStates, taskStateColors, taskAccess, currentUser } = ctx;
  const isClickUp = isClickUpTask(task);
  const mayEdit = !isClickUp && canEditTask(task, currentUser, taskAccess);
  const mayDelete = !isClickUp && canDeleteTask(task, currentUser, taskAccess);
  const done = isDoneTaskState(task.status, taskStates);
  const closed = done || Boolean(task.archived);
  const overdue = !closed && `${task.deadline} ${task.deadlineTime || "23:59"}` < ctx.nowStamp;
  const isCollapsed = ctx.collapsedParents.has(task.id);

  const ticketBadge = (() => {
    const titleMatch = (task.title || "").match(/\[(TCK-[A-Za-z0-9_-]+)\]/i);
    const tckId = task.relatedTicketId || (titleMatch ? titleMatch[1].toUpperCase() : "");
    if (!tckId) return null;
    const label = titleMatch ? titleMatch[1].toUpperCase() : tckId;
    return (
      <EntityBadge
        entity="tickets"
        label={label}
        href={`#tickets/${encodeURIComponent(tckId)}`}
        showIcon
        onClick={(e) => e.stopPropagation()}
        title={`${t("Open ticket", "Otvoriť tiket", "Jegy megnyitása")}: ${label}`}
      />
    );
  })();

  return (
    <li
      data-task-id={task.id}
      className={`group flex min-h-12 flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-gray-100 px-4 py-1.5 transition-colors ws-sm:flex-nowrap ${
        ctx.recentIds.has(task.id)
          ? "bg-entity-subtle animate-in fade-in slide-in-from-top-1 duration-300"
          : closed
            ? "bg-gray-50/70 hover:bg-gray-50"
            : "bg-white hover:bg-gray-50"
      } ${isSubtask ? "bg-gray-50/40" : ""}`}
    >
      <TaskCompleteCheck
        done={done}
        canEdit={mayEdit}
        isClickUp={isClickUp}
        archived={Boolean(task.archived)}
        onToggle={() => ctx.onToggleDone(task)}
        testId="entity-task-complete"
        t={t}
      />

      <TaskPriorityFlag priority={task.priority} t={t} />

      <div className="flex min-w-0 flex-1 basis-40 flex-col justify-center gap-0.5 ws-sm:basis-0">
        {orphanParentTitle && (
          <span className="flex items-center gap-1 truncate text-micro font-semibold text-violet-600">
            <CornerDownRight className="size-3 shrink-0" />
            <span className="truncate">{orphanParentTitle}</span>
          </span>
        )}
        <button
          type="button"
          onClick={() => ctx.onOpen(task)}
          title={task.title}
          className={`block min-w-0 cursor-pointer truncate rounded-md text-left text-ui font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring ${
            done ? "text-gray-500 line-through" : closed ? "text-gray-500" : "text-gray-900 hover:text-entity-text"
          }`}
        >
          <TaskPillText text={task.title} />
        </button>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-micro font-semibold empty:hidden">
          <ClickUpTaskBadge task={task} showListName={ctx.multipleClickUpLists} userLanguage={userLanguage} />
          {subtaskCount > 0 && (
            <button
              type="button"
              aria-expanded={!isCollapsed}
              onClick={() => ctx.onToggleParent(task.id)}
              title={t("Toggle subtasks", "Zobraziť / skryť podúlohy", "Alfeladatok megjelenítése / elrejtése")}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-violet-200 bg-violet-50/70 px-1.5 py-0.5 text-micro font-bold text-violet-700 hover:bg-violet-100"
            >
              <ChevronDown className={`size-2.5 transition-transform ${isCollapsed ? "-rotate-90" : ""}`} />
              {subtaskCount} {subtaskCount === 1 ? t("subtask", "podúloha", "alfeladat") : t("subtasks", "podúloh", "alfeladat")}
            </button>
          )}
          {ctx.dateBasis === "created" && (
            <span
              className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 tabular-nums text-sky-700"
              title={t("Creation date", "Dátum vytvorenia", "Létrehozás dátuma")}
            >
              <Calendar className="size-2.5 text-sky-500" />
              {t("Created", "Vytvorené", "Létrehozva")}: {ctx.getCreatedLabel(task)}
            </span>
          )}
          <TaskRecurringMark task={task} templates={ctx.recurringTemplates} language={userLanguage} t={t} />
          <TaskWhatsAppMarks task={task} userLanguage={userLanguage} />
          {ticketBadge}
          {task.assignedUsers?.length > 0 && (
            <span className="max-w-35 truncate rounded-md border border-entity-border bg-entity-subtle px-1.5 py-0.5 text-entity-text">
              {task.assignedUsers.join(", ")}
            </span>
          )}
          <TaskDescriptionMark description={task.description} label={t("Has a description", "Má popis", "Van leírása")} />
          <TaskActivityMarks
            task={task}
            onClick={() => ctx.onOpen(task, true)}
            title={t("Open activity & chat", "Otvoriť aktivitu a chat", "Aktivitás és csevegés megnyitása")}
          />
          <DeadlinePostponedBadge task={task} language={userLanguage} t={t} compact />
          {task.isLocking && <Lock className="size-3 text-violet-500" />}
          {task.archived && (
            <span className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-1.5 py-0.5 text-gray-500">
              <ArchiveIcon className="size-2.5" />
              {t("Archived", "Archivované", "Archivált")}
            </span>
          )}
        </span>
      </div>

      {!isClickUp && (
        <TaskStatusSelect
          variant="chip"
          value={task.status}
          disabled={!mayEdit || Boolean(task.archived)}
          onChange={(status) => ctx.onChangeStatus(task, status)}
          taskStates={taskStates}
          taskStateColors={taskStateColors}
          t={t}
          className="shrink-0"
        />
      )}

      <span className="shrink-0 text-micro ws-sm:w-36">
        {task.deadline && (
          <span
            title={t("Due date", "Termín", "Határidő")}
            className={`inline-flex items-center gap-1 whitespace-nowrap tabular-nums ${
              overdue ? "font-semibold text-rose-700" : "text-gray-500"
            }`}
          >
            <Calendar className="size-3 shrink-0" aria-hidden="true" />
            {formatDeadline(task, ctx.locale)}
          </span>
        )}
      </span>

      {/* Hover and focus reveal the actions where hover exists; touch always shows them. */}
      <div className="ml-auto flex shrink-0 items-center gap-0.5 transition-opacity ws-sm:ml-0 ws-sm:[@media(hover:hover)]:opacity-0 ws-sm:[@media(hover:hover)]:group-focus-within:opacity-100 ws-sm:[@media(hover:hover)]:group-hover:opacity-100">
        <button
          type="button"
          onClick={() => ctx.onOpen(task, true)}
          title={t("Activity & chat", "Aktivita a chat", "Aktivitás és csevegés")}
          className={ACTION_BUTTON}
        >
          <MessageSquare className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => ctx.onOpen(task)}
          title={mayEdit ? t("Edit Task", "Upraviť úlohu", "Feladat szerkesztése") : t("View Task", "Zobraziť úlohu", "Feladat megtekintése")}
          className={ACTION_BUTTON}
        >
          {mayEdit ? <Pencil className="size-3.5" /> : <Eye className="size-3.5" />}
        </button>
        {mayDelete && (
          <HoldToConfirmButton
            tone="danger"
            lang={userLanguage}
            what={task.title}
            onConfirm={() => ctx.onDelete(task)}
            title={t("Delete Task", "Odstrániť úlohu", "Feladat törlése")}
            className={`${ACTION_BUTTON} hover:bg-rose-50 hover:text-rose-600`}
          >
            <Trash2 className="size-3.5" />
          </HoldToConfirmButton>
        )}
      </div>
    </li>
  );
};
