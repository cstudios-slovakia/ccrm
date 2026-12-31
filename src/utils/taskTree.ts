import type { Task } from "../types";
import type { TaskChainBatchMeta, TaskDependencySummary } from "./advancedTasksApi";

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

/**
 * Keeps only tasks whose `parentTaskId` is absent from `bucketTasks`, so subtasks
 * render nested under their parent instead of repeating at top level. Cycle-safe:
 * tasks trapped in a cycle inside the bucket are never dropped.
 */
export function filterTopLevelTasksInBucket<T extends Pick<Task, "id" | "parentTaskId">>(
  bucketTasks: readonly T[],
): T[] {
  const bucketIds = new Set(bucketTasks.map((t) => t.id));
  const out: T[] = [];
  const keptIds = new Set<string>();
  for (const task of bucketTasks) {
    const pid = task.parentTaskId;
    if (!pid || pid === task.id || !bucketIds.has(pid)) {
      out.push(task);
      keptIds.add(task.id);
    }
  }
  if (keptIds.size < bucketTasks.length) {
    // Detect disconnected cycles (nodes unreachable from any top-level root).
    const childrenByParent = new Map<string, T[]>();
    for (const task of bucketTasks) {
      if (task.parentTaskId && task.parentTaskId !== task.id && bucketIds.has(task.parentTaskId)) {
        const list = childrenByParent.get(task.parentTaskId);
        if (list) list.push(task);
        else childrenByParent.set(task.parentTaskId, [task]);
      }
    }
    const reachable = new Set<string>();
    const stack = [...out.map((t) => t.id)];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (reachable.has(id)) continue;
      reachable.add(id);
      for (const ch of childrenByParent.get(id) ?? []) {
        if (!reachable.has(ch.id)) stack.push(ch.id);
      }
    }
    for (const task of bucketTasks) {
      if (!reachable.has(task.id)) {
        out.push(task);
      }
    }
  }
  return out;
}

/** Walks `parentTaskId` upwards (cycle-safe) to find the topmost ancestor present in `allTasks`. */
export function findTaskTreeRoot(
  allTasks: readonly Task[],
  taskId: string,
  maxDepth = MAX_SUBTASK_DEPTH + 4,
): Task | null {
  const byId = new Map(allTasks.map((t) => [t.id, t]));
  let cur = byId.get(taskId) ?? null;
  if (!cur) return null;
  const seen = new Set<string>([cur.id]);
  let steps = 0;
  while (cur.parentTaskId && steps < maxDepth) {
    const pid = cur.parentTaskId;
    if (seen.has(pid)) break;
    const parent = byId.get(pid);
    if (!parent) break;
    seen.add(pid);
    cur = parent;
    steps++;
  }
  return cur;
}

/**
 * Builds the full recursive task hierarchy rooted at `findTaskTreeRoot(allTasks, taskId)`.
 * Returns `hasSubtasks: true` when the root has at least one child subtask.
 */
export function collectTaskHierarchy(
  allTasks: readonly Task[],
  taskId: string,
  maxDepth = MAX_SUBTASK_DEPTH,
): { root: Task; tree: RecursiveTaskNode; hasSubtasks: boolean } | null {
  const root = findTaskTreeRoot(allTasks, taskId, maxDepth + 4);
  if (!root) return null;
  const childrenByParent = new Map<string, Task[]>();
  for (const t of allTasks) {
    if (t.parentTaskId && t.parentTaskId !== t.id) {
      const list = childrenByParent.get(t.parentTaskId);
      if (list) list.push(t);
      else childrenByParent.set(t.parentTaskId, [t]);
    }
  }
  const visited = new Set<string>();
  const build = (task: Task, depth: number): RecursiveTaskNode => {
    visited.add(task.id);
    const children: RecursiveTaskNode[] = [];
    if (depth < maxDepth) {
      for (const ch of childrenByParent.get(task.id) ?? []) {
        if (visited.has(ch.id)) continue;
        children.push(build(ch, depth + 1));
      }
    }
    return { task, depth, children };
  };
  const tree = build(root, 0);
  return { root, tree, hasSubtasks: tree.children.length > 0 };
}

