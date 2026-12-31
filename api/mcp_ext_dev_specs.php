<?php
/**
 * CCRM MCP Gateway — Developer Specifications & Task Chains Tools
 *
 * Exposes:
 *  - 12 Developer Specifications tools (read + write, strict Employee IDOR enforced)
 *  - 6 Advanced Task Chain & Dependency tools (including atomic `save_task_system`)
 *  - Shared extension helpers called by create_task/update_task/complete_task/get_task/
 *    create_project/get_project/create_ticket/get_ticket.
 *
 * Loaded once via require_once from public/api/mcp.php.
 */

require_once __DIR__ . '/dev_specs_lib.php';
require_once __DIR__ . '/dev_specs_pdf.php';
require_once __DIR__ . '/task_chains_lib.php';

function mcp_ext_dev_specs_permissions(): array {
    return [
        // Developer Specifications — Read
        'list_dev_specs'               => ['view' => ['files.dev_specs']],
        'get_dev_spec'                 => ['any' => ['files.dev_specs', 'tasks']],
        'list_dev_spec_versions'       => ['any' => ['files.dev_specs', 'tasks']],
        'download_dev_spec'            => ['any' => ['files.dev_specs', 'tasks']],
        'download_dev_spec_attachment' => ['any' => ['files.dev_specs', 'tasks']],
        // Developer Specifications — Write
        'create_dev_spec'              => ['edit' => ['files.dev_specs']],
        'update_dev_spec'              => ['edit' => ['files.dev_specs']],
        'delete_dev_spec'              => ['edit' => ['files.dev_specs']],
        'add_dev_spec_attachment'      => ['edit' => ['files.dev_specs']],
        'delete_dev_spec_attachment'   => ['edit' => ['files.dev_specs']],
        'link_dev_spec'                => ['edit' => ['files.dev_specs']],
        'unlink_dev_spec'              => ['edit' => ['files.dev_specs']],
        // Task Chains & Dependencies
        'get_task_chain'               => ['view' => ['tasks']],
        'save_task_system'             => ['edit' => ['tasks']],
        'link_task_dependency'         => ['edit' => ['tasks']],
        'unlink_task_dependency'       => ['edit' => ['tasks']],
        'add_task_chain_followup'      => ['edit' => ['tasks']],
        'delete_task_chain_followup'   => ['edit' => ['tasks']],
    ];
}

function mcp_ds_server_instructions(): string {
    return 'Complex task systems: '
        . 'To create or update a whole task system in one atomic call (root task + recursive subtasks up to max depth 4 + existing or on-spot prerequisites + parallel and sequential "On Done" follow-up chains + acceptance_criteria checklists + dev_spec_ids), prefer save_task_system with temporary "tmp-*" IDs. '
        . 'For single tasks or targeted links, use create_task / update_task (which accept parent_task_id, prerequisite_task_ids, followup_tasks, acceptance_criteria, and dev_spec_ids), link_task_dependency, unlink_task_dependency, and add_task_chain_followup. '
        . 'Key rules: '
        . '(1) Subtask nesting max depth is 4 (Root=0, L1-L4 allowed; L5 is rejected). '
        . '(2) Hard lock: a task (and all descendant subtasks) with any non-Done prerequisite is LOCKED and cannot be edited or completed via update_task/complete_task until all prerequisites are Done or removed via unlink_task_dependency; inspect locked_by_prerequisites and open_prerequisites via get_task or get_task_chain. '
        . '(3) On-Done chains: multiple rules with the same trigger_task_id run in PARALLEL when that task finishes; sequential chains (Step 1 -> Step 2 -> Step 3) nest Step 2 inside Step 1\'s next_rules_blueprint (and Step 3 inside Step 2\'s); trigger_task_id may be either the root task or any subtask (L1-L4); set prerequisite_task_ids on a rule for multi-task fan-in.';
}

function mcp_ds_acceptance_criteria_schema(): array {
    return [
        'type' => 'array',
        'description' => 'Acceptance criteria checklist items ([{id?, title, done?}]). Omit to leave unchanged on update.',
        'items' => [
            'type' => 'object',
            'properties' => [
                'id' => ['type' => 'string', 'description' => 'Optional stable item id (auto-generated if omitted)'],
                'title' => ['type' => 'string', 'description' => 'Checklist item text (max 300 chars)'],
                'done' => ['type' => 'boolean', 'description' => 'Whether this criterion is checked off (default false)'],
            ],
            'required' => ['title'],
        ],
    ];
}

function mcp_ds_subtask_blueprint_schema(int $depth = 0): array {
    $props = [
        'title' => ['type' => 'string', 'description' => 'Subtask title'],
        'description' => ['type' => 'string', 'description' => 'Subtask description'],
        'priority' => ['type' => 'string', 'enum' => ['low', 'medium', 'high']],
        'deadline' => ['type' => 'string', 'description' => 'Optional YYYY-MM-DD deadline (defaults to parent deadline)'],
        'assignees' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Assignee names or user IDs'],
        'category' => ['type' => 'string', 'description' => 'Optional task category (e.g. "bug")'],
        'requires_conclusion' => ['type' => 'boolean'],
        'inherit_links' => ['type' => 'boolean', 'description' => 'Inherit project/lead/ticket/dev_specs from parent (default true)'],
        'dev_spec_ids' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Linked dev_specs.id values'],
        'acceptance_criteria' => mcp_ds_acceptance_criteria_schema(),
    ];
    if ($depth < 2) {
        $props['subtasks'] = [
            'type' => 'array',
            'description' => 'Nested child subtasks (max overall depth 4: Root=0, L1-L4).',
            'items' => mcp_ds_subtask_blueprint_schema($depth + 1),
        ];
    }
    return [
        'type' => 'object',
        'properties' => $props,
        'required' => ['title'],
    ];
}

