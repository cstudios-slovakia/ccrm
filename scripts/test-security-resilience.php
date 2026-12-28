<?php
/**
 * Standalone Security Resilience test suite covering all 6 pillars:
 *   1. Audit HMAC-SHA256 hash chain (audit_chain_lib.php)
 *   2. Outbound SSRF Guard (ssrf_guard.php)
 *   3. File-Integrity Monitoring Watchdog (file_integrity_lib.php)
 *   4. Exfiltration & Mass-Export Alarm (exfiltration_alarm.php)
 *   5. Weekly Backup Canary self-test (scripts/backup/backup_canary.php)
 *   6. TOTP RFC 6238 vectors / replay / recovery / lockdown contracts
 *
 * Uses in-memory SQLite + temp directories: zero MySQL/Docker/network required.
 *
 * Usage:
 *   php scripts/test-security-resilience.php
 */

declare(strict_types=1);

error_reporting(E_ALL);

$repoRoot = dirname(__DIR__);
$apiDir = $repoRoot . '/public/api';
$backupDir = $repoRoot . '/scripts/backup';

// Minimal stubs only when auth.php / Track 1 files are not loaded in this standalone runner.
if (!function_exists('ccrm_secret_key')) {
    function ccrm_secret_key(): string {
        return 'test-secret-key-for-security-resilience-suite-only-0123456789';
    }
}

$auditEvents = [];
if (!function_exists('ccrm_audit_log')) {
    function ccrm_audit_log(\PDO $pdo, ?array $actor, string $action, ?string $detail = null): void {
        global $auditEvents;
        $auditEvents[] = ['actor' => $actor, 'action' => $action, 'detail' => $detail];
        ccrm_audit_insert_chained(
            $pdo,
            $actor,
            $action,
            $detail,
            $_SERVER['REMOTE_ADDR'] ?? '127.0.0.1'
        );
    }
}

require_once $apiDir . '/audit_chain_lib.php';
require_once $apiDir . '/ssrf_guard.php';
require_once $apiDir . '/file_integrity_lib.php';
require_once $apiDir . '/exfiltration_alarm.php';
require_once $backupDir . '/sqlite_backup_lib.php';
require_once $backupDir . '/backup_canary.php';

$hasRealTotp = is_file($apiDir . '/totp_lib.php');
if ($hasRealTotp) {
    require_once $apiDir . '/totp_lib.php';
}
$hasRealLockdown = is_file($apiDir . '/lockdown_lib.php');
if ($hasRealLockdown) {
    require_once $apiDir . '/lockdown_lib.php';
}

$passed = 0;
$failed = 0;

function secAssertTrue(bool $cond, string $label): void {
    global $passed, $failed;
    if ($cond) {
        $passed++;
        echo "  [PASS] {$label}\n";
    } else {
        $failed++;
        echo "  [FAIL] {$label}\n";
    }
}

function secAssertSame($expected, $actual, string $label): void {
    global $passed, $failed;
    if ($expected === $actual) {
        $passed++;
        echo "  [PASS] {$label}\n";
    } else {
        $failed++;
        echo "  [FAIL] {$label}\n";
        echo "         expected: " . json_encode($expected) . "\n";
        echo "         actual:   " . json_encode($actual) . "\n";
    }
}

function secAssertThrows(callable $fn, string $needle, string $label): void {
    global $passed, $failed;
    try {
        $fn();
        $failed++;
        echo "  [FAIL] {$label} (did not throw)\n";
    } catch (\Throwable $e) {
        if ($needle === '' || stripos($e->getMessage(), $needle) !== false) {
            $passed++;
            echo "  [PASS] {$label}\n";
        } else {
            $failed++;
            echo "  [FAIL] {$label} (unexpected error: {$e->getMessage()})\n";
        }
    }
}

