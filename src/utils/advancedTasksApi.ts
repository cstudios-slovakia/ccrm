import type { TaskAcceptanceCriterion, TaskEmailReminder } from "../types";
import type { DevSpecSummary } from "./devSpecsApi";

export type ChainDeadlineMode =
  | "after_completion_workdays"
  | "after_completion_days"
  | "after_parent_deadline_workdays"
  | "after_parent_deadline_days"
  | "fixed_date";

export interface AdvancedTaskNode {
  id: string;
  parent_task_id?: string | null;
  title: string;
  description: string;
  priority: "low" | "medium" | "high";
  status: string;
  deadline: string;
  deadline_time?: string | null;
  owner?: string;
  assignees: string[];
  related_lead_id?: string | null;
  related_project_id?: string | null;
  related_ticket_id?: string | null;
  related_agency_worker_id?: string | null;
  category?: string | null;
  requires_conclusion?: boolean;
  inherit_links?: boolean;
  archived?: boolean;
  external_source?: string | null;
  dev_spec_ids?: string[];
  dev_specs?: DevSpecSummary[];
  acceptance_criteria?: TaskAcceptanceCriterion[];
  /** Client-only flag: marks an existing prerequisite as edited so the backend updates it safely. */
  dirty?: boolean;
}

export interface TaskChainSubtaskBlueprint {
  id?: string;
  title: string;
  description?: string;
  priority?: "low" | "medium" | "high";
  assignees?: string[];
  inherit_links?: boolean;
  acceptance_criteria?: TaskAcceptanceCriterion[];
  subtasks?: TaskChainSubtaskBlueprint[];
}

export interface TaskChainRule {
  id: string;
  trigger_task_id: string;
  sort_order: number;
  title: string;
  description: string;
  priority: "low" | "medium" | "high";
  assignees: string[];
  deadline_mode: ChainDeadlineMode;
  deadline_offset_days: number;
  fixed_deadline?: string | null;
  category?: string | null;
  requires_conclusion?: boolean;
  inherit_links: boolean;
  related_lead_id?: string | null;
  related_project_id?: string | null;
  related_ticket_id?: string | null;
  related_agency_worker_id?: string | null;
  dev_spec_ids: string[];
  acceptance_criteria?: TaskAcceptanceCriterion[];
  subtasks_blueprint: TaskChainSubtaskBlueprint[];
  next_rules_blueprint: Array<Partial<TaskChainRule> & { title: string }>;
  prerequisite_task_ids: string[];
  fired_at?: string | null;
  spawned_task_id?: string | null;
  spawned_task_status?: string | null;
}

export interface TaskChainGraph {
  root: AdvancedTaskNode;
  ancestors: Array<{ id: string; title: string; status: string }>;
  subtasks: AdvancedTaskNode[];
  prerequisites: AdvancedTaskNode[];
  open_prerequisites?: Array<{ id: string; title: string; status: string }>;
  open_prerequisites_total?: number;
  locked_by_prerequisites?: boolean;
  dependents: AdvancedTaskNode[];
  queued_followups: TaskChainRule[];
  dev_specs: DevSpecSummary[];
}

export interface TaskDependencySummary {
  id: string;
  title: string;
  status: string;
  isDone: boolean;
}

export interface TaskChainBatchMeta {
  totalSubtasks: number;
  openSubtasks: number;
  totalPrerequisites: number;
  openPrerequisites: number;
  openPrerequisiteTitles: string[];
  prerequisites?: TaskDependencySummary[];
  blockingTasks?: TaskDependencySummary[];
  queuedFollowups: number;
  queuedFollowupTitles?: string[];
  devSpecsCount: number;
  hasSpecUpdate: boolean;
}

export interface AdvancedTaskDraft {
  title: string;
  description: string;
  priority: "low" | "medium" | "high";
  deadline: string;
  deadlineTime: string;
  assignees: string[];
  relatedLeadId?: string;
  relatedProjectId?: string;
  relatedTicketId?: string;
  relatedAgencyWorkerId?: string;
  category?: string;
  requiresConclusion?: boolean;
  emailReminders?: TaskEmailReminder[];
}

