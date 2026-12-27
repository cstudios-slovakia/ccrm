<?php
/**
 * The app's own record delete (docs/SYNC-SAFETY.md, phase 4): what api/record_delete.php runs.
 *
 * Until phase 4 the browser deleted by omission: a record missing from a save counted as deleted.
 * Now a deletion is a request of its own, naming the ids, checked per record for the signed-in
 * user. This file holds the registry of what the app may delete and the semantics sync.php had
 * for each collection (same permission, same visibility, same cascades, same tombstone and
 * snapshot, same extra clean-up), on top of the shared functions of record_delete_lib.php.
 *
 * It is separate from ccrm_record_delete_entities() on purpose: that registry is what the AI
 * connector may delete (docs/MCP-DELETES.md lists what it never may: employees, payroll, orders,
 * users...), and the connector's output must not change. The app deletes more, and with its own
 * rules where the two differ (a category still in use, the ledger rows of an invoice): `app` mode of
 * ccrm_delete_record_for_user().
 *
 * Where the sync.php rule was a table of module keys, the keys are the same here:
 *   delete permission  `<module>.delete` (which already needs edit on the module), Admin always
 *   view toggles       employees.salaries / employees.vacations for payroll and leave rows
 *   visibility         a lead, project, ticket or contact the user cannot see is "not found"
 */

require_once __DIR__ . '/record_delete_lib.php';
require_once __DIR__ . '/record_versions.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/employee_files.php';
require_once __DIR__ . '/record_delete_tasks_lib.php'; // recurring task templates

/** Most items one request may name. A bulk delete in the UI is one request; the client splits above this. */
if (!defined('CCRM_RECORD_DELETE_MAX_ITEMS')) define('CCRM_RECORD_DELETE_MAX_ITEMS', 500);

/**
 * Everything api/record_delete.php may delete: the shared registry plus the collections only the
 * app deletes. Entity names are the client's (`src/utils/recordDeleteApi.ts` maps collections to them).
 * `special` entities have a handler below instead of the generic delete.
 */
function ccrm_app_delete_entities(): array {
    $defs = ccrm_record_delete_entities();
    $defs['project_type'] = ['table' => 'project_types', 'module' => 'general_config', 'label' => 'project type', 'special' => true];
    $defs['warehouse_batch'] = ['table' => 'warehouse_batches', 'module' => 'warehouse', 'label' => 'batch'];
    $defs['warehouse_movement'] = ['table' => 'warehouse_movements', 'module' => 'warehouse', 'label' => 'stock movement'];
    $defs['invoice_offer'] = ['table' => 'invoices_offers', 'module' => 'invoices', 'label' => 'document'];
    $defs['employee'] = ['table' => 'employees', 'module' => 'employees', 'label' => 'employee', 'special' => true];
    $defs['employee_salary'] = ['table' => 'employee_salaries', 'module' => 'employees', 'view' => ['employees.salaries'], 'label' => 'salary record'];
    $defs['order'] = ['table' => 'orders', 'module' => 'orders', 'label' => 'order'];
    $defs['user'] = ['table' => 'users', 'module' => '', 'label' => 'user', 'special' => true];
    $defs['recurring_task'] = ['table' => 'tasks', 'module' => 'tasks', 'label' => 'recurring task', 'special' => true];
    $defs['unified_entry_row'] = ['table' => '', 'module' => 'unified_entries', 'label' => 'row', 'special' => true];
    return $defs;
}

/** A user the app may remove: an administrator removes other people's accounts, never their own. */
function ccrm_app_delete_user(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix): array {
    if (!ccrm_is_admin($sessionUser)) return ccrm_delete_result(false, 403, 'Only an administrator may remove accounts.', ['code' => 'admin_only']);
    if ($id === (string)$sessionUser['id']) return ccrm_delete_result(false, 409, 'You cannot remove your own account.', ['code' => 'own_account']);
    $st = $pdo->prepare("SELECT `name` FROM `users` WHERE `id` = ? LIMIT 1");
    $st->execute([$id]);
    $name = $st->fetchColumn();
    if ($name === false) return ccrm_delete_result(false, 404, "User not found: {$id}");
    // The session user is skipped inside as well, and the recycle bin snapshot is taken there.
    $removed = ccrm_delete_omitted($pdo, 'users', [$id], null, [(string)$sessionUser['id']], true, true);
    if (!$removed) return ccrm_delete_result(false, 409, 'The account could not be removed.');
    // Clean up only after the account really went: its passkeys and remembered logins.
    try {
        $pdo->prepare("DELETE FROM `user_passkeys` WHERE `user_id` = ?")->execute([$id]);
    } catch (\Throwable $e) { /* ignore if table missing */ }
    ccrm_remember_revoke_user($pdo, $id);
    ccrm_audit_log($pdo, $sessionUser, 'user.delete', $auditPrefix . 'Removed users: ' . $id);
    return ccrm_delete_result(true, 200, 'User deleted.', ['id' => $id, 'name' => (string)$name]);
}

