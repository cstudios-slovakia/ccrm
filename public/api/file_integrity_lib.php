<?php
/**
 * File-Integrity Monitoring (FIM) Watchdog.
 *
 * Hashes executable web files (*.php, .htaccess, index.html) in docroot, api/,
 * and scripts/backup/ (excluding vendor/, node_modules/, uploads/, dist/, .git/,
 * test-results/), and separately scans uploads/ for ANY forbidden executable
 * script extension (.php, .phtml, .phar, .php[0-9], .cgi, .pl, .py, .sh, .asp,
 * .aspx, .jsp).
 *
 * Never modifies DATA_VERSION or sync tables.
 */

if (!function_exists('ccrm_fim_default_root')) {
    function ccrm_fim_default_root(): string {
        return dirname(__DIR__);
    }
}

if (!function_exists('ccrm_fim_excluded_dirs')) {
    function ccrm_fim_excluded_dirs(): array {
        return ['vendor', 'node_modules', 'uploads', 'dist', '.git', 'test-results'];
    }
}

if (!function_exists('ccrm_fim_is_monitored_file')) {
    function ccrm_fim_is_monitored_file(string $filename): bool {
        $lower = strtolower($filename);
        if ($lower === '.htaccess' || $lower === 'index.html') {
            return true;
        }
        return (bool)preg_match('/\.php$/i', $lower);
    }
}

if (!function_exists('ccrm_fim_is_forbidden_upload')) {
    function ccrm_fim_is_forbidden_upload(string $filename): bool {
        $clean = rtrim($filename, ". \t\r\n");
        return (bool)preg_match('/\.(php|phtml|phar|php[0-9]|cgi|pl|py|sh|asp|aspx|jsp)$/i', $clean);
    }
}

if (!function_exists('ccrm_fim_is_runtime_npm_helper')) {
    /**
     * Allow non-web build/helper scripts (.py/.sh/.pl) shipped inside npm node_modules
     * under internal runtime dot-folders (uploads/.marveen/, uploads/.waai/), while still
     * flagging any PHP/ASP/JSP/CGI web-executable file anywhere in uploads/.
     */
    function ccrm_fim_is_runtime_npm_helper(string $relPath): bool {
        $norm = str_replace('\\', '/', $relPath);
        if (!preg_match('#^uploads/\.(marveen|waai)/(?:.+/)?node_modules/.+\.(py|sh|pl)$#i', $norm)) {
            return false;
        }
        return true;
    }
}

