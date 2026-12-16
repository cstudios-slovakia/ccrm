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

echo $fails ? "\n{$fails} FAILED\n" : "\nall passed\n";
exit($fails ? 1 : 0);
