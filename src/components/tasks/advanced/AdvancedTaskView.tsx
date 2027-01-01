import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, GitBranch, Loader2, Save } from "lucide-react";
import type { Lead, Project, ProjectType, Task, Ticket, UserProfile } from "../../../types";
import type { Language } from "../../../utils/translations";
import { entityAccentStyle } from "../../../utils/entityAccent";
import { useFormDirty } from "../../../utils/useFormDirty";
import { StickySaveBar } from "../../ui/StickySaveBar";
import { projectDisplayName } from "../../../utils/projects";
import { isClientRecord } from "../../../utils/clientRecord";
import { blockNotesToPlainText } from "../../../utils/blockNotes";
import { extractTagsFromText, type MentionEntity } from "../../TaskPillText";
import { listDevSpecs, type DevSpecSummary } from "../../../utils/devSpecsApi";
import { collectProjectRegistryFiles, collectProjectTimelineFiles } from "../../../utils/projectDocuments";
import { collectLeadOfferFiles } from "../../../utils/timelineFiles";
import { copyFileToTask, uploadTaskFile, type TaskFileCopySource } from "../../../utils/taskFilesApi";
import type { StagedTaskCopy, StagedTaskUpload, WorkspaceFileOption } from "./TaskSpecsAndCriteriaBox";
import {
  consumeAdvancedTaskDraft,
  getTaskGraph,
  saveAdvancedTask,
  type AdvancedTaskNode,
  type TaskChainRule,
} from "../../../utils/advancedTasksApi";
import {
  appendNextStepToChain,
  countAllChainSteps,
  createEmptyChainStep,
  normalizeRuleTree,
  removeStepFromChain,
  updateStepInChain,
} from "../../../utils/taskChainModel";
import { todayStr } from "../../../utils/taskDeadline";
import { AdvancedTaskFormCard, type AdvancedTaskSharedLookups } from "./AdvancedTaskFormCard";
import { OnDoneChainsColumn, PrerequisitesColumn } from "./TaskFlowSideColumns";
import { TaskNodeSlideout, type SlideoutTarget } from "./TaskNodeSlideout";

interface AdvancedTaskViewProps {
  taskIdParam: string; // "new" or existing task id
  tasks: Task[];
  leads: Lead[];
  projects: Project[];
  projectTypes?: ProjectType[];
  tickets: Ticket[];
  users: UserProfile[];
  taskStates: string[];
  taskStateColors?: Record<string, string>;
  agencyEnabled?: boolean;
  leadStageGroups?: Record<string, string>;
  leadStateParents?: Record<string, string>;
  currentUserName: string;
  canManageSpecs: boolean;
  systemLanguage: Language;
  onSaved: (savedTaskId: string) => void;
  onNavigate: (route: string) => void;
}

interface Connector {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  dashed: boolean;
  color: string;
}

const makeTmpId = (prefix: string) => `tmp-${prefix}-${Math.random().toString(36).slice(2, 9)}`;