if (!function_exists('ccrm_fim_collect_files')) {
    /**
     * Collect all monitored executable files and any suspect scripts in uploads/.
     *
     * @return array{files:array<string,array{abs:string,size:int}>,uploadsSuspect:string[]}
     */
    function ccrm_fim_collect_files(string $rootDir): array {
        $root = rtrim(str_replace('\\', '/', $rootDir), '/');
        $files = [];
        $uploadsSuspect = [];
        if ($root === '' || !is_dir($root)) {
            return ['files' => $files, 'uploadsSuspect' => $uploadsSuspect];
        }

        $excluded = array_flip(ccrm_fim_excluded_dirs());

        $addFile = static function (string $absPath) use ($root, &$files): void {
            if (!is_file($absPath) || is_link($absPath)) {
                return;
            }
            $norm = str_replace('\\', '/', $absPath);
            if (!str_starts_with($norm, $root . '/')) {
                return;
            }
            $rel = substr($norm, strlen($root) + 1);
            $base = basename($rel);
            if (!ccrm_fim_is_monitored_file($base)) {
                return;
            }
            $size = @filesize($absPath);
            $files[$rel] = [
                'abs'  => $absPath,
                'size' => $size === false ? 0 : (int)$size,
            ];
        };

        $scanDirRecursive = static function (string $startDir) use ($root, $excluded, $addFile): void {
            if (!is_dir($startDir) || is_link($startDir)) {
                return;
            }
            $it = new \RecursiveIteratorIterator(
                new \RecursiveCallbackFilterIterator(
                    new \RecursiveDirectoryIterator($startDir, \FilesystemIterator::SKIP_DOTS),
                    static function (\SplFileInfo $current) use ($excluded): bool {
                        if ($current->isLink()) {
                            return false;
                        }
                        if ($current->isDir()) {
                            return !isset($excluded[strtolower($current->getFilename())]);
                        }
                        return true;
                    }
                ),
                \RecursiveIteratorIterator::LEAVES_ONLY
            );
            foreach ($it as $fileInfo) {
                if ($fileInfo instanceof \SplFileInfo && $fileInfo->isFile()) {
                    $addFile($fileInfo->getPathname());
                }
            }
        };

        // 1) Top-level docroot files only (non-recursive).
        $topEntries = @scandir($root);
        if (is_array($topEntries)) {
            foreach ($topEntries as $entry) {
                if ($entry === '.' || $entry === '..') {
                    continue;
                }
                $full = $root . '/' . $entry;
                if (is_file($full) && !is_link($full)) {
                    $addFile($full);
                }
            }
        }

        // 2) api/ recursively.
        $scanDirRecursive($root . '/api');

        // 3) scripts/backup/ recursively.
        $scanDirRecursive($root . '/scripts/backup');

        // 4) uploads/ recursively for forbidden executable extensions.
        $uploadsDir = $root . '/uploads';
        if (is_dir($uploadsDir) && !is_link($uploadsDir)) {
            $uIt = new \RecursiveIteratorIterator(
                new \RecursiveDirectoryIterator($uploadsDir, \FilesystemIterator::SKIP_DOTS),
                \RecursiveIteratorIterator::LEAVES_ONLY
            );
            foreach ($uIt as $fileInfo) {
                if (!($fileInfo instanceof \SplFileInfo) || !$fileInfo->isFile() || $fileInfo->isLink()) {
                    continue;
                }
                if (ccrm_fim_is_forbidden_upload($fileInfo->getFilename())) {
                    $norm = str_replace('\\', '/', $fileInfo->getPathname());
                    if (str_starts_with($norm, $root . '/')) {
                        $rel = substr($norm, strlen($root) + 1);
                        if (!ccrm_fim_is_runtime_npm_helper($rel)) {
                            $uploadsSuspect[] = $rel;
                        }
                    }
                }
            }
        }

        ksort($files, SORT_STRING);
        sort($uploadsSuspect, SORT_STRING);

        return ['files' => $files, 'uploadsSuspect' => $uploadsSuspect];
    }
}

