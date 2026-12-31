import React, { useCallback, useId, useMemo, useRef, useState } from "react";
import { ArrowUpRight, AlertTriangle, CheckCircle2, GitBranch, Lock, Repeat, ShieldAlert, Trash2 } from "lucide-react";
import type { TaskChainBatchMeta } from "../utils/advancedTasksApi";
import { getTaskLockState, resolveLiveTaskDeps } from "../utils/taskTree";
import { TaskSubtreeSidebar } from "./tasks/panel/TaskSubtreeSidebar";
import type { Lead, Project, Task, Ticket, UserProfile, RecurringTaskTemplate, TaskRecurrence } from "../types";
import type { Language } from "../utils/translations";
import type { DropdownOption } from "./ui/CustomSelect";
import { TaskActivityPanel } from "./tasks/TaskActivityPanel";
import { TaskDescriptionFullscreenModal } from "./tasks/TaskDescriptionFullscreenModal";
import { TaskFilePreviewModal } from "./tasks/TaskFilePreviewModal";
import { TaskRecurrenceFields, createDefaultRecurrence } from "./TaskRecurrenceFields";
import { RecurringOccurrenceDeleteDialog, type OccurrenceDeleteChoice } from "./RecurringOccurrenceDeleteDialog";
import { describeRecurrence } from "../utils/recurringTasks";
import { projectDisplayName } from "../utils/projects";
import { taskProjectOptions } from "../utils/taskProjectOptions";
import { isClientRecord, recordHref } from "../utils/clientRecord";
import { doneTaskState, isDoneTaskState, localStampStr } from "../utils/projectTasks";
import { taskStateLabel, type Translate } from "../utils/taskLabels";
import { TaskTagMentionInput } from "./TaskTagMentionInput";
import { conclusionHint } from "./TaskConclusionToggle";
import { useTaskConclusionPrompt, type ConclusionTransition } from "./TaskConclusionDialog";
import { useTaskSettings } from "../hooks/useTaskSettings";
import {
    CONCLUSION_MAX,
    cleanConclusion,
    needsConclusionToFinish,
    canUntickConclusion,
    conclusionSourceAfterEdit,
    hasConclusion,
    showsConclusionField,
} from "../utils/taskConclusion";
import { ConclusionAiMark } from "./tasks/ConclusionAiMark";
import { extractTagsFromText, type MentionEntity } from "./TaskPillText";
import { blockNotesToPlainText, removeTagFromDescription, serializeTaskDescription } from "../utils/blockNotes";
import { TaskWhatsAppMarks } from "./WhatsAppChip";
import { ClickUpTaskBadge } from "./projects/ClickUpTaskBadge";
import { isClickUpTask } from "../utils/clickupTasks";
import { deadlineChange, minDeadlineFor } from "../utils/taskDeadline";
import { TaskSidePanel } from "./tasks/panel/TaskSidePanel";
import { TaskPanelHeader, type TaskPanelLinkedEntity } from "./tasks/panel/TaskPanelHeader";
import { TaskPanelFooter } from "./tasks/panel/TaskPanelFooter";
import { useTaskPanelClose } from "./tasks/panel/useTaskPanelClose";
import { TaskPropertiesStrip, type TaskPropertyField } from "./tasks/detail/TaskPropertiesStrip";
import { TASK_MORE_MENU_ITEM } from "./tasks/detail/TaskDetailMoreMenu";
import { TaskSwitchRow } from "./tasks/controls/TaskSwitchRow";
import { TaskEditDescription } from "./tasks/edit/TaskEditDescription";
import { TaskEditDetails } from "./tasks/edit/TaskEditDetails";
import { TaskEditReminderSection, TaskEditTimeSection } from "./tasks/edit/TaskEditTimeAndReminders";
import { FIELD_LABEL, PanelSection } from "./tasks/edit/TaskEditParts";
import { useTaskEditFiles } from "./tasks/edit/useTaskEditFiles";
import { TaskAcceptanceCriteriaSection } from "./tasks/TaskAcceptanceCriteriaSection";

/** Still imported from here by the lead gate, the detail page and others. */
export { DeadlineTimePicker } from "./tasks/edit/DeadlineTimePicker";
/** Moved to `utils/taskProjectOptions`; re-exported here for the same reason. */
export { taskProjectOptions };