function mcp_ds_followup_rule_schema(int $depth = 0, bool $includeTrigger = true): array {
    $props = [
        'id' => ['type' => 'string', 'description' => 'Optional existing unfired rule ID to update (leave empty or "tmp-*" to create)'],
        'title' => ['type' => 'string', 'description' => 'Title of the task spawned when trigger prerequisite(s) finish'],
        'description' => ['type' => 'string', 'description' => 'Description of the spawned task'],
        'priority' => ['type' => 'string', 'enum' => ['low', 'medium', 'high']],
        'assignees' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Team member names or user IDs for the spawned task'],
        'deadline_mode' => [
            'type' => 'string',
            'enum' => ['after_completion_workdays', 'after_completion_days', 'after_parent_deadline_workdays', 'after_parent_deadline_days', 'fixed_date'],
            'description' => 'How the spawned task deadline is calculated (workdays skip weekends & cached SK/HU public holidays). Default: after_completion_workdays',
        ],
        'deadline_offset_days' => ['type' => 'integer', 'description' => 'Offset days/workdays for relative deadline modes (default 3)'],
        'fixed_deadline' => ['type' => 'string', 'description' => 'YYYY-MM-DD deadline when deadline_mode="fixed_date"'],
        'category' => ['type' => 'string', 'description' => 'Optional category (e.g. "bug")'],
        'requires_conclusion' => ['type' => 'boolean', 'description' => 'Require completion conclusion on the spawned task'],
        'inherit_links' => ['type' => 'boolean', 'description' => 'Inherit project/lead/ticket/agency/dev_spec links from trigger task (default true)'],
        'related_lead_id' => ['type' => 'string', 'description' => 'Override linked lead/client ID'],
        'related_project_id' => ['type' => 'string', 'description' => 'Override linked project ID'],
        'related_ticket_id' => ['type' => 'string', 'description' => 'Override linked ticket ID'],
        'related_agency_worker_id' => ['type' => 'string', 'description' => 'Override linked agency worker ID'],
        'prerequisite_task_ids' => [
            'type' => 'array',
            'items' => ['type' => 'string'],
            'description' => 'All task IDs that must be Done before this follow-up spawns (multi-prerequisite fan-in; defaults to [trigger_task_id]).',
        ],
        'dev_spec_ids' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Explicit dev_specs.id values attached to the spawned task'],
        'acceptance_criteria' => mcp_ds_acceptance_criteria_schema(),
        'subtasks_blueprint' => [
            'type' => 'array',
            'description' => 'Subtasks automatically materialized beneath the spawned task when this rule fires.',
            'items' => mcp_ds_subtask_blueprint_schema(0),
        ],
    ];
    if ($includeTrigger) {
        $props = ['trigger_task_id' => ['type' => 'string', 'description' => 'Task ID (root OR any subtask L1-L4; supports "tmp-*" IDs inside save_task_system) whose completion anchors this follow-up rule. Multiple rules with the same trigger_task_id run in PARALLEL.']] + $props;
    }
    if ($depth < 2) {
        $props['next_rules_blueprint'] = [
            'type' => 'array',
            'description' => 'Sequential downstream steps anchored to the task spawned by THIS rule (Step 1 -> Step 2 -> Step 3). Nesting here creates a sequential chain; adding sibling rules on the same trigger_task_id creates parallel branches.',
            'items' => mcp_ds_followup_rule_schema($depth + 1, false),
        ];
    }
    return [
        'type' => 'object',
        'properties' => $props,
        'required' => $includeTrigger ? ['trigger_task_id', 'title'] : ['title'],
    ];
}

function mcp_ds_task_extension_schema_props(bool $isUpdate): array {
    return [
        'parent_task_id' => [
            'type' => 'string',
            'description' => ($isUpdate ? 'Parent task ID to nest under (empty string detaches to root). ' : 'Optional parent task ID to create as a subtask. ')
                . 'Max nesting depth is 4 (Root=0, L1-L4 allowed; L5 rejected). Cycles are rejected.',
        ],
        'prerequisite_task_ids' => [
            'type' => 'array',
            'items' => ['type' => 'string'],
            'description' => 'Active prerequisite task IDs this task waits on. While any prerequisite is not Done, this task and all its descendant subtasks are HARD-LOCKED (cannot be updated or completed). Cycles are rejected.',
        ],
        'followup_tasks' => [
            'type' => 'array',
            'description' => 'Queued "Create on Done" follow-up rules triggered when this task finishes. Multiple items run in PARALLEL; nest sequential steps inside next_rules_blueprint.',
            'items' => mcp_ds_followup_rule_schema(0, false),
        ],
        'dev_spec_ids' => [
            'type' => 'array',
            'items' => ['type' => 'string'],
            'description' => 'Developer Specification IDs (dev_specs.id) to link to this task (requires files.dev_specs edit permission).',
        ],
        'acceptance_criteria' => mcp_ds_acceptance_criteria_schema(),
    ];
}