if (!function_exists('ccrm_fim_update_policy_status')) {
    function ccrm_fim_update_policy_status(\PDO $pdo, string $scannedAt, string $status, array $detail): void {
        try {
            $detailJson = json_encode($detail, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            if ($detailJson !== false && strlen($detailJson) > 65000) {
                $detailJson = substr($detailJson, 0, 65000);
            }
            $stmt = $pdo->prepare(
                "UPDATE `security_policies`
                    SET `last_file_scan_at` = ?, `last_file_scan_status` = ?, `last_file_scan_detail` = ?
                  WHERE `id` = 1"
            );
            $stmt->execute([$scannedAt, $status, $detailJson ?: '{}']);
        } catch (\Throwable $e) {
            // Fail-soft when security_policies table/row is not yet present.
        }
    }
}

if (!function_exists('ccrm_fim_seal_baseline')) {
    /**
     * Recompute and store SHA-256 hashes of all monitored files as the trusted baseline.
     *
     * @return array{sealedCount:int,sealedAt:string}
     */
    function ccrm_fim_seal_baseline(\PDO $pdo, ?string $rootDir = null): array {
        $root = $rootDir !== null ? $rootDir : ccrm_fim_default_root();
        $collected = ccrm_fim_collect_files($root);
        $nowSql = gmdate('Y-m-d H:i:s');

        $rows = [];
        foreach ($collected['files'] as $rel => $meta) {
            $hash = @hash_file('sha256', $meta['abs']);
            if ($hash === false) {
                continue;
            }
            $rows[] = [$rel, $hash, $meta['size'], $nowSql];
        }

        $startedTx = false;
        try {
            if (!$pdo->inTransaction()) {
                $pdo->beginTransaction();
                $startedTx = true;
            }
            $pdo->exec("DELETE FROM `file_integrity_baseline`");
            $ins = $pdo->prepare(
                "INSERT INTO `file_integrity_baseline` (`rel_path`, `sha256`, `size_bytes`, `sealed_at`)
                 VALUES (?, ?, ?, ?)"
            );
            foreach ($rows as $r) {
                $ins->execute($r);
            }
            if ($startedTx) {
                $pdo->commit();
            }
        } catch (\Throwable $e) {
            if ($startedTx && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $status = count($collected['uploadsSuspect']) > 0 ? 'mismatch' : 'ok';
        ccrm_fim_update_policy_status($pdo, $nowSql, $status, [
            'checkedCount'   => count($rows),
            'modified'       => [],
            'added'          => [],
            'missing'        => [],
            'uploadsSuspect' => array_slice($collected['uploadsSuspect'], 0, 50),
        ]);

        return [
            'sealedCount' => count($rows),
            'sealedAt'    => $nowSql,
        ];
    }
}

if (!function_exists('ccrm_fim_should_log_alert')) {
    function ccrm_fim_should_log_alert(\PDO $pdo, string $action, int $windowMinutes = 15): bool {
        try {
            $driver = strtolower((string)$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME));
            if ($driver === 'sqlite') {
                $stmt = $pdo->prepare(
                    "SELECT COUNT(*) FROM `audit_log` WHERE `action` = ? AND `created_at` >= datetime('now', ?)"
                );
                $stmt->execute([$action, '-' . $windowMinutes . ' minutes']);
            } else {
                $stmt = $pdo->prepare(
                    "SELECT COUNT(*) FROM `audit_log` WHERE `action` = ? AND `created_at` >= (NOW() - INTERVAL " . (int)$windowMinutes . " MINUTE)"
                );
                $stmt->execute([$action]);
            }
            return (int)$stmt->fetchColumn() === 0;
        } catch (\Throwable $e) {
            return true;
        }
    }
}

if (!function_exists('ccrm_fim_scan')) {
    /**
     * Scan monitored files against `file_integrity_baseline` and inspect `uploads/`
     * for forbidden executable scripts.
     *
     * @return array{ok:bool,status:string,checkedCount:int,modified:string[],added:string[],missing:string[],uploadsSuspect:string[],scannedAt:string}
     */
    function ccrm_fim_scan(\PDO $pdo, ?string $rootDir = null, bool $autoSealIfEmpty = true): array {
        $root = $rootDir !== null ? $rootDir : ccrm_fim_default_root();
        $nowSql = gmdate('Y-m-d H:i:s');
        $collected = ccrm_fim_collect_files($root);
        $currentFiles = $collected['files'];
        $uploadsSuspect = $collected['uploadsSuspect'];

        $baseline = [];
        try {
            $stmt = $pdo->query("SELECT `rel_path`, `sha256` FROM `file_integrity_baseline`");
            if ($stmt) {
                while ($row = $stmt->fetch(\PDO::FETCH_ASSOC)) {
                    $baseline[(string)$row['rel_path']] = (string)$row['sha256'];
                }
            }
        } catch (\Throwable $e) {
            return [
                'ok'             => count($uploadsSuspect) === 0,
                'status'         => count($uploadsSuspect) > 0 ? 'mismatch' : 'unsealed',
                'checkedCount'   => count($currentFiles),
                'modified'       => [],
                'added'          => [],
                'missing'        => [],
                'uploadsSuspect' => $uploadsSuspect,
                'scannedAt'      => $nowSql,
            ];
        }

        if (empty($baseline)) {
            if ($autoSealIfEmpty) {
                $sealed = ccrm_fim_seal_baseline($pdo, $root);
                $status = count($uploadsSuspect) > 0 ? 'mismatch' : 'ok';
                if ($status === 'mismatch' && function_exists('ccrm_audit_log') && ccrm_fim_should_log_alert($pdo, 'security.file_tampered')) {
                    $summary = 'Forbidden executable file(s) in uploads/: ' . implode(', ', array_slice($uploadsSuspect, 0, 10));
                    ccrm_audit_log($pdo, null, 'security.file_tampered', $summary);
                }
                return [
                    'ok'             => $status === 'ok',
                    'status'         => $status,
                    'checkedCount'   => $sealed['sealedCount'],
                    'modified'       => [],
                    'added'          => [],
                    'missing'        => [],
                    'uploadsSuspect' => $uploadsSuspect,
                    'scannedAt'      => $sealed['sealedAt'],
                ];
            }

            $status = count($uploadsSuspect) > 0 ? 'mismatch' : 'unsealed';
            ccrm_fim_update_policy_status($pdo, $nowSql, $status, [
                'checkedCount'   => count($currentFiles),
                'modified'       => [],
                'added'          => [],
                'missing'        => [],
                'uploadsSuspect' => array_slice($uploadsSuspect, 0, 50),
            ]);
            return [
                'ok'             => $status === 'unsealed',
                'status'         => $status,
                'checkedCount'   => count($currentFiles),
                'modified'       => [],
                'added'          => [],
                'missing'        => [],
                'uploadsSuspect' => $uploadsSuspect,
                'scannedAt'      => $nowSql,
            ];
        }

        $modified = [];
        $added = [];
        $missing = [];
        $checkedCount = 0;

        foreach ($currentFiles as $rel => $meta) {
            $checkedCount++;
            if (!array_key_exists($rel, $baseline)) {
                $added[] = $rel;
                continue;
            }
            $hash = @hash_file('sha256', $meta['abs']);
            if ($hash === false || !hash_equals($baseline[$rel], $hash)) {
                $modified[] = $rel;
            }
        }

        foreach ($baseline as $rel => $_hash) {
            if (!array_key_exists($rel, $currentFiles)) {
                $missing[] = $rel;
            }
        }

        sort($modified, SORT_STRING);
        sort($added, SORT_STRING);
        sort($missing, SORT_STRING);

        $isMismatch = !empty($modified) || !empty($added) || !empty($missing) || !empty($uploadsSuspect);
        $status = $isMismatch ? 'mismatch' : 'ok';

        ccrm_fim_update_policy_status($pdo, $nowSql, $status, [
            'checkedCount'   => $checkedCount,
            'modified'       => array_slice($modified, 0, 50),
            'added'          => array_slice($added, 0, 50),
            'missing'        => array_slice($missing, 0, 50),
            'uploadsSuspect' => array_slice($uploadsSuspect, 0, 50),
        ]);

        if ($isMismatch && function_exists('ccrm_audit_log') && ccrm_fim_should_log_alert($pdo, 'security.file_tampered')) {
            $parts = [];
            if ($modified) $parts[] = 'modified(' . count($modified) . '): ' . implode(', ', array_slice($modified, 0, 5));
            if ($added) $parts[] = 'added(' . count($added) . '): ' . implode(', ', array_slice($added, 0, 5));
            if ($missing) $parts[] = 'missing(' . count($missing) . '): ' . implode(', ', array_slice($missing, 0, 5));
            if ($uploadsSuspect) $parts[] = 'uploads(' . count($uploadsSuspect) . '): ' . implode(', ', array_slice($uploadsSuspect, 0, 5));
            ccrm_audit_log($pdo, null, 'security.file_tampered', implode('; ', $parts));
        }

        return [
            'ok'             => !$isMismatch,
            'status'         => $status,
            'checkedCount'   => $checkedCount,
            'modified'       => $modified,
            'added'          => $added,
            'missing'        => $missing,
            'uploadsSuspect' => $uploadsSuspect,
            'scannedAt'      => $nowSql,
        ];
    }
}
