<?php
/**
 * CCRM MCP Gateway — Developer Specifications & Task Chains Tools
 *
 * Exposes:
 *  - 11 Developer Specifications tools (read + write_hitl, strict Employee IDOR enforced)
 *  - 5 Advanced Task Chain & Dependency tools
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
        'link_task_dependency'         => ['edit' => ['tasks']],
        'unlink_task_dependency'       => ['edit' => ['tasks']],
        'add_task_chain_followup'      => ['edit' => ['tasks']],
        'delete_task_chain_followup'   => ['edit' => ['tasks']],
    ];
}

function mcp_ext_dev_specs_tool_definitions(): array {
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
            'description' => 'Return the full recursive subtask tree, ancestor breadcrumb, upstream prerequisites, downstream dependents, queued follow-up rules, and linked dev specs for a task.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => ['task_id' => ['type' => 'string']],
                'required' => ['task_id'],
            ],
        ],
        [
            'name' => 'link_task_dependency',
            'description' => 'Add an active prerequisite dependency (task_id waits on prerequisite_task_id). Rejects cycles.',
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
            'name' => 'unlink_task_dependency',
            'description' => 'Remove a prerequisite dependency link between two tasks.',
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
            'description' => 'Create or update a queued "Create on Done" follow-up task rule supporting multi-prerequisite fan-in, relative SK/HU holiday-aware deadlines, default entity/spec inheritance, and nested subtasks/chained rules.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'trigger_task_id' => ['type' => 'string'],
                    'title' => ['type' => 'string'],
                    'description' => ['type' => 'string'],
                    'priority' => ['type' => 'string', 'enum' => ['low', 'medium', 'high']],
                    'assignees' => ['type' => 'array', 'items' => ['type' => 'string']],
                    'deadline_mode' => ['type' => 'string', 'enum' => ['after_completion_workdays', 'after_completion_days', 'after_parent_deadline_workdays', 'after_parent_deadline_days', 'fixed_date']],
                    'deadline_offset_days' => ['type' => 'integer'],
                    'fixed_deadline' => ['type' => 'string'],
                    'prerequisite_task_ids' => ['type' => 'array', 'items' => ['type' => 'string']],
                    'inherit_links' => ['type' => 'boolean'],
                    'dev_spec_ids' => ['type' => 'array', 'items' => ['type' => 'string']],
                    'subtasks_blueprint' => ['type' => 'array', 'items' => ['type' => 'object']],
                    'next_rules_blueprint' => ['type' => 'array', 'items' => ['type' => 'object']],
                ],
                'required' => ['trigger_task_id', 'title'],
            ],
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
        case 'link_task_dependency': {
            $tid = trim((string)($args['task_id'] ?? ''));
            $pid = trim((string)($args['prerequisite_task_id'] ?? ''));
            if ($tid === '' || $pid === '') throw new \InvalidArgumentException('task_id and prerequisite_task_id are required.');
            if (ccrm_task_dep_would_cycle($pdo, $tid, $pid)) throw new \InvalidArgumentException('Dependency would create a cycle.');
            $depId = 'tdep-' . bin2hex(random_bytes(8));
            $pdo->prepare("INSERT IGNORE INTO `task_dependencies` (`id`, `task_id`, `prerequisite_task_id`, `created_by`) VALUES (?, ?, ?, ?)")
                ->execute([$depId, $tid, $pid, (string)($user['name'] ?? '')]);
            ccrm_tc_bump_data_version($pdo);
            return ['ok' => true, 'id' => $depId, 'task_id' => $tid, 'prerequisite_task_id' => $pid];
        }
        case 'unlink_task_dependency': {
            $tid = trim((string)($args['task_id'] ?? ''));
            $pid = trim((string)($args['prerequisite_task_id'] ?? ''));
            ccrm_task_dep_remove($pdo, $tid, $pid);
            return ['ok' => true, 'task_id' => $tid, 'prerequisite_task_id' => $pid];
        }
        case 'add_task_chain_followup': {
            $anchor = trim((string)($args['trigger_task_id'] ?? ''));
            if ($anchor === '' || trim((string)($args['title'] ?? '')) === '') {
                throw new \InvalidArgumentException('trigger_task_id and title are required.');
            }
            $prereqs = is_array($args['prerequisite_task_ids'] ?? null) ? $args['prerequisite_task_ids'] : [$anchor];
            $ruleId = ccrm_tc_insert_rule_with_prereqs($pdo, $args, $anchor, $prereqs, (string)($user['name'] ?? ''), (string)($user['id'] ?? ''));
            ccrm_tc_bump_data_version($pdo);
            return ['ok' => true, 'id' => $ruleId, 'trigger_task_id' => $anchor];
        }
        case 'delete_task_chain_followup': {
            $rid = trim((string)($args['id'] ?? ''));
            $res = mcp_ds_unwrap(ccrm_task_chain_rule_delete($pdo, $rid));
            return ['ok' => true, 'deleted' => true, 'id' => $res['id'] ?? $rid];
        }
        default:
            return MCP_NOT_MINE;
    }
}

/**
 * Optional extension hook called by create_task / update_task to persist
 * parent_task_id, prerequisite_task_ids, followup_tasks, and dev_spec_ids.
 */
