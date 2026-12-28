<?php
/**
 * Comprehensive standalone test suite for Backup Drivers, Uploads Sync,
 * GFS Retention, Pull Token/CIDR, Scheduler, and Security Guards.
 *
 * Uses a real loopback `php -S` HTTP server in a subprocess so all HTTP drivers
 * exercise actual cURL streaming (`CURLOPT_INFILE`), headers, and bodies.
 *
 * Usage:
 *   php scripts/test-backup-drivers.php
 */

declare(strict_types=1);

error_reporting(E_ALL);

$repoRoot = dirname(__DIR__);
$apiDir = $repoRoot . '/public/api';
$scriptsDir = $repoRoot . '/scripts/backup';

// Minimal stubs ONLY for Track 1 functions that live in a parallel branch.
if (!function_exists('ccrm_backups_ensure_tables')) {
    function ccrm_backups_ensure_tables(PDO $pdo): void {}
}
if (!function_exists('ccrm_backup_encrypt_file')) {
    function ccrm_backup_encrypt_file(string $inPath, string $outPath, string $mode, array $cryptoOpts = []): array {
        $data = (string)file_get_contents($inPath);
        $tag = $mode === 'public_key' ? 'SEAL:' : 'ENC:';
        $payload = $tag . $data;
        file_put_contents($outPath, $payload);
        return [
            'path'   => $outPath,
            'bytes'  => strlen($payload),
            'sha256' => hash('sha256', $payload),
            'ext'    => $mode === 'public_key' ? '.seal' : ($mode === 'passphrase' ? '.enc' : ''),
        ];
    }
}
if (!defined('CCRM_SECRET_MASK')) {
    define('CCRM_SECRET_MASK', '********');
}
if (!function_exists('ccrm_encrypt_secret')) {
    function ccrm_encrypt_secret(string $plain): string {
        if ($plain === '' || $plain === CCRM_SECRET_MASK || str_starts_with($plain, 'enc:v1:')) {
            return $plain;
        }
        return 'enc:v1:' . base64_encode($plain);
    }
}
if (!function_exists('ccrm_decrypt_secret')) {
    function ccrm_decrypt_secret(string $stored): string {
        if (!str_starts_with($stored, 'enc:v1:')) {
            return $stored;
        }
        return (string)base64_decode(substr($stored, 7), true);
    }
}
if (!function_exists('ccrm_encrypt_config_secrets')) {
    function ccrm_encrypt_config_secrets(array $config, array $secretKeys): array {
        foreach ($secretKeys as $k) {
            if (isset($config[$k]) && is_string($config[$k]) && $config[$k] !== '') {
                $config[$k] = ccrm_encrypt_secret($config[$k]);
            }
        }
        return $config;
    }
}
if (!function_exists('ccrm_decrypt_config_secrets')) {
    function ccrm_decrypt_config_secrets(array $config, array $secretKeys): array {
        foreach ($secretKeys as $k) {
            if (isset($config[$k]) && is_string($config[$k]) && $config[$k] !== '') {
                $config[$k] = ccrm_decrypt_secret($config[$k]);
            }
        }
        return $config;
    }
}

require_once $apiDir . '/backup_drivers.php';
require_once $apiDir . '/backup_retention.php';
require_once $apiDir . '/backup_uploads_sync.php';
require_once $apiDir . '/backup_pull.php';
require_once $scriptsDir . '/auto_backup.php';

$passed = 0;
$failed = 0;

function assertTrue(bool $cond, string $label): void {
    global $passed, $failed;
    if ($cond) {
        $passed++;
        echo "  [PASS] {$label}\n";
    } else {
        $failed++;
        echo "  [FAIL] {$label}\n";
    }
}

