import type { TaskChainRule, ChainDeadlineMode } from "./advancedTasksApi";

export const MAX_CHAIN_DEPTH = 8;

export const makeChainTempId = (prefix = "rule") =>
  `tmp-${prefix}-${Math.random().toString(36).slice(2, 9)}`;

export interface ChainStepDefaults {
  trigger_task_id?: string;
  sort_order?: number;
  title?: string;
  description?: string;
  priority?: "low" | "medium" | "high";
  assignees?: string[];
  deadline_mode?: ChainDeadlineMode;
  deadline_offset_days?: number;
  fixed_deadline?: string | null;
  inherit_links?: boolean;
  dev_spec_ids?: string[];
  prerequisite_task_ids?: string[];
}

export function createEmptyChainStep(defaults: ChainStepDefaults = {}): TaskChainRule {
  const triggerId = defaults.trigger_task_id || "";
  return {
    id: makeChainTempId("rule"),
    trigger_task_id: triggerId,
    sort_order: defaults.sort_order ?? 0,
    title: defaults.title ?? "",
    description: defaults.description ?? "",
    priority: defaults.priority ?? "medium",
    assignees: defaults.assignees ? [...defaults.assignees] : [],
    deadline_mode: defaults.deadline_mode ?? "after_completion_workdays",
    deadline_offset_days: defaults.deadline_offset_days ?? 3,
    fixed_deadline: defaults.fixed_deadline ?? null,
    category: null,
    requires_conclusion: false,
    inherit_links: defaults.inherit_links ?? true,
    related_lead_id: null,
    related_project_id: null,
    related_ticket_id: null,
    related_agency_worker_id: null,
    dev_spec_ids: defaults.dev_spec_ids ? [...defaults.dev_spec_ids] : [],
    subtasks_blueprint: [],
    next_rules_blueprint: [],
    prerequisite_task_ids:
      defaults.prerequisite_task_ids && defaults.prerequisite_task_ids.length > 0
        ? [...defaults.prerequisite_task_ids]
        : triggerId
          ? [triggerId]
          : [],
  };
}

function normalizeBlueprintStep(
  raw: Partial<TaskChainRule> & { title?: string },
  fallbackTriggerId: string,
  sortOrder: number,
  depth: number,
): TaskChainRule {
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id : makeChainTempId("step");
  const nextRaw = Array.isArray(raw.next_rules_blueprint) ? raw.next_rules_blueprint : [];
  const nextNormalized =
    depth < MAX_CHAIN_DEPTH
      ? nextRaw.map((nr, idx) => normalizeBlueprintStep(nr, id, idx, depth + 1))
      : [];

  return {
    id,
    trigger_task_id: raw.trigger_task_id || fallbackTriggerId,
    sort_order: typeof raw.sort_order === "number" ? raw.sort_order : sortOrder,
    title: raw.title ?? "",
    description: raw.description ?? "",
    priority: raw.priority === "low" || raw.priority === "high" ? raw.priority : "medium",
    assignees: Array.isArray(raw.assignees) ? [...raw.assignees] : [],
    deadline_mode: raw.deadline_mode || "after_completion_workdays",
    deadline_offset_days:
      typeof raw.deadline_offset_days === "number" ? Math.max(0, raw.deadline_offset_days) : 2,
    fixed_deadline: raw.fixed_deadline ?? null,
    category: raw.category ?? null,
    requires_conclusion: Boolean(raw.requires_conclusion),
    inherit_links: raw.inherit_links !== false,
    related_lead_id: raw.related_lead_id ?? null,
    related_project_id: raw.related_project_id ?? null,
    related_ticket_id: raw.related_ticket_id ?? null,
    related_agency_worker_id: raw.related_agency_worker_id ?? null,
    dev_spec_ids: Array.isArray(raw.dev_spec_ids) ? [...raw.dev_spec_ids] : [],
    subtasks_blueprint: Array.isArray(raw.subtasks_blueprint) ? [...raw.subtasks_blueprint] : [],
    next_rules_blueprint: nextNormalized,
    prerequisite_task_ids:
      Array.isArray(raw.prerequisite_task_ids) && raw.prerequisite_task_ids.length > 0
        ? [...raw.prerequisite_task_ids]
        : fallbackTriggerId
          ? [fallbackTriggerId]
          : [],
    fired_at: raw.fired_at ?? null,
    spawned_task_id: raw.spawned_task_id ?? null,
    spawned_task_status: raw.spawned_task_status ?? null,
  };
}

/** Ensures a top-level rule and all nested sequential steps have stable ids & full defaults. */
export function normalizeRuleTree(rule: TaskChainRule): TaskChainRule {
  return normalizeBlueprintStep(rule, rule.trigger_task_id, rule.sort_order, 1);
}

/**
 * Returns the primary linear chain track `[step0, step1, step2, ...]` for display.
 * Walks `next_rules_blueprint[0]` at each level (extra sibling branches created via MCP
 * are preserved intact inside each step's `next_rules_blueprint`).
 */