function mcp_ds_apply_task_extensions(\PDO $pdo, array $user, string $taskId, array $args): void {
    $scope = ccrm_read_scope($pdo, $user);
    if (array_key_exists('parent_task_id', $args)) {
        $pid = trim((string)($args['parent_task_id'] ?? ''));
        if ($pid === '') {
            $pdo->prepare("UPDATE `tasks` SET `parent_task_id` = NULL WHERE `id` = ? AND " . ccrm_sql_real_tasks())->execute([$taskId]);
        } elseif (!ccrm_task_parent_would_cycle($pdo, $taskId, $pid)) {
            $pdo->prepare("UPDATE `tasks` SET `parent_task_id` = ? WHERE `id` = ? AND " . ccrm_sql_real_tasks())->execute([$pid, $taskId]);
        }
    }
    if (!empty($args['prerequisite_task_ids']) && is_array($args['prerequisite_task_ids'])) {
        $insDep = $pdo->prepare("INSERT IGNORE INTO `task_dependencies` (`id`, `task_id`, `prerequisite_task_id`, `created_by`) VALUES (?, ?, ?, ?)");
        foreach ($args['prerequisite_task_ids'] as $pid) {
            $pid = trim((string)$pid);
            if ($pid !== '' && !ccrm_task_dep_would_cycle($pdo, $taskId, $pid)) {
                $insDep->execute(['tdep-' . bin2hex(random_bytes(8)), $taskId, $pid, (string)($user['name'] ?? '')]);
            }
        }
    }
    if (!empty($args['followup_tasks']) && is_array($args['followup_tasks'])) {
        foreach ($args['followup_tasks'] as $idx => $fr) {
            if (!is_array($fr) || trim((string)($fr['title'] ?? '')) === '') continue;
            $fr['sort_order'] = $idx;
            $prereqs = is_array($fr['prerequisite_task_ids'] ?? null) ? $fr['prerequisite_task_ids'] : [$taskId];
            ccrm_tc_insert_rule_with_prereqs($pdo, $fr, $taskId, $prereqs, (string)($user['name'] ?? ''), (string)($user['id'] ?? ''));
        }
    }
    if (!empty($args['dev_spec_ids']) && is_array($args['dev_spec_ids'])) {
        mcp_ds_link_entity_specs($pdo, $user, 'task', $taskId, $args['dev_spec_ids']);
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
            $task['subtasks'] = $graph['subtasks'];
            $task['prerequisites'] = $graph['prerequisites'];
            $task['dependents'] = $graph['dependents'];
            $task['queued_followups'] = $graph['queued_followups'];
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
