<?php
/**
 * The app's explicit record delete (public/api/record_delete_app_lib.php, docs/SYNC-SAFETY.md phase 4)
 * on a REAL MySQL / MariaDB: permission refusal, cascade parity with the delete sync.php used to do,
 * per-item results, one batch id per request, the alarm count, and that the AI connector's delete
 * is unchanged. Run:
 *   CCRM_TEST_DSN='mysql:host=127.0.0.1;dbname=tmp_record_delete;charset=utf8mb4' \
 *   CCRM_TEST_USER=root CCRM_TEST_PASS=secret php scripts/test-record-delete-db.php
 *   (npm run test:record-delete:db)
 *
 * Without CCRM_TEST_DSN it prints a note and exits 0. It REFUSES to run unless the database has no
 * tables: it installs the schema itself, so point it at a scratch database and drop it afterwards.
 * Roles are custom-named on purpose: permissions are checked by toggle, never by role name.
 */
$dsn = getenv('CCRM_TEST_DSN');
if (!$dsn) {
    echo "CCRM_TEST_DSN is not set - skipping the database check (npm run test:record-delete:db).\n";
    exit(0);
}
date_default_timezone_set('Europe/Bratislava');
$root = dirname(__DIR__) . '/public/api';
require_once $root . '/schema.php';
require_once $root . '/auth.php';
require_once $root . '/passkeys_lib.php';
require_once $root . '/sync_write_guards.php';
require_once $root . '/record_delete_app_lib.php';

