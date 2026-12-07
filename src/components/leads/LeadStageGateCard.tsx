import React, { useState } from "react";
import { ArchiveRestore, CheckSquare, Edit3, Lock, Plus, Trash2 } from "lucide-react";
import type { Lead, Project, Task, UserProfile } from "../../types";
import type { Language } from "../../utils/translations";
import { entityAccentStyle } from "../../utils/entityAccent";
import { isDoneTaskState } from "../../utils/projectTasks";
import { canArchiveTask, resolveAssigneeName, type TaskAccess } from "../../utils/taskSelectors";
import { deleteTasksWithUndo } from "../../utils/taskActions";
import { needsConclusionToFinish } from "../../utils/taskConclusion";
import { clampDeadline, todayStr } from "../../utils/taskDeadline";
import { formatDateLocalized, todayLocalPlusDays } from "../../utils/localTime";
import { isSystemMailConfigured } from "../../utils/taskReminders";
import { CustomSelect } from "../ui/CustomSelect";
import { HoldToConfirmButton } from "../ui/HoldToConfirm";
import { LinkedTaskDrawer } from "../LinkedTaskDrawer";
import { VoiceTaskActionBar } from "../VoiceTaskActionBar";
import { useTaskConclusionPrompt } from "../TaskConclusionDialog";
import { InlineDeadlineTimePicker } from "./GateDeadlineTimePicker";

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

