<?php
/**
 * Sessionless machine-to-machine backup pull endpoint.
 *
 * Authentication:
 *   Authorization: Bearer ccrm_bkp_<12hex>_<64hex>
 *   Verified via constant-time SHA-256 hash comparison against enabled pull_token destinations.
 *   Optional IP / CIDR allowlist (config.allowedIps).
 *
 * Actions:
 *   GET ?action=snapshot        Streams newest cached encrypted/plain snapshot (or generates fresh
 *                               if missing/older than minCacheMinutes). Logs a 'pull' row in backup_runs.
 *   GET ?action=files_manifest  JSON list of safe non-dotfile uploads/ entries ({relPath, size, mtime}).
 *   GET ?action=file&path=<rel> Streams encrypted/plain upload file (strictly rejects '..', '.', symlinks).
 */

require_once __DIR__ . '/backup_drivers.php';
require_once __DIR__ . '/backup_uploads_sync.php';

if (!function_exists('ccrm_backup_generate_pull_token')) {
    /** Generate a bearer token in format ccrm_bkp_<12hex>_<64hex>. */
    function ccrm_backup_generate_pull_token(): array {
        $prefix = 'ccrm_bkp_' . bin2hex(random_bytes(6)); // 12 hex chars
        $secret = bin2hex(random_bytes(32));              // 64 hex chars
        $token = $prefix . '_' . $secret;
        return [
            'token'  => $token,
            'prefix' => $prefix,
            'hash'   => hash('sha256', $token),
        ];
    }
}

if (!function_exists('ccrm_backup_is_valid_pull_token_format')) {
    function ccrm_backup_is_valid_pull_token_format(string $token): bool {
        return preg_match('/^ccrm_bkp_[0-9a-f]{12}_[0-9a-f]{64}$/', $token) === 1;
    }
}

if (!function_exists('ccrm_backup_match_pull_token')) {
    /**
     * Find the matching enabled pull_token destination using constant-time SHA-256 comparison.
     *
     * @param array<int, array<string, mixed>> $destinations
     * @return array<string, mixed>|null
     */
    function ccrm_backup_match_pull_token(string $bearerToken, array $destinations): ?array {
        $bearerToken = trim($bearerToken);
        if (!ccrm_backup_is_valid_pull_token_format($bearerToken)) {
            return null;
        }
        $candidateHash = hash('sha256', $bearerToken);
        $matched = null;
        foreach ($destinations as $dest) {
            if (($dest['driver'] ?? '') !== 'pull_token' || empty($dest['is_enabled'])) {
                continue;
            }
            $cfg = ccrm_backup_decode_dest_config($dest, false);
            $storedHash = strtolower(trim((string)($cfg['pullTokenHash'] ?? '')));
            if (strlen($storedHash) !== 64) {
                continue;
            }
            if (hash_equals($storedHash, $candidateHash)) {
                $matched = $dest;
            }
        }
        return $matched;
    }
}

if (!function_exists('ccrm_backup_ip_allowed')) {
    /** Check whether $remoteIp is allowed by comma/space/newline-separated IP or CIDR entries. */
    function ccrm_backup_ip_allowed(string $remoteIp, string $allowedIps): bool {
        $allowedIps = trim($allowedIps);
        if ($allowedIps === '') {
            return true;
        }
        $intLib = __DIR__ . '/integration_lib.php';
        if (!function_exists('ccrm_int_ip_in_range') && is_file($intLib)) {
            require_once $intLib;
        }
        if (!function_exists('ccrm_int_ip_in_range')) {
            return false;
        }
        foreach (preg_split('/[\s,;]+/', $allowedIps) ?: [] as $range) {
            $range = trim($range);
            if ($range === '') {
                continue;
            }
            if (ccrm_int_ip_in_range($remoteIp, $range)) {
                return true;
            }
        }
        return false;
    }
}

