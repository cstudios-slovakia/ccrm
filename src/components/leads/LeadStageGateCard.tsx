import React, { useState } from "react";
import { ArchiveRestore, CalendarDays, CheckSquare, Lock, Pencil, Plus, Trash2 } from "lucide-react";
import type { Lead, Project, Task, UserProfile } from "../../types";
import type { Language } from "../../utils/translations";
import { entityAccentStyle } from "../../utils/entityAccent";
import { isDoneTaskState } from "../../utils/projectTasks";
import { canArchiveTask, resolveAssigneeName, type TaskAccess } from "../../utils/taskSelectors";
import { deleteTasksWithUndo } from "../../utils/taskActions";
import { needsConclusionToFinish } from "../../utils/taskConclusion";
import { todayStr } from "../../utils/taskDeadline";
import { formatDateLocalized, todayLocalPlusDays } from "../../utils/localTime";
import { isSystemMailConfigured } from "../../utils/taskReminders";
import { CustomSelect } from "../ui/CustomSelect";
import { HoldToConfirmButton } from "../ui/HoldToConfirm";
import { LinkedTaskDrawer } from "../LinkedTaskDrawer";
import { VoiceTaskActionBar } from "../VoiceTaskActionBar";
import { useTaskConclusionPrompt } from "../TaskConclusionDialog";
import { TaskAssigneeField, UserAvatar } from "../tasks/controls/TaskAssigneeField";
import { TaskStatusSelect } from "../tasks/controls/TaskStatusSelect";
import { TaskSwitchRow } from "../tasks/controls/TaskSwitchRow";
import { assigneeOptions } from "../tasks/controls/taskControlModel";
import { TaskDeadlineField } from "../tasks/detail/TaskDeadlineField";
import { DeadlineTimePicker } from "../tasks/edit/DeadlineTimePicker";

export interface LeadStageGateCardProps {
    activeLead: Lead;
    leads: Lead[];
    setLeads: React.Dispatch<React.SetStateAction<Lead[]>>;
    tasks: Task[];
    setTasks: React.Dispatch<React.SetStateAction<Task[]>>;
    projects: Project[];
    users: UserProfile[];
    projectManagers: string[];
    systemLanguage: Language;
    t: (en: string, sk: string, hu: string) => string;
    taskStates: string[];
    taskStateColors: Record<string, string>;
    taskAccess: TaskAccess;
    currentUser: UserProfile | undefined;
    integrationsConfig?: any;
    followUpStates: string[];
    canEdit: boolean;
    canDelete: boolean;
    canCreateTask: boolean;
    canEditGateTask: boolean;
    /** The title draft lives in the lead list so it survives a trip back to the list. */
    inlineTaskTitle: string;
    setInlineTaskTitle: (title: string) => void;
    setActiveDetailTab: (tab: "tasks") => void;
}

/** The deadline field needs a task for its postponement badge; a task that does not exist yet has none. */
const NEW_GATE_TASK = { id: "new-gate-task", title: "" } as Task;

const FIELD_LABEL = "type-overline text-gray-500";
const ROW_ICON_BUTTON =
    "grid size-8 place-items-center rounded-md text-gray-400 transition-all hover:bg-gray-100 active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring disabled:cursor-not-allowed disabled:opacity-35";

