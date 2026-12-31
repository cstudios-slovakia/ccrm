import type { Task } from "../types";

export interface RecursiveTaskNode {
  task: Task;
  depth: number;
  children: RecursiveTaskNode[];
  /** Present when a subtask's parent sits outside the current list/bucket (e.g. closed parent, open child). */
  orphanParentTitle?: string;
}

export interface SubtaskRollup {
  total: number;
  done: number;
  open: number;
}

export const MAX_SUBTASK_DEPTH = 4;

/**
 * Returns true if setting `taskId.parentTaskId = parentId` would create a cycle
 * or exceed `maxDepth` (Root = 0, Subtasks = L1..L4 when `maxDepth = 4`).
 */
export function wouldCreateParentCycle(
  tasks: ReadonlyArray<Pick<Task, "id" | "parentTaskId">>,
  taskId: string,
  parentId: string | null | undefined,
  maxDepth = MAX_SUBTASK_DEPTH,
): boolean {
  const pid = (parentId || "").trim();
  if (!pid) return false;
  if (taskId && pid === taskId) return true;

  const byId = new Map(tasks.map((t) => [t.id, t]));
  const seen = new Set<string>();
  let cur: string | undefined = pid;
  let ancestorDepth = 1;
  while (cur) {
    if (taskId && cur === taskId) return true;
    if (seen.has(cur)) return true;
    seen.add(cur);
    const row = byId.get(cur);
    cur = row?.parentTaskId || undefined;
    if (cur) {
      ancestorDepth++;
      if (ancestorDepth > maxDepth + 2) return true;
    }
  }

  let subtreeHeight = 0;
  if (taskId) {
    const childrenByParent = new Map<string, string[]>();
    for (const t of tasks) {
      if (t.parentTaskId) {
        const list = childrenByParent.get(t.parentTaskId);
        if (list) list.push(t.id);
        else childrenByParent.set(t.parentTaskId, [t.id]);
      }
    }
    const queue: Array<[string, number]> = [[taskId, 0]];
    const visited = new Set([taskId]);
    while (queue.length > 0) {
      const [id, d] = queue.shift()!;
      if (d > subtreeHeight) subtreeHeight = d;
      if (ancestorDepth + subtreeHeight > maxDepth) return true;
      for (const cid of childrenByParent.get(id) ?? []) {
        if (visited.has(cid)) continue;
        visited.add(cid);
        queue.push([cid, d + 1]);
      }
    }
  }

  return ancestorDepth + subtreeHeight > maxDepth;
}

/**
 * Builds a cycle-safe recursive tree of tasks (`parentTaskId`) within `bucketTasks`.
 * Subtasks whose parent sits in another bucket remain at root with `orphanParentTitle` set.
 */
export function buildRecursiveTaskTree(
  bucketTasks: readonly Task[],
  allEntityTasks: readonly Task[] = bucketTasks,
  maxDepth = MAX_SUBTASK_DEPTH,
): RecursiveTaskNode[] {
  const bucketIds = new Set(bucketTasks.map((t) => t.id));
  const allById = new Map(allEntityTasks.map((t) => [t.id, t]));
  const childrenByParent = new Map<string, Task[]>();

  for (const task of bucketTasks) {
    const pid = task.parentTaskId;
    if (pid && pid !== task.id && bucketIds.has(pid)) {
      const list = childrenByParent.get(pid);
      if (list) list.push(task);
      else childrenByParent.set(pid, [task]);
    }
  }

  const visited = new Set<string>();
  const buildNode = (task: Task, depth: number, orphanParentTitle?: string): RecursiveTaskNode => {
    visited.add(task.id);
    const children: RecursiveTaskNode[] = [];
    if (depth < maxDepth) {
      for (const child of childrenByParent.get(task.id) ?? []) {
        if (visited.has(child.id)) continue;
        children.push(buildNode(child, depth + 1));
      }
    }
    return { task, depth, children, orphanParentTitle };
  };

  const roots: RecursiveTaskNode[] = [];
  for (const task of bucketTasks) {
    const pid = task.parentTaskId;
    if (pid && pid !== task.id && bucketIds.has(pid)) {
      continue;
    }
    const parent = pid ? allById.get(pid) : undefined;
    roots.push(buildNode(task, 0, parent ? parent.title : undefined));
  }

  // Fallback for any disconnected cycle so no task ever disappears from the UI
  for (const task of bucketTasks) {
    if (!visited.has(task.id)) {
      roots.push(buildNode(task, 0));
    }
  }

  return roots;
}

/** Flattens a recursive tree into an ordered list of direct+nested descendant tasks. */
export function collectSubtasksFlat(node: RecursiveTaskNode): Task[] {
  const out: Task[] = [];
  const walk = (n: RecursiveTaskNode) => {
    for (const c of n.children) {
      out.push(c.task);
      walk(c);
    }
  };
  walk(node);
  return out;
}

/** Rolls up total/done/open descendant counts across arbitrary depth. */
export function rollupSubtaskCounts(
  tasks: ReadonlyArray<Pick<Task, "id" | "parentTaskId" | "status">>,
  rootId: string,
  isDone: (status: string) => boolean,
): SubtaskRollup {
  const childrenByParent = new Map<string, Array<Pick<Task, "id" | "parentTaskId" | "status">>>();
  for (const t of tasks) {
    if (t.parentTaskId && t.parentTaskId !== t.id) {
      const list = childrenByParent.get(t.parentTaskId);
      if (list) list.push(t);
      else childrenByParent.set(t.parentTaskId, [t]);
    }
  }
  const visited = new Set([rootId]);
  const stack = [...(childrenByParent.get(rootId) ?? [])];
  let total = 0;
  let done = 0;
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (visited.has(cur.id)) continue;
    visited.add(cur.id);
    total++;
    if (isDone(cur.status)) done++;
    for (const ch of childrenByParent.get(cur.id) ?? []) {
      if (!visited.has(ch.id)) stack.push(ch);
    }
  }
  return { total, done, open: total - done };
}
