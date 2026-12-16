<?php
/**
 * Record versions (docs/SYNC-SAFETY.md phase 6) on a REAL MySQL / MariaDB: a stale save is refused
 * and leaves the row and its child list alone, a fresh one is accepted and bumps the version, two saves
 * in a row, a new record, a legacy row at version 0, a writer outside sync.php (helper and the real
 * lead-categories writer), the pull's snapshot, and the healing of a table from before the column.
 * Run:  CCRM_TEST_DSN='mysql:host=127.0.0.1;dbname=tmp_versions;charset=utf8mb4' \
 *       CCRM_TEST_USER=root CCRM_TEST_PASS=secret php scripts/test-record-versions-db.php
 *       (npm run test:record-versions:db)
 *
 * Without CCRM_TEST_DSN it prints a note and exits 0. It REFUSES to run unless the database has no
 * tables: it installs the schema itself, so point it at a scratch database and drop it afterwards.
 */
$dsn = getenv('CCRM_TEST_DSN');
if (!$dsn) {
    echo "CCRM_TEST_DSN is not set - skipping the database check (npm run test:record-versions:db).\n";
    exit(0);
}
date_default_timezone_set('Europe/Bratislava');
$root = dirname(__DIR__) . '/public/api';
require_once $root . '/brand.php';
require_once $root . '/schema.php';
require_once $root . '/record_versions.php';
require_once $root . '/lead_attributes.php';