const DRAFT_KEY = "ccrm_advanced_task_draft";
const API_URL = "/api/advanced_tasks.php";

export function saveAdvancedTaskDraft(draft: AdvancedTaskDraft): void {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {}
}

export function consumeAdvancedTaskDraft(): AdvancedTaskDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(DRAFT_KEY);
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as AdvancedTaskDraft) : null;
  } catch {
    return null;
  }
}

async function parseJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok || (data && data.ok === false)) {
    const err = new Error(data?.error || `HTTP ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export async function getTaskGraph(taskId: string): Promise<TaskChainGraph> {
  const res = await fetch(`${API_URL}?action=get_graph&task_id=${encodeURIComponent(taskId)}`, {
    credentials: "same-origin",
  });
  return parseJson(res);
}

export async function getTasksBatchMeta(taskIds: string[]): Promise<Record<string, TaskChainBatchMeta>> {
  if (!taskIds.length) return {};
  const res = await fetch(API_URL, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "batch_meta", task_ids: taskIds }),
  });
  const data = await parseJson<{ meta: Record<string, TaskChainBatchMeta> }>(res);
  return data.meta || {};
}

export async function saveAdvancedTask(payload: {
  root_temp_id?: string;
  root: AdvancedTaskNode;
  subtasks: AdvancedTaskNode[];
  prerequisite_task_ids: string[];
  prerequisites?: AdvancedTaskNode[];
  detached_subtask_ids?: string[];
  queued_followups: TaskChainRule[];
}): Promise<TaskChainGraph & { saved_task_id: string; id_map: Record<string, string>; spawned_tasks: Array<{ task_id: string; title: string; deadline: string }> }> {
  const res = await fetch(API_URL, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "save_advanced", ...payload }),
  });
  return parseJson(res);
}

export async function addTaskDependency(taskId: string, prerequisiteTaskId: string): Promise<{ ok: boolean }> {
  const res = await fetch(API_URL, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "add_dependency", task_id: taskId, prerequisite_task_id: prerequisiteTaskId }),
  });
  return parseJson(res);
}

export async function removeTaskDependency(taskId: string, prerequisiteTaskId: string): Promise<{ ok: boolean }> {
  const res = await fetch(API_URL, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "remove_dependency", task_id: taskId, prerequisite_task_id: prerequisiteTaskId }),
  });
  return parseJson(res);
}

export async function completeTaskWithSubtasks(
  taskId: string,
  includeSubtasks: boolean,
): Promise<{
  ok: boolean;
  completed_task_ids: string[];
  done_status: string;
  spawned_tasks: Array<{ task_id: string; title: string; deadline: string }>;
  unblocked_task_ids: string[];
}> {
  const res = await fetch(API_URL, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "complete_with_subtasks", task_id: taskId, include_subtasks: includeSubtasks }),
  });
  return parseJson(res);
}

export function formatDeadlineRuleLabel(
  rule: Pick<TaskChainRule, "deadline_mode" | "deadline_offset_days" | "fixed_deadline">,
  lang: "en" | "sk" | "hu",
): string {
  const t = (en: string, sk: string, hu: string) => (lang === "sk" ? sk : lang === "hu" ? hu : en);
  const n = rule.deadline_offset_days ?? 3;
  switch (rule.deadline_mode) {
    case "after_completion_workdays":
      return `+${n} ${t("workdays after done", "prac. dní po dokončení", "munkanap kész után")}`;
    case "after_completion_days":
      return `+${n} ${t("days after done", "dní po dokončení", "nap kész után")}`;
    case "after_parent_deadline_workdays":
      return `+${n} ${t("workdays after parent due", "prac. dní po termíne", "munkanap határidő után")}`;
    case "after_parent_deadline_days":
      return `+${n} ${t("days after parent due", "dní po termíne", "nap határidő után")}`;
    case "fixed_date":
      return rule.fixed_deadline || t("Fixed date", "Pevný dátum", "Fix dátum");
    default:
      return `+${n} wd`;
  }
}