function mcp_ext_dev_specs_tool_definitions(): array {
    $nodeProps = [
        'id' => ['type' => 'string', 'description' => 'Existing task ID to update, or temporary "tmp-*" ID (e.g. "tmp-root", "tmp-sub-1", "tmp-pre-1") to create and cross-reference within this call'],
        'parent_task_id' => ['type' => 'string', 'description' => 'Parent task ID (existing or "tmp-*") for subtasks (max depth 4: Root=0, L1-L4)'],
        'title' => ['type' => 'string', 'description' => 'Task title'],
        'description' => ['type' => 'string', 'description' => 'Task description'],
        'priority' => ['type' => 'string', 'enum' => ['low', 'medium', 'high']],
        'status' => ['type' => 'string', 'description' => 'Configured task status (default: first open state)'],
        'deadline' => ['type' => 'string', 'description' => 'YYYY-MM-DD deadline'],
        'deadline_time' => ['type' => 'string', 'description' => 'Optional HH:MM deadline time'],
        'assignees' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Assignee names or user IDs'],
        'related_lead_id' => ['type' => 'string'],
        'related_project_id' => ['type' => 'string'],
        'related_ticket_id' => ['type' => 'string'],
        'related_agency_worker_id' => ['type' => 'string'],
        'category' => ['type' => 'string', 'description' => 'Optional category (e.g. "bug")'],
        'requires_conclusion' => ['type' => 'boolean'],
        'inherit_links' => ['type' => 'boolean', 'description' => 'Inherit project/lead/ticket/dev_specs from parent (default true)'],
        'dev_spec_ids' => ['type' => 'array', 'items' => ['type' => 'string']],
        'acceptance_criteria' => mcp_ds_acceptance_criteria_schema(),
        'prerequisite_task_ids' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Optional prerequisite task IDs (existing or "tmp-*") blocking this specific subtask'],
        'dirty' => ['type' => 'boolean', 'description' => 'For existing prerequisites only: set true to update its fields in the same call'],
    ];

    return [
        [
            'name' => 'list_dev_specs',
            'description' => 'List Developer Specifications (SPEC-YYYY-NNNN) with status, client, version, link counts, and update status. Requires files.dev_specs permission (hidden from Employees).',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'status' => ['type' => 'string', 'enum' => ['draft', 'active', 'archived']],
                    'client_id' => ['type' => 'string'],
                    'search' => ['type' => 'string'],
                    'limit' => ['type' => 'integer'],
                    'offset' => ['type' => 'integer'],
                ],
            ],
        ],
        [
            'name' => 'get_dev_spec',
            'description' => 'Read a single Developer Specification with Markdown content, attachments, and linked entities. For Employees without files.dev_specs, strictly allowed ONLY when linked to their own assigned/owned task (client metadata stripped).',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'id' => ['type' => 'string', 'description' => 'dev_specs.id'],
                    'version' => ['type' => 'integer', 'description' => 'Optional historical version number'],
                ],
                'required' => ['id'],
            ],
        ],
        [
            'name' => 'list_dev_spec_versions',
            'description' => 'List version history snapshots and change notes for a Developer Specification (same Employee IDOR rule as get_dev_spec).',
            'inputSchema' => [
                'type' => 'object',
                'properties' => ['id' => ['type' => 'string']],
                'required' => ['id'],
            ],
        ],
        [
            'name' => 'download_dev_spec',
            'description' => 'Export a Developer Specification as Markdown text (format="md") or base64 UTF-8 PDF (format="pdf") with embedded Inter fonts and SK/HU diacritics.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'id' => ['type' => 'string'],
                    'format' => ['type' => 'string', 'enum' => ['md', 'pdf']],
                    'version' => ['type' => 'integer'],
                ],
                'required' => ['id'],
            ],
        ],
        [
            'name' => 'download_dev_spec_attachment',
            'description' => 'Download an attachment belonging to a Developer Specification as base64.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => ['id' => ['type' => 'string', 'description' => 'dev_spec_attachments.id']],
                'required' => ['id'],
            ],
        ],
        [
            'name' => 'create_dev_spec',
            'description' => 'Create a new versioned Developer Specification (auto-generates SPEC-YYYY-NNNN code and v1 snapshot). Optionally link initial projects, tickets, or tasks.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'title' => ['type' => 'string'],
                    'content' => ['type' => 'string', 'description' => 'Markdown body'],
                    'client_id' => ['type' => 'string'],
                    'status' => ['type' => 'string', 'enum' => ['draft', 'active', 'archived']],
                    'change_note' => ['type' => 'string'],
                    'links' => [
                        'type' => 'array',
                        'items' => [
                            'type' => 'object',
                            'properties' => [
                                'entity_type' => ['type' => 'string', 'enum' => ['project', 'ticket', 'task']],
                                'entity_id' => ['type' => 'string'],
                            ],
                            'required' => ['entity_type', 'entity_id'],
                        ],
                    ],
                ],
                'required' => ['title'],
            ],
        ],
        [
            'name' => 'update_dev_spec',
            'description' => 'Update a Developer Specification. Bumps current_version, stores a new version snapshot, and notifies open linked task assignees whenever title or content changes.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'id' => ['type' => 'string'],
                    'title' => ['type' => 'string'],
                    'content' => ['type' => 'string'],
                    'client_id' => ['type' => 'string'],
                    'status' => ['type' => 'string', 'enum' => ['draft', 'active', 'archived']],
                    'change_note' => ['type' => 'string'],
                ],
                'required' => ['id'],
            ],
        ],
        [
            'name' => 'delete_dev_spec',
            'description' => 'Archive a Developer Specification by default. Pass hard_delete=true only when it has 0 linked entities and caller holds files.dev_specs.delete.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'id' => ['type' => 'string'],
                    'hard_delete' => ['type' => 'boolean'],
                ],
                'required' => ['id'],
            ],
        ],
        [
            'name' => 'add_dev_spec_attachment',
            'description' => 'Upload a private attachment (base64) to a Developer Specification (allowlisted extensions & magic-byte validation, max 15 MB).',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'spec_id' => ['type' => 'string'],
                    'file_name' => ['type' => 'string'],
                    'content_base64' => ['type' => 'string'],
                ],
                'required' => ['spec_id', 'file_name', 'content_base64'],
            ],
        ],
        [
            'name' => 'delete_dev_spec_attachment',
            'description' => 'Delete an attachment from a Developer Specification.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => ['id' => ['type' => 'string']],
                'required' => ['id'],
            ],
        ],
        [
            'name' => 'link_dev_spec',
            'description' => 'Link a Developer Specification to a project, ticket, or task.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'spec_id' => ['type' => 'string'],
                    'entity_type' => ['type' => 'string', 'enum' => ['project', 'ticket', 'task']],
                    'entity_id' => ['type' => 'string'],
                ],
                'required' => ['spec_id', 'entity_type', 'entity_id'],
            ],
        ],
        [
            'name' => 'unlink_dev_spec',
            'description' => 'Unlink a Developer Specification from a project, ticket, or task.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'spec_id' => ['type' => 'string'],
                    'entity_type' => ['type' => 'string', 'enum' => ['project', 'ticket', 'task']],
                    'entity_id' => ['type' => 'string'],
                ],
                'required' => ['spec_id', 'entity_type', 'entity_id'],
            ],
        ],
        [
            'name' => 'get_task_chain',
            'description' => 'Return the full recursive subtask tree (L1-L4), ancestor breadcrumb, upstream prerequisites, locked_by_prerequisites boolean, open_prerequisites list, downstream dependents, queued/fired On-Done follow-up rules, acceptance_criteria, and linked dev specs for a task.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => ['task_id' => ['type' => 'string']],
                'required' => ['task_id'],
            ],
        ],
        [
            'name' => 'save_task_system',
            'description' => 'PREFERRED tool for building or updating a complex task system atomically in ONE call: root task + recursive subtasks (max depth 4: Root=0, L1-L4) + existing or on-spot prerequisites + parallel and sequential "On Done" follow-up chains (anchored to root or any subtask) + acceptance_criteria checklists + dev_spec_ids. '
                . 'Use temporary "tmp-*" IDs (e.g. root.id="tmp-root", subtask.id="tmp-sub-1" with parent_task_id="tmp-root", prerequisite.id="tmp-pre-1", rule.trigger_task_id="tmp-root" or "tmp-sub-1") to wire relationships before creation; the response returns id_map mapping every tmp-* ID to its saved task ID. '
                . 'Subtasks may be passed flat (with parent_task_id) OR nested via a "subtasks" array (auto-flattened). '
                . 'Parallel vs sequential On-Done chains: add multiple entries in queued_followups with the same trigger_task_id for PARALLEL branches; nest Step 2 inside Step 1\'s next_rules_blueprint for SEQUENTIAL chains. '
                . 'Hard lock: while any prerequisite is not Done, the root task and all descendant subtasks are locked and cannot be edited or completed via update_task/complete_task.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'root' => [
                        'type' => 'object',
                        'description' => 'Root task to create or update (use id="tmp-root" for new, or existing task ID to update).',
                        'properties' => $nodeProps,
                        'required' => ['title'],
                    ],
                    'subtasks' => [
                        'type' => 'array',
                        'description' => 'Recursive subtasks (flat with parent_task_id referencing root/parent ID or tmp-* ID, OR nested via subtasks[]). Max overall depth is 4 (L1-L4).',
                        'items' => [
                            'type' => 'object',
                            'properties' => $nodeProps + [
                                'subtasks' => [
                                    'type' => 'array',
                                    'description' => 'Optional nested child subtasks (auto-flattened before save).',
                                    'items' => ['type' => 'object'],
                                ],
                            ],
                            'required' => ['title'],
                        ],
                    ],
                    'prerequisites' => [
                        'type' => 'array',
                        'description' => 'Prerequisite tasks blocking root (create on-spot with id="tmp-pre-1" + title, or reference existing task IDs).',
                        'items' => [
                            'type' => 'object',
                            'properties' => $nodeProps,
                            'required' => ['title'],
                        ],
                    ],
                    'prerequisite_task_ids' => [
                        'type' => 'array',
                        'items' => ['type' => 'string'],
                        'description' => 'Existing prerequisite task IDs blocking root (can be combined with prerequisites[]).',
                    ],
                    'queued_followups' => [
                        'type' => 'array',
                        'description' => 'Queued "Create on Done" follow-up rules anchored to root or any subtask (supports tmp-* IDs). Multiple rules on the same trigger_task_id run in PARALLEL; nest sequential steps inside next_rules_blueprint. Already-fired rules are preserved.',
                        'items' => mcp_ds_followup_rule_schema(0, true),
                    ],
                    'detached_subtask_ids' => [
                        'type' => 'array',
                        'items' => ['type' => 'string'],
                        'description' => 'Optional existing subtask IDs to detach back to top-level tasks (never deletes tasks).',
                    ],
                ],
                'required' => ['root'],
            ],
        ],
        [
            'name' => 'link_task_dependency',
            'description' => 'Add an active prerequisite dependency (task_id waits on prerequisite_task_id). While prerequisite_task_id is not Done, task_id AND all of its descendant subtasks are HARD-LOCKED (cannot be edited or completed until the prerequisite is completed or unlinked via unlink_task_dependency). Rejects cycles.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'task_id' => ['type' => 'string', 'description' => 'Downstream task ID to lock until prerequisite completes'],
                    'prerequisite_task_id' => ['type' => 'string', 'description' => 'Upstream prerequisite task ID that must finish first'],
                ],
                'required' => ['task_id', 'prerequisite_task_id'],
            ],
        ],
        [
            'name' => 'unlink_task_dependency',
            'description' => 'Remove a prerequisite dependency link between two tasks. If this was the last open prerequisite blocking task_id, task_id and its subtasks become unlocked immediately.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'task_id' => ['type' => 'string'],
                    'prerequisite_task_id' => ['type' => 'string'],
                ],
                'required' => ['task_id', 'prerequisite_task_id'],
            ],
        ],
        [
            'name' => 'add_task_chain_followup',
            'description' => 'Create or update a queued "Create on Done" follow-up task rule supporting multi-prerequisite fan-in, relative SK/HU holiday-aware deadlines, default entity/spec inheritance, acceptance_criteria checklists, subtask blueprints, and nested sequential chains. '
                . 'trigger_task_id may be a root task OR any subtask (L1-L4). '
                . 'PARALLEL branches: call add_task_chain_followup multiple times with the same trigger_task_id. '
                . 'SEQUENTIAL chains (Step 1 -> Step 2 -> Step 3): nest Step 2 inside Step 1\'s next_rules_blueprint.',
            'inputSchema' => mcp_ds_followup_rule_schema(0, true),
        ],
        [
            'name' => 'delete_task_chain_followup',
            'description' => 'Delete an unfired queued follow-up chain rule. Refuses rules that have already spawned a task.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => ['id' => ['type' => 'string']],
                'required' => ['id'],
            ],
        ],
    ];
}

