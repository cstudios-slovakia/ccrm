<?php
/**
 * Backup & Disaster Recovery admin REST API.
 *
 * GET endpoints:
 *   ?action=badge               Returns HTTP 200 for all signed-in users (isAdmin:false for non-admins, never 403).
 *   ?action=status              Admin: capabilities, alerts, overall health, destinations, last 30 runs.
 *   ?action=download_decryptor  Admin: streams self-contained offline koperniq-decryptor.html.
 *   ?action=download_sqlite     Admin: streams fresh verified .sqlite.gz snapshot (audited).
 *
 * POST endpoints (admin-only + ccrm_is_cross_site_mutation() + audit_log):
 *   ?action=save_destination    Create or update a destination (preserves stored secrets when blank/masked).
 *   ?action=delete_destination  Remove a destination and its local tracking rows.
 *   ?action=test_destination    Test a saved ({id}) or unsaved ({destination}) connection live.
 *   ?action=run_now             Run scheduler immediately ({id?, force?}).
 *   ?action=rotate_pull_token   Generate & store SHA-256 hash of a new pull bearer token (shown once).
 *   ?action=save_alerts         Save failure/stale e-mail alert settings.
 *   ?action=keygen              Generate P-256 ECDH keypair via OpenSSL (optional server helper).
 *
 * Data-safety rule: NEVER calls ccrm_bump_data_version().
 */

require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/backups_schema.php';
require_once __DIR__ . '/backup_drivers.php';
require_once __DIR__ . '/backup_pull.php';

if (is_file(__DIR__ . '/sudo_lib.php')) {
    require_once __DIR__ . '/sudo_lib.php';
}
if (is_file(__DIR__ . '/exfiltration_alarm.php')) {
    require_once __DIR__ . '/exfiltration_alarm.php';
}

ccrm_send_cors('GET, POST, OPTIONS');
header('Cache-Control: no-store');

function ccrm_backups_json(array $payload, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json');
    echo json_encode($payload);
    exit;
}

function ccrm_backups_load_auto_lib(): void {
    $path = ccrm_backup_scripts_dir() . '/auto_backup.php';
    if (!is_file($path)) {
        throw new \RuntimeException('Backup scheduler library not found.');
    }
    require_once $path;
}

function ccrm_backups_format_dest(array $row, int $syncedCount, int $nowTs): array {
    $cfg = ccrm_backup_decode_dest_config($row, false);
    $masked = ccrm_backup_mask_config($cfg);
    $h = function_exists('ccrm_backup_destination_health')
        ? ccrm_backup_destination_health($row, $nowTs)
        : ['status' => 'idle', 'message' => ''];

    return [
        'id'               => (string)$row['id'],
        'name'             => (string)$row['name'],
        'driver'           => (string)$row['driver'],
        'format'           => (string)($row['format'] ?? 'sqlite'),
        'includeUploads'   => !empty($row['include_uploads']),
        'isEnabled'        => !empty($row['is_enabled']),
        'intervalMinutes'  => (int)($row['interval_minutes'] ?? 360),
        'preferredTime'    => $row['preferred_time'] !== null && $row['preferred_time'] !== '' ? (string)$row['preferred_time'] : null,
        'preferredWeekday' => $row['preferred_weekday'] !== null && $row['preferred_weekday'] !== '' ? (int)$row['preferred_weekday'] : null,
        'skipUnchanged'    => !empty($row['skip_unchanged']),
        'encryptionMode'   => (string)($row['encryption_mode'] ?? 'public_key'),
        'redactSecrets'    => !empty($row['redact_secrets']),
        'retentionMode'    => (string)($row['retention_mode'] ?? 'append_only'),
        'keepRemoteDays'   => $row['keep_remote_days'] !== null && $row['keep_remote_days'] !== '' ? (int)$row['keep_remote_days'] : null,
        'config'           => $masked,
        'syncedFilesCount' => $syncedCount,
        'lastRunAt'        => $row['last_run_at'] !== null ? (string)$row['last_run_at'] : null,
        'lastOkAt'         => $row['last_ok_at'] !== null ? (string)$row['last_ok_at'] : null,
        'lastStatus'       => $row['last_status'] !== null ? (string)$row['last_status'] : null,
        'lastError'        => $row['last_error'] !== null ? (string)$row['last_error'] : null,
        'healthStatus'     => (string)$h['status'],
    ];
}

