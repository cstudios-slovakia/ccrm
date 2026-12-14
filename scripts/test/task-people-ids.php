<?php
/**
 * Task people by user id (api/task_people.php, api/user_refs.php): migration, backfill report,
 * reviewed apply, old-client writes, a rename, a namesake. Runs against a THROWAWAY MySQL
 * database that it fills itself; it refuses any database whose name does not start with tmp_.
 * Outside `npm test` (needs PHP + MySQL), like scripts/test/license-verification.php.
 *
 *   docker exec -e PW=<root pw> -e DBHOST=<db ip> -e DBNAME=tmp_claude_x -e API_DIR=/path/to/api \
 *     crm php scripts/test/task-people-ids.php
 *
 * The database must exist and be empty (utf8mb4_unicode_ci); drop it afterwards.
 */
error_reporting(E_ALL); ini_set('display_errors', '1');
$api = rtrim(getenv('API_DIR') ?: __DIR__ . '/../../public/api', '/');
$db = getenv('DBNAME') ?: '';
if (strpos($db, 'tmp_') !== 0) { fwrite(STDERR, "DBNAME must name a throwaway database starting with tmp_\n"); exit(2); }
require $api . '/schema.php';
require_once $api . '/read_scope.php';
require_once $api . '/task_people.php';
$pdo = new PDO('mysql:host=' . (getenv('DBHOST') ?: '127.0.0.1') . ';dbname=' . $db . ';charset=utf8mb4', getenv('DBUSER') ?: 'root', getenv('PW') ?: '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
$ok = 0; $bad = 0;
function check($label, $cond) { global $ok, $bad; if ($cond) { $ok++; echo "PASS $label\n"; } else { $bad++; echo "FAIL $label\n"; } }

// ---- schema
{
    ccrm_apply_schema($pdo);
    echo "schema applied\n";
    // Simulate an install from before this change: drop the new columns, write old-format rows.
    $pdo->exec("ALTER TABLE tasks DROP COLUMN owner_id, DROP COLUMN created_by_id, DROP COLUMN completed_by_id");
    $pdo->exec("ALTER TABLE task_assignees DROP COLUMN user_id");
    $pdo->exec("ALTER TABLE task_reminder_log DROP COLUMN user_id");
    $pdo->exec("SET FOREIGN_KEY_CHECKS=0");
    foreach ([['u1','Dávid','d@x'],['u2','Erik','e@x'],['u3','Anna','a@x'],['u4','Eva','eva@x'],['u5','Éva','eva2@x']] as [$id,$n,$m]) {
        $pdo->prepare("INSERT INTO users (id,name,email,password_hash,role) VALUES (?,?,?,'x','Employee')")->execute([$id,$n,$m]);
    }
    $t = $pdo->prepare("INSERT INTO tasks (id,title,deadline,status,owner,created_by,completed_by,email_reminders_json) VALUES (?,?,'2026-12-31','todo',?,?,?,?)");
    $t->execute(['t1','Incident task','David','Roli',null,'{"David":"morning"}']);
    $t->execute(['t2','Erik task','Erik','Anna','Erik',null]);
    $t->execute(['t3','Eva task','Eva','Eva',null,null]);
    $t->execute(['t4','EVA task','EVA','Erik',null,null]);
    $t->execute(['t5','Deleted user task','Peter','Peter',null,null]);
    $a = $pdo->prepare("INSERT INTO task_assignees (task_id,user_name) VALUES (?,?)");
    foreach ([['t1','David'],['t2','Erik'],['t2','Anna'],['t3','Eva'],['t4','EVA'],['t5','Peter']] as $r) $a->execute($r);
    $pdo->prepare("INSERT INTO task_reminder_log (task_id,user_name,scheduled_for) VALUES ('t1','David','2026-12-01 08:00')")->execute();
    echo "legacy rows written\n";
}

// ---- migrate
{
    // A deploy: the fingerprint changed, so the migration runs.
    $pdo->exec("DELETE FROM system_settings WHERE `key` = 'SCHEMA_FINGERPRINT'");
    ccrm_apply_schema($pdo);
    $cols = $pdo->query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME IN ('owner_id','created_by_id','completed_by_id','user_id') AND TABLE_NAME IN ('tasks','task_assignees','task_reminder_log')")->fetchColumn();
    check('migration adds the 5 id columns', (int)$cols === 5);
    $r = $pdo->query("SELECT task_id, user_name, user_id FROM task_assignees ORDER BY task_id, user_name")->fetchAll();
    foreach ($r as $x) echo "  assignee {$x['task_id']} {$x['user_name']} -> " . var_export($x['user_id'], true) . "\n";
    $m = []; foreach ($r as $x) $m[$x['task_id'] . '/' . $x['user_name']] = $x['user_id'];
    check('exact match backfilled (Erik)', $m['t2/Erik'] === 'u2');
    check('exact match backfilled (Eva, although Éva exists)', $m['t3/Eva'] === 'u4');
    check('normalized match NOT written by the automatic migration (David)', $m['t1/David'] === null);
    check('ambiguous stays NULL (EVA)', $m['t4/EVA'] === null);
    check('deleted user stays NULL (Peter)', $m['t5/Peter'] === null);
}

// ---- report
{
    $rep = ccrm_task_people_backfill($pdo, ['exact', 'normalized'], false);
    foreach ($rep as $e) echo "  " . str_pad($e['name'], 8) . " " . str_pad($e['how'], 10) . " -> " . ($e['userId'] ?? '-') . " " . ($e['userName'] ?? '') . " " . json_encode($e['where']) . "\n";
    $by = []; foreach ($rep as $e) $by[$e['name']] = $e;
    check('report: David normalized to u1 Dávid', $by['David']['how'] === 'normalized' && $by['David']['userId'] === 'u1');
    check('report: EVA ambiguous', $by['EVA']['how'] === 'ambiguous');
    check('report: Peter, Roli unmatched', $by['Peter']['how'] === 'unmatched' && $by['Roli']['how'] === 'unmatched');
    check('report wrote nothing', $pdo->query("SELECT user_id FROM task_assignees WHERE task_id='t1'")->fetchColumn() === null);
}

// ---- read
{
    // Before the reviewed backfill: the read path still resolves "David" to Dávid.
    $rows = ccrm_task_assignee_rows($pdo);
    $t1 = $pdo->query("SELECT * FROM tasks WHERE id='t1'")->fetch();
    $p = ccrm_task_people_item($pdo, $t1, $rows['t1'] ?? []);
    echo '  t1 ' . json_encode($p, JSON_UNESCAPED_UNICODE) . "\n";
    check('t1 label is the current name', $p['assignedUsers'] === ['Dávid'] && $p['owner'] === 'Dávid');
    check('t1 ids', $p['assigneeIds'] === ['u1'] && $p['ownerId'] === 'u1' && $p['createdById'] === null && $p['createdBy'] === 'Roli');
    $scopeD = ['isAdmin' => false, 'permissions' => [], 'sessionUserId' => 'u1', 'sessionUserName' => 'Dávid', 'sessionUserEmail' => 'd@x'];
    check('Dávid can view t1 (the incident)', ccrm_can_view_task(['id' => 't1'] + $p, $scopeD));
    check('ccrm_visible_task_ids gives Dávid t1', isset(ccrm_visible_task_ids($pdo, $scopeD, ['t1', 't2'])['t1']) && !isset(ccrm_visible_task_ids($pdo, $scopeD, ['t1', 't2'])['t2']));
    $t5 = $pdo->query("SELECT * FROM tasks WHERE id='t5'")->fetch();
    $p5 = ccrm_task_people_item($pdo, $t5, $rows['t5'] ?? []);
    check('deleted user keeps the last known name, no id', $p5['assignedUsers'] === ['Peter'] && $p5['assigneeIds'] === [null]);
    $rem = ccrm_task_reminders_for_client($pdo, $t1['email_reminders_json']);
    check('legacy reminder key shown under the current name', isset(((array)$rem)['Dávid']));
}

// ---- apply
{
    $rep = ccrm_task_people_backfill($pdo, ['exact', 'normalized'], true);
    $w = 0; foreach ($rep as $e) $w += $e['written'];
    echo "  written $w\n";
    check('apply wrote David rows (assignee, owner, reminder log)', $pdo->query("SELECT user_id FROM task_assignees WHERE task_id='t1'")->fetchColumn() === 'u1'
        && $pdo->query("SELECT owner_id FROM tasks WHERE id='t1'")->fetchColumn() === 'u1'
        && $pdo->query("SELECT user_id FROM task_reminder_log WHERE task_id='t1'")->fetchColumn() === 'u1');
    $rep2 = ccrm_task_people_backfill($pdo, ['exact', 'normalized'], true);
    $w2 = 0; foreach ($rep2 as $e) $w2 += $e['written'];
    check('second run changes nothing', $w2 === 0);
    check('names kept', $pdo->query("SELECT user_name FROM task_assignees WHERE task_id='t1'")->fetchColumn() === 'David');
}

// ---- write
{
    // An old client: names only, the stale spelling.
    $prev = ccrm_task_people_previous($pdo, 't1');
    $out = ccrm_task_people_save_from_client($pdo, 't1', ['owner' => 'David', 'assignedUsers' => ['David', 'Erik']], false, 'Erik', 'u2', $prev);
    echo '  written ' . json_encode($out, JSON_UNESCAPED_UNICODE) . "\n";
    $r = $pdo->query("SELECT user_name, user_id FROM task_assignees WHERE task_id='t1' ORDER BY user_id")->fetchAll();
    check('old client names mapped to ids', array_column($r, 'user_id') === ['u1', 'u2']);
    check('owner_id kept for the stale owner name', $pdo->query("SELECT owner_id FROM tasks WHERE id='t1'")->fetchColumn() === 'u1');
    // Rename Dávid -> Dave: no cascade, one field.
    $pdo->exec("UPDATE users SET name='Dave' WHERE id='u1'");
    ccrm_user_ref_forget();
    $rows = ccrm_task_assignee_rows($pdo);
    $p = ccrm_task_people_item($pdo, $pdo->query("SELECT * FROM tasks WHERE id='t1'")->fetch(), $rows['t1']);
    check('after rename: label follows', $p['owner'] === 'Dave' && in_array('Dave', $p['assignedUsers'], true));
    $scope = ['isAdmin' => false, 'permissions' => [], 'sessionUserId' => 'u1', 'sessionUserName' => 'Dave', 'sessionUserEmail' => 'd@x'];
    check('after rename: still visible', isset(ccrm_visible_task_ids($pdo, $scope, ['t1'])['t1']));
    [$sql, $bind] = ccrm_task_scope_sql($scope, 't', $pdo);
    $st = $pdo->prepare("SELECT t.id FROM tasks t WHERE $sql ORDER BY t.id"); $st->execute($bind);
    check('after rename: scope SQL finds t1 only', $st->fetchAll(PDO::FETCH_COLUMN) === ['t1']);
    // An old tab still saying "David" (two renames ago).
    $prev = ccrm_task_people_previous($pdo, 't1');
    ccrm_task_people_save_from_client($pdo, 't1', ['owner' => 'David', 'assignedUsers' => ['David']], false, 'x', null, $prev);
    check('stale spelling from an old tab keeps the id', $pdo->query("SELECT user_id FROM task_assignees WHERE task_id='t1'")->fetchColumn() === 'u1');
    // A new account takes the old name: must not inherit anything.
    $pdo->exec("INSERT INTO users (id,name,email,password_hash,role) VALUES ('u6','David','new@x','x','Employee')");
    ccrm_user_ref_forget();
    $scope6 = ['isAdmin' => false, 'permissions' => [], 'sessionUserId' => 'u6', 'sessionUserName' => 'David', 'sessionUserEmail' => 'new@x'];
    check('a namesake does not inherit the task', !isset(ccrm_visible_task_ids($pdo, $scope6, ['t1'])['t1']));
    [$sql, $bind] = ccrm_task_scope_sql($scope6, 't', $pdo);
    $st = $pdo->prepare("SELECT t.id FROM tasks t WHERE $sql"); $st->execute($bind);
    check('a namesake: scope SQL finds nothing', $st->fetchAll(PDO::FETCH_COLUMN) === []);
    // A client with ids, picking the new David: the offered id wins over the stored row.
    $prev = ccrm_task_people_previous($pdo, 't1');
    ccrm_task_people_save_from_client($pdo, 't1', ['owner' => 'David', 'ownerId' => 'u6', 'assignedUsers' => ['David'], 'assigneeIds' => ['u6']], false, 'x', null, $prev);
    check('the offered id of a namesake is honoured', $pdo->query("SELECT user_id FROM task_assignees WHERE task_id='t1'")->fetchColumn() === 'u6' && $pdo->query("SELECT owner_id FROM tasks WHERE id='t1'")->fetchColumn() === 'u6');
    // Reminders re-keyed by id, read back under the current name.
    $json = ccrm_task_reminders_to_store($pdo, ['Dave' => 'morning', 'Ghost' => '1h'], null);
    echo "  stored reminders $json\n";
    check('reminders stored by id, unknown names kept', $json === '{"u1":"morning","Ghost":"1h"}');
    check('reminders read under current names', array_keys((array)ccrm_task_reminders_for_client($pdo, $json)) === ['Dave', 'Ghost']);
    // A deleted user's reaction or reminder shows their last name (kept beside their id on a task), not the id.
    $pdo->exec("INSERT INTO task_assignees (task_id,user_name,user_id) VALUES ('t1','Zoe','u9')");
    check('a deleted user reacts under their last name', ccrm_task_reactions_for_client($pdo, '{"👍":["u9","u1"]}') === ['👍' => ['Zoe', 'Dave']]);
    check('a deleted user reminder key under their last name', array_keys((array)ccrm_task_reminders_for_client($pdo, '{"u9":"1h"}')) === ['Zoe']);
    // Watchers: a renamed watcher keeps the id, a namesake gets their own, an unknown name stays null.
    require_once $api . '/ticket_people.php';
    check('ticket watcher ids follow a rename', ccrm_ticket_watcher_ids($pdo, ['Dave', 'Nobody'], ['David'], ['u1']) === ['u1', null]);
    $sp = ccrm_ticket_scope_people($pdo, 'u1', 'David', ['David', 'Nobody'], ['u1', null]);
    check('ticket scope: ids decide, names only for the unknown', $sp === ['ids' => ['u1'], 'names' => ['Nobody']]);
    // Two users with the very same name: the one picked by id wins over the one stored before, and both can be on a task.
    $pdo->exec("INSERT INTO users (id,name,email,password_hash,role) VALUES ('ja','Ján Novák','ja@x','x','Employee'),('jb','Ján Novák','jb@x','x','Employee')");
    ccrm_user_ref_forget();
    check('explicit id beats the stored namesake', ccrm_user_ref_resolve($pdo, 'Ján Novák', ['Ján Novák' => 'ja'], ['jb']) === 'jb');
    $pdo->exec("INSERT INTO tasks (id,title,deadline,status,owner,owner_id) VALUES ('tj','Two Jáns','2026-12-31','New','Ján Novák','ja')");
    ccrm_task_people_stamp($pdo, 'tj', ['owner' => 'Ján Novák'], ['owner' => 'jb'], ccrm_task_people_previous($pdo, 'tj'));
    check('stamp: owner_id becomes the picked namesake', $pdo->query("SELECT owner_id FROM tasks WHERE id='tj'")->fetchColumn() === 'jb');
    ccrm_task_assignee_insert($pdo, 'tj', 'Ján Novák', 'ja');
    ccrm_task_assignee_insert($pdo, 'tj', 'Ján Novák', 'jb');
    ccrm_task_assignee_insert($pdo, 'tj', 'Ján Novák', 'jb');
    $ids = $pdo->query("SELECT user_id FROM task_assignees WHERE task_id='tj' ORDER BY user_id")->fetchAll(PDO::FETCH_COLUMN);
    check('two namesakes can share a task (once each)', $ids === ['ja', 'jb']);
    check('both show under their current name', ccrm_task_people_item($pdo, $pdo->query("SELECT * FROM tasks WHERE id='tj'")->fetch(), ccrm_task_assignee_rows($pdo, ['tj'])['tj'])['assignedUsers'] === ['Ján Novák', 'Ján Novák']);
}
echo "\n$ok passed, $bad failed\n";
exit($bad > 0 ? 1 : 0);