function mcp_ds_unwrap(array $res): array {
    if (!empty($res['ok'])) {
        return $res;
    }
    $msg = (string)($res['error'] ?? 'Operation failed.');
    $status = (int)($res['status'] ?? 400);
    if ($status === 400) {
        throw new \InvalidArgumentException($msg);
    }
    throw new \RuntimeException($msg);
}

/**
 * Flattens nested `subtasks` arrays inside `save_task_system` input so callers can submit
 * either flat `{id, parent_task_id}` lists OR intuitive nested trees.
 */
function mcp_ds_flatten_subtasks(array $nodes, string $parentId, array &$out, int $depth = 1): void {
    foreach ($nodes as $idx => $node) {
        if (!is_array($node)) {
            continue;
        }
        $children = (isset($node['subtasks']) && is_array($node['subtasks'])) ? $node['subtasks'] : [];
        unset($node['subtasks']);
        $nodeId = trim((string)($node['id'] ?? ''));
        if ($nodeId === '') {
            $nodeId = 'tmp-sub-' . $depth . '-' . $idx . '-' . bin2hex(random_bytes(3));
            $node['id'] = $nodeId;
        }
        if (empty($node['parent_task_id'])) {
            $node['parent_task_id'] = $parentId;
        }
        $out[] = $node;
        if (!empty($children)) {
            mcp_ds_flatten_subtasks($children, $nodeId, $out, $depth + 1);
        }
    }
}