/**
 * A project type is a template: one that projects still use is refused, one that is free goes and
 * its dynamic data, timeline and Gantt tables are dropped after the commit ('post').
 */
function ccrm_app_delete_project_type(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix): array {
    if (!ccrm_user_may_delete($pdo, $sessionUser, 'general_config')) {
        return ccrm_delete_result(false, 403, 'Your role may not delete records of general_config (needs the general_config.delete permission).');
    }
    $st = $pdo->prepare("SELECT `name` FROM `project_types` WHERE `id` = ? LIMIT 1");
    $st->execute([$id]);
    $name = $st->fetchColumn();
    if ($name === false) return ccrm_delete_result(false, 404, "Project type not found: {$id}");
    $use = $pdo->prepare("SELECT 1 FROM `projects` WHERE `project_type_id` = ? LIMIT 1");
    $use->execute([$id]);
    $used = $use->fetchColumn() !== false;
    $use->closeCursor();
    if ($used) return ccrm_delete_result(false, 409, "Project type {$id} still has projects: move them to another type or delete them first.");
    $pdo->prepare("DELETE FROM `project_types` WHERE `id` = ?")->execute([$id]);
    ccrm_bump_data_version($pdo);
    $safe = preg_replace('/[^a-z0-9_]/', '', strtolower($id));
    ccrm_audit_log($pdo, $sessionUser, 'project_types.delete', $auditPrefix . $id . ': ' . (string)$name);
    return ccrm_delete_result(true, 200, 'Project type deleted.', ['id' => $id, 'name' => (string)$name,
        'post' => ['drop_tables' => ["proj_data_{$safe}", "proj_timeline_{$safe}", "proj_gantt_{$safe}"]]]);
}

/** An employee row; its private documents are unlinked after the commit when nothing else references them. */
function ccrm_app_delete_employee(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix): array {
    $st = $pdo->prepare("SELECT `files_json` FROM `employees` WHERE `id` = ? LIMIT 1");
    $st->execute([$id]);
    $files = $st->fetchColumn();
    $keys = [];
    foreach ((array)json_decode((string)($files ?: ''), true) as $df) {
        $k = is_array($df) ? ccrm_employee_file_key($df) : null;
        if ($k !== null) $keys[] = $k;
    }
    $r = ccrm_delete_record_for_user($pdo, $sessionUser, 'employee', $id, $auditPrefix, ['entities' => ccrm_app_delete_entities(), 'app' => true]);
    if ($r['ok'] && $keys) $r['post'] = ['employee_files' => $keys];
    return $r;
}

/**
 * Delete one record on behalf of the signed-in user, the way sync.php did for its collection.
 * $registryId names the registry of a `unified_entry_row`. Never throws for a refusal: the result is
 * ['ok','status','message'] like every function of record_delete_lib.php, 404 meaning "not there".
 */
