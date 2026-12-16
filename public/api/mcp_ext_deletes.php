<?php
/**
 * CCRM MCP gateway — delete and remove tools (docs/MCP-DELETES.md).
 *
 * The connector deletes exactly as the app does, through the app's own functions in
 * record_delete_lib.php: the same `<module>.delete` permission, the same visibility, the same
 * side effects and a deleted_records tombstone. This file holds no SQL that deletes; the probe
 * checks that (scripts/probe-mcp/run.mjs, "deletes go through record_delete_lib").
 *
 * What the connector may never delete (issued documents, payroll, stock history, people, access)
 * has no tool here, by design.
 */

require_once __DIR__ . '/record_delete_lib.php';
// Areas whose app deletes live in their own lib files (tasks/time; modules).
require_once __DIR__ . '/mcp_ext_deletes_tasks.php';
require_once __DIR__ . '/mcp_ext_deletes_modules.php';

/** tool => entity of ccrm_record_delete_entities(), for the one-record delete tools. */
function mcp_delete_tool_entities(): array {
    return [
        'delete_lead' => 'lead',
        'delete_client' => 'client',
        'delete_project' => 'project',
        'delete_meeting' => 'meeting',
        'delete_ticket' => 'ticket',
        'delete_support_contract' => 'support_contract',
        'delete_financial_movement' => 'financial_movement',
        'delete_vacation' => 'vacation',
        'delete_inventory_item' => 'inventory_item',
        'delete_supplier' => 'supplier',
        'delete_warehouse' => 'warehouse',
        'delete_contact' => 'client_contact',
        'delete_financial_category' => 'financial_category',
        'delete_client_category' => 'client_category',
        'delete_offer_category' => 'offer_category',
        'delete_custom_dashboard' => 'custom_dashboard',
        'delete_offer_template' => 'offer_template',
    ];
}

function mcp_ext_deletes_permissions(): array {
    $entities = ccrm_record_delete_entities();
    $map = [
        // The creator may delete their own task without tasks.delete, as in the app; checked inside.
        'delete_task' => ['edit' => ['tasks']],
        'remove_task_assignees' => ['edit' => ['tasks']],
        'remove_task_tags' => ['edit' => ['tasks']],
        'delete_unified_entry_row' => ['edit' => ['unified_entries'], 'delete' => ['unified_entries']],
    ];
    foreach (mcp_delete_tool_entities() as $tool => $entity) {
        $def = $entities[$entity];
        $need = ['edit' => [$def['module']], 'delete' => [$def['module']]];
        if (!empty($def['view'])) $need['view'] = $def['view'];
        $map[$tool] = $need;
    }
    return $map + mcp_ext_deletes_tasks_permissions() + mcp_ext_deletes_modules_permissions();
}

const MCP_DELETE_NOTE = ' Deleting is permanent: it cannot be undone here, and the record then only shows in list_deleted_records. When the user explicitly asked to delete this record, delete it without asking again. Ask first only when you picked the record yourself: from a vague description, a search, a partial name or several matches. Afterwards tell the user exactly what was deleted (name and ID, from the result).';