interface TaskEditDrawerProps {
    /** The task as it is stored; the drawer edits its own copy until Save. */
    task: Task | RecurringTaskTemplate;
    isTemplate?: boolean;
    recurringTemplates?: RecurringTaskTemplate[];
    leads: Lead[];
    projects?: Project[];
    tickets?: Ticket[];
    users: UserProfile[];
    taskStates: string[];
    /** Colour of each state from the task-state settings, keyed by state name; paints the status dropdown. */
    taskStateColors?: Record<string, string>;
    systemLanguage: Language;
    /** Recorded as `completedBy` when the status is moved to a done state here. */
    currentUserName: string;
    /** The signed-in user, for permission checks such as unticking conclusion requirement. */
    currentUser?: UserProfile;
    /** Off, the drawer still opens but every field is read-only. */
    canEdit: boolean;
    canArchive?: boolean;
    canDelete?: boolean;
    /** False when no outgoing mail server is set up; the e-mail reminder then warns. */
    mailConfigured?: boolean;
    /** Every task, for the reminder card's "last custom reminder" suggestion. */
    knownTasks?: ReadonlyArray<Pick<Task, "emailReminders">>;
    /** True when the opt-in Agency & Workforce Leasing module is enabled. */
    agencyEnabled?: boolean;
    existingTags?: string[];
    /** Lead-state settings, to keep closed leads out of the lead / client picker. */
    leadStageGroups?: Record<string, string>;
    leadStateParents?: Record<string, string>;
    onTagClick?: (tag: string) => void;
    onSave: (task: Task) => void;
    onSaveTemplate?: (template: RecurringTaskTemplate) => void;
    onConvertToRecurring?: (task: Task, recurrence: TaskRecurrence) => void;
    onEditSeries?: (templateId: string) => void;
    onDeleteOccurrence?: (task: Task, choice: OccurrenceDeleteChoice) => void;
    onToggleArchive?: (task: Task) => void;
    /** Resolves true once the task is really gone; the drawer only closes then. */
    onDelete?: (task: Task) => Promise<boolean>;
    /** Called when task comment count, reaction counts, or file count change in the activity/files panel. */
    onTaskMetaPatch?: (taskId: string, patch: { commentCount?: number; reactions?: Record<string, string[]> | null; fileCount?: number }) => void;
    /** Open on the "Aktivita a chat" tab below 1024 px (e.g. clicking a board comment badge). */
    initialChatOpen?: boolean;
    /** Full task list for ClickUp-style left subtask tree switching inside the slideout. */
    allTasks?: readonly Task[];
    /** Dependency metadata (`prerequisites` / `blockingTasks`) for the open task. */
    chainMeta?: TaskChainBatchMeta;
    /** Full chain metadata map so subtasks inherit ancestor prerequisite locks. */
    chainMetaById?: Record<string, TaskChainBatchMeta>;
    /** Switches the open slideout to another task (root, subtask, or dependency). */
    onSelectTask?: (task: Task) => void;
    /** Called after the closing animation has played. */
    onClose: () => void;
}

/**
 * The Edit Task sidebar. Shared by the Tasks board, a project's Tasks tab and the lead gate, so a task has
 * the same fields and rules wherever it is opened. It is built from the same controls as the task detail page
 * (`TaskPropertiesStrip`, the detail cards) inside `TaskSidePanel`: two panes from 1024 px, two tabs below.
 * Mount it with `key={task.id}` so switching tasks starts from a fresh copy.
 */
