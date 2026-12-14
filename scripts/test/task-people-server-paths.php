<?php
/**
 * Task people by user id on the NON-MCP server paths (reminder cron, reactions, digest query,
 * dashboard grouping, recurring copy, follower resolution, assignee removal, delete guard).
 * Runs against a THROWAWAY MySQL database it fills itself; refuses a name not starting with tmp_.
 * Outside `npm test` (needs PHP + MySQL), like scripts/test/task-people-ids.php:
 *
 *   docker exec -e PW=<root pw> -e DBHOST=<db ip> -e DBNAME=tmp_claude_x -e API_DIR=/path/to/api \
 *     crm php scripts/test/task-people-server-paths.php
 */
error_reporting(E_ALL & ~E_DEPRECATED); ini_set('display_errors', '1');
$api = rtrim(getenv('API_DIR') ?: __DIR__ . '/../../public/api', '/');
$db = getenv('DBNAME') ?: '';
if (strpos($db, 'tmp_') !== 0) { fwrite(STDERR, "DBNAME must name a throwaway database starting with tmp_\n"); exit(2); }
require $api . '/schema.php';
require_once $api . '/read_scope.php';
require_once $api . '/task_people.php';
$pdo = new PDO('mysql:host=' . (getenv('DBHOST') ?: '127.0.0.1') . ';dbname=' . $db . ';charset=utf8mb4', getenv('DBUSER') ?: 'root', getenv('PW') ?: '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
$ok = 0; $bad = 0;
function check($label, $cond) { global $ok, $bad; if ($cond) { $ok++; echo "PASS $label\n"; } else { $bad++; echo "FAIL $label\n"; } }

ccrm_apply_schema($pdo);
$pdo->exec("SET FOREIGN_KEY_CHECKS=0");
foreach ([['u1','Dávid','d@x.test'],['u2','Erik','e@x.test'],['u3','Anna','a@x.test']] as [$id,$n,$m]) {
    $pdo->prepare("INSERT INTO users (id,name,email,password_hash,role) VALUES (?,?,?,'x','Employee')")->execute([$id,$n,$m]);
}
$mk = $pdo->prepare("INSERT INTO tasks (id,title,deadline,status,owner,owner_id,created_by,created_by_id,email_reminders_json) VALUES (?,?,?,'todo',?,?,?,?,?)");
$today = date('Y-m-d');

// ---- reminder cron: an id key and a legacy name key (the user was renamed, so the stored name is stale)
$mk->execute(['r1','By id',$today,'Dávid','u1','Erik','u2','{"u1":["morning"]}']);
$mk->execute(['r2','By old name',$today,'David',null,'Erik','u2','{"David":["morning"]}']);
$mk->execute(['r3','Ambiguous/unknown key',$today,'Erik','u2','Erik','u2','{"Nobody":["morning"]}']);
require_once $api . '/task_reminders.php';
$s = ccrm_process_task_reminders($pdo, $today . ' 23:00');
$logs = $pdo->query("SELECT task_id, user_name, user_id, status FROM task_reminder_log ORDER BY task_id")->fetchAll();
check('cron: id key delivered to the user', count(array_filter($logs, fn($l) => $l['task_id'] === 'r1' && $l['user_id'] === 'u1')) === 1);
check('cron: legacy name key (David) resolves to Dávid and logs his id', count(array_filter($logs, fn($l) => $l['task_id'] === 'r2' && $l['user_id'] === 'u1')) === 1);
check('cron: unknown key skipped', count(array_filter($logs, fn($l) => $l['task_id'] === 'r3')) === 0);
check('cron: log rows finished (sent/skipped, not stuck sending)', !array_filter($logs, fn($l) => $l['status'] === 'sending'));
$s2 = ccrm_process_task_reminders($pdo, $today . ' 23:00');
check('cron: second run sends nothing again', (int)$s2['sent'] === 0 && (int)$pdo->query("SELECT COUNT(*) FROM task_reminder_log")->fetchColumn() === count($logs));
// a rename between two runs must not send again
$pdo->exec("UPDATE users SET name = 'Dávid K' WHERE id = 'u1'"); ccrm_user_ref_forget();
ccrm_process_task_reminders($pdo, $today . ' 23:00');
check('cron: rename between runs does not duplicate the reminder', (int)$pdo->query("SELECT COUNT(*) FROM task_reminder_log")->fetchColumn() === count($logs));
$pdo->exec("UPDATE users SET name = 'Dávid' WHERE id = 'u1'"); ccrm_user_ref_forget();
// two people whose names the collation calls equal ("Dávid" u1, "David" u5), same task, same minute: both get it
$pdo->exec("INSERT INTO users (id,name,email,password_hash,role) VALUES ('u5','David','dd@x.test','x','Employee')"); ccrm_user_ref_forget();
$mk->execute(['r4','Namesakes',$today,'Erik','u2','Erik','u2','{"u1":["morning"],"u5":["morning"]}']);
ccrm_process_task_reminders($pdo, $today . ' 23:00');
$r4 = $pdo->query("SELECT user_id FROM task_reminder_log WHERE task_id = 'r4' ORDER BY user_id")->fetchAll(PDO::FETCH_COLUMN);
check('cron: collation-equal namesakes each get their reminder', $r4 === ['u1', 'u5']);
$pdo->exec("DELETE FROM users WHERE id = 'u5'"); $pdo->exec("DELETE FROM tasks WHERE id = 'r4'"); ccrm_user_ref_forget();

// ---- reactions
require_once $api . '/task_activity_lib.php';
$r = ccrm_toggle_reaction_map(null, '👍', 'Dávid', 'u1', $pdo);
check('reaction stored as the user id', json_decode($r['json'], true) === ['👍' => ['u1']]);
check('client gets the current name', ccrm_task_reactions_for_client($pdo, $r['json']) === ['👍' => ['Dávid']]);
$r2 = ccrm_toggle_reaction_map($r['json'], '👍', 'Dávid', 'u1', $pdo);
check('second toggle removes it', $r2['json'] === null);
$legacy = json_encode(['👍' => ['David', 'Erik']], JSON_UNESCAPED_UNICODE);
$r3 = ccrm_toggle_reaction_map($legacy, '👍', 'Dávid', 'u1', $pdo);
check('toggling over a legacy NAME entry removes it (no duplicate)', json_decode($r3['json'], true) === ['👍' => ['Erik']]);
$r4 = ccrm_toggle_reaction_map($legacy, '❤', 'Dávid', 'u1', $pdo);
check('other emoji adds the id beside legacy entries', json_decode($r4['json'], true)['❤'] === ['u1']);
$r5 = ccrm_toggle_reaction_map($legacy, '👍', 'Erik');
check('name-only call (message reactions) unchanged', json_decode($r5['json'], true) === ['👍' => ['David']]);

// ---- digest / involves query after a rename
$pdo->exec("INSERT INTO task_assignees (task_id,user_name,user_id) VALUES ('r1','David','u1')");
[$sql, $p] = ccrm_task_involves_sql($pdo, 't', 'u1', 'Dávid', false);
$ids = $pdo->prepare("SELECT t.id FROM tasks t WHERE $sql ORDER BY t.id"); $ids->execute($p);
check('involves by id finds the stored-old-name tasks', $ids->fetchAll(PDO::FETCH_COLUMN) === ['r1', 'r2']);
require_once $api . '/task_notify.php';
$people = ccrm_task_notify_people_ids($pdo, 'David', ['David'], 'u1', ['u1']);
check('notify people: stale name + id resolve to the one user', array_keys($people) === ['u1']);
$people = ccrm_task_notify_people_ids($pdo, 'David', []);
check('notify people: stale spelling alone still resolves (unique normalised match)', array_keys($people) === ['u1']);

// ---- followers
require_once $api . '/task_followers_lib.php';
$fol = ccrm_task_resolve_follower_ids($pdo, 'r2');
sort($fol);
check('followers: owner by stale name + creator resolve', $fol === ['u1', 'u2']);
$task = ccrm_task_followers_load_task($pdo, 'r1');
check('follower task has ids + current labels', $task['ownerId'] === 'u1' && $task['owner'] === 'Dávid' && $task['createdById'] === 'u2' && $task['assigneeIds'] === ['u1']);

// ---- dashboard grouping: renamed user is one group
$pdo->exec("UPDATE tasks SET owner='Dávid', owner_id='u1' WHERE id='r1'");
$pdo->exec("UPDATE tasks SET owner_id=NULL WHERE id='r2'"); // legacy row: name David, no id
$stmt = $pdo->prepare("SELECT `owner`, `owner_id`, COUNT(*) as `count` FROM `tasks` `t` WHERE " . ccrm_sql_real_tasks('t') . " GROUP BY `owner`, `owner_id`");
$stmt->execute();
$groups = [];
foreach ($stmt->fetchAll() as $row) {
    $oid = ccrm_user_ref_id_or_resolve($pdo, $row['owner_id'] ?? null, (string)$row['owner']);
    $k = $oid !== null ? 'id:' . $oid : 'name:' . $row['owner'];
    $groups[$k] = ($groups[$k] ?? 0) + (int)$row['count'];
}
check('dashboard: David + Dávid rows are one group of 2', ($groups['id:u1'] ?? 0) === 2);

// ---- recurring copy keeps ids
$pdo->exec("INSERT INTO task_assignees (task_id,user_name,user_id) VALUES ('r3','Anna','u3')");
ccrm_task_assignees_copy($pdo, 'r3', 'r4x');
check('assignee copy keeps the user id', $pdo->query("SELECT user_id FROM task_assignees WHERE task_id = 'r4x'")->fetchColumn() === 'u3');

// ---- assignee removal by id; owner reassignment sets owner_id
require_once $api . '/record_delete_lib.php';
$pdo->exec("INSERT INTO tasks (id,title,deadline,status,owner,owner_id) VALUES ('x1','Owned','$today','todo','David','u1')");
$pdo->exec("INSERT INTO task_assignees (task_id,user_name,user_id) VALUES ('x1','David','u1'), ('x1','Anna','u3')");
$removed = ccrm_remove_task_assignees($pdo, 'x1', ['Dávid']); // the name the user has NOW; the row was stored as David
$row = $pdo->query("SELECT owner, owner_id FROM tasks WHERE id='x1'")->fetch();
check('remove by current name finds the row stored under the old name', $removed === ['Dávid'] && (int)$pdo->query("SELECT COUNT(*) FROM task_assignees WHERE task_id='x1' AND user_id='u1'")->fetchColumn() === 0);
check('owner promoted to next assignee WITH owner_id', $row['owner'] === 'Anna' && $row['owner_id'] === 'u3');
$new = ccrm_task_unassign_owner($pdo, 'x1');
$row = $pdo->query("SELECT owner, owner_id FROM tasks WHERE id='x1'")->fetch();
check('unassign last owner clears owner and owner_id', $new === '' && $row['owner'] === '' && $row['owner_id'] === null);

// ---- delete guard: creator by id after a rename
$pdo->exec("INSERT INTO tasks (id,title,deadline,status,owner,created_by,created_by_id) VALUES ('d1','Mine','$today','todo','Erik','David','u1')");
$res = ccrm_delete_task_for_user($pdo, ['id' => 'u1', 'role' => 'Employee', 'email' => 'd@x.test'], 'd1');
check('delete guard: creator recognised by id although created_by holds the old name', !empty($res['ok']));

echo "\n$ok passed, $bad failed\n";
exit($bad ? 1 : 0);