function mcp_ext_deletes_tool_definitions(): array {
    $id = fn(string $d) => ['type' => 'string', 'description' => $d];
    $byId = fn(string $idHelp) => ['type' => 'object', 'properties' => ['id' => $id($idHelp)], 'required' => ['id']];
    $app = ', as the Delete button in the app does.';
    return array_merge(mcp_ext_deletes_tasks_tool_definitions(), mcp_ext_deletes_modules_tool_definitions(), [
        [
            'name' => 'delete_task',
            'description' => 'Delete one task with its comments and files, as the Delete button in the app does. Allowed for the task\'s creator or a role with the tasks.delete permission. Recurring templates and ClickUp tasks cannot be deleted. To close a task without losing it, use complete_task or update_task (archive) instead.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => ['id' => $id('Task ID (tsk_...)')], 'required' => ['id']],
        ],
        [
            'name' => 'remove_task_assignees',
            'description' => 'Take people off a task (the opposite of set_task_assignees). Removing the owner works like picking "Unassigned" in the app: the next remaining assignee becomes the owner, or the task is left with nobody assigned (the result says who owns it now). A person is given by name (assignees) or by user id (assignee_ids, from list_team_members); an id is exact, a name that two users share is refused, so pass the id then. If the user named someone by a nickname or part of a name, first confirm which registered user they mean. The result lists the remaining assignees and the owner with their ids.',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'task_id' => $id('Task ID'),
                'assignees' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'User names to remove'],
                'assignee_ids' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'User ids to remove (use instead of, or with, names)'],
            ], 'required' => ['task_id']],
        ],
        [
            'name' => 'remove_task_tags',
            'description' => 'Take tags off a task (the opposite of set_task_tags). The tag stays available for other tasks.',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'task_id' => $id('Task ID'),
                'tags' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Tag names to remove'],
            ], 'required' => ['task_id', 'tags']],
        ],
        [
            'name' => 'delete_lead',
            'description' => 'Delete one lead (not a client: client records use delete_client)' . $app . ' Its categories and timeline go with it. To keep the history, archive it with update_lead instead.' . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Lead ID'),
        ],
        [
            'name' => 'delete_client',
            'description' => 'Delete one client record (id client-*)' . $app . ' Its timeline goes with it. To keep the history, archive it with update_client instead.' . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Client ID'),
        ],
        [
            'name' => 'delete_project',
            'description' => 'Delete one project' . $app . ' Its tasks are kept and only lose the link to the project.' . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Project ID'),
        ],
        [
            'name' => 'delete_meeting',
            'description' => 'Delete one meeting note' . $app . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Meeting note ID'),
        ],
        [
            'name' => 'delete_ticket',
            'description' => 'Delete one support ticket' . $app . ' Its messages, task links and logged ticket time go with it.' . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Ticket ID'),
        ],
        [
            'name' => 'delete_support_contract',
            'description' => 'Delete one support contract' . $app . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Support contract ID'),
        ],
        [
            'name' => 'delete_financial_movement',
            'description' => 'Delete one financial movement (income, expense or recurring rule)' . $app . ' Movements that belong to an invoice or a salary payout cannot be deleted on their own.' . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Financial movement ID'),
        ],
        [
            'name' => 'delete_vacation',
            'description' => 'Delete one employee leave entry' . $app . ' To turn down a request instead, use update_vacation with status rejected.' . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Leave entry ID (vac-...)'),
        ],
        [
            'name' => 'delete_inventory_item',
            'description' => 'Delete one inventory item' . $app . ' Its price levels go with it.' . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Inventory item ID'),
        ],
        [
            'name' => 'delete_supplier',
            'description' => 'Delete one supplier' . $app . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Supplier ID'),
        ],
        [
            'name' => 'delete_warehouse',
            'description' => 'Delete one warehouse' . $app . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Warehouse ID'),
        ],
        [
            'name' => 'delete_unified_entry_row',
            'description' => 'Delete one row of a custom registry (the opposite of create_unified_entry_row)' . $app . ' A folder that still holds rows is refused: delete or move those first.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => [
                'registry_id' => $id('Custom registry ID (see list_unified_entries)'),
                'row_id' => $id('Row ID'),
            ], 'required' => ['registry_id', 'row_id']],
        ],
        [
            'name' => 'delete_contact',
            'description' => 'Delete one contact person (a company contact or a standalone personal contact, see list_contacts)' . $app . ' To keep it, archive it with update_contact instead.' . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Contact ID'),
        ],
        [
            'name' => 'delete_financial_category',
            'description' => 'Delete one financial category (see list_financial_categories). Refused while it has sub-categories or movements filed under it: move those first (update_financial_movement, update_financial_category).' . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Financial category ID'),
        ],
        [
            'name' => 'delete_client_category',
            'description' => 'Delete one client category (see list_client_categories). Refused while it has sub-categories or clients filed under it: move those first.' . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Client category ID'),
        ],
        [
            'name' => 'delete_offer_category',
            'description' => 'Delete one price-offer category (see list_offer_categories). Refused while it has sub-categories or offers filed under it: move those first.' . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Offer category ID'),
        ],
        [
            'name' => 'delete_custom_dashboard',
            'description' => 'Delete one custom dashboard (see list_custom_dashboards)' . $app . ' To hide it without losing it, archive it with update_custom_dashboard instead.' . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Dashboard ID'),
        ],
        [
            'name' => 'delete_offer_template',
            'description' => 'Delete one custom document (PDF) template (see list_offer_templates)' . $app . ' Refused while any invoice or offer uses it.' . MCP_DELETE_NOTE,
            'inputSchema' => $byId('Template ID'),
        ],
    ]);
}

