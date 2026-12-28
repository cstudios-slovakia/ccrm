<?php
/**
 * Automated backup scheduler & CLI runner.
 *
 * Library functions (no side effects on include):
 *   - ccrm_backup_is_due(array $dest, int $nowTs): bool
 *   - ccrm_backup_should_skip_unchanged(array $dest, string $dataVersion, int $nowTs): bool
 *   - ccrm_backup_destination_health(array $dest, int $nowTs): array
 *   - ccrm_backup_run_scheduler(PDO $pdo, array $opts = []): array
 *
 * CLI usage:
 *   php scripts/backup/auto_backup.php [--force] [--destination=<id>]
 */

if (!function_exists('ccrm_backup_api_dir')) {
    function ccrm_backup_api_dir(): string {
        $repoRoot = dirname(__DIR__, 2);
        if (is_file($repoRoot . '/api/backup_drivers.php')) {
            return $repoRoot . '/api';
        }
        return $repoRoot . '/public/api';
    }
}

if (!function_exists('ccrm_backup_parse_utc_datetime')) {
    function ccrm_backup_parse_utc_datetime(?string $dt): ?int {
        if ($dt === null || trim($dt) === '') {
            return null;
        }
        $ts = strtotime(trim($dt) . ' UTC');
        return $ts === false ? null : $ts;
    }
}

if (!function_exists('ccrm_backup_is_due')) {
    /**
     * Determine whether a backup destination is due to run at $nowTs (all schedule math in UTC).
     * Honors interval_minutes, preferred_time (HH:MM), and preferred_weekday (0=Sun..6=Sat).
     */
    function ccrm_backup_is_due(array $dest, int $nowTs): bool {
        if (empty($dest['is_enabled'])) {
            return false;
        }
        if (($dest['driver'] ?? '') === 'pull_token') {
            return false; // passive target — external server initiates pull
        }
        $interval = max(1, (int)($dest['interval_minutes'] ?? 360));
        $lastOkTs = ccrm_backup_parse_utc_datetime(isset($dest['last_ok_at']) ? (string)$dest['last_ok_at'] : null);
        if ($lastOkTs === null) {
            return true; // never succeeded yet -> run immediately
        }

        $prefTimeRaw = isset($dest['preferred_time']) && $dest['preferred_time'] !== null
            ? trim((string)$dest['preferred_time'])
            : '';
        $hasPrefTime = preg_match('/^([01]\d|2[0-3]):([0-5]\d)$/', $prefTimeRaw, $tm) === 1;
        $prefMinutes = $hasPrefTime ? ((int)$tm[1] * 60 + (int)$tm[2]) : null;
        $nowMinutes = (int)gmdate('G', $nowTs) * 60 + (int)gmdate('i', $nowTs);

        $hasPrefWeekday = isset($dest['preferred_weekday']) && $dest['preferred_weekday'] !== null && $dest['preferred_weekday'] !== '';
        $prefWeekday = $hasPrefWeekday ? max(0, min(6, (int)$dest['preferred_weekday'])) : null;

        // Weekly schedule (interval >= 7 days or explicit preferred_weekday)
        if ($interval >= 10080 || $prefWeekday !== null) {
            $elapsed = $nowTs - $lastOkTs;
            if ($elapsed < 6 * 86400) {
                return false;
            }
            if ($elapsed >= 8 * 86400) {
                return true; // catch up if missed a full week window
            }
            $targetDay = $prefWeekday ?? (int)gmdate('w', $lastOkTs);
            $nowDay = (int)gmdate('w', $nowTs);
            if ($nowDay !== $targetDay) {
                return false;
            }
            if ($prefMinutes !== null && $nowMinutes < $prefMinutes) {
                return false;
            }
            return true;
        }

        // Daily schedule with preferred_time
        if ($interval >= 1440 && $hasPrefTime) {
            $lastDate = gmdate('Y-m-d', $lastOkTs);
            $nowDate = gmdate('Y-m-d', $nowTs);
            if ($lastDate === $nowDate) {
                return false;
            }
            if (($nowTs - $lastOkTs) >= 2 * 86400) {
                return true; // catch up immediately if missed yesterday
            }
            return $nowMinutes >= $prefMinutes;
        }

        // Interval-based schedule (15m, 60m, 360m, 720m, daily without preferred_time)
        return ($nowTs - $lastOkTs) >= ($interval * 60);
    }
}

