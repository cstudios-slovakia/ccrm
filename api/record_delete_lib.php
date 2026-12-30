<?php
/**
 * Deleting one record on behalf of one user: the app's own rules in one place, so every caller
 * (task.php, sync.php, the MCP delete tools) deletes the same way.
 *
 *   ccrm_delete_task_for_user()    the task delete of task.php: creator / delete permission /
 *                                  legacy assignee, visibility, ClickUp guard, activities + files
 *   ccrm_delete_project_rows()     a project and the link its tasks keep to it (sync.php + MCP)
 *   ccrm_delete_ticket_rows()      a ticket and its messages, task links and time (sync.php + MCP)
 *   ccrm_delete_record_for_user()  one record of a registered entity (ccrm_record_delete_entities)
 *
 * Every delete is a hard DELETE with a deleted_records tombstone, as in the app. Nothing here
 * checks a request method or prints: callers turn the returned ['ok','status','message'] into
 * their own response.
 *
 * The entities registered here are the ones the MCP connector may delete. What it may never
 * delete (issued documents, payroll, stock history, people, access) is listed in
 * docs/MCP-DELETES.md and simply has no entry.
 */

require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/permissions.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/deleted_records.php';
require_once __DIR__ . '/sync_write_guards.php';
require_once __DIR__ . '/task_activity_lib.php';
require_once __DIR__ . '/task_people.php';
require_once __DIR__ . '/task_files_lib.php';
require_once __DIR__ . '/warehouse_item_fields.php';

function ccrm_delete_result(bool $ok, int $status, string $message, array $extra = []): array {
    return ['ok' => $ok, 'status' => $status, 'message' => $message] + $extra;
}

/** May $sessionUser delete records of $moduleKey: admin, or edit plus the `<module>.delete` toggle. */
function ccrm_user_may_delete(\PDO $pdo, array $sessionUser, string $moduleKey): bool {
    if (ccrm_is_admin($sessionUser)) return true;
    return !empty(ccrm_perm_module(ccrm_user_permissions($pdo, $sessionUser), $moduleKey)['delete']);
}

/**
 * Delete one task the way the app's Delete button does (task.php). Recurring templates and
 * ClickUp tasks are refused. Opens its own transaction unless one is already open.
 */
