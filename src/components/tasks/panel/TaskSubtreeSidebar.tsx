import React, { useMemo, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, GitBranch, ListTree } from "lucide-react";
import type { Task } from "../../../types";
import type { Translate } from "../../../utils/taskLabels";
import {
  collectTaskHierarchy,
  rollupSubtaskCounts,
  type RecursiveTaskNode,
} from "../../../utils/taskTree";

interface TaskSubtreeSidebarProps {
  currentTaskId: string;
  allTasks: readonly Task[];
  isDone: (status: string) => boolean;
  taskStateColors: Record<string, string>;
  onSelectTask: (task: Task) => void;
  onOpenAdvancedFlow: (rootTaskId: string) => void;
  t: Translate;
}

/**
 * ClickUp-style task hierarchy rail rendered on the left edge of the right task
 * slideout (`TaskSidePanel`), allowing one-click switching between the root task
 * and any nested subtask (L1–L4).
 */
export const TaskSubtreeSidebar: React.FC<TaskSubtreeSidebarProps> = ({
  currentTaskId,
  allTasks,
  isDone,
  taskStateColors,
  onSelectTask,
  onOpenAdvancedFlow,
  t,
}) => {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());

  const hierarchy = useMemo(
    () => collectTaskHierarchy(allTasks, currentTaskId),
    [allTasks, currentTaskId],
  );

  if (!hierarchy || !hierarchy.hasSubtasks) return null;

  const { root, tree } = hierarchy;
  const rollup = rollupSubtaskCounts(allTasks, root.id, isDone);
  const pct = rollup.total > 0 ? Math.round((rollup.done / rollup.total) * 100) : 0;

  const toggleCollapse = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderNode = (node: RecursiveTaskNode): React.ReactNode => {
    const tk = node.task;
    const isActive = tk.id === currentTaskId;
    const done = isDone(tk.status);
    const hasChildren = node.children.length > 0;
    const isCollapsed = collapsedIds.has(tk.id);
    const dotColor = taskStateColors[tk.status] || (done ? "#10b981" : "#64748b");
    const childRollup = hasChildren ? rollupSubtaskCounts(allTasks, tk.id, isDone) : null;
    const indentClass =
      node.depth === 0 ? "pl-2" : node.depth === 1 ? "pl-4" : node.depth === 2 ? "pl-6" : node.depth === 3 ? "pl-8" : "pl-10";

    return (
      <div key={tk.id}>
        <div
          className={`group flex items-center gap-1 rounded-md pr-1.5 transition ${indentClass} ${
            isActive
              ? "bg-indigo-50 text-indigo-900 ring-1 ring-indigo-200"
              : "text-gray-700 hover:bg-gray-100"
          }`}
        >
          {hasChildren && node.depth > 0 ? (
            <button
              type="button"
              onClick={(e) => toggleCollapse(tk.id, e)}
              aria-label={isCollapsed ? t("Expand", "Rozbaliť", "Kibontás") : t("Collapse", "Zbaliť", "Összecsukás")}
              className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-gray-400 hover:bg-gray-200 hover:text-gray-700"
            >
              {isCollapsed ? <ChevronRight className="size-3" /> : <ChevronDown className="size-3" />}
            </button>
          ) : (
            <span className="size-2 shrink-0" />
          )}

          <button
            type="button"
            data-testid={`subtree-item-${tk.id}`}
            onClick={() => !isActive && onSelectTask(tk)}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1.5 text-left"
          >
            {done ? (
              <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" />
            ) : (
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: dotColor }}
              />
            )}
            <span
              className={`min-w-0 flex-1 truncate text-ui ${
                isActive ? "font-bold" : node.depth === 0 ? "font-semibold" : "font-medium"
              } ${done && !isActive ? "text-gray-400 line-through" : ""}`}
              title={tk.title}
            >
              {tk.title || t("Untitled task", "Úloha bez názvu", "Névtelen feladat")}
            </span>
            {childRollup && node.depth > 0 && (
              <span className="shrink-0 rounded bg-gray-100 px-1 py-0.5 text-micro font-semibold tabular-nums text-gray-500">
                {childRollup.done}/{childRollup.total}
              </span>
            )}
          </button>
        </div>

        {hasChildren && !isCollapsed && (
          <div className="mt-0.5 space-y-0.5">
            {node.children.map((ch) => renderNode(ch))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col p-3" data-testid="task-subtree-sidebar">
      <div className="mb-3 space-y-1.5 border-b border-gray-200 pb-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="type-overline inline-flex items-center gap-1 text-gray-500">
            <ListTree className="size-3" />
            {t("Subtasks", "Podúlohy", "Alfeladatok")}
          </span>
          <span className="text-caption font-bold tabular-nums text-gray-700">
            {rollup.done}/{rollup.total}
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-200">
          <div
            className={`h-full rounded-full transition-all ${pct === 100 ? "bg-emerald-500" : "bg-indigo-500"}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
        {renderNode(tree)}
      </div>

      <button
        type="button"
        onClick={() => onOpenAdvancedFlow(root.id)}
        className="mt-3 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-caption font-semibold text-indigo-700 shadow-2xs transition hover:bg-indigo-50"
      >
        <GitBranch className="size-3.5" />
        {t("Open flow builder", "Otvoriť tok úloh", "Folyamat szerkesztése")}
      </button>
    </div>
  );
};
