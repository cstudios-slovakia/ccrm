import React, { useMemo, useState } from "react";
import type { Lead, Project, Task, UserProfile } from "../types";
import type { Language } from "../utils/translations";
import { LinkedTaskDrawer } from "./LinkedTaskDrawer";
import { useTaskConclusionPrompt } from "./TaskConclusionDialog";
import { needsConclusionToFinish } from "../utils/taskConclusion";
import { QuickTaskModal, type ComposerOrigin } from "./QuickTaskModal";
import { TaskComposerBar } from "./TaskComposerBar";
import { Surface } from "./layout/Surface";
import { EntityTaskRow, type EntityTaskRowContext } from "./tasks/entity/EntityTaskRow";
import { EntityTasksFilterBar } from "./tasks/entity/EntityTasksFilterBar";
import { EntityTaskGroupToggle } from "./tasks/entity/EntityTaskGroupToggle";
import { groupTasksWithSubtasks, isClickUpTask, type GroupedTaskRow } from "../utils/clickupTasks";
import {
  computeTaskDateRange,
  getTaskCreationDate,
  doneTaskState,
  isDoneTaskState,
  localStampStr,
  splitFilteredTasks,
  toggleTaskDone,
  type TaskDateBasis,
  type TaskDateFilter,
} from "../utils/projectTasks";
import type { Translate } from "../utils/taskLabels";
import { deleteTasksWithUndo } from "../utils/taskActions";
import { useRecurringTemplates } from "../hooks/useRecurringTemplates";
import { entityAccentStyle } from "../utils/entityAccent";
import {
  canDeleteTask,
  canEditTask,
  isOnPersonalDashboard,
  type TaskAccess,
} from "../utils/taskSelectors";

export interface EntityTasksPanelProps {
  entityType: "project" | "lead" | "client" | "agency_worker";
  entityId: string;
  entityName?: string;
  /** Not saved yet: its tasks would point at an entity that may never exist. */
  isNew?: boolean;
  tasks: Task[];
  setTasks: React.Dispatch<React.SetStateAction<Task[]>>;
  projects: Project[];
  leads: Lead[];
  users: UserProfile[];
  userLanguage: Language;
  taskStates: string[];
  taskStateColors?: Record<string, string>;
  taskAccess: TaskAccess;
  currentUser?: UserProfile;
  /** False when no outgoing mail server is set up; task e-mail reminders then warn. */
  mailConfigured?: boolean;
  relatedLeadId?: string;
  relatedProjectId?: string;
  relatedAgencyWorkerId?: string;
  agencyEnabled?: boolean;
  clientAssociatedLeadIds?: string[];
  accentColor?: "indigo" | "orange" | "blue" | "violet";
  /** No outer card: the host already draws one (a tab inside a bordered detail card). */
  bare?: boolean;
}

/**
 * Unified Tasks panel for Projects, Leads, Clients, and Agency Workers (Entity artboard of
 * docs/TASK-VIEWS-REDESIGN.md): header with the composer bar, filter row, open tasks, and the
 * folding groups Completed / Archived. Rows live in `tasks/entity/EntityTaskRow.tsx`.
 * In all filter modes, completed tasks are displayed with strikethrough.
 */
const SurfaceOrBare: React.FC<{ bare: boolean; children: React.ReactNode }> = ({ bare, children }) =>
  bare ? <>{children}</> : <Surface padding="none">{children}</Surface>;