if (!function_exists('ccrm_backup_should_skip_unchanged')) {
    /**
     * Skip rebuilding DB snapshot when skip_unchanged is enabled, DATA_VERSION matches
     * last_data_version, and a successful backup occurred within the last 24h (heartbeat).
     */
    function ccrm_backup_should_skip_unchanged(array $dest, string $currentDataVersion, int $nowTs): bool {
        if (empty($dest['skip_unchanged']) || $currentDataVersion === '') {
            return false;
        }
        $lastVer = (string)($dest['last_data_version'] ?? '');
        if ($lastVer === '' || !hash_equals($lastVer, $currentDataVersion)) {
            return false;
        }
        $lastOkTs = ccrm_backup_parse_utc_datetime(isset($dest['last_ok_at']) ? (string)$dest['last_ok_at'] : null);
        if ($lastOkTs === null) {
            return false;
        }
        return ($nowTs - $lastOkTs) < 86400;
    }
}

if (!function_exists('ccrm_backup_destination_health')) {
    /** @return array{status:'ok'|'stale'|'error'|'idle',message:string} */
    function ccrm_backup_destination_health(array $dest, int $nowTs): array {
        if (empty($dest['is_enabled'])) {
            return ['status' => 'idle', 'message' => 'Disabled'];
        }
        $lastStatus = (string)($dest['last_status'] ?? '');
        if ($lastStatus === 'error') {
            return ['status' => 'error', 'message' => (string)($dest['last_error'] ?? 'Last backup failed')];
        }
        $intervalSec = max(900, (int)($dest['interval_minutes'] ?? 360) * 60);
        $staleAfter = max(2 * $intervalSec, 3600);
        $lastOkTs = ccrm_backup_parse_utc_datetime(isset($dest['last_ok_at']) ? (string)$dest['last_ok_at'] : null);
        if ($lastOkTs === null) {
            $createdTs = ccrm_backup_parse_utc_datetime(isset($dest['created_at']) ? (string)$dest['created_at'] : null);
            if ($createdTs !== null && ($nowTs - $createdTs) > max($staleAfter, 7200)) {
                return ['status' => 'stale', 'message' => 'No successful backup recorded yet'];
            }
            return ['status' => 'idle', 'message' => 'Waiting for first backup'];
        }
        if (($nowTs - $lastOkTs) > $staleAfter) {
            $hours = round(($nowTs - $lastOkTs) / 3600, 1);
            return ['status' => 'stale', 'message' => 'Last successful backup was ' . $hours . ' h ago'];
        }
        return ['status' => 'ok', 'message' => 'Healthy'];
    }
}

if (!function_exists('ccrm_backup_send_alerts_if_needed')) {
    function ccrm_backup_send_alerts_if_needed(\PDO $pdo, array $unhealthy, int $nowTs): bool {
        if (!$unhealthy) {
            return false;
        }
        try {
            $stmt = $pdo->query("SELECT * FROM `backup_alert_settings` WHERE `id` = 1 LIMIT 1");
            $row = $stmt ? $stmt->fetch(\PDO::FETCH_ASSOC) : false;
            if (!$row || empty($row['enabled'])) {
                return false;
            }
            $emailsRaw = trim((string)($row['emails'] ?? ''));
            if ($emailsRaw === '') {
                return false;
            }
            // Throttle alerts to once per 6 hours (21600s).
            $lastAlertTs = ccrm_backup_parse_utc_datetime(isset($row['last_alert_at']) ? (string)$row['last_alert_at'] : null);
            if ($lastAlertTs !== null && ($nowTs - $lastAlertTs) < 21600) {
                return false;
            }
            $recipients = [];
            foreach (preg_split('/[\s,;]+/', $emailsRaw) ?: [] as $e) {
                $e = trim($e);
                if ($e !== '' && filter_var($e, FILTER_VALIDATE_EMAIL)) {
                    $recipients[] = $e;
                }
            }
            if (!$recipients) {
                return false;
            }

            $apiDir = ccrm_backup_api_dir();
            if (!function_exists('ccrm_load_integrations_config') && is_file($apiDir . '/auth.php')) {
                require_once $apiDir . '/auth.php';
            }
            if (!function_exists('ccrm_send_system_mail') && is_file($apiDir . '/mail_broker.php')) {
                require_once $apiDir . '/mail_broker.php';
            }
            if (!function_exists('ccrm_send_system_mail') || !function_exists('ccrm_load_integrations_config')) {
                return false;
            }
            $mailCfg = ccrm_load_integrations_config($pdo);
            if (function_exists('ccrm_system_mail_configured') && !ccrm_system_mail_configured($mailCfg)) {
                return false;
            }

            $rowsHtml = '';
            foreach ($unhealthy as $u) {
                $rowsHtml .= '<li><strong>' . htmlspecialchars((string)$u['name'], ENT_QUOTES, 'UTF-8') . '</strong>'
                    . ' (' . htmlspecialchars((string)$u['status'], ENT_QUOTES, 'UTF-8') . '): '
                    . htmlspecialchars((string)$u['message'], ENT_QUOTES, 'UTF-8') . '</li>';
            }
            $subject = '[Koperniq] Backup alert (' . count($unhealthy) . ' target' . (count($unhealthy) === 1 ? '' : 's') . ' need attention)';
            $html = '<p>One or more Koperniq backup targets reported errors or are overdue:</p>'
                . '<ul>' . $rowsHtml . '</ul>'
                . '<p>Check Settings &rarr; System &rarr; Backups for details.</p>';

            $sent = false;
            foreach ($recipients as $to) {
                try {
                    ccrm_send_system_mail($mailCfg, $to, $subject, $html);
                    $sent = true;
                } catch (\Throwable $e) {
                    error_log('[ccrm backup alert] mail to ' . $to . ' failed: ' . $e->getMessage());
                }
            }
            if ($sent) {
                $pdo->prepare("UPDATE `backup_alert_settings` SET `last_alert_at` = ? WHERE `id` = 1")
                    ->execute([gmdate('Y-m-d H:i:s', $nowTs)]);
            }
            return $sent;
        } catch (\Throwable $e) {
            error_log('[ccrm backup alert] ' . $e->getMessage());
            return false;
        }
    }
}

