import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  FileCode2,
  GitBranch,
  GitFork,
  ListTree,
  Plus,
  Search,
  Sparkles,
  Unlink,
} from "lucide-react";
import type { Task } from "../../../types";
import type { Language } from "../../../utils/translations";
import {
  formatDeadlineRuleLabel,
  type AdvancedTaskNode,
  type TaskChainRule,
} from "../../../utils/advancedTasksApi";

export type SelectedFlowNode =
  | { kind: "root" }
  | { kind: "subtask"; id: string }
  | { kind: "rule"; id: string }
  | { kind: "prereq"; id: string }
  | { kind: "dependent"; id: string };

interface Connector {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  dashed: boolean;
  color: string;
}

interface TaskFlowCanvasProps {
  root: AdvancedTaskNode;
  subtasks: AdvancedTaskNode[];
  prerequisites: AdvancedTaskNode[];
  dependents: AdvancedTaskNode[];
  queuedFollowups: TaskChainRule[];
  allTasks: Task[];
  selected: SelectedFlowNode;
  systemLanguage: Language;
  onSelect: (sel: SelectedFlowNode) => void;
  onAddSubtask: (parentId: string) => void;
  onAddPrerequisite: (taskId: string) => void;
  onRemovePrerequisite: (taskId: string) => void;
  onAddFollowup: (anchorId?: string) => void;
  onToggleRulePrereq: (ruleId: string, prereqId: string) => void;
  onAddChainedStep: (ruleId: string) => void;
}