if (!function_exists('ccrm_backup_resolve_pull_file')) {
    /**
     * Safely resolve a requested relative path inside $uploadsDir.
     * Rejects '..', leading '.', NUL bytes, absolute paths, and escaping symlinks.
     */
    function ccrm_backup_resolve_pull_file(string $uploadsDir, string $relPath): ?string {
        if (!ccrm_backup_is_safe_upload_rel_path($relPath)) {
            return null;
        }
        $realRoot = realpath($uploadsDir);
        if ($realRoot === false || !is_dir($realRoot)) {
            return null;
        }
        $rootPrefix = rtrim(str_replace('\\', '/', $realRoot), '/') . '/';
        $candidate = $realRoot . '/' . str_replace('\\', '/', $relPath);
        $realTarget = realpath($candidate);
        if ($realTarget === false || !is_file($realTarget)) {
            return null;
        }
        $normTarget = str_replace('\\', '/', $realTarget);
        if (!str_starts_with($normTarget, $rootPrefix)) {
            return null;
        }
        return $realTarget;
    }
}

// ── HTTP Entrypoint ──────────────────────────────────────────────────────────
if (isset($_SERVER['SCRIPT_FILENAME']) && realpath((string)$_SERVER['SCRIPT_FILENAME']) === realpath(__FILE__)) {
    require_once __DIR__ . '/brand.php';
    require_once __DIR__ . '/backups_schema.php';

    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');

    $jsonError = static function (string $msg, int $status): void {
        http_response_code($status);
        header('Content-Type: application/json');
        echo json_encode(['success' => false, 'error' => $msg]);
        exit;
    };

    $configFile = dirname(__DIR__) . '/config.php';
    if (!file_exists($configFile)) {
        $jsonError(KOPERNIQ_PRODUCT_NAME . ' is not installed.', 503);
    }
    require_once $configFile;
    require_once __DIR__ . '/auth.php';

    $authHeader = trim((string)($_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '')));
    $bearer = '';
    if ($authHeader !== '' && preg_match('/^Bearer\s+(\S+)$/i', $authHeader, $m)) {
        $bearer = trim($m[1]);
    }
    if ($bearer === '') {
        $jsonError('Missing Bearer token.', 401);
    }

    try {
        $pdo = get_db_connection();
        ccrm_backups_ensure_tables($pdo);
        $stmt = $pdo->query("SELECT * FROM `backup_destinations` WHERE `driver` = 'pull_token' AND `is_enabled` = 1");
        $dests = $stmt ? $stmt->fetchAll(\PDO::FETCH_ASSOC) : [];
    } catch (\Throwable $e) {
        $jsonError('Database error.', 500);
    }

    $dest = ccrm_backup_match_pull_token($bearer, $dests);
    if ($dest === null) {
        $jsonError('Invalid or disabled pull token.', 401);
    }

    $cfg = ccrm_backup_decode_dest_config($dest, true);
    $remoteIp = trim((string)($_SERVER['REMOTE_ADDR'] ?? ''));
    $allowedIps = (string)($cfg['allowedIps'] ?? '');
    if ($allowedIps !== '' && !ccrm_backup_ip_allowed($remoteIp, $allowedIps)) {
        $jsonError('Client IP is not permitted for this pull token.', 403);
    }

    $action = (string)($_GET['action'] ?? 'snapshot');
    $destId = (string)$dest['id'];
    $uploadsDir = ccrm_backup_uploads_dir();

    if ($action === 'files_manifest') {
        $files = ccrm_backup_scan_uploads($uploadsDir);
        $out = [];
        foreach ($files as $f) {
            $out[] = ['relPath' => $f['relPath'], 'size' => $f['size'], 'mtime' => $f['mtime']];
        }
        header('Content-Type: application/json');
        echo json_encode(['success' => true, 'files' => $out]);
        exit;
    }

    if ($action === 'file') {
        $relPath = (string)($_GET['path'] ?? '');
        $realPath = ccrm_backup_resolve_pull_file($uploadsDir, $relPath);
        if ($realPath === null) {
            $jsonError('File not found or path rejected.', 404);
        }
        $enc = null;
        try {
            $enc = ccrm_backup_encrypt_temp_file($realPath, $dest);
            $dlName = basename($relPath) . $enc['ext'];
            header('Content-Type: application/octet-stream');
            header('Content-Length: ' . (string)$enc['bytes']);
            header('X-Backup-Sha256: ' . $enc['sha256']);
            header('Content-Disposition: attachment; filename="' . str_replace(['"', "\r", "\n"], '', $dlName) . '"');
            readfile($enc['path']);
        } catch (\Throwable $e) {
            $jsonError('Failed to prepare file: ' . $e->getMessage(), 500);
        } finally {
            if (is_array($enc) && !empty($enc['isTemp']) && !empty($enc['path']) && is_file($enc['path'])) {
                @unlink($enc['path']);
            }
        }
        exit;
    }

    if ($action === 'snapshot') {
        $t0 = microtime(true);
        $startedAt = gmdate('Y-m-d H:i:s');
        $format = ($dest['format'] ?? 'sqlite') === 'sql' ? 'sql' : 'sqlite';
        $redact = !empty($dest['redact_secrets']);
        $minCacheMin = max(0, (int)($cfg['minCacheMinutes'] ?? 5));
        $cacheDir = sys_get_temp_dir() . '/ccrm_bkp_pull_cache/' . preg_replace('/[^A-Za-z0-9_-]/', '', $destId);
        $encMode = (string)($dest['encryption_mode'] ?? 'public_key');
        $encExt = $encMode === 'public_key' ? '.seal' : ($encMode === 'passphrase' ? '.enc' : '');
        $baseExt = $format === 'sql' ? '.sql.gz' : '.sqlite.gz';
        $metaFile = $cacheDir . '/latest.json';
        $servedPath = '';
        $filename = '';
        $sha256 = '';
        $bytes = 0;
        $rawBytes = 0;
        $tableCount = 0;
        $rowCount = 0;
        $dataVersion = '';

        try {
            if (file_exists(__DIR__ . '/record_versions.php')) {
                require_once __DIR__ . '/record_versions.php';
                if (function_exists('ccrm_get_data_version')) {
                    $dataVersion = ccrm_get_data_version($pdo);
                }
            }

            $useCache = false;
            if ($minCacheMin > 0 && is_file($metaFile)) {
                $meta = json_decode((string)file_get_contents($metaFile), true);
                if (
                    is_array($meta)
                    && !empty($meta['path'])
                    && is_file((string)$meta['path'])
                    && ($meta['format'] ?? '') === $format
                    && ($meta['encMode'] ?? '') === $encMode
                    && (bool)($meta['redactSecrets'] ?? true) === $redact
                    && (time() - (int)($meta['createdTs'] ?? 0)) < ($minCacheMin * 60)
                ) {
                    $servedPath = (string)$meta['path'];
                    $filename = (string)$meta['filename'];
                    $sha256 = (string)$meta['sha256'];
                    $bytes = (int)filesize($servedPath);
                    $rawBytes = (int)($meta['rawBytes'] ?? $bytes);
                    $tableCount = (int)($meta['tableCount'] ?? 0);
                    $rowCount = (int)($meta['rowCount'] ?? 0);
                    $useCache = true;
                }
            }

            if (!$useCache) {
                $sqliteLib = ccrm_backup_scripts_dir() . '/sqlite_backup_lib.php';
                if (!is_file($sqliteLib)) {
                    throw new \RuntimeException('Snapshot library not available.');
                }
                require_once $sqliteLib;
                if (!is_dir($cacheDir) && !@mkdir($cacheDir, 0700, true) && !is_dir($cacheDir)) {
                    throw new \RuntimeException('Failed to create pull cache directory.');
                }

                $host = preg_replace('/[^A-Za-z0-9._-]/', '-', (string)($_SERVER['HTTP_HOST'] ?? gethostname() ?: 'koperniq'));
                $stamp = gmdate('Ymd_His') . 'Z';
                $filename = 'koperniq_' . $host . '_' . $stamp . $baseExt . $encExt;
                $tmpPlain = $cacheDir . '/tmp_' . bin2hex(random_bytes(4)) . $baseExt;
                $cachedTarget = $cacheDir . '/latest' . $baseExt . $encExt;

                $dbConfig = [
                    'host' => defined('DB_HOST') ? DB_HOST : '127.0.0.1',
                    'port' => defined('DB_PORT') ? DB_PORT : 3306,
                    'name' => defined('DB_NAME') ? DB_NAME : '',
                    'user' => defined('DB_USER') ? DB_USER : '',
                    'pass' => defined('DB_PASS') ? DB_PASS : '',
                ];
                $snap = ccrm_sqlite_snapshot_create($dbConfig, $tmpPlain, [
                    'format'        => $format,
                    'redactSecrets' => $redact,
                    'sourceHost'    => $host,
                    'dataVersion'   => $dataVersion,
                ]);
                $tableCount = (int)($snap['tableCount'] ?? 0);
                $rowCount = (int)($snap['rowCount'] ?? 0);
                $rawBytes = (int)($snap['rawBytes'] ?? 0);

                $enc = null;
                try {
                    $enc = ccrm_backup_encrypt_temp_file($tmpPlain, $dest);
                    $tmpAtomic = $cachedTarget . '.part.' . bin2hex(random_bytes(4));
                    if (!@copy($enc['path'], $tmpAtomic) || !@rename($tmpAtomic, $cachedTarget)) {
                        @unlink($tmpAtomic);
                        throw new \RuntimeException('Failed to store cached snapshot.');
                    }
                    $servedPath = $cachedTarget;
                    $sha256 = (string)$enc['sha256'];
                    $bytes = (int)filesize($servedPath);
                } finally {
                    @unlink($tmpPlain);
                    if (is_array($enc) && !empty($enc['isTemp']) && !empty($enc['path']) && is_file($enc['path'])) {
                        @unlink($enc['path']);
                    }
                }

                file_put_contents($metaFile, json_encode([
                    'path'       => $cachedTarget,
                    'filename'   => $filename,
                    'format'        => $format,
                    'encMode'       => $encMode,
                    'redactSecrets' => $redact,
                    'sha256'        => $sha256,
                    'rawBytes'   => $rawBytes,
                    'tableCount' => $tableCount,
                    'rowCount'   => $rowCount,
                    'createdTs'  => time(),
                ]));
            }

            $nowSql = gmdate('Y-m-d H:i:s');
            $durationMs = (int)round((microtime(true) - $t0) * 1000);
            $pdo->prepare(
                "INSERT INTO `backup_runs` (`destination_id`, `trigger_source`, `format`, `status`, `filename`, `remote_ref`, `table_count`, `row_count`, `raw_bytes`, `uploaded_bytes`, `sha256`, `data_version`, `duration_ms`, `started_at`, `finished_at`)
                 VALUES (?, 'pull', ?, 'ok', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            )->execute([
                $destId, $format, $filename, 'pull:' . $remoteIp, $tableCount, $rowCount,
                $rawBytes, $bytes, $sha256, $dataVersion, $durationMs, $startedAt, $nowSql,
            ]);
            $pdo->prepare(
                "UPDATE `backup_destinations` SET `last_run_at` = ?, `last_ok_at` = ?, `last_status` = 'ok', `last_error` = NULL, `last_data_version` = ?, `updated_at` = ? WHERE `id` = ?"
            )->execute([$nowSql, $nowSql, $dataVersion, $nowSql, $destId]);

            header('Content-Type: application/octet-stream');
            header('Content-Length: ' . (string)$bytes);
            header('X-Backup-Sha256: ' . $sha256);
            header('X-Backup-Format: ' . $format);
            header('X-Backup-Cached: ' . ($useCache ? '1' : '0'));
            header('Content-Disposition: attachment; filename="' . str_replace(['"', "\r", "\n"], '', $filename) . '"');
            readfile($servedPath);
            exit;
        } catch (\Throwable $e) {
            $nowSql = gmdate('Y-m-d H:i:s');
            $errMsg = mb_substr($e->getMessage(), 0, 1000);
            try {
                $pdo->prepare(
                    "INSERT INTO `backup_runs` (`destination_id`, `trigger_source`, `format`, `status`, `error_message`, `duration_ms`, `started_at`, `finished_at`)
                     VALUES (?, 'pull', ?, 'error', ?, ?, ?, ?)"
                )->execute([$destId, $format, $errMsg, (int)round((microtime(true) - $t0) * 1000), $startedAt, $nowSql]);
                $pdo->prepare(
                    "UPDATE `backup_destinations` SET `last_run_at` = ?, `last_status` = 'error', `last_error` = ?, `updated_at` = ? WHERE `id` = ?"
                )->execute([$nowSql, $errMsg, $nowSql, $destId]);
            } catch (\Throwable $ignore) {
            }
            $jsonError('Snapshot pull failed: ' . $errMsg, 500);
        }
    }

    $jsonError('Unknown action. Use snapshot, files_manifest, or file.', 400);
}