if (!function_exists('ccrm_backup_run_scheduler')) {
    /**
     * Execute due backup jobs, sharing one DB snapshot per format|redact combo per tick.
     *
     * @param array{force?:bool,destinationId?:?string,trigger?:string,unlimited?:bool,nowTs?:int} $opts
     * @return array{ok:bool,locked?:bool,ran:int,skipped:int,errors:int,results:array<int,array<string,mixed>>,alertSent:bool}
     */
    function ccrm_backup_run_scheduler(\PDO $pdo, array $opts = []): array {
        $apiDir = ccrm_backup_api_dir();
        require_once $apiDir . '/backups_schema.php';
        require_once $apiDir . '/backup_drivers.php';
        require_once $apiDir . '/backup_uploads_sync.php';
        require_once $apiDir . '/backup_retention.php';
        require_once __DIR__ . '/sqlite_backup_lib.php';

        ccrm_backups_ensure_tables($pdo);

        $force = !empty($opts['force']);
        $onlyDestId = isset($opts['destinationId']) && $opts['destinationId'] !== '' ? (string)$opts['destinationId'] : null;
        $trigger = (string)($opts['trigger'] ?? 'cron');
        $unlimited = !empty($opts['unlimited']) || $trigger === 'cli';
        $nowTs = isset($opts['nowTs']) ? (int)$opts['nowTs'] : time();
        $nowSql = gmdate('Y-m-d H:i:s', $nowTs);

        // Non-blocking MySQL named lock to prevent overlapping cron ticks.
        $lockAcquired = true;
        try {
            $lockStmt = $pdo->query("SELECT GET_LOCK('ccrm_auto_backup', 0)");
            if ($lockStmt !== false) {
                $lockAcquired = ((int)$lockStmt->fetchColumn() === 1);
            }
        } catch (\Throwable $e) {
            $lockAcquired = true;
        }
        if (!$lockAcquired) {
            return ['ok' => true, 'locked' => true, 'ran' => 0, 'skipped' => 0, 'errors' => 0, 'results' => [], 'alertSent' => false];
        }

        $sharedSnapshots = [];
        $results = [];
        $ran = 0;
        $skipped = 0;
        $errors = 0;

        try {
            $dataVersion = '';
            if (is_file($apiDir . '/record_versions.php')) {
                require_once $apiDir . '/record_versions.php';
                if (function_exists('ccrm_get_data_version')) {
                    $dataVersion = ccrm_get_data_version($pdo);
                }
            }

            if ($onlyDestId !== null) {
                $stmt = $pdo->prepare("SELECT * FROM `backup_destinations` WHERE `id` = ?");
                $stmt->execute([$onlyDestId]);
                $dests = $stmt->fetchAll(\PDO::FETCH_ASSOC);
            } else {
                $stmt = $pdo->query("SELECT * FROM `backup_destinations` WHERE `is_enabled` = 1 ORDER BY `created_at` ASC");
                $dests = $stmt ? $stmt->fetchAll(\PDO::FETCH_ASSOC) : [];
            }

            $dbConfig = [
                'host' => defined('DB_HOST') ? DB_HOST : '127.0.0.1',
                'port' => defined('DB_PORT') ? DB_PORT : 3306,
                'name' => defined('DB_NAME') ? DB_NAME : '',
                'user' => defined('DB_USER') ? DB_USER : '',
                'pass' => defined('DB_PASS') ? DB_PASS : '',
            ];
            $hostLabel = preg_replace('/[^A-Za-z0-9._-]/', '-', (string)($_SERVER['HTTP_HOST'] ?? gethostname() ?: 'koperniq'));
            $stamp = gmdate('Ymd_His', $nowTs) . 'Z';

            foreach ($dests as $dest) {
                $destId = (string)$dest['id'];
                $driver = strtolower((string)$dest['driver']);
                if ($driver === 'pull_token') {
                    continue;
                }
                if (!$force && !ccrm_backup_is_due($dest, $nowTs)) {
                    $skipped++;
                    continue;
                }

                $t0 = microtime(true);
                $startedAt = gmdate('Y-m-d H:i:s');
                $format = ($dest['format'] ?? 'sqlite') === 'sql' ? 'sql' : 'sqlite';
                $redact = !empty($dest['redact_secrets']);
                $encMode = (string)($dest['encryption_mode'] ?? 'public_key');
                $retentionMode = (string)($dest['retention_mode'] ?? 'append_only');
                $keepDays = max(1, (int)($dest['keep_remote_days'] ?? 14));
                $includeUploads = !empty($dest['include_uploads']);
                $lastRealOkAt = null;
                try {
                    $lro = $pdo->prepare("SELECT `finished_at` FROM `backup_runs` WHERE `destination_id` = ? AND `status` = 'ok' AND `filename` IS NOT NULL ORDER BY `id` DESC LIMIT 1");
                    $lro->execute([$destId]);
                    $lroVal = $lro->fetchColumn();
                    if (is_string($lroVal) && $lroVal !== '') {
                        $lastRealOkAt = $lroVal;
                    }
                } catch (\Throwable $lroe) {
                    $lastRealOkAt = null;
                }
                $destForSkip = $dest;
                $destForSkip['last_ok_at'] = $lastRealOkAt;
                $skipDb = !$force && ccrm_backup_should_skip_unchanged($destForSkip, $dataVersion, $nowTs);

                $rowRes = [
                    'destinationId' => $destId,
                    'name'          => (string)$dest['name'],
                    'driver'        => $driver,
                    'status'        => 'ok',
                    'skippedDb'     => $skipDb,
                    'filesSynced'   => 0,
                    'filesBytes'    => 0,
                    'uploadedBytes' => 0,
                    'pruned'        => 0,
                    'error'         => null,
                ];

                $enc = null;
                try {
                    $tableCount = 0;
                    $rowCount = 0;
                    $rawBytes = 0;
                    $uploadedBytes = 0;
                    $sha256 = null;
                    $filename = null;
                    $remoteRef = null;

                    if (!$skipDb) {
                        $snapKey = $format . '|' . ($redact ? '1' : '0');
                        if (!isset($sharedSnapshots[$snapKey])) {
                            $baseExt = $format === 'sql' ? '.sql.gz' : '.sqlite.gz';
                            $tmpSnap = tempnam(sys_get_temp_dir(), 'ccrm_bkp_snap_');
                            $snapPath = $tmpSnap . $baseExt;
                            @unlink($tmpSnap);
                            $meta = ccrm_sqlite_snapshot_create($dbConfig, $snapPath, [
                                'format'        => $format,
                                'redactSecrets' => $redact,
                                'sourceHost'    => $hostLabel,
                                'dataVersion'   => $dataVersion,
                            ]);
                            $sharedSnapshots[$snapKey] = $meta + ['baseExt' => $baseExt];
                        }
                        $snap = $sharedSnapshots[$snapKey];
                        $tableCount = (int)($snap['tableCount'] ?? 0);
                        $rowCount = (int)($snap['rowCount'] ?? 0);
                        $rawBytes = (int)($snap['rawBytes'] ?? 0);

                        $enc = ccrm_backup_encrypt_temp_file((string)$snap['path'], $dest);
                        $filename = 'koperniq_' . $hostLabel . '_' . $stamp . $snap['baseExt'] . $enc['ext'];
                        $up = ccrm_backup_driver_upload($dest, $enc['path'], $filename, $pdo);
                        $uploadedBytes = (int)($up['bytes'] ?? $enc['bytes']);
                        $remoteRef = (string)($up['remoteRef'] ?? $filename);
                        $sha256 = (string)($enc['sha256'] ?? '');
                        $rowRes['uploadedBytes'] = $uploadedBytes;
                    }

                    $filesSynced = 0;
                    $filesBytes = 0;
                    $uploadErrors = [];
                    if ($includeUploads) {
                        $syncRes = ccrm_backup_sync_uploads($pdo, $dest, ['unlimited' => $unlimited]);
                        $filesSynced = (int)$syncRes['synced'];
                        $filesBytes = (int)$syncRes['bytes'];
                        $uploadErrors = $syncRes['errors'];
                        $rowRes['filesSynced'] = $filesSynced;
                        $rowRes['filesBytes'] = $filesBytes;
                    }

                    // Remote retention pruning (NEVER invoked in append_only mode).
                    if ($retentionMode !== 'append_only') {
                        try {
                            $remoteList = ccrm_backup_driver_list($dest, '', $pdo);
                            $toPrune = ccrm_backup_select_prunable($remoteList, $retentionMode, $keepDays, ['hourly' => 24, 'daily' => 14, 'monthly' => 12], $nowTs);
                            foreach ($toPrune as $oldName) {
                                ccrm_backup_driver_delete($dest, $oldName, $pdo);
                                $rowRes['pruned']++;
                            }
                        } catch (\Throwable $re) {
                            $uploadErrors[] = 'Retention: ' . $re->getMessage();
                        }
                    }

                    $status = ($skipDb && $filesSynced === 0 && !$uploadErrors) ? 'skipped' : ($uploadErrors ? 'error' : 'ok');
                    $errMsg = $uploadErrors ? mb_substr(implode('; ', $uploadErrors), 0, 1000) : null;
                    $finishedAt = gmdate('Y-m-d H:i:s');
                    $durationMs = (int)round((microtime(true) - $t0) * 1000);

                    $pdo->prepare(
                        "INSERT INTO `backup_runs` (`destination_id`, `trigger_source`, `format`, `status`, `filename`, `remote_ref`, `table_count`, `row_count`, `files_synced`, `files_bytes`, `raw_bytes`, `uploaded_bytes`, `sha256`, `data_version`, `duration_ms`, `error_message`, `started_at`, `finished_at`)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
                    )->execute([
                        $destId, $trigger, $format, $status, $filename, $remoteRef,
                        $tableCount, $rowCount, $filesSynced, $filesBytes, $rawBytes, $uploadedBytes,
                        $sha256, $dataVersion, $durationMs, $errMsg, $startedAt, $finishedAt,
                    ]);

                    if ($status === 'error') {
                        $pdo->prepare(
                            "UPDATE `backup_destinations` SET `last_run_at` = ?, `last_status` = 'error', `last_error` = ?, `updated_at` = ? WHERE `id` = ?"
                        )->execute([$finishedAt, $errMsg, $finishedAt, $destId]);
                        $errors++;
                        $rowRes['status'] = 'error';
                        $rowRes['error'] = $errMsg;
                    } else {
                        $pdo->prepare(
                            "UPDATE `backup_destinations` SET `last_run_at` = ?, `last_ok_at` = ?, `last_status` = 'ok', `last_error` = NULL, `last_data_version` = ?, `updated_at` = ? WHERE `id` = ?"
                        )->execute([$finishedAt, $finishedAt, $dataVersion, $finishedAt, $destId]);
                        if ($status === 'skipped') {
                            $skipped++;
                            $rowRes['status'] = 'skipped';
                        } else {
                            $ran++;
                        }
                    }

                    // Prune backup_runs history to newest 200 rows per destination.
                    try {
                        $keepIdsStmt = $pdo->prepare("SELECT `id` FROM `backup_runs` WHERE `destination_id` = ? ORDER BY `id` DESC LIMIT 200");
                        $keepIdsStmt->execute([$destId]);
                        $ids = $keepIdsStmt->fetchAll(\PDO::FETCH_COLUMN);
                        if (count($ids) === 200) {
                            $minKeepId = (int)end($ids);
                            $pdo->prepare("DELETE FROM `backup_runs` WHERE `destination_id` = ? AND `id` < ?")
                                ->execute([$destId, $minKeepId]);
                        }
                    } catch (\Throwable $pe) {
                        // non-fatal
                    }
                } catch (\Throwable $e) {
                    $finishedAt = gmdate('Y-m-d H:i:s');
                    $durationMs = (int)round((microtime(true) - $t0) * 1000);
                    $errMsg = mb_substr($e->getMessage(), 0, 1000);
                    $pdo->prepare(
                        "INSERT INTO `backup_runs` (`destination_id`, `trigger_source`, `format`, `status`, `duration_ms`, `error_message`, `started_at`, `finished_at`)
                         VALUES (?, ?, ?, 'error', ?, ?, ?, ?)"
                    )->execute([$destId, $trigger, $format, $durationMs, $errMsg, $startedAt, $finishedAt]);
                    $pdo->prepare(
                        "UPDATE `backup_destinations` SET `last_run_at` = ?, `last_status` = 'error', `last_error` = ?, `updated_at` = ? WHERE `id` = ?"
                    )->execute([$finishedAt, $errMsg, $finishedAt, $destId]);
                    $errors++;
                    $rowRes['status'] = 'error';
                    $rowRes['error'] = $errMsg;
                } finally {
                    if (is_array($enc) && !empty($enc['isTemp']) && !empty($enc['path']) && is_file($enc['path'])) {
                        @unlink($enc['path']);
                    }
                }

                $results[] = $rowRes;
            }

            // Check health of ALL enabled destinations (including passive pull_token targets) for alerts.
            $allStmt = $pdo->query("SELECT * FROM `backup_destinations` WHERE `is_enabled` = 1");
            $allEnabled = $allStmt ? $allStmt->fetchAll(\PDO::FETCH_ASSOC) : [];
            $unhealthy = [];
            foreach ($allEnabled as $d) {
                $h = ccrm_backup_destination_health($d, $nowTs);
                if ($h['status'] === 'error' || $h['status'] === 'stale') {
                    $unhealthy[] = [
                        'id'      => (string)$d['id'],
                        'name'    => (string)$d['name'],
                        'status'  => $h['status'],
                        'message' => $h['message'],
                    ];
                }
            }
            $alertSent = ccrm_backup_send_alerts_if_needed($pdo, $unhealthy, $nowTs);

            return [
                'ok'        => $errors === 0,
                'ran'       => $ran,
                'skipped'   => $skipped,
                'errors'    => $errors,
                'results'   => $results,
                'alertSent' => $alertSent,
            ];
        } finally {
            foreach ($sharedSnapshots as $snap) {
                if (!empty($snap['path']) && is_file((string)$snap['path'])) {
                    @unlink((string)$snap['path']);
                }
            }
            try {
                $pdo->query("SELECT RELEASE_LOCK('ccrm_auto_backup')");
            } catch (\Throwable $e) {
            }
        }
    }
}