export function flattenChainTrack(rule: TaskChainRule): TaskChainRule[] {
  const out: TaskChainRule[] = [rule];
  let cur: TaskChainRule = rule;
  let depth = 1;
  while (depth < MAX_CHAIN_DEPTH && cur.next_rules_blueprint && cur.next_rules_blueprint.length > 0) {
    const next = normalizeBlueprintStep(cur.next_rules_blueprint[0], cur.id, 0, depth + 1);
    out.push(next);
    cur = next;
    depth++;
  }
  return out;
}

/** Appends a new step to the end of a rule's linear chain track. */
export function appendNextStepToChain(rule: TaskChainRule, newStep: TaskChainRule): TaskChainRule {
  const normalized = normalizeRuleTree(rule);
  const attach = (node: TaskChainRule, depth: number): TaskChainRule => {
    if (depth >= MAX_CHAIN_DEPTH) return node;
    const existingNext = node.next_rules_blueprint || [];
    if (existingNext.length === 0) {
      return {
        ...node,
        next_rules_blueprint: [
          {
            ...newStep,
            trigger_task_id: node.id,
            sort_order: 0,
            prerequisite_task_ids: [node.id],
          },
        ],
      };
    }
    const [first, ...rest] = existingNext;
    const firstNorm = normalizeBlueprintStep(first, node.id, 0, depth + 1);
    return {
      ...node,
      next_rules_blueprint: [attach(firstNorm, depth + 1), ...rest],
    };
  };
  return attach(normalized, 1);
}

/** Updates the head rule or any nested step matching `stepId`. */
export function updateStepInChain(
  rule: TaskChainRule,
  stepId: string,
  patch: Partial<TaskChainRule>,
): TaskChainRule {
  if (rule.id === stepId) {
    return { ...rule, ...patch, id: rule.id };
  }
  const existingNext = rule.next_rules_blueprint || [];
  if (existingNext.length === 0) return rule;

  let changed = false;
  const nextList = existingNext.map((nr, idx) => {
    const child = normalizeBlueprintStep(nr, rule.id, idx, 2);
    const updated = updateStepInChain(child, stepId, patch);
    if (updated !== child) changed = true;
    return updated;
  });
  return changed ? { ...rule, next_rules_blueprint: nextList } : rule;
}

/**
 * Removes a step from a chain track:
 * - Removing a middle step splices its child onto its parent.
 * - Removing the head step promotes step 1 to head (inheriting `trigger_task_id` & `prerequisite_task_ids`).
 * - Removing the sole step returns `null`.
 */
export function removeStepFromChain(rule: TaskChainRule, stepId: string): TaskChainRule | null {
  const normalized = normalizeRuleTree(rule);
  if (normalized.id === stepId) {
    const existingNext = normalized.next_rules_blueprint || [];
    if (existingNext.length === 0) return null;
    const [promotedRaw, ...extraBranches] = existingNext;
    const promoted = normalizeBlueprintStep(promotedRaw, normalized.trigger_task_id, normalized.sort_order, 1);
    return {
      ...promoted,
      trigger_task_id: normalized.trigger_task_id,
      sort_order: normalized.sort_order,
      prerequisite_task_ids: [...normalized.prerequisite_task_ids],
      next_rules_blueprint: [...(promoted.next_rules_blueprint || []), ...extraBranches],
    };
  }

  const splice = (node: TaskChainRule): TaskChainRule => {
    const existingNext = node.next_rules_blueprint || [];
    if (existingNext.length === 0) return node;
    const out: Array<Partial<TaskChainRule> & { title: string }> = [];
    for (let i = 0; i < existingNext.length; i++) {
      const child = normalizeBlueprintStep(existingNext[i], node.id, i, 2);
      if (child.id === stepId) {
        if (child.next_rules_blueprint && child.next_rules_blueprint.length > 0) {
          out.push(...child.next_rules_blueprint);
        }
      } else {
        out.push(splice(child));
      }
    }
    return { ...node, next_rules_blueprint: out };
  };

  return splice(normalized);
}

export interface LocatedChainStep {
  chainIndex: number;
  stepIndex: number;
  rule: TaskChainRule;
  step: TaskChainRule;
  isHead: boolean;
  isLocked: boolean;
}

export function findStepInChains(rules: readonly TaskChainRule[], stepId: string): LocatedChainStep | null {
  for (let chainIndex = 0; chainIndex < rules.length; chainIndex++) {
    const rule = rules[chainIndex];
    const track = flattenChainTrack(rule);
    for (let stepIndex = 0; stepIndex < track.length; stepIndex++) {
      const step = track[stepIndex];
      if (step.id === stepId) {
        return {
          chainIndex,
          stepIndex,
          rule,
          step,
          isHead: stepIndex === 0,
          isLocked: Boolean(rule.fired_at),
        };
      }
    }
  }
  return null;
}

export function countAllChainSteps(rules: readonly TaskChainRule[]): number {
  return rules.reduce((sum, rule) => sum + flattenChainTrack(rule).length, 0);
}