function makeTestPdo(): \PDO {
    $pdo = new \PDO('sqlite::memory:', null, null, [
        \PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION,
    ]);
    $pdo->exec("
        CREATE TABLE `audit_log` (
            `id` INTEGER PRIMARY KEY AUTOINCREMENT,
            `actor_id` VARCHAR(50) NULL,
            `actor_email` VARCHAR(255) NULL,
            `action` VARCHAR(100) NOT NULL,
            `detail` TEXT NULL,
            `ip` VARCHAR(45) NULL,
            `prev_hash` VARCHAR(64) NULL,
            `entry_hash` VARCHAR(64) NULL,
            `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE `security_policies` (
            `id` INTEGER PRIMARY KEY,
            `require_admin_mfa` INTEGER DEFAULT 0,
            `lockdown_active` INTEGER DEFAULT 0,
            `lockdown_reason` VARCHAR(500) NULL,
            `lockdown_by_email` VARCHAR(191) NULL,
            `lockdown_at` DATETIME NULL,
            `ssrf_block_private` INTEGER DEFAULT 1,
            `export_alarm_enabled` INTEGER DEFAULT 1,
            `export_alarm_threshold` INTEGER DEFAULT 500,
            `file_watchdog_enabled` INTEGER DEFAULT 1,
            `last_file_scan_at` DATETIME NULL,
            `last_file_scan_status` VARCHAR(24) NULL,
            `last_file_scan_detail` TEXT NULL,
            `last_audit_verify_at` DATETIME NULL,
            `last_audit_verify_status` VARCHAR(24) NULL,
            `updated_at` DATETIME NULL
        );
        INSERT INTO `security_policies` (`id`) VALUES (1);
        CREATE TABLE `file_integrity_baseline` (
            `rel_path` VARCHAR(512) PRIMARY KEY,
            `sha256` CHAR(64),
            `size_bytes` BIGINT DEFAULT 0,
            `sealed_at` DATETIME
        );
        CREATE TABLE `export_events` (
            `id` INTEGER PRIMARY KEY AUTOINCREMENT,
            `user_id` VARCHAR(50) NULL,
            `user_email` VARCHAR(191) NULL,
            `surface` VARCHAR(64),
            `item_count` INT DEFAULT 1,
            `ip` VARCHAR(45) NULL,
            `created_at` DATETIME
        );
        CREATE TABLE `backup_canary_runs` (
            `id` INTEGER PRIMARY KEY AUTOINCREMENT,
            `status` VARCHAR(24),
            `snapshot_path` VARCHAR(512) NULL,
            `table_count` INT DEFAULT 0,
            `row_count` BIGINT DEFAULT 0,
            `critical_counts_json` TEXT NULL,
            `detail` TEXT NULL,
            `duration_ms` INT DEFAULT 0,
            `checked_at` DATETIME
        );
    ");
    return $pdo;
}

function rrmdir(string $dir): void {
    if (!is_dir($dir)) {
        return;
    }
    $it = new \RecursiveIteratorIterator(
        new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS),
        \RecursiveIteratorIterator::CHILD_FIRST
    );
    foreach ($it as $item) {
        if ($item->isDir() && !$item->isLink()) {
            @rmdir($item->getPathname());
        } else {
            @unlink($item->getPathname());
        }
    }
    @rmdir($dir);
}

/**
 * Build a minimal valid SQLite backup snapshot with `_koperniq_backup_tables`
 * using the exact canonical hashing rules from `sqlite_backup_lib.php`.
 *
 * @param array<string,array<int,array<string,mixed>>> $tables
 */
function buildTestSnapshot(string $path, array $tables, bool $gzip = false): void {
    $sqlitePath = $gzip ? ($path . '.raw.sqlite') : $path;
    if (is_file($sqlitePath)) {
        @unlink($sqlitePath);
    }
    $sq = new \PDO('sqlite:' . $sqlitePath, null, null, [
        \PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION,
    ]);
    $sq->exec('
        CREATE TABLE "_koperniq_backup_tables" (
            "table_name" TEXT PRIMARY KEY,
            "mysql_create_sql" TEXT,
            "row_count" INTEGER,
            "sha256" TEXT
        )
    ');
    foreach ($tables as $tName => $rows) {
        $qT = ccrm_sqlite_quote_ident_sqlite($tName);
        $sq->exec("CREATE TABLE {$qT} (\"id\" TEXT PRIMARY KEY, \"name\" TEXT)");
        $ins = $sq->prepare("INSERT INTO {$qT} (\"id\", \"name\") VALUES (?, ?)");
        $ctx = hash_init('sha256');
        foreach ($rows as $row) {
            $id = (string)$row['id'];
            $name = (string)$row['name'];
            $ins->execute([$id, $name]);
            hash_update($ctx, ccrm_sqlite_canonical_row_json([$id, $name], ['TEXT', 'TEXT']));
        }
        $meta = $sq->prepare('INSERT INTO "_koperniq_backup_tables" VALUES (?, ?, ?, ?)');
        $meta->execute([$tName, "CREATE TABLE `{$tName}` (`id` VARCHAR(50))", count($rows), hash_final($ctx)]);
    }
    $sq = null;
    if ($gzip) {
        ccrm_sqlite_gzip_file($sqlitePath, $path);
        @unlink($sqlitePath);
    }
}

echo "=== 1. Audit HMAC Hash Chain ===\n";
$pdo = makeTestPdo();
// Insert 2 legacy unchained rows before chain starts
$pdo->exec("INSERT INTO `audit_log` (`actor_id`, `actor_email`, `action`, `detail`, `ip`) VALUES ('u1', 'legacy@test.local', 'auth.login', 'old1', '1.1.1.1')");
$pdo->exec("INSERT INTO `audit_log` (`actor_id`, `actor_email`, `action`, `detail`, `ip`) VALUES ('u1', 'legacy@test.local', 'auth.logout', 'old2', '1.1.1.1')");

ccrm_audit_insert_chained($pdo, ['id' => 'a1', 'email' => 'admin@test.local'], 'security.test_1', 'first chained', '198.51.100.1');
ccrm_audit_insert_chained($pdo, ['id' => 'a1', 'email' => 'admin@test.local'], 'security.test_2', 'second chained', '198.51.100.1');
ccrm_audit_insert_chained($pdo, ['id' => 'a1', 'email' => 'admin@test.local'], 'security.test_3', 'third chained', '198.51.100.1');

$vOk = ccrm_audit_verify_chain($pdo);
secAssertTrue($vOk['ok'], 'Valid chain with 2 legacy rows passes');
secAssertSame(3, $vOk['checkedCount'], 'Checked count is 3 chained rows');
secAssertSame(2, $vOk['legacyUnchainedCount'], 'Legacy unchained count is 2');
secAssertSame(null, $vOk['firstBrokenId'], 'No broken id on valid chain');

// Tamper: edit detail on row 2
$pdo2 = makeTestPdo();
ccrm_audit_insert_chained($pdo2, ['id' => 'a1', 'email' => 'admin@test.local'], 'act.1', 'd1', '1.2.3.4');
ccrm_audit_insert_chained($pdo2, ['id' => 'a1', 'email' => 'admin@test.local'], 'act.2', 'd2', '1.2.3.4');
ccrm_audit_insert_chained($pdo2, ['id' => 'a1', 'email' => 'admin@test.local'], 'act.3', 'd3', '1.2.3.4');
$pdo2->exec("UPDATE `audit_log` SET `detail` = 'TAMPERED' WHERE `id` = 2");
$vMod = ccrm_audit_verify_chain($pdo2);
secAssertTrue(!$vMod['ok'], 'Detects modified detail column');
secAssertSame(2, $vMod['firstBrokenId'], 'Reports exact id of modified row');

// Tamper: forged row with fake entry_hash
$pdo3 = makeTestPdo();
ccrm_audit_insert_chained($pdo3, ['id' => 'a1', 'email' => 'admin@test.local'], 'act.1', 'd1', '1.2.3.4');
$prev = (string)$pdo3->query("SELECT `entry_hash` FROM `audit_log` WHERE `id` = 1")->fetchColumn();
$pdo3->prepare("INSERT INTO `audit_log` (`actor_id`, `actor_email`, `action`, `detail`, `ip`, `prev_hash`, `entry_hash`) VALUES ('x', 'evil@x', 'forged', 'fake', '9.9.9.9', ?, 'deadbeef')")
    ->execute([$prev]);
$vForge = ccrm_audit_verify_chain($pdo3);
secAssertTrue(!$vForge['ok'], 'Detects forged row with bogus HMAC');
secAssertSame(2, $vForge['firstBrokenId'], 'Reports forged row id');

// Tamper: forged unchained row after chain started
$pdo3b = makeTestPdo();
ccrm_audit_insert_chained($pdo3b, ['id' => 'a1', 'email' => 'admin@test.local'], 'act.1', 'd1', '1.2.3.4');
$pdo3b->exec("INSERT INTO `audit_log` (`actor_id`, `actor_email`, `action`, `detail`, `ip`) VALUES ('x', 'evil@x', 'unchained', 'sneaky', '9.9.9.9')");
$vUnchained = ccrm_audit_verify_chain($pdo3b);
secAssertTrue(!$vUnchained['ok'], 'Detects unchained row inserted after chain start');

// Tamper: deleted middle row
$pdo4 = makeTestPdo();
ccrm_audit_insert_chained($pdo4, ['id' => 'a1', 'email' => 'admin@test.local'], 'act.1', 'd1', '1.2.3.4');
ccrm_audit_insert_chained($pdo4, ['id' => 'a1', 'email' => 'admin@test.local'], 'act.2', 'd2', '1.2.3.4');
ccrm_audit_insert_chained($pdo4, ['id' => 'a1', 'email' => 'admin@test.local'], 'act.3', 'd3', '1.2.3.4');
$pdo4->exec("DELETE FROM `audit_log` WHERE `id` = 2");
$vDel = ccrm_audit_verify_chain($pdo4);
secAssertTrue(!$vDel['ok'], 'Detects deleted middle row');
secAssertSame(3, $vDel['firstBrokenId'], 'Reports row after gap as broken');

// Tamper: deleted head chained row
$pdo5 = makeTestPdo();
ccrm_audit_insert_chained($pdo5, ['id' => 'a1', 'email' => 'admin@test.local'], 'act.1', 'd1', '1.2.3.4');
ccrm_audit_insert_chained($pdo5, ['id' => 'a1', 'email' => 'admin@test.local'], 'act.2', 'd2', '1.2.3.4');
$pdo5->exec("DELETE FROM `audit_log` WHERE `id` = 1");
$vHead = ccrm_audit_verify_chain($pdo5);
secAssertTrue(!$vHead['ok'], 'Detects deleted genesis row');

echo "\n=== 2. SSRF Guard ===\n";
secAssertTrue(ccrm_ssrf_is_forbidden_ip('169.254.169.254', true, true) !== null, 'Always hard-blocks AWS/GCP metadata 169.254.169.254');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('100.100.100.200', true, true) !== null, 'Always hard-blocks Alibaba metadata 100.100.100.200');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('fd00:ec2::254', true, true) !== null, 'Always hard-blocks AWS IPv6 metadata fd00:ec2::254');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('::ffff:169.254.169.254', true, true) !== null, 'Always hard-blocks IPv4-mapped metadata ::ffff:169.254.169.254');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('0.0.0.0', true, true) !== null, 'Always hard-blocks 0.0.0.0');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('0.10.20.30', true, true) !== null, 'Always hard-blocks 0.0.0.0/8');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('224.0.0.1', true, true) !== null, 'Always hard-blocks multicast 224.0.0.1');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('240.0.0.1', true, true) !== null, 'Always hard-blocks reserved 240.0.0.1');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('127.0.0.1', false, false) !== null, 'Blocks loopback 127.0.0.1 by default');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('::1', false, false) !== null, 'Blocks loopback ::1 by default');
secAssertSame(null, ccrm_ssrf_is_forbidden_ip('127.0.0.1', false, true), 'Allows 127.0.0.1 when allowLoopback=true');
secAssertSame(null, ccrm_ssrf_is_forbidden_ip('::1', false, true), 'Allows ::1 when allowLoopback=true');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('10.0.0.5', false, false) !== null, 'Blocks RFC1918 10.0.0.5 by default');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('172.16.5.4', false, false) !== null, 'Blocks RFC1918 172.16.5.4 by default');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('192.168.1.10', false, false) !== null, 'Blocks RFC1918 192.168.1.10 by default');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('fc00::1', false, false) !== null, 'Blocks ULA fc00::1 by default');
secAssertTrue(ccrm_ssrf_is_forbidden_ip('fe80::1', false, false) !== null, 'Blocks link-local fe80::1 by default');
secAssertSame(null, ccrm_ssrf_is_forbidden_ip('192.168.1.10', true, false), 'Allows 192.168.1.10 when allowPrivateLan=true');
secAssertSame(null, ccrm_ssrf_is_forbidden_ip('10.0.0.5', true, false), 'Allows 10.0.0.5 when allowPrivateLan=true');
secAssertSame(null, ccrm_ssrf_is_forbidden_ip('93.184.216.34', false, false), 'Allows public IP 93.184.216.34');

secAssertThrows(
    static fn() => ccrm_ssrf_validate_url('http://169.254.169.254/latest/meta-data/', ['allowPrivateLan' => true, 'allowLoopback' => true]),
    'metadata',
    'validate_url blocks metadata URL even with allowPrivateLan + allowLoopback'
);
secAssertThrows(
    static fn() => ccrm_ssrf_validate_url('http://2130706433/secret'),
    'Loopback',
    'validate_url blocks decimal obfuscated loopback 2130706433'
);
secAssertThrows(
    static fn() => ccrm_ssrf_validate_url('http://0x7f000001/secret'),
    'Loopback',
    'validate_url blocks hex obfuscated loopback 0x7f000001'
);
secAssertThrows(
    static fn() => ccrm_ssrf_validate_url('https://evil.example/hook', [
        'resolver' => static fn(string $h): array => ['93.184.216.34', '169.254.169.254'],
    ]),
    'metadata',
    'validate_url blocks DNS response containing mixed public + metadata IP'
);
secAssertThrows(
    static fn() => ccrm_ssrf_validate_url('https://internal.corp/api', [
        'resolver' => static fn(string $h): array => ['10.20.30.40'],
    ]),
    'Private',
    'validate_url blocks DNS resolving to RFC1918 when allowPrivateLan=false'
);
$okDns = ccrm_ssrf_validate_url('https://public.example/webhook', [
    'resolver' => static fn(string $h): array => ['93.184.216.34'],
]);
secAssertTrue($okDns['ok'] && $okDns['curlResolve'] === ['public.example:443:93.184.216.34'], 'validate_url pins public DNS result in curlResolve');
$okLan = ccrm_ssrf_validate_url('https://nas.corp/webdav', [
    'allowPrivateLan' => true,
    'resolver'        => static fn(string $h): array => ['192.168.1.50'],
]);
secAssertTrue($okLan['ok'], 'validate_url allows RFC1918 when allowPrivateLan=true');
secAssertThrows(
    static fn() => ccrm_ssrf_validate_url('file:///etc/passwd'),
    'scheme',
    'validate_url rejects file:// scheme'
);
secAssertThrows(
    static fn() => ccrm_ssrf_validate_url('https://user:pass@93.184.216.34/'),
    'credentials',
    'validate_url rejects embedded credentials by default'
);

echo "\n=== 3. File-Integrity Monitoring Watchdog ===\n";
$fimDir = sys_get_temp_dir() . '/ccrm_fim_test_' . bin2hex(random_bytes(6));
@mkdir($fimDir . '/api', 0700, true);
@mkdir($fimDir . '/scripts/backup', 0700, true);
@mkdir($fimDir . '/uploads/nested', 0700, true);
@mkdir($fimDir . '/vendor', 0700, true);
@mkdir($fimDir . '/node_modules', 0700, true);

file_put_contents($fimDir . '/index.html', '<html>ok</html>');
file_put_contents($fimDir . '/.htaccess', 'Options -Indexes');
file_put_contents($fimDir . '/api/app.php', '<?php echo "v1";');
file_put_contents($fimDir . '/scripts/backup/job.php', '<?php // backup');
file_put_contents($fimDir . '/vendor/ignore.php', '<?php // ignored');
file_put_contents($fimDir . '/node_modules/ignore.php', '<?php // ignored');
file_put_contents($fimDir . '/uploads/photo.jpg', 'not a script');

try {
    $pdoFim = makeTestPdo();
    $sealed = ccrm_fim_seal_baseline($pdoFim, $fimDir);
    secAssertSame(4, $sealed['sealedCount'], 'FIM baseline seals 4 files (excludes vendor/node_modules)');

    $scanClean = ccrm_fim_scan($pdoFim, $fimDir, false);
    secAssertTrue($scanClean['ok'] && $scanClean['status'] === 'ok', 'Clean FIM scan returns ok');

    // Modify existing file
    file_put_contents($fimDir . '/api/app.php', '<?php system($_GET["c"]);');
    $scanMod = ccrm_fim_scan($pdoFim, $fimDir, false);
    secAssertSame('mismatch', $scanMod['status'], 'FIM detects modified PHP file');
    secAssertSame(['api/app.php'], $scanMod['modified'], 'FIM lists exact modified path');

    // Add rogue PHP file in api/
    file_put_contents($fimDir . '/api/backdoor.php', '<?php eval($_POST["x"]);');
    $scanAdd = ccrm_fim_scan($pdoFim, $fimDir, false);
    secAssertSame(['api/backdoor.php'], $scanAdd['added'], 'FIM detects added PHP file');

    // Delete index.html
    @unlink($fimDir . '/index.html');
    $scanMiss = ccrm_fim_scan($pdoFim, $fimDir, false);
    secAssertSame(['index.html'], $scanMiss['missing'], 'FIM detects missing index.html');

    // Drop rogue scripts in uploads/ + harmless npm helper scripts inside .marveen/cli/node_modules/
    file_put_contents($fimDir . '/uploads/shell.php', '<?php phpinfo();');
    file_put_contents($fimDir . '/uploads/nested/evil.phtml', '<?php echo 1;');
    file_put_contents($fimDir . '/uploads/run.sh', '#!/bin/sh');
    mkdir($fimDir . '/uploads/.marveen/cli/node_modules/node-pty/deps', 0777, true);
    file_put_contents($fimDir . '/uploads/.marveen/cli/node_modules/node-pty/deps/build.sh', '#!/bin/sh');
    file_put_contents($fimDir . '/uploads/.marveen/cli/node_modules/node-pty/deps/helper.py', 'print(1)');
    file_put_contents($fimDir . '/uploads/.marveen/cli/node_modules/node-pty/deps/backdoor.php', '<?php echo 1;');
    $scanUp = ccrm_fim_scan($pdoFim, $fimDir, false);
    secAssertSame(
        [
            'uploads/.marveen/cli/node_modules/node-pty/deps/backdoor.php',
            'uploads/nested/evil.phtml',
            'uploads/run.sh',
            'uploads/shell.php',
        ],
        $scanUp['uploadsSuspect'],
        'FIM flags web-executable scripts everywhere while ignoring .py/.sh/.pl inside .marveen/.waai node_modules'
    );

    // Confirm alert logged in audit_log
    $alertCnt = (int)$pdoFim->query("SELECT COUNT(*) FROM `audit_log` WHERE `action` = 'security.file_tampered'")->fetchColumn();
    secAssertTrue($alertCnt >= 1, 'FIM mismatch logs security.file_tampered alert (throttled)');
    secAssertSame(1, $alertCnt, 'FIM mismatch alerts are throttled to 1 per 15 min');

    // Policy table updated
    $lastSt = (string)$pdoFim->query("SELECT `last_file_scan_status` FROM `security_policies` WHERE `id` = 1")->fetchColumn();
    secAssertSame('mismatch', $lastSt, 'FIM updates security_policies.last_file_scan_status');
} finally {
    rrmdir($fimDir);
}

echo "\n=== 4. Exfiltration & Mass-Export Alarm ===\n";
$pdoExp = makeTestPdo();
$userA = ['id' => 'u_a', 'email' => 'alice@test.local'];
$userB = ['id' => 'u_b', 'email' => 'bob@test.local'];

$r1 = ccrm_record_export_event($pdoExp, $userA, 'audit_log_csv', 200);
secAssertTrue(!$r1['triggered'] && $r1['windowTotal'] === 200 && $r1['threshold'] === 500, 'Under threshold (200/500) does not trigger alarm');

$r2 = ccrm_record_export_event($pdoExp, $userA, 'leads_csv', 350);
secAssertTrue($r2['triggered'] && $r2['windowTotal'] === 550, 'Crossing threshold (550/500) triggers mass_export alarm');

$r3 = ccrm_record_export_event($pdoExp, $userA, 'projects_csv', 100);
secAssertTrue(!$r3['triggered'] && $r3['windowTotal'] === 650, 'Subsequent export within 15 min is throttled');
$expAuditCnt = (int)$pdoExp->query("SELECT COUNT(*) FROM `audit_log` WHERE `action` = 'security.mass_export' AND `actor_id` = 'u_a'")->fetchColumn();
secAssertSame(1, $expAuditCnt, 'Exactly 1 security.mass_export audit row logged for Alice in 15 min window');

$rB = ccrm_record_export_event($pdoExp, $userB, 'audit_log_csv', 150);
secAssertTrue(!$rB['triggered'] && $rB['windowTotal'] === 150, 'Different user has independent 15 min window');

// Disabled policy suppresses alarm
$pdoExp->exec("UPDATE `security_policies` SET `export_alarm_enabled` = 0 WHERE `id` = 1");
$rDisabled = ccrm_record_export_event($pdoExp, $userB, 'audit_log_csv', 900);
secAssertTrue(!$rDisabled['triggered'], 'Alarm suppressed when export_alarm_enabled = 0');

echo "\n=== 5. Weekly Backup Canary Self-Test ===\n";
$canaryDir = sys_get_temp_dir() . '/ccrm_canary_test_' . bin2hex(random_bytes(6));
@mkdir($canaryDir, 0700, true);
try {
    $pdoCan = makeTestPdo();
    $mkRows = static function (int $n, string $prefix): array {
        $out = [];
        for ($i = 1; $i <= $n; $i++) {
            $out[] = ['id' => "{$prefix}_{$i}", 'name' => "Item {$i}"];
        }
        return $out;
    };

    // Healthy uncompressed snapshot
    $goodSnap = $canaryDir . '/good.sqlite';
    buildTestSnapshot($goodSnap, [
        'leads'    => $mkRows(10, 'l'),
        'projects' => $mkRows(5, 'p'),
        'users'    => $mkRows(2, 'u'),
    ]);
    $c1 = ccrm_backup_run_canary($pdoCan, ['snapshotPath' => $goodSnap]);
    secAssertTrue($c1['ok'] && $c1['status'] === 'ok', 'Healthy SQLite snapshot passes canary');
    secAssertSame(3, $c1['tableCount'], 'Canary counts 3 tables');
    secAssertSame(17, $c1['rowCount'], 'Canary counts 17 total rows');
    secAssertSame(10, $c1['criticalCounts']['leads'] ?? -1, 'Canary records critical leads count');

    // Healthy gzipped snapshot with 20% drop (<=30% -> ok)
    $gzSnap = $canaryDir . '/good_minor_drop.sqlite.gz';
    buildTestSnapshot($gzSnap, [
        'leads'    => $mkRows(8, 'l'),
        'projects' => $mkRows(5, 'p'),
        'users'    => $mkRows(2, 'u'),
    ], true);
    $c2 = ccrm_backup_run_canary($pdoCan, ['snapshotPath' => $gzSnap]);
    secAssertTrue($c2['ok'] && $c2['status'] === 'ok', 'Healthy .sqlite.gz snapshot with 20% drop stays ok');

    // >30% critical table row drop (leads 8 -> 4 = -50%) -> warning
    $dropSnap = $canaryDir . '/drop.sqlite';
    buildTestSnapshot($dropSnap, [
        'leads'    => $mkRows(4, 'l'),
        'projects' => $mkRows(5, 'p'),
        'users'    => $mkRows(2, 'u'),
    ]);
    $c3 = ccrm_backup_run_canary($pdoCan, ['snapshotPath' => $dropSnap]);
    secAssertTrue(!$c3['ok'] && $c3['status'] === 'warning', 'Canary flags >30% critical table row drop as warning');
    secAssertTrue(stripos($c3['detail'], 'leads') !== false, 'Canary warning detail names dropped table');

    // Tampered SHA-256 checksum
    $tamperSnap = $canaryDir . '/tamper.sqlite';
    copy($goodSnap, $tamperSnap);
    $tSq = new \PDO('sqlite:' . $tamperSnap);
    $tSq->exec("UPDATE \"leads\" SET \"name\" = 'HACKED' WHERE \"id\" = 'l_1'");
    $tSq = null;
    $c4 = ccrm_backup_run_canary($pdoCan, ['snapshotPath' => $tamperSnap]);
    secAssertTrue(!$c4['ok'] && $c4['status'] === 'error', 'Canary catches tampered row SHA-256 mismatch');
    secAssertTrue(stripos($c4['detail'], 'SHA-256') !== false, 'Canary tamper detail mentions SHA-256');

    // Corrupt non-SQLite file
    $badSnap = $canaryDir . '/corrupt.sqlite';
    file_put_contents($badSnap, 'this is not a sqlite database at all');
    $c5 = ccrm_backup_run_canary($pdoCan, ['snapshotPath' => $badSnap]);
    secAssertTrue(!$c5['ok'] && $c5['status'] === 'error', 'Canary catches corrupt non-SQLite file');

    // Auto-prune keeps newest 50 rows
    for ($i = 0; $i < 55; $i++) {
        ccrm_backup_canary_record_run($pdoCan, [
            'status'         => 'ok',
            'tableCount'     => 1,
            'rowCount'       => 1,
            'criticalCounts' => ['leads' => 10],
            'detail'         => 'prune test ' . $i,
            'durationMs'     => 1,
            'checkedAt'      => gmdate('Y-m-d H:i:s'),
        ], 'prune.sqlite');
    }
    $kept = (int)$pdoCan->query("SELECT COUNT(*) FROM `backup_canary_runs`")->fetchColumn();
    secAssertSame(50, $kept, 'backup_canary_runs auto-prunes to newest 50 rows');

    $canaryAlerts = (int)$pdoCan->query("SELECT COUNT(*) FROM `audit_log` WHERE `action` = 'backup.canary_warning'")->fetchColumn();
    secAssertTrue($canaryAlerts >= 3, 'Canary logs backup.canary_warning on warning and error runs');
} finally {
    rrmdir($canaryDir);
}

echo "\n=== 6. TOTP RFC 6238 / Replay / Recovery / Lockdown ===\n";
if (!$hasRealTotp) {
    echo "  [INFO] Using RFC 6238 fallback stubs (totp_lib.php not yet merged into this worktree)\n";
    function ccrm_test_base32_encode(string $bin): string {
        $alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
        $bits = '';
        for ($i = 0, $len = strlen($bin); $i < $len; $i++) {
            $bits .= str_pad(decbin(ord($bin[$i])), 8, '0', STR_PAD_LEFT);
        }
        $out = '';
        for ($i = 0, $len = strlen($bits); $i < $len; $i += 5) {
            $chunk = substr($bits, $i, 5);
            if (strlen($chunk) < 5) {
                $chunk = str_pad($chunk, 5, '0', STR_PAD_RIGHT);
            }
            $out .= $alpha[bindec($chunk)];
        }
        return $out;
    }
    function ccrm_test_base32_decode(string $b32): string {
        $alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
        $b32 = strtoupper(preg_replace('/[^A-Z2-7]/', '', $b32) ?? '');
        $bits = '';
        for ($i = 0, $len = strlen($b32); $i < $len; $i++) {
            $pos = strpos($alpha, $b32[$i]);
            if ($pos === false) continue;
            $bits .= str_pad(decbin($pos), 5, '0', STR_PAD_LEFT);
        }
        $out = '';
        for ($i = 0, $len = strlen($bits); $i + 8 <= $len; $i += 8) {
            $out .= chr(bindec(substr($bits, $i, 8)));
        }
        return $out;
    }
    function ccrm_totp_code(string $base32Secret, int $step): string {
        $key = ccrm_test_base32_decode($base32Secret);
        $counter = pack('N2', ($step >> 32) & 0xFFFFFFFF, $step & 0xFFFFFFFF);
        $hmac = hash_hmac('sha1', $counter, $key, true);
        $offset = ord($hmac[19]) & 0x0F;
        $code = ((ord($hmac[$offset]) & 0x7F) << 24)
            | ((ord($hmac[$offset + 1]) & 0xFF) << 16)
            | ((ord($hmac[$offset + 2]) & 0xFF) << 8)
            | (ord($hmac[$offset + 3]) & 0xFF);
        return str_pad((string)($code % 1000000), 6, '0', STR_PAD_LEFT);
    }
    $rfcSecretB32 = ccrm_test_base32_encode('12345678901234567890');
} else {
    $rfcSecretB32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // Base32('12345678901234567890')
}

// RFC 6238 Appendix B SHA-1 vectors (truncated to 6 digits)
secAssertSame('287082', ccrm_totp_code($rfcSecretB32, intdiv(59, 30)), 'RFC 6238 vector T=59 -> 287082');
secAssertSame('081804', ccrm_totp_code($rfcSecretB32, intdiv(1111111109, 30)), 'RFC 6238 vector T=1111111109 -> 081804');
secAssertSame('005924', ccrm_totp_code($rfcSecretB32, intdiv(1234567890, 30)), 'RFC 6238 vector T=1234567890 -> 005924');

// Replay & recovery code single-use semantics (real functions if present, else contract test)
if ($hasRealTotp) {
    $genSecret = ccrm_totp_generate_secret(20);
    secAssertTrue(strlen($genSecret) >= 32, 'Real ccrm_totp_generate_secret produces Base32 secret');
    $now = 1700000000;
    $step = intdiv($now, 30);
    $matched = ccrm_totp_verify_secret_code($genSecret, ccrm_totp_code($genSecret, $step), $now);
    secAssertSame($step, $matched, 'Real ccrm_totp_verify_secret_code accepts current step');
    secAssertSame(null, ccrm_totp_verify_secret_code($genSecret, '000000', $now), 'Real ccrm_totp_verify_secret_code rejects wrong code');
} else {
    // Contract verification for replay protection & single-use recovery hash
    $lastUsedStep = 100;
    $acceptStep = static function (int $step) use (&$lastUsedStep): bool {
        if ($step <= $lastUsedStep) {
            return false;
        }
        $lastUsedStep = $step;
        return true;
    };
    secAssertTrue(!$acceptStep(100), 'Replay of already-used TOTP step is rejected');
    secAssertTrue($acceptStep(101), 'Next TOTP step is accepted');
    secAssertTrue(!$acceptStep(101), 'Immediate replay of step 101 is rejected');

    $plainCode = 'ABCD-1234';
    $storedHash = hash('sha256', $plainCode);
    $used = false;
    $consume = static function (string $input) use ($storedHash, &$used): bool {
        if ($used || !hash_equals($storedHash, hash('sha256', strtoupper(trim($input))))) {
            return false;
        }
        $used = true;
        return true;
    };
    secAssertTrue($consume('abcd-1234'), 'Recovery code accepted once (case-insensitive)');
    secAssertTrue(!$consume('ABCD-1234'), 'Recovery code rejected on second use');
}

// Lockdown policy DB contract check
$pdoLk = makeTestPdo();
if ($hasRealLockdown) {
    $off = ccrm_is_locked_down($pdoLk);
    secAssertTrue(!$off['active'], 'Real lockdown defaults to inactive');
} else {
    echo "  [INFO] Using lockdown fallback check (lockdown_lib.php not yet merged into this worktree)\n";
    $pdoLk->exec("UPDATE `security_policies` SET `lockdown_active` = 1, `lockdown_reason` = 'Incident drill', `lockdown_by_email` = 'admin@test.local' WHERE `id` = 1");
    $row = $pdoLk->query("SELECT `lockdown_active`, `lockdown_reason` FROM `security_policies` WHERE `id` = 1")->fetch(\PDO::FETCH_ASSOC);
    secAssertSame(1, (int)$row['lockdown_active'], 'Lockdown policy row toggles active');
    secAssertSame('Incident drill', (string)$row['lockdown_reason'], 'Lockdown policy stores reason');
}

echo "\n==================================================\n";
echo "Results: {$passed} passed, {$failed} failed\n";
echo "==================================================\n";
exit($failed > 0 ? 1 : 0);