// ── Direct CLI Entrypoint ────────────────────────────────────────────────────
if (PHP_SAPI === 'cli' && isset($_SERVER['SCRIPT_FILENAME']) && realpath((string)$_SERVER['SCRIPT_FILENAME']) === realpath(__FILE__)) {
    $repoRoot = dirname(__DIR__, 2);
    $configFile = $repoRoot . '/config.php';
    if (!is_file($configFile)) {
        fwrite(STDERR, "config.php not found at {$configFile}\n");
        exit(1);
    }
    require_once $configFile;

    $force = false;
    $destId = null;
    foreach (array_slice($argv ?? [], 1) as $arg) {
        if ($arg === '--force') {
            $force = true;
        } elseif (str_starts_with($arg, '--destination=')) {
            $destId = trim(substr($arg, strlen('--destination=')));
        }
    }

    try {
        $pdo = get_db_connection();
        $res = ccrm_backup_run_scheduler($pdo, [
            'force'         => $force,
            'destinationId' => $destId,
            'trigger'       => 'cli',
            'unlimited'     => true,
        ]);
        echo json_encode($res, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n";
        exit(!empty($res['ok']) ? 0 : 1);
    } catch (\Throwable $e) {
        fwrite(STDERR, "auto_backup failed: " . $e->getMessage() . "\n");
        exit(1);
    }
}
