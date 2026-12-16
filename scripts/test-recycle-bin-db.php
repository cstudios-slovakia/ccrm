<?php
/**
 * Recycle bin (docs/SYNC-SAFETY.md phase 2) on a REAL MySQL / MariaDB: snapshot -> delete -> restore
 * of a lead (timeline + categories + a task link), a project (managers + a task link) and a user
 * (a passkey, an employee link), batches, refusals, column tolerance, pruning and the safe list.
 * Run:  CCRM_TEST_DSN='mysql:host=127.0.0.1;dbname=tmp_recycle;charset=utf8mb4' \
 *       CCRM_TEST_USER=root CCRM_TEST_PASS=secret php scripts/test-recycle-bin-db.php
 *       (npm run test:recycle-bin:db)
 *
 * Without CCRM_TEST_DSN it prints a note and exits 0. It REFUSES to run unless the database has no
 * tables: it installs the schema itself, so point it at a scratch database and drop it afterwards.
 */
$dsn = getenv('CCRM_TEST_DSN');
if (!$dsn) {
    echo "CCRM_TEST_DSN is not set - skipping the database check (npm run test:recycle-bin:db).\n";
    exit(0);
}
date_default_timezone_set('Europe/Bratislava');
$root = dirname(__DIR__) . '/public/api';
require_once $root . '/schema.php';
require_once $root . '/auth.php';
require_once $root . '/passkeys_lib.php';
require_once $root . '/sync_write_guards.php';
require_once $root . '/record_delete_lib.php';
require_once $root . '/deleted_records_restore.php';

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

// ---- Schema: the recycle-bin columns exist, and a table from before them is healed.
foreach (array_keys(ccrm_deleted_records_new_columns()) as $col) {
    $check("column deleted_records.$col exists", ccrm_column_exists($pdo, 'deleted_records', $col));
}
$pdo->exec('ALTER TABLE `deleted_records` DROP COLUMN `snapshot`, DROP COLUMN `restored_by_id`, DROP COLUMN `restored_at`');
$pdo->exec('ALTER TABLE `deleted_records` DROP INDEX `idx_deleted_batch`');
ccrm_heal_deleted_records($pdo);
$check('an old deleted_records table is healed (columns and batch index)', ccrm_column_exists($pdo, 'deleted_records', 'snapshot') && ccrm_column_exists($pdo, 'deleted_records', 'restored_at') && ccrm_column_exists($pdo, 'deleted_records', 'restored_by_id') && (bool)$pdo->query("SHOW INDEX FROM deleted_records WHERE Key_name = 'idx_deleted_batch'")->fetch());
$pdo->exec('ALTER TABLE `deleted_records` DROP COLUMN `deleted_by_id`');
ccrm_record_deleted($pdo, 'leads', 'ghost-1', ['label' => 'No new columns', 'extra' => null, 'full' => null], 'Someone', 'u-x');
$check('a tombstone is still written while the recycle-bin columns are missing', $count("SELECT COUNT(*) FROM deleted_records WHERE entity_id = 'ghost-1'") === 1);
ccrm_heal_deleted_records($pdo);
$check('deleted_by_id is healed back', ccrm_column_exists($pdo, 'deleted_records', 'deleted_by_id'));
$pdo->exec('DELETE FROM deleted_records');