/** "[via MCP key …] ", the prefix mcp_audit() gives every MCP audit line. */
function mcp_delete_audit_prefix(array $user): string {
    return '[' . ($user['via'] ?? ('via MCP key ' . ($user['key_id'] ?? '?'))) . '] ';
}

/** Turn a refused record_delete_lib result into the tool error the client sees. */
function mcp_delete_unwrap(array $r): array {
    if (!$r['ok']) {
        if ($r['status'] === 400) throw new \InvalidArgumentException($r['message']);
        throw new \Exception($r['message']);
    }
    return ['success' => true, 'deleted' => ['id' => $r['id']] + (isset($r['name']) ? ['name' => $r['name']] : []) + (isset($r['title']) ? ['title' => $r['title']] : [])];
}

/** The task row, if the key's owner may see it (same rule as set_task_assignees). */
function mcp_delete_visible_task(\PDO $pdo, array $user, string $taskId): array {
    [$scopeSql, $scopeParams] = mcp_task_scope($user);
    $stmt = $pdo->prepare("SELECT id, owner" . mcp_task_people_cols($pdo) . " FROM tasks WHERE id = ? AND " . ccrm_sql_real_tasks() . ($scopeSql !== '' ? " AND $scopeSql" : ''));
    $stmt->execute(array_merge([$taskId], $scopeParams));
    $task = $stmt->fetch(\PDO::FETCH_ASSOC);
    if (!$task) throw new \Exception("Task not found with ID: {$taskId}");
    return $task;
}