function mcp_ds_assert_real_task_exists(\PDO $pdo, string $taskId, string $label = 'Task'): void {
    $stmt = $pdo->prepare("SELECT 1 FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1");
    $stmt->execute([$taskId]);
    if (!$stmt->fetchColumn()) {
        throw new \InvalidArgumentException("{$label} not found: {$taskId}");
    }
}

function mcp_ext_dev_specs_execute(\PDO $pdo, array $user, string $tool, array $args) {
    $scope = ccrm_read_scope($pdo, $user);
    switch ($tool) {
        case 'list_dev_specs':
            return mcp_ds_unwrap(ccrm_dev_spec_list($pdo, $scope, $args));
        case 'get_dev_spec':
            $ver = isset($args['version']) && is_numeric($args['version']) ? (int)$args['version'] : null;
            return mcp_ds_unwrap(ccrm_dev_spec_get($pdo, $scope, (string)($args['id'] ?? ''), $ver));
        case 'list_dev_spec_versions':
            return mcp_ds_unwrap(ccrm_dev_spec_versions($pdo, $scope, (string)($args['id'] ?? '')));
        case 'download_dev_spec': {
            $ver = isset($args['version']) && is_numeric($args['version']) ? (int)$args['version'] : null;
            $format = strtolower(trim((string)($args['format'] ?? 'md')));
            $res = mcp_ds_unwrap(ccrm_dev_spec_get($pdo, $scope, (string)($args['id'] ?? ''), $ver));
            $spec = $res['spec'];
            $vNum = (int)($spec['viewed_version'] ?? $spec['current_version'] ?? 1);
            $safeCode = preg_replace('/[^A-Za-z0-9\-_]+/', '_', (string)($spec['code'] ?? 'SPEC'));
            if ($format === 'pdf') {
                $bytes = ccrm_dev_spec_export_pdf($spec);
                return [
                    'ok' => true,
                    'format' => 'pdf',
                    'filename' => "{$safeCode}-v{$vNum}.pdf",
                    'mime_type' => 'application/pdf',
                    'byte_size' => strlen($bytes),
                    'content_base64' => base64_encode($bytes),
                ];
            }
            $md = ccrm_dev_spec_export_markdown($spec);
            return [
                'ok' => true,
                'format' => 'md',
                'filename' => "{$safeCode}-v{$vNum}.md",
                'mime_type' => 'text/markdown; charset=utf-8',
                'content' => $md,
            ];
        }
        case 'download_dev_spec_attachment': {
            $res = mcp_ds_unwrap(ccrm_dev_spec_get_attachment_file($pdo, $scope, (string)($args['id'] ?? '')));
            $bytes = (string)@file_get_contents($res['path']);
            return [
                'ok' => true,
                'id' => (string)$res['attachment']['id'],
                'filename' => (string)$res['attachment']['file_name'],
                'mime_type' => (string)$res['attachment']['mime_type'],
                'byte_size' => strlen($bytes),
                'content_base64' => base64_encode($bytes),
            ];
        }
        case 'create_dev_spec':
            return mcp_ds_unwrap(ccrm_dev_spec_create($pdo, $scope, $user, $args));
        case 'update_dev_spec':
            return mcp_ds_unwrap(ccrm_dev_spec_update($pdo, $scope, $user, (string)($args['id'] ?? ''), $args));
        case 'delete_dev_spec':
            return mcp_ds_unwrap(ccrm_dev_spec_delete($pdo, $scope, $user, (string)($args['id'] ?? ''), !empty($args['hard_delete'])));
        case 'add_dev_spec_attachment': {
            $b64 = (string)($args['content_base64'] ?? '');
            if (str_contains($b64, ',')) {
                $b64 = substr($b64, strpos($b64, ',') + 1);
            }
            $bytes = base64_decode($b64, true);
            if ($bytes === false) {
                throw new \InvalidArgumentException('Invalid base64 content_base64.');
            }
            return mcp_ds_unwrap(ccrm_dev_spec_add_attachment($pdo, $scope, $user, (string)($args['spec_id'] ?? ''), (string)($args['file_name'] ?? ''), $bytes));
        }
        case 'delete_dev_spec_attachment':
            return mcp_ds_unwrap(ccrm_dev_spec_delete_attachment($pdo, $scope, $user, (string)($args['id'] ?? '')));
        case 'link_dev_spec':
            return mcp_ds_unwrap(ccrm_dev_spec_link($pdo, $scope, $user, (string)($args['spec_id'] ?? ''), (string)($args['entity_type'] ?? ''), (string)($args['entity_id'] ?? '')));
        case 'unlink_dev_spec':
            return mcp_ds_unwrap(ccrm_dev_spec_unlink($pdo, $scope, $user, (string)($args['spec_id'] ?? ''), (string)($args['entity_type'] ?? ''), (string)($args['entity_id'] ?? '')));
        case 'get_task_chain':
            return mcp_ds_unwrap(ccrm_task_chain_get_graph($pdo, $scope, (string)($args['task_id'] ?? '')));
        case 'save_task_system': {
            $payload = $args;
            if (!is_array($payload['root'] ?? null)) {
                throw new \InvalidArgumentException('root object with title is required.');
            }
            $rootIdIn = trim((string)($payload['root']['id'] ?? ''));
            if ($rootIdIn === '') {
                $rootIdIn = 'tmp-root';
                $payload['root']['id'] = $rootIdIn;
            }
            if (str_starts_with($rootIdIn, 'tmp-')) {
                $payload['root_temp_id'] = $rootIdIn;
            }
            if (!empty($payload['subtasks']) && is_array($payload['subtasks'])) {
                $flat = [];
                mcp_ds_flatten_subtasks($payload['subtasks'], $rootIdIn, $flat, 1);
                $payload['subtasks'] = $flat;
            }
            $res = mcp_ds_unwrap(ccrm_advanced_task_save($pdo, $scope, $user, $payload));
            if (function_exists('mcp_audit')) {
                mcp_audit($pdo, $user, 'task_system_save', 'Saved task system ' . (string)($res['saved_task_id'] ?? ''));
            }
            return $res;
        }
        case 'link_task_dependency': {
            $tid = trim((string)($args['task_id'] ?? ''));
            $pid = trim((string)($args['prerequisite_task_id'] ?? ''));
            if ($tid === '' || $pid === '') throw new \InvalidArgumentException('task_id and prerequisite_task_id are required.');
            mcp_ds_assert_real_task_exists($pdo, $tid, 'Task');
            mcp_ds_assert_real_task_exists($pdo, $pid, 'Prerequisite task');
            if (ccrm_task_dep_would_cycle($pdo, $tid, $pid)) throw new \InvalidArgumentException('Dependency would create a cycle.');
            $depId = 'tdep-' . bin2hex(random_bytes(8));
            $pdo->prepare("INSERT IGNORE INTO `task_dependencies` (`id`, `task_id`, `prerequisite_task_id`, `created_by`) VALUES (?, ?, ?, ?)")
                ->execute([$depId, $tid, $pid, (string)($user['name'] ?? '')]);
            ccrm_tc_bump_data_version($pdo);
            ccrm_flush_data_version($pdo);
            return ['ok' => true, 'id' => $depId, 'task_id' => $tid, 'prerequisite_task_id' => $pid];
        }
        case 'unlink_task_dependency': {
            $tid = trim((string)($args['task_id'] ?? ''));
            $pid = trim((string)($args['prerequisite_task_id'] ?? ''));
            ccrm_task_dep_remove($pdo, $tid, $pid);
            ccrm_flush_data_version($pdo);
            return ['ok' => true, 'task_id' => $tid, 'prerequisite_task_id' => $pid];
        }
        case 'add_task_chain_followup': {
            $anchor = trim((string)($args['trigger_task_id'] ?? ''));
            if ($anchor === '' || trim((string)($args['title'] ?? '')) === '') {
                throw new \InvalidArgumentException('trigger_task_id and title are required.');
            }
            mcp_ds_assert_real_task_exists($pdo, $anchor, 'Trigger task');
            $prereqs = is_array($args['prerequisite_task_ids'] ?? null) ? $args['prerequisite_task_ids'] : [$anchor];
            $ruleId = ccrm_tc_insert_rule_with_prereqs($pdo, $args, $anchor, $prereqs, (string)($user['name'] ?? ''), (string)($user['id'] ?? ''));
            ccrm_tc_bump_data_version($pdo);
            ccrm_flush_data_version($pdo);
            return ['ok' => true, 'id' => $ruleId, 'trigger_task_id' => $anchor];
        }
        case 'delete_task_chain_followup': {
            $rid = trim((string)($args['id'] ?? ''));
            $res = mcp_ds_unwrap(ccrm_task_chain_rule_delete($pdo, $rid));
            ccrm_flush_data_version($pdo);
            return ['ok' => true, 'deleted' => true, 'id' => $res['id'] ?? $rid];
        }
        default:
            return MCP_NOT_MINE;
    }
}