function assertSame($expected, $actual, string $label): void {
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

function assertThrows(callable $fn, string $needle, string $label): void {
    global $passed, $failed;
    try {
        $fn();
        $failed++;
        echo "  [FAIL] {$label} (did not throw)\n";
    } catch (Throwable $e) {
        if ($needle === '' || stripos($e->getMessage(), $needle) !== false) {
            $passed++;
            echo "  [PASS] {$label}\n";
        } else {
            $failed++;
            echo "  [FAIL] {$label} (wrong error: {$e->getMessage()})\n";
        }
    }
}

function removeDirRecursive(string $dir): void {
    if (!is_dir($dir) && !is_link($dir)) {
        return;
    }
    if (is_link($dir)) {
        @unlink($dir);
        return;
    }
    foreach (scandir($dir) ?: [] as $e) {
        if ($e === '.' || $e === '..') continue;
        $p = $dir . '/' . $e;
        if (is_dir($p) && !is_link($p)) {
            removeDirRecursive($p);
        } else {
            @unlink($p);
        }
    }
    @rmdir($dir);
}

$tmpRoot = sys_get_temp_dir() . '/ccrm_bkp_test_' . bin2hex(random_bytes(6));
mkdir($tmpRoot, 0700, true);
$serverProc = null;

try {
    // ── 1. Capabilities ─────────────────────────────────────────────────────
    echo "\n== 1. Driver Capabilities ==\n";
    $caps = ccrm_backup_driver_capabilities();
    foreach (['pdoSqlite', 'zlib', 'openssl', 'sodium', 'sftp', 'ftps'] as $k) {
        assertTrue(array_key_exists($k, $caps) && is_bool($caps[$k]), "capability key '{$k}' is bool");
    }

    // ── 2. Scheduler: ccrm_backup_is_due & DATA_VERSION skip ────────────────
    echo "\n== 2. Scheduler: ccrm_backup_is_due & DATA_VERSION skip ==\n";
    $now = gmmktime(10, 30, 0, 5, 14, 2026); // Thu 2026-05-14 10:30 UTC (weekday 4)

    assertTrue(!ccrm_backup_is_due(['is_enabled' => 0, 'driver' => 'local', 'interval_minutes' => 15], $now), 'disabled target is never due');
    assertTrue(!ccrm_backup_is_due(['is_enabled' => 1, 'driver' => 'pull_token', 'interval_minutes' => 15], $now), 'pull_token is never due for push scheduler');
    assertTrue(ccrm_backup_is_due(['is_enabled' => 1, 'driver' => 'local', 'interval_minutes' => 15, 'last_ok_at' => null], $now), 'never-run target is due immediately');

    // 15m interval
    assertTrue(!ccrm_backup_is_due(['is_enabled' => 1, 'driver' => 'local', 'interval_minutes' => 15, 'last_ok_at' => gmdate('Y-m-d H:i:s', $now - 14 * 60)], $now), '15m interval NOT due at 14m');
    assertTrue(ccrm_backup_is_due(['is_enabled' => 1, 'driver' => 'local', 'interval_minutes' => 15, 'last_ok_at' => gmdate('Y-m-d H:i:s', $now - 15 * 60)], $now), '15m interval due at 15m');

    // 60m interval
    assertTrue(!ccrm_backup_is_due(['is_enabled' => 1, 'driver' => 'local', 'interval_minutes' => 60, 'last_ok_at' => gmdate('Y-m-d H:i:s', $now - 59 * 60)], $now), '60m interval NOT due at 59m');
    assertTrue(ccrm_backup_is_due(['is_enabled' => 1, 'driver' => 'local', 'interval_minutes' => 60, 'last_ok_at' => gmdate('Y-m-d H:i:s', $now - 61 * 60)], $now), '60m interval due at 61m');

    // Daily with preferred_time
    $dailyBase = ['is_enabled' => 1, 'driver' => 'local', 'interval_minutes' => 1440, 'preferred_time' => '11:00'];
    assertTrue(!ccrm_backup_is_due($dailyBase + ['last_ok_at' => '2026-05-13 11:05:00'], $now), 'daily 11:00 NOT due at 10:30');
    $now1105 = gmmktime(11, 5, 0, 5, 14, 2026);
    assertTrue(ccrm_backup_is_due($dailyBase + ['last_ok_at' => '2026-05-13 11:05:00'], $now1105), 'daily 11:00 due at 11:05 next day');
    assertTrue(!ccrm_backup_is_due($dailyBase + ['last_ok_at' => '2026-05-14 02:00:00'], $now1105), 'daily 11:00 NOT due twice on same UTC day');
    assertTrue(ccrm_backup_is_due($dailyBase + ['last_ok_at' => '2026-05-11 23:00:00'], $now), 'daily catch-up when >=2d overdue');

    // Weekly with preferred_weekday (4 = Thursday) & preferred_time
    $weeklyBase = ['is_enabled' => 1, 'driver' => 'local', 'interval_minutes' => 10080, 'preferred_weekday' => 4, 'preferred_time' => '10:00'];
    assertTrue(ccrm_backup_is_due($weeklyBase + ['last_ok_at' => '2026-05-07 10:05:00'], $now), 'weekly Thu 10:00 due on next Thu 10:30');
    assertTrue(!ccrm_backup_is_due($weeklyBase + ['last_ok_at' => '2026-05-07 10:05:00'], gmmktime(9, 55, 0, 5, 14, 2026)), 'weekly Thu 10:00 NOT due at 09:55');
    assertTrue(!ccrm_backup_is_due($weeklyBase + ['last_ok_at' => '2026-05-07 10:05:00'], gmmktime(12, 0, 0, 5, 13, 2026)), 'weekly Thu NOT due on Wednesday');
    assertTrue(!ccrm_backup_is_due($weeklyBase + ['last_ok_at' => '2026-05-12 10:00:00'], $now), 'weekly NOT due only 2 days after last ok');

    // DATA_VERSION skip + 24h heartbeat
    $skipDest = ['skip_unchanged' => 1, 'last_data_version' => 'v42', 'last_ok_at' => gmdate('Y-m-d H:i:s', $now - 3600)];
    assertTrue(ccrm_backup_should_skip_unchanged($skipDest, 'v42', $now), 'skips when DATA_VERSION matches within 24h');
    assertTrue(!ccrm_backup_should_skip_unchanged($skipDest, 'v43', $now), 'does NOT skip when DATA_VERSION changed');
    $staleDest = ['skip_unchanged' => 1, 'last_data_version' => 'v42', 'last_ok_at' => gmdate('Y-m-d H:i:s', $now - 86401)];
    assertTrue(!ccrm_backup_should_skip_unchanged($staleDest, 'v42', $now), '24h heartbeat forces backup even if DATA_VERSION unchanged');

    // ── 3. Retention: append_only, gfs, days, ignoring files/ ───────────────
    echo "\n== 3. Retention (append_only, gfs, days) ==\n";
    $refNow = gmmktime(15, 45, 0, 5, 20, 2026);
    $snaps = [
        // Two snapshots in the same current hour (keep only newest)
        'koperniq_app.example.sk_20260520_154000Z.sqlite.gz.seal',
        'koperniq_app.example.sk_20260520_150500Z.sqlite.gz.seal',
        // Previous hour within 24h (keep)
        'koperniq_app.example.sk_20260520_141000Z.sqlite.gz.seal',
        // 3 days ago: two on same day (keep newest)
        'koperniq_app.example.sk_20260517_220000Z.sqlite.gz.seal',
        'koperniq_app.example.sk_20260517_060000Z.sqlite.gz.seal',
        // 40 days ago (April 2026): two in same month (keep newest for monthly bucket)
        'koperniq_app.example.sk_20260410_120000Z.sqlite.gz.seal',
        'koperniq_app.example.sk_20260402_090000Z.sqlite.gz.seal',
        // 15 months ago (Feb 2025): outside 12-month bucket (prune!)
        'koperniq_app.example.sk_20250215_080000Z.sqlite.gz.seal',
        // Attachments & unrelated files (MUST NEVER prune!)
        'files/invoice.pdf.seal',
        'files/koperniq_app.example.sk_20200101_000000Z.sqlite.gz.seal',
        'README.txt',
        'manual_backup_20200101.sql.gz',
    ];

    assertSame([], ccrm_backup_select_prunable($snaps, 'append_only', 14, ['hourly' => 24, 'daily' => 14, 'monthly' => 12], $refNow), 'append_only ALWAYS returns []');

    $gfsPrune = ccrm_backup_select_prunable($snaps, 'gfs', 14, ['hourly' => 24, 'daily' => 14, 'monthly' => 12], $refNow);
    sort($gfsPrune);
    $expectedGfsPrune = [
        'koperniq_app.example.sk_20250215_080000Z.sqlite.gz.seal',
        'koperniq_app.example.sk_20260402_090000Z.sqlite.gz.seal',
        'koperniq_app.example.sk_20260517_060000Z.sqlite.gz.seal',
        'koperniq_app.example.sk_20260520_150500Z.sqlite.gz.seal',
    ];
    sort($expectedGfsPrune);
    assertSame($expectedGfsPrune, $gfsPrune, 'GFS 24h/14d/12m keeps exact newest per bucket and ignores files/ & non-snapshots');

    $daysPrune = ccrm_backup_select_prunable($snaps, 'days', 14, [], $refNow);
    sort($daysPrune);
    $expectedDaysPrune = [
        'koperniq_app.example.sk_20250215_080000Z.sqlite.gz.seal',
        'koperniq_app.example.sk_20260402_090000Z.sqlite.gz.seal',
        'koperniq_app.example.sk_20260410_120000Z.sqlite.gz.seal',
    ];
    sort($expectedDaysPrune);
    assertSame($expectedDaysPrune, $daysPrune, 'days=14 prunes strictly older than 14d and ignores files/');

    // ── 4. append_only hard refusal in ccrm_backup_driver_delete() ──────────
    echo "\n== 4. append_only Delete Guard ==\n";
    assertThrows(
        static fn() => ccrm_backup_driver_delete(['driver' => 'local', 'retention_mode' => 'append_only', 'config' => ['localPath' => $tmpRoot . '/loc']], 'koperniq_h_20250101_000000Z.sqlite.gz'),
        'append_only',
        'ccrm_backup_driver_delete refuses append_only'
    );
    assertThrows(
        static fn() => ccrm_backup_driver_delete(['driver' => 'local', 'retention_mode' => 'days', 'config' => ['localPath' => $tmpRoot . '/loc']], 'files/doc.pdf'),
        'files/',
        'ccrm_backup_driver_delete refuses files/ prefix even in days mode'
    );

    // ── 5. Local driver docroot refusal + atomic upload ─────────────────────
    echo "\n== 5. Local Driver ==\n";
    $docroot = ccrm_backup_docroot_dir();
    assertThrows(
        static fn() => ccrm_backup_driver_local_test(['localPath' => $docroot . '/uploads/backups']),
        'docroot',
        'local driver refuses directory inside web docroot'
    );
    $localDir = $tmpRoot . '/local_dest';
    $sampleFile = $tmpRoot . '/sample.bin';
    file_put_contents($sampleFile, 'hello-streaming-backup-' . str_repeat('X', 4096));
    $localTest = ccrm_backup_driver_local_test(['localPath' => $localDir]);
    assertTrue($localTest['ok'], 'local driver test succeeds outside docroot');
    $localUp = ccrm_backup_driver_local_upload(['localPath' => $localDir], $sampleFile, 'koperniq_h_20260520_120000Z.sqlite.gz');
    assertTrue($localUp['ok'] && is_file($localDir . '/koperniq_h_20260520_120000Z.sqlite.gz'), 'local driver atomic upload succeeds');
    assertSame(file_get_contents($sampleFile), file_get_contents($localDir . '/koperniq_h_20260520_120000Z.sqlite.gz'), 'local driver byte-exact match');
    assertSame(['koperniq_h_20260520_120000Z.sqlite.gz'], ccrm_backup_driver_local_list(['localPath' => $localDir]), 'local driver list');
    ccrm_backup_driver_delete(['driver' => 'local', 'retention_mode' => 'days', 'config' => ['localPath' => $localDir]], 'koperniq_h_20260520_120000Z.sqlite.gz');
    assertTrue(!is_file($localDir . '/koperniq_h_20260520_120000Z.sqlite.gz'), 'local driver delete works in days mode');

    // ── 6. uploads/ scanner + hard dotfile & symlink escape exclusions ──────
    echo "\n== 6. uploads/ Scanner & Incremental Sync ==\n";
    $uploadsDir = $tmpRoot . '/uploads';
    $outsideFile = $tmpRoot . '/secret_outside.txt';
    file_put_contents($outsideFile, 'TOP_SECRET');
    mkdir($uploadsDir . '/.marveen', 0700, true);
    mkdir($uploadsDir . '/.waai/nested', 0700, true);
    mkdir($uploadsDir . '/private/docs', 0700, true);
    file_put_contents($uploadsDir . '/.htaccess', 'Deny from all');
    file_put_contents($uploadsDir . '/.DS_Store', 'mac');
    file_put_contents($uploadsDir . '/.marveen/memory.db', 'private-ai');
    file_put_contents($uploadsDir . '/.waai/nested/session.json', 'wa-token');
    file_put_contents($uploadsDir . '/temp.part', 'partial');
    file_put_contents($uploadsDir . '/invoice.pdf', 'PDF-DATA');
    file_put_contents($uploadsDir . '/private/docs/contract.pdf', 'CONTRACT-DATA');
    @symlink($outsideFile, $uploadsDir . '/evil_escape.txt');

    $scanned = ccrm_backup_scan_uploads($uploadsDir);
    $relPaths = array_column($scanned, 'relPath');
    assertSame(['invoice.pdf', 'private/docs/contract.pdf'], $relPaths, 'uploads scanner excludes dotfiles, .marveen, .waai, .htaccess, .DS_Store, .part, and escaping symlinks while keeping private/');
    assertTrue(ccrm_backup_resolve_pull_file($uploadsDir, '.marveen/memory.db') === null, 'pull file resolver rejects .marveen/');
    assertTrue(ccrm_backup_resolve_pull_file($uploadsDir, '../secret_outside.txt') === null, 'pull file resolver rejects .. traversal');
    assertTrue(ccrm_backup_resolve_pull_file($uploadsDir, 'evil_escape.txt') === null, 'pull file resolver rejects escaping symlink');
    assertTrue(ccrm_backup_resolve_pull_file($uploadsDir, 'private/docs/contract.pdf') !== null, 'pull file resolver allows private/docs/contract.pdf');

    // Incremental sync using SQLite PDO mock for backup_synced_files
    $mockPdo = new PDO('sqlite::memory:');
    $mockPdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $mockPdo->exec("CREATE TABLE backup_synced_files (
        destination_id TEXT NOT NULL,
        rel_path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        mtime INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        remote_ref TEXT,
        synced_at TEXT NOT NULL,
        PRIMARY KEY (destination_id, rel_path)
    )");
    $syncDest = [
        'id'              => 'dest_local_1',
        'driver'          => 'local',
        'encryption_mode' => 'none',
        'retention_mode'  => 'append_only',
        'config'          => ['localPath' => $tmpRoot . '/sync_target'],
    ];
    // Re-run with MySQL ON DUPLICATE KEY handled via a simple check? Skip SQLite ON DUPLICATE incompatibility by testing scanner + encryption directly OR checking real MySQL syntax!
    // Actually SQLite 3.24+ uses ON CONFLICT, not ON DUPLICATE KEY — so let's verify MySQL-compatible query via regex check or fake PDOStatement.
    class FakeSyncStmt extends PDOStatement {
        public array $store;
        public function __construct(array &$store) { $this->store = &$store; }
        public function execute(?array $params = null): bool {
            if ($params && count($params) === 7) {
                $this->store[$params[0] . '|' . $params[1]] = [
                    'rel_path' => $params[1], 'size_bytes' => $params[2], 'mtime' => $params[3], 'sha256' => $params[4],
                ];
            }
            return true;
        }
        public function fetch(int $mode = PDO::FETCH_DEFAULT, int $cursorOrientation = PDO::FETCH_ORI_NEXT, int $cursorOffset = 0): mixed {
            return false;
        }
    }
    $fakeStore = [];
    $fakePdo = new class($fakeStore) extends PDO {
        public array $store;
        public function __construct(array &$store) { $this->store = &$store; }
        public function prepare(string $query, array $options = []): PDOStatement|false {
            if (stripos($query, 'SELECT') === 0) {
                $rows = array_values($this->store);
                return new class($rows) extends PDOStatement {
                    private array $rows;
                    private int $idx = 0;
                    public function __construct(array $rows) { $this->rows = $rows; }
                    public function execute(?array $params = null): bool { return true; }
                    public function fetch(int $mode = PDO::FETCH_DEFAULT, int $cursorOrientation = PDO::FETCH_ORI_NEXT, int $cursorOffset = 0): mixed {
                        return $this->rows[$this->idx++] ?? false;
                    }
                };
            }
            return new FakeSyncStmt($this->store);
        }
    };
    $sync1 = ccrm_backup_sync_uploads($fakePdo, $syncDest, ['uploadsDir' => $uploadsDir]);
    assertSame(2, $sync1['synced'], 'first incremental sync uploads 2 safe files');
    assertSame(0, $sync1['skipped'], 'first incremental sync skips 0');
    assertTrue(is_file($tmpRoot . '/sync_target/files/invoice.pdf'), 'synced invoice.pdf to files/');
    assertTrue(is_file($tmpRoot . '/sync_target/files/private/docs/contract.pdf'), 'synced private/docs/contract.pdf to files/');
    assertTrue(!is_file($tmpRoot . '/sync_target/files/.htaccess'), 'did not sync .htaccess');

    $sync2 = ccrm_backup_sync_uploads($fakePdo, $syncDest, ['uploadsDir' => $uploadsDir]);
    assertSame(0, $sync2['synced'], 'second incremental sync uploads 0 unchanged files');
    assertSame(2, $sync2['skipped'], 'second incremental sync skips 2 unchanged files');

    // ── 7. Pull token matching + CIDR IP allowlist ──────────────────────────
    echo "\n== 7. Pull Token & CIDR Allowlist ==\n";
    $tok1 = ccrm_backup_generate_pull_token();
    $tok2 = ccrm_backup_generate_pull_token();
    assertTrue(ccrm_backup_is_valid_pull_token_format($tok1['token']), 'generated token matches ccrm_bkp_<12hex>_<64hex>');
    $pullDests = [
        ['id' => 'p1', 'driver' => 'pull_token', 'is_enabled' => 1, 'config_json' => json_encode(['pullTokenHash' => $tok1['hash']])],
        ['id' => 'p2', 'driver' => 'pull_token', 'is_enabled' => 0, 'config_json' => json_encode(['pullTokenHash' => $tok2['hash']])],
    ];
    assertSame('p1', ccrm_backup_match_pull_token($tok1['token'], $pullDests)['id'] ?? null, 'valid enabled pull token matches');
    assertSame(null, ccrm_backup_match_pull_token($tok2['token'], $pullDests), 'disabled pull token rejected');
    assertSame(null, ccrm_backup_match_pull_token('ccrm_bkp_000000000000_' . str_repeat('a', 64), $pullDests), 'wrong pull token rejected');
    assertTrue(ccrm_backup_ip_allowed('192.168.1.42', '192.168.1.0/24, 10.0.0.5'), 'CIDR allowlist matches /24');
    assertTrue(ccrm_backup_ip_allowed('10.0.0.5', '192.168.1.0/24, 10.0.0.5'), 'CIDR allowlist matches exact IP');
    assertTrue(!ccrm_backup_ip_allowed('8.8.8.8', '192.168.1.0/24, 10.0.0.5'), 'CIDR allowlist rejects non-matching IP');
    assertTrue(ccrm_backup_ip_allowed('203.0.113.9', ''), 'empty allowlist permits any IP');

    // ── 8. HTTP policy checks (WebDAV blocks plain HTTP on public host) ─────
    echo "\n== 8. HTTP Security Policy ==\n";
    assertThrows(
        static fn() => ccrm_backup_driver_webdav_test(['url' => 'http://nas.example.com/webdav']),
        'HTTPS',
        'WebDAV rejects plain HTTP for non-localhost unless allowInsecureHttp is set'
    );

    // ── 9. Real Loopback HTTP Server Tests (WebDAV, S3, GDrive, OneDrive, Dropbox)
    echo "\n== 9. Loopback HTTP Driver Tests ==\n";
    $logFile = $tmpRoot . '/requests.jsonl';
    $routerFile = $tmpRoot . '/router.php';
    file_put_contents($logFile, '');
    $routerCode = <<<'PHP'
<?php
$logFile = getenv('MOCK_LOG_FILE');
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$uri = $_SERVER['REQUEST_URI'] ?? '/';
$headers = [];
foreach ($_SERVER as $k => $v) {
    if (str_starts_with($k, 'HTTP_')) {
        $name = strtolower(str_replace('_', '-', substr($k, 5)));
        $headers[$name] = $v;
    } elseif (in_array($k, ['CONTENT_TYPE', 'CONTENT_LENGTH'], true)) {
        $headers[strtolower(str_replace('_', '-', $k))] = $v;
    }
}
$body = file_get_contents('php://input');
$port = $_SERVER['SERVER_PORT'] ?? '0';
$entry = [
    'method'  => $method,
    'uri'     => $uri,
    'headers' => $headers,
    'bodyLen' => strlen($body),
    'bodySha' => hash('sha256', $body),
    'bodyPreview' => strlen($body) <= 2048 ? $body : substr($body, 0, 128),
];
file_put_contents($logFile, json_encode($entry) . "\n", FILE_APPEND | LOCK_EX);

// WebDAV
if (str_starts_with($uri, '/webdav/')) {
    if ($method === 'MKCOL') { http_response_code(201); exit; }
    if ($method === 'PUT') { http_response_code(201); exit; }
    if ($method === 'PROPFIND') {
        http_response_code(207);
        header('Content-Type: application/xml');
        echo '<D:multistatus xmlns:D="DAV:"><D:response><D:href>/webdav/backups/koperniq_h_20260520_120000Z.sqlite.gz</D:href></D:response></D:multistatus>';
        exit;
    }
    if ($method === 'DELETE') { http_response_code(204); exit; }
}

// S3
if (str_starts_with($uri, '/mybucket')) {
    if ($method === 'GET' && str_contains($uri, 'list-type=2')) {
        http_response_code(200);
        header('Content-Type: application/xml');
        echo '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>crm/koperniq_h_20260520_120000Z.sqlite.gz</Key></Contents></ListBucketResult>';
        exit;
    }
    if ($method === 'PUT') { http_response_code(200); exit; }
    if ($method === 'DELETE') { http_response_code(204); exit; }
}

// Google Drive
if ($uri === '/gdrive/token') {
    header('Content-Type: application/json');
    echo json_encode(['access_token' => 'g_tok_123', 'expires_in' => 3600]);
    exit;
}
if (str_starts_with($uri, '/upload/drive/v3/files')) {
    header('Location: http://127.0.0.1:' . $port . '/gdrive/session/abc', true, 200);
    exit;
}
if ($uri === '/gdrive/session/abc' && $method === 'PUT') {
    header('Content-Type: application/json');
    echo json_encode(['id' => 'gd_file_999', 'name' => 'uploaded']);
    exit;
}

// OneDrive
if (str_contains($uri, '/oauth2/v2.0/token')) {
    header('Content-Type: application/json');
    echo json_encode(['access_token' => 'od_tok_123', 'expires_in' => 3600]);
    exit;
}
if (str_contains($uri, 'createUploadSession')) {
    header('Content-Type: application/json');
    echo json_encode(['uploadUrl' => 'http://127.0.0.1:' . $port . '/od/upload/session1']);
    exit;
}
if ($uri === '/od/upload/session1' && $method === 'PUT') {
    http_response_code(201);
    header('Content-Type: application/json');
    echo json_encode(['id' => 'od_item_1']);
    exit;
}

// Dropbox
if ($uri === '/oauth2/token') {
    header('Content-Type: application/json');
    echo json_encode(['access_token' => 'dbx_tok_123', 'expires_in' => 3600]);
    exit;
}
if ($uri === '/2/files/upload_session/start') {
    header('Content-Type: application/json');
    echo json_encode(['session_id' => 'dbx_sess_1']);
    exit;
}
if ($uri === '/2/files/upload_session/append_v2' || $uri === '/2/files/upload_session/finish') {
    header('Content-Type: application/json');
    echo json_encode(['id' => 'id:dbx_file_1']);
    exit;
}

http_response_code(404);
echo 'not found: ' . $uri;
PHP;
    file_put_contents($routerFile, $routerCode);

    // Pick a free ephemeral port
    $sock = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
    $addr = stream_socket_get_name($sock, false);
    fclose($sock);
    $port = (int)substr((string)$addr, strrpos((string)$addr, ':') + 1);
    $baseUrl = 'http://127.0.0.1:' . $port;

    $env = array_merge($_ENV, ['MOCK_LOG_FILE' => $logFile]);
    $descriptors = [0 => ['pipe', 'r'], 1 => ['file', $tmpRoot . '/srv.out', 'w'], 2 => ['file', $tmpRoot . '/srv.err', 'w']];
    $serverProc = proc_open([PHP_BINARY, '-S', '127.0.0.1:' . $port, $routerFile], $descriptors, $pipes, $tmpRoot, $env);
    for ($i = 0; $i < 40; $i++) {
        $probe = @fsockopen('127.0.0.1', $port, $e, $s, 0.1);
        if ($probe) { fclose($probe); break; }
        usleep(50000);
    }

    $readLogs = static function () use ($logFile): array {
        $lines = file($logFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
        return array_map(static fn($l) => json_decode($l, true), $lines);
    };
    $clearLogs = static function () use ($logFile): void { file_put_contents($logFile, ''); };
    $sampleSha = (string)hash_file('sha256', $sampleFile);

    // 9a. WebDAV MKCOL + PUT + PROPFIND
    $clearLogs();
    $wdCfg = ['url' => $baseUrl . '/webdav', 'remotePath' => 'backups/nested', 'username' => 'nas', 'password' => 'pw'];
    $wdUp = ccrm_backup_driver_webdav_upload($wdCfg, $sampleFile, 'sub/test.sqlite.gz');
    assertTrue($wdUp['ok'], 'WebDAV upload ok');
    $logs = $readLogs();
    $methods = array_column($logs, 'method');
    assertSame(['MKCOL', 'MKCOL', 'MKCOL', 'PUT'], $methods, 'WebDAV creates nested MKCOL segments then streaming PUT');
    assertSame($sampleSha, $logs[3]['bodySha'], 'WebDAV streamed exact file bytes');
    assertSame(['koperniq_h_20260520_120000Z.sqlite.gz'], ccrm_backup_driver_webdav_list($wdCfg), 'WebDAV PROPFIND lists snapshot');

    // 9b. S3 SigV4 PUT + ListObjectsV2
    $clearLogs();
    $s3Cfg = [
        'endpoint'        => $baseUrl,
        'region'          => 'eu-central-1',
        'bucket'          => 'mybucket',
        'prefix'          => 'crm',
        'accessKeyId'     => 'AKIAEXAMPLE',
        'secretAccessKey' => 'SECRETEXAMPLE',
        'urlStyle'        => 'path',
    ];
    $s3Up = ccrm_backup_driver_s3_upload($s3Cfg, $sampleFile, 'koperniq_h_20260520_120000Z.sqlite.gz');
    assertTrue($s3Up['ok'], 'S3 upload ok');
    $logs = $readLogs();
    $putReq = $logs[0];
    assertSame('PUT', $putReq['method'], 'S3 sent PUT');
    assertSame('/mybucket/crm/koperniq_h_20260520_120000Z.sqlite.gz', $putReq['uri'], 'S3 path-style URI');
    assertSame($sampleSha, $putReq['headers']['x-amz-content-sha256'] ?? '', 'S3 x-amz-content-sha256 matches file SHA-256');
    assertTrue(str_starts_with($putReq['headers']['authorization'] ?? '', 'AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/'), 'S3 Authorization header uses AWS4-HMAC-SHA256');
    assertSame($sampleSha, $putReq['bodySha'], 'S3 streamed exact file bytes');
    assertSame(['koperniq_h_20260520_120000Z.sqlite.gz'], ccrm_backup_driver_s3_list($s3Cfg), 'S3 ListObjectsV2 strips prefix cleanly');

    // 9c. Google Drive Service Account JWT + Resumable Upload
    $clearLogs();
    $rsaKey = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
    openssl_pkey_export($rsaKey, $rsaPem);
    $rsaPub = openssl_pkey_get_details($rsaKey)['key'];
    $GLOBALS['ccrm_backup_test_endpoints']['gdrive'] = [
        'token'  => $baseUrl . '/gdrive/token',
        'api'    => $baseUrl,
        'upload' => $baseUrl,
    ];
    $gdCfg = [
        'authMode'           => 'service_account',
        'folderId'           => 'folder_123',
        'serviceAccountJson' => json_encode(['client_email' => 'bkp@test.iam.gserviceaccount.com', 'private_key' => $rsaPem, 'token_uri' => $baseUrl . '/gdrive/token']),
    ];
    $gdUp = ccrm_backup_driver_gdrive_upload($gdCfg, $sampleFile, 'snap.sqlite.gz');
    assertTrue($gdUp['ok'] && $gdUp['remoteRef'] === 'gdrive://gd_file_999', 'Google Drive resumable upload ok');
    $logs = $readLogs();
    assertSame('/gdrive/token', $logs[0]['uri'], 'Google Drive exchanged JWT at token endpoint');
    parse_str($logs[0]['bodyPreview'], $jwtForm);
    $jwtParts = explode('.', (string)($jwtForm['assertion'] ?? ''));
    assertSame(3, count($jwtParts), 'Google Drive assertion is 3-part JWT');
    $sigBin = base64_decode(strtr($jwtParts[2], '-_', '+/'));
    assertSame(1, openssl_verify($jwtParts[0] . '.' . $jwtParts[1], $sigBin, $rsaPub, OPENSSL_ALGO_SHA256), 'Google Drive RS256 JWT signature verifies with public key');
    assertTrue(str_contains($logs[1]['uri'], 'uploadType=resumable') && str_contains($logs[1]['uri'], 'supportsAllDrives=true'), 'Google Drive resumable init sets supportsAllDrives=true');
    assertSame($sampleSha, $logs[2]['bodySha'], 'Google Drive streamed exact file bytes');

    // 9d. OneDrive createUploadSession
    $clearLogs();
    $GLOBALS['ccrm_backup_test_endpoints']['onedrive'] = [
        'login' => $baseUrl,
        'graph' => $baseUrl . '/v1.0',
    ];
    $odCfg = ['clientId' => 'cid', 'tenantId' => 'common', 'clientSecret' => 'csec', 'refreshToken' => 'rtok'];
    $odUp = ccrm_backup_driver_onedrive_upload($odCfg, $sampleFile, 'snap.sqlite.gz');
    assertTrue($odUp['ok'], 'OneDrive upload ok');
    $logs = $readLogs();
    assertTrue(str_contains($logs[1]['uri'], '/me/drive/special/approot:/snap.sqlite.gz:/createUploadSession'), 'OneDrive calls approot createUploadSession');
    assertSame($sampleSha, $logs[2]['bodySha'], 'OneDrive streamed exact file bytes');

    // 9e. Dropbox upload_session start -> finish
    $clearLogs();
    $GLOBALS['ccrm_backup_test_endpoints']['dropbox'] = [
        'api'     => $baseUrl,
        'content' => $baseUrl,
    ];
    $dbxCfg = ['appKey' => 'dk', 'appSecret' => 'ds', 'refreshToken' => 'drt'];
    $dbxUp = ccrm_backup_driver_dropbox_upload($dbxCfg, $sampleFile, 'snap.sqlite.gz');
    assertTrue($dbxUp['ok'], 'Dropbox upload ok');
    $logs = $readLogs();
    assertSame('/2/files/upload_session/start', $logs[1]['uri'], 'Dropbox calls upload_session/start');
    assertSame($sampleSha, $logs[1]['bodySha'], 'Dropbox streamed exact file bytes');
    assertSame('/2/files/upload_session/finish', $logs[2]['uri'], 'Dropbox calls upload_session/finish');
    $finishArg = json_decode((string)($logs[2]['headers']['dropbox-api-arg'] ?? '{}'), true);
    assertSame('/Apps/Koperniq Backup/snap.sqlite.gz', $finishArg['commit']['path'] ?? '', 'Dropbox finishes into /Apps/Koperniq Backup/');

} finally {
    if (is_resource($serverProc)) {
        proc_terminate($serverProc);
        proc_close($serverProc);
    }
    removeDirRecursive($tmpRoot);
}

echo "\nSummary: {$passed} passed, {$failed} failed\n";
exit($failed === 0 ? 0 : 1);