function ccrm_delete_task_for_user(\PDO $pdo, array $sessionUser, string $taskId, string $auditPrefix = ''): array {
    $taskId = trim($taskId);
    if ($taskId === '' || strlen($taskId) > 50) return ccrm_delete_result(false, 400, 'A valid task id is required.');

    $chkKind = $pdo->prepare("SELECT `task_kind` FROM `tasks` WHERE `id` = ? LIMIT 1"); /* recurring-template: template refusal */
    $chkKind->execute([$taskId]);
    if ($chkKind->fetchColumn() === 'recurring') {
        return ccrm_delete_result(false, 400, 'Recurring task templates cannot be deleted through this endpoint.');
    }

    $taskStmt = $pdo->prepare(
        "SELECT t.`id`, t.`title`, t.`created_by`, " . (ccrm_task_people_ready($pdo) ? 't.`created_by_id`' : 'NULL') . " AS created_by_id, t.`external_source`, u.`name` AS session_user_name
           FROM `tasks` t
           JOIN `users` u ON u.`id` = ?
          WHERE t.`id` = ? AND " . ccrm_sql_real_tasks('t') . "
          LIMIT 1"
    );
    $taskStmt->execute([$sessionUser['id'], $taskId]);
    $task = $taskStmt->fetch(\PDO::FETCH_ASSOC);
    if (!$task) return ccrm_delete_result(false, 404, 'Task not found.');
    if (($task['external_source'] ?? null) === 'clickup') {
        return ccrm_delete_result(false, 409, 'ClickUp-synced tasks are managed in ClickUp.');
    }

    $isAdmin = ccrm_is_admin($sessionUser);
    // The creator is the user the task's created_by_id points at; a task from before the ids
    // (NULL id) falls back to the name it was stamped with.
    $isCreator = !empty($task['created_by_id'])
        ? hash_equals((string)$task['created_by_id'], (string)$sessionUser['id'])
        : (!empty($task['created_by'])
            && hash_equals((string)$task['created_by'], (string)$task['session_user_name']));
    $perms = ccrm_user_permissions($pdo, $sessionUser);
    $hasDeletePermission = (bool)(ccrm_perm_module($perms, 'tasks')['delete'] ?? false);

    // Legacy tasks predate created_by. Preserve their previous behavior by allowing
    // an assignee to delete them; new tasks use the immutable creator field.
    $isLegacyAssignee = false;
    if (empty($task['created_by'])) {
        [$meSql, $meParams] = ccrm_task_person_sql($pdo, '`user_id`', '`user_name`', (string)$sessionUser['id'], (string)$task['session_user_name']);
        $assigneeStmt = $pdo->prepare("SELECT COUNT(*) FROM `task_assignees` WHERE `task_id` = ? AND {$meSql}");
        $assigneeStmt->execute(array_merge([$taskId], $meParams));
        $isLegacyAssignee = (int)$assigneeStmt->fetchColumn() > 0;
    }
    if (!$isAdmin && !$hasDeletePermission && !$isCreator && !$isLegacyAssignee) {
        return ccrm_delete_result(false, 403, 'You do not have permission to delete this task.');
    }

    // The delete permission reaches only tasks the caller can see: without
    // tasks.view_all that is their own, created and assigned ones, so an id guessed
    // from elsewhere is refused instead of deleted.
    if (!$isAdmin) {
        $readScope = ccrm_read_scope($pdo, $sessionUser);
        if (!ccrm_can($readScope, 'tasks.view_all') && !isset(ccrm_visible_task_ids($pdo, $readScope, [$taskId])[$taskId])) {
            return ccrm_delete_result(false, 403, 'You do not have permission to delete this task.');
        }
    }

    $owns = !$pdo->inTransaction();
    try {
        if ($owns) $pdo->beginTransaction();
        $tomb = ccrm_deleted_snapshot($pdo, 'tasks', $taskId);
        $deleteStmt = $pdo->prepare("DELETE FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks());
        $deleteStmt->execute([$taskId]);
        if ($deleteStmt->rowCount() !== 1) {
            if ($owns) $pdo->rollBack();
            return ccrm_delete_result(false, 409, 'Task changed before it could be deleted.');
        }
        ccrm_audit_log($pdo, $sessionUser, 'tasks.delete', $auditPrefix . $taskId . ': ' . (string)$task['title']);
        // Tombstone for "what was deleted since X" (MCP list_deleted_records); fail-soft.
        ccrm_record_deleted($pdo, 'tasks', $taskId, $tomb, (string)$task['session_user_name'], (string)$sessionUser['id']);
        ccrm_delete_task_activities($pdo, [$taskId]);
        ccrm_delete_task_files($pdo, $taskId);
        // Detach child subtasks & clean up chain/spec links referencing the deleted task.
        try {
            $pdo->prepare("UPDATE `tasks` SET `parent_task_id` = NULL WHERE `parent_task_id` = ? AND " . ccrm_sql_real_tasks())->execute([$taskId]);
            if (ccrm_table_exists($pdo, 'task_dependencies')) {
                $pdo->prepare("DELETE FROM `task_dependencies` WHERE `task_id` = ? OR `prerequisite_task_id` = ?")->execute([$taskId, $taskId]);
            }
            if (ccrm_table_exists($pdo, 'task_chain_rule_prerequisites')) {
                $pdo->prepare("DELETE FROM `task_chain_rule_prerequisites` WHERE `prerequisite_task_id` = ?")->execute([$taskId]);
            }
            if (ccrm_table_exists($pdo, 'task_chain_rules')) {
                $pdo->prepare("DELETE FROM `task_chain_rules` WHERE `trigger_task_id` = ? AND `fired_at` IS NULL")->execute([$taskId]);
            }
            if (ccrm_table_exists($pdo, 'dev_spec_links')) {
                $pdo->prepare("DELETE FROM `dev_spec_links` WHERE `entity_type` = 'task' AND `entity_id` = ?")->execute([$taskId]);
            }
        } catch (\Throwable $e) {
            error_log('[ccrm delete_task] chain/spec cleanup skipped: ' . $e->getMessage());
        }
        if ($owns) $pdo->commit();
        return ccrm_delete_result(true, 200, 'Task deleted.', ['id' => $taskId, 'title' => (string)$task['title']]);
    } catch (\Throwable $e) {
        if ($owns && $pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

/**
 * Delete projects by id. Their tasks stay on the Tasks board; only the link to the project that
 * no longer exists goes. Callers have already applied the breaker, visibility and permission.
 */
function ccrm_delete_project_rows(\PDO $pdo, array $projectIds): void {
    if (!$projectIds) return;
    $delProj = $pdo->prepare("DELETE FROM `projects` WHERE `id` = ?");
    $unlinkProjTasks = $pdo->prepare("UPDATE `tasks` SET `related_project_id` = NULL WHERE `related_project_id` = ?"); /* recurring-template: unlinking deleted project from all tasks and templates */
    foreach ($projectIds as $pid) {
        $tomb = ccrm_deleted_snapshot($pdo, 'projects', (string)$pid);
        $delProj->execute([$pid]);
        if ($tomb !== null && $delProj->rowCount() > 0) ccrm_record_deleted($pdo, 'projects', (string)$pid, $tomb);
        $unlinkProjTasks->execute([$pid]);
    }
}

/**
 * Delete tickets by id with their messages, task links and logged time. The mass-delete breaker
 * runs first, so a refused delete keeps the ticket's messages too (they used to go regardless).
 */
function ccrm_delete_ticket_rows(\PDO $pdo, array $ticketIds, bool $explicit): void {
    $ticketIds = ccrm_filter_mass_delete($pdo, 'tickets', array_values($ticketIds), false, $explicit);
    if (!$ticketIds) return;
    ccrm_deleted_snapshot_stash($pdo, 'tickets', $ticketIds); // the recycle bin keeps the messages, links and time deleted below
    $delPh = implode(',', array_fill(0, count($ticketIds), '?'));
    $delVals = array_values($ticketIds);
    $pdo->prepare("DELETE FROM `ticket_messages` WHERE `ticket_id` IN ($delPh)")->execute($delVals);
    $pdo->prepare("DELETE FROM `ticket_task_links` WHERE `ticket_id` IN ($delPh)" /* rv-exempt: the tickets themselves are deleted */)->execute($delVals);
    $pdo->prepare("DELETE FROM `ticket_time_entries` WHERE `ticket_id` IN ($delPh)")->execute($delVals);
    ccrm_delete_omitted($pdo, 'tickets', $ticketIds, null, [], false, $explicit);
}

/**
 * A task's assignee names with the owner first. The app treats the first assignee as the task's main
 * person (the Assignee picker), while task_assignees comes back in key order, so without this a
 * co-assignee whose name sorts first showed up as the main person. An owner not on the list changes nothing.
 */
function ccrm_task_assignees_owner_first(array $names, $owner): array {
    $o = mb_strtolower(trim((string)$owner));
    if ($o === '') return array_values($names);
    $first = []; $rest = [];
    foreach ($names as $n) {
        if (!$first && mb_strtolower(trim((string)$n)) === $o) $first[] = $n; else $rest[] = $n;
    }
    return array_merge($first, $rest);
}

/**
 * Take people off a task (task_assignees), as unticking them in the task editor does. Removing the
 * owner works like picking "Unassigned" in the app: the next remaining assignee (in the order the
 * app lists them) becomes the owner, and with nobody left the task is unassigned (owner ''). Returns
 * the names actually removed. The caller has checked edit rights and that the task is visible.
 * $userIds (index-aligned with $userNames, optional) are the users' ids; a person is removed by id,
 * so a name a renamed user used to carry still finds him.
 */
function ccrm_remove_task_assignees(\PDO $pdo, string $taskId, array $userNames, array $userIds = []): array {
    $own = $pdo->prepare("SELECT `owner`" . (ccrm_task_people_ready($pdo) ? ", `owner_id`" : "") . " FROM tasks WHERE id = ?"); /* recurring-template: by-id read of a task the caller already resolved */
    $own->execute([$taskId]);
    $ownRow = $own->fetch(\PDO::FETCH_ASSOC) ?: [];
    $ownerName = trim((string)($ownRow['owner'] ?? ''));
    $ownerId = ccrm_user_ref_id_or_resolve($pdo, $ownRow['owner_id'] ?? null, $ownerName);
    $stored = ccrm_task_assignee_rows($pdo, [$taskId])[$taskId] ?? [];
    $del = $pdo->prepare("DELETE FROM task_assignees WHERE task_id = ? AND user_name = ?");
    $removed = [];
    $ownerRemoved = false;
    $useIds = count($userIds) === count($userNames);
    foreach (array_values($userNames) as $i => $n) {
        $uid = ccrm_task_people_resolve_list($pdo, [$n], $useIds ? [$userIds[$i] ?? null] : [], $stored)[0]['id'] ?? null;
        $hit = false;
        foreach ($stored as $row) {
            $rowId = ccrm_user_ref_id_or_resolve($pdo, $row['id'], $row['name']);
            // By id when this person has one; by the stored name only for one that resolves to nobody.
            if (!(($uid !== null && $rowId === $uid) || ($uid === null && $rowId === null && ccrm_user_ref_norm($row['name']) === ccrm_user_ref_norm((string)$n)))) continue; // unresolved: as loose as the old SQL match
            $del->execute([$taskId, $row['name']]);
            if ($del->rowCount() > 0) $hit = true;
        }
        if ($hit) $removed[] = $n;
        if ($ownerName !== '' && ($uid !== null && $ownerId !== null ? $uid === $ownerId : (ccrm_user_ref_norm($ownerName) === ccrm_user_ref_norm((string)$n)))) $ownerRemoved = true;
    }
    if ($ownerRemoved) ccrm_task_promote_next_owner($pdo, $taskId);
    // Assignees are not a column of tasks, so mark the task as changed by hand.
    if ($removed || $ownerRemoved) $pdo->prepare("UPDATE tasks SET updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?")->execute([$taskId]); /* recurring-template: by-id touch, any task kind */
    return $removed;
}

/**
 * Leave a task without its owner, as picking "Unassigned" in the app's Assignee field does: the owner
 * comes off task_assignees and the next remaining assignee becomes the owner, or '' when nobody is left.
 * Returns the new owner ('' = unassigned).
 */
function ccrm_task_unassign_owner(\PDO $pdo, string $taskId): string {
    $own = $pdo->prepare("SELECT `owner`" . (ccrm_task_people_ready($pdo) ? ", `owner_id`" : "") . " FROM tasks WHERE id = ?"); /* recurring-template: by-id read of a task the caller already resolved */
    $own->execute([$taskId]);
    $ownRow = $own->fetch(\PDO::FETCH_ASSOC) ?: [];
    $owner = trim((string)($ownRow['owner'] ?? ''));
    if ($owner !== '') {
        $ownerId = ccrm_user_ref_id_or_resolve($pdo, $ownRow['owner_id'] ?? null, $owner);
        foreach (ccrm_task_assignee_rows($pdo, [$taskId])[$taskId] ?? [] as $row) {
            $rowId = ccrm_user_ref_id_or_resolve($pdo, $row['id'], $row['name']);
            if (($ownerId !== null && $rowId === $ownerId) || ($ownerId === null && $rowId === null && $row['name'] === $owner)) {
                $pdo->prepare("DELETE FROM task_assignees WHERE task_id = ? AND user_name = ?")->execute([$taskId, $row['name']]);
            }
        }
    }
    return ccrm_task_promote_next_owner($pdo, $taskId);
}

/** Owner := the first remaining assignee in key order (the app's order after the owner), or '' when none is left. */
function ccrm_task_promote_next_owner(\PDO $pdo, string $taskId): string {
    $next = $pdo->prepare("SELECT user_name" . (ccrm_task_people_ready($pdo) ? ", user_id" : ", NULL AS user_id") . " FROM task_assignees WHERE task_id = ? ORDER BY user_name LIMIT 1");
    $next->execute([$taskId]);
    $nextRow = $next->fetch(\PDO::FETCH_ASSOC) ?: null;
    $nextId = $nextRow ? ccrm_user_ref_id_or_resolve($pdo, $nextRow['user_id'] ?? null, (string)$nextRow['user_name']) : null;
    $newOwner = $nextRow ? ccrm_user_ref_label($pdo, $nextId, (string)$nextRow['user_name']) : '';
    $pdo->prepare("UPDATE tasks SET owner = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?")->execute([$newOwner, $taskId]); /* recurring-template: by-id write, any task kind */
    ccrm_task_people_stamp($pdo, $taskId, ['owner' => $newOwner], ['owner' => $nextId]);
    return $newOwner;
}

/** Take tags off a task (task_tags). The tag itself stays in the tag list. Returns those removed. */
function ccrm_remove_task_tags(\PDO $pdo, string $taskId, array $tagNames): array {
    $del = $pdo->prepare("DELETE FROM task_tags WHERE task_id = ? AND LOWER(tag_name) = LOWER(?)");
    $removed = [];
    foreach ($tagNames as $t) {
        $name = ltrim(trim((string)$t), '#');
        if ($name === '') continue;
        $del->execute([$taskId, $name]);
        if ($del->rowCount() > 0) $removed[] = $name;
    }
    if ($removed) $pdo->prepare("UPDATE tasks SET updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?")->execute([$taskId]); /* recurring-template: by-id touch, any task kind */
    return $removed;
}

/**
 * Delete one row of a custom registry (unified entries; table ue_<registry id>) as the app's sync
 * does: the `unified_entries` delete permission, hard delete behind the mass-delete guard. A folder
 * that still holds rows is refused (the app deletes its children in the browser first).
 */
function ccrm_delete_unified_entry_row_for_user(\PDO $pdo, array $sessionUser, string $registryId, string $rowId, string $auditPrefix = '', bool $app = false): array {
    if (!ccrm_user_may_delete($pdo, $sessionUser, 'unified_entries')) {
        return ccrm_delete_result(false, 403, 'Your role may not delete records of unified_entries (needs the unified_entries.delete permission).');
    }
    $reg = $pdo->prepare("SELECT id, name FROM unified_entries WHERE id = ? LIMIT 1");
    $reg->execute([$registryId]);
    $registry = $reg->fetch(\PDO::FETCH_ASSOC);
    if (!$registry) return ccrm_delete_result(false, 404, "Custom registry not found: {$registryId}");
    $table = 'ue_' . preg_replace('/[^a-z0-9_]/', '', strtolower($registryId));
    if (!ccrm_table_exists($pdo, $table)) return ccrm_delete_result(false, 404, "Row not found: {$rowId}");
    $st = $pdo->prepare("SELECT * FROM `{$table}` WHERE `id` = ? LIMIT 1");
    $st->execute([$rowId]);
    $row = $st->fetch(\PDO::FETCH_ASSOC);
    if (!$row) return ccrm_delete_result(false, 404, "Row not found: {$rowId}");
    // The app's own delete takes a folder with its rows (the table's foreign key cascades), as sync.php did.
    if (!$app && ccrm_column_exists($pdo, $table, 'parent_id')) {
        $c = $pdo->prepare("SELECT COUNT(*) FROM `{$table}` WHERE `parent_id` = ?");
        $c->execute([$rowId]);
        if ((int)$c->fetchColumn() > 0) return ccrm_delete_result(false, 409, "{$rowId} is a folder that still holds rows: delete or move those first.");
    }
    $owns = !$pdo->inTransaction();
    try {
        if ($owns) $pdo->beginTransaction();
        ccrm_delete_omitted($pdo, $table, [$rowId], null, [], false, true);
        $chk = $pdo->prepare("SELECT 1 FROM `{$table}` WHERE `id` = ?");
        $chk->execute([$rowId]);
        if ($chk->fetchColumn()) {
            if ($owns) $pdo->rollBack();
            return ccrm_delete_result(false, 409, 'Row could not be deleted (the safety guard kept it).');
        }
        $name = (string)($row['title'] ?? $rowId);
        ccrm_audit_log($pdo, $sessionUser, 'unified_entries.delete', $auditPrefix . $registry['name'] . ' / ' . $rowId . ': ' . $name);
        if ($owns) $pdo->commit();
        return ccrm_delete_result(true, 200, 'Row deleted.', ['id' => $rowId, 'name' => $name]);
    } catch (\Throwable $e) {
        if ($owns && $pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

/**
 * The entities ccrm_delete_record_for_user() deletes, each with:
 *   table   the table (all have an `id` column)
 *   module  the module whose `<module>.delete` toggle the user needs (and edit on it)
 *   view    extra keys the user must be able to view (sub-permissions)
 *   label   a word for messages
 *   tree    the table has parent_id: a record with sub-records is refused
 *   refs    [table, column, what] that point here without a foreign key: a record still in use is
 *           refused. The app clears or cascades these in the browser before it syncs the delete;
 *           here the user is told to move or delete them first, so nothing is left dangling.
 */
function ccrm_record_delete_entities(): array {
    return [
        'lead' => ['table' => 'leads', 'module' => 'leads', 'label' => 'lead'],
        'client' => ['table' => 'leads', 'module' => 'clients', 'label' => 'client'],
        'project' => ['table' => 'projects', 'module' => 'projects', 'label' => 'project'],
        'meeting' => ['table' => 'meeting_notes', 'module' => 'meetings', 'label' => 'meeting note'],
        'ticket' => ['table' => 'tickets', 'module' => 'tickets', 'label' => 'ticket'],
        'support_contract' => ['table' => 'support_contracts', 'module' => 'tickets', 'label' => 'support contract'],
        'financial_movement' => ['table' => 'financial_records', 'module' => 'financial', 'label' => 'financial movement'],
        'vacation' => ['table' => 'employee_vacations', 'module' => 'employees', 'view' => ['employees.vacations'], 'label' => 'leave entry'],
        'inventory_item' => ['table' => 'warehouse_items', 'module' => 'warehouse', 'label' => 'inventory item'],
        'supplier' => ['table' => 'suppliers', 'module' => 'warehouse', 'label' => 'supplier'],
        'warehouse' => ['table' => 'warehouses', 'module' => 'warehouse', 'label' => 'warehouse'],
        'client_contact' => ['table' => 'client_contacts', 'module' => 'clients', 'label' => 'contact'],
        'financial_category' => ['table' => 'financial_categories', 'module' => 'financial', 'label' => 'financial category', 'tree' => true,
            'refs' => [['financial_records', 'category_id', 'financial movements']]],
        'client_category' => ['table' => 'client_categories', 'module' => 'clients', 'label' => 'client category', 'tree' => true,
            'refs' => [['leads', 'client_category_id', 'clients']]],
        'offer_category' => ['table' => 'offer_categories', 'module' => 'invoices', 'label' => 'offer category', 'tree' => true,
            'refs' => [['invoices_offers', 'category_id', 'offers']]],
        // The home dashboard is gated by `dashboard`, every other one by `dashboard.custom` (sync.php).
        'custom_dashboard' => ['table' => 'custom_dashboards', 'module' => 'dashboard.custom', 'label' => 'dashboard'],
        // Issued documents point at their template; those are never touched (docs/MCP-DELETES.md).
        'offer_template' => ['table' => 'ai_custom_templates', 'module' => 'general_config', 'label' => 'document template',
            'refs' => [['invoices_offers', 'custom_template_id', 'invoices or offers']]],
    ];
}

/**
 * Delete one record of a registered entity for $sessionUser, with the same permission,
 * visibility and side effects as the app's sync delete of that entity.
 */
function ccrm_delete_record_for_user(\PDO $pdo, array $sessionUser, string $entity, string $id, string $auditPrefix = '', array $opts = []): array {
    // $opts (api/record_delete_app_lib.php, the app's own delete endpoint):
    //   entities  the registry to read instead of ccrm_record_delete_entities()
    //   app       the app's rules instead of the MCP connector's: a record still in use, a category with
    //             sub-categories and the ledger rows of an invoice or payout are deleted like sync.php
    //             always did (the browser re-files or removes what points at them), not refused
    $defs = $opts['entities'] ?? ccrm_record_delete_entities();
    $app = !empty($opts['app']);
    $def = $defs[$entity] ?? null;
    if ($def === null) return ccrm_delete_result(false, 400, "Unknown entity '{$entity}'.");
    $id = trim($id);
    if ($id === '' || strlen($id) > 100) return ccrm_delete_result(false, 400, 'A valid id is required.');
    $label = $def['label'];
    if ($entity === 'custom_dashboard' && defined('CCRM_HOME_DASHBOARD_ID') && $id === CCRM_HOME_DASHBOARD_ID) $def['module'] = 'dashboard';

    if (!ccrm_user_may_delete($pdo, $sessionUser, $def['module'])) {
        return ccrm_delete_result(false, 403, "Your role may not delete records of {$def['module']} (needs the {$def['module']}.delete permission).");
    }
    $isAdmin = ccrm_is_admin($sessionUser);
    if (!$isAdmin && !empty($def['view'])) {
        $perms = ccrm_user_permissions($pdo, $sessionUser);
        foreach ($def['view'] as $k) {
            if (!ccrm_perm_can($perms, $k)) return ccrm_delete_result(false, 403, "Your role needs view access to {$k}.");
        }
    }

    $table = $def['table'];
    $rowStmt = $pdo->prepare("SELECT * FROM `{$table}` WHERE `id` = ? LIMIT 1");
    $rowStmt->execute([$id]);
    $row = $rowStmt->fetch(\PDO::FETCH_ASSOC);
    if (!$row) return ccrm_delete_result(false, 404, ucfirst($label) . " not found: {$id}");

    $scope = $isAdmin ? null : ccrm_read_scope($pdo, $sessionUser);
    $hidden = ccrm_delete_result(false, 404, ucfirst($label) . " not found: {$id}");
    switch ($entity) {
        case 'lead':
        case 'client':
            // Clients and leads are one table; the app's classifier (client-* id or adjustment > 0)
            // decides which permission applies. client_type is person/company, not lead/client.
            $isClientRow = ccrm_is_client_record($row);
            if ($isClientRow !== ($entity === 'client')) {
                return ccrm_delete_result(false, 400, $isClientRow
                    ? "{$id} is a client record: use delete_client."
                    : "{$id} is a lead, not a client: use delete_lead.");
            }
            if ($scope !== null && !ccrm_lead_row_visible($row, $scope)) return $hidden;
            break;
        case 'project':
            if ($scope !== null && !ccrm_can($scope, 'projects.view_all')
                && !isset(ccrm_visible_project_ids($pdo, $scope, [$id])[$id])) return $hidden;
            break;
        case 'ticket':
            if ($scope !== null && !ccrm_can($scope, 'tickets.view_all')
                && !isset(ccrm_visible_ticket_ids($pdo, $scope, [$id])[$id])) return $hidden;
            break;
        case 'financial_movement':
            // Ledger rows that belong to an invoice or a salary payout are removed with that
            // document, never on their own (docs/MCP-DELETES.md, "never").
            if (!$app && (str_starts_with($id, 'fr-inv-') || str_starts_with($id, 'fr-sal-') || ($row['subtype'] ?? '') === 'salary')) {
                return ccrm_delete_result(false, 409, 'This movement belongs to an invoice or a salary payout and cannot be deleted on its own.');
            }
            break;
        case 'client_contact':
            // A company's contact person is seen through the company record.
            $parentId = (string)($row['company_client_id'] ?? '');
            if ($scope !== null && $parentId !== '') {
                $p = $pdo->prepare("SELECT * FROM `leads` WHERE `id` = ? LIMIT 1");
                $p->execute([$parentId]);
                $parent = $p->fetch(\PDO::FETCH_ASSOC);
                if ($parent && !ccrm_lead_row_visible($parent, $scope)) return $hidden;
            }
            break;
    }
    if (!empty($def['tree']) && !$app) {
        $c = $pdo->prepare("SELECT COUNT(*) FROM `{$table}` WHERE `parent_id` = ?");
        $c->execute([$id]);
        if ((int)$c->fetchColumn() > 0) {
            return ccrm_delete_result(false, 409, ucfirst($label) . " {$id} has sub-categories: delete or move those first.");
        }
    }
    foreach ($app ? [] : ($def['refs'] ?? []) as [$refTable, $refCol, $what]) {
        if (!ccrm_table_exists($pdo, $refTable) || !ccrm_column_exists($pdo, $refTable, $refCol)) continue;
        $c = $pdo->prepare("SELECT COUNT(*) FROM `{$refTable}` WHERE `{$refCol}` = ?");
        $c->execute([$id]);
        $n = (int)$c->fetchColumn();
        if ($n > 0) return ccrm_delete_result(false, 409, ucfirst($label) . " {$id} is still used by {$n} {$what}: move them to another one first.");
    }

    $owns = !$pdo->inTransaction();
    try {
        if ($owns) $pdo->beginTransaction();
        switch ($entity) {
            case 'project':
                ccrm_delete_project_rows($pdo, ccrm_filter_mass_delete($pdo, 'projects', [$id], false, true));
                break;
            case 'ticket':
                ccrm_delete_ticket_rows($pdo, [$id], true);
                break;
            case 'inventory_item':
                // The price table cascades from the item; this covers a table created without that key.
                ccrm_delete_item_prices($pdo, [$id]);
                ccrm_delete_omitted($pdo, $table, [$id], null, [], false, true);
                break;
            default:
                ccrm_delete_omitted($pdo, $table, [$id], null, [], false, true);
        }
        $chk = $pdo->prepare("SELECT 1 FROM `{$table}` WHERE `id` = ?");
        $chk->execute([$id]);
        if ($chk->fetchColumn()) {
            if ($owns) $pdo->rollBack();
            return ccrm_delete_result(false, 409, ucfirst($label) . ' could not be deleted (the safety guard kept it).');
        }
        $name = (string)($row['name'] ?? $row['title'] ?? $row['subject'] ?? $id);
        ccrm_audit_log($pdo, $sessionUser, $table . '.delete', $auditPrefix . $id . ': ' . $name);
        if ($owns) $pdo->commit();
        return ccrm_delete_result(true, 200, ucfirst($label) . ' deleted.', ['id' => $id, 'name' => $name]);
    } catch (\Throwable $e) {
        if ($owns && $pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}