/** Lead detail: the "Pipeline gate & tasks" card: linked tasks, follow-ups and the new gate task form. */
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

    const handleAddInlineLockingTask = (e: React.FormEvent) => {
        e.preventDefault();
        if (!canEdit || !canCreateTask || !activeLead) return;
        if (!inlineTaskTitle.trim()) {
            (window as any).showToast(
                systemLanguage === "sk"
                    ? "Zadajte názov úlohy!"
                    : systemLanguage === "hu"
                      ? "Adja meg a feladat címét!"
                      : "Please enter a task title!",
            );
            return;
        }

        // Whoever the picker names — defaulting to the logged-in user, not the
        // lead's owner. The task shows up in this person's calendar and task
        // buckets and nobody else's, so it must be a deliberate choice.
        const assignee = resolveTaskAssignee(inlineTaskAssignee);

        const newLockingTask: Task = {
            id: `task-${Date.now()}`,
            title: inlineTaskTitle.trim(),
            description:
                systemLanguage === "sk"
                    ? "Vytvorené v detaile záujemcu"
                    : systemLanguage === "hu"
                      ? "Érdeklődő részleteinél létrehozva"
                      : "Created from Lead detail drawer",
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

    return (
            <div
                style={entityAccentStyle("tasks")}
                className="p-6 rounded-lg border border-gray-200 border-t-2 border-t-entity-solid bg-white shadow-xs space-y-4"
            >
                <div className="border-b border-gray-200 pb-3 flex items-center justify-between gap-2">
                    <span className="text-ui font-semibold text-entity-text flex items-center gap-1.5">
                        <CheckSquare className="h-4 w-4 text-entity-text shrink-0" />
                        {systemLanguage === "sk"
                            ? "FÁZOVÁ BRÁNA A ÚLOHY"
                            : systemLanguage === "hu"
                              ? "FÁZISKAPU ÉS FELADATOK"
                              : "PIPELINE GATE & TASKS"}
                    </span>

                    {/* Count badge — active tasks, with archived ones
                        counted apart. A single total read as "you have
                        7 open tasks here" while most of them were
                        archived and therefore in nobody's calendar. */}
                    {(() => {
                        const leadTasks = tasks.filter(
                            (t) => t.relatedLeadId === activeLead.id,
                        );
                        const archivedCount = leadTasks.filter(
                            (t) => t.archived,
                        ).length;
                        return (
                            <span className="flex items-center gap-1">
                                <span className="px-2 py-0.5 rounded-md text-micro font-semibold bg-entity-subtle text-entity-text border border-entity-border">
                                    {leadTasks.length -
                                        archivedCount}
                                </span>
                                {archivedCount > 0 && (
                                    <span
                                        title={t(
                                            "Archived tasks: hidden from every calendar and task list until restored.",
                                            "Archivované úlohy: skryté vo všetkých kalendároch a zoznamoch úloh, kým ich neobnovíte.",
                                            "Archivált feladatok: minden naptárból és feladatlistából rejtve, amíg vissza nem állítja őket.",
                                        )}
                                        className="px-2 py-0.5 rounded-full text-micro font-bold bg-slate-100 text-slate-500 border border-slate-200 cursor-help"
                                    >
                                        {archivedCount}{" "}
                                        {t("arch.", "arch.", "arch.")}
                                    </span>
                                )}
                                <button
                                    type="button"
                                    onClick={() => {
                                        setActiveDetailTab("tasks");
                                        // The tab may already be active, or sit off-screen on
                                        // narrow layouts — bring the panel into view either way.
                                        document
                                            .getElementById("lead-detail-tabs")
                                            ?.scrollIntoView({ behavior: "smooth", block: "start" });
                                    }}
                                    className="ml-2 type-overline text-violet-600 hover:text-violet-800 hover:underline cursor-pointer flex items-center gap-0.5"
                                >
                                    {t("View in Tasks tab", "Zobraziť v úlohách", "Megnyitás a feladatokban")} →
                                </button>
                            </span>
                        );
                    })()}
                </div>

                {/* Follow-ups — one checkbox per lead state flagged in Settings (leadStateFollowUp) */}
                {followUpStates.length > 0 && (
                    <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3 space-y-2">
                        <div className="type-overline text-amber-700">
                            {t(
                                "Follow-ups",
                                "Follow-upy",
                                "Follow-upok",
                            )}
                        </div>
                        <div className="space-y-1">
                            {followUpStates.map((st) => {
                                const key = st.toLowerCase();
                                const doneAt =
                                    activeLead.followUps?.[key];
                                return (
                                    <label
                                        key={key}
                                        className="flex items-center gap-2.5 py-1 px-1.5 rounded-lg cursor-pointer select-none hover:bg-amber-50/80 transition-colors"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={!!doneAt}
                                            disabled={!canEdit}
                                            onChange={(e) => {
                                                if (!canEdit)
                                                    return;
                                                const checked =
                                                    e.target
                                                        .checked;
                                                const now =
                                                    new Date();
                                                const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
                                                setLeads((prev) =>
                                                    prev.map(
                                                        (l) => {
                                                            if (
                                                                l.id !==
                                                                activeLead.id
                                                            )
                                                                return l;
                                                            const next =
                                                                {
                                                                    ...(l.followUps ||
                                                                        {}),
                                                                };
                                                            if (
                                                                checked
                                                            )
                                                                next[
                                                                    key
                                                                ] =
                                                                    stamp;
                                                            else
                                                                delete next[
                                                                    key
                                                                ];
                                                            return {
                                                                ...l,
                                                                followUps:
                                                                    next,
                                                            };
                                                        },
                                                    ),
                                                );
                                            }}
                                            className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 cursor-pointer"
                                        />
                                        <span className="type-overline text-amber-800">
                                            {st}
                                        </span>
                                        {doneAt && (
                                            <span className="ml-auto text-micro font-bold text-amber-600">
                                                {doneAt}
                                            </span>
                                        )}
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

                {/* Tasks List */}
                <span className="type-overline text-slate-500 block">
                    {t("Linked tasks", "Prepojené úlohy", "Kapcsolódó feladatok")}
                </span>
                <div className="space-y-2.5 max-h-55 overflow-y-auto pr-1 scrollbar-thin">
                    {tasks.filter(
                        (t) => t.relatedLeadId === activeLead.id,
                    ).length === 0 ? (
                        <div className="text-center py-6 text-slate-400 text-micro font-semibold">
                            {systemLanguage === "sk"
                                ? "Žiadne prepojené úlohy."
                                : systemLanguage === "hu"
                                  ? "Nincsenek kapcsolódó feladatok."
                                  : "No tasks linked to this lead."}
                        </div>
                    ) : (
                        tasks
                            .filter(
                                (t) =>
                                    t.relatedLeadId ===
                                    activeLead.id,
                            )
                            .map((task) => {
                                const isCompleted = isDoneState(
                                    task.status,
                                );
                                return (
                                    <div
                                        key={task.id}
                                        className={`p-3 rounded-2xl border transition-all flex items-center justify-between gap-2.5 ${
                                            task.archived
                                                ? "bg-slate-100/70 border-slate-200 opacity-70"
                                                : isCompleted
                                                  ? "bg-emerald-50/20 border-emerald-100"
                                                  : task.isLocking
                                                    ? "bg-rose-50/20 border-rose-200"
                                                    : "bg-slate-50/50 border-slate-100"
                                        }`}
                                    >
                                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                            {/* Dropdown status selector */}
                                            <div className="relative shrink-0 select-none">
                                                <CustomSelect
                                                    size="sm"
                                                    disabled={!canEditGateTask}
                                                    value={
                                                        task.status
                                                    }
                                                    onChange={async (
                                                        newStatus,
                                                    ) => {
                                                        if (!canEditGateTask)
                                                            return;
                                                        let conclusion: string | undefined;
                                                        if (needsConclusionToFinish(task, newStatus, taskStates)) {
                                                            const written = await askConclusion(task);
                                                            if (written === null) return;
                                                            conclusion = written;
                                                        }
                                                        const now =
                                                            new Date();
                                                        const completedAtStr =
                                                            isDoneState(
                                                                newStatus,
                                                            )
                                                                ? now
                                                                      .toISOString()
                                                                      .split(
                                                                          "T",
                                                                      )[0] +
                                                                  " " +
                                                                  now
                                                                      .toTimeString()
                                                                      .split(
                                                                          " ",
                                                                      )[0]
                                                                      .substring(
                                                                          0,
                                                                          5,
                                                                      )
                                                                : undefined;
                                                        const completedByName =
                                                            isDoneState(
                                                                newStatus,
                                                            )
                                                                ? currentUser?.name ||
                                                                  projectManagers[0] ||
                                                                  ""
                                                                : undefined;

                                                        setTasks(
                                                            (
                                                                prev,
                                                            ) =>
                                                                prev.map(
                                                                    (
                                                                        t,
                                                                    ) =>
                                                                        t.id ===
                                                                        task.id
                                                                            ? {
                                                                                  ...t,
                                                                                  status: newStatus,
                                                                                  completedBy:
                                                                                      completedByName,
                                                                                  completedAt:
                                                                                      completedAtStr,
                                                                                  ...(conclusion !== undefined ? { conclusion } : {}),
                                                                              }
                                                                            : t,
                                                                ),
                                                        );
                                                    }}
                                                    className="!font-black !uppercase !tracking-wider !border-2 max-w-27.5"
                                                    style={{
                                                        backgroundColor: `${taskStateColors[task.status] || "#64748b"}15`,
                                                        color:
                                                            taskStateColors[
                                                                task
                                                                    .status
                                                            ] ||
                                                            "#64748b",
                                                        borderColor: `${taskStateColors[task.status] || "#64748b"}35`,
                                                    }}
                                                    options={taskStates.map(
                                                        (st) => ({
                                                            value: st,
                                                            label: st,
                                                            color: taskStateColors[st] || "#64748b",
                                                        }),
                                                    )}
                                                />
                                            </div>

                                            <div className="space-y-1 min-w-0 flex-1">
                                                <span
                                                    className={`text-ui font-extrabold tracking-wide block leading-tight ${isCompleted ? "line-through text-slate-400 font-bold" : "text-slate-700"}`}
                                                >
                                                    {task.title}
                                                </span>
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                    {/* Archived badge — this list is the only screen
                                                        that shows archived tasks at all, and without
                                                        the badge they read as ordinary open work
                                                        while being absent from every calendar. */}
                                                    {task.archived && (
                                                        <span
                                                            title={t(
                                                                "Archived: hidden from every calendar and task list. Use the restore button to bring it back.",
                                                                "Archivované: skryté vo všetkých kalendároch a zoznamoch úloh. Tlačidlom obnovenia ju vrátite späť.",
                                                                "Archiválva: minden naptárból és feladatlistából rejtve. A visszaállítás gombbal hozhatja vissza.",
                                                            )}
                                                            className="inline-flex items-center gap-0.5 type-overline text-slate-600 bg-slate-200/80 px-1.5 py-0.5 rounded-md border border-slate-300 cursor-help"
                                                        >
                                                            {t(
                                                                "Archived",
                                                                "Archivované",
                                                                "Archiválva",
                                                            )}
                                                        </span>
                                                    )}
                                                    {/* Locking badge */}
                                                    {task.isLocking && (
                                                        <span
                                                            title={t(
                                                                "LOCKING: the lead cannot move to the next pipeline stage until this task is done.",
                                                                "BLOKUJE: lead sa nedá posunúť do ďalšej fázy, kým nie je táto úloha dokončená.",
                                                                "BLOKKOL: a lead nem léphet a következő fázisba, amíg ez a feladat el nem készül.",
                                                            )}
                                                            className="inline-flex items-center gap-0.5 type-overline text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded-md border border-rose-100 cursor-help"
                                                        >
                                                            <Lock className="h-2 w-2 text-rose-500" />
                                                            {systemLanguage ===
                                                            "sk"
                                                                ? "Zámok"
                                                                : systemLanguage ===
                                                                    "hu"
                                                                  ? "Kapu"
                                                                  : "Lock"}
                                                        </span>
                                                    )}
                                                    {/* Deadline */}
                                                    <span className="text-caption text-slate-500 font-bold">
                                                        {formatDateLocalized(
                                                            task.deadline,
                                                            systemLanguage,
                                                        )}{" "}
                                                        {t("at", "o", "ekkor:")}{" "}
                                                        {task.deadlineTime ||
                                                            "23:59"}
                                                    </span>
                                                    {/* Assignee — the
                                                        only calendar
                                                        this task shows
                                                        up in, so it is
                                                        spelled out
                                                        here instead of
                                                        being a guess. */}
                                                    {(() => {
                                                        const assignees =
                                                            task.assignedUsers?.filter(
                                                                Boolean,
                                                            ) || [];
                                                        const isMine =
                                                            Boolean(
                                                                currentUser?.name &&
                                                                    assignees.includes(
                                                                        currentUser.name,
                                                                    ),
                                                            );
                                                        // Editable, not just shown: tasks created
                                                        // before the picker existed sit on the lead
                                                        // owner (or on nobody), and this is the only
                                                        // place their author can still reach them —
                                                        // a task that is in no one's calendar is
                                                        // invisible in the Tasks view by definition.
                                                        const assigneeOptions =
                                                            [
                                                                ...(assignees.length ===
                                                                0
                                                                    ? [
                                                                          {
                                                                              value: "",
                                                                              label: t(
                                                                                  "Unassigned",
                                                                                  "Nepriradené",
                                                                                  "Nincs hozzárendelve",
                                                                              ),
                                                                          },
                                                                      ]
                                                                    : []),
                                                                ...projectManagers.map(
                                                                    (
                                                                        pm,
                                                                    ) => ({
                                                                        value: pm,
                                                                        label: pm,
                                                                    }),
                                                                ),
                                                                ...(assignees[0] &&
                                                                !projectManagers.includes(
                                                                    assignees[0],
                                                                )
                                                                    ? [
                                                                          {
                                                                              value: assignees[0],
                                                                              label: assignees[0],
                                                                          },
                                                                      ]
                                                                    : []),
                                                            ];
                                                        return (
                                                            <CustomSelect
                                                                disabled={!canEditGateTask}
                                                                value={
                                                                    assignees[0] ||
                                                                    ""
                                                                }
                                                                onChange={(
                                                                    next,
                                                                ) => {
                                                                    if (!canEditGateTask)
                                                                        return;
                                                                    setTasks(
                                                                        (
                                                                            prev,
                                                                        ) =>
                                                                            prev.map(
                                                                                (
                                                                                    tk,
                                                                                ) =>
                                                                                    tk.id ===
                                                                                    task.id
                                                                                        ? {
                                                                                              ...tk,
                                                                                              owner: next,
                                                                                              assignedUsers:
                                                                                                  next
                                                                                                      ? [
                                                                                                            next,
                                                                                                        ]
                                                                                                      : [],
                                                                                          }
                                                                                        : tk,
                                                                            ),
                                                                    );
                                                                }}
                                                                size="sm"
                                                                unstyled
                                                                className={`text-caption font-bold px-1.5 py-0.5 rounded-md border max-w-36 ${
                                                                    isMine
                                                                        ? "text-indigo-600 bg-indigo-50 border-indigo-100"
                                                                        : "text-slate-500 bg-slate-100 border-slate-200"
                                                                }`}
                                                                options={
                                                                    assigneeOptions
                                                                }
                                                            />
                                                        );
                                                    })()}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-0.5 shrink-0">
                                        {/* Edit — opens the same task sidebar as the Tasks view. */}
                                        <button
                                            type="button"
                                            title={t("Edit task", "Upraviť úlohu", "Feladat szerkesztése")}
                                            disabled={!canEditGateTask}
                                            onClick={() => setDrawerGateTask(task)}
                                            className="text-slate-400 hover:text-violet-600 transition-colors p-1 disabled:cursor-not-allowed disabled:opacity-35"
                                        >
                                            <Edit3 className="h-3.5 w-3.5" />
                                        </button>
                                        {/* Restore — the only way back for a task
                                            archived from the Tasks view, which is
                                            where it disappeared from. */}
                                        {task.archived && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setTasks((prev) =>
                                                        prev.map((tk) =>
                                                            tk.id ===
                                                            task.id
                                                                ? {
                                                                      ...tk,
                                                                      archived: false,
                                                                  }
                                                                : tk,
                                                        ),
                                                    );
                                                    (
                                                        window as any
                                                    ).showToast?.(
                                                        t(
                                                            "Task restored — it is back in the calendar.",
                                                            "Úloha bola obnovená — je späť v kalendári.",
                                                            "A feladat visszaállítva — újra látható a naptárban.",
                                                        ),
                                                    );
                                                }}
                                                title={t(
                                                    "Restore task",
                                                    "Obnoviť úlohu",
                                                    "Feladat visszaállítása",
                                                )}
                                                // Restoring is the creator's call, like archiving — see canArchiveTask.
                                                disabled={!canArchiveTask(task, currentUser ?? undefined)}
                                                className="text-slate-400 hover:text-emerald-600 transition-colors p-1 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:text-slate-400"
                                            >
                                                <ArchiveRestore className="h-3.5 w-3.5" />
                                            </button>
                                        )}

                                        {/* Inline Delete Button */}
                                        <HoldToConfirmButton
                                            tone="danger"
                                            lang={systemLanguage}
                                            what={task.title}
                                            onConfirm={() =>
                                                handleDeleteGateTask(
                                                    task,
                                                )}
                                            className="text-slate-400 hover:text-rose-600 transition-colors p-1 disabled:opacity-40 disabled:cursor-not-allowed"
                                        >
                                            <Trash2 className="h-3.5 w-3.5" />
                                        </HoldToConfirmButton>
                                        </div>
                                    </div>
                                );
                            })
                    )}
                </div>

                {/* New gate task — its own recessed panel so it reads as
                    a separate step from the task list above, not as
                    more of the same list. */}
                <form
                    onSubmit={handleAddInlineLockingTask}
                    className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-3 text-ui"
                >
                    <span className="type-overline text-slate-500 flex items-center gap-1.5">
                        <Plus className="h-3.5 w-3.5 text-violet-600 stroke-[2.5]" />
                        {t(
                            "New gate task",
                            "Nová úloha brány",
                            "Új kapu feladat",
                        )}
                    </span>

                    <div className="space-y-2.5">
                        <input
                            type="text"
                            required
                            placeholder={
                                systemLanguage === "sk"
                                    ? "napr. Podpísať preberací protokol"
                                    : systemLanguage === "hu"
                                      ? "pl. Átadás-átvételi jegyzőkönyv"
                                      : "e.g. Sign handover protocol"
                            }
                            value={inlineTaskTitle}
                            onChange={(e) =>
                                setInlineTaskTitle(e.target.value)
                            }
                            className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 focus:border-violet-400 focus:outline-none font-bold text-caption"
                        />

                        <div className="grid grid-cols-2 gap-2">
                            <input
                                type="date"
                                required
                                value={inlineTaskDeadline}
                                min={todayStr()}
                                onChange={(e) =>
                                    setInlineTaskDeadline(
                                        clampDeadline(e.target.value, todayStr()),
                                    )
                                }
                                className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 focus:border-violet-400 focus:outline-none font-bold text-micro"
                            />

                            <InlineDeadlineTimePicker
                                value={inlineTaskDeadlineTime}
                                onChange={setInlineTaskDeadlineTime}
                                systemLanguage={systemLanguage}
                            />
                        </div>

                        {/* Assignee — same labelled picker as the other
                            task forms (EntityTasksPanel, Tasks view). The
                            task appears in this person's calendar and
                            task list only. Defaults to the logged-in
                            user: before this picker existed the task
                            silently went to the lead's owner, so a note
                            you wrote for yourself never reached your own
                            calendar. */}
                        <div className="space-y-1">
                            <label className="type-overline text-slate-500 block">
                                {t(
                                    "Assignee",
                                    "Zodpovedný",
                                    "Felelős",
                                )}
                            </label>
                            <CustomSelect
                                size="sm"
                                value={resolveTaskAssignee(
                                    inlineTaskAssignee,
                                )}
                                onChange={(v) =>
                                    setInlineTaskAssignee(v)
                                }
                                options={projectManagers.map(
                                    (pm) => ({
                                        value: pm,
                                        label:
                                            pm +
                                            (pm ===
                                            currentUser?.name
                                                ? ` (${t("me", "ja", "én")})`
                                                : ""),
                                    }),
                                )}
                            />
                        </div>

                        {/* Blocking — one checkbox; the sentence is the
                            whole explanation, so no separate state
                            label or "switch to…" link is needed. */}
                        <label
                            className={`flex items-start gap-2.5 px-3 py-2.5 rounded-xl border cursor-pointer select-none transition-colors ${
                                inlineTaskIsLocking
                                    ? "bg-rose-50/60 border-rose-200"
                                    : "bg-white border-slate-200 hover:border-slate-300"
                            }`}
                        >
                            <input
                                type="checkbox"
                                checked={inlineTaskIsLocking}
                                onChange={(e) =>
                                    setInlineTaskIsLocking(
                                        e.target.checked,
                                    )
                                }
                                className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-rose-600 cursor-pointer"
                            />
                            <span
                                className={`text-caption font-bold leading-snug ${inlineTaskIsLocking ? "text-rose-700" : "text-slate-600"}`}
                            >
                                {t(
                                    "Block moving to other phase until this task is done",
                                    "Zablokovať presun do inej fázy, kým nie je táto úloha dokončená",
                                    "A következő fázisba lépés tiltása, amíg ez a feladat el nem készül",
                                )}
                            </span>
                        </label>
                    </div>

                    <VoiceTaskActionBar
                        canCreate={Boolean(canCreateTask && canEdit)}
                        systemLanguage={systemLanguage}
                        currentUser={currentUser}
                        users={_users || []}
                        defaultAssignee={resolveTaskAssignee(inlineTaskAssignee)}
                        defaultStatus={taskStates[0] || "New"}
                        relatedLeadId={activeLead.id}
                        isLocking={inlineTaskIsLocking}
                        manualButtonText={
                            systemLanguage === "sk"
                                ? "Pridať úlohu fázovej brány"
                                : systemLanguage === "hu"
                                  ? "Kapu feladat hozzáadása"
                                  : "Add Pipeline Gate Task"
                        }
                        manualButtonClassName="py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white type-overline shadow hover:shadow-violet-600/10 hover:scale-[1.01] transition-all duration-300 ease-in-out cursor-pointer border border-violet-500/20 flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                        voiceButtonClassName="w-[20%] py-2.5 bg-gradient-to-r from-rose-500 to-rose-600 hover:from-rose-600 hover:to-rose-700 text-white rounded-xl type-overline shadow hover:scale-[1.01] transition-all duration-300 ease-in-out cursor-pointer border border-rose-400/30 flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                        onManualCreateClick={(e) => {
                            if (e) e.preventDefault();
                            handleAddInlineLockingTask(e as any);
                        }}
                        onTasksCreated={(newTasks) => {
                            setTasks((prev) => [...newTasks, ...prev]);
                        }}
                    />
                </form>
            </div>
    );
};