function ccrm_backups_compute_badge(array $destRows, int $nowTs): array {
    $targets = [];
    $worst = 'none';
    $enabledCount = 0;

    foreach ($destRows as $row) {
        if (empty($row['is_enabled'])) {
            continue;
        }
        $enabledCount++;
        $h = ccrm_backup_destination_health($row, $nowTs);
        if ($h['status'] === 'error') {
            $targets[] = [
                'id'      => (string)$row['id'],
                'name'    => (string)$row['name'],
                'status'  => 'error',
                'message' => (string)$h['message'],
            ];
            $worst = 'error';
        } elseif ($h['status'] === 'stale') {
            $targets[] = [
                'id'      => (string)$row['id'],
                'name'    => (string)$row['name'],
                'status'  => 'stale',
                'message' => (string)$h['message'],
            ];
            if ($worst !== 'error') {
                $worst = 'stale';
            }
        }
    }

    if ($enabledCount > 0 && $worst === 'none') {
        $worst = 'ok';
    }

    return [
        'unhealthyCount' => count($targets),
        'worstStatus'    => $worst,
        'targets'        => $targets,
    ];
}

function ccrm_backups_compute_security_alerts(\PDO $pdo, bool $isAdmin): array {
    $alerts = [];
    $lockdownActive = false;

    try {
        $stmt = $pdo->query(
            "SELECT `lockdown_active`, `lockdown_reason`, `last_file_scan_status`, `last_audit_verify_status`
               FROM `security_policies` WHERE `id` = 1 LIMIT 1"
        );
        $row = $stmt ? $stmt->fetch(\PDO::FETCH_ASSOC) : false;
        if (is_array($row)) {
            if (!empty($row['lockdown_active'])) {
                $lockdownActive = true;
                $reason = trim((string)($row['lockdown_reason'] ?? ''));
                $alerts[] = [
                    'kind'     => 'lockdown',
                    'severity' => 'error',
                    'message'  => $reason !== ''
                        ? ('Emergency lockdown active: ' . $reason)
                        : 'Emergency read-only lockdown is active.',
                    'href'     => '#settings/system/security',
                ];
            }
            if ($isAdmin) {
                if (($row['last_file_scan_status'] ?? '') === 'mismatch') {
                    $alerts[] = [
                        'kind'     => 'file_integrity',
                        'severity' => 'error',
                        'message'  => 'File integrity mismatch detected.',
                        'href'     => '#settings/system/security',
                    ];
                }
                if (($row['last_audit_verify_status'] ?? '') === 'broken') {
                    $alerts[] = [
                        'kind'     => 'audit_chain',
                        'severity' => 'error',
                        'message'  => 'Audit log hash chain verification failed.',
                        'href'     => '#settings/system/security',
                    ];
                }
            }
        }
    } catch (\Throwable $e) {
        // Fail-soft when security_policies is not yet created.
    }

    if ($isAdmin) {
        try {
            $cStmt = $pdo->query("SELECT `status`, `detail` FROM `backup_canary_runs` ORDER BY `id` DESC LIMIT 1");
            $cRow = $cStmt ? $cStmt->fetch(\PDO::FETCH_ASSOC) : false;
            if (is_array($cRow)) {
                $cStatus = (string)($cRow['status'] ?? '');
                if ($cStatus === 'error' || $cStatus === 'warning') {
                    $alerts[] = [
                        'kind'     => 'canary',
                        'severity' => $cStatus === 'error' ? 'error' : 'stale',
                        'message'  => trim((string)($cRow['detail'] ?? '')) ?: 'Backup canary self-test reported issues.',
                        'href'     => '#settings/system/security',
                    ];
                }
            }
        } catch (\Throwable $e) {
            // Fail-soft when backup_canary_runs is not yet created.
        }
    }

    return [
        'securityAlerts' => $alerts,
        'lockdownActive' => $lockdownActive,
    ];
}

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    ccrm_backups_json(['success' => false, 'error' => (KOPERNIQ_PRODUCT_NAME . ' is not installed yet.')], 503);
}
require_once $configFile;

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = (string)($_GET['action'] ?? 'status');

$user = ccrm_current_user();
if ($user === null) {
    ccrm_require_auth();
}
$isAdmin = ccrm_is_admin($user);