export const TaskEditDrawer: React.FC<TaskEditDrawerProps> = ({
    task,
    leads,
    projects = [],
    tickets = [],
    users,
    taskStates,
    taskStateColors = {},
    systemLanguage,
    currentUserName,
    currentUser,
    canEdit: canEditProp,
    canArchive: canArchiveProp = false,
    canDelete: canDeleteProp = false,
    mailConfigured,
    knownTasks,
    agencyEnabled = false,
    existingTags = [],
    leadStageGroups,
    leadStateParents,
    isTemplate: isTemplateProp = false,
    recurringTemplates,
    onTagClick,
    onSave,
    onSaveTemplate,
    onConvertToRecurring,
    onEditSeries,
    onDeleteOccurrence,
    onToggleArchive,
    onDelete,
    onTaskMetaPatch,
    initialChatOpen,
    allTasks,
    chainMeta,
    chainMetaById,
    onSelectTask,
    onClose,
}) => {
    const t: Translate = (en, sk, hu) =>
        systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;
    const isTemplate = isTemplateProp || Boolean((task as any).recurrence);
    const isClickUp = !isTemplate && isClickUpTask(task as Task);
    const lockState = useMemo(() => {
        if (isTemplate) return { isLocked: false, openPrerequisites: [] as Array<{ id: string; title: string }> };
        const effectiveMap: Record<string, TaskChainBatchMeta | undefined> =
            chainMetaById ?? (chainMeta ? { [task.id]: chainMeta } : {});
        return getTaskLockState(
            task as Task,
            allTasks ?? [task as Task],
            effectiveMap,
            (st) => isDoneTaskState(st, taskStates),
        );
    }, [isTemplate, chainMetaById, chainMeta, task, allTasks, taskStates]);
    const livePrerequisites = useMemo(
        () => resolveLiveTaskDeps(chainMeta?.prerequisites, allTasks, (st) => isDoneTaskState(st, taskStates)),
        [chainMeta?.prerequisites, allTasks, taskStates],
    );
    const liveBlockingTasks = useMemo(
        () => resolveLiveTaskDeps(chainMeta?.blockingTasks, allTasks, (st) => isDoneTaskState(st, taskStates)),
        [chainMeta?.blockingTasks, allTasks, taskStates],
    );
    const isLockedByPrereq = lockState.isLocked;
    const canEdit = canEditProp && !isClickUp && !isLockedByPrereq;
    const canArchive = canArchiveProp && !isClickUp;
    const canDelete = canDeleteProp && !isClickUp;
    const [draft, setDraft] = useState<Task>(task as Task);
    const showChatPane = !isTemplate && Boolean(draft.id);
    const { closing, requestClose } = useTaskPanelClose(onClose);
    const formId = useId();
    const { ask: askConclusion, dialog: conclusionDialog } = useTaskConclusionPrompt(systemLanguage);

    const handleTaskMetaChange = useCallback(
        (taskId: string, patch: { commentCount?: number; reactions?: Record<string, string[]> | null; fileCount?: number }) => {
            setDraft((prev) => (prev.id === taskId ? { ...prev, ...patch } : prev));
            if (typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent("ccrm-task-meta-patch", { detail: { taskId, ...patch } }));
            }
            onTaskMetaPatch?.(taskId, patch);
        },
        [onTaskMetaPatch],
    );
    const files = useTaskEditFiles({
        taskId: draft.id,
        canUpload: canEdit && !isTemplate && Boolean(draft.id),
        onMetaChange: handleTaskMetaChange,
        t,
    });
    const [descVersion, setDescVersion] = useState(0);
    const [templateRecurrence, setTemplateRecurrence] = useState<TaskRecurrence>(() =>
        (task as any).recurrence ? (task as any).recurrence : createDefaultRecurrence((task as Task).deadline)
    );
    const [makeRepeating, setMakeRepeating] = useState(false);
    const [seriesDialogOpen, setSeriesDialogOpen] = useState(false);
    const recurringSeriesDescription = useMemo(() => {
        if (isTemplate || !(task as Task).recurringSourceId || !recurringTemplates) return undefined;
        const found = recurringTemplates.find((r) => r.id === (task as Task).recurringSourceId);
        return found ? describeRecurrence(found.recurrence, systemLanguage) : undefined;
    }, [isTemplate, task, recurringTemplates, systemLanguage]);
    const { offerConclusion } = useTaskSettings();
    const effectiveUser = useMemo<Pick<UserProfile, "name" | "role">>(
        () => currentUser ?? users.find((u) => u.name === currentUserName) ?? { name: currentUserName, role: "" },
        [currentUser, users, currentUserName],
    );
    const canUntick = canUntickConclusion(task, effectiveUser);
    const conclusionToggleDisabled = !canEdit || (!canUntick && Boolean(task.requiresConclusion));
    // Set once a save was refused for lack of a conclusion, so the box stays
    // marked until it is filled in.
    const [conclusionMissing, setConclusionMissing] = useState(false);
    const conclusionRef = useRef<HTMLTextAreaElement>(null);

    const update = (patch: Partial<Task>) => setDraft((prev) => ({ ...prev, ...patch }));

    const leadsById = useMemo(() => {
        const map = new Map<string, Lead>();
        for (const l of leads) map.set(String(l.id), l);
        return map;
    }, [leads]);

    const projectsById = useMemo(() => {
        const map = new Map<string, Project>();
        for (const p of projects || []) map.set(String(p.id), p);
        return map;
    }, [projects]);

    const ticketIndex = useMemo(() => {
        const byId = new Map<string, Ticket>();
        const byNumber = new Map<string, Ticket>();
        const byTaskId = new Map<string, Ticket>();
        for (const tk of tickets) {
            byId.set(String(tk.id), tk);
            if (tk.ticketNumber) {
                const numKey = tk.ticketNumber.toLowerCase();
                if (!byNumber.has(numKey)) byNumber.set(numKey, tk);
            }
            for (const link of tk.taskLinks || []) {
                const taskId = String(link.taskId);
                if (!byTaskId.has(taskId)) byTaskId.set(taskId, tk);
            }
        }
        return { byId, byNumber, byTaskId };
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
        (projects || []).forEach((p) => {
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

    const combinedTags = useMemo(() => {
        const fromTitle = extractTagsFromText(draft.title);
        const fromDesc = extractTagsFromText(blockNotesToPlainText(draft.description));
        const explicit = draft.tags || [];
        return Array.from(new Set([...explicit, ...fromTitle, ...fromDesc]));
    }, [draft.title, draft.description, draft.tags]);

    const handleAssignEntity = (entity: MentionEntity) => {
        if (entity.type === "user") {
            const currentUsers = draft.assignedUsers || [];
            if (!currentUsers.includes(entity.id)) {
                update({
                    assignedUsers: [...currentUsers, entity.id],
                    owner: draft.owner || entity.id,
                });
            }
        } else if (entity.type === "project") {
            update({ relatedProjectId: entity.id });
        } else if (entity.type === "client" || entity.type === "lead") {
            update({ relatedLeadId: entity.id });
        }
    };

    // A task can point at a project the viewer's list no longer has (deleted in
    // another session); keep it pickable rather than silently showing "None".
    const projectOptions = useMemo(() => {
        const opts: DropdownOption[] = [
            { value: "", label: t("-- None --", "-- Žiadny --", "-- Nincs --") },
            ...(projects || []).map((p) => {
                const lead = p.leadId ? leadsById.get(String(p.leadId)) : undefined;
                return {
                    value: p.id,
                    label: projectDisplayName(p, lead ? [lead] : [], untitledProjectLabel),
                };
            }),
        ];
        if (draft.relatedProjectId && !projectsById.has(String(draft.relatedProjectId))) {
            opts.push({
                value: draft.relatedProjectId,
                label: t("Removed project", "Odstránený projekt", "Törölt projekt"),
            });
        }
        return opts;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projects, projectsById, leadsById, draft.relatedProjectId, untitledProjectLabel, systemLanguage]);

    // Does saving this draft finish a task that still lacks its conclusion?
    // Judged against the stored task, so only a real move to a done state counts.
    const finishingWithoutConclusion = !isTemplate && needsConclusionToFinish(
        { ...(task as Task), requiresConclusion: draft.requiresConclusion, conclusion: draft.conclusion },
        draft.status,
        taskStates,
    );
    const draftIsDone = isDoneTaskState(draft.status, taskStates);
    // A deadline cannot lie before the day the task was created (a series template has no deadline of its own).
    const storedTask = isTemplate ? null : (task as Task);
    const minDeadline = storedTask ? minDeadlineFor(storedTask) : "";
    // The postponement counters follow the stored deadline, so several edits before one Save count once.
    // Every save of a real task goes through here: the deadline history, and the "via AI assistant"
    // mark, which a rewritten conclusion loses (the server decides both the same way).
    const withDeadlineHistory = (next: Task): Task => (storedTask ? { ...next, ...deadlineChange(storedTask, next.deadline), conclusionSource: conclusionSourceAfterEdit(storedTask, next.conclusion) } : next);
    const draftPostpones = Boolean(storedTask && draft.deadline && storedTask.deadline && draft.deadline > storedTask.deadline);
    // The conclusion box shows once it matters: the task holds a conclusion (asked for
    // or not), or it asks for one and is being finished. One rule: showsConclusionField().
    const showConclusion = showsConclusionField(storedTask, draft, draftIsDone);

    const resolvedTicketId = useMemo(() => {
        if (draft.relatedTicketId !== undefined) return draft.relatedTicketId || "";
        if (task.relatedTicketId) return task.relatedTicketId;
        const byLink = ticketIndex.byTaskId.get(String(task.id));
        if (byLink) return byLink.id;
        const m = (task.title || "").match(/\[(TCK-[A-Za-z0-9_-]+)\]/i);
        if (m) {
            const num = m[1].toUpperCase();
            const byNum = ticketIndex.byNumber.get(num.toLowerCase());
            return byNum ? byNum.id : num;
        }
        return "";
    }, [draft.relatedTicketId, task.relatedTicketId, task.id, task.title, ticketIndex]);

    const linkedTicket = useMemo(() => {
        if (!resolvedTicketId) return undefined;
        return (
            ticketIndex.byId.get(String(resolvedTicketId)) ??
            ticketIndex.byNumber.get(resolvedTicketId.toLowerCase())
        );
    }, [resolvedTicketId, ticketIndex]);

    const ticketOptions: DropdownOption[] = useMemo(() => {
        const opts: DropdownOption[] = [
            { value: "", label: t("-- None --", "-- Žiadny --", "-- Nincs --") },
            ...tickets.map((tk) => ({
                value: tk.id,
                label: `${tk.ticketNumber} — ${tk.subject || tk.title || ""}`,
            })),
        ];
        if (resolvedTicketId && !opts.some((o) => o.value === resolvedTicketId)) {
            opts.push({
                value: resolvedTicketId,
                label: linkedTicket ? `${linkedTicket.ticketNumber} — ${linkedTicket.subject || ""}` : resolvedTicketId,
            });
        }
        return opts;
    }, [tickets, resolvedTicketId, linkedTicket, t]);

    const sanitizedRequiresConclusion: true | undefined =
        !canUntick && task.requiresConclusion ? true : draft.requiresConclusion ? true : undefined;
    /** The draft as it is sent: the conclusion cleaned, the flag kept where the viewer may not remove it, the tags merged. */
    const outgoing = (next: Task = draft): Task => ({
        ...next,
        requiresConclusion: sanitizedRequiresConclusion,
        conclusion: cleanConclusion(next.conclusion ?? ""),
        tags: combinedTags,
    });
    const isDirty = isTemplate
        ? JSON.stringify(draft) !== JSON.stringify(task) || JSON.stringify(templateRecurrence) !== JSON.stringify((task as any).recurrence ?? null)
        : JSON.stringify(draft) !== JSON.stringify(task) || makeRepeating;
    /** Edits worth keeping before the sidebar leaves for another view (the full page, archiving). */
    const saveEditsBeforeLeaving = () => {
        if (!isTemplate && canEdit && draft.title.trim() && !finishingWithoutConclusion && JSON.stringify(draft) !== JSON.stringify(task)) {
            onSave(withDeadlineHistory(outgoing()));
        }
    };

    const titleMissing = () => {
        if (draft.title.trim()) return false;
        (window as any).showToast?.(t("Task title is required.", "Názov úlohy je povinný.", "A feladat címe kötelező."), "warning");
        return true;
    };

    const handleSave = () => {
        if (!canEdit || titleMissing()) return;
        if (finishingWithoutConclusion) {
            setConclusionMissing(true);
            conclusionRef.current?.focus();
            (window as any).showToast?.(
                t(
                    "Write the conclusion before completing this task.",
                    "Pred dokončením úlohy napíšte záver.",
                    "A feladat befejezése előtt írja meg az összegzést.",
                ),
                "warning",
            );
            return;
        }
        if (isTemplate && onSaveTemplate) {
            onSaveTemplate({
                ...(task as RecurringTaskTemplate),
                ...draft,
                tags: combinedTags,
                recurrence: templateRecurrence,
            });
            requestClose();
            return;
        }
        if (makeRepeating && onConvertToRecurring) {
            onConvertToRecurring(outgoing(), templateRecurrence);
            requestClose();
            return;
        }
        onSave(withDeadlineHistory(outgoing()));
        requestClose();
    };

    const stateColor = (st: string) => taskStateColors[st] || "#64748b";
    const transitionTo = (toStatus: string): ConclusionTransition => ({
        from: { label: taskStateLabel((task as Task).status, t), color: stateColor((task as Task).status) },
        to: { label: taskStateLabel(toStatus, t), color: stateColor(toStatus) },
    });
    /** "Dokončiť": the task goes to the done state with every pending edit, asking for the conclusion first when it needs one. */
    const handleComplete = async () => {
        if (!canEdit || titleMissing()) return;
        const doneState = doneTaskState(taskStates);
        let conclusion = draft.conclusion;
        if (draft.requiresConclusion && !hasConclusion(draft)) {
            const written = await askConclusion(draft, transitionTo(doneState));
            if (written === null) return;
            conclusion = written;
        }
        onSave(
            withDeadlineHistory(
                outgoing({
                    ...draft,
                    status: doneState,
                    completedBy: currentUserName || undefined,
                    completedAt: localStampStr(new Date()),
                    conclusion,
                }),
            ),
        );
        requestClose();
    };

    const openFullPage = () => {
        saveEditsBeforeLeaving();
        if (typeof window !== "undefined") {
            window.location.hash = `task-${encodeURIComponent(draft.id)}`;
        }
        requestClose();
    };

    const isOccurrence = !isTemplate && Boolean((task as Task).recurringSourceId);
    // An occurrence's Delete asks "this one or the whole rest of the series" instead of the hold-to-confirm.
    const deleteViaSeriesDialog = Boolean(draft.id && canDelete && isOccurrence && onDeleteOccurrence);
    const menu = {
        archived: Boolean(draft.archived),
        canArchive: Boolean(draft.id && canArchive && !isTemplate && onToggleArchive),
        canDelete: Boolean(draft.id && canDelete && onDelete && !deleteViaSeriesDialog),
        // Both parents flip only the stored task's flag, so edits made here before archiving
        // were dropped without a word. Keep them first.
        onArchive: () => {
            saveEditsBeforeLeaving();
            onToggleArchive?.(draft);
            requestClose();
        },
        onUnarchive: () => {
            saveEditsBeforeLeaving();
            onToggleArchive?.(draft);
            requestClose();
        },
        onDelete: async () => {
            const deleted = await onDelete?.(draft);
            if (deleted) requestClose();
        },
    };

    const linkedLead = task.relatedLeadId ? leadsById.get(String(task.relatedLeadId)) : undefined;
    const linkedProject = task.relatedProjectId ? projectsById.get(String(task.relatedProjectId)) : undefined;
    const linkedProjectLead = linkedProject?.leadId ? leadsById.get(String(linkedProject.leadId)) : undefined;
    const linkedEntities: TaskPanelLinkedEntity[] = [
        ...(linkedLead ? [{ kind: isClientRecord(linkedLead) ? ("client" as const) : ("lead" as const), name: linkedLead.name, href: recordHref(linkedLead) }] : []),
        ...(linkedProject
            ? [
                  {
                      kind: "project" as const,
                      name: projectDisplayName(linkedProject, linkedProjectLead ? [linkedProjectLead] : [], untitledProjectLabel),
                      href: `#project-${encodeURIComponent(linkedProject.id)}`,
                  },
              ]
            : []),
    ];
    const removeTag = (tag: string) => {
        const tagRegex = new RegExp(`#${tag}\\b`, "gi");
        setDescVersion((v) => v + 1);
        update({
            tags: (draft.tags || []).filter((x) => x !== tag),
            title: draft.title.replace(tagRegex, "").trim(),
            description: removeTagFromDescription(draft.description, tag),
        });
    };

    const stripFields: TaskPropertyField[] = isTemplate
        ? ["priority", "assignee", "repeat"]
        : makeRepeating
          ? ["status", "priority", "assignee", "timer"]
          : ["status", "priority", "assignee", "deadline", "timer"];
    const showRepeatSwitch = !isTemplate && !isOccurrence && Boolean(onConvertToRecurring);

    const recurrenceFields = (
        <TaskRecurrenceFields
            recurrence={templateRecurrence}
            onChange={setTemplateRecurrence}
            t={t}
            language={systemLanguage}
            deadlineTime={draft.deadlineTime || ""}
            onDeadlineTimeChange={(val) => update({ deadlineTime: val })}
            bordered={false}
        />
    );

    const titleField = (
        <TaskTagMentionInput
            value={draft.title}
            disabled={!canEdit}
            maxLength={255}
            onChange={(val) => update({ title: val })}
            onSubmitOnEnter={handleSave}
            existingTags={existingTags}
            onTagAdded={(tag) => {
                const current = draft.tags || [];
                if (!current.includes(tag)) update({ tags: [...current, tag] });
            }}
            mentionEntities={mentionEntities}
            onAssignEntity={handleAssignEntity}
            ariaLabel={t("Task title", "Názov úlohy", "Feladat címe")}
            placeholder={t("Task title…", "Názov úlohy…", "Feladat címe…")}
            className="-mx-1.5 w-[calc(100%+0.75rem)] rounded-md border border-transparent bg-transparent px-1.5 py-0.5 type-page-title text-gray-900 outline-none transition-colors placeholder:text-gray-300 hover:border-gray-200 focus:border-entity-solid focus:bg-white focus:ring-2 focus:ring-entity-ring disabled:hover:border-transparent"
        />
    );

    const header = (
        <TaskPanelHeader
            kind={isTemplate ? "recurring" : "task"}
            title={draft.title}
            titleSlot={titleField}
            createdAt={task.createdAt}
            createdBy={task.createdBy}
            linkedEntity={linkedEntities}
            tags={combinedTags}
            onRemoveTag={canEdit ? removeTag : undefined}
            onTagClick={
                onTagClick
                    ? (tag) => {
                          requestClose();
                          onTagClick(tag);
                      }
                    : undefined
            }
            meta={
                <>
                    {draft.archived && (
                        <span className="rounded-full bg-amber-100 px-2 text-micro font-bold text-amber-800">{t("Archived", "Archivované", "Archivált")}</span>
                    )}
                    {isClickUp && <ClickUpTaskBadge task={task as Task} showListName showLink={false} userLanguage={systemLanguage} />}
                    {!isTemplate && (task as Task).externalSource === "waai" && <TaskWhatsAppMarks task={task as Task} userLanguage={systemLanguage} />}
                </>
            }
            taskHash={!isTemplate && draft.id ? `task-${encodeURIComponent(draft.id)}` : undefined}
            onOpenFull={!isTemplate && draft.id ? openFullPage : undefined}
            menu={menu}
            menuChildren={
                deleteViaSeriesDialog
                    ? (close) => (
                          <button
                              type="button"
                              role="menuitem"
                              data-testid="task-detail-delete"
                              onClick={() => {
                                  close();
                                  setSeriesDialogOpen(true);
                              }}
                              className={`${TASK_MORE_MENU_ITEM} text-rose-600 hover:bg-rose-50`}
                          >
                              <Trash2 className="size-4 shrink-0" />
                              {t("Delete", "Odstrániť", "Törlés")}
                          </button>
                      )
                    : undefined
            }
            menuWhat={draft.title}
            onClose={requestClose}
            lang={systemLanguage}
            t={t}
        />
    );

    const canComplete = canEdit && !isTemplate && !draftIsDone && !makeRepeating && Boolean(draft.id);
    const footer = isClickUp ? undefined : (
        <TaskPanelFooter
            saveType="submit"
            saveFormId={formId}
            saveDisabled={!canEdit}
            saveTestId="task-drawer-save-btn"
            dirty={isDirty}
            onSecondary={canComplete ? () => void handleComplete() : undefined}
            secondaryTestId="task-drawer-complete-btn"
            t={t}
        />
    );

    const main = (
        <form
            id={formId}
            onSubmit={(e) => {
                e.preventDefault();
                handleSave();
            }}
            className="flex flex-col"
        >
            {isClickUp && (
                <div
                    className="mx-5 mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-200 bg-violet-50/70 px-3 py-2.5 type-meta font-medium text-violet-900"
                    data-testid="task-drawer-clickup-banner"
                >
                    <span>
                        {t(
                            "Mirrored from ClickUp (read-only). Edit details in ClickUp; track hours below.",
                            "Zrkadlené z ClickUpu (iba na čítanie). Detaily upravte v ClickUpe; čas sledujte nižšie.",
                            "ClickUpból tükrözve (csak olvasható). A részleteket a ClickUpban szerkessze; az időt alább rögzítheti.",
                        )}
                    </span>
                    {(task as Task).externalUrl && (
                        <a
                            href={(task as Task).externalUrl || undefined}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-violet-300 bg-white px-2.5 py-1 type-meta font-semibold text-violet-700 transition-colors hover:bg-violet-50"
                        >
                            <ArrowUpRight className="size-3.5" />
                            {t("Open in ClickUp", "Otvoriť v ClickUpe", "Megnyitás ClickUpban")}
                        </a>
                    )}
                </div>
            )}
            {isOccurrence && (
                <div
                    data-testid="task-drawer-series-banner"
                    className="mx-5 mb-4 flex items-center justify-between gap-3 rounded-lg border border-entity-border bg-entity-subtle p-3 type-meta font-semibold text-entity-text"
                >
                    <span className="flex min-w-0 items-center gap-2">
                        <Repeat className="size-4 shrink-0" aria-hidden="true" />
                        <span className="min-w-0">
                            {recurringSeriesDescription || t("Part of a recurring series", "Súčasť opakovanej série", "Egy ismétlődő sorozat része")}
                        </span>
                    </span>
                    {onEditSeries && (
                        <button
                            type="button"
                            onClick={() => onEditSeries((task as Task).recurringSourceId!)}
                            className="shrink-0 cursor-pointer font-bold underline hover:opacity-80"
                        >
                            {t("Edit series", "Upraviť sériu", "Sorozat szerkesztése")}
                        </button>
                    )}
                </div>
            )}

            {!isTemplate && isLockedByPrereq && (
                <div
                    data-testid="task-locked-banner"
                    className="mx-5 mb-4 flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-3 text-ui text-amber-950"
                >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-bold">
                            <Lock className="size-4 text-amber-700" />
                            {t(
                                "Task is locked until prerequisite(s) are completed.",
                                "Úloha je zamknutá, kým sa nedokončia predchádzajúce úlohy.",
                                "A feladat zárolva van, amíg az előfeltételek el nem készülnek.",
                            )}
                        </span>
                        <button
                            type="button"
                            onClick={() => {
                                if (typeof window !== "undefined") {
                                    window.location.hash = `#tasks/advanced/${encodeURIComponent(draft.id)}`;
                                }
                                requestClose();
                            }}
                            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-amber-300 bg-white px-2 text-caption font-semibold text-amber-900 hover:bg-amber-100"
                        >
                            <GitBranch className="size-3.5" />
                            {t("Edit dependencies", "Upraviť väzby", "Függőségek")}
                        </button>
                    </div>
                    {lockState.openPrerequisites.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                            {lockState.openPrerequisites.map((p) => (
                                <button
                                    key={p.id || p.title}
                                    type="button"
                                    onClick={() => {
                                        if (!p.id) return;
                                        const found = allTasks?.find((tk) => tk.id === p.id);
                                        if (found && onSelectTask) {
                                            onSelectTask(found);
                                        } else {
                                            window.location.hash = `task-${encodeURIComponent(p.id)}`;
                                            requestClose();
                                        }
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
            {!isTemplate && (livePrerequisites.length > 0 || liveBlockingTasks.length > 0) && (
                <div className="mx-5 mb-4 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2.5 text-caption">
                    {livePrerequisites.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 font-bold uppercase text-amber-800">
                                <AlertTriangle className="size-3" />
                                {t("Blocked by", "Blokujú", "Blokkolja")}:
                            </span>
                            {livePrerequisites.map((p) => (
                                <button
                                    key={p.id}
                                    type="button"
                                    onClick={() => {
                                        const found = allTasks?.find((tk) => tk.id === p.id);
                                        if (found && onSelectTask) {
                                            saveEditsBeforeLeaving();
                                            onSelectTask(found);
                                        } else {
                                            window.location.hash = `task-${encodeURIComponent(p.id)}`;
                                        }
                                    }}
                                    className={`inline-flex max-w-60 cursor-pointer items-center gap-1 truncate rounded border px-1.5 py-0.5 font-semibold ${
                                        p.isDone ? "border-emerald-200 bg-emerald-50 text-emerald-700 line-through" : "border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100"
                                    }`}
                                >
                                    {p.isDone && <CheckCircle2 className="size-3 shrink-0" />}
                                    <span className="truncate">{p.title}</span>
                                </button>
                            ))}
                        </div>
                    )}
                    {liveBlockingTasks.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 font-bold uppercase text-indigo-700">
                                <ShieldAlert className="size-3" />
                                {t("Blocking", "Blokuje", "Ezt blokkolja")}:
                            </span>
                            {liveBlockingTasks.map((b) => (
                                <button
                                    key={b.id}
                                    type="button"
                                    onClick={() => {
                                        const found = allTasks?.find((tk) => tk.id === b.id);
                                        if (found && onSelectTask) {
                                            saveEditsBeforeLeaving();
                                            onSelectTask(found);
                                        } else {
                                            window.location.hash = `task-${encodeURIComponent(b.id)}`;
                                        }
                                    }}
                                    className={`inline-flex max-w-60 cursor-pointer items-center gap-1 truncate rounded border px-1.5 py-0.5 font-semibold ${
                                        b.isDone ? "border-slate-200 bg-slate-100 text-slate-500 line-through" : "border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
                                    }`}
                                >
                                    <span className="truncate">{b.title}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            )}
            <TaskPropertiesStrip
                task={task as Task}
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
                fields={stripFields}
                density="panel"
                recurrence={isTemplate ? templateRecurrence : undefined}
                quickPicks
            />

            {isTemplate && (
                <PanelSection title={t("Repeat settings", "Nastavenie opakovania", "Ismétlés beállításai")} testId="task-drawer-repeat-settings">
                    <fieldset disabled={!canEdit} className="m-0 min-w-0 border-0 p-0">
                        {recurrenceFields}
                    </fieldset>
                </PanelSection>
            )}

            <TaskEditDescription
                draft={draft}
                update={update}
                canEdit={canEdit}
                canUpload={canEdit && !isTemplate && Boolean(draft.id)}
                descVersion={descVersion}
                files={files}
                systemLanguage={systemLanguage}
                t={t}
            >
                {/* Offered while the setting is on; a task that already carries
                    the flag keeps showing it, so it can still be switched off. */}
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
                        hint={
                            !canUntick && task.requiresConclusion
                                ? t(
                                      "Only the task's creator or an Admin can remove the conclusion requirement.",
                                      "Požiadavku na záver môže zrušiť iba tvorca úlohy alebo administrátor.",
                                      "A záró összegzés követelményét csak a feladat létrehozója vagy egy adminisztrátor távolíthatja el.",
                                  )
                                : t(
                                      "Whoever completes the task must write a short conclusion.",
                                      "Pri dokončení musí ten, kto úlohu uzatvára, napísať krátky záver.",
                                      "A feladat lezárójának rövid összegzést kell írnia.",
                                  )
                        }
                    />
                )}
                {!isTemplate && showConclusion && (
                    <label className="grid gap-1.5">
                        <span className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5">
                                <span className={FIELD_LABEL}>{t("Conclusion", "Záver", "Összegzés")}</span>
                                {storedTask && <ConclusionAiMark task={storedTask} shownText={draft.conclusion ?? ""} t={t} />}
                            </span>
                            {draft.requiresConclusion && draftIsDone && canEdit && (
                                <span className="type-meta text-rose-600">{t("Required to complete", "Povinné pre dokončenie", "A befejezéshez kötelező")}</span>
                            )}
                        </span>
                        <textarea
                            ref={conclusionRef}
                            data-testid="task-conclusion-input"
                            rows={3}
                            maxLength={CONCLUSION_MAX}
                            value={draft.conclusion ?? ""}
                            disabled={!canEdit}
                            aria-invalid={conclusionMissing && finishingWithoutConclusion}
                            onChange={(e) => {
                                setConclusionMissing(false);
                                update({ conclusion: e.target.value });
                            }}
                            placeholder={t(
                                "A short note or report on how the task was finished…",
                                "Krátka poznámka alebo správa o tom, ako úloha dopadla…",
                                "Rövid jegyzet vagy beszámoló arról, hogyan zárult a feladat…",
                            )}
                            className={`w-full resize-none rounded-md border px-3 py-2 type-body outline-none focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50 ${
                                conclusionMissing && finishingWithoutConclusion
                                    ? "border-rose-400 focus:border-rose-500"
                                    : "border-gray-200 focus:border-entity-solid"
                            }`}
                        />
                    </label>
                )}
            </TaskEditDescription>

            {!isTemplate && (
                <PanelSection
                    title={t("Acceptance criteria", "Akceptačné kritériá", "Elfogadási kritériumok")}
                    testId="task-drawer-acceptance-criteria"
                >
                    <TaskAcceptanceCriteriaSection
                        items={draft.acceptanceCriteria ?? []}
                        onChange={(acceptanceCriteria) => update({ acceptanceCriteria })}
                        canEdit={canEdit}
                        systemLanguage={systemLanguage}
                        compact
                    />
                </PanelSection>
            )}

            <TaskEditDetails
                draft={draft}
                task={task as Task}
                update={update}
                canEdit={canEdit}
                template={isTemplate}
                leads={leads}
                projects={projects}
                tickets={tickets}
                leadStageGroups={leadStageGroups}
                leadStateParents={leadStateParents}
                projectOptions={projectOptions}
                ticketOptions={ticketOptions}
                resolvedTicketId={resolvedTicketId}
                linkedTicket={linkedTicket}
                agencyEnabled={agencyEnabled}
                systemLanguage={systemLanguage}
                t={t}
                repeat={
                    showRepeatSwitch ? (
                        <TaskSwitchRow
                            density="inline"
                            icon={<Repeat />}
                            title={t("Make this task repeat", "Nastaviť opakovanie úlohy", "Feladat ismétlődővé tétele")}
                            checked={makeRepeating}
                            disabled={!canEdit}
                            testId="task-drawer-repeat-switch"
                            onChange={setMakeRepeating}
                        />
                    ) : undefined
                }
            >
                {!isTemplate && makeRepeating ? recurrenceFields : undefined}
            </TaskEditDetails>

            {!isTemplate && (
                <TaskEditTimeSection draft={draft} update={update} canEdit={canEdit} users={users} t={t} />
            )}

            {!isClickUp && (
                <TaskEditReminderSection
                    draft={draft}
                    update={update}
                    canEdit={canEdit}
                    currentUserName={currentUserName}
                    users={users}
                    systemLanguage={systemLanguage}
                    mailConfigured={mailConfigured}
                    knownTasks={knownTasks}
                    t={t}
                />
            )}
        </form>
    );

    const aside = showChatPane ? (
        <TaskActivityPanel
            task={draft}
            users={users}
            currentUserName={currentUserName}
            currentUserRole={effectiveUser.role}
            systemLanguage={systemLanguage}
            taskStates={taskStates}
            taskStateColors={taskStateColors}
            mentionEntities={mentionEntities}
            onTagClick={onTagClick}
            onTaskMetaChange={handleTaskMetaChange}
            canEdit={canEdit && !isTemplate}
            filesRefreshKey={files.filesRefreshKey}
            onInsertFileIntoDescription={canEdit && !isTemplate ? files.insertFileIntoDescription : undefined}
            onPreviewFile={files.setPreviewFile}
            hideCollapseButton
        />
    ) : undefined;

    const hasSubtreeLead =
        !isTemplate &&
        Boolean(allTasks && onSelectTask && draft.id) &&
        Boolean(allTasks?.some((tk) => tk.parentTaskId === draft.id || tk.id === draft.parentTaskId));
    const leading = hasSubtreeLead ? (
        <TaskSubtreeSidebar
            currentTaskId={draft.id}
            allTasks={allTasks!}
            isDone={(st) => isDoneTaskState(st, taskStates)}
            taskStateColors={taskStateColors}
            onSelectTask={(nextTask) => {
                saveEditsBeforeLeaving();
                onSelectTask!(nextTask);
            }}
            onOpenAdvancedFlow={(rootTaskId) => {
                saveEditsBeforeLeaving();
                if (typeof window !== "undefined") {
                    window.location.hash = `#tasks/advanced/${encodeURIComponent(rootTaskId)}`;
                }
                requestClose();
            }}
            t={t}
        />
    ) : undefined;

    return (
        <>
            <TaskSidePanel
                leading={leading}
                header={header}
                main={main}
                footer={footer}
                aside={aside}
                initialTab={initialChatOpen ? "activity" : "details"}
                activityCount={draft.commentCount ?? 0}
                onRequestClose={requestClose}
                closing={closing}
                ariaLabel={draft.title || t("Task", "Úloha", "Feladat")}
                escapeBlocked={seriesDialogOpen || files.fullscreenDescOpen || Boolean(files.previewFile) || Boolean(conclusionDialog)}
                t={t}
            />
            {conclusionDialog}
            {onDeleteOccurrence && (
                <RecurringOccurrenceDeleteDialog
                    task={seriesDialogOpen ? (task as Task) : null}
                    onChoice={(c) => {
                        setSeriesDialogOpen(false);
                        if (c !== "cancel") {
                            onDeleteOccurrence(task as Task, c);
                            requestClose();
                        }
                    }}
                    t={t}
                />
            )}
            <TaskDescriptionFullscreenModal
                open={files.fullscreenDescOpen}
                title={draft.title}
                taskId={isTemplate ? "" : draft.id}
                description={draft.description}
                systemLanguage={systemLanguage}
                currentUserName={currentUserName}
                currentUserRole={effectiveUser.role}
                canEdit={canEdit}
                filesRefreshKey={files.filesRefreshKey}
                insertFileSignal={files.fullscreenDescOpen ? files.insertFileSignal : null}
                onInsertFileHandled={files.insertFileHandled}
                onChangeDescription={(blocks) => update({ description: serializeTaskDescription(blocks) })}
                onUploadFile={canEdit && !isTemplate && draft.id ? files.uploadFile : undefined}
                onPreviewFile={files.setPreviewFile}
                onInsertIntoDescription={canEdit && !isTemplate ? files.insertFileIntoDescription : undefined}
                onFilesChanged={({ fileCount }) => {
                    if (draft.id && !isTemplate) {
                        handleTaskMetaChange(draft.id, { fileCount });
                    }
                }}
                onClose={() => {
                    files.setFullscreenDescOpen(false);
                    setDescVersion((v) => v + 1);
                }}
            />
            <TaskFilePreviewModal
                file={files.previewFile}
                systemLanguage={systemLanguage}
                onClose={() => files.setPreviewFile(null)}
            />
        </>
    );
};