/**
 * Validates parent_task_id (existence, cycle, max depth 4) and prerequisite_task_ids
 * (existence, cycle) BEFORE inserting/updating a task so invalid requests fail cleanly.
 */
function mcp_ds_validate_task_extensions(\PDO $pdo, string $taskId, array $args): void {
    if (array_key_exists('parent_task_id', $args)) {
        $pid = trim((string)($args['parent_task_id'] ?? ''));
        if ($pid !== '') {
            mcp_ds_assert_real_task_exists($pdo, $pid, 'Parent task');
            if (ccrm_task_parent_would_cycle($pdo, $taskId, $pid)) {
                throw new \InvalidArgumentException('Subtask hierarchy would create a cycle or exceed max depth ' . CCRM_TASK_MAX_DEPTH . ' (Root=0, L1-L4 allowed).');
            }
        }
    }
    if (!empty($args['prerequisite_task_ids']) && is_array($args['prerequisite_task_ids'])) {
        foreach ($args['prerequisite_task_ids'] as $pid) {
            $pid = trim((string)$pid);
            if ($pid === '') continue;
            mcp_ds_assert_real_task_exists($pdo, $pid, 'Prerequisite task');
            if ($taskId !== '' && ccrm_task_dep_would_cycle($pdo, $taskId, $pid)) {
                throw new \InvalidArgumentException("Prerequisite dependency '{$pid}' would create a cycle.");
            }
        }
    }
}