function mcp_ext_deletes_execute(\PDO $pdo, array $user, string $tool, array $args) {
    ccrm_deleted_set_actor($user); // the recycle bin records who deleted (deleted_by_id)
    foreach (['mcp_ext_deletes_tasks_execute', 'mcp_ext_deletes_modules_execute'] as $area) {
        $r = $area($pdo, $user, $tool, $args);
        if ($r !== MCP_NOT_MINE) return $r;
    }
    $entities = mcp_delete_tool_entities();
    if (isset($entities[$tool])) {
        $id = mcp_require_string($args, 'id');
        return mcp_delete_unwrap(ccrm_delete_record_for_user($pdo, $user, $entities[$tool], $id, mcp_delete_audit_prefix($user)));
    }
    switch ($tool) {
        case 'delete_unified_entry_row':
            return mcp_delete_unwrap(ccrm_delete_unified_entry_row_for_user($pdo, $user, mcp_require_string($args, 'registry_id'), mcp_require_string($args, 'row_id'), mcp_delete_audit_prefix($user)));

        case 'delete_task':
            return mcp_delete_unwrap(ccrm_delete_task_for_user($pdo, $user, mcp_require_string($args, 'id'), mcp_delete_audit_prefix($user)));

        case 'remove_task_assignees': {
            $taskId = mcp_require_string($args, 'task_id');
            // People by name (assignees) or by user id (assignee_ids); an ambiguous name is refused, the id is the way out.
            $people = mcp_people($pdo, $args['assignees'] ?? [], $args['assignee_ids'] ?? []);
            if (!$people) throw new \InvalidArgumentException("'assignees' (user names) or 'assignee_ids' (user ids) must be a non-empty list.");
            $task = mcp_delete_visible_task($pdo, $user, $taskId);
            $ownerBefore = trim((string)($task['owner'] ?? ''));
            $ownerBeforeId = ccrm_user_ref_id_or_resolve($pdo, $task['owner_id'] ?? null, $ownerBefore);
            // ccrm_remove_task_assignees() takes the names as stored on the task; a renamed user's row may still carry the old
            // name, so each person is mapped to the stored name of their own row (by id), never to a name that merely sorts alike.
            $stored = ccrm_task_assignee_rows($pdo, [$taskId])[$taskId] ?? [];
            $names = [];
            $removesOwner = false;
            foreach ($people as $p) {
                $storedName = $p['name'];
                foreach ($stored as $row) {
                    if (ccrm_user_ref_id_or_resolve($pdo, $row['id'], $row['name']) === $p['id']) { $storedName = $row['name']; break; }
                }
                $names[$storedName] = true;
                if ($ownerBeforeId !== null && $p['id'] === $ownerBeforeId) $removesOwner = true;
            }
            $removed = mcp_tx($pdo, function () use ($pdo, $taskId, $names, $removesOwner, $ownerBefore) {
                $r = ccrm_remove_task_assignees($pdo, $taskId, array_keys($names));
                $q = $pdo->prepare("SELECT owner FROM tasks WHERE id = ?"); /* recurring-template: by-id read of the task resolved above */
                $q->execute([$taskId]);
                $ownerNow = trim((string)$q->fetchColumn());
                // The owner left the list but the stored owner name differs from the stored assignee name: promote anyway.
                if ($removesOwner && $ownerNow === $ownerBefore && $ownerBefore !== '') ccrm_task_promote_next_owner($pdo, $taskId);
                $q->execute([$taskId]);
                if (trim((string)$q->fetchColumn()) !== $ownerBefore) mcp_task_restamp_owner($pdo, $taskId); // a new owner: set owner_id too
                return $r;
            });
            if ($removed) mcp_audit($pdo, $user, 'task_assignees_remove', "Task {$taskId}: removed " . implode(', ', $removed));
            $own = $pdo->prepare("SELECT owner" . mcp_task_people_cols($pdo) . " FROM tasks WHERE id = ?"); /* recurring-template: by-id read of the task resolved above */
            $own->execute([$taskId]);
            $ownRow = $own->fetch(\PDO::FETCH_ASSOC) ?: [];
            $ownerNow = trim((string)($ownRow['owner'] ?? ''));
            $ownerNowId = $ownerNow !== '' ? ccrm_user_ref_id_or_resolve($pdo, $ownRow['owner_id'] ?? null, $ownerNow) : null;
            $now = mcp_task_assignees_now($pdo, $taskId, $ownerNow);
            return ['success' => true, 'task_id' => $taskId, 'removed' => $removed, 'assignees' => $now['names'], 'assignee_ids' => $now['ids'],
                'owner' => $ownerNow !== '' ? ccrm_user_ref_label($pdo, $ownerNowId, $ownerNow) : null, 'owner_id' => $ownerNowId];
        }

        case 'remove_task_tags': {
            $taskId = mcp_require_string($args, 'task_id');
            if (!is_array($args['tags'] ?? null) || !$args['tags']) throw new \InvalidArgumentException("'tags' must be a non-empty list.");
            mcp_delete_visible_task($pdo, $user, $taskId);
            $removed = mcp_tx($pdo, fn() => ccrm_remove_task_tags($pdo, $taskId, $args['tags']));
            if ($removed) mcp_audit($pdo, $user, 'task_tags_remove', "Task {$taskId}: removed " . implode(', ', $removed));
            return ['success' => true, 'task_id' => $taskId, 'tags_removed' => $removed];
        }
    }
    return MCP_NOT_MINE;
}