export const TaskFlowCanvas: React.FC<TaskFlowCanvasProps> = ({
  root,
  subtasks,
  prerequisites,
  dependents,
  queuedFollowups,
  allTasks,
  selected,
  systemLanguage,
  onSelect,
  onAddSubtask,
  onAddPrerequisite,
  onRemovePrerequisite,
  onAddFollowup,
  onToggleRulePrereq,
  onAddChainedStep,
}) => {
  const t = (en: string, sk: string, hu: string) =>
    systemLanguage === "sk" ? sk : systemLanguage === "hu" ? hu : en;

  const [viewMode, setViewMode] = useState<"flow" | "tree">("flow");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [prereqPickerOpen, setPrereqPickerOpen] = useState(false);
  const [prereqQuery, setPrereqQuery] = useState("");
  const [draggingFromId, setDraggingFromId] = useState<string | null>(null);
  const [connectors, setConnectors] = useState<Connector[]>([]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Map<string, HTMLElement>>(new Map());

  const setRef = (key: string) => (el: HTMLElement | null) => {
    if (el) nodeRefs.current.set(key, el);
    else nodeRefs.current.delete(key);
  };

  // Build ordered recursive subtask list for rendering
  const orderedSubtasks = useMemo(() => {
    const byParent = new Map<string, AdvancedTaskNode[]>();
    for (const s of subtasks) {
      const pid = s.parent_task_id || root.id;
      const list = byParent.get(pid);
      if (list) list.push(s);
      else byParent.set(pid, [s]);
    }
    const out: Array<{ node: AdvancedTaskNode; depth: number; hasChildren: boolean }> = [];
    const seen = new Set<string>([root.id]);
    const walk = (pid: string, depth: number) => {
      for (const ch of byParent.get(pid) ?? []) {
        if (seen.has(ch.id)) continue;
        seen.add(ch.id);
        const hasChildren = (byParent.get(ch.id)?.length ?? 0) > 0;
        out.push({ node: ch, depth, hasChildren });
        if (!collapsed.has(ch.id)) {
          walk(ch.id, depth + 1);
        }
      }
    };
    walk(root.id, 1);
    return out;
  }, [subtasks, root.id, collapsed]);

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const prereqCandidates = useMemo(() => {
    const excluded = new Set([root.id, ...subtasks.map((s) => s.id), ...prerequisites.map((p) => p.id)]);
    const q = prereqQuery.trim().toLowerCase();
    return allTasks
      .filter((tk) => tk.externalSource !== "clickup" && !excluded.has(tk.id))
      .filter((tk) => !q || tk.title.toLowerCase().includes(q) || tk.id.toLowerCase().includes(q))
      .slice(0, 12);
  }, [allTasks, root.id, subtasks, prerequisites, prereqQuery]);

  // Measure node anchor points and compute curved SVG Bézier connectors
  useLayoutEffect(() => {
    if (viewMode !== "flow" || !containerRef.current) {
      setConnectors([]);
      return;
    }
    const box = containerRef.current.getBoundingClientRect();
    const ptRight = (key: string) => {
      const el = nodeRefs.current.get(key);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.right - box.left, y: r.top + r.height / 2 - box.top };
    };
    const ptLeft = (key: string) => {
      const el = nodeRefs.current.get(key);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left - box.left, y: r.top + r.height / 2 - box.top };
    };

    const next: Connector[] = [];
    // Prerequisite -> Root (solid slate)
    const rootIn = ptLeft(`root:${root.id}`);
    if (rootIn) {
      for (const p of prerequisites) {
        const out = ptRight(`prereq:${p.id}`);
        if (out) {
          next.push({ id: `p-${p.id}`, x1: out.x, y1: out.y, x2: rootIn.x, y2: rootIn.y, dashed: false, color: "#64748b" });
        }
      }
    }
    // Root -> Active Dependent (solid emerald/blue)
    const rootOut = ptRight(`root:${root.id}`);
    if (rootOut) {
      for (const d of dependents) {
        const dIn = ptLeft(`dep:${d.id}`);
        if (dIn) {
          next.push({ id: `d-${d.id}`, x1: rootOut.x, y1: rootOut.y, x2: dIn.x, y2: dIn.y, dashed: false, color: "#0ea5e9" });
        }
      }
    }
    // Fan-in prerequisites & root -> Queued Follow-ups (dashed indigo)
    for (const rule of queuedFollowups) {
      const rIn = ptLeft(`rule:${rule.id}`);
      if (!rIn) continue;
      const srcs = rule.prerequisite_task_ids.length > 0 ? rule.prerequisite_task_ids : [root.id];
      for (const srcId of srcs) {
        const key = srcId === root.id ? `root:${root.id}` : nodeRefs.current.has(`prereq:${srcId}`) ? `prereq:${srcId}` : `sub:${srcId}`;
        const out = ptRight(key) ?? rootOut;
        if (out) {
          next.push({ id: `r-${srcId}-${rule.id}`, x1: out.x, y1: out.y, x2: rIn.x, y2: rIn.y, dashed: true, color: "#6366f1" });
        }
      }
    }
    setConnectors(next);
  }, [viewMode, root.id, prerequisites, subtasks, dependents, queuedFollowups, collapsed, selected]);

  const isSelected = (kind: SelectedFlowNode["kind"], id?: string) =>
    selected.kind === kind && (kind === "root" || ("id" in selected && selected.id === id));

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50/70">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-ui font-semibold">
          <button
            type="button"
            onClick={() => setViewMode("flow")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 ${
              viewMode === "flow" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
            }`}
          >
            <GitFork className="size-3.5" />
            {t("Visual flow", "Vizuálny tok", "Vizuális folyamat")}
          </button>
          <button
            type="button"
            onClick={() => setViewMode("tree")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 ${
              viewMode === "tree" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
            }`}
          >
            <ListTree className="size-3.5" />
            {t("Compact tree", "Kompaktný strom", "Kompakt fa")}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-caption text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-5 bg-slate-500" />
            {t("Active prerequisite", "Aktívna väzba", "Aktív előfeltétel")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-5 border-t-2 border-dashed border-indigo-500" />
            {t("Created on Done", "Vytvorí sa po dokončení", "Kész után jön létre")}
          </span>
        </div>
      </div>

      {/* Canvas body */}
      <div className="relative flex-1 overflow-auto p-5">
        <div
          ref={containerRef}
          className={
            viewMode === "flow"
              ? "relative grid min-w-max grid-cols-3 items-start gap-14 pb-8"
              : "mx-auto max-w-3xl space-y-5 pb-8"
          }
        >
          {/* SVG Bézier connector layer */}
          {viewMode === "flow" && connectors.length > 0 && (
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
              style={{ zIndex: 0 }}
            >
              <defs>
                <marker id="flow-arrow-slate" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                </marker>
                <marker id="flow-arrow-indigo" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#6366f1" />
                </marker>
                <marker id="flow-arrow-sky" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#0ea5e9" />
                </marker>
              </defs>
              {connectors.map((c) => {
                const dx = Math.max(40, Math.abs(c.x2 - c.x1) * 0.45);
                const d = `M ${c.x1} ${c.y1} C ${c.x1 + dx} ${c.y1}, ${c.x2 - dx} ${c.y2}, ${c.x2} ${c.y2}`;
                const marker = c.color === "#6366f1" ? "url(#flow-arrow-indigo)" : c.color === "#0ea5e9" ? "url(#flow-arrow-sky)" : "url(#flow-arrow-slate)";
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

          {/* Column 1: Upstream Prerequisites */}
          <div className="relative z-10 w-64 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-caption font-bold uppercase tracking-wide text-slate-500">
                {t("Prerequisites", "Predchádzajúce úlohy", "Előfeltételek")} ({prerequisites.length})
              </h3>
              <button
                type="button"
                data-testid="add-prerequisite-button"
                onClick={() => setPrereqPickerOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-caption font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Plus className="size-3" />
                {t("Add", "Pridať", "Hozzáadás")}
              </button>
            </div>

            {prereqPickerOpen && (
              <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-md">
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute left-2 top-2 size-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={prereqQuery}
                    onChange={(e) => setPrereqQuery(e.target.value)}
                    placeholder={t("Search existing task…", "Hľadať úlohu…", "Feladat keresése…")}
                    className="w-full rounded-lg border border-slate-200 py-1.5 pl-7 pr-2 text-ui outline-none focus:border-indigo-400"
                  />
                </div>
                <div className="max-h-48 space-y-1 overflow-y-auto">
                  {prereqCandidates.map((tk) => (
                    <button
                      key={tk.id}
                      type="button"
                      onClick={() => {
                        onAddPrerequisite(tk.id);
                        setPrereqPickerOpen(false);
                        setPrereqQuery("");
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-ui hover:bg-indigo-50"
                    >
                      <span className="truncate font-medium text-slate-800">{tk.title}</span>
                      <span className="shrink-0 text-micro text-slate-400">{tk.status}</span>
                    </button>
                  ))}
                  {prereqCandidates.length === 0 && (
                    <p className="py-2 text-center text-caption text-slate-400">
                      {t("No matching tasks", "Žiadne úlohy", "Nincs találat")}
                    </p>
                  )}
                </div>
              </div>
            )}

            {prerequisites.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white/60 p-4 text-center text-caption text-slate-400">
                {t("No blocking prerequisites.", "Žiadne blokujúce úlohy.", "Nincs blokkoló előfeltétel.")}
              </div>
            ) : (
              prerequisites.map((p) => (
                <div
                  key={p.id}
                  ref={setRef(`prereq:${p.id}`)}
                  draggable
                  onDragStart={() => setDraggingFromId(p.id)}
                  onDragEnd={() => setDraggingFromId(null)}
                  onClick={() => onSelect({ kind: "prereq", id: p.id })}
                  className={`group relative cursor-pointer rounded-xl border bg-white p-3 shadow-2xs transition ${
                    isSelected("prereq", p.id)
                      ? "border-indigo-500 ring-2 ring-indigo-200"
                      : "border-slate-200 hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-block rounded bg-slate-100 px-1.5 py-0.5 text-micro font-semibold uppercase text-slate-600">
                        {p.status}
                      </span>
                      <p className="mt-1 truncate text-ui font-semibold text-slate-900">{p.title}</p>
                      <p className="mt-0.5 text-caption text-slate-500 tabular-nums">{p.deadline}</p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemovePrerequisite(p.id);
                      }}
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      title={t("Remove prerequisite", "Odobrať väzbu", "Előfeltétel törlése")}
                    >
                      <Unlink className="size-3.5" />
                    </button>
                  </div>
                  {viewMode === "flow" && (
                    <span
                      title={t("Drag onto a follow-up task to add fan-in prerequisite", "Potiahnite na nadväzujúcu úlohu", "Húzza egy követő feladatra")}
                      className="absolute -right-2 top-1/2 size-3.5 -translate-y-1/2 rounded-full border-2 border-white bg-slate-500 shadow-xs"
                    />
                  )}
                </div>
              ))
            )}
          </div>

          {/* Column 2: Root Task + Recursive Subtask Tree */}
          <div className="relative z-10 w-80 space-y-2.5">
            <h3 className="text-caption font-bold uppercase tracking-wide text-slate-500">
              {t("Task & recursive subtasks", "Úloha a podúlohy", "Feladat és alfeladatok")}
            </h3>

            {/* Root Card */}
            <div
              ref={setRef(`root:${root.id}`)}
              draggable
              onDragStart={() => setDraggingFromId(root.id)}
              onDragEnd={() => setDraggingFromId(null)}
              onClick={() => onSelect({ kind: "root" })}
              data-testid="flow-root-card"
              className={`relative cursor-pointer rounded-2xl border-2 bg-white p-4 shadow-sm transition ${
                isSelected("root")
                  ? "border-indigo-600 ring-2 ring-indigo-200"
                  : "border-indigo-200 hover:border-indigo-400"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-caption font-bold text-indigo-700">
                  <GitBranch className="size-3" />
                  {t("Root task", "Hlavná úloha", "Fő feladat")}
                </span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-micro font-semibold uppercase text-slate-600">
                  {root.priority}
                </span>
              </div>
              <h4 className="mt-2 text-body font-bold text-slate-900">
                {root.title || t("Untitled task", "Úloha bez názvu", "Névtelen feladat")}
              </h4>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-caption text-slate-500">
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Clock className="size-3" />
                  {root.deadline}
                </span>
                {(root.dev_spec_ids?.length || root.dev_specs?.length || 0) > 0 && (
                  <span className="inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 text-micro font-semibold text-indigo-700">
                    <FileCode2 className="size-3" />
                    {root.dev_spec_ids?.length || root.dev_specs?.length} spec
                  </span>
                )}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5">
                <button
                  type="button"
                  data-testid="add-root-subtask-button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAddSubtask(root.id);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-caption font-semibold text-slate-700 hover:bg-white"
                >
                  <Plus className="size-3" />
                  {t("Add subtask", "Pridať podúlohu", "Alfeladat")}
                </button>
                <button
                  type="button"
                  data-testid="add-followup-button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAddFollowup(root.id);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-caption font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  <Sparkles className="size-3" />
                  {t("Create on Done", "Vytvoriť po dokončení", "Kész után létrehoz")}
                </button>
              </div>
            </div>

            {/* Recursive Subtask Tree */}
            <div className="space-y-2">
              {orderedSubtasks.map(({ node, depth, hasChildren }) => {
                const indentClass =
                  depth === 1 ? "ml-4" : depth === 2 ? "ml-8" : depth === 3 ? "ml-12" : "ml-14";
                return (
                  <div
                    key={node.id}
                    ref={setRef(`sub:${node.id}`)}
                    draggable
                    onDragStart={() => setDraggingFromId(node.id)}
                    onDragEnd={() => setDraggingFromId(null)}
                    onClick={() => onSelect({ kind: "subtask", id: node.id })}
                    data-testid={`flow-subtask-${node.id}`}
                    className={`${indentClass} cursor-pointer rounded-xl border bg-white px-3 py-2.5 shadow-2xs transition ${
                      isSelected("subtask", node.id)
                        ? "border-indigo-500 ring-2 ring-indigo-200"
                        : "border-slate-200 hover:border-indigo-300"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-start gap-1.5">
                        {hasChildren && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleCollapse(node.id);
                            }}
                            className="mt-0.5 rounded text-slate-400 hover:text-slate-700"
                          >
                            {collapsed.has(node.id) ? (
                              <ChevronRight className="size-3.5" />
                            ) : (
                              <ChevronDown className="size-3.5" />
                            )}
                          </button>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-micro font-bold text-slate-400">L{depth}</span>
                            <span className="truncate text-ui font-semibold text-slate-800">
                              {node.title || t("Untitled subtask", "Podúloha bez názvu", "Névtelen alfeladat")}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-caption text-slate-500">
                            <span>{node.status}</span>
                            <span className="tabular-nums">{node.deadline}</span>
                          </div>
                        </div>
                      </div>
                      {depth < 8 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAddSubtask(node.id);
                          }}
                          className="shrink-0 rounded-md border border-slate-200 bg-slate-50 p-1 text-slate-500 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
                          title={t("Add nested subtask", "Pridať vnorenú podúlohu", "Beágyazott alfeladat")}
                        >
                          <Plus className="size-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Column 3: Active Dependents & Queued Follow-ups */}
          <div className="relative z-10 w-72 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-caption font-bold uppercase tracking-wide text-slate-500">
                {t("Follow-ups & chain", "Nadväzujúce úlohy", "Követő feladatok")} ({dependents.length + queuedFollowups.length})
              </h3>
              <button
                type="button"
                onClick={() => onAddFollowup(root.id)}
                className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-caption font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                <Plus className="size-3" />
                {t("Add", "Pridať", "Hozzáadás")}
              </button>
            </div>

            {dependents.map((d) => (
              <div
                key={d.id}
                ref={setRef(`dep:${d.id}`)}
                onClick={() => onSelect({ kind: "dependent", id: d.id })}
                className={`cursor-pointer rounded-xl border bg-white p-3 shadow-2xs transition ${
                  isSelected("dependent", d.id)
                    ? "border-sky-500 ring-2 ring-sky-200"
                    : "border-sky-200 hover:border-sky-400"
                }`}
              >
                <span className="rounded bg-sky-50 px-1.5 py-0.5 text-micro font-semibold uppercase text-sky-700">
                  {t("Active", "Aktívna", "Aktív")} · {d.status}
                </span>
                <p className="mt-1 truncate text-ui font-semibold text-slate-900">{d.title}</p>
                <p className="mt-0.5 text-caption text-slate-500 tabular-nums">{d.deadline}</p>
              </div>
            ))}

            {queuedFollowups.map((rule) => (
              <div
                key={rule.id}
                ref={setRef(`rule:${rule.id}`)}
                onDragOver={(e) => {
                  if (draggingFromId) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (draggingFromId && !rule.fired_at) {
                    onToggleRulePrereq(rule.id, draggingFromId);
                  }
                  setDraggingFromId(null);
                }}
                onClick={() => onSelect({ kind: "rule", id: rule.id })}
                data-testid={`flow-rule-${rule.id}`}
                className={`cursor-pointer rounded-xl border-2 border-dashed p-3.5 transition ${
                  rule.fired_at
                    ? "border-emerald-300 bg-emerald-50/50"
                    : isSelected("rule", rule.id)
                      ? "border-indigo-500 bg-indigo-50/60 ring-2 ring-indigo-200"
                      : draggingFromId
                        ? "border-indigo-400 bg-indigo-50/40"
                        : "border-indigo-200 bg-white hover:border-indigo-400"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span
                    className={`rounded px-1.5 py-0.5 text-micro font-bold uppercase ${
                      rule.fired_at ? "bg-emerald-100 text-emerald-800" : "bg-indigo-100 text-indigo-700"
                    }`}
                  >
                    {rule.fired_at
                      ? t("Spawned", "Vytvorená", "Létrejött")
                      : t("On Done", "Po dokončení", "Kész után")}
                  </span>
                  {rule.prerequisite_task_ids.length > 1 && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-micro font-semibold text-amber-800">
                      {t(
                        `Waits for ${rule.prerequisite_task_ids.length}`,
                        `Čaká na ${rule.prerequisite_task_ids.length}`,
                        `${rule.prerequisite_task_ids.length} előfeltétel`,
                      )}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-ui font-bold text-slate-900">
                  {rule.title || t("Untitled follow-up", "Nadväzujúca úloha", "Követő feladat")}
                </p>
                <p className="mt-1 inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-caption font-medium text-slate-600">
                  <Clock className="size-3" />
                  {formatDeadlineRuleLabel(rule, systemLanguage)}
                </p>
                {(rule.next_rules_blueprint?.length ?? 0) > 0 && (
                  <p className="mt-1 text-caption text-indigo-600">
                    +{rule.next_rules_blueprint.length} {t("chained next", "ďalší krok", "további lépés")}
                  </p>
                )}
                {!rule.fired_at && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddChainedStep(rule.id);
                    }}
                    className="mt-2 inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-0.5 text-caption font-semibold text-indigo-700 hover:bg-indigo-50"
                  >
                    <Plus className="size-3" />
                    {t("Add next step", "Pridať ďalší krok", "Következő lépés")}
                  </button>
                )}
              </div>
            ))}

            {dependents.length === 0 && queuedFollowups.length === 0 && (
              <div className="rounded-xl border border-dashed border-indigo-200 bg-white/60 p-4 text-center text-caption text-slate-400">
                {t(
                  "No follow-up tasks yet. Add one to auto-create it when this task finishes.",
                  "Zatiaľ žiadne nadväzujúce úlohy. Pridajte pravidlo pre automatické vytvorenie po dokončení.",
                  "Még nincs követő feladat. Adjon hozzá egyet az automatikus létrehozáshoz.",
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