/**
 * Optional extension hook called by create_task / update_task to persist
 * parent_task_id, prerequisite_task_ids, followup_tasks, acceptance_criteria, and dev_spec_ids.
 */
function mcp_ds_apply_task_extensions(\PDO $pdo, array $user, string $taskId, array $args): void {
    $dirty = false;
    if (array_key_exists('parent_task_id', $args)) {
        $pid = trim((string)($args['parent_task_id'] ?? ''));
        if ($pid === '') {
            $pdo->prepare("UPDATE `tasks` SET `parent_task_id` = NULL WHERE `id` = ? AND " . ccrm_sql_real_tasks())->execute([$taskId]);
            $dirty = true;
        } else {
            mcp_ds_assert_real_task_exists($pdo, $pid, 'Parent task');
            if (ccrm_task_parent_would_cycle($pdo, $taskId, $pid)) {
                throw new \InvalidArgumentException('Subtask hierarchy would create a cycle or exceed max depth ' . CCRM_TASK_MAX_DEPTH . ' (Root=0, L1-L4 allowed).');
            }
            $pdo->prepare("UPDATE `tasks` SET `parent_task_id` = ? WHERE `id` = ? AND " . ccrm_sql_real_tasks())->execute([$pid, $taskId]);
            $dirty = true;
        }
    }
    if (array_key_exists('acceptance_criteria', $args)) {
        $acJson = ccrm_tc_encode_acceptance_criteria($args['acceptance_criteria']);
        $pdo->prepare("UPDATE `tasks` SET `acceptance_criteria_json` = ? WHERE `id` = ? AND " . ccrm_sql_real_tasks())->execute([$acJson, $taskId]);
        $dirty = true;
    }
    if (!empty($args['prerequisite_task_ids']) && is_array($args['prerequisite_task_ids'])) {
        $insDep = $pdo->prepare("INSERT IGNORE INTO `task_dependencies` (`id`, `task_id`, `prerequisite_task_id`, `created_by`) VALUES (?, ?, ?, ?)");
        foreach ($args['prerequisite_task_ids'] as $pid) {
            $pid = trim((string)$pid);
            if ($pid === '') continue;
            mcp_ds_assert_real_task_exists($pdo, $pid, 'Prerequisite task');
            if (ccrm_task_dep_would_cycle($pdo, $taskId, $pid)) {
                throw new \InvalidArgumentException("Prerequisite dependency '{$pid}' would create a cycle.");
            }
            $insDep->execute(['tdep-' . bin2hex(random_bytes(8)), $taskId, $pid, (string)($user['name'] ?? '')]);
            $dirty = true;
        }
    }
    if (!empty($args['followup_tasks']) && is_array($args['followup_tasks'])) {
        foreach ($args['followup_tasks'] as $idx => $fr) {
            if (!is_array($fr) || trim((string)($fr['title'] ?? '')) === '') continue;
            $fr['sort_order'] = $idx;
            $prereqs = is_array($fr['prerequisite_task_ids'] ?? null) ? $fr['prerequisite_task_ids'] : [$taskId];
            ccrm_tc_insert_rule_with_prereqs($pdo, $fr, $taskId, $prereqs, (string)($user['name'] ?? ''), (string)($user['id'] ?? ''));
            $dirty = true;
        }
    }
    if (!empty($args['dev_spec_ids']) && is_array($args['dev_spec_ids'])) {
        mcp_ds_link_entity_specs($pdo, $user, 'task', $taskId, $args['dev_spec_ids']);
        $dirty = true;
    }
    if ($dirty) {
        ccrm_tc_bump_data_version($pdo);
        ccrm_flush_data_version($pdo);
    }
}