function ccrm_app_delete_one(\PDO $pdo, array $sessionUser, string $entity, string $id, string $registryId = '', bool $onlyIfUnsettled = false): array {
    $defs = ccrm_app_delete_entities();
    if (!isset($defs[$entity])) return ccrm_delete_result(false, 400, "Unknown entity '{$entity}'.");
    $id = trim($id);
    if ($id === '' || strlen($id) > 100) return ccrm_delete_result(false, 400, 'A valid id is required.');
    $prefix = '';
    // A ledger entry the tab judged unsettled from its own copy (an invoice that was cancelled, rejected or retyped):
    // one that took money meanwhile is kept, and the answer says so (`kept`), distinct from a refusal.
    if ($onlyIfUnsettled && $entity === 'financial_movement' && ccrm_app_movement_settled($pdo, $id)) {
        return ccrm_delete_result(false, 409, 'Money is recorded against this ledger entry, so it was kept.', ['kept' => true, 'code' => 'settled']);
    }
    switch ($entity) {
        case 'user': return ccrm_app_delete_user($pdo, $sessionUser, $id, $prefix);
        case 'project_type': return ccrm_app_delete_project_type($pdo, $sessionUser, $id, $prefix);
        case 'employee': return ccrm_app_delete_employee($pdo, $sessionUser, $id, $prefix);
        case 'recurring_task': return ccrm_delete_recurring_task_for_user($pdo, $sessionUser, $id, $prefix);
        case 'unified_entry_row': return ccrm_delete_unified_entry_row_for_user($pdo, $sessionUser, $registryId, $id, $prefix, true);
        case 'lead':
        case 'client':
            // Clients and leads are one table and the classifier decides the permission, as sync.php did.
            $st = $pdo->prepare("SELECT * FROM `leads` WHERE `id` = ? LIMIT 1");
            $st->execute([$id]);
            $row = $st->fetch(\PDO::FETCH_ASSOC);
            if (!$row) return ccrm_delete_result(false, 404, "Lead not found: {$id}");
            $entity = ccrm_is_client_record($row) ? 'client' : 'lead';
            break;
    }
    $result = ccrm_delete_record_for_user($pdo, $sessionUser, $entity, $id, $prefix, ['entities' => $defs, 'app' => true]);
    if ($result['ok'] && $entity === 'invoice_offer') ccrm_app_delete_invoice_movement($pdo, $id);
    return $result;
}

/**
 * The finance movement an invoice owns (`fr-inv-<invoice id>`, src/utils/invoiceFinanceBridge.ts) goes with the
 * invoice, unless money was already recorded against it (then it stays, as the app keeps it). The app used to
 * drop it from its copy and a save deleted it by omission; with deletions as requests of their own it would stay
 * behind as pending income of a document that no longer exists. Same snapshot and tombstone as any delete.
 */
function ccrm_app_delete_invoice_movement(\PDO $pdo, string $invoiceId): void {
    $movementId = 'fr-inv-' . $invoiceId;
    if (ccrm_app_movement_settled($pdo, $movementId) !== false) return; // settled, or not there
    ccrm_delete_omitted($pdo, 'financial_records', [$movementId], null, [], false, true);
}

/** Whether money is recorded against a ledger entry (paid, partly paid, or an amount received); null when it does not exist. */
function ccrm_app_movement_settled(\PDO $pdo, string $movementId): ?bool {
    $st = $pdo->prepare("SELECT `status`, `amount_real` FROM `financial_records` WHERE `id` = ? LIMIT 1");
    $st->execute([$movementId]);
    $row = $st->fetch(\PDO::FETCH_ASSOC);
    $st->closeCursor();
    if (!$row) return null;
    return in_array((string)$row['status'], ['paid', 'partially_paid'], true) || (float)$row['amount_real'] > 0;
}

/** The code the client translates (src/utils/undoMessages.ts) for a refused or failed delete. */
function ccrm_app_delete_code(array $result): string {
    if (in_array($result['code'] ?? null, ['admin_only', 'own_account'], true)) return $result['code'];
    switch ((int)($result['status'] ?? 0)) {
        case 400: return 'invalid';
        case 403: return 'forbidden';
        case 404: return 'not_found';
        case 409: return 'in_use';
        default: return 'refused';
    }
}

/** Runs what a delete must do after its transaction committed: DDL and file clean-up. Fail-soft. */
function ccrm_app_delete_after_commit(\PDO $pdo, array $post): void {
    $tables = $post['drop_tables'] ?? [];
    if ($tables) {
        $rag = null;
        try {
            if (!is_file(dirname(__DIR__) . '/config.php')) throw new \RuntimeException('no config');
            require_once __DIR__ . '/agent_utils.php';
            $rag = get_rag_db_connection(ccrm_load_integrations_config($pdo));
        } catch (\Throwable $e) { /* no second database */ }
        foreach ($tables as $t) {
            // A project type's tables, named from a validated id: nothing else is ever dropped here.
            if (!preg_match('/^proj_(data|timeline|gantt)_[a-z0-9_]+$/', $t)) continue;
            try { $pdo->exec("DROP TABLE IF EXISTS `{$t}`"); } catch (\Throwable $e) { error_log('[ccrm record_delete] could not drop `' . $t . '`: ' . $e->getMessage()); }
            if ($rag) { try { $rag->exec("DROP TABLE IF EXISTS `{$t}`"); } catch (\Throwable $e) {} }
        }
    }
    if (!empty($post['employee_files'])) {
        try { ccrm_employee_private_gc($pdo, array_values($post['employee_files'])); } catch (\Throwable $e) { error_log('[ccrm record_delete] ' . $e->getMessage()); }
    }
}