/** Lead detail: "Stage gate and tasks": the linked tasks, the follow-ups and the new gate task form. */
export const LeadStageGateCard: React.FC<LeadStageGateCardProps> = ({
    activeLead,
    leads,
    setLeads,
    tasks,
    setTasks,
    projects,
    users: _users,
    projectManagers,
    systemLanguage,
    t,
    taskStates,
    taskStateColors,
    taskAccess: leadTaskAccess,
    currentUser,
    integrationsConfig,
    followUpStates,
    canEdit,
    canDelete,
    canCreateTask,
    canEditGateTask,
    inlineTaskTitle,
    setInlineTaskTitle,
    setActiveDetailTab,
}) => {
    const { ask: askConclusion, dialog: conclusionDialog } = useTaskConclusionPrompt(systemLanguage);
    const [drawerGateTask, setDrawerGateTask] = useState<Task | null>(null);
    const [inlineTaskDeadline, setInlineTaskDeadline] = useState(() => todayLocalPlusDays(3));
    const [inlineTaskDeadlineTime, setInlineTaskDeadlineTime] = useState("16:00");
    const [inlineTaskIsLocking, setInlineTaskIsLocking] = useState(false);
    // Who the next gate task is created for. Empty means "resolve on use", which
    // lands on the logged-in user — a task created here used to be handed to the
    // lead's owner without a word, so it never reached the calendar of the person
    // who wrote it (My Calendar lists a task only for its assignees).
    const [inlineTaskAssignee, setInlineTaskAssignee] = useState("");

    const isDoneState = (status: string) => isDoneTaskState(status, taskStates);

    // A task is only ever visible through its assignee list, so an assignee that
    // is not a registered user drops it out of every calendar and task bucket in
    // the app while it still shows on the lead.
    const resolveTaskAssignee = (preferred?: string): string =>
        resolveAssigneeName(preferred, currentUser?.name, projectManagers);

    // Deleting a task is a server call, not a state edit: sync.php deliberately
    // never infers a task deletion from an omitted snapshot (permission checks
    // live in api/task.php), so dropping the row from local state alone left it
    // in the database and the next poll or reload brought it straight back.
    const handleDeleteGateTask = (task: Task) => {
        if (!canDelete) return;
        // 404 means the row is already gone — a task created moments ago whose
        // sync has not landed yet, or one deleted from another screen. Either
        // way the user's intent is satisfied.
        deleteTasksWithUndo({
            allTasks: tasks,
            targets: [task],
            setTasks,
            lang: systemLanguage,
            tolerateMissing: true,
        });
    };

    const handleStatusChange = async (task: Task, newStatus: string) => {
        if (!canEditGateTask) return;
        let conclusion: string | undefined;
        if (needsConclusionToFinish(task, newStatus, taskStates)) {
            const written = await askConclusion(task);
            if (written === null) return;
            conclusion = written;
        }
        const now = new Date();
        const done = isDoneState(newStatus);
        const completedAtStr = done
            ? now.toISOString().split("T")[0] + " " + now.toTimeString().split(" ")[0].substring(0, 5)
            : undefined;
        const completedByName = done ? currentUser?.name || projectManagers[0] || "" : undefined;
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

    // Editable, not just shown: tasks created before the picker existed sit on the lead
    // owner (or on nobody), and this is the only place their author can still reach
    // them — a task that is in no one's calendar is invisible in the Tasks view by definition.
    const handleAssigneeChange = (task: Task, next: string) => {
        if (!canEditGateTask) return;
        setTasks((prev) =>
            prev.map((tk) => (tk.id === task.id ? { ...tk, owner: next, assignedUsers: next ? [next] : [] } : tk)),
        );
    };

    const handleAddInlineLockingTask = (e: React.FormEvent) => {
        e.preventDefault();
        if (!canEdit || !canCreateTask || !activeLead) return;
        if (!inlineTaskTitle.trim()) {
            (window as any).showToast(t("Please enter a task title!", "Zadajte názov úlohy!", "Adja meg a feladat címét!"));
            return;
        }

        // Whoever the picker names — defaulting to the logged-in user, not the
        // lead's owner. The task shows up in this person's calendar and task
        // buckets and nobody else's, so it must be a deliberate choice.
        const assignee = resolveTaskAssignee(inlineTaskAssignee);

        const newLockingTask: Task = {
            id: `task-${Date.now()}`,
            title: inlineTaskTitle.trim(),
            description: t("Created from Lead detail drawer", "Vytvorené v detaile záujemcu", "Érdeklődő részleteinél létrehozva"),
            status: taskStates[0] || "New",
            priority: "high",
            deadline: inlineTaskDeadline,
            deadlineTime: inlineTaskDeadlineTime,
            owner: assignee,
            createdBy: currentUser?.name || "",
            assignedUsers: assignee ? [assignee] : [],
            relatedLeadId: activeLead.id,
            isLocking: inlineTaskIsLocking,
        };

        setTasks((prev) => [newLockingTask, ...prev]);
        setInlineTaskTitle("");
        setInlineTaskDeadline(todayLocalPlusDays(3));
        setInlineTaskDeadlineTime("16:00");
        setInlineTaskIsLocking(false);
        setInlineTaskAssignee(assignee);
        (window as any).showToast?.(
            t(
                `Task added to ${assignee}'s calendar.`,
                `Úloha bola pridaná do kalendára používateľa ${assignee}.`,
                `A feladat bekerült ${assignee} naptárába.`,
            ),
        );
    };

    const leadTasks = tasks.filter((tk) => tk.relatedLeadId === activeLead.id);
    const archivedCount = leadTasks.filter((tk) => tk.archived).length;
    const assigneeValue = resolveTaskAssignee(inlineTaskAssignee);

    return (
        <section
            style={entityAccentStyle("leads")}
            aria-labelledby="lead-gate-title"
            data-testid="lead-stage-gate-card"
            className="space-y-3.5 rounded-lg border border-gray-200 bg-white p-5 shadow-2xs"
        >
            <div className="flex flex-wrap items-center gap-2">
                <h2 id="lead-gate-title" className="type-card-title mr-auto flex items-center gap-2 text-gray-900">
                    <CheckSquare className="size-4 shrink-0 text-gray-400" />
                    {t("Stage gate and tasks", "Fázová brána a úlohy", "Fáziskapu és feladatok")}
                </h2>
                {/* Count badge — active tasks, with archived ones counted apart. A single
                    total read as "you have 7 open tasks here" while most of them were
                    archived and therefore in nobody's calendar. */}
                <span
                    data-testid="lead-gate-count"
                    className="inline-flex h-5 items-center rounded-full border border-gray-200 bg-gray-100 px-2 text-micro font-semibold tabular-nums text-gray-600"
                >
                    {leadTasks.length - archivedCount}
                </span>
                {archivedCount > 0 && (
                    <span
                        title={t(
                            "Archived tasks: hidden from every calendar and task list until restored.",
                            "Archivované úlohy: skryté vo všetkých kalendároch a zoznamoch úloh, kým ich neobnovíte.",
                            "Archivált feladatok: minden naptárból és feladatlistából rejtve, amíg vissza nem állítja őket.",
                        )}
                        className="inline-flex h-5 cursor-help items-center rounded-full border border-gray-200 bg-white px-2 text-micro font-semibold text-gray-500"
                    >
                        {archivedCount} {t("arch.", "arch.", "arch.")}
                    </span>
                )}
                <button
                    type="button"
                    onClick={() => {
                        setActiveDetailTab("tasks");
                        // The tab may already be active, or sit off-screen on
                        // narrow layouts — bring the panel into view either way.
                        document.getElementById("lead-detail-tabs")?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                    className="type-overline flex cursor-pointer items-center gap-0.5 text-entity-text hover:underline"
                >
                    {t("View in Tasks tab", "Zobraziť v úlohách", "Megnyitás a feladatokban")} →
                </button>
            </div>

            {/* Follow-ups — one checkbox per lead state flagged in Settings (leadStateFollowUp) */}
            {followUpStates.length > 0 && (
                <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50/40 p-3">
                    <div className="type-overline text-amber-700">{t("Follow-ups", "Follow-upy", "Follow-upok")}</div>
                    <div className="space-y-1">
                        {followUpStates.map((st) => {
                            const key = st.toLowerCase();
                            const doneAt = activeLead.followUps?.[key];
                            return (
                                <label
                                    key={key}
                                    className="flex cursor-pointer select-none items-center gap-2.5 rounded-md px-1.5 py-1 transition-colors hover:bg-amber-50/80"
                                >
                                    <input
                                        type="checkbox"
                                        checked={!!doneAt}
                                        disabled={!canEdit}
                                        onChange={(e) => {
                                            if (!canEdit) return;
                                            const checked = e.target.checked;
                                            const now = new Date();
                                            const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
                                            setLeads((prev) =>
                                                prev.map((l) => {
                                                    if (l.id !== activeLead.id) return l;
                                                    const next = { ...(l.followUps || {}) };
                                                    if (checked) next[key] = stamp;
                                                    else delete next[key];
                                                    return { ...l, followUps: next };
                                                }),
                                            );
                                        }}
                                        className="h-4 w-4 cursor-pointer rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                                    />
                                    <span className="type-overline text-amber-800">{st}</span>
                                    {doneAt && <span className="ml-auto text-micro font-bold text-amber-600">{doneAt}</span>}
                                </label>
                            );
                        })}
                    </div>
                </div>
            )}

            {conclusionDialog}

            {drawerGateTask && (
                <LinkedTaskDrawer
                    task={drawerGateTask}
                    tasks={tasks}
                    setTasks={setTasks}
                    leads={leads}
                    projects={projects}
                    users={_users}
                    language={systemLanguage}
                    taskStates={taskStates}
                    taskStateColors={taskStateColors}
                    taskAccess={leadTaskAccess}
                    currentUser={currentUser}
                    mailConfigured={isSystemMailConfigured(integrationsConfig)}
                    onClose={() => setDrawerGateTask(null)}
                />
            )}

            {/* Linked tasks */}
            <div className="flex flex-col">
                <span className="type-overline pb-2 text-gray-500">{t("Linked tasks", "Prepojené úlohy", "Kapcsolódó feladatok")}</span>
                {leadTasks.length === 0 ? (
                    <div className="border-t border-gray-100 py-6 text-center text-micro font-semibold text-gray-400">
                        {t("No tasks linked to this lead.", "Žiadne prepojené úlohy.", "Nincsenek kapcsolódó feladatok.")}
                    </div>
                ) : (
                    <ul className="m-0 max-h-72 list-none overflow-y-auto p-0 scrollbar-thin">
                        {leadTasks.map((task) => {
                            const isCompleted = isDoneState(task.status);
                            const overdue = !isCompleted && !!task.deadline && task.deadline < todayStr();
                            const assignee = task.assignedUsers?.filter(Boolean)[0] || "";
                            return (
                                <li
                                    key={task.id}
                                    data-testid="lead-gate-task"
                                    className={`group flex items-center gap-2.5 border-t border-gray-100 py-2 ${task.archived ? "opacity-70" : ""}`}
                                >
                                    <TaskStatusSelect
                                        variant="chip"
                                        value={task.status}
                                        disabled={!canEditGateTask}
                                        onChange={(next) => void handleStatusChange(task, next)}
                                        taskStates={taskStates}
                                        taskStateColors={taskStateColors}
                                        t={t}
                                        className="shrink-0"
                                    />
                                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                        <span
                                            className={`truncate text-ui font-semibold ${isCompleted ? "text-gray-400 line-through" : "text-gray-900"}`}
                                        >
                                            {task.title}
                                        </span>
                                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-micro">
                                            {/* Archived badge — this list is the only screen that shows archived
                                                tasks at all, and without the badge they read as ordinary open work
                                                while being absent from every calendar. */}
                                            {task.archived && (
                                                <span
                                                    title={t(
                                                        "Archived: hidden from every calendar and task list. Use the restore button to bring it back.",
                                                        "Archivované: skryté vo všetkých kalendároch a zoznamoch úloh. Tlačidlom obnovenia ju vrátite späť.",
                                                        "Archiválva: minden naptárból és feladatlistából rejtve. A visszaállítás gombbal hozhatja vissza.",
                                                    )}
                                                    className="inline-flex h-4.5 cursor-help items-center rounded-md border border-gray-200 bg-gray-100 px-1.5 text-micro font-semibold text-gray-600"
                                                >
                                                    {t("Archived", "Archivované", "Archivált")}
                                                </span>
                                            )}
                                            {task.isLocking && (
                                                <span
                                                    title={t(
                                                        "LOCKING: the lead cannot move to the next pipeline stage until this task is done.",
                                                        "BLOKUJE: lead sa nedá posunúť do ďalšej fázy, kým nie je táto úloha dokončená.",
                                                        "BLOKKOL: a lead nem léphet a következő fázisba, amíg ez a feladat el nem készül.",
                                                    )}
                                                    className="inline-flex h-4.5 cursor-help items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-1.5 text-micro font-semibold text-rose-700"
                                                >
                                                    <Lock className="size-2.5" />
                                                    {t("Lock", "Zámok", "Kapu")}
                                                </span>
                                            )}
                                            <span
                                                className={`inline-flex items-center gap-1 whitespace-nowrap tabular-nums ${overdue ? "text-rose-700" : "text-gray-500"}`}
                                            >
                                                <CalendarDays className="size-3 shrink-0" />
                                                {formatDateLocalized(task.deadline, systemLanguage)} {t("at", "o", "ekkor:")}{" "}
                                                {task.deadlineTime || "23:59"}
                                            </span>
                                            {/* Assignee — the only calendar this task shows up in, so it is spelled out. */}
                                            <CustomSelect
                                                unstyled
                                                searchable
                                                disabled={!canEditGateTask}
                                                value={assignee}
                                                onChange={(next) => handleAssigneeChange(task, next)}
                                                icon={
                                                    <>
                                                        <span className="sr-only">{`${t("Assignee", "Riešiteľ", "Felelős")}: `}</span>
                                                        {assignee && <UserAvatar name={assignee} className="size-4.5" />}
                                                    </>
                                                }
                                                options={assigneeOptions({ users: _users, value: assignee, allowEmpty: !assignee, t })}
                                                className="h-5.5 max-w-44 gap-1.5 rounded-md px-1.5 text-micro font-medium text-gray-600 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring"
                                            />
                                        </div>
                                    </div>

                                    <div className="flex shrink-0 items-center gap-0.5 transition-opacity ws-sm:[@media(hover:hover)]:opacity-0 ws-sm:[@media(hover:hover)]:group-hover:opacity-100 ws-sm:[@media(hover:hover)]:group-focus-within:opacity-100">
                                        {/* Edit — opens the same task sidebar as the Tasks view. */}
                                        <button
                                            type="button"
                                            title={t("Edit task", "Upraviť úlohu", "Feladat szerkesztése")}
                                            aria-label={t("Edit task", "Upraviť úlohu", "Feladat szerkesztése")}
                                            disabled={!canEditGateTask}
                                            onClick={() => setDrawerGateTask(task)}
                                            className={`${ROW_ICON_BUTTON} hover:text-entity-text`}
                                        >
                                            <Pencil className="size-3.5" />
                                        </button>
                                        {/* Restore — the only way back for a task archived from the Tasks view,
                                            which is where it disappeared from. Restoring is the creator's call,
                                            like archiving — see canArchiveTask. */}
                                        {task.archived && (
                                            <button
                                                type="button"
                                                title={t("Restore task", "Obnoviť úlohu", "Feladat visszaállítása")}
                                                aria-label={t("Restore task", "Obnoviť úlohu", "Feladat visszaállítása")}
                                                disabled={!canArchiveTask(task, currentUser ?? undefined)}
                                                onClick={() => {
                                                    setTasks((prev) => prev.map((tk) => (tk.id === task.id ? { ...tk, archived: false } : tk)));
                                                    (window as any).showToast?.(
                                                        t(
                                                            "Task restored — it is back in the calendar.",
                                                            "Úloha bola obnovená — je späť v kalendári.",
                                                            "A feladat visszaállítva — újra látható a naptárban.",
                                                        ),
                                                    );
                                                }}
                                                className={`${ROW_ICON_BUTTON} hover:text-emerald-600`}
                                            >
                                                <ArchiveRestore className="size-3.5" />
                                            </button>
                                        )}
                                        <HoldToConfirmButton
                                            tone="danger"
                                            lang={systemLanguage}
                                            what={task.title}
                                            title={t("Delete task", "Odstrániť úlohu", "Feladat törlése")}
                                            onConfirm={() => handleDeleteGateTask(task)}
                                            className="grid size-8 place-items-center rounded-md text-gray-400 transition-all hover:bg-rose-50 hover:text-rose-600 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                                        >
                                            <Trash2 className="size-3.5" />
                                        </HoldToConfirmButton>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>

            {/* New gate task — its own recessed panel so it reads as a separate step from the list above. */}
            <form
                onSubmit={handleAddInlineLockingTask}
                data-testid="lead-gate-form"
                className="flex flex-col gap-3 rounded-md border border-gray-200 bg-gray-50 p-3.5"
            >
                <h3 className="m-0 flex items-center gap-1.5 text-ui font-semibold text-gray-900">
                    <Plus className="size-3.5 text-entity-text" />
                    {t("New gate task", "Nová úloha brány", "Új kapufeladat")}
                </h3>

                <label className="flex flex-col gap-1.5">
                    <span className={FIELD_LABEL}>{t("Task title", "Názov úlohy", "Feladat címe")}</span>
                    <input
                        type="text"
                        required
                        placeholder={t("e.g. Sign handover protocol", "napr. Podpísať preberací protokol", "pl. Átadás-átvételi jegyzőkönyv")}
                        value={inlineTaskTitle}
                        onChange={(e) => setInlineTaskTitle(e.target.value)}
                        className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-ui font-medium text-gray-800 shadow-2xs placeholder:text-gray-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring"
                    />
                </label>

                <div className="grid gap-3 ws-sm:grid-cols-2">
                    <TaskDeadlineField
                        task={NEW_GATE_TASK}
                        draft={{ deadline: inlineTaskDeadline, deadlineTime: inlineTaskDeadlineTime }}
                        done={false}
                        minDeadline={todayStr()}
                        postpones={false}
                        disabled={false}
                        dateOnly
                        overdueHint={false}
                        lang={systemLanguage}
                        t={t}
                        onChange={(patch) => {
                            if (patch.deadline !== undefined) setInlineTaskDeadline(patch.deadline);
                        }}
                    />
                    <div className="flex min-w-0 flex-col gap-1.5">
                        <span className={`${FIELD_LABEL} flex min-h-4.5 items-center`}>{t("Time", "Čas", "Időpont")}</span>
                        <DeadlineTimePicker value={inlineTaskDeadlineTime} onChange={setInlineTaskDeadlineTime} t={t} />
                    </div>
                </div>

                {/* Assignee — same labelled picker as the other task forms. The task appears in this
                    person's calendar and task list only. Defaults to the logged-in user: before this
                    picker existed the task silently went to the lead's owner, so a note you wrote for
                    yourself never reached your own calendar. */}
                <div className="flex flex-col gap-1.5">
                    <span className={FIELD_LABEL}>{t("Assignee", "Riešiteľ", "Felelős")}</span>
                    <TaskAssigneeField value={assigneeValue} onChange={setInlineTaskAssignee} users={_users} me={currentUser?.name} t={t} />
                </div>

                <TaskSwitchRow
                    checked={inlineTaskIsLocking}
                    onChange={setInlineTaskIsLocking}
                    icon={<Lock />}
                    switchPosition="end"
                    title={t("Block moving to another stage", "Zablokovať presun do inej fázy", "Másik szakaszba lépés tiltása")}
                    hint={t("Until this task is done.", "Kým nie je táto úloha dokončená.", "Amíg ez a feladat nincs kész.")}
                    testId="lead-gate-lock-switch"
                />

                <VoiceTaskActionBar
                    canCreate={Boolean(canCreateTask && canEdit)}
                    systemLanguage={systemLanguage}
                    currentUser={currentUser}
                    users={_users || []}
                    defaultAssignee={assigneeValue}
                    defaultStatus={taskStates[0] || "New"}
                    relatedLeadId={activeLead.id}
                    isLocking={inlineTaskIsLocking}
                    manualButtonText={t("Add stage gate task", "Pridať úlohu fázovej brány", "Kapufeladat hozzáadása")}
                    manualButtonClassName="h-9 rounded-md border-0 bg-entity-solid px-3.5 text-ui font-semibold text-white shadow-2xs transition-all hover:opacity-90 active:scale-[0.99] cursor-pointer inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                    voiceButtonClassName="h-9 w-[20%] min-w-24 rounded-md border border-gray-200 bg-white px-3.5 text-ui font-semibold text-gray-700 shadow-2xs transition-all hover:bg-gray-50 active:scale-[0.98] cursor-pointer inline-flex shrink-0 items-center justify-center gap-2 disabled:cursor-not-allowed disabled:opacity-50"
                    voiceButtonText={t("By voice", "Hlasom", "Hanggal")}
                    voiceButtonTextClassName="inline text-ui truncate"
                    onManualCreateClick={(e) => {
                        if (e) e.preventDefault();
                        handleAddInlineLockingTask(e as any);
                    }}
                    onTasksCreated={(newTasks) => {
                        setTasks((prev) => [...newTasks, ...prev]);
                    }}
                />
            </form>
        </section>
    );
};