// Non-admins get HTTP 200 empty badge (never 403!).
if ($method === 'GET' && $action === 'badge' && !$isAdmin) {
    $sec = ['securityAlerts' => [], 'lockdownActive' => false];
    try {
        $sec = ccrm_backups_compute_security_alerts(get_db_connection(), false);
    } catch (\Throwable $e) {
    }
    ccrm_backups_json([
        'success'        => true,
        'isAdmin'        => false,
        'unhealthyCount' => 0,
        'worstStatus'    => 'none',
        'targets'        => [],
        'securityAlerts' => $sec['securityAlerts'],
        'lockdownActive' => $sec['lockdownActive'],
    ]);
}

if (!$isAdmin) {
    ccrm_backups_json(['success' => false, 'error' => 'Administrator privileges required.'], 403);
}

if ($method === 'POST' && ccrm_is_cross_site_mutation()) {
    ccrm_backups_json(['success' => false, 'error' => 'Cross-origin request blocked.'], 403);
}

try {
    $pdo = get_db_connection();
    ccrm_backups_ensure_tables($pdo);
    ccrm_backups_load_auto_lib();
} catch (\Throwable $e) {
    if (function_exists('ccrm_log_exception')) {
        ccrm_log_exception($e);
    }
    ccrm_backups_json(['success' => false, 'error' => 'Database initialization failed.'], 500);
}

$nowTs = time();