// Child mode: a second connection that runs ONE save's locking step and prints what it was told (the concurrency cases below).
if (getenv('CCRM_RV_CHILD')) {
    $c = new PDO($dsn, getenv('CCRM_TEST_USER') ?: null, getenv('CCRM_TEST_PASS') ?: null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $payload = ['projects' => [['id' => getenv('CCRM_RV_CHILD_ID'), 'name' => 'child', 'managers' => []]], 'recordBase' => ['projects' => [getenv('CCRM_RV_CHILD_ID') => (int)getenv('CCRM_RV_CHILD_BASE')]]];
    $conf = [];
    $t0 = microtime(true);
    ccrm_rv_probe($c, $payload);
    $c->beginTransaction();
    ccrm_rv_begin($c, $payload, $conf);
    $c->commit();
    echo json_encode(['conflicts' => $conf, 'left' => count($payload['projects']), 'waited' => round(microtime(true) - $t0, 2)]);
    exit(0);
}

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

$val = fn(string $sql, array $p = []) => (function () use ($pdo, $sql, $p) { $s = $pdo->prepare($sql); $s->execute($p); return $s->fetchColumn(); })();
$ver = fn(string $table, string $id) => (int)$val("SELECT `version` FROM `{$table}` WHERE `id` = ?", [$id]);

/**
 * One save as sync.php runs it: begin, the writes the loops would make for the records left in the
 * payload, finish. $write receives the payload after the refusals. Returns [conflicts, versions, payload].
 */
$save = function (array $payload, callable $write) use ($pdo): array {
    $conflicted = [];
    $pdo->beginTransaction();
    ccrm_rv_begin($pdo, $payload, $conflicted);
    $write($payload);
    $versions = ccrm_rv_finish($pdo);
    $pdo->commit();
    return [$conflicted, $versions, $payload];
};
$renameProject = function (array $payload) use ($pdo): void {
    foreach ($payload['projects'] ?? [] as $p) {
        $pdo->prepare("UPDATE `projects` SET `name` = ? WHERE `id` = ?")->execute([$p['name'], $p['id']]);
        $pdo->prepare("DELETE FROM `project_managers` WHERE `project_id` = ?")->execute([$p['id']]);
        foreach ($p['managers'] ?? [] as $m) $pdo->prepare("INSERT INTO `project_managers` (`project_id`, `user_id`) VALUES (?, ?)")->execute([$p['id'], $m]);
    }
};

// ---- Schema: the column is on every table of the registry, and a table from before it is healed.
foreach (ccrm_rv_tables() as $key => $table) {
    $check("column {$table}.version exists", ccrm_column_exists($pdo, $table, 'version'));
}
$pdo->exec('ALTER TABLE `orders` DROP COLUMN `version`');
ccrm_rv_columns($pdo, true);
$check('without the column a bump is a quiet no-op', (function () use ($pdo) { ccrm_bump_version($pdo, 'orders', 'nope'); return true; })());
ccrm_heal_record_versions($pdo, ['orders', 'leads']);
$check('an old table is healed on the save that carries it', ccrm_column_exists($pdo, 'orders', 'version'));
ccrm_heal_record_versions($pdo);
$check('healing twice changes nothing', ccrm_column_exists($pdo, 'orders', 'version'));

// ---- Data.
$pdo->exec("INSERT INTO `users` (`id`, `name`, `email`, `password_hash`, `role`) VALUES ('u-a', 'Ann', 'ann@example.test', 'x', 'Admin'), ('u-b', 'Bob', 'bob@example.test', 'x', 'Admin')");
$pdo->exec("INSERT INTO `project_types` (`id`, `name`, `icon`, `color`, `attributes_json`) VALUES ('pt-1', 'Build', 'x', '#fff', '[]')");
$pdo->exec("INSERT INTO `projects` (`id`, `name`, `project_type_id`) VALUES ('p-1', 'Roof', 'pt-1'), ('p-2', 'Fence', 'pt-1')");
$pdo->exec("INSERT INTO `project_managers` (`project_id`, `user_id`) VALUES ('p-1', 'u-a')");
$pdo->exec("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`) VALUES ('l-1', 'Acme', 'Ann', CURDATE())");
$check('a legacy row starts at version 0', $ver('projects', 'p-1') === 0 && $ver('leads', 'l-1') === 0);

// ---- A tab that pulled version 0 may write; the version moves to 1 and is reported.
[$conf, $vers] = $save(['projects' => [['id' => 'p-1', 'name' => 'Roof A', 'managers' => ['u-a', 'u-b']]], 'recordBase' => ['projects' => ['p-1' => 0]]], $renameProject);
$check('legacy version 0: the write is accepted', $conf === [] && $val("SELECT `name` FROM projects WHERE id = 'p-1'") === 'Roof A');
$check('...and the version is 1, reported to the tab', $ver('projects', 'p-1') === 1 && ($vers['projects']['p-1'] ?? null) === 1, $vers);
$check('...its child list was rewritten', (int)$val("SELECT COUNT(*) FROM project_managers WHERE project_id = 'p-1'") === 2);

// ---- Two saves in a row: the second carries what the first answered.
[$conf, $vers] = $save(['projects' => [['id' => 'p-1', 'name' => 'Roof B', 'managers' => ['u-a', 'u-b']]], 'recordBase' => ['projects' => ['p-1' => 1]]], $renameProject);
$check('a second save with the adopted version is accepted', $conf === [] && $ver('projects', 'p-1') === 2 && ($vers['projects']['p-1'] ?? null) === 2, [$conf, $vers]);

// ---- A stale tab: another writer moved the record on (here: a project timeline append via the helper).
$pdo->prepare("UPDATE `projects` SET `name` = 'Roof C' WHERE `id` = 'p-1'")->execute();
ccrm_bump_version($pdo, 'projects', 'p-1');
$check('a writer outside sync bumps the version', $ver('projects', 'p-1') === 3);
[$conf, $vers, $left] = $save(['projects' => [['id' => 'p-1', 'name' => 'Stale title', 'managers' => ['u-b']], ['id' => 'p-2', 'name' => 'Fence 2', 'managers' => []]], 'recordBase' => ['projects' => ['p-1' => 2, 'p-2' => 0]]], $renameProject);
$check('a stale record is refused and reported as a conflict', ($conf['projects'] ?? []) === ['p-1'], $conf);
$check('...its row is untouched', $val("SELECT `name` FROM projects WHERE id = 'p-1'") === 'Roof C' && $ver('projects', 'p-1') === 3);
$check('...and so is its child list', (int)$val("SELECT COUNT(*) FROM project_managers WHERE project_id = 'p-1'") === 2 && (int)$val("SELECT COUNT(*) FROM project_managers WHERE project_id = 'p-1' AND user_id = 'u-b'") === 1);
$check('...it is not in the answer\'s versions', !isset($vers['projects']['p-1']), $vers);
$check('...the fresh record of the same save is written', $val("SELECT `name` FROM projects WHERE id = 'p-2'") === 'Fence 2' && count($left['projects']) === 1);

// ---- No base: an older bundle. Nothing is compared here (the clock guard of sync.php stays), the write lands.
[$conf] = $save(['projects' => [['id' => 'p-2', 'name' => 'Fence 3', 'managers' => []]]], $renameProject);
$check('a save with no recordBase is not refused by the version', $conf === [] && $val("SELECT `name` FROM projects WHERE id = 'p-2'") === 'Fence 3');
[$conf, $vers] = $save(['projects' => [['id' => 'p-2', 'name' => 'Fence 3', 'managers' => []]]], $renameProject);
$check('re-sending an unchanged record does not move its version', $ver('projects', 'p-2') === 2, $ver('projects', 'p-2'));

// ---- A record the server does not have yet is an insert, with or without a base.
[$conf, $vers] = $save(['leads' => [['id' => 'l-new', 'name' => 'Newbie']], 'recordBase' => ['leads' => ['l-new' => 5]]], function (array $p) use ($pdo) {
    foreach ($p['leads'] as $l) $pdo->prepare("INSERT INTO `leads` (`id`, `name`, `owner`, `created_at`) VALUES (?, ?, 'Ann', CURDATE())")->execute([$l['id'], $l['name']]);
});
$check('a new record is inserted whatever base it names', $conf === [] && $val("SELECT `name` FROM leads WHERE id = 'l-new'") === 'Newbie');
$check('...its first version is reported', ($vers['leads']['l-new'] ?? 0) >= 1, $vers);

// ---- A child-only change counts (a stale tab holding an older copy of the parent is refused afterwards).
[$conf, $vers] = $save(['leads' => [['id' => 'l-1', 'name' => 'Acme']], 'recordBase' => ['leads' => ['l-1' => 0]]], function () use ($pdo) {
    $pdo->exec("INSERT IGNORE INTO `lead_categories` (`lead_id`, `category_name`) VALUES ('l-1', 'Retail')");
    ccrm_rv_mark('leads', 'l-1');
});
$check('a record the tab carried a base for is counted as written', $ver('leads', 'l-1') === 1 && ($vers['leads']['l-1'] ?? null) === 1, $vers);

// ---- The real writer of lead categories (api/lead_attributes.php) bumps the lead.
ccrm_replace_lead_categories($pdo, 'l-1', ['VIP', 'Retail']);
$check('ccrm_replace_lead_categories bumps the lead it rewrites', $ver('leads', 'l-1') === 2, $ver('leads', 'l-1'));
[$conf] = $save(['leads' => [['id' => 'l-1', 'name' => 'Stale Acme']], 'recordBase' => ['leads' => ['l-1' => 1]]], function () {});
$check('...so a tab holding the earlier version is refused', ($conf['leads'] ?? []) === ['l-1'], $conf);

// ---- A row the save DERIVED (a salary expense, a ticket a completed task resolved) is bumped, never handed to the tab.
// The tab has not seen that content: a version it adopted would let its next edit of the row overwrite it from a stale copy.
$vL1 = $ver('leads', 'l-1'); $vNew = $ver('leads', 'l-new');
[$conf, $vers] = $save(['leads' => [['id' => 'l-1', 'name' => 'Acme']], 'recordBase' => ['leads' => ['l-1' => $vL1]]], function () use ($pdo) {
    $pdo->exec("UPDATE `leads` SET `name` = 'Derived by the server' WHERE `id` = 'l-new'");
    ccrm_rv_mark('leads', 'l-new', true);
});
$check('a row the save derived is bumped on the server', $ver('leads', 'l-new') === $vNew + 1, [$ver('leads', 'l-new'), $vNew]);
$check('...but its version is NOT in the answer (the tab never saw that content)', !isset($vers['leads']['l-new']), $vers);
$check('...the answer tells the tab to drop its base for it (recordVersionsDrop)', (ccrm_rv_drops()['leads'] ?? []) === ['l-new'], ccrm_rv_drops());
$check('...while the record the tab carried and proved is still reported', isset($vers['leads']['l-1']), $vers);
// A row marked as a child change of a record the tab authored (the invoice lines of the invoice it sent) is the tab's own content: reported.
[$conf, $vers] = $save(['leads' => [['id' => 'l-1', 'name' => 'Acme']], 'recordBase' => ['leads' => ['l-1' => $ver('leads', 'l-1')]]], function () use ($pdo) { ccrm_rv_mark('leads', 'l-1'); });
$check('a child-list mark (not derived) of a record the tab sent is reported and drops nothing', isset($vers['leads']['l-1']) && ccrm_rv_drops() === [], [$vers, ccrm_rv_drops()]);

// ---- Ids: a numeric id and a base sent as text.
$pdo->exec("INSERT INTO `projects` (`id`, `name`, `project_type_id`) VALUES ('77', 'Numeric', 'pt-1')");
[$conf] = $save(['projects' => [['id' => 77, 'name' => 'Numeric 2', 'managers' => []]], 'recordBase' => ['projects' => ['77' => '0']]], $renameProject);
$check('a numeric id and a text base are matched', $conf === [] && $val("SELECT `name` FROM projects WHERE id = '77'") === 'Numeric 2');

// ---- The pull.
ccrm_rv_pull_begin($pdo);
$pulled = ccrm_rv_pull_end(['projects' => [['id' => 'p-1'], ['id' => 'ghost']], 'leads' => []]);
$check('a pull returns the version of the records it returns, and nothing else', ($pulled->projects->{'p-1'} ?? null) === 3 && !isset($pulled->projects->ghost) && !isset($pulled->leads) && !isset($pulled->orders), json_encode($pulled));

// ---- A refused record is never "silently" written by a later loop: it is gone from the payload.
[$conf, , $left] = $save(['projects' => [['id' => 'p-1', 'name' => 'x', 'managers' => []]], 'recordBase' => ['projects' => ['p-1' => 0]]], $renameProject);
$check('a refused record is removed from the payload the loops see', count($left['projects']) === 0 && ($conf['projects'] ?? []) === ['p-1']);

// ================================================================================================================
// False refusals (review of phase 6): a refused save is discarded when the tab re-pulls, so every case here is a
// way a tab used to be refused for nothing.
// ================================================================================================================

// ---- A save that wrote nothing is not a write: a viewer's tab pushing local normalisations must not refuse the editors.
$lead = function (string $id) use ($pdo) { return $pdo->query("SELECT * FROM leads WHERE id = " . $pdo->quote($id))->fetch(PDO::FETCH_ASSOC); };
$vBefore = $ver('leads', 'l-1');
[$conf, $vers] = $save(['leads' => [['id' => 'l-1', 'name' => 'Acme']], 'recordBase' => ['leads' => ['l-1' => $vBefore]]], function () {});
$check('a record carried with a base but never written (skipped for permission, nothing changed) does not bump', $ver('leads', 'l-1') === $vBefore, $ver('leads', 'l-1'));
$check('...the answer repeats the version the tab proved', ($vers['leads']['l-1'] ?? null) === $vBefore, $vers);
$pdo->exec("UPDATE leads SET name = 'Acme' WHERE id = 'l-1'");
[$conf, $vers] = $save(['leads' => [['id' => 'l-1', 'name' => 'Acme']], 'recordBase' => ['leads' => ['l-1' => $vBefore]]], function () use ($pdo) {
    $pdo->exec("UPDATE leads SET `name` = 'Acme'"); // the row is rewritten with the same content
});
$check('a write that stores the same content does not bump either', $ver('leads', 'l-1') === $vBefore);
[$conf, $vers] = $save(['leads' => [['id' => 'l-1', 'name' => 'Acme 2']], 'recordBase' => ['leads' => ['l-1' => $vBefore]]], function () use ($pdo) {
    $pdo->exec("UPDATE leads SET `name` = 'Acme 2' WHERE id = 'l-1'");
});
$check('a write that changes the row bumps it once, and answers the new version', $ver('leads', 'l-1') === $vBefore + 1 && ($vers['leads']['l-1'] ?? null) === $vBefore + 1, $vers);

// ---- A child list changed under an unchanged parent row counts (lead categories, order lines are not watched by ccrm_child_bump).
$vL = $ver('leads', 'l-1');
[$conf, $vers] = $save(['leads' => [['id' => 'l-1', 'name' => 'Acme 2']], 'recordBase' => ['leads' => ['l-1' => $vL]]], function () use ($pdo) {
    $pdo->exec("DELETE FROM lead_categories WHERE lead_id = 'l-1'");
    $pdo->exec("INSERT INTO lead_categories (lead_id, category_name) VALUES ('l-1', 'Wholesale')");
});
$check('a changed category list bumps the lead although its row is identical', $ver('leads', 'l-1') === $vL + 1, $ver('leads', 'l-1'));
$vL = $ver('leads', 'l-1');
[$conf, $vers] = $save(['leads' => [['id' => 'l-1', 'name' => 'Acme 2']], 'recordBase' => ['leads' => ['l-1' => $vL]]], function () use ($pdo) {
    $pdo->exec("DELETE FROM lead_categories WHERE lead_id = 'l-1'");
    $pdo->exec("INSERT INTO lead_categories (lead_id, category_name) VALUES ('l-1', 'Wholesale')");
});
$check('the same categories rewritten do not', $ver('leads', 'l-1') === $vL, $ver('leads', 'l-1'));

// ---- Projects: a carried project counts as written (custom data, Gantt rows and timeline cannot be compared cheaply) ...
$vP = $ver('projects', 'p-2');
[$conf, $vers] = $save(['projects' => [['id' => 'p-2', 'name' => 'Fence 3', 'managers' => []]], 'recordBase' => ['projects' => ['p-2' => $vP]]], function () {});
$check('a carried project with no visible change still counts (its unwatched children may have changed)', $ver('projects', 'p-2') === $vP + 1);
// ... unless the whole collection was refused for permission (sync.php passes permissionSkipped to ccrm_rv_finish).
$vP = $ver('projects', 'p-2');
$conf = [];
$payload = ['projects' => [['id' => 'p-2', 'name' => 'x', 'managers' => []]], 'recordBase' => ['projects' => ['p-2' => $vP]]];
$pdo->beginTransaction(); ccrm_rv_begin($pdo, $payload, $conf); $vers = ccrm_rv_finish($pdo, [], ['projects']); $pdo->commit();
$check('a project collection refused for permission is not bumped (a viewer role cannot refuse the editors)', $ver('projects', 'p-2') === $vP && ($vers['projects']['p-2'] ?? null) === $vP, $vers);

// ---- A record the clock guard refused is not in the answer, and is not bumped.
$vP = $ver('projects', 'p-2');
$conf = [];
$payload = ['leads' => [['id' => 'l-1', 'name' => 'Stale content']], 'recordBase' => ['leads' => []]];
$pdo->beginTransaction(); ccrm_rv_begin($pdo, $payload, $conf);
$vers = ccrm_rv_finish($pdo, ['leads' => ['l-1']], []); $pdo->commit();
$check('a record the clock guard refused is not in the answer (the tab must not adopt the stored version of content it never saw)', !isset($vers['leads']['l-1']), $vers);
$conf = [];
$payload = ['leads' => [['id' => 'l-1', 'name' => 'Not written, no base']]];
$pdo->beginTransaction(); ccrm_rv_begin($pdo, $payload, $conf); $vers = ccrm_rv_finish($pdo); $pdo->commit();
$check('a record sent without a base that the save did not change is not answered either', !isset($vers['leads']['l-1']), $vers);

// ---- Customer ticket reply, then the agent's reply: the reply does not move the ticket's version.
$pdo->exec("INSERT INTO tickets (id, ticket_number, title, status) VALUES ('t-1', 'TCK-1', 'Printer', 'open')");
$vT = $ver('tickets', 't-1'); // 0: nothing was written yet
$widget = file_get_contents(dirname(__DIR__) . '/public/api/ticket_widget.php') . file_get_contents(dirname(__DIR__) . '/public/api/tickets.php');
$check('the client reply paths (widget, IMAP intake) do not bump the ticket', substr_count($widget, "ccrm_bump_version(\$pdo, 'tickets'") === 0);
$pdo->exec("INSERT INTO ticket_messages (id, ticket_id, author_type, author_name, is_internal, body, created_at) VALUES ('tm-1', 't-1', 'client', 'Customer', 0, 'Still broken', NOW())"); // what the reply path does
$pdo->exec("UPDATE tickets SET reopened_count = reopened_count + 0, updated_at = NOW() WHERE id = 't-1'");
[$conf, $vers] = $save(['tickets' => [['id' => 't-1', 'title' => 'Printer', 'status' => 'open']], 'recordBase' => ['tickets' => ['t-1' => $vT]]], function () use ($pdo) {
    $pdo->exec("INSERT INTO ticket_messages (id, ticket_id, author_type, author_name, is_internal, body, created_at) VALUES ('tm-2', 't-1', 'agent', 'Agent', 0, 'Try again', NOW())");
    $pdo->exec("UPDATE tickets SET status = 'waiting_client' WHERE id = 't-1'");
});
$check('the agent who held the earlier version is not refused after the customer replied', $conf === [] && (int)$val("SELECT COUNT(*) FROM ticket_messages WHERE ticket_id = 't-1'") === 2, $conf);

// ---- Lost answer, then the retry (server side of the case: the first save committed and bumped, the tab kept its base).
$vP = $ver('projects', 'p-1');
[$conf] = $save(['projects' => [['id' => 'p-1', 'name' => 'Typed once', 'managers' => ['u-a']]], 'recordBase' => ['projects' => ['p-1' => $vP]]], $renameProject);
[$confRefused] = $save(['projects' => [['id' => 'p-1', 'name' => 'Typed twice', 'managers' => ['u-a']]], 'recordBase' => ['projects' => ['p-1' => $vP]]], $renameProject);
$check('without the fix the retry carries the old base and is refused (what the client change prevents)', ($confRefused['projects'] ?? []) === ['p-1']);
[$conf2, $vers2] = $save(['projects' => [['id' => 'p-1', 'name' => 'Typed twice', 'managers' => ['u-a']]]], $renameProject); // the retry after the tab dropped its base
$check('the retry without a base is accepted, written, and brings the fresh version', $conf2 === [] && $val("SELECT name FROM projects WHERE id = 'p-1'") === 'Typed twice' && ($vers2['projects']['p-1'] ?? null) === $ver('projects', 'p-1'), [$conf2, $vers2]);
// A mixed request: some records with a base, some without.
$vP1 = $ver('projects', 'p-1'); $vP2 = $ver('projects', 'p-2');
[$conf3, $vers3] = $save(['projects' => [['id' => 'p-1', 'name' => 'Mixed 1', 'managers' => []], ['id' => 'p-2', 'name' => 'Mixed 2', 'managers' => []]], 'recordBase' => ['projects' => ['p-2' => $vP2]]], $renameProject);
$check('a request with a base for one record and none for the other writes both', $conf3 === [] && $val("SELECT name FROM projects WHERE id = 'p-1'") === 'Mixed 1' && $val("SELECT name FROM projects WHERE id = 'p-2'") === 'Mixed 2', $conf3);

// ---- Post-commit writers: what a workflow bumps after the answer was built is not in the answer.
$vP = $ver('projects', 'p-2');
$conf = []; $payload = ['projects' => [['id' => 'p-2', 'name' => 'Mixed 2', 'managers' => []]], 'recordBase' => ['projects' => ['p-2' => $vP]]];
$pdo->beginTransaction(); ccrm_rv_begin($pdo, $payload, $conf); $vers = ccrm_rv_finish($pdo); $pdo->commit();
ccrm_bump_version($pdo, 'projects', 'p-2'); // the workflow engine, after the commit
$answer = ccrm_rv_answer($vers);
$check('a bump after the answer was computed is left out of it (the tab drops its base instead)', !isset($answer['projects']), json_encode($answer));

// ================================================================================================================
// Concurrency (two connections, one MariaDB).
// ================================================================================================================
$dsnB = $dsn;
$pdoB = new PDO($dsnB, getenv('CCRM_TEST_USER') ?: null, getenv('CCRM_TEST_PASS') ?: null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$pdoB->exec('SET SESSION innodb_lock_wait_timeout = 2');
$pdo->exec('SET SESSION innodb_lock_wait_timeout = 2');

// The hazard itself, on this server: a locking read of an id that does not exist takes a gap lock, and two creators then block each other.
$pdo->beginTransaction(); $pdoB->beginTransaction();
$pdo->query("SELECT * FROM leads WHERE id IN ('zz-gap-1') FOR UPDATE")->fetchAll();
$pdoB->query("SELECT * FROM leads WHERE id IN ('zz-gap-2') FOR UPDATE")->fetchAll();
$blocked = null;
try { $pdo->exec("INSERT INTO leads (id, name, owner, created_at) VALUES ('zz-gap-1', 'x', 'Ann', CURDATE())"); } catch (\PDOException $e) { $blocked = (int)($e->errorInfo[1] ?? 0); }
$check('precondition: FOR UPDATE on a missing id (the old lock step) makes two creators wait for each other', in_array($blocked, [1205, 1213], true), (string)$blocked);
try { $pdo->rollBack(); } catch (\Throwable $e) {} try { $pdoB->rollBack(); } catch (\Throwable $e) {}

// The new lock step: two tabs create a lead at the same moment, both succeed.
$mkLead = function (string $id) { return ['leads' => [['id' => $id, 'name' => 'Created ' . $id]], 'recordBase' => ['leads' => [$id => 0]]]; };
$pa = $mkLead('zz-new-a'); $pb = $mkLead('zz-new-b'); $ca = []; $cb = [];
ccrm_rv_probe($pdo, $pa); $pdo->beginTransaction(); ccrm_rv_begin($pdo, $pa, $ca);
ccrm_rv_probe($pdoB, $pb); $pdoB->beginTransaction(); ccrm_rv_begin($pdoB, $pb, $cb);
$errA = $errB = null;
try { $pdo->exec("INSERT INTO leads (id, name, owner, created_at) VALUES ('zz-new-a', 'A', 'Ann', CURDATE())"); } catch (\PDOException $e) { $errA = $e->getMessage(); }
try { $pdoB->exec("INSERT INTO leads (id, name, owner, created_at) VALUES ('zz-new-b', 'B', 'Bob', CURDATE())"); } catch (\PDOException $e) { $errB = $e->getMessage(); }
$check('two saves that create a record at the same moment both insert (no gap lock on a missing id)', $errA === null && $errB === null, [$errA, $errB]);
if ($pdo->inTransaction()) $pdo->commit();
if ($pdoB->inTransaction()) $pdoB->commit();
$check('...and both records exist', (int)$val("SELECT COUNT(*) FROM leads WHERE id IN ('zz-new-a','zz-new-b')") === 2);

// A stale and a fresh writer of ONE existing row, truly concurrent: exactly one wins. A holds the lock, B (a child process) waits for it.
$vP = $ver('projects', 'p-2');
$payloadA = ['projects' => [['id' => 'p-2', 'name' => 'A wins', 'managers' => []]], 'recordBase' => ['projects' => ['p-2' => $vP]]];
$confA = [];
ccrm_rv_probe($pdo, $payloadA);
$pdo->beginTransaction();
ccrm_rv_begin($pdo, $payloadA, $confA);
$env = array_merge(getenv(), ['CCRM_RV_CHILD' => '1', 'CCRM_RV_CHILD_ID' => 'p-2', 'CCRM_RV_CHILD_BASE' => (string)$vP]);
$proc = proc_open([PHP_BINARY, __FILE__], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, null, $env);
usleep(900000); // B is now waiting on A's row lock
$pdo->exec("UPDATE projects SET name = 'A wins' WHERE id = 'p-2'");
$versA = ccrm_rv_finish($pdo);
$pdo->commit();
$out = stream_get_contents($pipes[1]); $err = stream_get_contents($pipes[2]); proc_close($proc);
$childRes = json_decode($out, true);
$check('concurrent writer A (fresh) wins: written and bumped', $confA === [] && $val("SELECT name FROM projects WHERE id = 'p-2'") === 'A wins' && ($versA['projects']['p-2'] ?? null) === $vP + 1, [$confA, $versA]);
$check('concurrent writer B (same base, waited for A): refused, nothing left to write', is_array($childRes) && ($childRes['conflicts']['projects'] ?? []) === ['p-2'] && ($childRes['left'] ?? -1) === 0 && ($childRes['waited'] ?? 0) >= 0.5, [$out, $err]);
$check('...exactly one of the two changed the row', $ver('projects', 'p-2') === $vP + 1);

// A deadlock (1213) or lock wait (1205) in the locking step rolls the transaction back and tries again.
class FlakyLockPDO extends PDO {
    public int $failures = 2;
    public int $code = 1213;
    public function prepare(string $query, array $options = []): PDOStatement|false {
        if ($this->failures > 0 && str_contains($query, 'FOR UPDATE')) {
            $this->failures--;
            $e = new PDOException('SQLSTATE[40001]: Serialization failure: ' . $this->code . ' Deadlock found when trying to get lock');
            $e->errorInfo = ['40001', $this->code, 'Deadlock found when trying to get lock; try restarting transaction'];
            throw $e;
        }
        return parent::prepare($query, $options);
    }
}
$flaky = new FlakyLockPDO($dsn, getenv('CCRM_TEST_USER') ?: null, getenv('CCRM_TEST_PASS') ?: null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$vP = $ver('projects', 'p-1');
$pf = ['projects' => [['id' => 'p-1', 'name' => 'Retried', 'managers' => []]], 'recordBase' => ['projects' => ['p-1' => $vP]]]; $cf = [];
$flaky->beginTransaction();
ccrm_rv_begin($flaky, $pf, $cf);
$check('a deadlock in the locking step is retried: the transaction is open again and the save goes on', $flaky->inTransaction() && $cf === [] && count($pf['projects']) === 1 && $flaky->failures === 0, [$flaky->inTransaction(), $cf, count($pf['projects']), $flaky->failures]);
$flaky->rollBack();
$flaky->failures = 5; $thrown = null;
$pf = ['projects' => [['id' => 'p-1', 'name' => 'Retried', 'managers' => []]]]; $flaky->beginTransaction();
try { ccrm_rv_begin($flaky, $pf, $cf); } catch (\PDOException $e) { $thrown = (int)$e->errorInfo[1]; }
$check('...but only three times: then the error is thrown as before (the save answers 500)', $thrown === 1213 && $flaky->failures === 2, [$thrown, $flaky->failures]);
if ($flaky->inTransaction()) $flaky->rollBack();
$flaky->failures = 1; $flaky->code = 1062; $thrown = null; // any other error is not retried
$flaky->beginTransaction();
try { ccrm_rv_begin($flaky, $pf, $cf); } catch (\PDOException $e) { $thrown = (int)$e->errorInfo[1]; }
$check('an error other than a deadlock or lock wait is not swallowed', $thrown === 1062, (string)$thrown);
if ($flaky->inTransaction()) $flaky->rollBack();

echo $fails ? "\n{$fails} FAILED\n" : "\nall passed\n";
exit($fails ? 1 : 0);
