import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  CheckSquare,
  Hash,
  Link2,
  Lock,
  Save,
  UserCheck,
  X,
} from "lucide-react";
import type { Lead, Project, RecurringTaskTemplate, Task, TaskFile, TaskRecurrence, Ticket, UserProfile } from "../types";
import type { Language } from "../utils/translations";
import type { TimeDeps } from "./timeTracking/shared";
import { taskStateLabel, type Translate } from "../utils/taskLabels";
import { taskCategoryOptions } from "../utils/taskCategory";
import { convertTaskToRecurring } from "../utils/recurringTasks";
import { parseCreatedStamp } from "./tasks/panel/taskSidePanelState";
import { useStickyBackAnchor } from "./shell/StickyBackContext";
import { projectDisplayName } from "../utils/projects";
import { isClientRecord, recordHref } from "../utils/clientRecord";
import { staleLeadIdsForTasks } from "../utils/taskLeadPicker";
import { doneTaskState, isDoneTaskState, localStampStr } from "../utils/projectTasks";
import {
  canArchiveTask,
  canDeleteTask,
  canEditTask,
  canViewTask,
  isTaskCreatedBy,
  type TaskAccess,
} from "../utils/taskSelectors";
import { archiveTasksWithUndo, deleteTasksWithUndo } from "../utils/taskActions";
import { deadlineChange, minDeadlineFor, taskCreatedDate } from "../utils/taskDeadline";
import {
  CONCLUSION_MAX,
  cleanConclusion,
  canUntickConclusion,
  conclusionSourceAfterEdit,
  hasConclusion,
  needsConclusionToFinish,
  showsConclusionField,
} from "../utils/taskConclusion";
import { ConclusionAiMark } from "./tasks/ConclusionAiMark";
import { formatDateLocalized } from "../utils/localTime";
import { entityAccentStyle } from "../utils/entityAccent";
import { isClickUpTask } from "../utils/clickupTasks";
import {
  blockNotesToPlainText,
  parseNotesToBlocks,
  removeTagFromDescription,
  serializeTaskDescription,
} from "../utils/blockNotes";
import { uploadTaskFile } from "../utils/taskFilesApi";
import { useTaskSettings } from "../hooks/useTaskSettings";
import { BlockEditor } from "./BlockEditor";
import { extractTagsFromText, type MentionEntity } from "./TaskPillText";
import { TaskTagMentionInput } from "./TaskTagMentionInput";
import { conclusionHint } from "./TaskConclusionToggle";
import { StickySaveBar } from "./ui/StickySaveBar";
import { useTaskConclusionPrompt, type ConclusionTransition } from "./TaskConclusionDialog";
import { TaskEmailReminderField } from "./TaskEmailReminderField";
import { TaskWhatsAppMarks } from "./WhatsAppChip";
import { ClickUpTaskBadge } from "./projects/ClickUpTaskBadge";
import { AgencyWorkerSelect } from "./agency/AgencyWorkerSelect";
import { CustomSelect, type DropdownOption } from "./ui/CustomSelect";
import { ClientSelect } from "./ui/ClientSelect";
import { TaskSwitchRow } from "./tasks/controls/TaskSwitchRow";
import { TaskRepeatField } from "./tasks/detail/TaskRepeatField";
import { TaskTimeCard } from "./tasks/detail/TaskTimeCard";
import { TaskActivityPanel } from "./tasks/TaskActivityPanel";
import { TaskDescriptionFullscreenModal } from "./tasks/TaskDescriptionFullscreenModal";
import { TaskFilePreviewModal } from "./tasks/TaskFilePreviewModal";
import { TaskDetailMoreMenu } from "./tasks/detail/TaskDetailMoreMenu";
import { TaskEditDrawer } from "./TaskEditDrawer";
import { TaskPropertiesStrip } from "./tasks/detail/TaskPropertiesStrip";
import { EntityDevSpecsPanel } from "./devSpecs/EntityDevSpecsPanel";
import { TaskAcceptanceCriteriaSection } from "./tasks/TaskAcceptanceCriteriaSection";
import { TaskCompletionGuardModal } from "./tasks/TaskCompletionGuardModal";
import { completeTaskWithSubtasks, getTaskGraph, type TaskChainGraph } from "../utils/advancedTasksApi";
import { rollupSubtaskCounts } from "../utils/taskTree";
import { GitBranch } from "lucide-react";

interface TaskDetailViewProps {
  taskId: string;
  tasks: Task[];
  setTasks: React.Dispatch<React.SetStateAction<Task[]>>;
  leads: Lead[];
  projects: Project[];
  tickets: Ticket[];
  users: UserProfile[];
  taskStates: string[];
  taskStateColors?: Record<string, string>;
  systemLanguage: Language;
  currentUser?: UserProfile;
  taskAccess: TaskAccess;
  mailConfigured?: boolean;
  agencyEnabled?: boolean;
  leadStageGroups?: Record<string, string>;
  leadStateParents?: Record<string, string>;
  canManageDevSpecs?: boolean;
  onBackToTasks: () => void;
  /** Time tracking's app wiring, for the Time tracking card's timer bar (null when the module is off). */
  timeDeps?: TimeDeps | null;
  /** The recurring series. Without both of these the "Repeat" row is hidden. */
  recurringTasks?: RecurringTaskTemplate[];
  setRecurringTasks?: React.Dispatch<React.SetStateAction<RecurringTaskTemplate[]>>;
}

const CARD = "rounded-lg border border-gray-200 bg-white shadow-2xs";
const FIELD_LABEL = "type-label text-gray-600";
const OPEN_LINK = "type-meta font-semibold text-entity-text hover:underline inline-flex items-center gap-0.5";
const SELECT_TRIGGER =
  "h-9 w-full justify-between gap-2 rounded-md border border-gray-200 bg-white px-3 text-left text-ui font-medium text-gray-800 shadow-2xs hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring";