// ── GET endpoints ────────────────────────────────────────────────────────────
if ($method === 'GET') {
    if ($action === 'badge') {
        $stmt = $pdo->query("SELECT * FROM `backup_destinations`");
        $rows = $stmt ? $stmt->fetchAll(\PDO::FETCH_ASSOC) : [];
        $badge = ccrm_backups_compute_badge($rows, $nowTs);
        $sec = ccrm_backups_compute_security_alerts($pdo, true);
        ccrm_backups_json([
            'success' => true,
            'isAdmin' => true,
        ] + $badge + $sec);
    }

    if ($action === 'status') {
        $caps = ccrm_backup_driver_capabilities();
        $m365Configured = false;
        if (is_file(__DIR__ . '/graph_client.php')) {
            require_once __DIR__ . '/graph_client.php';
            if (function_exists('ccrm_graph_app_config')) {
                $m365Configured = (bool)ccrm_graph_app_config($pdo);
            }
        }
        $caps['m365AppConfigured'] = $m365Configured;
        $caps['oauthRedirectUri'] = ccrm_app_base_url($pdo) . 'api/backup_oauth.php';

        // Alert settings
        $alertStmt = $pdo->query("SELECT `enabled`, `emails` FROM `backup_alert_settings` WHERE `id` = 1 LIMIT 1");
        $alertRow = $alertStmt ? $alertStmt->fetch(\PDO::FETCH_ASSOC) : false;
        $alerts = [
            'enabled' => $alertRow ? !empty($alertRow['enabled']) : true,
            'emails'  => $alertRow ? (string)($alertRow['emails'] ?? '') : '',
        ];

        // Destinations + synced files count per destination
        $destStmt = $pdo->query("SELECT * FROM `backup_destinations` ORDER BY `created_at` ASC");
        $destRows = $destStmt ? $destStmt->fetchAll(\PDO::FETCH_ASSOC) : [];
        $syncedCounts = [];
        try {
            $cntStmt = $pdo->query("SELECT `destination_id`, COUNT(*) AS `c` FROM `backup_synced_files` GROUP BY `destination_id`");
            if ($cntStmt) {
                while ($cr = $cntStmt->fetch(\PDO::FETCH_ASSOC)) {
                    $syncedCounts[(string)$cr['destination_id']] = (int)$cr['c'];
                }
            }
        } catch (\Throwable $ignore) {
        }

        $destNameMap = [];
        $destDriverMap = [];
        $destinations = [];
        $enabledCount = 0;
        foreach ($destRows as $row) {
            $id = (string)$row['id'];
            $destNameMap[$id] = (string)$row['name'];
            $destDriverMap[$id] = (string)$row['driver'];
            if (!empty($row['is_enabled'])) {
                $enabledCount++;
            }
            $destinations[] = ccrm_backups_format_dest($row, $syncedCounts[$id] ?? 0, $nowTs);
        }

        // Latest 30 runs
        $runsStmt = $pdo->query("SELECT * FROM `backup_runs` ORDER BY `id` DESC LIMIT 30");
        $runRows = $runsStmt ? $runsStmt->fetchAll(\PDO::FETCH_ASSOC) : [];
        $runs = [];
        $lastOkAt = null;
        $lastRowCount = 0;
        $lastTableCount = 0;
        $lastBytes = 0;
        foreach ($runRows as $r) {
            $dId = (string)$r['destination_id'];
            $runs[] = [
                'id'              => (int)$r['id'],
                'destinationId'   => $dId,
                'destinationName' => $destNameMap[$dId] ?? $dId,
                'driver'          => $destDriverMap[$dId] ?? '',
                'triggerSource'   => (string)$r['trigger_source'],
                'format'          => (string)$r['format'],
                'status'          => (string)$r['status'],
                'filename'        => $r['filename'] !== null ? (string)$r['filename'] : null,
                'remoteRef'       => $r['remote_ref'] !== null ? (string)$r['remote_ref'] : null,
                'tableCount'      => (int)($r['table_count'] ?? 0),
                'rowCount'        => (int)($r['row_count'] ?? 0),
                'filesSynced'     => (int)($r['files_synced'] ?? 0),
                'filesBytes'      => (int)($r['files_bytes'] ?? 0),
                'rawBytes'        => (int)($r['raw_bytes'] ?? 0),
                'uploadedBytes'   => (int)($r['uploaded_bytes'] ?? 0),
                'sha256'          => $r['sha256'] !== null ? (string)$r['sha256'] : null,
                'durationMs'      => (int)($r['duration_ms'] ?? 0),
                'errorMessage'    => $r['error_message'] !== null ? (string)$r['error_message'] : null,
                'startedAt'       => (string)$r['started_at'],
                'finishedAt'      => $r['finished_at'] !== null ? (string)$r['finished_at'] : null,
            ];
            if ($lastOkAt === null && ($r['status'] ?? '') === 'ok' && (int)($r['uploaded_bytes'] ?? 0) > 0) {
                $lastOkAt = (string)($r['finished_at'] ?? $r['started_at']);
                $lastRowCount = (int)($r['row_count'] ?? 0);
                $lastTableCount = (int)($r['table_count'] ?? 0);
                $lastBytes = (int)($r['uploaded_bytes'] ?? 0);
            }
        }

        $badge = ccrm_backups_compute_badge($destRows, $nowTs);
        $overall = $enabledCount === 0
            ? 'unconfigured'
            : ($badge['worstStatus'] === 'error' ? 'error' : ($badge['worstStatus'] === 'stale' ? 'stale' : 'ok'));

        ccrm_backups_json([
            'success'      => true,
            'capabilities' => $caps,
            'alerts'       => $alerts,
            'health'       => [
                'overall'        => $overall,
                'lastOkAt'       => $lastOkAt,
                'lastRowCount'   => $lastRowCount,
                'lastTableCount' => $lastTableCount,
                'lastBytes'      => $lastBytes,
            ],
            'destinations' => $destinations,
            'runs'         => $runs,
        ]);
    }

    if ($action === 'download_decryptor') {
        $lib = ccrm_backup_scripts_dir() . '/backup_decryptor_html.php';
        if (!is_file($lib)) {
            ccrm_backups_json(['success' => false, 'error' => 'Decryptor generator is not available.'], 500);
        }
        require_once $lib;
        $html = ccrm_backup_render_decryptor_html();
        header('Content-Type: text/html; charset=utf-8');
        header('Content-Disposition: attachment; filename="koperniq-decryptor.html"');
        header('X-Content-Type-Options: nosniff');
        header('Content-Length: ' . strlen($html));
        echo $html;
        exit;
    }

    if ($action === 'download_sqlite') {
        if (function_exists('ccrm_require_sudo')) {
            ccrm_require_sudo($pdo, $user);
        }
        $lib = ccrm_backup_scripts_dir() . '/sqlite_backup_lib.php';
        if (!is_file($lib)) {
            ccrm_backups_json(['success' => false, 'error' => 'SQLite snapshot engine is not available.'], 500);
        }
        require_once $lib;
        $tmp = tempnam(sys_get_temp_dir(), 'ccrm_dl_');
        $outPath = $tmp . '.sqlite.gz';
        @unlink($tmp);

        try {
            $host = preg_replace('/[^A-Za-z0-9._-]/', '-', (string)($_SERVER['HTTP_HOST'] ?? gethostname() ?: 'koperniq'));
            $filename = 'koperniq_' . $host . '_' . gmdate('Ymd_His') . 'Z.sqlite.gz';
            $dbConfig = [
                'host' => defined('DB_HOST') ? DB_HOST : '127.0.0.1',
                'port' => defined('DB_PORT') ? DB_PORT : 3306,
                'name' => defined('DB_NAME') ? DB_NAME : '',
                'user' => defined('DB_USER') ? DB_USER : '',
                'pass' => defined('DB_PASS') ? DB_PASS : '',
            ];
            $snap = ccrm_sqlite_snapshot_create($dbConfig, $outPath, [
                'format'        => 'sqlite',
                'redactSecrets' => true,
                'sourceHost'    => $host,
            ]);
            ccrm_audit_log($pdo, $user, 'backup.download_sqlite', 'Downloaded verified SQLite snapshot ' . $filename . ' (' . ($snap['rowCount'] ?? 0) . ' rows)');
            if (function_exists('ccrm_record_export_event')) {
                ccrm_record_export_event($pdo, $user, 'backup_download_sqlite', max(1, (int)($snap['rowCount'] ?? 1)));
            }

            header('Content-Type: application/gzip');
            header('Content-Disposition: attachment; filename="' . $filename . '"');
            header('X-Content-Type-Options: nosniff');
            header('X-Backup-Sha256: ' . (string)($snap['sha256'] ?? ''));
            header('Content-Length: ' . (string)filesize($outPath));
            readfile($outPath);
        } catch (\Throwable $e) {
            if (function_exists('ccrm_log_exception')) {
                ccrm_log_exception($e);
            }
            ccrm_backups_json(['success' => false, 'error' => 'Failed to generate snapshot: ' . $e->getMessage()], 500);
        } finally {
            if (is_file($outPath)) {
                @unlink($outPath);
            }
        }
        exit;
    }

    ccrm_backups_json(['success' => false, 'error' => 'Unknown GET action.'], 400);
}

