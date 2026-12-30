<?php
/**
 * Integration test for Developer Specifications (`dev_specs`) on a throwaway MySQL/MariaDB DB.
 * Covers: CRUD, atomic SPEC-YYYY-0001 numbering, version snapshots + change_note, M:N links,
 * archive vs 409 hard-delete guard, recycle bin + audit log, attachment allowlist & download,
 * pure-PHP UTF-8 PDF with Inter TTF & SK/HU diacritics, dev_spec_updated notifications + reads,
 * and full Employee IDOR matrix (403 on unlinked / unknown IDs, 200 on own-task linked with
 * client_id / client_name stripped).
 */
$dsn = getenv('CCRM_TEST_DSN');
if (!$dsn) {
    echo "CCRM_TEST_DSN is not set - skipping dev specs DB test.\n";
    exit(0);
}
date_default_timezone_set('Europe/Bratislava');
$root = dirname(__DIR__) . '/public/api';
require_once $root . '/schema.php';
require_once $root . '/auth.php';
require_once $root . '/dev_specs_lib.php';
require_once $root . '/dev_specs_pdf.php';

$fails = 0;
$check = static function (string $name, bool $ok, $detail = '') use (&$fails): void {
    if (!$ok) $fails++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . ($ok ? '' : "\n       " . (is_string($detail) ? $detail : json_encode($detail, JSON_UNESCAPED_UNICODE))) . "\n";
};

