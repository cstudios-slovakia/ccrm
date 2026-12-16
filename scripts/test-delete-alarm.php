<?php
/**
 * Mass-deletion alarm (public/api/delete_alarm.php, docs/SYNC-SAFETY.md phase 3) on a REAL MySQL / MariaDB.
 * Run:  CCRM_TEST_DSN='mysql:host=127.0.0.1;dbname=ccrm_alarm_test;charset=utf8mb4' \
 *       CCRM_TEST_USER=root CCRM_TEST_PASS=secret php scripts/test-delete-alarm.php
 *       (npm run test:delete-alarm)
 *
 * Without CCRM_TEST_DSN it prints a note and exits 0. It REFUSES to run unless the database has no tables:
 * it installs the schema itself, so point it at a scratch database and drop it afterwards.
 *
 * Nothing is e-mailed: the sender is the test seam $GLOBALS['ccrm_delete_alarm_sender'], which records
 * the message. The deletions go through the real ccrm_delete_omitted() / ccrm_filter_mass_delete() of
 * sync_write_guards.php, so the hooks in them are what is under test. Roles are custom-named on purpose:
 * the recipients are chosen by permission, never by role name.
 */
$dsn = getenv('CCRM_TEST_DSN');
if (!$dsn) {
    echo "CCRM_TEST_DSN is not set - skipping the delete-alarm check.\n";
    exit(0);
}
date_default_timezone_set('Europe/Bratislava');
require_once dirname(__DIR__) . '/public/api/schema.php';
require_once dirname(__DIR__) . '/public/api/deleted_records.php';
require_once dirname(__DIR__) . '/public/api/sync_write_guards.php';