// ── POST endpoints ───────────────────────────────────────────────────────────
if ($method !== 'POST') {
    ccrm_backups_json(['success' => false, 'error' => 'Method not allowed.'], 405);
}

$input = json_decode((string)file_get_contents('php://input'), true);
if (!is_array($input)) {
    $input = [];
}

try {
    if ($action === 'save_destination') {
        $d = isset($input['destination']) && is_array($input['destination']) ? $input['destination'] : $input;
        $id = trim((string)($d['id'] ?? ''));
        $isNew = false;
        $existing = null;
        if ($id !== '') {
            $stmt = $pdo->prepare("SELECT * FROM `backup_destinations` WHERE `id` = ?");
            $stmt->execute([$id]);
            $existing = $stmt->fetch(\PDO::FETCH_ASSOC) ?: null;
        }
        if (!$existing) {
            $isNew = true;
            $id = $id !== '' && preg_match('/^[A-Za-z0-9_-]{4,64}$/', $id) ? $id : ('bkp_' . bin2hex(random_bytes(8)));
        }

        $name = trim((string)($d['name'] ?? ''));
        if ($name === '') {
            ccrm_backups_json(['success' => false, 'error' => 'Destination name is required.'], 422);
        }
        $driver = strtolower(trim((string)($d['driver'] ?? '')));
        if (!in_array($driver, ccrm_backup_valid_drivers(), true)) {
            ccrm_backups_json(['success' => false, 'error' => 'Unsupported backup driver.'], 422);
        }

        $format = strtolower((string)($d['format'] ?? 'sqlite')) === 'sql' ? 'sql' : 'sqlite';
        $includeUploads = !empty($d['includeUploads']) ? 1 : 0;
        $isEnabled = array_key_exists('isEnabled', $d) ? (!empty($d['isEnabled']) ? 1 : 0) : 1;
        $intervalMinutes = max(15, min(43200, (int)($d['intervalMinutes'] ?? 360)));
        $preferredTime = isset($d['preferredTime']) && is_string($d['preferredTime']) && preg_match('/^([01]\d|2[0-3]):([0-5]\d)$/', trim($d['preferredTime']))
            ? trim($d['preferredTime'])
            : null;
        $preferredWeekday = isset($d['preferredWeekday']) && $d['preferredWeekday'] !== null && $d['preferredWeekday'] !== ''
            ? max(0, min(6, (int)$d['preferredWeekday']))
            : null;
        $skipUnchanged = array_key_exists('skipUnchanged', $d) ? (!empty($d['skipUnchanged']) ? 1 : 0) : 1;
        $encMode = strtolower((string)($d['encryptionMode'] ?? 'public_key'));
        if (!in_array($encMode, ['public_key', 'passphrase', 'none'], true)) {
            $encMode = 'public_key';
        }
        $redactSecrets = array_key_exists('redactSecrets', $d) ? (!empty($d['redactSecrets']) ? 1 : 0) : 1;
        $retentionMode = strtolower((string)($d['retentionMode'] ?? 'append_only'));
        if (!in_array($retentionMode, ['append_only', 'gfs', 'days'], true)) {
            $retentionMode = 'append_only';
        }
        $keepRemoteDays = isset($d['keepRemoteDays']) && $d['keepRemoteDays'] !== null && $d['keepRemoteDays'] !== ''
            ? max(1, min(3650, (int)$d['keepRemoteDays']))
            : null;

        $incomingCfg = isset($d['config']) && is_array($d['config']) ? $d['config'] : [];
        $existingCfg = $existing ? ccrm_backup_decode_dest_config($existing, false) : [];
        $mergedCfg = ccrm_backup_merge_secrets($incomingCfg, $existingCfg);

        // Validate local directory is outside docroot right on save.
        if ($driver === 'local') {
            ccrm_backup_local_validate_dir($mergedCfg);
        }

        // Auto-generate pull token once for new pull_token destinations (or if none exists yet).
        $generatedPullToken = null;
        if ($driver === 'pull_token' && empty($mergedCfg['pullTokenHash'])) {
            $tok = ccrm_backup_generate_pull_token();
            $mergedCfg['pullTokenHash'] = $tok['hash'];
            $mergedCfg['pullTokenPrefix'] = $tok['prefix'];
            $generatedPullToken = $tok['token'];
        }

        $nowSql = gmdate('Y-m-d H:i:s');
        $cfgJson = json_encode($mergedCfg, JSON_UNESCAPED_UNICODE);

        if ($isNew) {
            $pdo->prepare(
                "INSERT INTO `backup_destinations`
                 (`id`, `name`, `driver`, `format`, `include_uploads`, `is_enabled`, `interval_minutes`, `preferred_time`, `preferred_weekday`, `skip_unchanged`, `encryption_mode`, `redact_secrets`, `retention_mode`, `keep_remote_days`, `config_json`, `created_at`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            )->execute([
                $id, $name, $driver, $format, $includeUploads, $isEnabled,
                $intervalMinutes, $preferredTime, $preferredWeekday, $skipUnchanged,
                $encMode, $redactSecrets, $retentionMode, $keepRemoteDays, $cfgJson, $nowSql, $nowSql,
            ]);
            ccrm_audit_log($pdo, $user, 'backup.destination_create', 'Created backup destination "' . $name . '" (' . $driver . ', ' . $id . ')');
        } else {
            $pdo->prepare(
                "UPDATE `backup_destinations`
                 SET `name` = ?, `driver` = ?, `format` = ?, `include_uploads` = ?, `is_enabled` = ?,
                     `interval_minutes` = ?, `preferred_time` = ?, `preferred_weekday` = ?, `skip_unchanged` = ?,
                     `encryption_mode` = ?, `redact_secrets` = ?, `retention_mode` = ?, `keep_remote_days` = ?,
                     `config_json` = ?, `updated_at` = ?
                 WHERE `id` = ?"
            )->execute([
                $name, $driver, $format, $includeUploads, $isEnabled,
                $intervalMinutes, $preferredTime, $preferredWeekday, $skipUnchanged,
                $encMode, $redactSecrets, $retentionMode, $keepRemoteDays,
                $cfgJson, $nowSql, $id,
            ]);
            ccrm_audit_log($pdo, $user, 'backup.destination_update', 'Updated backup destination "' . $name . '" (' . $driver . ', ' . $id . ')');
        }

        $reload = $pdo->prepare("SELECT * FROM `backup_destinations` WHERE `id` = ?");
        $reload->execute([$id]);
        $savedRow = $reload->fetch(\PDO::FETCH_ASSOC);
        $cntStmt = $pdo->prepare("SELECT COUNT(*) FROM `backup_synced_files` WHERE `destination_id` = ?");
        $cntStmt->execute([$id]);
        $syncedCount = (int)$cntStmt->fetchColumn();

        $out = [
            'success'     => true,
            'destination' => ccrm_backups_format_dest($savedRow, $syncedCount, $nowTs),
        ];
        if ($generatedPullToken !== null) {
            $out['generatedPullToken'] = $generatedPullToken;
        }
        ccrm_backups_json($out);
    }

    if ($action === 'delete_destination') {
        if (function_exists('ccrm_require_sudo')) {
            ccrm_require_sudo($pdo, $user);
        }
        $id = trim((string)($input['id'] ?? ''));
        if ($id === '') {
            ccrm_backups_json(['success' => false, 'error' => 'Destination id is required.'], 400);
        }
        $stmt = $pdo->prepare("SELECT `name`, `driver` FROM `backup_destinations` WHERE `id` = ?");
        $stmt->execute([$id]);
        $row = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$row) {
            ccrm_backups_json(['success' => false, 'error' => 'Destination not found.'], 404);
        }
        $pdo->prepare("DELETE FROM `backup_synced_files` WHERE `destination_id` = ?")->execute([$id]);
        $pdo->prepare("DELETE FROM `backup_runs` WHERE `destination_id` = ?")->execute([$id]);
        $pdo->prepare("DELETE FROM `backup_destinations` WHERE `id` = ?")->execute([$id]);
        ccrm_audit_log($pdo, $user, 'backup.destination_delete', 'Deleted backup destination "' . $row['name'] . '" (' . $row['driver'] . ', ' . $id . ')');
        ccrm_backups_json(['success' => true]);
    }

    if ($action === 'test_destination') {
        $id = trim((string)($input['id'] ?? ''));
        $draft = isset($input['destination']) && is_array($input['destination']) ? $input['destination'] : null;

        if ($draft !== null) {
            $draftId = trim((string)($draft['id'] ?? $id));
            $existingCfg = [];
            if ($draftId !== '') {
                $stmt = $pdo->prepare("SELECT `config_json` FROM `backup_destinations` WHERE `id` = ?");
                $stmt->execute([$draftId]);
                $rawJson = $stmt->fetchColumn();
                if (is_string($rawJson)) {
                    $decoded = json_decode($rawJson, true);
                    if (is_array($decoded)) {
                        $existingCfg = $decoded;
                    }
                }
            }
            $incomingCfg = isset($draft['config']) && is_array($draft['config']) ? $draft['config'] : [];
            $mergedCfg = ccrm_backup_merge_secrets($incomingCfg, $existingCfg);
            $dest = [
                'id'              => $draftId,
                'driver'          => (string)($draft['driver'] ?? ''),
                'retention_mode'  => (string)($draft['retentionMode'] ?? 'append_only'),
                'config'          => $mergedCfg,
            ];
        } elseif ($id !== '') {
            $stmt = $pdo->prepare("SELECT * FROM `backup_destinations` WHERE `id` = ?");
            $stmt->execute([$id]);
            $dest = $stmt->fetch(\PDO::FETCH_ASSOC);
            if (!$dest) {
                ccrm_backups_json(['success' => false, 'error' => 'Destination not found.'], 404);
            }
        } else {
            ccrm_backups_json(['success' => false, 'error' => 'Provide destination id or draft configuration.'], 400);
        }

        try {
            $res = ccrm_backup_driver_test($dest, $pdo);
            ccrm_backups_json([
                'success'   => !empty($res['ok']),
                'latencyMs' => $res['latencyMs'] ?? null,
                'message'   => (string)($res['message'] ?? ''),
            ]);
        } catch (\Throwable $e) {
            ccrm_backups_json([
                'success' => false,
                'message' => $e->getMessage(),
                'error'   => $e->getMessage(),
            ]);
        }
    }

    if ($action === 'run_now') {
        $id = trim((string)($input['id'] ?? ''));
        $force = array_key_exists('force', $input) ? !empty($input['force']) : true;
        $res = ccrm_backup_run_scheduler($pdo, [
            'force'         => $force,
            'destinationId' => $id !== '' ? $id : null,
            'trigger'       => 'manual',
            'unlimited'     => true,
        ]);
        ccrm_audit_log($pdo, $user, 'backup.run_now', 'Manual backup run (dest=' . ($id !== '' ? $id : 'all') . ', ran=' . $res['ran'] . ', errors=' . $res['errors'] . ')');
        ccrm_backups_json([
            'success' => !empty($res['ok']),
            'results' => $res['results'] ?? [],
            'message' => !empty($res['locked'])
                ? 'Another backup job is already running.'
                : ('Completed: ' . (int)$res['ran'] . ' succeeded, ' . (int)$res['errors'] . ' failed.'),
        ]);
    }

    if ($action === 'rotate_pull_token') {
        if (function_exists('ccrm_require_sudo')) {
            ccrm_require_sudo($pdo, $user);
        }
        $id = trim((string)($input['id'] ?? ''));
        if ($id === '') {
            ccrm_backups_json(['success' => false, 'error' => 'Destination id is required.'], 400);
        }
        $stmt = $pdo->prepare("SELECT * FROM `backup_destinations` WHERE `id` = ? AND `driver` = 'pull_token'");
        $stmt->execute([$id]);
        $row = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$row) {
            ccrm_backups_json(['success' => false, 'error' => 'Pull-token destination not found.'], 404);
        }
        $cfg = ccrm_backup_decode_dest_config($row, false);
        $tok = ccrm_backup_generate_pull_token();
        $cfg['pullTokenHash'] = $tok['hash'];
        $cfg['pullTokenPrefix'] = $tok['prefix'];
        $pdo->prepare("UPDATE `backup_destinations` SET `config_json` = ?, `updated_at` = ? WHERE `id` = ?")
            ->execute([json_encode($cfg, JSON_UNESCAPED_UNICODE), gmdate('Y-m-d H:i:s'), $id]);
        ccrm_audit_log($pdo, $user, 'backup.rotate_pull_token', 'Rotated pull token for destination ' . $id . ' (prefix ' . $tok['prefix'] . ')');
        ccrm_backups_json(['success' => true, 'pullToken' => $tok['token']]);
    }

    if ($action === 'save_alerts') {
        $enabled = !empty($input['enabled']) ? 1 : 0;
        $emailsRaw = trim((string)($input['emails'] ?? ''));
        $valid = [];
        if ($emailsRaw !== '') {
            foreach (preg_split('/[\s,;]+/', $emailsRaw) ?: [] as $e) {
                $e = trim($e);
                if ($e === '') {
                    continue;
                }
                if (!filter_var($e, FILTER_VALIDATE_EMAIL)) {
                    ccrm_backups_json(['success' => false, 'error' => 'Invalid e-mail address: ' . $e], 422);
                }
                $valid[] = $e;
            }
        }
        $emailsClean = implode(', ', $valid);
        $pdo->prepare(
            "INSERT INTO `backup_alert_settings` (`id`, `enabled`, `emails`, `updated_at`)
             VALUES (1, ?, ?, ?)
             ON DUPLICATE KEY UPDATE `enabled` = VALUES(`enabled`), `emails` = VALUES(`emails`), `updated_at` = VALUES(`updated_at`)"
        )->execute([$enabled, $emailsClean, gmdate('Y-m-d H:i:s')]);
        ccrm_audit_log($pdo, $user, 'backup.save_alerts', 'Updated backup alerts (enabled=' . $enabled . ', emails=' . $emailsClean . ')');
        ccrm_backups_json(['success' => true, 'alerts' => ['enabled' => (bool)$enabled, 'emails' => $emailsClean]]);
    }

    if ($action === 'keygen') {
        $lib = ccrm_backup_scripts_dir() . '/backup_crypto_lib.php';
        if (!is_file($lib)) {
            ccrm_backups_json(['success' => false, 'error' => 'Crypto library not available.'], 500);
        }
        require_once $lib;
        $kp = ccrm_backup_keygen_p256();
        ccrm_audit_log($pdo, $user, 'backup.keygen', 'Generated P-256 backup keypair (fp=' . ($kp['fingerprint'] ?? '') . ')');
        ccrm_backups_json([
            'success'          => true,
            'publicKeySpkiB64' => $kp['publicKeySpkiB64'],
            'privateKeyPem'    => $kp['privateKeyPem'],
            'fingerprint'      => $kp['fingerprint'],
        ]);
    }

    ccrm_backups_json(['success' => false, 'error' => 'Unknown POST action.'], 400);
} catch (\Throwable $e) {
    if (function_exists('ccrm_log_exception')) {
        ccrm_log_exception($e);
    }
    ccrm_backups_json(['success' => false, 'error' => $e->getMessage()], 500);
}