$pdo = new PDO($dsn, getenv('CCRM_TEST_USER') ?: null, getenv('CCRM_TEST_PASS') ?: null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
if ((int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()")->fetchColumn() > 0) {
    fwrite(STDERR, "Refusing: the database is not empty. Point CCRM_TEST_DSN at a scratch database.\n");
    exit(2);
}

foreach (ccrm_schema_statements() as $sql) {
    try { $pdo->exec($sql); } catch (\Throwable $e) {}
}
ccrm_apply_migrations($pdo);

// Seed users & roles (Admin, Project Manager, Employee)
$pdo->exec("INSERT INTO `users` (`id`, `name`, `email`, `password_hash`, `role`) VALUES
  ('u-admin', 'Admin User', 'admin@example.test', 'x', 'Admin'),
  ('u-pm', 'PM User', 'pm@example.test', 'x', 'Project Manager'),
  ('u-dev1', 'Dev One', 'dev1@example.test', 'x', 'Employee'),
  ('u-dev2', 'Dev Two', 'dev2@example.test', 'x', 'Employee')");
$admin = ['id' => 'u-admin', 'name' => 'Admin User', 'email' => 'admin@example.test', 'role' => 'Admin'];
$pm = ['id' => 'u-pm', 'name' => 'PM User', 'email' => 'pm@example.test', 'role' => 'Project Manager'];
$dev1 = ['id' => 'u-dev1', 'name' => 'Dev One', 'email' => 'dev1@example.test', 'role' => 'Employee'];
$dev2 = ['id' => 'u-dev2', 'name' => 'Dev Two', 'email' => 'dev2@example.test', 'role' => 'Employee'];

$adminScope = ccrm_read_scope($pdo, $admin);
$pmScope = ccrm_read_scope($pdo, $pm);
$dev1Scope = ccrm_read_scope($pdo, $dev1);
$dev2Scope = ccrm_read_scope($pdo, $dev2);

// RBAC checks
$check('Admin can view/manage/delete dev_specs', ccrm_dev_spec_can_view_registry($adminScope) && ccrm_dev_spec_can_manage($adminScope) && ccrm_dev_spec_can_delete($adminScope));
$check('PM can view/manage/delete dev_specs', ccrm_dev_spec_can_view_registry($pmScope) && ccrm_dev_spec_can_manage($pmScope) && ccrm_dev_spec_can_delete($pmScope));
$check('Employee CANNOT view/manage/delete dev_specs registry', !ccrm_dev_spec_can_view_registry($dev1Scope) && !ccrm_dev_spec_can_manage($dev1Scope) && !ccrm_dev_spec_can_delete($dev1Scope));

// Seed client, project, ticket, tasks
$pdo->exec("INSERT INTO `leads` (`id`, `name`, `owner`, `status`, `created_at`) VALUES ('client-acme', 'ACME Secret Corp', 'PM User', 'won', CURDATE())");
$pdo->exec("INSERT INTO `project_types` (`id`, `name`, `color`, `icon`, `attributes_json`) VALUES ('pt-web', 'Web', '#6366f1', 'Globe', '[]')");
$pdo->exec("INSERT INTO `projects` (`id`, `name`, `project_type_id`, `status`, `created_at`) VALUES ('proj-1', 'Portal v2', 'pt-web', 'active', CURDATE())");
$pdo->exec("INSERT INTO `tasks` (`id`, `title`, `priority`, `deadline`, `status`, `owner`, `owner_id`, `created_at`) VALUES
  ('t-dev1', 'Build API', 'high', CURDATE(), 'new', 'Dev One', 'u-dev1', CURDATE()),
  ('t-dev2', 'Other Task', 'medium', CURDATE(), 'new', 'Dev Two', 'u-dev2', CURDATE())");
$pdo->exec("INSERT INTO `task_assignees` (`task_id`, `user_name`, `user_id`) VALUES ('t-dev1', 'Dev One', 'u-dev1'), ('t-dev2', 'Dev Two', 'u-dev2')");

// 1. Create specs with atomic SPEC-YYYY-NNNN codes
$year = date('Y');
$s1 = ccrm_dev_spec_create($pdo, $adminScope, $admin, [
    'title' => 'Špecifikácia API — ľščťžýáíéúäôňďŕőűŐŰ',
    'content' => "# Cieľ\nImplementovať **Nové API** s `JWT`.\n\n## Požiadavky\n- [x] Validácia vstupov\n- [ ] Rate limiting\n\n| Pole | Typ |\n| --- | --- |\n| id | string |\n| name | utf8 |\n\n```php\necho 'ľščťžýáíéúäôňďŕőűŐŰ';\n```\n",
    'client_id' => 'client-acme',
    'status' => 'active',
    'change_note' => 'Initial draft',
]);
$check('Create spec 1 succeeds with SPEC-YYYY-0001', $s1['ok'] && $s1['spec']['code'] === "SPEC-{$year}-0001" && $s1['spec']['current_version'] === 1, $s1);

$s2 = ccrm_dev_spec_create($pdo, $pmScope, $pm, [
    'title' => 'Unlinked Secret Spec',
    'content' => 'Confidential internal notes',
    'client_id' => 'client-acme',
]);
$check('Create spec 2 succeeds with SPEC-YYYY-0002', $s2['ok'] && $s2['spec']['code'] === "SPEC-{$year}-0002", $s2);

$spec1Id = $s1['spec']['id'];
$spec2Id = $s2['spec']['id'];

// 2. Status-only update does NOT bump version
$uStatus = ccrm_dev_spec_update($pdo, $pmScope, $pm, $spec1Id, ['status' => 'active']);
$check('Status-only update keeps v1', $uStatus['ok'] && $uStatus['spec']['current_version'] === 1, $uStatus);

// 3. Link spec1 to project & dev1's task (NOT dev2)
$lnk1 = ccrm_dev_spec_link($pdo, $pmScope, $pm, $spec1Id, 'task', 't-dev1');
$lnk2 = ccrm_dev_spec_link($pdo, $pmScope, $pm, $spec1Id, 'project', 'proj-1');
$check('Link spec1 to task & project succeeds', $lnk1['ok'] && $lnk2['ok']);

// 4. Employee IDOR Matrix
$empList = ccrm_dev_spec_list($pdo, $dev1Scope);
$check('Employee list returns 403', !$empList['ok'] && $empList['status'] === 403, $empList);

$empUnlinked = ccrm_dev_spec_get($pdo, $dev1Scope, $spec2Id);
$check('Employee get unlinked spec returns 403', !$empUnlinked['ok'] && $empUnlinked['status'] === 403, $empUnlinked);

$empUnknown = ccrm_dev_spec_get($pdo, $dev1Scope, 'spec-does-not-exist');
$check('Employee get unknown spec returns 403 (no enumeration)', !$empUnknown['ok'] && $empUnknown['status'] === 403, $empUnknown);

$empOtherTask = ccrm_dev_spec_get($pdo, $dev2Scope, $spec1Id);
$check('Other Employee (not assigned to t-dev1) gets 403 on spec1', !$empOtherTask['ok'] && $empOtherTask['status'] === 403, $empOtherTask);

$empAllowed = ccrm_dev_spec_get($pdo, $dev1Scope, $spec1Id);
$check('Assigned Employee reads spec1 with client_id & client_name stripped', $empAllowed['ok'] && !array_key_exists('client_id', $empAllowed['spec']) && !array_key_exists('client_name', $empAllowed['spec']), $empAllowed);

$empForOtherTask = ccrm_dev_spec_for_entity($pdo, $dev1Scope, 'task', 't-dev2');
$check('Employee for_entity on another dev task returns 403', !$empForOtherTask['ok'] && $empForOtherTask['status'] === 403, $empForOtherTask);

$empForOwnTask = ccrm_dev_spec_for_entity($pdo, $dev1Scope, 'task', 't-dev1');
$check('Employee for_entity on own task returns spec1 without client info', $empForOwnTask['ok'] && count($empForOwnTask['items']) === 1 && !array_key_exists('client_id', $empForOwnTask['items'][0]), $empForOwnTask);

// 5. Content update bumps version to v2 + notifies dev1 (NOT dev2) + sets has_update for dev1
$u2 = ccrm_dev_spec_update($pdo, $pmScope, $pm, $spec1Id, [
    'content' => $s1['spec']['content'] . "\n\n## Update v2\nPridané pole `tenant_id`.\n",
    'change_note' => 'Added tenant_id requirement',
]);
$check('Content update bumps version to v2', $u2['ok'] && $u2['spec']['current_version'] === 2, $u2);

$vers = ccrm_dev_spec_versions($pdo, $dev1Scope, $spec1Id);
$check('Version history has v2 and v1 with change_note', $vers['ok'] && count($vers['versions']) === 2 && $vers['versions'][0]['version'] === 2 && $vers['versions'][0]['change_note'] === 'Added tenant_id requirement', $vers);

$notifDev1 = (int)$pdo->query("SELECT COUNT(*) FROM `notifications` WHERE `user_id` = 'u-dev1' AND `kind` = 'dev_spec_updated'")->fetchColumn();
$notifDev2 = (int)$pdo->query("SELECT COUNT(*) FROM `notifications` WHERE `user_id` = 'u-dev2' AND `kind` = 'dev_spec_updated'")->fetchColumn();
$check('dev_spec_updated notified dev1 only', $notifDev1 === 1 && $notifDev2 === 0, ['dev1' => $notifDev1, 'dev2' => $notifDev2]);

$beforeRead = ccrm_dev_spec_for_entity($pdo, $dev1Scope, 'task', 't-dev1');
$check('dev1 sees has_update=true before reading v2', !empty($beforeRead['items'][0]['has_update']), $beforeRead);

$mr = ccrm_dev_spec_mark_read($pdo, $dev1Scope, $spec1Id, 2);
$afterRead = ccrm_dev_spec_for_entity($pdo, $dev1Scope, 'task', 't-dev1');
$check('mark_read clears has_update for dev1', $mr['ok'] && empty($afterRead['items'][0]['has_update']), $afterRead);

// 6. Pure-PHP Markdown & UTF-8 PDF export
$md = ccrm_dev_spec_export_markdown($u2['spec']);
$check('Markdown export includes metadata & diacritics', str_contains($md, "SPEC-{$year}-0001") && str_contains($md, 'v2') && str_contains($md, 'ľščťžýáíéúäôňďŕőűŐŰ'));

$pdf = ccrm_dev_spec_export_pdf($u2['spec']);
$check('PDF export starts with %PDF-1.4, ends with %%EOF, embeds Inter fonts & ToUnicode', str_starts_with($pdf, '%PDF-1.4') && str_contains($pdf, '%%EOF') && str_contains($pdf, '/InterRegular') && str_contains($pdf, '/InterBold') && str_contains($pdf, '/ToUnicode') && strlen($pdf) > 20000, 'len=' . strlen($pdf));

// 7. Attachments: reject bad extension / fake magic bytes; accept valid PNG & md
$badExt = ccrm_dev_spec_add_attachment($pdo, $pmScope, $pm, $spec1Id, 'evil.php', '<?php echo 1;');
$check('Attachment rejects .php', !$badExt['ok'] && $badExt['status'] === 400);

$badSig = ccrm_dev_spec_add_attachment($pdo, $pmScope, $pm, $spec1Id, 'fake.png', 'not a png');
$check('Attachment rejects spoofed .png', !$badSig['ok'] && $badSig['status'] === 400);

$validMd = ccrm_dev_spec_add_attachment($pdo, $pmScope, $pm, $spec1Id, 'notes.md', "# Notes\nHello SK: ľščťž");
$check('Attachment accepts valid .md', $validMd['ok'], $validMd);
$attId = $validMd['attachment']['id'];

$empAttOk = ccrm_dev_spec_get_attachment_file($pdo, $dev1Scope, $attId);
$empAttDeny = ccrm_dev_spec_get_attachment_file($pdo, $dev2Scope, $attId);
$check('Attachment download allowed for assigned dev1, 403 for unassigned dev2', $empAttOk['ok'] && !$empAttDeny['ok'] && $empAttDeny['status'] === 403);

// Clean up physical attachment
ccrm_dev_spec_delete_attachment($pdo, $pmScope, $pm, $attId);

// 8. Delete guards: linked hard-delete => 409; default delete => archive; unlinked hard-delete => recycle bin + audit
$hardLinked = ccrm_dev_spec_delete($pdo, $adminScope, $admin, $spec1Id, true);
$check('Hard delete of linked spec returns 409 Conflict', !$hardLinked['ok'] && $hardLinked['status'] === 409, $hardLinked);

$softDel = ccrm_dev_spec_delete($pdo, $adminScope, $admin, $spec1Id, false);
$check('Default delete archives spec1', $softDel['ok'] && $softDel['spec']['status'] === 'archived', $softDel);

$hardUnlinked = ccrm_dev_spec_delete($pdo, $adminScope, $admin, $spec2Id, true);
$tombCnt = (int)$pdo->query("SELECT COUNT(*) FROM `deleted_records` WHERE `entity` = 'dev_specs' AND `entity_id` = " . $pdo->quote($spec2Id))->fetchColumn();
$auditCnt = (int)$pdo->query("SELECT COUNT(*) FROM `audit_log` WHERE `action` = 'dev_spec.delete'")->fetchColumn();
$check('Hard delete of unlinked spec writes recycle bin + audit log', $hardUnlinked['ok'] && $tombCnt === 1 && $auditCnt >= 1, ['del' => $hardUnlinked, 'tomb' => $tombCnt, 'audit' => $auditCnt]);

echo "\n" . ($fails === 0 ? "ALL DEV SPECS DB TESTS PASSED.\n" : "{$fails} FAILURE(S).\n");
exit($fails === 0 ? 0 : 1);