// ---- Data.
$pdo->exec("INSERT INTO `users` (`id`, `name`, `email`, `password_hash`, `role`) VALUES
  ('u-admin', 'Ada Admin', 'ada@example.test', 'x', 'Admin'),
  ('u-bob', 'Bob', 'bob@example.test', '\$2y\$10\$secrethashsecrethashsecrethashsecrethashsecrethashAB', 'Custom role'),
  ('u-cy', 'Cy', 'cy@example.test', 'x', 'Custom role'),
  ('u-di', 'Di', 'di@example.test', 'x', 'Custom role')");
$pdo->exec("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`) VALUES ('lead-1', 'Acme s.r.o.', 'Ada', CURDATE()), ('lead-2', 'Beta', 'Ada', CURDATE()), ('lead-3', 'Gamma', 'Ada', CURDATE()), ('lead-4', 'Delta', 'Ada', CURDATE())");
$pdo->exec("INSERT INTO `timeline_events` (`id`, `lead_id`, `type`, `timestamp`, `title`, `content`) VALUES ('te-1', 'lead-1', 'note', NOW(), 'Call', 'Nice čau'), ('te-2', 'lead-1', 'note', NOW(), 'Mail', NULL), ('te-3', 'lead-2', 'note', NOW(), 'Other', NULL)");
$pdo->exec("INSERT INTO `lead_categories` (`lead_id`, `category_name`) VALUES ('lead-1', 'Retail'), ('lead-1', 'VIP')");
$pdo->exec("INSERT INTO `tasks` (`id`, `title`, `owner`, `deadline`, `related_lead_id`) VALUES ('t-1', 'Call Acme', 'Ada', CURDATE(), 'lead-1'), ('t-2', 'Call Acme again', 'Ada', CURDATE(), 'lead-1'), ('t-3', 'Unrelated', 'Ada', CURDATE(), NULL)");
$pdo->exec("INSERT INTO `project_types` (`id`, `name`, `icon`, `color`, `attributes_json`) VALUES ('pt-1', 'Build', 'x', '#fff', '[]')");
$pdo->exec("INSERT INTO `projects` (`id`, `name`, `project_type_id`) VALUES ('p-1', 'Roof', 'pt-1'), ('p-2', 'Fence', 'pt-1'), ('p-3', 'Gate', 'pt-1')");
$pdo->exec("INSERT INTO `project_managers` (`project_id`, `user_id`) VALUES ('p-1', 'u-bob'), ('p-1', 'u-cy')");
$pdo->exec("INSERT INTO `tasks` (`id`, `title`, `owner`, `deadline`, `related_project_id`) VALUES ('t-p', 'Roofing task', 'Ada', CURDATE(), 'p-1')");
$pdo->exec("INSERT INTO `user_passkeys` (`user_id`, `name`, `credential_id`, `credential`) VALUES ('u-bob', 'Laptop', 'cred-abc', '{\"k\":1}')");
$pdo->exec("INSERT INTO `user_remember_tokens` (`user_id`, `selector`, `validator_hash`, `created_at`, `expires_at`) VALUES ('u-bob', 'sel', 'vh', NOW(), DATE_ADD(NOW(), INTERVAL 1 DAY))");
$pdo->exec("INSERT INTO `employees` (`id`, `name`, `user_id`) VALUES ('e-bob', 'Bob Employee', 'u-bob')");

$GLOBALS['sessionUserName'] = 'Ada Admin';
$GLOBALS['sessionUser'] = ['id' => 'u-admin', 'name' => 'Ada Admin', 'email' => 'ada@example.test', 'role' => 'Admin'];
$admin = $GLOBALS['sessionUser'];
$custom = ['id' => 'u-cy', 'name' => 'Cy', 'email' => 'cy@example.test', 'role' => 'Custom role'];
$roles = [['name' => 'Custom role', 'permissions' => ['pm_managers' => 'edit']]];
$pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('ROLES_RBAC', ?)")->execute([json_encode($roles)]);

// ---- Lead: snapshot -> delete -> tombstone.
$snap = ccrm_deleted_snapshot($pdo, 'leads', 'lead-1');
$check('the snapshot carries a label, the client flag and the full text', ($snap['label'] ?? null) === 'Acme s.r.o.' && ($snap['extra'] ?? null) === '{"client":false}' && is_string($snap['full'] ?? null));
$sum = ccrm_deleted_snapshot_summary(substr($snap['full'], 0, 4000));
$check('the summary at the front counts children and nulled references', ($sum['children']['timeline_events'] ?? 0) === 2 && ($sum['children']['lead_categories'] ?? 0) === 2 && $sum['nulled'] === 2, $sum);

$removed = ccrm_delete_omitted($pdo, 'leads', ['lead-1'], null, [], false, true);
$check('lead deleted', $removed === ['lead-1']);
$check('its timeline and categories went with it, the task link was cleared',
    $count("SELECT COUNT(*) FROM timeline_events WHERE lead_id = 'lead-1'") === 0
    && $count("SELECT COUNT(*) FROM lead_categories WHERE lead_id = 'lead-1'") === 0
    && $count("SELECT COUNT(*) FROM tasks WHERE id IN ('t-1','t-2') AND related_lead_id IS NULL") === 2);
$tomb = $pdo->query("SELECT * FROM deleted_records WHERE entity = 'leads' AND entity_id = 'lead-1'")->fetch(PDO::FETCH_ASSOC);
$check('the tombstone has the batch id, the acting user id and the label, and stays as before for MCP',
    $tomb && $tomb['batch_id'] === ccrm_deleted_batch_id() && $tomb['deleted_by_id'] === 'u-admin' && $tomb['deleted_by'] === 'Ada Admin' && $tomb['label'] === 'Acme s.r.o.' && $tomb['extra'] === '{"client":false}' && $tomb['snapshot'] !== null, $tomb);

// ---- Restore the lead.
$r = ccrm_restore_deleted($pdo, (int)$tomb['id'], $admin);
$check('lead restored', $r['ok'] && count($r['restored']) === 1, $r);
$check('lead row, timeline, categories and both task links are back',
    $count("SELECT COUNT(*) FROM leads WHERE id = 'lead-1' AND name = 'Acme s.r.o.'") === 1
    && $count("SELECT COUNT(*) FROM timeline_events WHERE lead_id = 'lead-1' AND content IS NOT NULL AND content = 'Nice čau'") === 1
    && $count("SELECT COUNT(*) FROM timeline_events WHERE lead_id = 'lead-1'") === 2
    && $count("SELECT COUNT(*) FROM lead_categories WHERE lead_id = 'lead-1'") === 2
    && $count("SELECT COUNT(*) FROM tasks WHERE id IN ('t-1','t-2') AND related_lead_id = 'lead-1'") === 2);
$tomb2 = $pdo->query("SELECT restored_at, restored_by_id FROM deleted_records WHERE id = " . (int)$tomb['id'])->fetch(PDO::FETCH_ASSOC);
$check('the tombstone is marked restored, not deleted', $tomb2['restored_at'] !== null && $tomb2['restored_by_id'] === 'u-admin');
$again = ccrm_restore_deleted($pdo, (int)$tomb['id'], $admin);
$check('restoring twice is refused (already_restored), nothing changes', !$again['ok'] && $again['code'] === 'already_restored');
$check('a restored row is newer than any stale tab copy', $count("SELECT COUNT(*) FROM leads WHERE id = 'lead-1' AND updated_at >= DATE_SUB(NOW(), INTERVAL 1 MINUTE)") === 1);

// ---- A refusal because the id exists again.
ccrm_delete_omitted($pdo, 'leads', ['lead-1'], null, [], false, true);
$pdo->exec("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`) VALUES ('lead-1', 'New Acme', 'Ada', CURDATE())");
$t3 = (int)$pdo->query("SELECT MAX(id) FROM deleted_records WHERE entity_id = 'lead-1'")->fetchColumn();
$ex = ccrm_restore_deleted($pdo, $t3, $admin);
$check('restore is refused when the id exists again, and nothing changed', !$ex['ok'] && $ex['code'] === 'exists' && $count("SELECT COUNT(*) FROM leads WHERE id = 'lead-1' AND name = 'New Acme'") === 1 && $count("SELECT COUNT(*) FROM timeline_events WHERE lead_id = 'lead-1'") === 0);
$pdo->exec("DELETE FROM `leads` WHERE `id` = 'lead-1'");
// A column added since the delete, and one dropped since: the intersection is inserted.
$obj = json_decode($pdo->query("SELECT snapshot FROM deleted_records WHERE id = $t3")->fetchColumn(), true);
$obj['data']['row']['column_from_the_future'] = 'x';
$obj['data']['children']['timeline_events'][0]['another_ghost'] = 1;
$pdo->prepare('UPDATE deleted_records SET snapshot = ? WHERE id = ?')->execute([json_encode($obj, JSON_UNESCAPED_UNICODE), $t3]);
$ok3 = ccrm_restore_deleted($pdo, $t3, $custom);
$check('unknown columns in a snapshot are tolerated', $ok3['ok'] && $count("SELECT COUNT(*) FROM timeline_events WHERE lead_id = 'lead-1'") === 2, $ok3);

// ---- A child whose own id exists is skipped.
ccrm_delete_omitted($pdo, 'leads', ['lead-1'], null, [], false, true);
$pdo->exec("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`) VALUES ('lead-9', 'Other', 'Ada', CURDATE())");
$pdo->exec("INSERT INTO `timeline_events` (`id`, `lead_id`, `type`, `timestamp`, `title`) VALUES ('te-1', 'lead-9', 'note', NOW(), 'Took the id')");
$t4 = (int)$pdo->query("SELECT MAX(id) FROM deleted_records WHERE entity_id = 'lead-1'")->fetchColumn();
$r4 = ccrm_restore_deleted($pdo, $t4, $admin);
$check('a child whose id exists again is skipped, the rest comes back', $r4['ok'] && $count("SELECT COUNT(*) FROM timeline_events WHERE id = 'te-1' AND lead_id = 'lead-9'") === 1 && $count("SELECT COUNT(*) FROM timeline_events WHERE lead_id = 'lead-1'") === 1, $r4);

// ---- Project with managers; its tasks stay, unlinked, and are re-linked.
$GLOBALS['ccrm_deleted_batch_probe'] = ccrm_deleted_batch_id();
ccrm_delete_project_rows($pdo, ['p-1']);
$check('project deleted: managers cascaded, the task is unlinked', $count("SELECT COUNT(*) FROM project_managers WHERE project_id = 'p-1'") === 0 && $count("SELECT COUNT(*) FROM tasks WHERE id = 't-p' AND related_project_id IS NULL") === 1);
$tp = (int)$pdo->query("SELECT MAX(id) FROM deleted_records WHERE entity = 'projects' AND entity_id = 'p-1'")->fetchColumn();
$rp = ccrm_restore_deleted($pdo, $tp, $admin);
$check('project restored with both managers and its task link', $rp['ok'] && $count("SELECT COUNT(*) FROM project_managers WHERE project_id = 'p-1'") === 2 && $count("SELECT COUNT(*) FROM tasks WHERE id = 't-p' AND related_project_id = 'p-1'") === 1, $rp);

// ---- User with a passkey: remembered logins are NOT brought back.
$removedUsers = ccrm_delete_omitted($pdo, 'users', ['u-bob'], null, ['u-admin'], true, true);
$pdo->prepare('DELETE FROM user_passkeys WHERE user_id = ?')->execute(['u-bob']);
ccrm_remember_revoke_user($pdo, 'u-bob'); // as sync.php does after a delete
$check('user deleted, employee link cleared, passkey and remembered login gone', $removedUsers === ['u-bob'] && $count("SELECT COUNT(*) FROM employees WHERE id = 'e-bob' AND user_id IS NULL") === 1 && $count("SELECT COUNT(*) FROM user_passkeys WHERE user_id = 'u-bob'") === 0);
$tu = (int)$pdo->query("SELECT MAX(id) FROM deleted_records WHERE entity = 'users' AND entity_id = 'u-bob'")->fetchColumn();
$ru = ccrm_restore_deleted($pdo, $tu, $admin);
$check('user restored: row (password hash kept), passkey and employee link back; no remembered login',
    $ru['ok'] && $count("SELECT COUNT(*) FROM users WHERE id = 'u-bob' AND password_hash LIKE '\$2y\$10\$secret%'") === 1
    && $count("SELECT COUNT(*) FROM user_passkeys WHERE user_id = 'u-bob' AND credential_id = 'cred-abc'") === 1
    && $count("SELECT COUNT(*) FROM employees WHERE id = 'e-bob' AND user_id = 'u-bob'") === 1
    && $count("SELECT COUNT(*) FROM user_remember_tokens WHERE user_id = 'u-bob'") === 0,
    [$ru, $count("SELECT COUNT(*) FROM users WHERE id = 'u-bob'"), $count("SELECT COUNT(*) FROM users WHERE id = 'u-bob' AND password_hash LIKE '\$2y\$10\$secret%'"), $count("SELECT COUNT(*) FROM user_passkeys WHERE user_id = 'u-bob'"), $count("SELECT COUNT(*) FROM employees WHERE id = 'e-bob' AND user_id = 'u-bob'"), $count("SELECT COUNT(*) FROM user_remember_tokens WHERE user_id = 'u-bob'")]);
$userSnap = $pdo->query("SELECT snapshot FROM deleted_records WHERE id = $tu")->fetchColumn();
$check('the snapshot summary says the remembered login was dropped on purpose', (ccrm_deleted_snapshot_summary(substr($userSnap, 0, 4000))['dropped']['user_remember_tokens'] ?? 0) === 1);

// ---- Batch: everything one request deleted, restored together.
$pdo->exec("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`) VALUES ('b-1', 'Batch one', 'Ada', CURDATE()), ('b-2', 'Batch two', 'Ada', CURDATE()), ('b-3', 'Batch three', 'Ada', CURDATE()), ('b-4', 'Batch four', 'Ada', CURDATE()), ('b-5', 'Batch five', 'Ada', CURDATE())");
$pdo->exec("INSERT INTO `tasks` (`id`, `title`, `owner`, `deadline`, `related_lead_id`) VALUES ('t-b', 'Linked to b-1', 'Ada', CURDATE(), 'b-1')");
ccrm_delete_omitted($pdo, 'leads', ['b-1', 'b-2'], null, [], false, true);
$batch = ccrm_deleted_batch_id();
$check('one request = one batch id', $count("SELECT COUNT(*) FROM deleted_records WHERE batch_id = ? AND entity_id IN ('b-1','b-2')", [$batch]) === 2);
$list = ccrm_deleted_admin_list($pdo, ['per_page' => 10], ['users']);
$g = null;
foreach ($list['groups'] as $x) if ($x['batch_id'] === $batch) $g = $x;
$check('the list groups by batch with counts and who', $g && $g['count'] >= 2 && $g['by']['name'] === 'Ada Admin' && $g['by']['id'] === 'u-admin', $g);
$json = json_encode($list);
$check('the list never carries snapshot contents (no hash, no timeline text, no snapshot key)', strpos($json, 'secrethash') === false && strpos($json, 'Nice') === false && strpos($json, '"snapshot"') === false && strpos($json, '"head"') === false);
$check('a non-admin list hides deleted accounts', array_reduce($list['groups'], fn($c, $x) => $c && !isset(((array)$x['entities'])['users']), true) && !in_array('users', $list['entities'], true));
$rb = ccrm_restore_deleted_batch($pdo, $batch, $admin, fn($e) => $e !== 'users');
$check('batch restored: both leads and the task link', $rb['ok'] && count($rb['restored']) >= 2 && $count("SELECT COUNT(*) FROM leads WHERE id IN ('b-1','b-2')") === 2 && $count("SELECT COUNT(*) FROM tasks WHERE id = 't-b' AND related_lead_id = 'b-1'") === 1, $rb);
$marked = true;
foreach ($rb['restored'] as $it) $marked = $marked && $count("SELECT COUNT(*) FROM deleted_records WHERE id = ? AND restored_at IS NOT NULL AND restored_by_id = 'u-admin'", [$it['id']]) === 1;
$check('every record a batch restore reports is marked restored by the acting user', $marked && $rb['restored'] !== []);
$check('the audit log has the restore', $count("SELECT COUNT(*) FROM audit_log WHERE action = 'deleted_records.restore'") >= 1);

// ---- A task restored after its client is gone: the dead reference is cleared, the task still comes back.
$pdo->exec("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`) VALUES ('c-1', 'Client c', 'Ada', CURDATE()), ('c-2', 'Client d', 'Ada', CURDATE()), ('c-3', 'e', 'Ada', CURDATE())");
$pdo->exec("INSERT INTO `tasks` (`id`, `title`, `owner`, `deadline`, `related_lead_id`) VALUES ('t-c', 'Task of c-1', 'Ada', CURDATE(), 'c-1'), ('t-d', 'Filler', 'Ada', CURDATE(), NULL), ('t-e', 'Filler', 'Ada', CURDATE(), NULL)");
$tskSnap = ccrm_deleted_snapshot($pdo, 'tasks', 't-c');
ccrm_delete_omitted($pdo, 'leads', ['c-1'], null, [], false, true);
$pdo->exec("DELETE FROM tasks WHERE id = 't-c'");
ccrm_record_deleted($pdo, 'tasks', 't-c', $tskSnap);
$tt = (int)$pdo->query("SELECT MAX(id) FROM deleted_records WHERE entity_id = 't-c'")->fetchColumn();
$rt = ccrm_restore_deleted($pdo, $tt, $admin);
$check('a task whose client is gone comes back without the dead link', $rt['ok'] && $count("SELECT COUNT(*) FROM tasks WHERE id = 't-c' AND related_lead_id IS NULL") === 1 && ($rt['restored'][0]['cleared_references'] ?? 0) === 1, $rt);

// ---- Pruning and entities without a snapshot.
$pdo->exec("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`) VALUES ('old-1', 'Old', 'Ada', CURDATE())");
ccrm_delete_omitted($pdo, 'leads', ['old-1'], null, [], false, true);
$to = (int)$pdo->query("SELECT MAX(id) FROM deleted_records WHERE entity_id = 'old-1'")->fetchColumn();
$pdo->exec("UPDATE deleted_records SET deleted_at = DATE_SUB(NOW(), INTERVAL 31 DAY) WHERE id = $to");
$check('prune drops old snapshots only', ccrm_prune_deleted_records($pdo) >= 1 && $pdo->query("SELECT snapshot IS NULL FROM deleted_records WHERE id = $to")->fetchColumn() == 1 && $pdo->query("SELECT COUNT(*) FROM deleted_records WHERE id = $to")->fetchColumn() == 1);
$old = ccrm_restore_deleted($pdo, $to, $admin);
$check('a pruned record says so', !$old['ok'] && $old['code'] === 'pruned');
$ns = ccrm_deleted_admin_list($pdo, ['include_restored' => '1', 'q' => 'Old'], [])['groups'][0]['items'][0] ?? null;
$check('the list marks it not restorable with the reason', $ns && $ns['restorable'] === false && $ns['reason'] === 'pruned', $ns);

// ---- Big snapshots lose their children but are flagged.
$pdo->exec("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`) VALUES ('big-1', 'Big', 'Ada', CURDATE())");
$blob = str_repeat('x', 60000);
for ($i = 0; $i < 90; $i++) $pdo->prepare("INSERT INTO `timeline_events` (`id`, `lead_id`, `type`, `timestamp`, `title`, `content`) VALUES (?, 'big-1', 'note', NOW(), 'big', ?)")->execute(['big-te-' . $i, $blob]);
$bigSnap = ccrm_deleted_snapshot($pdo, 'leads', 'big-1');
$bs = ccrm_deleted_snapshot_summary(substr($bigSnap['full'], 0, 4000));
$check('a snapshot over 4 MB is stored without children and flagged', strlen($bigSnap['full']) < 4 * 1024 * 1024 && $bs['children_omitted'] === true, [strlen($bigSnap['full']), $bs]);

// ---- MCP output is unchanged: accounts never appear in list_deleted_records.
$check('accounts are not an MCP entity (the tool lists its own entities)', strpos((string)file_get_contents($root . '/mcp_deleted.php'), "'users' =>") === false);

echo $fails === 0 ? "\nAll recycle bin checks passed.\n" : "\n$fails FAILED\n";
exit($fails === 0 ? 0 : 1);