/**
 * Delete the named records in ONE transaction, each inside its own savepoint, so one refusal or one
 * database error (a row still referenced) never stops the others. No threshold applies: every id is
 * a deletion the person asked for. Returns ['results' => [...], 'deleted' => n, 'post' => [...]];
 * results hold, per item and in order: entity, id, status (deleted | not_found | refused | kept), message.
 * The caller commits nothing: this opens and commits the transaction, and runs `post` itself after.
 *
 * @param array<int,array{entity?:mixed,id?:mixed,registry?:mixed}> $items
 */
function ccrm_app_delete_items(\PDO $pdo, array $sessionUser, array $items): array {
    ccrm_delete_explicit_mode(true);
    $GLOBALS['sessionUser'] = $sessionUser;
    // The signed-in user as ccrm_require_auth() returns it can lack the display name; the tombstones
    // (recycle bin) record who deleted, so look it up (sync.php did the same for its own deletes).
    $actorName = trim((string)($sessionUser['name'] ?? ''));
    if ($actorName === '' && isset($sessionUser['id'])) {
        try {
            $nameStmt = $pdo->prepare('SELECT `name` FROM `users` WHERE `id` = ? LIMIT 1');
            $nameStmt->execute([(string)$sessionUser['id']]);
            $actorName = trim((string)($nameStmt->fetchColumn() ?: ''));
        } catch (\Throwable $e) {
            // The delete still runs; the tombstone then carries no name.
        }
    }
    $GLOBALS['sessionUserName'] = $actorName;
    $results = [];
    $post = ['drop_tables' => [], 'employee_files' => []];
    $deleted = 0;
    $seen = [];
    $pdo->beginTransaction();
    try {
        foreach ($items as $item) {
            $entity = is_array($item) && is_string($item['entity'] ?? null) ? $item['entity'] : '';
            $id = is_array($item) && (is_string($item['id'] ?? null) || is_int($item['id'] ?? null)) ? (string)$item['id'] : '';
            $reg = is_array($item) && is_string($item['registry'] ?? null) ? $item['registry'] : '';
            $key = $entity . "\0" . $reg . "\0" . $id;
            if ($entity === '' || $id === '') {
                $results[] = ['entity' => $entity, 'id' => $id, 'status' => 'refused', 'code' => 'invalid', 'message' => 'entity and id are required.'];
                continue;
            }
            if (isset($seen[$key])) continue;
            $seen[$key] = true;
            $pdo->exec('SAVEPOINT ccrm_del_item');
            try {
                $r = ccrm_app_delete_one($pdo, $sessionUser, $entity, $id, $reg, !empty($item['onlyIfUnsettled']));
            } catch (\Throwable $e) {
                // A foreign key still holding the row, or any other database error: this item only.
                $pdo->exec('ROLLBACK TO SAVEPOINT ccrm_del_item');
                $pdo->exec('RELEASE SAVEPOINT ccrm_del_item');
                error_log('[ccrm record_delete] ' . $entity . ' ' . $id . ': ' . $e->getMessage());
                $results[] = ['entity' => $entity, 'id' => $id, 'status' => 'refused', 'code' => 'in_use', 'message' => 'It could not be deleted because other records still depend on it.'];
                continue;
            }
            if ($r['ok']) {
                $pdo->exec('RELEASE SAVEPOINT ccrm_del_item');
                $deleted++;
                $post['drop_tables'] = array_merge($post['drop_tables'], $r['post']['drop_tables'] ?? []);
                $post['employee_files'] = array_merge($post['employee_files'], $r['post']['employee_files'] ?? []);
                $results[] = ['entity' => $entity, 'id' => $id, 'status' => 'deleted', 'message' => (string)$r['message']];
            } else {
                $pdo->exec('ROLLBACK TO SAVEPOINT ccrm_del_item');
                $pdo->exec('RELEASE SAVEPOINT ccrm_del_item');
                $kept = !empty($r['kept']);
                $results[] = ['entity' => $entity, 'id' => $id, 'status' => $kept ? 'kept' : ($r['status'] === 404 ? 'not_found' : 'refused'), 'code' => $kept ? 'settled' : ccrm_app_delete_code($r), 'message' => (string)$r['message']];
            }
        }
        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    return ['results' => $results, 'deleted' => $deleted, 'post' => $post];
}