export interface TaskLockState {
  isLocked: boolean;
  openPrerequisites: Array<{ id: string; title: string }>;
}

/**
 * Overlays live in-memory task status (and title) onto a dependency snapshot
 * from `chainMeta`, so completing or reopening a prerequisite updates locks
 * and badges immediately before `batch_meta` refreshes from the server.
 * Entries absent from `allTasks` (e.g. RBAC-hidden tasks) keep their snapshot.
 */
export function resolveLiveTaskDeps(
  deps: readonly TaskDependencySummary[] | undefined,
  allTasks: readonly (Pick<Task, "id"> & Partial<Pick<Task, "status" | "title">>)[] | undefined,
  isDone: (status: string) => boolean,
): TaskDependencySummary[] {
  if (!deps || deps.length === 0) return [];
  if (!allTasks || allTasks.length === 0) return [...deps];
  const byId = new Map(allTasks.map((t) => [t.id, t]));
  return deps.map((d) => {
    const live = d.id ? byId.get(d.id) : undefined;
    if (!live || live.status === undefined) return d;
    return {
      ...d,
      title: live.title || d.title,
      status: live.status,
      isDone: isDone(live.status),
    };
  });
}

/**
 * Determines whether a task is hard-locked by any unmet prerequisite on itself
 * or any of its `parentTaskId` ancestors (cycle-safe). Already-done tasks are
 * never locked.
 *
 * When a prerequisite task is present in `allTasks`, its live `status` overrides
 * the stale snapshot in `chainMetaById` so unlocking/re-locking happens immediately.
 */
export function getTaskLockState(
  task: Pick<Task, "id" | "parentTaskId" | "status">,
  allTasks: readonly (Pick<Task, "id" | "parentTaskId"> & Partial<Pick<Task, "status" | "title">>)[],
  chainMetaById: Record<string, TaskChainBatchMeta | undefined>,
  isDone: (status: string) => boolean,
  maxDepth = MAX_SUBTASK_DEPTH + 2,
): TaskLockState {
  if (isDone(task.status)) {
    return { isLocked: false, openPrerequisites: [] };
  }
  const byId = new Map(allTasks.map((t) => [t.id, t]));
  const openPrerequisites: Array<{ id: string; title: string }> = [];
  const seenKeys = new Set<string>();
  const visitedTasks = new Set<string>();
  let hiddenOpenCount = 0;

  let curId: string | null | undefined = task.id;
  let steps = 0;
  while (curId && !visitedTasks.has(curId) && steps <= maxDepth) {
    visitedTasks.add(curId);
    const meta = chainMetaById[curId];
    if (meta) {
      if (meta.prerequisites && meta.prerequisites.length > 0) {
        // Count hidden open prerequisites from the server snapshot BEFORE live overrides,
        // so completing a visible prerequisite never inflates `hiddenOpenCount`.
        let snapshotVisibleOpen = 0;
        for (const p of meta.prerequisites) {
          if (!p.isDone) snapshotVisibleOpen++;
          const live = p.id ? byId.get(p.id) : undefined;
          const liveIsDone = live?.status !== undefined ? isDone(live.status) : p.isDone;
          if (liveIsDone) continue;
          const key = p.id || p.title;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            openPrerequisites.push({ id: p.id, title: live?.title || p.title });
          }
        }
        if ((meta.openPrerequisites ?? 0) > snapshotVisibleOpen) {
          hiddenOpenCount += (meta.openPrerequisites ?? 0) - snapshotVisibleOpen;
        }
      } else if (meta.openPrerequisiteTitles && meta.openPrerequisiteTitles.length > 0) {
        for (const title of meta.openPrerequisiteTitles) {
          const key = `title:${title}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            openPrerequisites.push({ id: "", title });
          }
        }
      } else if ((meta.openPrerequisites ?? 0) > 0) {
        hiddenOpenCount += meta.openPrerequisites;
      }
    }
    const row = byId.get(curId);
    curId = row?.parentTaskId || null;
    steps++;
  }

  return {
    isLocked: openPrerequisites.length > 0 || hiddenOpenCount > 0,
    openPrerequisites,
  };
}