export const AdvancedTaskView: React.FC<AdvancedTaskViewProps> = ({
  taskIdParam,
  tasks,
  leads,
  projects,
  projectTypes = [],
  tickets,
  users,
  taskStates,
  taskStateColors = {},
  agencyEnabled = false,
  leadStageGroups,
  leadStateParents,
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
  const [editorLoadKey, setEditorLoadKey] = useState(0);
  const justSavedIdRef = useRef<string | null>(null);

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
    acceptance_criteria: [],
    inherit_links: true,
  }));
  const [pendingUploadsByNode, setPendingUploadsByNode] = useState<Record<string, StagedTaskUpload[]>>({});
  const [pendingCopiesByNode, setPendingCopiesByNode] = useState<Record<string, StagedTaskCopy[]>>({});
  const [fileRefreshTick, setFileRefreshTick] = useState(0);
  const [subtasks, setSubtasks] = useState<AdvancedTaskNode[]>([]);
  const [detachedSubtaskIds, setDetachedSubtaskIds] = useState<string[]>([]);
  const [prerequisites, setPrerequisites] = useState<AdvancedTaskNode[]>([]);
  const [dependents, setDependents] = useState<AdvancedTaskNode[]>([]);
  const [queuedFollowups, setQueuedFollowups] = useState<TaskChainRule[]>([]);
  const [collapsedSubtasks, setCollapsedSubtasks] = useState<Set<string>>(() => new Set());
  const [slideoutTarget, setSlideoutTarget] = useState<SlideoutTarget>(null);
  const [availableSpecs, setAvailableSpecs] = useState<DevSpecSummary[]>([]);

  // Connector geometry refs
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Map<string, HTMLElement>>(new Map());
  const [connectors, setConnectors] = useState<Connector[]>([]);

  const setRef = useCallback(
    (key: string) => (el: HTMLElement | null) => {
      if (el) nodeRefs.current.set(key, el);
      else nodeRefs.current.delete(key);
    },
    [],
  );

  // Load active developer specs once when permitted
  useEffect(() => {
    if (!canManageSpecs) {
      setAvailableSpecs([]);
      return;
    }
    listDevSpecs({ status: "active" })
      .then((res) => setAvailableSpecs(res.items || []))
      .catch(() => setAvailableSpecs([]));
  }, [canManageSpecs]);

  // Load graph or consume quick-composer draft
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
      setEditorLoadKey((k) => k + 1);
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
        setDetachedSubtaskIds([]);
        setPrerequisites(
          (graph.prerequisites || []).map((p) => ({
            ...p,
            dev_spec_ids: (p.dev_specs || []).map((sp) => sp.id),
            dirty: false,
          })),
        );
        setDependents(graph.dependents || []);
        setQueuedFollowups((graph.queued_followups || []).map(normalizeRuleTree));
        setSlideoutTarget(null);
        setEditorLoadKey((k) => k + 1);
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

  // Shared lookups for tags, mentions, selects
  const existingTags = useMemo(() => {
    const set = new Set<string>();
    tasks.forEach((tk) => {
      (tk.tags || []).forEach((tag) => set.add(tag));
      extractTagsFromText(tk.title || "").forEach((tag) => set.add(tag));
      extractTagsFromText(blockNotesToPlainText(tk.description || "")).forEach((tag) => set.add(tag));
    });
    return Array.from(set).sort();
  }, [tasks]);

  const mentionEntities = useMemo<MentionEntity[]>(() => {
    const leadsById = new Map(leads.map((l) => [String(l.id), l]));
    const list: MentionEntity[] = users.map((u) => ({
      id: u.name,
      name: u.name,
      type: "user",
      detail: u.role || "Team member",
    }));
    const untitled = t("Untitled project", "Projekt bez názvu", "Névtelen projekt");
    projects.forEach((p) => {
      const lead = p.leadId ? leadsById.get(String(p.leadId)) : undefined;
      list.push({
        id: p.id,
        name: projectDisplayName(p, lead ? [lead] : [], untitled),
        type: "project",
        detail: p.status || "Project",
      });
    });
    leads.forEach((l) => {
      list.push(
        isClientRecord(l)
          ? { id: l.id, name: l.name, type: "client", detail: l.city || "Client" }
          : { id: l.id, name: l.name, type: "lead", detail: l.status || "Lead" },
      );
    });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [users, projects, leads, systemLanguage]);

  const handleStageUpload = useCallback((nodeId: string, file: File) => {
    const localId = `st-up-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setPendingUploadsByNode((prev) => ({
      ...prev,
      [nodeId]: [...(prev[nodeId] || []), { localId, file }],
    }));
  }, []);

  const handleRemoveStagedUpload = useCallback((nodeId: string, localId: string) => {
    setPendingUploadsByNode((prev) => ({
      ...prev,
      [nodeId]: (prev[nodeId] || []).filter((item) => item.localId !== localId),
    }));
  }, []);

  const handleStageCopySource = useCallback((nodeId: string, source: TaskFileCopySource) => {
    const localId = `st-cp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setPendingCopiesByNode((prev) => ({
      ...prev,
      [nodeId]: [...(prev[nodeId] || []), { localId, source }],
    }));
  }, []);

  const handleRemoveStagedCopy = useCallback((nodeId: string, localId: string) => {
    setPendingCopiesByNode((prev) => ({
      ...prev,
      [nodeId]: (prev[nodeId] || []).filter((item) => item.localId !== localId),
    }));
  }, []);

  const workspaceFiles = useMemo<WorkspaceFileOption[]>(() => {
    const opts = {
      untitledProject: t("Untitled project", "Projekt bez názvu", "Névtelen projekt"),
      unknownSize: "",
    };
    const out: WorkspaceFileOption[] = [];
    for (const f of collectProjectRegistryFiles(projects, projectTypes, leads, opts)) {
      if (!f.filePath) continue;
      out.push({
        id: f.id,
        fileName: f.fileName,
        fileSize: f.fileSize,
        filePath: f.filePath,
        projectId: f.projectId,
        projectName: f.projectName,
        clientName: f.clientName,
        sourceLabel: f.slotName || t("Project file", "Súbor projektu", "Projekt fájl"),
      });
    }
    for (const f of collectProjectTimelineFiles(projects, projectTypes, leads, opts)) {
      if (!f.filePath) continue;
      out.push({
        id: f.id,
        fileName: f.fileName,
        fileSize: f.fileSize,
        filePath: f.filePath,
        projectId: f.projectId,
        projectName: f.projectName,
        clientName: f.clientName,
        sourceLabel: f.slotName || t("Project timeline", "Časová os projektu", "Projekt idővonal"),
      });
    }
    for (const f of collectLeadOfferFiles(leads, "")) {
      if (!f.filePath) continue;
      out.push({
        id: f.id,
        fileName: f.fileName,
        fileSize: f.fileSize,
        filePath: f.filePath,
        projectId: null,
        clientName: f.clientName,
        sourceLabel: f.eventType || t("Client file", "Súbor klienta", "Ügyfél fájl"),
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, projectTypes, leads, systemLanguage]);

  const lookups = useMemo<AdvancedTaskSharedLookups>(
    () => ({
      leads,
      projects,
      tickets,
      users,
      taskStates,
      taskStateColors,
      agencyEnabled,
      leadStageGroups,
      leadStateParents,
      canManageSpecs,
      availableSpecs,
      existingTags,
      mentionEntities,
      systemLanguage,
      workspaceFiles,
      stagedUploadsByNode: pendingUploadsByNode,
      stagedCopiesByNode: pendingCopiesByNode,
      fileRefreshTick,
      onStageUpload: handleStageUpload,
      onRemoveStagedUpload: handleRemoveStagedUpload,
      onStageCopySource: handleStageCopySource,
      onRemoveStagedCopy: handleRemoveStagedCopy,
    }),
    [
      leads,
      projects,
      tickets,
      users,
      taskStates,
      taskStateColors,
      agencyEnabled,
      leadStageGroups,
      leadStateParents,
      canManageSpecs,
      availableSpecs,
      existingTags,
      mentionEntities,
      systemLanguage,
      workspaceFiles,
      pendingUploadsByNode,
      pendingCopiesByNode,
      fileRefreshTick,
      handleStageUpload,
      handleRemoveStagedUpload,
      handleStageCopySource,
      handleRemoveStagedCopy,
    ],
  );

  // Measure SVG Bézier connectors across the 3-column grid
  const measureConnectors = useCallback(() => {
    const boxEl = workspaceRef.current;
    if (!boxEl || typeof window === "undefined" || window.innerWidth < 1280) {
      setConnectors([]);
      return;
    }
    const box = boxEl.getBoundingClientRect();
    const ptRight = (key: string) => {
      const el = nodeRefs.current.get(key);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.right - box.left, y: r.top + Math.min(r.height / 2, 120) - box.top };
    };
    const ptLeft = (key: string) => {
      const el = nodeRefs.current.get(key);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left - box.left, y: r.top + Math.min(r.height / 2, 120) - box.top };
    };

    const next: Connector[] = [];
    const rootIn = ptLeft(`root:${root.id}`);
    const rootOut = ptRight(`root:${root.id}`);

    if (rootIn) {
      for (const p of prerequisites) {
        const el = nodeRefs.current.get(`prereq:${p.id}`);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        next.push({
          id: `p-${p.id}`,
          x1: r.right - box.left,
          y1: r.top + r.height / 2 - box.top,
          x2: rootIn.x,
          y2: rootIn.y,
          dashed: false,
          color: "#64748b",
        });
      }
    }

    const spawnedIds = new Set(queuedFollowups.map((r) => r.spawned_task_id).filter(Boolean) as string[]);
    if (rootOut) {
      for (const d of dependents) {
        if (spawnedIds.has(d.id)) continue;
        const el = nodeRefs.current.get(`dep:${d.id}`);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        next.push({
          id: `d-${d.id}`,
          x1: rootOut.x,
          y1: rootOut.y,
          x2: r.left - box.left,
          y2: r.top + r.height / 2 - box.top,
          dashed: false,
          color: "#0ea5e9",
        });
      }
      for (const rule of queuedFollowups) {
        const el = nodeRefs.current.get(`rule:${rule.id}`);
        if (!el) continue;
        const isSubtaskAnchor = rule.trigger_task_id !== root.id && nodeRefs.current.has(`sub:${rule.trigger_task_id}`);
        const srcKey = isSubtaskAnchor ? `sub:${rule.trigger_task_id}` : `root:${root.id}`;
        const srcOut = ptRight(srcKey) ?? rootOut;
        if (!srcOut) continue;
        const r = el.getBoundingClientRect();
        next.push({
          id: `r-${rule.id}`,
          x1: srcOut.x,
          y1: srcOut.y,
          x2: r.left - box.left,
          y2: r.top + r.height / 2 - box.top,
          dashed: !rule.fired_at,
          color: rule.fired_at ? "#10b981" : isSubtaskAnchor ? "#7c3aed" : "#6366f1",
        });
      }
    }
    setConnectors(next);
  }, [root.id, prerequisites, dependents, queuedFollowups]);

  useLayoutEffect(() => {
    measureConnectors();
  }, [measureConnectors, subtasks, collapsedSubtasks, loading]);

  useEffect(() => {
    const el = workspaceRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measureConnectors());
    ro.observe(el);
    window.addEventListener("resize", measureConnectors);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measureConnectors);
    };
  }, [measureConnectors]);

  // Center node handlers (root + recursive subtasks)
  const handleUpdateCenterNode = (id: string, patch: Partial<AdvancedTaskNode>) => {
    if (id === root.id) {
      setRoot((prev) => ({ ...prev, ...patch }));
      return;
    }
    setSubtasks((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const handleAddSubtask = (parentId: string) => {
    const parent = parentId === root.id ? root : subtasks.find((s) => s.id === parentId) || root;
    const nid = makeTmpId("sub");
    const newSub: AdvancedTaskNode = {
      id: nid,
      parent_task_id: parentId,
      title: "",
      description: "",
      priority: parent.priority,
      status: defaultState,
      deadline: parent.deadline || root.deadline,
      deadline_time: parent.deadline_time || "16:00",
      assignees: [...(parent.assignees || root.assignees)],
      related_project_id: parent.related_project_id ?? null,
      related_lead_id: parent.related_lead_id ?? null,
      related_ticket_id: parent.related_ticket_id ?? null,
      related_agency_worker_id: parent.related_agency_worker_id ?? null,
      inherit_links: true,
      dev_spec_ids: [...(parent.dev_spec_ids || [])],
    };
    setSubtasks((prev) => [...prev, newSub]);
    setCollapsedSubtasks((prev) => {
      const next = new Set(prev);
      next.delete(parentId);
      return next;
    });
  };

  const handleRemoveSubtask = (id: string, isSaved: boolean) => {
    if (isSaved) {
      // Explicit detach: keep the detached task and its chains intact in DB
      setDetachedSubtaskIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      setSubtasks((prev) => prev.filter((s) => s.id !== id));
      setQueuedFollowups((prev) => prev.filter((r) => r.trigger_task_id !== id));
      if (slideoutTarget?.kind === "ruleStep" && queuedFollowups.some((r) => r.id === slideoutTarget.ruleId && r.trigger_task_id === id)) {
        setSlideoutTarget(null);
      }
      return;
    }
    const toRemove = new Set<string>([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const s of subtasks) {
        if (s.parent_task_id && toRemove.has(s.parent_task_id) && !toRemove.has(s.id)) {
          if (!s.id.startsWith("tmp-")) continue;
          toRemove.add(s.id);
          grew = true;
        }
      }
    }
    setSubtasks((prev) => prev.filter((s) => !toRemove.has(s.id)));
    setQueuedFollowups((prev) => prev.filter((r) => !toRemove.has(r.trigger_task_id)));
    if (slideoutTarget?.kind === "ruleStep" && queuedFollowups.some((r) => r.id === slideoutTarget.ruleId && toRemove.has(r.trigger_task_id))) {
      setSlideoutTarget(null);
    }
  };

  // Left prerequisites handlers
  const handleChooseExistingPrereq = (taskId: string) => {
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
        deadline_time: found.deadlineTime || "16:00",
        assignees: found.assignedUsers?.length ? found.assignedUsers : found.owner ? [found.owner] : [],
        related_lead_id: found.relatedLeadId || null,
        related_project_id: found.relatedProjectId || null,
        related_ticket_id: found.relatedTicketId || null,
        related_agency_worker_id: found.relatedAgencyWorkerId || null,
        category: found.category || null,
        requires_conclusion: Boolean(found.requiresConclusion),
        dirty: false,
      },
    ]);
  };

  const handleCreatePrereqOnSpot = () => {
    const pid = makeTmpId("pre");
    const newPre: AdvancedTaskNode = {
      id: pid,
      title: "",
      description: "",
      priority: root.priority,
      status: defaultState,
      deadline: root.deadline || todayStr(),
      deadline_time: root.deadline_time || "16:00",
      assignees: [...root.assignees],
      related_project_id: root.related_project_id ?? null,
      related_lead_id: root.related_lead_id ?? null,
      related_ticket_id: root.related_ticket_id ?? null,
      related_agency_worker_id: root.related_agency_worker_id ?? null,
      inherit_links: true,
      dev_spec_ids: [...(root.dev_spec_ids || [])],
    };
    setPrerequisites((prev) => [...prev, newPre]);
    setSlideoutTarget({ kind: "prereq", id: pid });
  };

  const handleUpdatePrereq = (id: string, patch: Partial<AdvancedTaskNode>) => {
    setPrerequisites((prev) =>
      prev.map((p) =>
        p.id === id
          ? {
              ...p,
              ...patch,
              dirty: p.id.startsWith("tmp-") ? undefined : true,
            }
          : p,
      ),
    );
  };

  const handleRemovePrereq = (id: string) => {
    setPrerequisites((prev) => prev.filter((p) => p.id !== id));
    if (slideoutTarget?.kind === "prereq" && slideoutTarget.id === id) {
      setSlideoutTarget(null);
    }
  };

  // Right On-Done chain handlers (supports anchoring to Root or any subtask L1–L4)
  const handleAddParallelChain = (anchorTaskId?: string) => {
    const targetId = anchorTaskId || root.id;
    const anchor = targetId === root.id ? root : subtasks.find((s) => s.id === targetId) || root;
    const rule = createEmptyChainStep({
      trigger_task_id: anchor.id,
      sort_order: queuedFollowups.length,
      assignees: [...(anchor.assignees || root.assignees)],
      deadline_mode: "after_completion_workdays",
      deadline_offset_days: 3,
      inherit_links: true,
      dev_spec_ids: [...(anchor.dev_spec_ids || [])],
      prerequisite_task_ids: [anchor.id],
    });
    setQueuedFollowups((prev) => [...prev, rule]);
    setSlideoutTarget({ kind: "ruleStep", ruleId: rule.id, stepId: rule.id });
  };

  const handleAddNextInChain = (ruleId: string) => {
    const newStep = createEmptyChainStep({
      assignees: [...root.assignees],
      deadline_mode: "after_completion_workdays",
      deadline_offset_days: 2,
      inherit_links: true,
      dev_spec_ids: [...(root.dev_spec_ids || [])],
    });
    setQueuedFollowups((prev) =>
      prev.map((r) => (r.id === ruleId ? appendNextStepToChain(r, newStep) : r)),
    );
    setSlideoutTarget({ kind: "ruleStep", ruleId, stepId: newStep.id });
  };

  const handleUpdateStep = (ruleId: string, stepId: string, patch: Partial<TaskChainRule>) => {
    setQueuedFollowups((prev) =>
      prev.map((r) => (r.id === ruleId ? updateStepInChain(r, stepId, patch) : r)),
    );
  };

  const handleDeleteStep = (ruleId: string, stepId: string) => {
    setQueuedFollowups((prev) => {
      const next: TaskChainRule[] = [];
      for (const r of prev) {
        if (r.id !== ruleId) {
          next.push(r);
          continue;
        }
        const updated = removeStepFromChain(r, stepId);
        if (updated) next.push(updated);
      }
      return next;
    });
    if (slideoutTarget?.kind === "ruleStep" && slideoutTarget.stepId === stepId) {
      setSlideoutTarget(null);
    }
  };

  const handleSave = async () => {
    if (!root.title.trim()) {
      setError(
        t(
          "Please enter a root task title.",
          "Zadajte názov hlavnej úlohy.",
          "Adja meg a fő feladat címét.",
        ),
      );
      return;
    }
    const blankDraftPrereq = prerequisites.find((p) => p.id.startsWith("tmp-") && !p.title.trim());
    if (blankDraftPrereq) {
      setError(
        t(
          "Please enter a title for each new prerequisite task.",
          "Zadajte názov pre každú novú predchádzajúcu úlohu.",
          "Adjon meg címet minden új előfeltételhez.",
        ),
      );
      setSlideoutTarget({ kind: "prereq", id: blankDraftPrereq.id });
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
        detached_subtask_ids: detachedSubtaskIds,
        prerequisite_task_ids: prerequisites.filter((p) => !p.id.startsWith("tmp-")).map((p) => p.id),
        prerequisites,
        queued_followups: queuedFollowups,
      });
      const idMap = res.id_map || {};
      const flushFailures: string[] = [];
      for (const [nodeKey, uploads] of Object.entries(pendingUploadsByNode)) {
        const realId = idMap[nodeKey] ?? (nodeKey === root.id ? res.saved_task_id : nodeKey);
        if (!realId || realId.startsWith("tmp-")) continue;
        for (const item of uploads) {
          try {
            await uploadTaskFile(realId, item.file);
          } catch {
            flushFailures.push(item.file.name);
          }
        }
      }
      for (const [nodeKey, copies] of Object.entries(pendingCopiesByNode)) {
        const realId = idMap[nodeKey] ?? (nodeKey === root.id ? res.saved_task_id : nodeKey);
        if (!realId || realId.startsWith("tmp-")) continue;
        for (const item of copies) {
          try {
            await copyFileToTask(realId, item.source);
          } catch {
            flushFailures.push(item.source.fileName);
          }
        }
      }
      if (Object.keys(pendingUploadsByNode).length > 0 || Object.keys(pendingCopiesByNode).length > 0) {
        setPendingUploadsByNode({});
        setPendingCopiesByNode({});
        setFileRefreshTick((k) => k + 1);
      }

      setRoot({ ...res.root, dev_spec_ids: (res.dev_specs || []).map((s) => s.id) });
      setSubtasks(
        (res.subtasks || []).map((s) => ({
          ...s,
          dev_spec_ids: (s.dev_specs || []).map((sp) => sp.id),
        })),
      );
      setDetachedSubtaskIds([]);
      setPrerequisites(
        (res.prerequisites || []).map((p) => ({
          ...p,
          dev_spec_ids: (p.dev_specs || []).map((sp) => sp.id),
          dirty: false,
        })),
      );
      setDependents(res.dependents || []);
      setQueuedFollowups((res.queued_followups || []).map(normalizeRuleTree));
      setSlideoutTarget(null);
      setEditorLoadKey((k) => k + 1);
      markClean(
        JSON.stringify([
          { ...res.root, dev_spec_ids: (res.dev_specs || []).map((s) => s.id) },
          (res.subtasks || []).map((s) => ({
            ...s,
            dev_spec_ids: (s.dev_specs || []).map((sp) => sp.id),
          })),
          (res.prerequisites || []).map((p) => ({
            ...p,
            dev_spec_ids: (p.dev_specs || []).map((sp) => sp.id),
            dirty: false,
          })),
          (res.queued_followups || []).map(normalizeRuleTree),
        ]),
      );
      setNotice(
        flushFailures.length > 0
          ? t(
              `Task flow saved, but ${flushFailures.length} file(s) failed to attach: ${flushFailures.join(", ")}`,
              `Tok úloh bol uložený, ale ${flushFailures.length} súbor(ov) sa nepodarilo nahrať: ${flushFailures.join(", ")}`,
              `A feladatfolyam mentve, de ${flushFailures.length} fájlt nem sikerült csatolni: ${flushFailures.join(", ")}`,
            )
          : t(
              "Advanced task flow saved.",
              "Pokročilá úloha a reťazec boli uložené.",
              "A haladó feladatfolyam mentve.",
            ),
      );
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

  const subtaskIdSet = useMemo(() => new Set(subtasks.map((s) => s.id)), [subtasks]);
  const totalOnDoneSteps = useMemo(() => countAllChainSteps(queuedFollowups), [queuedFollowups]);
  const { isDirty: isFlowDirty, markClean } = useFormDirty(
    loading ? null : root.id || "new",
    JSON.stringify([root, subtasks, prerequisites, queuedFollowups]),
  );

  const orderedSubtasks = useMemo(() => {
    const byParent = new Map<string, AdvancedTaskNode[]>();
    for (const s of subtasks) {
      const pid = s.parent_task_id || root.id;
      const list = byParent.get(pid);
      if (list) list.push(s);
      else byParent.set(pid, [s]);
    }
    const out: Array<{ node: AdvancedTaskNode; depth: number }> = [];
    const seen = new Set<string>([root.id]);
    const walk = (pid: string, depth: number) => {
      if (depth > 4) return;
      for (const ch of byParent.get(pid) ?? []) {
        if (seen.has(ch.id)) continue;
        seen.add(ch.id);
        out.push({ node: ch, depth });
        walk(ch.id, depth + 1);
      }
    };
    walk(root.id, 1);
    return out;
  }, [subtasks, root.id]);

  const followupCountByTaskId = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of queuedFollowups) {
      const k = r.trigger_task_id || root.id;
      map.set(k, (map.get(k) ?? 0) + 1);
    }
    return map;
  }, [queuedFollowups, root.id]);

  return (
    <div
      style={entityAccentStyle("tasks")}
      className="flex min-h-screen flex-col bg-slate-50/80"
      data-testid="advanced-task-view"
    >
      {/* Header bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 bg-white px-5 py-3 shadow-2xs">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate(isNew ? "tasks" : `task-${encodeURIComponent(root.id)}`)}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-ui font-medium text-gray-700 hover:bg-gray-50"
          >
            <ArrowLeft className="size-4" />
            {t("Back", "Späť", "Vissza")}
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="type-overline inline-flex items-center gap-1 rounded-md border border-entity-border bg-entity-subtle px-2 py-0.5 text-entity-text">
                <GitBranch className="size-3" />
                {t("Advanced task", "Pokročilá úloha", "Haladó feladat")}
              </span>
              <span className="text-caption text-gray-500">
                {subtasks.length} {t("subtasks", "podúloh", "alfeladat")} · {prerequisites.length}{" "}
                {t("prereq", "pred.", "előf.")} · {queuedFollowups.length}{" "}
                {t("chains", "reťazce", "lánc")} ({totalOnDoneSteps} {t("steps", "krokov", "lépés")})
              </span>
            </div>
            <h1 className="truncate text-title-sm font-bold text-gray-900">
              {root.title || t("New advanced task", "Nová pokročilá úloha", "Új haladó feladat")}
            </h1>
          </div>
        </div>

        <button
          type="button"
          disabled={saving || loading}
          data-testid="save-advanced-task-button"
          data-dirty={isFlowDirty ? "true" : "false"}
          onClick={() => void handleSave()}
          className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-entity-solid px-4 text-ui font-semibold text-white shadow-xs transition hover:opacity-90 disabled:opacity-60 ${
            isFlowDirty && !saving && !loading ? "save-dirty-pulse" : ""
          }`}
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          {t("Save task flow", "Uložiť tok úloh", "Folyamat mentése")}
        </button>
      </header>

      {(error || notice) && (
        <div
          className={`border-b px-5 py-2 text-ui font-medium ${
            error
              ? "border-rose-200 bg-rose-50 text-rose-700"
              : "border-emerald-200 bg-emerald-50 text-emerald-800"
          }`}
        >
          {error || notice}
        </div>
      )}

      {loading ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-body text-gray-500">
          <Loader2 className="size-5 animate-spin" />
          {t("Loading task flow…", "Načítavam tok úloh…", "Feladatfolyam betöltése…")}
        </div>
      ) : (
        <div className="flex-1 overflow-x-clip px-4 py-6 sm:px-6">
          <div
            ref={workspaceRef}
            className="relative grid grid-cols-1 items-start gap-8 xl:grid-cols-[minmax(14.5rem,1fr)_minmax(34rem,2.2fr)_minmax(14.5rem,1fr)] xl:gap-10"
          >
            {/* SVG Bézier connector layer (xl+ 3-column flow) */}
            {connectors.length > 0 && (
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 hidden h-full w-full overflow-visible xl:block"
                style={{ zIndex: 0 }}
              >
                <defs>
                  <marker id="adv-arrow-slate" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                  </marker>
                  <marker id="adv-arrow-indigo" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#6366f1" />
                  </marker>
                  <marker id="adv-arrow-violet" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#7c3aed" />
                  </marker>
                  <marker id="adv-arrow-sky" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#0ea5e9" />
                  </marker>
                  <marker id="adv-arrow-emerald" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#10b981" />
                  </marker>
                </defs>
                {connectors.map((c) => {
                  const dx = Math.max(36, Math.abs(c.x2 - c.x1) * 0.45);
                  const d = `M ${c.x1} ${c.y1} C ${c.x1 + dx} ${c.y1}, ${c.x2 - dx} ${c.y2}, ${c.x2} ${c.y2}`;
                  const marker =
                    c.color === "#6366f1"
                      ? "url(#adv-arrow-indigo)"
                      : c.color === "#7c3aed"
                        ? "url(#adv-arrow-violet)"
                        : c.color === "#0ea5e9"
                          ? "url(#adv-arrow-sky)"
                          : c.color === "#10b981"
                            ? "url(#adv-arrow-emerald)"
                            : "url(#adv-arrow-slate)";
                  return (
                    <path
                      key={c.id}
                      d={d}
                      fill="none"
                      stroke={c.color}
                      strokeWidth={c.dashed ? 2 : 1.75}
                      strokeDasharray={c.dashed ? "6 4" : undefined}
                      markerEnd={marker}
                      opacity={0.78}
                    />
                  );
                })}
              </svg>
            )}

            {/* Left Column: Prerequisites */}
            <aside className="relative z-10 min-w-0">
              <PrerequisitesColumn
                rootId={root.id}
                subtaskIds={subtaskIdSet}
                prerequisites={prerequisites}
                allTasks={tasks}
                selectedPrereqId={slideoutTarget?.kind === "prereq" ? slideoutTarget.id : null}
                systemLanguage={systemLanguage}
                setRef={setRef}
                onChooseExisting={handleChooseExistingPrereq}
                onCreateOnSpot={handleCreatePrereqOnSpot}
                onSelectPrereq={(id) => setSlideoutTarget({ kind: "prereq", id })}
                onRemovePrereq={handleRemovePrereq}
              />
            </aside>

            {/* Center Column: Root Task Form + Indented Recursive Subtask Forms */}
            <main className="relative z-10 min-w-0">
              <AdvancedTaskFormCard
                node={root}
                depth={0}
                allSubtasks={subtasks}
                lookups={lookups}
                editorLoadKey={editorLoadKey}
                collapsedIds={collapsedSubtasks}
                followupCountByTaskId={followupCountByTaskId}
                setNodeRef={setRef}
                onToggleCollapse={(id) =>
                  setCollapsedSubtasks((prev) => {
                    const next = new Set(prev);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    return next;
                  })
                }
                onUpdateNode={handleUpdateCenterNode}
                onAddSubtask={handleAddSubtask}
                onAddFollowupForTask={handleAddParallelChain}
                onRemoveSubtask={handleRemoveSubtask}
              />
            </main>

            {/* Right Column: On-Done Sequential & Parallel Chains */}
            <aside className="relative z-10 min-w-0">
              <OnDoneChainsColumn
                root={root}
                orderedSubtasks={orderedSubtasks}
                dependents={dependents}
                queuedFollowups={queuedFollowups}
                selectedStepId={slideoutTarget?.kind === "ruleStep" ? slideoutTarget.stepId : null}
                selectedDependentId={slideoutTarget?.kind === "dependent" ? slideoutTarget.id : null}
                systemLanguage={systemLanguage}
                setRef={setRef}
                onAddParallelChain={handleAddParallelChain}
                onAddNextInChain={handleAddNextInChain}
                onSelectStep={(ruleId, stepId) =>
                  setSlideoutTarget({ kind: "ruleStep", ruleId, stepId })
                }
                onDeleteStep={handleDeleteStep}
                onSelectDependent={(id) => setSlideoutTarget({ kind: "dependent", id })}
              />
            </aside>
          </div>
        </div>
      )}

      {!loading && (
        <StickySaveBar
          dirty={isFlowDirty}
          type="button"
          onSave={() => void handleSave()}
          disabled={saving || loading}
          saving={saving}
          variant="floating"
          className="mx-5 mb-4"
          testId="advanced-task-sticky-save-btn"
          barTestId="advanced-task-sticky-save-bar"
          label={t("Save task flow", "Uložiť tok úloh", "Folyamat mentése")}
          t={t}
        />
      )}

      {/* Slide-out editor for Prerequisites, On-Done Chain Steps & Dependents */}
      <TaskNodeSlideout
        target={slideoutTarget}
        root={root}
        subtasks={subtasks}
        prerequisites={prerequisites}
        dependents={dependents}
        queuedFollowups={queuedFollowups}
        lookups={lookups}
        onClose={() => setSlideoutTarget(null)}
        onUpdatePrereq={handleUpdatePrereq}
        onRemovePrereq={handleRemovePrereq}
        onUpdateStep={handleUpdateStep}
        onDeleteStep={handleDeleteStep}
        onAddNextInChain={handleAddNextInChain}
        onOpenTask={(id) => {
          setSlideoutTarget(null);
          onNavigate(`tasks/advanced/${encodeURIComponent(id)}`);
        }}
      />
    </div>
  );
};
