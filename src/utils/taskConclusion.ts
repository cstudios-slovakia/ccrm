import type { Task, TaskSettings, UserProfile } from "../types";
import { isDoneTaskState } from "./projectTasks.ts";
import { isAdminRoleName } from "./permissions.ts";

/** On by default: offerConclusion is true, and conclusion required by default is false. */
export const DEFAULT_TASK_SETTINGS: TaskSettings = {
  offerConclusion: true,
  defaultRequiresConclusion: false,
};

/**
 * Coerce anything (a stored blob, a sync payload, `undefined`) to a usable
 * config. Mirrors ccrm_normalize_task_settings() in api/auth.php — both sides
 * have to agree on what a malformed value means, or the settings-sync signature
 * flip-flops and pushes forever.
 */
export function normalizeTaskSettings(value: unknown): TaskSettings {
  const raw = (value && typeof value === "object" ? value : {}) as Partial<TaskSettings>;
  return {
    offerConclusion: !("offerConclusion" in raw) || raw.offerConclusion === true,
    defaultRequiresConclusion: raw.defaultRequiresConclusion === true,
  };
}

/** A written conclusion: anything other than blank space. */
export const hasConclusion = (task: Pick<Task, "conclusion">): boolean =>
  typeof task.conclusion === "string" && task.conclusion.trim() !== "";

/**
 * True when moving `task` to `nextStatus` would finish a task that asked for a
 * conclusion and has none yet. Every place that can move a task to a done state
 * asks this before it does, so the rule lives in one spot.
 */
export const needsConclusionToFinish = (
  task: Pick<Task, "status" | "requiresConclusion" | "conclusion">,
  nextStatus: string,
  taskStates: string[],
): boolean =>
  task.requiresConclusion === true &&
  !hasConclusion(task) &&
  isDoneTaskState(nextStatus, taskStates) &&
  !isDoneTaskState(task.status, taskStates);

/** The conclusion as stored: trimmed, and absent rather than empty. */
export const cleanConclusion = (text: string): string | undefined => {
  const trimmed = text.trim();
  return trimmed === "" ? undefined : trimmed;
};

/** `tasks.conclusion` is TEXT, but a runaway paste should not bloat every sync pull. */
export const CONCLUSION_MAX = 5000;

/**
 * Who may remove the "Requires conclusion" requirement from an existing task:
 * only the task's creator or an Admin.
 *
 * Unticking is restricted so assignees cannot bypass the requirement to write
 * a conclusion before finishing the task.
 */
export const canUntickConclusion = (
  task: Pick<Task, "createdBy" | "requiresConclusion">,
  user: Pick<UserProfile, "name" | "role"> | undefined,
): boolean => {
  // If the stored task did not require a conclusion, unticking is not restricted.
  if (!task.requiresConclusion) return true;
  if (!user) return false;
  if (isAdminRoleName(user.role)) return true;
  return Boolean(
    task.createdBy &&
      user.name &&
      task.createdBy.trim().toLowerCase() === user.name.trim().toLowerCase(),
  );
};

/**
 * Whether a task editor shows the conclusion box. A conclusion that exists is always shown, whether
 * or not the task asked for one (an AI assistant, or a task whose "Requires conclusion" was later
 * unticked, leaves one on an unflagged task); otherwise the box appears once a task that requires
 * a conclusion is being finished. `stored` is the task as saved (null for a series template), so
 * the box does not vanish while its text is being deleted.
 */
export const showsConclusionField = (
  stored: Pick<Task, "conclusion"> | null,
  draft: Pick<Task, "requiresConclusion" | "conclusion">,
  draftIsDone: boolean,
): boolean =>
  (stored !== null && hasConclusion(stored)) ||
  hasConclusion(draft) ||
  (draft.requiresConclusion === true && draftIsDone);

/** True when the task's stored conclusion is one an AI assistant stored (through the MCP tools). */
export const conclusionViaAi = (task: Pick<Task, "conclusion" | "conclusionSource">): boolean =>
  task.conclusionSource === "ai" && hasConclusion(task);

/**
 * The same question for a text an editor currently holds: once the user rewrites or empties it, the
 * mark no longer describes it, and the server drops it on save for the same reason. A missing text
 * counts as emptied, never as "unchanged".
 */
export const conclusionTextViaAi = (
  task: Pick<Task, "conclusion" | "conclusionSource">,
  shownText: string | null | undefined,
): boolean => conclusionViaAi(task) && cleanConclusion(shownText ?? "") === cleanConclusion(task.conclusion ?? "");

/**
 * The mark a task keeps locally after its conclusion is saved as `nextText`: unchanged text keeps
 * it, a rewritten or removed conclusion loses it (the server decides the same in its task upsert).
 */
export const conclusionSourceAfterEdit = (
  task: Pick<Task, "conclusion" | "conclusionSource">,
  nextText: string | null | undefined,
): Task["conclusionSource"] => (conclusionTextViaAi(task, nextText) ? "ai" : undefined);

/** A conclusion on one line, for a list-row chip: a line break would stack its paragraphs inside the row. */
export const flattenConclusion = (text: string): string => text.replace(/\s*\n+\s*/g, " ").trim();
