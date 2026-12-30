import React, { useEffect, useState } from "react";
import { ArrowLeft, GitBranch, Loader2, Save } from "lucide-react";
import type { Lead, Project, Task, Ticket, UserProfile } from "../../../types";
import type { Language } from "../../../utils/translations";
import {
  consumeAdvancedTaskDraft,
  getTaskGraph,
  saveAdvancedTask,
  type AdvancedTaskNode,
  type TaskChainRule,
} from "../../../utils/advancedTasksApi";
import { todayStr } from "../../../utils/taskDeadline";
import { TaskFlowCanvas, type SelectedFlowNode } from "./TaskFlowCanvas";
import { TaskFlowInspector } from "./TaskFlowInspector";

interface AdvancedTaskViewProps {
  taskIdParam: string; // "new" or existing task id
  tasks: Task[];
  leads: Lead[];
  projects: Project[];
  tickets: Ticket[];
  users: UserProfile[];
  taskStates: string[];
  currentUserName: string;
  canManageSpecs: boolean;
  systemLanguage: Language;
  onSaved: (savedTaskId: string) => void;
  onNavigate: (route: string) => void;
}

const makeTmpId = (prefix: string) => `tmp-${prefix}-${Math.random().toString(36).slice(2, 9)}`;

export const AdvancedTaskView: React.FC<AdvancedTaskViewProps> = ({
  taskIdParam,
  tasks,
  leads,
  projects,
  tickets,
  users,
  taskStates,
  currentUserName,
  canManageSpecs,
  systemLanguage,
  onSaved,
  onNavigate,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const isNew = taskIdParam === "new" || !taskIdParam;
  const defaultState = taskStates[0] || "new";

  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const justSavedIdRef = React.useRef<string | null>(null);

  const [root, setRoot] = useState<AdvancedTaskNode>(() => ({
    id: makeTmpId("root"),
    title: "",
    description: "",
    priority: "medium",
    status: defaultState,
    deadline: todayStr(),
    deadline_time: "16:00",
    assignees: currentUserName ? [currentUserName] : [],
    dev_spec_ids: [],
    inherit_links: true,
  }));
  const [subtasks, setSubtasks] = useState<AdvancedTaskNode[]>([]);
  const [prerequisites, setPrerequisites] = useState<AdvancedTaskNode[]>([]);
  const [dependents, setDependents] = useState<AdvancedTaskNode[]>([]);
  const [queuedFollowups, setQueuedFollowups] = useState<TaskChainRule[]>([]);
  const [selected, setSelected] = useState<SelectedFlowNode>({ kind: "root" });

  useEffect(() => {
    let alive = true;
    if (isNew) {
      const draft = consumeAdvancedTaskDraft();
      if (draft) {
        setRoot((prev) => ({
          ...prev,
          title: draft.title || "",
          description: draft.description || "",
          priority: draft.priority || "medium",
          deadline: draft.deadline || todayStr(),
          deadline_time: draft.deadlineTime || "16:00",
          assignees: draft.assignees?.length ? draft.assignees : prev.assignees,
          related_lead_id: draft.relatedLeadId || null,
          related_project_id: draft.relatedProjectId || null,
          related_ticket_id: draft.relatedTicketId || null,
          related_agency_worker_id: draft.relatedAgencyWorkerId || null,
          category: draft.category || null,
          requires_conclusion: Boolean(draft.requiresConclusion),
        }));
      }
      setLoading(false);
      return;
    }

    if (justSavedIdRef.current && justSavedIdRef.current === taskIdParam) {
      justSavedIdRef.current = null;
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    getTaskGraph(taskIdParam)
      .then((graph) => {
        if (!alive) return;
        setRoot({
          ...graph.root,
          dev_spec_ids: (graph.dev_specs || []).map((s) => s.id),
        });
        setSubtasks(
          (graph.subtasks || []).map((s) => ({
            ...s,
            dev_spec_ids: (s.dev_specs || []).map((sp) => sp.id),
          })),
        );
        setPrerequisites(graph.prerequisites || []);
        setDependents(graph.dependents || []);
        setQueuedFollowups(graph.queued_followups || []);
        setSelected({ kind: "root" });
      })
      .catch((e: Error) => {
        if (!alive) return;
        setError(e.message || "Failed to load task chain");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [isNew, taskIdParam]);

  const handleAddSubtask = (parentId: string) => {
    const nid = makeTmpId("sub");
    const newSub: AdvancedTaskNode = {
      id: nid,
      parent_task_id: parentId,
      title: "",
      description: "",
      priority: root.priority,
      status: defaultState,
      deadline: root.deadline,
      deadline_time: "16:00",
      assignees: [...root.assignees],
      related_project_id: root.related_project_id ?? null,
      related_lead_id: root.related_lead_id ?? null,
      related_ticket_id: root.related_ticket_id ?? null,
      inherit_links: true,
      dev_spec_ids: [...(root.dev_spec_ids || [])],
    };
    setSubtasks((prev) => [...prev, newSub]);
    setSelected({ kind: "subtask", id: nid });
  };

  const handleDeleteSubtask = (id: string) => {
    const toRemove = new Set<string>([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const s of subtasks) {
        if (s.parent_task_id && toRemove.has(s.parent_task_id) && !toRemove.has(s.id)) {
          toRemove.add(s.id);
          grew = true;
        }
      }
    }
    setSubtasks((prev) => prev.filter((s) => !toRemove.has(s.id)));
    if (selected.kind === "subtask" && toRemove.has(selected.id)) {
      setSelected({ kind: "root" });
    }
  };

  const handleAddPrerequisite = (taskId: string) => {
    const found = tasks.find((tk) => tk.id === taskId);
    if (!found || prerequisites.some((p) => p.id === taskId)) return;
    setPrerequisites((prev) => [
      ...prev,
      {
        id: found.id,
        title: found.title,
        description: found.description || "",
        priority: found.priority,
        status: found.status,
        deadline: found.deadline,
        assignees: found.assignedUsers || [found.owner],
      },
    ]);
  };

  const handleAddFollowup = (anchorId?: string) => {
    const rid = makeTmpId("rule");
    const newRule: TaskChainRule = {
      id: rid,
      trigger_task_id: anchorId || root.id,
      sort_order: queuedFollowups.length,
      title: "",
      description: "",
      priority: "medium",
      assignees: [...root.assignees],
      deadline_mode: "after_completion_workdays",
      deadline_offset_days: 3,
      inherit_links: true,
      dev_spec_ids: [...(root.dev_spec_ids || [])],
      subtasks_blueprint: [],
      next_rules_blueprint: [],
      prerequisite_task_ids: [anchorId || root.id],
    };
    setQueuedFollowups((prev) => [...prev, newRule]);
    setSelected({ kind: "rule", id: rid });
  };

  const handleToggleRulePrereq = (ruleId: string, prereqId: string) => {
    setQueuedFollowups((prev) =>
      prev.map((r) => {
        if (r.id !== ruleId || r.fired_at) return r;
        const exists = r.prerequisite_task_ids.includes(prereqId);
        if (exists && r.prerequisite_task_ids.length <= 1) return r;
        return {
          ...r,
          prerequisite_task_ids: exists
            ? r.prerequisite_task_ids.filter((x) => x !== prereqId)
            : [...r.prerequisite_task_ids, prereqId],
        };
      }),
    );
  };

  const handleAddChainedStep = (ruleId: string) => {
    setQueuedFollowups((prev) =>
      prev.map((r) =>
        r.id === ruleId
          ? {
              ...r,
              next_rules_blueprint: [
                ...(r.next_rules_blueprint || []),
                {
                  title: "",
                  deadline_mode: "after_completion_workdays",
                  deadline_offset_days: 2,
                  inherit_links: true,
                },
              ],
            }
          : r,
      ),
    );
    setSelected({ kind: "rule", id: ruleId });
  };

  const handleSave = async () => {
    if (!root.title.trim()) {
      setError(t("Please enter a root task title.", "Zadajte názov hlavnej úlohy.", "Adja meg a fő feladat címét."));
      setSelected({ kind: "root" });
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await saveAdvancedTask({
        root_temp_id: root.id.startsWith("tmp-") ? root.id : undefined,
        root,
        subtasks,
        prerequisite_task_ids: prerequisites.map((p) => p.id),
        queued_followups: queuedFollowups,
      });
      setRoot({ ...res.root, dev_spec_ids: (res.dev_specs || []).map((s) => s.id) });
      setSubtasks((res.subtasks || []).map((s) => ({ ...s, dev_spec_ids: (s.dev_specs || []).map((sp) => sp.id) })));
      setPrerequisites(res.prerequisites || []);
      setDependents(res.dependents || []);
      setQueuedFollowups(res.queued_followups || []);
      setSelected({ kind: "root" });
      setNotice(t("Advanced task flow saved.", "Pokročilá úloha a reťazec boli uložené.", "A haladó feladatfolyam mentve."));
      onSaved(res.saved_task_id);
      if (isNew) {
        justSavedIdRef.current = res.saved_task_id;
        onNavigate(`tasks/advanced/${encodeURIComponent(res.saved_task_id)}`);
      }
    } catch (e: any) {
      setError(e?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-full min-h-screen flex-col bg-white" data-testid="advanced-task-view">
      {/* Header bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 shadow-2xs">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate(isNew ? "tasks" : `task-${encodeURIComponent(root.id)}`)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-ui font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="size-4" />
            {t("Back", "Späť", "Vissza")}
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded bg-indigo-50 px-2 py-0.5 text-caption font-bold text-indigo-700">
                <GitBranch className="size-3" />
                {t("Advanced task", "Pokročilá úloha", "Haladó feladat")}
              </span>
              <span className="text-caption text-slate-500">
                {subtasks.length} {t("subtasks", "podúloh", "alfeladat")} · {prerequisites.length} {t("prereq", "pred.", "előf.")} · {queuedFollowups.length} {t("follow-ups", "nadv.", "követő")}
              </span>
            </div>
            <h1 className="truncate text-title-sm font-bold text-slate-900">
              {root.title || t("New task flow", "Nový tok úloh", "Új feladatfolyam")}
            </h1>
          </div>
        </div>

        <button
          type="button"
          disabled={saving || loading}
          data-testid="save-advanced-task-button"
          onClick={() => void handleSave()}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-indigo-600 px-4 text-ui font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-60"
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          {t("Save task flow", "Uložiť tok úloh", "Folyamat mentése")}
        </button>
      </header>

      {(error || notice) && (
        <div
          className={`border-b px-5 py-2 text-ui font-medium ${
            error ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-800"
          }`}
        >
          {error || notice}
        </div>
      )}

      {loading ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-body text-slate-500">
          <Loader2 className="size-5 animate-spin" />
          {t("Loading task flow…", "Načítavam tok úloh…", "Feladatfolyam betöltése…")}
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 lg:grid-cols-12">
          <div className="min-h-96 lg:col-span-8">
            <TaskFlowCanvas
              root={root}
              subtasks={subtasks}
              prerequisites={prerequisites}
              dependents={dependents}
              queuedFollowups={queuedFollowups}
              allTasks={tasks}
              selected={selected}
              systemLanguage={systemLanguage}
              onSelect={setSelected}
              onAddSubtask={handleAddSubtask}
              onAddPrerequisite={handleAddPrerequisite}
              onRemovePrerequisite={(id) => setPrerequisites((prev) => prev.filter((p) => p.id !== id))}
              onAddFollowup={handleAddFollowup}
              onToggleRulePrereq={handleToggleRulePrereq}
              onAddChainedStep={handleAddChainedStep}
            />
          </div>
          <aside className="overflow-y-auto border-t border-slate-200 bg-white lg:col-span-4 lg:border-l lg:border-t-0">
            <TaskFlowInspector
              selected={selected}
              root={root}
              subtasks={subtasks}
              prerequisites={prerequisites}
              dependents={dependents}
              queuedFollowups={queuedFollowups}
              leads={leads}
              projects={projects}
              tickets={tickets}
              users={users}
              taskStates={taskStates}
              canManageSpecs={canManageSpecs}
              systemLanguage={systemLanguage}
              onUpdateRoot={(patch) => setRoot((prev) => ({ ...prev, ...patch }))}
              onUpdateSubtask={(id, patch) => setSubtasks((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))}
              onDeleteSubtask={handleDeleteSubtask}
              onAddSubtask={handleAddSubtask}
              onUpdateRule={(id, patch) => setQueuedFollowups((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))}
              onDeleteRule={(id) => {
                setQueuedFollowups((prev) => prev.filter((r) => r.id !== id));
                if (selected.kind === "rule" && selected.id === id) setSelected({ kind: "root" });
              }}
              onRemovePrerequisite={(id) => setPrerequisites((prev) => prev.filter((p) => p.id !== id))}
              onOpenTask={(id) => onNavigate(`tasks/advanced/${encodeURIComponent(id)}`)}
            />
          </aside>
        </div>
      )}
    </div>
  );
};