$fails = 0;
$check = function (string $name, bool $ok, $detail = '') use (&$fails): void {
    if (!$ok) $fails++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . ($ok ? '' : "\n       " . (is_string($detail) ? $detail : json_encode($detail, JSON_UNESCAPED_UNICODE))) . "\n";
};
$connect = function () use ($dsn): PDO {
    return new PDO($dsn, getenv('CCRM_TEST_USER') ?: null, getenv('CCRM_TEST_PASS') ?: null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
};
$pdo = $connect();
if ((int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()")->fetchColumn() > 0) {
    fwrite(STDERR, "Refusing: the database is not empty. Point CCRM_TEST_DSN at a scratch database.\n");
    exit(2);
}
foreach (ccrm_schema_statements() as $sql) {
    try { $pdo->exec($sql); } catch (\Throwable $e) { /* optional-feature tables may need data; the ones used here are what matter */ }
}

// Users and custom roles: only "Recepcia" may manage users (pm_managers); "Konzultant" may not.
$roles = [
    ['name' => 'Recepcia', 'permissions' => ['pm_managers' => 'edit']],
    ['name' => 'Konzultant', 'permissions' => ['leads' => 'edit']],
    // May edit the general settings but NOT open Settings -> Deleted records (that needs pm_managers): must not be mailed a link that answers 403.
    ['name' => 'Konfig', 'permissions' => ['general_config' => 'edit']],
];
$pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('ROLES_RBAC', ?)")->execute([json_encode($roles)]);
$pdo->exec("INSERT INTO `system_settings` (`key`, `value`) VALUES ('SYSTEM_LANGUAGE', 'sk')");
$users = [
    ['u-adm', 'Alena Adminová', 'adm@example.test', 'Admin', null],
    ['u-rec', 'Rita Recepčná', 'rec@example.test', 'Recepcia', json_encode(['language' => 'hu'])],
    ['u-kon', 'Konrád Konzultant', 'kon@example.test', 'Konzultant', null],
    ['u-nom', 'Nemá Mail', '', 'Admin', null],
    ['u-cfg', 'Karol Konfig', 'cfg@example.test', 'Konfig', null],
];
foreach ($users as [$id, $name, $email, $role, $meta]) {
    $pdo->prepare("INSERT INTO `users` (`id`, `name`, `email`, `password_hash`, `role`, `metadata_json`) VALUES (?, ?, ?, 'x', ?, ?)")
        ->execute([$id, $name, $email, $role, $meta]);
}
$_SESSION = ['ccrm_uid' => 'u-rec'];
$_SERVER['REMOTE_ADDR'] = '203.0.113.9';

$sent = [];
$GLOBALS['ccrm_delete_alarm_sender'] = function (array $config, string $to, string $subject, string $html) use (&$sent): void {
    $sent[] = ['to' => $to, 'subject' => $subject, 'html' => $html];
};
$GLOBALS['ccrm_delete_alarm_pdo'] = $connect; // the alarm's OWN connection, as in production
$logFile = tempnam(sys_get_temp_dir(), 'alarmlog');
ini_set('error_log', $logFile);
ini_set('log_errors', '1');
$logTail = fn(): string => (string)file_get_contents($logFile);

$seedLeads = function (int $n, string $prefix) use ($pdo): array {
    $ids = [];
    $ins = $pdo->prepare("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`) VALUES (?, ?, 'x', NOW())");
    for ($i = 1; $i <= $n; $i++) {
        $ids[] = $prefix . $i;
        $ins->execute([$prefix . $i, 'SECRET-NAME-' . $prefix . $i]);
    }
    return $ids;
};
$reset = function (?int $now = null) use ($pdo, &$sent): void {
    ccrm_delete_alarm_reset();
    $sent = [];
    $GLOBALS['ccrm_delete_alarm_now'] = $now ?? 1800000000;
    $pdo->exec("DELETE FROM `system_settings` WHERE `key` IN ('DELETE_ALARM_LAST_SENT', 'DELETE_ALARM_ENABLED', 'DELETE_ALARM_THRESHOLD', 'DELETE_ALARM_EMAILS')");
    $pdo->exec("DELETE FROM `leads`");
};
// The recipients by permission: Admin (any role name casing) and Recepcia (may open Deleted records); not Konzultant, not Konfig
// (general settings only: the e-mail's link would answer 403), not the user without an address.
$expectedRecipients = ['adm@example.test', 'rec@example.test'];

// 1. 21 deletions in one request -> exactly one e-mail (to each recipient once).
$reset();
$seedLeads(60, 'a');
$ids = array_map(fn($i) => "a$i", range(1, 21));
$removed = ccrm_delete_omitted($pdo, 'leads', $ids, null, [], false, true);
$run = ccrm_delete_alarm_run();
$check('21 deletions: all removed', count($removed) === 21);
$check('21 deletions: outcome sent', $run['outcome'] === 'sent' && $run['total'] === 21, $run);
$to = array_column($sent, 'to');
sort($to);
$check('21 deletions: one e-mail per recipient chosen by permission', $to === $expectedRecipients, $to);
$check('21 deletions: the e-mail says who, how many and from where', isset($sent[0])
    && strpos($sent[0]['html'], 'Rita Recepčná') !== false && strpos($sent[0]['html'], '21') !== false && strpos($sent[0]['html'], '203.0.113.9') !== false);
$check('21 deletions: no record contents in the e-mail', isset($sent[0]) && strpos($sent[0]['html'], 'SECRET') === false && strpos($sent[0]['subject'], 'SECRET') === false);
$byTo = array_column($sent, 'html', 'to');
$check('21 deletions: each recipient reads their own language (hu / sk)',
    isset($byTo['rec@example.test'], $byTo['adm@example.test'])
    && strpos($byTo['rec@example.test'], 'Mikor') !== false && strpos($byTo['adm@example.test'], 'Kedy') !== false);
$check('21 deletions: product name from the constant, entity named for humans',
    isset($sent[0]) && strpos($sent[0]['subject'], KOPERNIQ_PRODUCT_NAME) === 0 && strpos($byTo['adm@example.test'], 'Leady a klienti') !== false);
$check('21 deletions: audit entry written', (int)$pdo->query("SELECT COUNT(*) FROM `audit_log` WHERE `action` = 'mass_delete.alarm_sent'")->fetchColumn() === 1);

// 2. 20 deletions -> nothing.
$reset();
$seedLeads(60, 'b');
$removed = ccrm_delete_omitted($pdo, 'leads', array_map(fn($i) => "b$i", range(1, 20)), null, [], false, true);
$run = ccrm_delete_alarm_run();
$check('20 deletions: removed but no e-mail', count($removed) === 20 && $run['outcome'] === 'none' && $sent === [], $run);

// 3. A refusal -> one e-mail, nothing deleted.
$reset();
$seedLeads(30, 'c');
$removed = ccrm_delete_omitted($pdo, 'leads', array_map(fn($i) => "c$i", range(1, 30)), null, [], false, false);
$run = ccrm_delete_alarm_run();
$check('refusal: the breaker kept every row', $removed === [] && (int)$pdo->query("SELECT COUNT(*) FROM `leads`")->fetchColumn() === 30);
$check('refusal: one e-mail per recipient, says refused', $run['outcome'] === 'sent' && count($sent) === 2 && strpos($sent[0]['html'], '30') !== false, $run);
$check('refusal: the subject is the refusal one', isset($sent[0]) && (stripos($sent[0]['subject'], 'zamietnut') !== false || stripos($sent[0]['subject'], 'elutas') !== false), $sent[0]['subject'] ?? '');
$check('a refusal of a single row is not an alarm (the everyday breaker)', (function () use ($pdo, $reset, &$sent) {
    $reset();
    ccrm_delete_alarm_refused('leads', 1, 1);
    return ccrm_delete_alarm_run()['outcome'] === 'none' && $sent === [];
})());

// 4. Two alarms within 10 minutes -> one e-mail, one suppressed line (error log + audit log).
$reset();
$seedLeads(100, 'd');
ccrm_delete_omitted($pdo, 'leads', array_map(fn($i) => "d$i", range(1, 25)), null, [], false, true);
$first = ccrm_delete_alarm_run();
$firstCount = count($sent);
ccrm_delete_alarm_reset();
$GLOBALS['ccrm_delete_alarm_now'] += 120;
ccrm_delete_omitted($pdo, 'leads', array_map(fn($i) => "d$i", range(26, 50)), null, [], false, true);
$second = ccrm_delete_alarm_run();
$check('two alarms in 10 minutes: the first e-mails, the second is suppressed',
    $first['outcome'] === 'sent' && $second['outcome'] === 'suppressed' && count($sent) === $firstCount && $firstCount === 2, [$first, $second]);
$check('suppressed alarm is logged (error log and audit log)', strpos($logTail(), 'suppressed') !== false
    && (int)$pdo->query("SELECT COUNT(*) FROM `audit_log` WHERE `action` = 'mass_delete.alarm_suppressed'")->fetchColumn() === 1);
ccrm_delete_alarm_reset();
$GLOBALS['ccrm_delete_alarm_now'] += 601;
ccrm_delete_omitted($pdo, 'leads', ['d51', 'd52', 'd53', 'd54', 'd55', 'd56', 'd57', 'd58', 'd59', 'd60'], null, [], false, true);
$check('10 minutes later, 10 deletions are still under the threshold', ccrm_delete_alarm_run()['outcome'] === 'none');
$seedLeads(40, 'e');
ccrm_delete_alarm_reset();
$GLOBALS['ccrm_delete_alarm_now'] += 5;
ccrm_delete_omitted($pdo, 'leads', array_map(fn($i) => "e$i", range(1, 25)), null, [], false, true);
$check('after the window an alarm is e-mailed again', ccrm_delete_alarm_run()['outcome'] === 'sent');

// 5. A request that rolled back -> nothing was deleted, nothing is reported.
$reset();
$seedLeads(60, 'f');
$tx = $connect();
$tx->beginTransaction();
$removed = ccrm_delete_omitted($tx, 'leads', array_map(fn($i) => "f$i", range(1, 30)), null, [], false, true);
$tx->rollBack();
$run = ccrm_delete_alarm_run();
$check('rolled back: the request noted 30 deletions but none are gone -> no e-mail',
    count($removed) === 30 && $run['outcome'] === 'none' && $sent === [] && (int)$pdo->query("SELECT COUNT(*) FROM `leads`")->fetchColumn() === 60, $run);
// Same request, committed: it is reported (the check above is not just "never e-mails").
$reset();
$seedLeads(60, 'g');
$tx = $connect();
$tx->beginTransaction();
ccrm_delete_omitted($tx, 'leads', array_map(fn($i) => "g$i", range(1, 30)), null, [], false, true);
$tx->commit();
$check('committed: the same 30 deletions are reported', ccrm_delete_alarm_run()['outcome'] === 'sent');
// While the caller's transaction is still open at shutdown the alarm must not see (or wait on) it.
$reset();
$seedLeads(60, 'h');
$tx = $connect();
$tx->beginTransaction();
ccrm_delete_omitted($tx, 'leads', array_map(fn($i) => "h$i", range(1, 30)), null, [], false, true);
$run = ccrm_delete_alarm_run();
$tx->rollBack();
$check('uncommitted at shutdown: not reported as deleted', $run['outcome'] === 'none', $run);

// Settings and the other ways out.
$reset();
$seedLeads(60, 'i');
$pdo->exec("INSERT INTO `system_settings` (`key`, `value`) VALUES ('DELETE_ALARM_THRESHOLD', '8')");
ccrm_delete_omitted($pdo, 'leads', array_map(fn($i) => "i$i", range(1, 9)), null, [], false, true);
$check('threshold setting is honoured (9 > 8)', ccrm_delete_alarm_run()['outcome'] === 'sent');

$reset();
$seedLeads(60, 'j');
$pdo->exec("INSERT INTO `system_settings` (`key`, `value`) VALUES ('DELETE_ALARM_ENABLED', '0')");
ccrm_delete_omitted($pdo, 'leads', array_map(fn($i) => "j$i", range(1, 30)), null, [], false, true);
$check('switched off: nothing e-mailed', ccrm_delete_alarm_run()['outcome'] === 'disabled' && $sent === []);

$reset();
$seedLeads(60, 'k');
$pdo->exec("INSERT INTO `system_settings` (`key`, `value`) VALUES ('DELETE_ALARM_EMAILS', 'boss@example.test; broken, adm@example.test')");
ccrm_delete_omitted($pdo, 'leads', array_map(fn($i) => "k$i", range(1, 30)), null, [], false, true);
ccrm_delete_alarm_run();
$to = array_column($sent, 'to');
sort($to);
$check('extra addresses are added once, invalid ones dropped', $to === ['adm@example.test', 'boss@example.test', 'rec@example.test'], $to);

$reset();
$seedLeads(60, 'l');
unset($GLOBALS['ccrm_delete_alarm_sender']);
ccrm_delete_omitted($pdo, 'leads', array_map(fn($i) => "l$i", range(1, 30)), null, [], false, true);
$run = ccrm_delete_alarm_run();
$check('no outgoing mail server: logged, nothing sent, slot not used', $run['outcome'] === 'no_smtp'
    && strpos($logTail(), 'no outgoing mail server') !== false
    && (int)$pdo->query("SELECT COUNT(*) FROM `system_settings` WHERE `key` = 'DELETE_ALARM_LAST_SENT'")->fetchColumn() === 0);

$GLOBALS['ccrm_delete_alarm_sender'] = function (): void { throw new \RuntimeException('smtp down'); };
$reset();
$seedLeads(60, 'm');
ccrm_delete_omitted($pdo, 'leads', array_map(fn($i) => "m$i", range(1, 30)), null, [], false, true);
$run = ccrm_delete_alarm_run();
$check('every send failed: the slot is given back so the next alarm is not suppressed', $run['outcome'] === 'send_failed'
    && (int)$pdo->query("SELECT COUNT(*) FROM `system_settings` WHERE `key` = 'DELETE_ALARM_LAST_SENT'")->fetchColumn() === 0);

// A table without a tombstone (users) still counts.
$GLOBALS['ccrm_delete_alarm_sender'] = function (array $c, string $to, string $s, string $h) use (&$sent): void { $sent[] = ['to' => $to, 'subject' => $s, 'html' => $h]; };
$reset();
$ins = $pdo->prepare("INSERT INTO `users` (`id`, `name`, `email`, `password_hash`, `role`) VALUES (?, ?, ?, 'x', 'Konzultant')");
$tmp = [];
for ($i = 1; $i <= 60; $i++) { $tmp[] = "tmpu$i"; $ins->execute(["tmpu$i", "T$i", "tmpu$i@example.test"]); }
ccrm_delete_omitted($pdo, 'users', array_slice($tmp, 0, 22), null, [], true, true);
$run = ccrm_delete_alarm_run();
$check('table without tombstone (users) is counted too', $run['outcome'] === 'sent' && $run['total'] === 22, $run);

// A request that rolled back with MORE than the 2000 verified ids: nothing was deleted, so nothing is reported.
// (The ids beyond the first 2000 are only counted; counting them as deleted made a false alarm.)
$GLOBALS['ccrm_delete_alarm_sender'] = function (array $c, string $to, string $s, string $h) use (&$sent): void { $sent[] = ['to' => $to, 'subject' => $s, 'html' => $h]; };
$reset();
$bulk = $pdo->prepare("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`) VALUES " . implode(',', array_fill(0, 500, "(?, 'bulk', 'x', NOW())")));
$bigIds = [];
for ($chunk = 0; $chunk < 6; $chunk++) {
    $vals = [];
    for ($i = 1; $i <= 500; $i++) { $id = 'n' . ($chunk * 500 + $i); $vals[] = $id; if ($chunk * 500 + $i <= 2100) $bigIds[] = $id; }
    $bulk->execute($vals);
}
$tx = $connect();
$tx->beginTransaction();
$removed = ccrm_delete_omitted($tx, 'leads', $bigIds, null, [], false, true);
$tx->rollBack();
$run = ccrm_delete_alarm_run();
$check('rolled back with 2100 ids (over the 2000 verified): no e-mail, no false alarm',
    count($removed) === 2100 && $run['outcome'] === 'none' && $run['total'] === 0 && $sent === [] && (int)$pdo->query("SELECT COUNT(*) FROM `leads`")->fetchColumn() === 3000, $run);
ccrm_delete_alarm_reset();
$tx = $connect();
$tx->beginTransaction();
ccrm_delete_omitted($tx, 'leads', $bigIds, null, [], false, true);
$tx->commit();
$run = ccrm_delete_alarm_run();
$check('committed: the same 2100 deletions are reported in full (the unverified ones count too)', $run['outcome'] === 'sent' && $run['total'] === 2100, $run);

// An MCP / CLI delete has no session: the e-mail names the actor the tombstone was written for, not "unknown".
$reset();
$seedLeads(40, 'p');
unset($_SESSION['ccrm_uid']);
unset($GLOBALS['sessionUser'], $GLOBALS['sessionUserName']);
ccrm_deleted_set_actor(['id' => 'u-adm', 'name' => 'Alena Adminová', 'email' => 'adm@example.test']);
ccrm_delete_omitted($pdo, 'leads', array_map(fn($i) => "p$i", range(1, 25)), null, [], false, true);
$run = ccrm_delete_alarm_run();
$check('MCP/CLI delete: the alarm names the actor', $run['outcome'] === 'sent' && isset($sent[0]) && strpos($sent[0]['html'], 'Alena Adminová') !== false && strpos($sent[0]['html'], 'neznámy') === false, $sent[0]['html'] ?? $run);
unset($GLOBALS['ccrm_deleted_actor']);
$_SESSION['ccrm_uid'] = 'u-rec';

// The send loop stops starting new e-mails once its wall-clock budget is used up (a slow SMTP server must not hold a worker).
$reset();
$seedLeads(60, 'w');
$mailed = [];
$GLOBALS['ccrm_delete_alarm_sender'] = function (array $c, string $to, string $s, string $h) use (&$mailed): void { $mailed[] = $to; usleep(1300000); };
$GLOBALS['ccrm_delete_alarm_send_seconds'] = 1;
ccrm_delete_omitted($pdo, 'leads', array_map(fn($i) => "w$i", range(1, 25)), null, [], false, true);
$run = ccrm_delete_alarm_run();
unset($GLOBALS['ccrm_delete_alarm_send_seconds']);
$check('send budget: the first e-mail goes, the second is not started once the budget is spent', $run['outcome'] === 'sent' && count($mailed) === 1 && strpos($logTail(), 'send budget') !== false, [$run, $mailed]);

// The real shutdown path: a child PHP process deletes 25 records and simply ends. The registered
// shutdown function (not a direct call) must decide and send, after the child's output.
$reset();
$seedLeads(60, 'z');
$GLOBALS['ccrm_delete_alarm_sender'] = function (array $c, string $to, string $s, string $h) use (&$sent): void { $sent[] = ['to' => $to, 'subject' => $s, 'html' => $h]; };
$childFile = tempnam(sys_get_temp_dir(), 'alarmchild') . '.php';
$outFile = tempnam(sys_get_temp_dir(), 'alarmout');
file_put_contents($childFile, '<?php
date_default_timezone_set("Europe/Bratislava");
$root = ' . var_export(dirname(__DIR__), true) . ';
require_once $root . "/public/api/schema.php";
require_once $root . "/public/api/deleted_records.php";
require_once $root . "/public/api/sync_write_guards.php";
$connect = function () { return new PDO(getenv("CCRM_TEST_DSN"), getenv("CCRM_TEST_USER") ?: null, getenv("CCRM_TEST_PASS") ?: null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]); };
$GLOBALS["ccrm_delete_alarm_pdo"] = $connect;
$GLOBALS["ccrm_delete_alarm_sender"] = function ($c, $to, $s, $h) { file_put_contents(getenv("ALARM_OUT"), $to . "\n", FILE_APPEND); };
$_SESSION = ["ccrm_uid" => "u-rec"];
$pdo = $connect();
ccrm_delete_omitted($pdo, "leads", array_map(function ($i) { return "z" . $i; }, range(1, 25)), null, [], false, true);
echo "response sent\n";
');
$out = (string)shell_exec('ALARM_OUT=' . escapeshellarg($outFile) . ' ' . escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($childFile) . ' 2>&1');
$mailed = array_filter(explode("\n", (string)file_get_contents($outFile)));
sort($mailed);
$check('real shutdown function: the process ends, then one e-mail per recipient goes out', trim($out) === 'response sent' && array_values($mailed) === $expectedRecipients, [$out, $mailed]);
@unlink($childFile);
@unlink($outFile);

ccrm_delete_alarm_reset(); // nothing left for the real shutdown of this script
@unlink($logFile);
echo $fails === 0 ? "\nAll delete-alarm checks passed.\n" : "\n$fails delete-alarm check(s) FAILED.\n";
exit($fails === 0 ? 0 : 1);