$fails = 0;
$check = function (string $name, bool $ok, $detail = '') use (&$fails): void {
    if (!$ok) $fails++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . ($ok ? '' : "\n       " . (is_string($detail) ? $detail : json_encode($detail, JSON_UNESCAPED_UNICODE))) . "\n";
};
$pdo = new PDO($dsn, getenv('CCRM_TEST_USER') ?: null, getenv('CCRM_TEST_PASS') ?: null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
if ((int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()")->fetchColumn() > 0) {
    fwrite(STDERR, "Refusing: the database is not empty. Point CCRM_TEST_DSN at a scratch database.\n");
    exit(2);
}
foreach (ccrm_schema_statements() as $sql) {
    try { $pdo->exec($sql); } catch (\Throwable $e) { /* optional features */ }
}
ccrm_apply_migrations($pdo);
ccrm_passkeys_ensure_table($pdo);
$count = fn(string $sql, array $p = []) => (function () use ($pdo, $sql, $p) { $s = $pdo->prepare($sql); $s->execute($p); return (int)$s->fetchColumn(); })();
$status = fn(array $out, int $i = 0) => $out['results'][$i]['status'] ?? '?';

// ---- Roles: "Redaktor" edits but has no delete toggle; "Mazac" has the delete toggles.
$roles = [
    ['name' => 'Redaktor', 'permissions' => ['leads' => 'edit', 'leads.delete' => 'nothing', 'clients' => 'edit', 'clients.delete' => 'nothing', 'projects' => 'edit', 'projects.delete' => 'nothing', 'employees' => 'edit', 'employees.delete' => 'nothing', 'financial' => 'edit', 'financial.delete' => 'nothing', 'warehouse' => 'edit', 'warehouse.delete' => 'nothing']],
    ['name' => 'Mazac', 'permissions' => ['leads' => 'edit', 'leads.delete' => 'edit', 'clients' => 'edit', 'clients.delete' => 'nothing', 'projects' => 'edit', 'projects.delete' => 'edit', 'financial' => 'edit', 'financial.delete' => 'edit', 'warehouse' => 'edit', 'warehouse.delete' => 'edit', 'general_config' => 'edit', 'general_config.delete' => 'edit', 'unified_entries' => 'edit', 'unified_entries.delete' => 'edit']],
];
$pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('ROLES_RBAC', ?)")->execute([json_encode($roles)]);
$pdo->exec("INSERT INTO `users` (`id`, `name`, `email`, `password_hash`, `role`) VALUES
  ('u-admin', 'Ada Admin', 'ada@example.test', 'x', 'Admin'),
  ('u-red', 'Rita Redaktor', 'red@example.test', 'x', 'Redaktor'),
  ('u-maz', 'Max Mazac', 'maz@example.test', 'x', 'Mazac'),
  ('u-x1', 'Xena', 'x1@example.test', 'x', 'Redaktor'),
  ('u-x2', 'Xavi', 'x2@example.test', 'x', 'Redaktor')");
$admin = ['id' => 'u-admin', 'name' => 'Ada Admin', 'email' => 'ada@example.test', 'role' => 'Admin'];
$red = ['id' => 'u-red', 'name' => 'Rita Redaktor', 'email' => 'red@example.test', 'role' => 'Redaktor'];
$maz = ['id' => 'u-maz', 'name' => 'Max Mazac', 'email' => 'maz@example.test', 'role' => 'Mazac'];

// ---- Data.
for ($i = 1; $i <= 8; $i++) $pdo->exec("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`) VALUES ('lead-$i', 'Lead $i', 'Ada', CURDATE())");
$pdo->exec("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`, `adjustment`) VALUES ('client-1', 'Client One', 'Ada', CURDATE(), 0)");
$pdo->exec("INSERT INTO `timeline_events` (`id`, `lead_id`, `type`, `timestamp`, `title`) VALUES ('te-1', 'lead-1', 'note', NOW(), 'Call'), ('te-2', 'lead-1', 'note', NOW(), 'Mail')");
$pdo->exec("INSERT INTO `lead_categories` (`lead_id`, `category_name`) VALUES ('lead-1', 'Retail')");
$pdo->exec("INSERT INTO `tasks` (`id`, `title`, `owner`, `deadline`, `related_lead_id`) VALUES ('t-1', 'Call', 'Ada', CURDATE(), 'lead-1')");
$pdo->exec("INSERT INTO `project_types` (`id`, `name`, `icon`, `color`, `attributes_json`) VALUES ('pt-used', 'Used', 'x', '#fff', '[]'), ('pt-free', 'Free', 'x', '#fff', '[]')");
$pdo->exec("INSERT INTO `projects` (`id`, `name`, `project_type_id`) VALUES ('p-1', 'Roof', 'pt-used'), ('p-2', 'Fence', 'pt-used')");
$pdo->exec("INSERT INTO `project_managers` (`project_id`, `user_id`) VALUES ('p-1', 'u-x1')");
$pdo->exec("INSERT INTO `tasks` (`id`, `title`, `owner`, `deadline`, `related_project_id`) VALUES ('t-p', 'Roofing', 'Ada', CURDATE(), 'p-1')");
$pdo->exec("INSERT INTO `user_passkeys` (`user_id`, `name`, `credential_id`, `credential`) VALUES ('u-x1', 'Laptop', 'cred-1', '{}'), ('u-x2', 'Phone', 'cred-2', '{}')");
$pdo->exec("INSERT INTO `user_remember_tokens` (`user_id`, `selector`, `validator_hash`, `created_at`, `expires_at`) VALUES ('u-x1', 's1', 'v', NOW(), DATE_ADD(NOW(), INTERVAL 1 DAY)), ('u-x2', 's2', 'v', NOW(), DATE_ADD(NOW(), INTERVAL 1 DAY))");
$pdo->exec("INSERT INTO `employees` (`id`, `name`, `user_id`, `files_json`) VALUES ('e-1', 'Emp One', 'u-x1', '[]'), ('e-2', 'Emp Two', NULL, NULL)");
$pdo->exec("INSERT INTO `employee_salaries` (`id`, `employee_id`, `period_key`, `year`, `period_number`, `items_json`) VALUES ('sal-1', 'e-2', '2026-11', 2026, 11, '[]')");
$pdo->exec("INSERT INTO `financial_records` (`id`, `type`, `subtype`, `title`, `issue_date`) VALUES ('fr-inv-1', 'income', 'invoice', 'Invoice ledger row', CURDATE()), ('fr-1', 'expense', 'regular', 'Cost', CURDATE())");
$pdo->exec("INSERT INTO `warehouses` (`id`, `name`, `code`) VALUES ('wh-1', 'Main', 'M'), ('wh-2', 'Spare', 'S')");
$pdo->exec("INSERT INTO `warehouse_movements` (`id`, `document_number`, `type`, `warehouse_id`, `created_by`, `issued_at`) VALUES ('mov-1', 'D-1', 'inward', 'wh-1', 'Ada', NOW())");

// ---- The AI connector's delete is unchanged (checked first: the app endpoint switches explicit mode on for its process).
$GLOBALS['sessionUser'] = $admin;
$GLOBALS['sessionUserName'] = 'Ada Admin';
$mcp = ccrm_delete_record_for_user($pdo, $admin, 'financial_movement', 'fr-inv-1');
$check('the connector still refuses the ledger row of an invoice', !$mcp['ok'] && $mcp['status'] === 409 && $count("SELECT COUNT(*) FROM financial_records WHERE id = 'fr-inv-1'") === 1, $mcp);
$mcpCat = ccrm_record_delete_entities();
$check('the connector registry gained nothing (employees, users, orders never)', !isset($mcpCat['user']) && !isset($mcpCat['employee']) && !isset($mcpCat['order']) && !isset($mcpCat['invoice_offer']));
$breaker = ccrm_filter_mass_delete($pdo, 'leads', ['lead-1', 'lead-2', 'lead-3', 'lead-4', 'lead-5', 'lead-6', 'lead-7', 'lead-8', 'client-1'], false, true);
$check('the circuit breaker still refuses a named wipe outside the app endpoint', $breaker === [] && !ccrm_delete_explicit_mode());
$GLOBALS['ccrm_delete_blocked'] = [];

// ---- Permission refusal: edit without the delete toggle, and nothing changed.
$out = ccrm_app_delete_items($pdo, $red, [['entity' => 'lead', 'id' => 'lead-2'], ['entity' => 'project', 'id' => 'p-2'], ['entity' => 'user', 'id' => 'u-x2']]);
$check('a role without the delete toggles is refused for every item, nothing deleted',
    $out['deleted'] === 0 && array_column($out['results'], 'status') === ['refused', 'refused', 'refused']
    && $count("SELECT COUNT(*) FROM leads WHERE id = 'lead-2'") === 1 && $count("SELECT COUNT(*) FROM projects WHERE id = 'p-2'") === 1 && $count("SELECT COUNT(*) FROM users WHERE id = 'u-x2'") === 1, $out);
ccrm_delete_explicit_mode(false);

// ---- Lead: cascade parity with the old sync delete, tombstone, snapshot, actor, one batch.
$out = ccrm_app_delete_items($pdo, $maz, [['entity' => 'lead', 'id' => 'lead-1'], ['entity' => 'lead', 'id' => 'lead-3'], ['entity' => 'lead', 'id' => 'gone-1']]);
$check('lead deleted: timeline and categories cascade, the task link is cleared (as the old delete did)',
    $status($out, 0) === 'deleted' && $count("SELECT COUNT(*) FROM leads WHERE id = 'lead-1'") === 0
    && $count("SELECT COUNT(*) FROM timeline_events WHERE lead_id = 'lead-1'") === 0 && $count("SELECT COUNT(*) FROM lead_categories WHERE lead_id = 'lead-1'") === 0
    && $count("SELECT COUNT(*) FROM tasks WHERE id = 't-1' AND related_lead_id IS NULL") === 1, $out);
$check('per-item results: deleted, deleted, not_found', array_column($out['results'], 'status') === ['deleted', 'deleted', 'not_found'] && $out['deleted'] === 2, $out);
$tomb = $pdo->query("SELECT * FROM deleted_records WHERE entity = 'leads' AND entity_id = 'lead-1'")->fetch(PDO::FETCH_ASSOC);
$check('tombstone carries the whole snapshot, the actor id and the request batch id',
    $tomb && $tomb['snapshot'] !== null && $tomb['deleted_by_id'] === 'u-maz' && $tomb['batch_id'] === ccrm_deleted_batch_id()
    && $count("SELECT COUNT(*) FROM deleted_records WHERE batch_id = ? AND entity = 'leads'", [ccrm_deleted_batch_id()]) === 2, $tomb);
$check('the audit log has the delete', $count("SELECT COUNT(*) FROM audit_log WHERE action = 'leads.delete'") === 2);

// ---- Clients and leads are one table: the classifier decides the permission.
$out = ccrm_app_delete_items($pdo, $maz, [['entity' => 'lead', 'id' => 'client-1']]);
$check('a client row asks for the clients permission even when the browser says "lead"', $status($out) === 'refused' && $count("SELECT COUNT(*) FROM leads WHERE id = 'client-1'") === 1, $out);

// ---- No threshold: every remaining lead of the table in one request is deleted (the alarm still counts them).
$ids = array_map(fn($i) => ['entity' => 'lead', 'id' => "lead-$i"], [2, 4, 5, 6, 7, 8]);
$out = ccrm_app_delete_items($pdo, $maz, $ids);
$check('a named delete of every remaining lead is not stopped by a threshold', $out['deleted'] === 6 && $count("SELECT COUNT(*) FROM leads WHERE id LIKE 'lead-%'") === 0, $out);
$alarm = ccrm_delete_alarm_state();
$check('the alarm counted the deletions of the request', count($alarm['ids']['leads'] ?? []) >= 8, $alarm['ids']['leads'] ?? []);

// ---- Project: managers cascade, tasks stay unlinked; a project type that has projects is refused.
$out = ccrm_app_delete_items($pdo, $maz, [['entity' => 'project', 'id' => 'p-1'], ['entity' => 'project_type', 'id' => 'pt-used']]);
$check('project deleted with its managers, its task is unlinked',
    $status($out, 0) === 'deleted' && $count("SELECT COUNT(*) FROM project_managers WHERE project_id = 'p-1'") === 0 && $count("SELECT COUNT(*) FROM tasks WHERE id = 't-p' AND related_project_id IS NULL") === 1, $out);
$check('a project type that projects still use is refused', $status($out, 1) === 'refused' && $count("SELECT COUNT(*) FROM project_types WHERE id = 'pt-used'") === 1, $out);
$pdo->exec("CREATE TABLE `proj_data_ptfree` (`id` INT)");
$out = ccrm_app_delete_items($pdo, $maz, [['entity' => 'project_type', 'id' => 'pt-free']]);
$check('a free project type goes and names its dynamic tables for the drop after commit',
    $status($out) === 'deleted' && $count("SELECT COUNT(*) FROM project_types WHERE id = 'pt-free'") === 0 && in_array('proj_data_ptfree', $out['post']['drop_tables'], true), $out);
ccrm_app_delete_after_commit($pdo, $out['post']);
$check('the dynamic table is dropped after the commit', $count("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'proj_data_ptfree'") === 0);

// ---- User: admin only, never the signed-in one; passkeys and remembered logins only of the removed account.
$out = ccrm_app_delete_items($pdo, $admin, [['entity' => 'user', 'id' => 'u-admin']]);
$check('the signed-in account is never removed', $status($out) === 'refused' && $count("SELECT COUNT(*) FROM users WHERE id = 'u-admin'") === 1, $out);
$out = ccrm_app_delete_items($pdo, $maz, [['entity' => 'user', 'id' => 'u-x2']]);
$check('a non-administrator cannot remove an account, whatever the toggles', $status($out) === 'refused' && $count("SELECT COUNT(*) FROM users WHERE id = 'u-x2'") === 1, $out);
$out = ccrm_app_delete_items($pdo, $admin, [['entity' => 'user', 'id' => 'u-x1']]);
$check('an administrator removes an account: its passkeys and remembered logins go, the others keep theirs',
    $status($out) === 'deleted' && $count("SELECT COUNT(*) FROM users WHERE id = 'u-x1'") === 0
    && $count("SELECT COUNT(*) FROM user_passkeys WHERE user_id = 'u-x1'") === 0 && $count("SELECT COUNT(*) FROM user_remember_tokens WHERE user_id = 'u-x1'") === 0
    && $count("SELECT COUNT(*) FROM user_passkeys WHERE user_id = 'u-x2'") === 1 && $count("SELECT COUNT(*) FROM user_remember_tokens WHERE user_id = 'u-x2'") === 1
    && $count("SELECT COUNT(*) FROM employees WHERE id = 'e-1' AND user_id IS NULL") === 1
    && $count("SELECT COUNT(*) FROM audit_log WHERE action = 'user.delete'") === 1 && $count("SELECT COUNT(*) FROM deleted_records WHERE entity = 'users' AND entity_id = 'u-x1'") === 1, $out);

// ---- Employee, salary, ledger row of an invoice (the app deletes it, the connector does not), restricted FK.
$out = ccrm_app_delete_items($pdo, $admin, [['entity' => 'employee_salary', 'id' => 'sal-1'], ['entity' => 'employee', 'id' => 'e-2'], ['entity' => 'financial_movement', 'id' => 'fr-inv-1']]);
$check('salary, employee and the ledger row of an invoice are deleted by the app',
    array_column($out['results'], 'status') === ['deleted', 'deleted', 'deleted'] && $count("SELECT COUNT(*) FROM employees WHERE id = 'e-2'") === 0
    && $count("SELECT COUNT(*) FROM employee_salaries WHERE id = 'sal-1'") === 0 && $count("SELECT COUNT(*) FROM financial_records WHERE id = 'fr-inv-1'") === 0
    && $count("SELECT COUNT(*) FROM deleted_records WHERE entity IN ('employees','employee_salaries','financial_records')") === 3, $out);
$out = ccrm_app_delete_items($pdo, $admin, [['entity' => 'warehouse', 'id' => 'wh-1'], ['entity' => 'warehouse', 'id' => 'wh-2'], ['entity' => 'financial_movement', 'id' => 'fr-1']]);
$check('a row the database still holds (a warehouse with movements) is refused alone; the rest of the request is applied',
    array_column($out['results'], 'status') === ['refused', 'deleted', 'deleted'] && $count("SELECT COUNT(*) FROM warehouses WHERE id = 'wh-1'") === 1
    && $count("SELECT COUNT(*) FROM warehouses WHERE id = 'wh-2'") === 0 && $count("SELECT COUNT(*) FROM financial_records WHERE id = 'fr-1'") === 0, $out);

// ---- Unified-entry rows: a folder goes with its rows (the table's key cascades), as sync.php did.
$pdo->exec("INSERT INTO `unified_entries` (`id`, `name`, `icon`, `color`, `modules_json`) VALUES ('ue-x', 'Docs', 'x', '#fff', '[]')");
$pdo->exec("CREATE TABLE `ue_uex` (`id` VARCHAR(50) NOT NULL PRIMARY KEY, `parent_id` VARCHAR(50) NULL, `is_folder` TINYINT(1) NOT NULL DEFAULT 0, `title` VARCHAR(255) NULL, `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP, `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, FOREIGN KEY (`parent_id`) REFERENCES `ue_uex` (`id`) ON DELETE CASCADE)");
$pdo->exec("INSERT INTO `ue_uex` (`id`, `parent_id`, `is_folder`, `title`) VALUES ('f-1', NULL, 1, 'Folder'), ('r-1', 'f-1', 0, 'Row')");
$out = ccrm_app_delete_items($pdo, $maz, [['entity' => 'unified_entry_row', 'registry' => 'ue-x', 'id' => 'f-1']]);
$check('a folder is deleted with its rows', $status($out) === 'deleted' && $count("SELECT COUNT(*) FROM `ue_uex`") === 0, $out);

// ---- An invoice takes its unsettled ledger movement with it (a pull would bring it back as pending income otherwise).
$pdo->exec("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`) VALUES ('lead-inv', 'Invoiced', 'Ada', CURDATE())");
foreach (['inv-1', 'inv-2', 'inv-3'] as $invId) {
    $pdo->prepare("INSERT INTO `invoices_offers` (`id`, `document_number`, `type`, `lead_id`, `client_name`, `title`, `subject`, `issued_at`) VALUES (?, ?, 'invoice', 'lead-inv', 'Invoiced', 'Invoice', 'Work', CURDATE())")->execute([$invId, 'F-' . $invId]);
}
$pdo->exec("INSERT INTO `financial_records` (`id`, `type`, `subtype`, `title`, `issue_date`, `status`, `amount_real`) VALUES
  ('fr-inv-inv-1', 'income', 'invoice', 'Pending', CURDATE(), 'pending', 0),
  ('fr-inv-inv-2', 'income', 'invoice', 'Paid', CURDATE(), 'paid', 100),
  ('fr-inv-inv-3', 'income', 'invoice', 'Part', CURDATE(), 'pending', 25)");
$out = ccrm_app_delete_items($pdo, $maz, [['entity' => 'invoice_offer', 'id' => 'inv-1'], ['entity' => 'invoice_offer', 'id' => 'inv-2'], ['entity' => 'invoice_offer', 'id' => 'inv-3']]);
$check('deleting an invoice deletes its pending ledger movement (with a tombstone), and keeps a settled one',
    array_column($out['results'], 'status') === ['deleted', 'deleted', 'deleted']
    && $count("SELECT COUNT(*) FROM financial_records WHERE id = 'fr-inv-inv-1'") === 0
    && $count("SELECT COUNT(*) FROM financial_records WHERE id = 'fr-inv-inv-2'") === 1 && $count("SELECT COUNT(*) FROM financial_records WHERE id = 'fr-inv-inv-3'") === 1
    && $count("SELECT COUNT(*) FROM deleted_records WHERE entity = 'financial_records' AND entity_id = 'fr-inv-inv-1' AND snapshot IS NOT NULL") === 1, $out);
$out = ccrm_app_delete_items($pdo, $maz, [['entity' => 'financial_movement', 'id' => 'fr-inv-inv-1'], ['entity' => 'invoice_offer', 'id' => 'inv-1']]);
$check('the movement of an invoice asked for again is already gone (not_found), not an error', array_column($out['results'], 'status') === ['not_found', 'not_found'], $out);

// ---- The ledger entry a CANCELLED invoice asks to remove is judged again by the server (the tab's copy may be stale).
$pdo->exec("INSERT INTO `financial_records` (`id`, `type`, `subtype`, `title`, `issue_date`, `status`, `amount_real`) VALUES
  ('fr-inv-c1', 'income', 'invoice', 'Pending', CURDATE(), 'pending', 0),
  ('fr-inv-c2', 'income', 'invoice', 'Paid since', CURDATE(), 'paid', 100),
  ('fr-inv-c3', 'income', 'invoice', 'Part since', CURDATE(), 'pending', 25),
  ('fr-inv-c4', 'income', 'invoice', 'No flag', CURDATE(), 'paid', 100)");
$out = ccrm_app_delete_items($pdo, $maz, [
    ['entity' => 'financial_movement', 'id' => 'fr-inv-c1', 'onlyIfUnsettled' => true],
    ['entity' => 'financial_movement', 'id' => 'fr-inv-c2', 'onlyIfUnsettled' => true],
    ['entity' => 'financial_movement', 'id' => 'fr-inv-c3', 'onlyIfUnsettled' => true],
]);
$check('onlyIfUnsettled: an unsettled entry goes, a paid or part-paid one is kept with its own status and code (no failure)',
    array_column($out['results'], 'status') === ['deleted', 'kept', 'kept'] && array_column($out['results'], 'code') === ['settled', 'settled']
    && $count("SELECT COUNT(*) FROM financial_records WHERE id = 'fr-inv-c1'") === 0
    && $count("SELECT COUNT(*) FROM financial_records WHERE id IN ('fr-inv-c2', 'fr-inv-c3')") === 2
    && $out['deleted'] === 1, $out);
$out = ccrm_app_delete_items($pdo, $maz, [['entity' => 'financial_movement', 'id' => 'fr-inv-c4']]);
$check('without the flag a deliberate delete of a ledger entry is as before (the person asked for it by name)', $out['results'][0]['status'] === 'deleted', $out);
$out = ccrm_app_delete_items($pdo, $maz, [['entity' => 'financial_movement', 'id' => 'fr-inv-gone', 'onlyIfUnsettled' => true]]);
$check('onlyIfUnsettled on an entry that is already gone is not_found', $out['results'][0]['status'] === 'not_found', $out);

// ---- Refusals carry a code the app translates.
$out = ccrm_app_delete_items($pdo, $red, [['entity' => 'lead', 'id' => 'client-1'], ['entity' => 'lead', 'id' => 'gone-2'], ['entity' => 'nothing', 'id' => 'x']]);
$check('a refusal names a code: forbidden, not_found, invalid', array_column($out['results'], 'code') === ['forbidden', 'not_found', 'invalid'], $out);
$out = ccrm_app_delete_items($pdo, $maz, [['entity' => 'user', 'id' => 'u-x2']]);
$check('the account refusals have their own codes', ($out['results'][0]['code'] ?? '') === 'admin_only', $out);
$out = ccrm_app_delete_items($pdo, $admin, [['entity' => 'user', 'id' => 'u-admin']]);
$check('removing your own account has its own code', ($out['results'][0]['code'] ?? '') === 'own_account', $out);

// ---- Garbage in.
$out = ccrm_app_delete_items($pdo, $admin, [['entity' => 'roles', 'id' => 'x'], ['entity' => '', 'id' => ''], ['entity' => 'lead']]);
$check('an unknown entity or a missing id is refused, nothing else happens', array_column($out['results'], 'status') === ['refused', 'refused', 'refused'] && $out['deleted'] === 0, $out);

echo $fails === 0 ? "\nAll record delete checks passed.\n" : "\n$fails FAILED\n";
exit($fails === 0 ? 0 : 1);