function mcp_ds_link_entity_specs(\PDO $pdo, array $user, string $entityType, string $entityId, array $specIds): void {
    $scope = ccrm_read_scope($pdo, $user);
    if (!ccrm_dev_spec_can_manage($scope)) {
        return;
    }
    foreach (array_unique(array_filter(array_map('trim', array_map('strval', $specIds)))) as $sid) {
        ccrm_dev_spec_link($pdo, $scope, $user, $sid, $entityType, $entityId);
    }
}

function mcp_ds_enrich_task(\PDO $pdo, array $user, array $task): array {
    $tid = (string)($task['id'] ?? '');
    if ($tid === '') return $task;
    try {
        $scope = ccrm_read_scope($pdo, $user);
        $graph = ccrm_task_chain_get_graph($pdo, $scope, $tid);
        if (!empty($graph['ok'])) {
            $task['parent_task_id'] = $graph['root']['parent_task_id'] ?? null;
            $task['ancestors'] = $graph['ancestors'] ?? [];
            $task['subtasks'] = $graph['subtasks'];
            $task['prerequisites'] = $graph['prerequisites'];
            $task['open_prerequisites'] = $graph['open_prerequisites'] ?? [];
            $task['locked_by_prerequisites'] = !empty($graph['locked_by_prerequisites']);
            $task['dependents'] = $graph['dependents'];
            $task['queued_followups'] = $graph['queued_followups'];
            $task['acceptance_criteria'] = $graph['root']['acceptance_criteria'] ?? [];
            $task['dev_specs'] = $graph['dev_specs'];
        }
    } catch (\Throwable $e) {
        error_log('[mcp] enrich_task skipped: ' . $e->getMessage());
    }
    return $task;
}

function mcp_ds_enrich_entity_specs(\PDO $pdo, array $user, string $entityType, string $entityId): array {
    try {
        $scope = ccrm_read_scope($pdo, $user);
        $res = ccrm_dev_spec_for_entity($pdo, $scope, $entityType, $entityId);
        return !empty($res['ok']) ? ($res['items'] ?? []) : [];
    } catch (\Throwable $e) {
        return [];
    }
}