export const TaskDetailView: React.FC<TaskDetailViewProps> = ({
  taskId,
  tasks,
  setTasks,
  leads,
  projects,
  tickets,
  users,
  taskStates,
  taskStateColors = {},
  systemLanguage,
  currentUser,
  canManageDevSpecs = false,
  taskAccess,
  mailConfigured,
  agencyEnabled = false,
  leadStageGroups,
  leadStateParents,
  onBackToTasks,
  timeDeps,
  recurringTasks,
  setRecurringTasks,
}) => {
  const t: Translate = (en, sk, hu) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;
  const { ref: backBtnRef, isStuck: isBackStuck } = useStickyBackAnchor({
    onBack: onBackToTasks,
    label: t("Back to Tasks", "Späť na úlohy", "Vissza a feladatokhoz"),
  });

  const task = useMemo(
    () => tasks.find((tk) => String(tk.id) === String(taskId)),
    [tasks, taskId],
  );

  const currentUserName = currentUser?.name || "";
  const isVisible = Boolean(
    task &&
      taskAccess.view &&
      (canViewTask(task, currentUser, taskAccess.viewAll) || isTaskCreatedBy(task, currentUser ?? currentUserName)),
  );

  const [draft, setDraft] = useState<Task | null>(task ?? null);
  const [descVersion, setDescVersion] = useState(0);
  const [filesRefreshKey, setFilesRefreshKey] = useState(0);
  const [insertFileSignal, setInsertFileSignal] = useState<{ nonce: number; file: TaskFile } | null>(null);
  const [fullscreenDescOpen, setFullscreenDescOpen] = useState(false);
  const [previewFile, setPreviewFile] = useState<TaskFile | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  /** The series the task becomes on "Save changes" (null = the switch is off). */
  const [repeat, setRepeat] = useState<TaskRecurrence | null>(null);
  /** The series template open in the sidebar's template mode ("Upraviť sériu"). */
  const [editingSeriesId, setEditingSeriesId] = useState<string | null>(null);
  const [descToolbar, setDescToolbar] = useState<HTMLDivElement | null>(null);
  const [chainGraph, setChainGraph] = useState<TaskChainGraph | null>(null);
  const [chainRefreshTick, setChainRefreshTick] = useState(0);
  const [completionGuardOpen, setCompletionGuardOpen] = useState(false);
  const [pendingCompletion, setPendingCompletion] = useState<{ conclusion?: string } | null>(null);
  const [guardBusy, setGuardBusy] = useState(false);
  const { offerConclusion } = useTaskSettings();
  const { ask: askConclusion, dialog: conclusionDialog } = useTaskConclusionPrompt(systemLanguage);

  useEffect(() => {
    const bump = () => setChainRefreshTick((n) => n + 1);
    window.addEventListener("ccrm-task-chains-updated", bump);
    return () => window.removeEventListener("ccrm-task-chains-updated", bump);
  }, []);

  useEffect(() => {
    if (!task?.id) {
      setChainGraph(null);
      return;
    }
    let alive = true;
    getTaskGraph(task.id)
      .then((g) => {
        if (alive) setChainGraph(g);
      })
      .catch(() => {
        if (alive) setChainGraph(null);
      });
    return () => {
      alive = false;
    };
  }, [task?.id, task?.status, chainRefreshTick]);

  useEffect(() => {
    setDraft(task ?? null);
    setDescVersion((v) => v + 1);
    setRepeat(null);
  }, [task?.id]);

  // Keep live comment/reaction/file counters synced into the draft even while editing other fields
  useEffect(() => {
    if (!task) return;
    setDraft((prev) =>
      prev && prev.id === task.id
        ? {
            ...prev,
            commentCount: task.commentCount,
            reactions: task.reactions,
            fileCount: task.fileCount,
            archived: task.archived,
          }
        : prev,
    );
  }, [task?.id, task?.commentCount, task?.reactions, task?.fileCount, task?.archived]);

  const effectiveUser = useMemo<Pick<UserProfile, "name" | "role">>(
    () => currentUser ?? users.find((u) => u.name === currentUserName) ?? { name: currentUserName, role: "" },
    [currentUser, users, currentUserName],
  );

  const handleTaskMetaChange = useCallback(
    (id: string, patch: { commentCount?: number; reactions?: Record<string, string[]> | null; fileCount?: number }) => {
      setDraft((prev) => (prev && prev.id === id ? { ...prev, ...patch } : prev));
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("ccrm-task-meta-patch", { detail: { taskId: id, ...patch } }));
      }
    },
    [],
  );

  const isClickUp = task ? isClickUpTask(task) : false;
  const { openPrereqList, hiddenOpenPrereqCount } = useMemo(() => {
    if (!chainGraph) return { openPrereqList: [] as Array<{ id: string; title: string; status: string }>, hiddenOpenPrereqCount: 0 };
    const byId = new Map(tasks.map((tk) => [tk.id, tk]));
    const merged = new Map<string, { id: string; title: string; status: string }>();
    for (const p of chainGraph.open_prerequisites ?? []) {
      merged.set(p.id, { id: p.id, title: p.title, status: p.status });
    }
    for (const p of chainGraph.prerequisites ?? []) {
      if (!merged.has(p.id)) merged.set(p.id, { id: p.id, title: p.title, status: p.status });
    }
    const open: Array<{ id: string; title: string; status: string }> = [];
    for (const p of merged.values()) {
      const live = byId.get(p.id);
      const liveStatus = live?.status ?? p.status;
      if (!isDoneTaskState(liveStatus, taskStates)) {
        open.push({ id: p.id, title: live?.title || p.title, status: liveStatus });
      }
    }
    const hidden =
      typeof chainGraph.open_prerequisites_total === "number"
        ? Math.max(0, chainGraph.open_prerequisites_total - (chainGraph.open_prerequisites?.length ?? 0))
        : chainGraph.locked_by_prerequisites &&
            (chainGraph.open_prerequisites?.length ?? 0) === 0 &&
            (chainGraph.prerequisites?.length ?? 0) === 0
          ? 1
          : 0;
    return { openPrereqList: open, hiddenOpenPrereqCount: hidden };
  }, [chainGraph, tasks, taskStates]);
  const isLockedByPrereq = Boolean(
    task &&
      !isDoneTaskState(task.status, taskStates) &&
      (openPrereqList.length > 0 || hiddenOpenPrereqCount > 0),
  );
  const canEdit = Boolean(task && !isClickUp && !isLockedByPrereq && canEditTask(task, currentUser, taskAccess));
  const canArchive = Boolean(task && !isClickUp && canArchiveTask(task, currentUser));
  const canDelete = Boolean(task && !isClickUp && canDeleteTask(task, currentUser, taskAccess));

  const handleDescriptionFileUpload = useCallback(
    async (file: File): Promise<TaskFile | null> => {
      if (!task || !canEdit) return null;
      try {
        const res = await uploadTaskFile(task.id, file);
        setFilesRefreshKey((k) => k + 1);
        handleTaskMetaChange(task.id, { fileCount: res.fileCount });
        return res.file;
      } catch (err) {
        (window as any).showToast?.(
          err instanceof Error
            ? err.message
            : t("File upload failed.", "Nahrávanie súboru zlyhalo.", "Fájlfeltöltés sikertelen."),
          "error",
        );
        return null;
      }
    },
    [task?.id, canEdit, handleTaskMetaChange],
  );

  const handleInsertFileIntoDescription = useCallback((file: TaskFile) => {
    setInsertFileSignal({ nonce: Date.now() + Math.random(), file });
  }, []);
  const handleInsertFileHandled = useCallback((nonce: number) => {
    setInsertFileSignal((prev) => (prev?.nonce === nonce ? null : prev));
  }, []);

  const leadsById = useMemo(() => {
    const map = new Map<string, Lead>();
    for (const l of leads) map.set(String(l.id), l);
    return map;
  }, [leads]);

  const projectsById = useMemo(() => {
    const map = new Map<string, Project>();
    for (const p of projects) map.set(String(p.id), p);
    return map;
  }, [projects]);

  const ticketIndex = useMemo(() => {
    const byId = new Map<string, Ticket>();
    const byNumber = new Map<string, Ticket>();
    for (const tk of tickets) {
      byId.set(String(tk.id), tk);
      if (tk.ticketNumber) {
        const key = tk.ticketNumber.toLowerCase();
        if (!byNumber.has(key)) byNumber.set(key, tk);
      }
    }
    return { byId, byNumber };
  }, [tickets]);

  const untitledProjectLabel =
    systemLanguage === "sk"
      ? "Projekt bez názvu"
      : systemLanguage === "hu"
        ? "Névtelen projekt"
        : "Untitled project";

  const mentionEntities: MentionEntity[] = useMemo(() => {
    const list: MentionEntity[] = [];
    users.forEach((u) => {
      list.push({ id: u.name, name: u.name, type: "user", detail: u.role || "Team member" });
    });
    projects.forEach((p) => {
      const lead = p.leadId ? leadsById.get(String(p.leadId)) : undefined;
      const name = projectDisplayName(p, lead ? [lead] : [], untitledProjectLabel);
      list.push({ id: p.id, name, type: "project", detail: p.status || "Project" });
    });
    leads.forEach((l) => {
      if (isClientRecord(l)) {
        list.push({ id: l.id, name: l.name, type: "client", detail: l.city || "Client" });
      } else {
        list.push({ id: l.id, name: l.name, type: "lead", detail: l.status || "Lead" });
      }
    });
    return list;
  }, [users, projects, leads, leadsById, untitledProjectLabel]);

  const projectOptions = useMemo<DropdownOption[]>(() => {
    const opts: DropdownOption[] = [
      { value: "", label: t("-- None --", "-- Žiadny --", "-- Nincs --") },
      ...projects.map((p) => {
        const lead = p.leadId ? leadsById.get(String(p.leadId)) : undefined;
        return {
          value: p.id,
          label: projectDisplayName(p, lead ? [lead] : [], untitledProjectLabel),
          group: "projects",
        };
      }),
    ];
    const selectedId = draft?.relatedProjectId;
    if (selectedId && !projectsById.has(String(selectedId))) {
      opts.push({
        value: selectedId,
        label: t("Removed project", "Odstránený projekt", "Törölt projekt"),
        group: "projects",
      });
    }
    return opts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, projectsById, leadsById, draft?.relatedProjectId, untitledProjectLabel, systemLanguage]);

  const ticketOptions = useMemo<DropdownOption[]>(() => [
    { value: "", label: t("-- None --", "-- Žiadny --", "-- Nincs --") },
    ...tickets.map((tk) => ({
      value: tk.id,
      label: `${tk.ticketNumber} — ${tk.subject || tk.title || ""}`,
      group: "tickets",
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [tickets, systemLanguage]);

  if (!task || !draft || !isVisible) {
    return (
      <div style={entityAccentStyle("tasks")} data-testid="task-detail-not-found" className="max-w-3xl mx-auto py-16 px-4 text-center space-y-4">
        <div className="mx-auto h-14 w-14 rounded-2xl bg-entity-subtle text-entity-text border border-entity-border flex items-center justify-center">
          <CheckSquare className="h-7 w-7" />
        </div>
        <h1 className="type-page-title text-gray-900">
          {t("Task not found", "Úloha sa nenašla", "A feladat nem található")}
        </h1>
        <p className="text-ui text-gray-500">
          {t(
            "This task may have been deleted or you do not have permission to view it.",
            "Táto úloha mohla byť odstránená alebo na jej zobrazenie nemáte oprávnenie.",
            "Ezt a feladatot törölhették, vagy nincs jogosultsága a megtekintéséhez.",
          )}
        </p>
        <button
          type="button"
          onClick={onBackToTasks}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-entity-solid text-white text-ui font-semibold hover:opacity-90 cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t("Back to Tasks", "Späť na úlohy", "Vissza a feladatokhoz")}</span>
        </button>
      </div>
    );
  }

  const update = (patch: Partial<Task>) =>
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));

  const combinedTags = Array.from(
    new Set([
      ...(draft.tags || []),
      ...extractTagsFromText(draft.title),
      ...extractTagsFromText(blockNotesToPlainText(draft.description)),
    ]),
  );

  const canUntick = canUntickConclusion(task, effectiveUser);
  const conclusionToggleDisabled = !canEdit || (!canUntick && Boolean(task.requiresConclusion));
  const draftIsDone = isDoneTaskState(draft.status, taskStates);
  const showConclusion = showsConclusionField(task, draft, draftIsDone);
  const minDeadline = minDeadlineFor(task);
  const draftPostpones = Boolean(draft.deadline && task.deadline && draft.deadline > task.deadline);
  const stateColor = (st: string) => taskStateColors[st] || "#64748b";
  const transitionTo = (toStatus: string): ConclusionTransition => ({
    from: { label: taskStateLabel(task.status, t), color: stateColor(task.status) },
    to: { label: taskStateLabel(toStatus, t), color: stateColor(toStatus) },
  });

  const resolvedTicketId = draft.relatedTicketId ?? task.relatedTicketId ?? "";
  const linkedTicket = resolvedTicketId
    ? ticketIndex.byId.get(String(resolvedTicketId)) ?? ticketIndex.byNumber.get(resolvedTicketId.toLowerCase())
    : undefined;
  const linkedLead = draft.relatedLeadId
    ? leadsById.get(String(draft.relatedLeadId))
    : undefined;

  const isDirty = JSON.stringify(draft) !== JSON.stringify(task) || repeat !== null;

  /** Store `next` as the task: the list, the draft, a toast. */
  const commit = (next: Task, series?: TaskRecurrence | null) => {
    const sanitizedRequiresConclusion =
      !canUntick && task.requiresConclusion ? true : next.requiresConclusion ? true : undefined;
    const nextTask: Task = {
      ...next,
      ...deadlineChange(task, next.deadline),
      requiresConclusion: sanitizedRequiresConclusion,
      conclusion: cleanConclusion(next.conclusion ?? ""),
      // A rewritten conclusion loses the "via AI assistant" mark (the server decides the same on save).
      conclusionSource: conclusionSourceAfterEdit(task, next.conclusion),
      tags: combinedTags,
    };
    if (series && setRecurringTasks) {
      // The same conversion as the task list's sidebar: one template, and the task becomes its first occurrence.
      const { template, updatedTask } = convertTaskToRecurring(nextTask, series);
      setRecurringTasks((prev) => [template, ...(prev || [])]);
      setTasks((prev) => prev.map((tk) => (tk.id === updatedTask.id ? updatedTask : tk)));
      setDraft(updatedTask);
      setRepeat(null);
      (window as any).showToast?.(
        t("Task converted to recurring series", "Úloha bola zmenená na opakovanú sériu", "A feladat ismétlődő sorozattá lett alakítva"),
        "success",
      );
      return;
    }
    setTasks((prev) => prev.map((tk) => (tk.id === nextTask.id ? nextTask : tk)));
    setDraft(nextTask);
    (window as any).showToast?.(t("Task saved", "Úloha uložená", "Feladat elmentve"), "success");
  };

  const titleMissing = () => {
    if (draft.title.trim()) return false;
    (window as any).showToast?.(t("Task title is required.", "Názov úlohy je povinný.", "A feladat címe kötelező."), "warning");
    return true;
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canEdit || titleMissing()) return;
    let next = draft;
    // The status was moved to done by hand: the conclusion is asked for before saving.
    if (needsConclusionToFinish({ ...task, requiresConclusion: draft.requiresConclusion, conclusion: draft.conclusion }, draft.status, taskStates)) {
      const conclusion = await askConclusion(draft, transitionTo(draft.status));
      if (conclusion === null) return;
      next = { ...draft, conclusion };
    }
    commit(next, repeat);
  };

  const openPrereqTitles = useMemo(
    () => openPrereqList.map((p) => p.title),
    [openPrereqList],
  );
  const subtaskRollup = useMemo(
    () => (task ? rollupSubtaskCounts(tasks, task.id, (st) => isDoneTaskState(st, taskStates)) : { total: 0, done: 0, open: 0 }),
    [tasks, task?.id, taskStates],
  );

  const performComplete = (conclusion?: string) => {
    if (!task || !draft) return;
    const doneState = doneTaskState(taskStates);
    commit({
      ...draft,
      status: doneState,
      completedBy: currentUserName || undefined,
      completedAt: localStampStr(new Date()),
      conclusion,
    });
  };

  /** "Complete": the task goes to the done state with every pending edit, asking for the conclusion first when it needs one. */
  const handleComplete = async () => {
    if (!canEdit || titleMissing()) return;
    const doneState = doneTaskState(taskStates);
    let conclusion = draft.conclusion;
    if (draft.requiresConclusion && !hasConclusion(draft)) {
      const written = await askConclusion(draft, transitionTo(doneState));
      if (written === null) return;
      conclusion = written;
    }
    if (openPrereqTitles.length > 0 || subtaskRollup.open > 0) {
      setPendingCompletion({ conclusion });
      setCompletionGuardOpen(true);
      return;
    }
    performComplete(conclusion);
  };

  const handleAssignEntity = (entity: MentionEntity) => {
    if (entity.type === "user") {
      const currentUsers = draft.assignedUsers || [];
      if (!currentUsers.includes(entity.id)) {
        update({ assignedUsers: [...currentUsers, entity.id], owner: draft.owner || entity.id });
      }
    } else if (entity.type === "project") {
      update({ relatedProjectId: entity.id });
    } else if (entity.type === "client" || entity.type === "lead") {
      update({ relatedLeadId: entity.id });
    }
  };

  const hashHref = `#task-${encodeURIComponent(task.id)}`;
  const createdOn = taskCreatedDate(task);
  const createdTime = parseCreatedStamp(task.createdAt)?.time ?? "";
  const linkedProject = draft.relatedProjectId ? projectsById.get(String(draft.relatedProjectId)) : undefined;
  const linkedProjectLead = linkedProject?.leadId ? leadsById.get(String(linkedProject.leadId)) : undefined;
  const copyLink = async () => {
    const fullUrl =
      typeof window !== "undefined" ? `${window.location.origin}${window.location.pathname}${hashHref}` : hashHref;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // ignore
    }
  };
  const leadKind = linkedLead && isClientRecord(linkedLead) ? "clients" : "leads";

  return (
    <div style={entityAccentStyle("tasks")} data-testid="task-detail-view" className="w-full px-4 sm:px-6 py-4 sm:py-6 flex flex-col gap-4">
      {/* Header: back, title and meta, actions */}
      <header className="flex flex-wrap items-start gap-3 border-b border-gray-200 pb-4">
        <button
          ref={backBtnRef}
          type="button"
          data-testid="task-detail-back-btn"
          onClick={onBackToTasks}
          aria-label={t("Back to Tasks", "Späť na úlohy", "Vissza a feladatokhoz")}
          title={t("Back to Tasks", "Späť na úlohy", "Vissza a feladatokhoz")}
          aria-hidden={isBackStuck || undefined}
          tabIndex={isBackStuck ? -1 : undefined}
          className={`grid size-9 shrink-0 place-items-center rounded-md border border-gray-200 bg-white text-gray-500 shadow-2xs transition-[opacity,transform,background-color,color] duration-150 hover:bg-gray-50 hover:text-gray-800 active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring ${isBackStuck ? "opacity-0 pointer-events-none" : ""}`}
        >
          <ArrowLeft className="size-4" />
        </button>

        <div className="flex min-w-0 grow-[999] basis-105 flex-col gap-1">
          <TaskTagMentionInput
            value={draft.title}
            disabled={!canEdit}
            maxLength={255}
            onChange={(val) => update({ title: val })}
            existingTags={combinedTags}
            onTagAdded={(tag) => {
              const current = draft.tags || [];
              if (!current.includes(tag)) update({ tags: [...current, tag] });
            }}
            mentionEntities={mentionEntities}
            onAssignEntity={handleAssignEntity}
            ariaLabel={t("Task title", "Názov úlohy", "Feladat címe")}
            placeholder={t("Task title…", "Názov úlohy…", "Feladat címe…")}
            className="-mx-1.5 w-[calc(100%+0.75rem)] rounded-md border border-transparent bg-transparent px-1.5 py-0.5 type-page-title text-gray-900 outline-none transition-colors placeholder:text-gray-300 hover:border-gray-200 focus:border-entity-solid focus:bg-white focus:ring-2 focus:ring-entity-ring disabled:hover:border-transparent"
            required
          />
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 type-meta text-gray-500">
            {createdOn && (
              <span data-testid="task-created-on">
                {t("Created", "Vytvorené", "Létrehozva")} {formatDateLocalized(createdOn, systemLanguage)}
                {createdTime ? ` ${systemLanguage === "hu" ? "" : `${t("at", "o", "")} `}${createdTime}` : ""}
                {task.createdBy ? ` · ${task.createdBy}` : ""}
              </span>
            )}
            {linkedLead && (
              <>
                {createdOn && <span aria-hidden="true">·</span>}
                <a href={recordHref(linkedLead)} style={entityAccentStyle(leadKind)} className="inline-flex items-center gap-1.5 font-semibold text-entity-text hover:underline">
                  {linkedLead.name}
                  <span className="rounded-full border border-entity-border bg-entity-subtle px-1.5 text-micro font-semibold uppercase tracking-wider">
                    {isClientRecord(linkedLead) ? t("Client", "Klient", "Ügyfél") : "Lead"}
                  </span>
                </a>
              </>
            )}
            {linkedProject && (
              <>
                {(createdOn || linkedLead) && <span aria-hidden="true">·</span>}
                <a
                  href={`#project-${encodeURIComponent(linkedProject.id)}`}
                  style={entityAccentStyle("projects")}
                  className="inline-flex items-center gap-1.5 font-semibold text-entity-text hover:underline"
                >
                  {projectDisplayName(linkedProject, linkedProjectLead ? [linkedProjectLead] : [], untitledProjectLabel)}
                  <span className="rounded-full border border-entity-border bg-entity-subtle px-1.5 text-micro font-semibold uppercase tracking-wider">
                    {t("Project", "Projekt", "Projekt")}
                  </span>
                </a>
              </>
            )}
            {draft.archived && (
              <span className="rounded-full bg-amber-100 px-2 text-micro font-bold text-amber-800">{t("Archived", "Archivované", "Archivált")}</span>
            )}
            {isClickUp && <ClickUpTaskBadge task={task} showListName showLink userLanguage={systemLanguage} />}
            {task.externalSource === "waai" && <TaskWhatsAppMarks task={task} userLanguage={systemLanguage} />}
            {combinedTags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 rounded-md border border-entity-border bg-entity-subtle px-1.5 type-overline text-entity-text"
              >
                <Hash className="size-2.5 opacity-70" />
                <span>{tag}</span>
                {canEdit && (
                  <button
                    type="button"
                    aria-label={t(`Remove tag ${tag}`, `Odstrániť tag ${tag}`, `${tag} címke eltávolítása`)}
                    onClick={() => {
                      const tagRegex = new RegExp(`#${tag}\\b`, "gi");
                      setDescVersion((v) => v + 1);
                      update({
                        tags: (draft.tags || []).filter((tItem) => tItem !== tag),
                        title: draft.title.replace(tagRegex, "").trim(),
                        description: removeTagFromDescription(draft.description, tag),
                      });
                    }}
                    className="ml-0.5 hover:text-rose-600 cursor-pointer"
                  >
                    <X className="size-2.5" />
                  </button>
                )}
              </span>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isClickUp && (
            <button
              type="button"
              data-testid="task-detail-open-advanced-btn"
              onClick={() => {
                if (typeof window !== "undefined") {
                  window.location.hash = `#tasks/advanced/${encodeURIComponent(task.id)}`;
                }
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-indigo-200 bg-indigo-50 px-3 text-ui font-semibold text-indigo-700 shadow-2xs transition-all hover:bg-indigo-100 cursor-pointer"
            >
              <GitBranch className="size-4" />
              <span className="hidden sm:inline">{t("Advanced view", "Pokročilé", "Haladó nézet")}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="task-detail-copy-link-btn"
            onClick={() => void copyLink()}
            aria-label={copiedLink ? t("Copied link", "Odkaz skopírovaný", "Link másolva") : t("Copy link", "Kopírovať odkaz", "Link másolása")}
            title={copiedLink ? t("Copied link", "Odkaz skopírovaný", "Link másolva") : t("Copy link", "Kopírovať odkaz", "Link másolása")}
            className="grid size-9 shrink-0 place-items-center rounded-md border border-gray-200 bg-white text-gray-500 shadow-2xs transition-all hover:bg-gray-50 hover:text-gray-800 active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring"
          >
            {copiedLink ? <Check className="size-4 text-emerald-600" /> : <Link2 className="size-4" />}
          </button>

          <TaskDetailMoreMenu
            title={draft.title}
            archived={Boolean(draft.archived)}
            canArchive={canArchive}
            canDelete={canDelete}
            onArchive={() => archiveTasksWithUndo({ targets: [task], setTasks, lang: systemLanguage })}
            onUnarchive={() => {
              const next = { ...draft, archived: false };
              setTasks((prev) => prev.map((tk) => (tk.id === next.id ? next : tk)));
            }}
            onDelete={() =>
              deleteTasksWithUndo({ allTasks: tasks, targets: [task], setTasks, lang: systemLanguage, onApplied: onBackToTasks })
            }
            lang={systemLanguage}
            t={t}
          />

          {/* Hidden while the repeat switch is on, as in the sidebar: completing and then saving would convert a done task. */}
          {repeat === null && !isDoneTaskState(task.status, taskStates) && (canEdit || isLockedByPrereq) && (
            <button
              type="button"
              disabled={isLockedByPrereq}
              data-testid="task-detail-complete-btn"
              onClick={() => void handleComplete()}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-ui font-semibold text-gray-700 shadow-2xs transition-all hover:bg-gray-50 hover:text-gray-900 active:scale-[0.98] cursor-pointer disabled:cursor-not-allowed disabled:border-amber-300 disabled:bg-amber-50 disabled:text-amber-800 disabled:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring"
            >
              {isLockedByPrereq ? <Lock className="size-4" /> : <CheckCircle2 className="size-4" />}
              {isLockedByPrereq ? t("Locked", "Zamknuté", "Zárolva") : t("Complete", "Dokončiť", "Befejezés")}
            </button>
          )}

          {!isClickUp && (
            <button
              type="button"
              data-testid="task-detail-save-btn"
              data-dirty={isDirty ? "true" : "false"}
              disabled={!canEdit}
              onClick={() => void handleSave()}
              className={`inline-flex h-9 items-center gap-2 rounded-md bg-entity-solid px-3.5 text-ui font-semibold text-white shadow-2xs transition-all active:scale-[0.98] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring focus-visible:ring-offset-2 ${
                isDirty && canEdit ? "save-dirty-pulse hover:opacity-95" : "opacity-90 hover:opacity-100"
              }`}
            >
              <Save className="size-4" />
              {t("Save Changes", "Uložiť zmeny", "Módosítások mentése")}
            </button>
          )}
        </div>
      </header>

      {isLockedByPrereq && (
        <div
          data-testid="task-locked-banner"
          className="mb-4 flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-ui text-amber-950"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold">
              <Lock className="size-4 text-amber-700" />
              {t(
                "This task is locked until its prerequisite(s) are completed.",
                "Táto úloha je zamknutá, kým sa nedokončia predchádzajúce úlohy.",
                "Ez a feladat zárolva van, amíg az előfeltételek el nem készülnek.",
              )}
            </span>
            <button
              type="button"
              onClick={() => {
                if (typeof window !== "undefined") {
                  window.location.hash = `#tasks/advanced/${encodeURIComponent(task.id)}`;
                }
              }}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 text-caption font-semibold text-amber-900 hover:bg-amber-100"
            >
              <GitBranch className="size-3.5" />
              {t("Open flow builder", "Otvoriť tok úloh", "Folyamat szerkesztése")}
            </button>
          </div>
          {openPrereqList.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {openPrereqList.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    window.location.hash = `task-${encodeURIComponent(p.id)}`;
                  }}
                  className="inline-flex max-w-60 cursor-pointer items-center gap-1 truncate rounded border border-amber-300 bg-white px-2 py-0.5 text-caption font-semibold text-amber-900 hover:bg-amber-100"
                >
                  <span className="truncate">{p.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <TaskPropertiesStrip
        task={task}
        draft={draft}
        update={update}
        canEdit={canEdit}
        taskStates={taskStates}
        taskStateColors={taskStateColors}
        users={users}
        currentUserName={currentUserName}
        minDeadline={minDeadline}
        postpones={draftPostpones}
        lang={systemLanguage}
        t={t}
      />

      <div className="grid grid-cols-1 items-start gap-4 ws-xl:grid-cols-[minmax(0,1fr)_minmax(calc(var(--spacing)*110),46%)]">
        <form onSubmit={(e) => void handleSave(e)} className="flex min-w-0 flex-col gap-4">
          {/* Description */}
          <section className={`${CARD} flex flex-col gap-3 p-5`}>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <h2 className="type-card-title text-gray-900">{t("Description", "Popis", "Leírás")}</h2>
              <div ref={setDescToolbar} className="flex flex-wrap" />
            </div>
            <div className="min-h-[18rem] rounded-md transition-colors focus-within:ring-2 focus-within:ring-entity-ring sm:pl-10">
              <BlockEditor
                key={`detail-${draft.id}-${descVersion}`}
                fillHeight
                readOnly={!canEdit}
                initialBlocks={parseNotesToBlocks(draft.description)}
                onChange={(blocks) => update({ description: serializeTaskDescription(blocks) })}
                systemLanguage={systemLanguage}
                exportTitle={draft.title}
                onUploadFile={canEdit ? handleDescriptionFileUpload : undefined}
                onPreviewFile={setPreviewFile}
                insertFileSignal={!fullscreenDescOpen ? insertFileSignal : null}
                onInsertFileHandled={handleInsertFileHandled}
                toolbarTarget={descToolbar}
                onOpenFullscreen={() => {
                  setInsertFileSignal(null);
                  setFullscreenDescOpen(true);
                }}
                placeholder={t(
                  "Write detailed task notes... (type '/' for blocks or /file)",
                  "Napíšte podrobný popis úlohy... (napíšte '/' pre bloky alebo /file)",
                  "Írja be a részletes leírást... ('/' a blokkokhoz vagy /file)",
                )}
              />
            </div>
            {canEdit && (
              <p className="type-meta text-gray-500">
                {t("Type '/' for blocks & /file · drag-drop or paste files", "Napíšte „/“ pre bloky a /file · presuňte alebo vložte súbory", "Írjon '/' jelet a blokkokhoz és /file-hoz · húzzon be vagy illesszen be fájlokat")}
              </p>
            )}

            {(offerConclusion || draft.requiresConclusion) && (
              <TaskSwitchRow
                density="card"
                tooltip={conclusionToggleDisabled && task.requiresConclusion ? undefined : conclusionHint(t)}
                checked={Boolean(draft.requiresConclusion)}
                disabled={conclusionToggleDisabled}
                testId="task-requires-conclusion"
                onChange={(next) => {
                  if (!next && !canUntick && task.requiresConclusion) return;
                  update({ requiresConclusion: next || undefined });
                }}
                title={t("Requires conclusion", "Vyžaduje záver", "Záró összegzés szükséges")}
                hint={t(
                  "Whoever completes the task must write a short conclusion.",
                  "Pri dokončení musí ten, kto úlohu uzatvára, napísať krátky záver.",
                  "A feladat lezárójának rövid összegzést kell írnia.",
                )}
              />
            )}

            {showConclusion && (
              <label className="grid gap-1.5">
                <span className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <span className={FIELD_LABEL}>{t("Conclusion", "Záver", "Összegzés")}</span>
                    <ConclusionAiMark task={task} shownText={draft.conclusion ?? ""} t={t} />
                  </span>
                  {draft.requiresConclusion && draftIsDone && canEdit && (
                    <span className="type-meta text-rose-600">{t("Required to complete", "Povinné pre dokončenie", "A befejezéshez kötelező")}</span>
                  )}
                </span>
                <textarea
                  rows={3}
                  maxLength={CONCLUSION_MAX}
                  value={draft.conclusion ?? ""}
                  disabled={!canEdit}
                  data-testid="task-detail-conclusion"
                  onChange={(e) => update({ conclusion: e.target.value })}
                  placeholder={t(
                    "A short note or report on how the task was finished…",
                    "Krátka poznámka o tom, ako úloha dopadla…",
                    "Rövid beszámoló a feladat lezárásáról…",
                  )}
                  className="w-full resize-none rounded-md border border-gray-200 px-3 py-2 type-body outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50"
                />
              </label>
            )}
          </section>

          {/* Details */}
          <fieldset disabled={!canEdit} className={`${CARD} flex min-w-0 flex-col gap-3.5 p-5`}>
            <legend className="sr-only">{t("Details", "Detaily", "Részletek")}</legend>
            <h2 className="type-card-title text-gray-900">{t("Details", "Detaily", "Részletek")}</h2>
            <div className="grid grid-cols-1 gap-x-6 gap-y-3.5 ws-md:grid-cols-2">
              <label className="grid min-w-0 gap-1.5">
                <span className={FIELD_LABEL}>{t("Start date", "Dátum začiatku", "Kezdő dátum")}</span>
                <input
                  type="date"
                  value={draft.startDate || ""}
                  onChange={(e) => update({ startDate: e.target.value })}
                  className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-ui tabular-nums shadow-2xs outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50"
                />
              </label>

              <div className="grid min-w-0 gap-1.5">
                <span className={FIELD_LABEL}>{t("Category", "Kategória", "Kategória")}</span>
                <CustomSelect
                  unstyled
                  value={draft.category || ""}
                  disabled={!canEdit}
                  onChange={(v) => update({ category: v || null })}
                  options={taskCategoryOptions(t)}
                  className={SELECT_TRIGGER}
                />
              </div>

              <TaskRepeatField
                task={draft}
                recurrence={repeat}
                onRecurrenceChange={setRepeat}
                canEdit={canEdit}
                templates={recurringTasks}
                canConvert={Boolean(recurringTasks && setRecurringTasks)}
                onEditSeries={recurringTasks && setRecurringTasks ? setEditingSeriesId : undefined}
                lang={systemLanguage}
                t={t}
              />

              <div className="grid min-w-0 gap-1.5">
                <span className="flex items-center justify-between gap-2">
                  <span className={FIELD_LABEL}>{t("Lead / client", "Lead / klient", "Lead / ügyfél")}</span>
                  {linkedLead && (
                    <a href={recordHref(linkedLead)} className={OPEN_LINK}>
                      {isClientRecord(linkedLead) ? t("Open client", "Otvoriť klienta", "Ügyfél megnyitása") : t("Open lead", "Otvoriť lead", "Lead megnyitása")}
                      <ArrowUpRight className="size-3" />
                    </a>
                  )}
                </span>
                <ClientSelect
                  leads={leads}
                  excludeIds={staleLeadIdsForTasks(
                    leads,
                    projects,
                    leadStageGroups,
                    leadStateParents,
                    draft.relatedLeadId || task.relatedLeadId || undefined,
                  )}
                  value={draft.relatedLeadId || ""}
                  disabled={!canEdit}
                  onChange={(v) => {
                    const leadId = v || undefined;
                    setDraft((prev) =>
                      prev ? { ...prev, relatedLeadId: leadId, isLocking: leadId ? prev.isLocking : false } : prev,
                    );
                  }}
                  showCity={false}
                  showKind
                  addKind="lead"
                  noneLabel={t("-- None --", "-- Žiadny --", "-- Nincs --")}
                />
              </div>

              <div className="grid min-w-0 gap-1.5">
                <span className="flex items-center justify-between gap-2">
                  <span className={FIELD_LABEL}>{t("Project", "Projekt", "Projekt")}</span>
                  {draft.relatedProjectId && (
                    <a href={`#project-${encodeURIComponent(draft.relatedProjectId)}`} className={OPEN_LINK}>
                      {t("Open project", "Otvoriť projekt", "Projekt megnyitása")}
                      <ArrowUpRight className="size-3" />
                    </a>
                  )}
                </span>
                <CustomSelect
                  unstyled
                  searchable
                  value={draft.relatedProjectId || ""}
                  disabled={!canEdit}
                  onChange={(v) => update({ relatedProjectId: v || undefined })}
                  options={projectOptions}
                  groups={[{ id: "projects", label: t("Projects", "Projekty", "Projektek"), pageSize: 50 }]}
                  className={SELECT_TRIGGER}
                />
              </div>

              {(tickets.length > 0 || resolvedTicketId) && (
                <div className="grid min-w-0 gap-1.5">
                  <span className="flex items-center justify-between gap-2">
                    <span className={FIELD_LABEL}>{t("Support ticket", "Podporný tiket", "Támogatási jegy")}</span>
                    {resolvedTicketId && (
                      <a href={`#tickets/${encodeURIComponent(linkedTicket?.id || resolvedTicketId)}`} className={OPEN_LINK}>
                        {t("Open ticket", "Otvoriť tiket", "Jegy megnyitása")}
                        <ArrowUpRight className="size-3" />
                      </a>
                    )}
                  </span>
                  <CustomSelect
                    unstyled
                    searchable
                    value={resolvedTicketId}
                    disabled={!canEdit}
                    onChange={(v) => update({ relatedTicketId: v || undefined })}
                    options={ticketOptions}
                    groups={[{ id: "tickets", label: t("Support tickets", "Podporné tikety", "Támogatási jegyek"), pageSize: 50 }]}
                    className={SELECT_TRIGGER}
                  />
                </div>
              )}

              {agencyEnabled && (
                <div className="grid min-w-0 gap-1.5">
                  <span className={`${FIELD_LABEL} flex items-center gap-1`}>
                    <UserCheck className="size-3.5 text-emerald-600" />
                    {t("Rented employee", "Prenajatý zamestnanec", "Kölcsönzött munkavállaló")}
                  </span>
                  <AgencyWorkerSelect
                    value={draft.relatedAgencyWorkerId || ""}
                    onChange={(v) => update({ relatedAgencyWorkerId: v || undefined })}
                    lang={systemLanguage}
                    disabled={!canEdit}
                  />
                </div>
              )}

              {draft.relatedLeadId && (
                <div className="grid min-w-0 gap-1.5">
                  <span className={FIELD_LABEL}>{t("Pipeline", "Pipeline", "Folyamat")}</span>
                  <TaskSwitchRow
                    density="inline"
                    icon={<Lock />}
                    title={t("Block pipeline stage", "Zablokovať fázu pipeline", "Folyamat szakasz zárolása")}
                    checked={draft.isLocking || false}
                    disabled={!canEdit}
                    testId="task-detail-pipeline-lock"
                    onChange={(next) => update({ isLocking: next })}
                  />
                </div>
              )}
            </div>
          </fieldset>

          {/* The timer bar needs the full width to stay on one line, so the cards stack */}
          <div className="grid grid-cols-1 gap-4">
            {/* Time tracking: overview + this task's timer bar */}
            <TaskTimeCard draft={draft} canEdit={canEdit} users={users} timeDeps={timeDeps} onChange={update} className={CARD} t={t} />

            {/* Acceptance Criteria Checklist */}
            <section className={`${CARD} p-4`}>
              <TaskAcceptanceCriteriaSection
                items={draft.acceptanceCriteria ?? []}
                onChange={(acceptanceCriteria) => update({ acceptanceCriteria })}
                canEdit={canEdit}
                systemLanguage={systemLanguage}
              />
            </section>

            {/* Linked Developer Specifications */}
            <EntityDevSpecsPanel
              entityType="task"
              entityId={task.id}
              systemLanguage={systemLanguage}
              canManage={canManageDevSpecs}
              compact
            />

            {/* Subtasks & Chain Summary */}
            {(subtaskRollup.total > 0 || openPrereqTitles.length > 0 || (chainGraph?.queued_followups?.length ?? 0) > 0) && (
              <section className={`${CARD} flex min-w-0 flex-col gap-2 p-4`} data-testid="task-chain-summary">
                <div className="flex items-center justify-between">
                  <h2 className="type-card-title text-gray-900">
                    {t("Subtasks & chain", "Podúlohy a reťazec", "Alfeladatok és lánc")}
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window !== "undefined") {
                        window.location.hash = `#tasks/advanced/${encodeURIComponent(task.id)}`;
                      }
                    }}
                    className="text-caption font-semibold text-indigo-700 hover:underline cursor-pointer"
                  >
                    {t("Edit flow", "Upraviť tok", "Folyamat")}
                  </button>
                </div>
                {subtaskRollup.total > 0 && (
                  <div className="text-ui text-slate-600 tabular-nums">
                    {t("Subtasks progress:", "Postup podúloh:", "Alfeladatok állapota:")}{" "}
                    <span className="font-semibold text-slate-900">
                      {subtaskRollup.done}/{subtaskRollup.total}
                    </span>
                  </div>
                )}
                {openPrereqTitles.length > 0 && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-ui font-medium text-rose-800">
                    {t(
                      `Waiting on ${openPrereqTitles.length} prerequisite(s)`,
                      `Čaká na ${openPrereqTitles.length} predchádzajúce úlohy`,
                      `${openPrereqTitles.length} előfeltételre vár`,
                    )}
                  </div>
                )}
                {(chainGraph?.queued_followups?.length ?? 0) > 0 && (
                  <div className="text-caption text-indigo-700">
                    {t(
                      `${chainGraph!.queued_followups.filter((r) => !r.fired_at).length} queued follow-up task(s) on Done`,
                      `${chainGraph!.queued_followups.filter((r) => !r.fired_at).length} nadväzujúcich úloh po dokončení`,
                      `${chainGraph!.queued_followups.filter((r) => !r.fired_at).length} követő feladat kész után`,
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Reminders */}
            {!isClickUp && (
              <section className={`${CARD} flex min-w-0 flex-col gap-2.5 p-5`}>
                <h2 className="type-card-title text-gray-900">{t("Remind me", "Pripomenúť mi", "Emlékeztess")}</h2>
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
                  knownTasks={tasks}
                />
              </section>
            )}
          </div>
          {!isClickUp && canEdit && (
            <StickySaveBar
              dirty={isDirty}
              variant="floating"
              testId="task-detail-sticky-save-btn"
              barTestId="task-detail-sticky-save-bar"
              label={t("Save Changes", "Uložiť zmeny", "Módosítások mentése")}
              t={t}
            />
          )}
        </form>

        {/* Activity, chat, history and files: as tall as its content, up to the screen, then the stream scrolls
            (a fixed height left a large empty band under a short thread). The minimum leaves room for the
            emoji pickers, which open upwards from the composer inside this clipped card. */}
        <div className={`${CARD} flex max-h-[70dvh] min-h-112 flex-col overflow-hidden [&>*]:flex-1 ws-xl:sticky ws-xl:top-4 ws-xl:max-h-[calc(100dvh-2rem)]`}>
          <TaskActivityPanel
            task={draft}
            users={users}
            currentUserName={currentUserName}
            currentUserRole={effectiveUser.role}
            systemLanguage={systemLanguage}
            taskStates={taskStates}
            taskStateColors={taskStateColors}
            mentionEntities={mentionEntities}
            onTaskMetaChange={handleTaskMetaChange}
            canEdit={canEdit}
            filesRefreshKey={filesRefreshKey}
            onInsertFileIntoDescription={canEdit ? handleInsertFileIntoDescription : undefined}
            onPreviewFile={setPreviewFile}
            hideCollapseButton
          />
        </div>
      </div>

      <TaskDescriptionFullscreenModal
        open={fullscreenDescOpen}
        title={draft.title}
        taskId={task.id}
        description={draft.description}
        systemLanguage={systemLanguage}
        currentUserName={currentUserName}
        currentUserRole={effectiveUser.role}
        canEdit={canEdit}
        filesRefreshKey={filesRefreshKey}
        insertFileSignal={fullscreenDescOpen ? insertFileSignal : null}
        onInsertFileHandled={handleInsertFileHandled}
        onChangeDescription={(blocks) => update({ description: serializeTaskDescription(blocks) })}
        onUploadFile={canEdit ? handleDescriptionFileUpload : undefined}
        onPreviewFile={setPreviewFile}
        onInsertIntoDescription={canEdit ? handleInsertFileIntoDescription : undefined}
        onFilesChanged={({ fileCount }) => handleTaskMetaChange(task.id, { fileCount })}
        onClose={() => {
          setFullscreenDescOpen(false);
          setDescVersion((v) => v + 1);
        }}
      />
      <TaskFilePreviewModal
        file={previewFile}
        systemLanguage={systemLanguage}
        onClose={() => setPreviewFile(null)}
      />
      {conclusionDialog}
      {(() => {
        const template = editingSeriesId ? recurringTasks?.find((r) => r.id === editingSeriesId) : undefined;
        if (!template) return null;
        // The sidebar's template mode, saved through the same template update as the task list's.
        return (
          <TaskEditDrawer
            key={template.id}
            task={template}
            isTemplate
            leads={leads}
            projects={projects}
            tickets={tickets}
            users={users}
            taskStates={taskStates}
            taskStateColors={taskStateColors}
            systemLanguage={systemLanguage}
            currentUser={currentUser}
            currentUserName={currentUserName}
            mailConfigured={mailConfigured}
            agencyEnabled={agencyEnabled}
            canEdit={taskAccess.edit}
            canArchive={false}
            canDelete={false}
            existingTags={Array.from(new Set(tasks.flatMap((tk) => tk.tags || [])))}
            leadStageGroups={leadStageGroups}
            leadStateParents={leadStateParents}
            onSave={() => undefined}
            onSaveTemplate={(updated) => setRecurringTasks?.((prev) => (prev || []).map((r) => (r.id === updated.id ? updated : r)))}
            onClose={() => setEditingSeriesId(null)}
          />
        );
      })()}
      {completionGuardOpen && task && (
        <TaskCompletionGuardModal
          taskTitle={draft.title}
          openSubtasksCount={subtaskRollup.open}
          openPrerequisiteTitles={openPrereqTitles}
          systemLanguage={systemLanguage}
          busy={guardBusy}
          onCancel={() => {
            setCompletionGuardOpen(false);
            setPendingCompletion(null);
          }}
          onMarkDoneAnyway={() => {
            const conc = pendingCompletion?.conclusion;
            setCompletionGuardOpen(false);
            setPendingCompletion(null);
            performComplete(conc);
          }}
          onMarkWithSubtasks={() => {
            setGuardBusy(true);
            completeTaskWithSubtasks(task.id, true)
              .then((res) => {
                const doneSet = new Set(res.completed_task_ids || [task.id]);
                const stamp = localStampStr(new Date());
                setTasks((prev) =>
                  prev.map((tk) =>
                    doneSet.has(tk.id)
                      ? { ...tk, status: res.done_status, completedBy: currentUserName || undefined, completedAt: stamp }
                      : tk,
                  ),
                );
                setCompletionGuardOpen(false);
                setPendingCompletion(null);
              })
              .catch(() => {
                setCompletionGuardOpen(false);
                setPendingCompletion(null);
                performComplete(pendingCompletion?.conclusion);
              })
              .finally(() => setGuardBusy(false));
          }}
        />
      )}
    </div>
  );
};
