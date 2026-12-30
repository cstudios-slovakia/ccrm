import type { Task } from "../types";
import { buildRecursiveTaskTree, collectSubtasksFlat } from "./taskTree.ts";

export interface GroupedTaskRow {
  task: Task;
  subtasks: Task[];
  /** Shown when a subtask belongs to another completion bucket than its parent (e.g. open subtask under closed parent). */
  orphanParentTitle?: string;
}

/** True when a task is mirrored from ClickUp (read-only task mirror; excludes #tasks lists). */
export const isClickUpTask = (task: Pick<Task, "externalSource">): boolean =>
  task.externalSource === "clickup";

/** Filters ClickUp tasks out of main task lists & overdue badges while leaving every other surface intact. */
export const excludeClickUpTasks = <T extends Pick<Task, "externalSource">>(tasks: readonly T[]): T[] =>
  tasks.filter((task) => !isClickUpTask(task));

/**
 * Nests subtasks (`parentTaskId`) recursively beneath their parent within the same bucket.
 * If a subtask's parent sits in another bucket (e.g. closed parent, open subtask),
 * it stays visible at top level of `bucketTasks` with `orphanParentTitle` set.
 */
export const groupTasksWithSubtasks = (
  bucketTasks: readonly Task[],
  allEntityTasks: readonly Task[] = bucketTasks,
): GroupedTaskRow[] =>
  buildRecursiveTaskTree(bucketTasks, allEntityTasks).map((node) => ({
    task: node.task,
    subtasks: collectSubtasksFlat(node),
    orphanParentTitle: node.orphanParentTitle,
  }));