export const EntityTasksPanel: React.FC<EntityTasksPanelProps> = ({
  entityType,
  entityId,
  entityName = "",
  isNew = false,
  tasks,
  setTasks,
  projects,
  leads,
  users,
  userLanguage,
  taskStates,
  taskStateColors = {},
  taskAccess,
  currentUser,
  mailConfigured,
  relatedLeadId,
  relatedProjectId,
  relatedAgencyWorkerId,
  agencyEnabled = false,
  clientAssociatedLeadIds,
  bare = false,
}) => {
  const t: Translate = (en, sk, hu) => (userLanguage === "sk" ? sk : userLanguage === "hu" ? hu : en);
  const recurringTemplates = useRecurringTemplates();
  const locale = userLanguage === "sk" ? "sk-SK" : userLanguage === "hu" ? "hu-HU" : "en-GB";

  const userNames = users.map((u) => u.name).filter(Boolean);
  const myName = currentUser?.name || userNames[0] || "";

  const [composerOpen, setComposerOpen] = useState(false);
  const [composerOrigin, setComposerOrigin] = useState<ComposerOrigin | undefined>(undefined);
  const [composerDictate, setComposerDictate] = useState(false);
  const [composerReturned, setComposerReturned] = useState(false);
  const [showFinished, setShowFinished] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(() => new Set());
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [editingChat, setEditingChat] = useState(false);
  // Completing a task that requires a conclusion asks for it first.
  const { ask: askConclusion, dialog: conclusionDialog } = useTaskConclusionPrompt(userLanguage);
  const [recentIds, setRecentIds] = useState<Set<string>>(() => new Set());

  // Date interval filter state
  const [dateFilter, setDateFilter] = useState<TaskDateFilter>("all");
  const [dateBasis, setDateBasis] = useState<TaskDateBasis>("due");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");

  // Filter tasks belonging to this entity
  const entityTasks = useMemo(() => {
    if (!entityId) return [];
    if (entityType === "project") {
      return tasks.filter((t) => t.relatedProjectId === entityId);
    }
    if (entityType === "lead") {
      return tasks.filter((t) => t.relatedLeadId === entityId);
    }
    if (entityType === "agency_worker") {
      return tasks.filter((t) => t.relatedAgencyWorkerId === entityId);
    }
    if (entityType === "client") {
      const leadIds = clientAssociatedLeadIds || [];
      return tasks.filter(
        (t) =>
          t.relatedLeadId &&
          (leadIds.includes(t.relatedLeadId) ||
            t.relatedLeadId === entityId ||
            (relatedLeadId && t.relatedLeadId === relatedLeadId) ||
            (entityName && t.relatedLeadId === entityName))
      );
    }
    return [];
  }, [tasks, entityType, entityId, relatedLeadId, entityName, clientAssociatedLeadIds]);

  // Visibility based on task access permissions
  const visibleTasks = useMemo(() => {
    return taskAccess.viewAll ? entityTasks : entityTasks.filter((task) => isOnPersonalDashboard(task, currentUser ?? myName));
  }, [entityTasks, taskAccess.viewAll, myName, currentUser]);

  // Apply date interval filter and split into open and finished
  const { open, finished, allFiltered } = useMemo(() => {
    return splitFilteredTasks(
      visibleTasks,
      taskStates,
      dateFilter,
      customStart,
      customEnd,
      new Date(),
      dateBasis,
    );
  }, [visibleTasks, taskStates, dateFilter, customStart, customEnd, dateBasis]);
  // Archiving hides a task without finishing it, so archived tasks get their own
  // section instead of being listed as completed.
  const completed = useMemo(() => finished.filter((task) => !task.archived), [finished]);
  const archived = useMemo(() => finished.filter((task) => task.archived), [finished]);

  const openGroups = useMemo(() => groupTasksWithSubtasks(open, entityTasks), [open, entityTasks]);
  const completedGroups = useMemo(() => groupTasksWithSubtasks(completed, entityTasks), [completed, entityTasks]);
  const archivedGroups = useMemo(() => groupTasksWithSubtasks(archived, entityTasks), [archived, entityTasks]);
  const multipleClickUpLists = useMemo(
    () => new Set(entityTasks.filter(isClickUpTask).map((tk) => tk.clickupMeta?.listId).filter(Boolean)).size > 1,
    [entityTasks],
  );

  const activeRange = useMemo(() => {
    if (dateFilter === "all") return null;
    if (dateFilter === "custom") {
      if (!customStart && !customEnd) return null;
      return { start: customStart || null, end: customEnd || null };
    }
    return computeTaskDateRange(dateFilter, new Date());
  }, [dateFilter, customStart, customEnd]);

  const formatDateRangeLabel = (range: { start: string | null; end: string | null } | null) => {
    if (!range) return null;
    const formatPart = (iso: string | null) => {
      if (!iso) return "…";
      const [y, m, d] = iso.split("-").map(Number);
      if (!y || !m || !d) return iso;
      const date = new Date(y, m - 1, d);
      return date.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
    };
    return `${formatPart(range.start)} – ${formatPart(range.end)}`;
  };

  const canCreate = taskAccess.create && !isNew;
  const defaultLeadId =
    entityType === "lead"
      ? entityId
      : entityType === "client"
        ? (relatedLeadId || entityId)
        : (relatedLeadId || undefined);
  const defaultProjectId = entityType === "project" ? entityId : (relatedProjectId || undefined);
  const defaultWorkerId = entityType === "agency_worker" ? entityId : (relatedAgencyWorkerId || undefined);

  const openComposer = (origin?: ComposerOrigin, dictate = false) => {
    setComposerOrigin(origin);
    setComposerDictate(dictate);
    setComposerReturned(false);
    setComposerOpen(true);
  };
  const closeComposer = () => {
    setComposerOpen(false);
    setComposerDictate(false);
    setComposerReturned(true);
  };

  // Picker project list
  const projectsForPicker = useMemo(() => {
    if (entityType === "project") {
      const current = projects.find((p) => p.id === entityId);
      if (current) return projects;
      return [
        {
          id: entityId,
          name: entityName || "Current Project",
          projectTypeId: "default",
          status: "in_progress",
        } as unknown as Project,
        ...projects,
      ];
    }
    return projects;
  }, [projects, entityType, entityId, entityName]);

  const toggleDone = async (task: Task) => {
    if (isClickUpTask(task) || !canEditTask(task, currentUser, taskAccess)) return;
    let conclusion: string | undefined;
    if (needsConclusionToFinish(task, doneTaskState(taskStates), taskStates)) {
      const written = await askConclusion(task);
      if (written === null) return;
      conclusion = written;
    }
    setTasks((prev) =>
      prev.map((tk) => {
        if (tk.id !== task.id) return tk;
        const toggled = toggleTaskDone(tk, taskStates, myName);
        return conclusion !== undefined ? { ...toggled, conclusion } : toggled;
      }),
    );
  };

  // The status chip: a state picked from the list, with the same conclusion prompt as the round check.
  const changeStatus = async (task: Task, status: string) => {
    if (status === task.status || task.archived || isClickUpTask(task) || !canEditTask(task, currentUser, taskAccess)) return;
    let conclusion: string | undefined;
    if (needsConclusionToFinish(task, status, taskStates)) {
      const written = await askConclusion(task);
      if (written === null) return;
      conclusion = written;
    }
    const nowDone = isDoneTaskState(status, taskStates);
    setTasks((prev) =>
      prev.map((tk) =>
        tk.id !== task.id
          ? tk
          : {
              ...tk,
              status,
              completedBy: nowDone ? myName || undefined : undefined,
              completedAt: nowDone ? localStampStr(new Date()) : undefined,
              ...(conclusion !== undefined ? { conclusion } : {}),
            },
      ),
    );
  };

  // Hold-to-confirm already asked; the Undo toast is the safety net. The server
  // delete is deferred until the undo window closes (see deleteTasksWithUndo).
  const deleteTask = (task: Task) => {
    if (isClickUpTask(task) || !canDeleteTask(task, currentUser, taskAccess)) return;
    deleteTasksWithUndo({ allTasks: tasks, targets: [task], setTasks, lang: userLanguage });
  };

  const formatCreated = (task: Task) => {
    const raw = getTaskCreationDate(task);
    const [y, m, d] = (raw || "").split("-").map(Number);
    if (!y || !m || !d) return raw || "—";
    const date = new Date(y, m - 1, d);
    return date.toLocaleDateString(locale, {
      day: "numeric",
      month: "short",
      ...(y !== new Date().getFullYear() ? { year: "numeric" } : {}),
    });
  };

  if (!taskAccess.view) {
    return (
      <div className="flex-1 flex items-center justify-center text-ui font-semibold text-slate-400 py-12">
        {t("You do not have access to tasks.", "Nemáte prístup k úlohám.", "Nincs hozzáférése a feladatokhoz.")}
      </div>
    );
  }

  const rowCtx: EntityTaskRowContext = {
    t,
    userLanguage,
    locale,
    taskStates,
    taskStateColors,
    taskAccess,
    currentUser,
    recurringTemplates,
    dateBasis,
    nowStamp: localStampStr(new Date()),
    multipleClickUpLists,
    recentIds,
    collapsedParents,
    onToggleParent: (taskId) =>
      setCollapsedParents((prev) => {
        const next = new Set(prev);
        if (next.has(taskId)) next.delete(taskId);
        else next.add(taskId);
        return next;
      }),
    onToggleDone: (task) => void toggleDone(task),
    onChangeStatus: (task, status) => void changeStatus(task, status),
    onOpen: (task, chat = false) => {
      setEditingChat(chat);
      setEditingTask(task);
    },
    onDelete: deleteTask,
    getCreatedLabel: formatCreated,
  };

  const renderGroupRow = (row: GroupedTaskRow) => (
    <React.Fragment key={row.task.id}>
      <EntityTaskRow
        task={row.task}
        ctx={rowCtx}
        orphanParentTitle={row.orphanParentTitle}
        subtaskCount={row.subtasks.length}
      />
      {row.subtasks.length > 0 && !collapsedParents.has(row.task.id) && (
        <li key={`${row.task.id}-subtasks`} className="list-none border-t border-gray-100">
          <ul className="ml-9 border-l-2 border-violet-200/80">
            {row.subtasks.map((sub) => (
              <EntityTaskRow key={sub.id} task={sub} ctx={rowCtx} isSubtask />
            ))}
          </ul>
        </li>
      )}
    </React.Fragment>
  );

  const emptyText =
    allFiltered.length === 0 && dateFilter !== "all"
      ? dateBasis === "created"
        ? t(
            "No tasks match this creation date filter.",
            "Tomuto filtru dátumu vytvorenia nezodpovedajú žiadne úlohy.",
            "Nincsenek feladatok a kiválasztott létrehozási időszakban.",
          )
        : t(
            "No tasks match this date filter.",
            "Tomuto filtru termínov nezodpovedajú žiadne úlohy.",
            "Nincsenek feladatok a kiválasztott időszakban.",
          )
      : completed.length > 0 && archived.length === 0
        ? t("All tasks in this view are completed.", "Všetky úlohy v tomto zobrazení sú hotové.", "Minden feladat befejeződött ebben a nézetben.")
        : finished.length > 0
          ? t("No open tasks in this view.", "V tomto zobrazení nie sú žiadne otvorené úlohy.", "Ebben a nézetben nincs nyitott feladat.")
          : canCreate
            ? t("No tasks yet — write the first one above.", "Zatiaľ žiadne úlohy — napíšte prvú vyššie.", "Még nincs feladat — írja be az elsőt fent.")
            : t("No tasks available.", "Žiadne úlohy k dispozícii.", "Nincsenek elérhető feladatok.");

  return (
    <div style={entityAccentStyle("tasks")} className="flex-1 min-h-0 ws-lg:overflow-y-auto pr-0 ws-lg:pr-1">
      <SurfaceOrBare bare={bare}>
        <section aria-labelledby="entity-tasks-title">
          {/* Header: "Tasks N" and the composer bar (or the composer itself, opened below). */}
          <div className="flex flex-wrap items-center gap-2 px-4 py-3">
            <h2 id="entity-tasks-title" className="mr-auto flex items-center gap-2 type-card-title text-gray-900">
              {t("Tasks", "Úlohy", "Feladatok")}
              <span className="inline-flex h-5 items-center rounded-full border border-gray-200 bg-gray-100 px-2 text-micro font-semibold tabular-nums text-gray-600">
                {open.length}
              </span>
            </h2>
            {taskAccess.create && !isNew && !composerOpen && (
              <div className="ml-auto">
                <TaskComposerBar
                  compact
                  canCreate={canCreate}
                  systemLanguage={userLanguage}
                  returned={composerReturned}
                  onCreate={(origin) => openComposer(origin, false)}
                  onDictate={(origin) => openComposer(origin, true)}
                />
              </div>
            )}
          </div>

          {taskAccess.create && isNew && (
            <p className="border-t border-gray-100 bg-gray-50 px-4 py-3 text-ui font-medium text-gray-500">
              {t(
                "Save this entity first, then add its tasks here.",
                "Najprv túto položku uložte, potom sem pridajte jej úlohy.",
                "Először mentse el az entitást, utána adja hozzá a feladatait.",
              )}
            </p>
          )}

          {taskAccess.create && !isNew && composerOpen && (
            <div className="border-t border-gray-100 p-3">
              <QuickTaskModal
                inline
                compact
                tasks={tasks}
                leads={leads}
                projects={projectsForPicker}
                users={users}
                taskStates={taskStates}
                systemLanguage={userLanguage}
                currentUserName={myName}
                mailConfigured={mailConfigured}
                agencyEnabled={agencyEnabled}
                initialRelatedLeadId={defaultLeadId}
                initialRelatedProjectId={defaultProjectId}
                initialRelatedAgencyWorkerId={defaultWorkerId}
                origin={composerOrigin}
                startDictation={composerDictate}
                onCreate={(created) => {
                  setTasks((prev) => [...created, ...prev]);
                  setRecentIds(new Set(created.map((tk) => tk.id)));
                }}
                onClose={closeComposer}
              />
            </div>
          )}

          <EntityTasksFilterBar
            t={t}
            dateFilter={dateFilter}
            setDateFilter={setDateFilter}
            dateBasis={dateBasis}
            setDateBasis={setDateBasis}
            customStart={customStart}
            customEnd={customEnd}
            setCustomStart={setCustomStart}
            setCustomEnd={setCustomEnd}
            rangeLabel={formatDateRangeLabel(activeRange)}
          />

          {/* Open tasks */}
          <div className="border-t border-gray-100 px-4 pb-2 pt-2.5 type-overline text-gray-500">
            {t("Open tasks", "Otvorené úlohy", "Nyitott feladatok")}
          </div>
          {open.length > 0 ? (
            <ul data-testid="entity-tasks-open">{openGroups.map(renderGroupRow)}</ul>
          ) : (
            <div className="border-t border-gray-100 px-4 py-6 text-center text-ui font-medium text-gray-400">{emptyText}</div>
          )}

          {/* Completed: strikethrough, clearly visible */}
          {completed.length > 0 && (
            <>
              <EntityTaskGroupToggle
                label={t("Completed", "Dokončené", "Befejezett")}
                count={completed.length}
                open={showFinished}
                onToggle={() => setShowFinished((v) => !v)}
              />
              {showFinished && <ul data-testid="entity-tasks-completed">{completedGroups.map(renderGroupRow)}</ul>}
            </>
          )}

          {/* Archived: hidden by hand, each keeps its own status */}
          {archived.length > 0 && (
            <>
              <EntityTaskGroupToggle
                label={t("Archived", "Archivované", "Archivált")}
                count={archived.length}
                open={showArchived}
                onToggle={() => setShowArchived((v) => !v)}
              />
              {showArchived && <ul data-testid="entity-tasks-archived">{archivedGroups.map(renderGroupRow)}</ul>}
            </>
          )}
        </section>
      </SurfaceOrBare>

      {conclusionDialog}

      {/* Task Edit Drawer */}
      {editingTask && (
        <LinkedTaskDrawer
          task={editingTask}
          tasks={tasks}
          setTasks={setTasks}
          leads={leads}
          projects={projectsForPicker}
          users={users}
          language={userLanguage}
          taskStates={taskStates}
          taskStateColors={taskStateColors}
          taskAccess={taskAccess}
          currentUser={currentUser}
          mailConfigured={mailConfigured}
          agencyEnabled={agencyEnabled || entityType === "agency_worker"}
          initialChatOpen={editingChat || undefined}
          onClose={() => setEditingTask(null)}
        />
      )}
    </div>
  );
};
