<?php
/**
 * Weekly Backup Canary Self-Test.
 *
 * Verifies a SQLite backup snapshot end-to-end:
 *   1. PRAGMA integrity_check === 'ok'
 *   2. Every table listed in `_koperniq_backup_tables` matches its stored row_count & SHA-256
 *   3. Critical business tables (leads, projects, tasks, invoices_offers, financial_records, users)
 *      have not dropped by >30% compared to the previous healthy canary run
 *   4. Records the outcome in `backup_canary_runs` (auto-prunes to newest 50 rows)
 *   5. Alerts admins via `backup.canary_warning` on 'warning' or 'error'
 *
 * Never modifies DATA_VERSION or business tables.
 */

if (!function_exists('ccrm_backup_canary_critical_tables')) {
    function ccrm_backup_canary_critical_tables(): array {
        return ['leads', 'projects', 'tasks', 'invoices_offers', 'financial_records', 'users'];
    }
}

if (!function_exists('ccrm_backup_canary_record_run')) {
    function ccrm_backup_canary_record_run(\PDO $pdo, array $result, ?string $snapshotPath = null): void {
        try {
            $ins = $pdo->prepare(
                "INSERT INTO `backup_canary_runs`
                 (`status`, `snapshot_path`, `table_count`, `row_count`, `critical_counts_json`, `detail`, `duration_ms`, `checked_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
            );
            $ins->execute([
                $result['status'],
                $snapshotPath,
                $result['tableCount'],
                $result['rowCount'],
                json_encode($result['criticalCounts'], JSON_UNESCAPED_SLASHES),
                $result['detail'],
                $result['durationMs'],
                $result['checkedAt'],
            ]);

            // Auto-prune to keep newest 50 rows.
            $driver = strtolower((string)$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME));
            if ($driver === 'sqlite') {
                $pdo->exec(
                    "DELETE FROM `backup_canary_runs`
                      WHERE `id` NOT IN (SELECT `id` FROM `backup_canary_runs` ORDER BY `id` DESC LIMIT 50)"
                );
            } else {
                $keep = $pdo->query("SELECT `id` FROM `backup_canary_runs` ORDER BY `id` DESC LIMIT 50");
                $ids = $keep ? array_map('intval', $keep->fetchAll(\PDO::FETCH_COLUMN)) : [];
                if (count($ids) >= 50) {
                    $minKeep = min($ids);
                    $pdo->prepare("DELETE FROM `backup_canary_runs` WHERE `id` < ?")->execute([$minKeep]);
                }
            }
        } catch (\Throwable $e) {
            // Fail-soft if backup_canary_runs does not exist yet.
        }
    }
}

if (!function_exists('ccrm_backup_canary_prev_critical_counts')) {
    /** @return array<string,int> */
    function ccrm_backup_canary_prev_critical_counts(\PDO $pdo): array {
        try {
            $stmt = $pdo->query(
                "SELECT `critical_counts_json` FROM `backup_canary_runs` WHERE `status` = 'ok' ORDER BY `id` DESC LIMIT 1"
            );
            if (!$stmt) {
                return [];
            }
            $raw = $stmt->fetchColumn();
            if (!is_string($raw) || $raw === '') {
                return [];
            }
            $decoded = json_decode($raw, true);
            if (!is_array($decoded)) {
                return [];
            }
            $out = [];
            foreach ($decoded as $k => $v) {
                $out[(string)$k] = (int)$v;
            }
            return $out;
        } catch (\Throwable $e) {
            return [];
        }
    }
}

if (!function_exists('ccrm_backup_run_canary')) {
    /**
     * Run a backup canary verification.
     *
     * @param array{snapshotPath?:string} $opts
     * @return array{ok:bool,status:string,tableCount:int,rowCount:int,criticalCounts:array<string,int>,detail:string,durationMs:int,checkedAt:string}
     */
    function ccrm_backup_run_canary(\PDO $pdo, array $opts = []): array {
        $t0 = hrtime(true);
        $checkedAt = gmdate('Y-m-d H:i:s');
        $cleanup = [];
        $providedSnapshot = isset($opts['snapshotPath']) && is_string($opts['snapshotPath']) && $opts['snapshotPath'] !== ''
            ? $opts['snapshotPath']
            : null;
        $snapLabel = $providedSnapshot !== null ? basename($providedSnapshot) : null;

        $sqliteLib = __DIR__ . '/sqlite_backup_lib.php';
        if (is_file($sqliteLib)) {
            require_once $sqliteLib;
        }

        $finish = static function (string $status, int $tableCount, int $rowCount, array $criticalCounts, string $detail) use ($pdo, $t0, $checkedAt, $snapLabel): array {
            $durationMs = (int)round((hrtime(true) - $t0) / 1e6);
            $res = [
                'ok'             => $status === 'ok',
                'status'         => $status,
                'tableCount'     => $tableCount,
                'rowCount'       => $rowCount,
                'criticalCounts' => $criticalCounts,
                'detail'         => $detail,
                'durationMs'     => max(0, $durationMs),
                'checkedAt'      => $checkedAt,
            ];
            ccrm_backup_canary_record_run($pdo, $res, $snapLabel);
            if ($status !== 'ok' && function_exists('ccrm_audit_log')) {
                ccrm_audit_log($pdo, null, 'backup.canary_warning', '[' . strtoupper($status) . '] ' . $detail);
            }
            return $res;
        };

        try {
            if (!extension_loaded('pdo_sqlite')) {
                return $finish('error', 0, 0, [], 'PHP pdo_sqlite extension is not installed.');
            }

            $workPath = $providedSnapshot;
            if ($workPath === null) {
                if (!function_exists('ccrm_sqlite_snapshot_create')) {
                    return $finish('error', 0, 0, [], 'sqlite_backup_lib.php is not available.');
                }
                if (!defined('DB_NAME') || DB_NAME === '') {
                    return $finish('error', 0, 0, [], 'Database configuration constants are not loaded.');
                }
                $tmp = tempnam(sys_get_temp_dir(), 'ccrm_canary_');
                $gzPath = $tmp . '.sqlite.gz';
                @unlink($tmp);
                $cleanup[] = $gzPath;
                $dbConfig = [
                    'host' => defined('DB_HOST') ? DB_HOST : '127.0.0.1',
                    'port' => defined('DB_PORT') ? DB_PORT : 3306,
                    'name' => DB_NAME,
                    'user' => defined('DB_USER') ? DB_USER : '',
                    'pass' => defined('DB_PASS') ? DB_PASS : '',
                ];
                ccrm_sqlite_snapshot_create($dbConfig, $gzPath, [
                    'format'        => 'sqlite',
                    'redactSecrets' => true,
                    'sourceHost'    => 'canary',
                ]);
                $workPath = $gzPath;
                $snapLabel = 'live-canary-' . gmdate('Ymd_His') . 'Z.sqlite.gz';
            }

            if (!is_file($workPath) || !is_readable($workPath)) {
                return $finish('error', 0, 0, [], 'Backup snapshot file is missing or unreadable.');
            }

            $fp = @fopen($workPath, 'rb');
            $head = $fp ? (string)fread($fp, 4) : '';
            if ($fp) {
                fclose($fp);
            }
            if (strlen($head) >= 2 && substr($head, 0, 2) === "\x1f\x8b") {
                if (!function_exists('ccrm_sqlite_gunzip_file')) {
                    return $finish('error', 0, 0, [], 'sqlite_backup_lib.php gunzip helper unavailable.');
                }
                $unzPath = tempnam(sys_get_temp_dir(), 'ccrm_canary_db_');
                @unlink($unzPath);
                $unzPath .= '.sqlite';
                $cleanup[] = $unzPath;
                ccrm_sqlite_gunzip_file($workPath, $unzPath);
                $workPath = $unzPath;
            }

            $sqlite = new \PDO('sqlite:' . $workPath, null, null, [
                \PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION,
            ]);

            $integrity = $sqlite->query('PRAGMA integrity_check')->fetchColumn();
            if ($integrity !== 'ok') {
                return $finish('error', 0, 0, [], 'PRAGMA integrity_check failed: ' . var_export($integrity, true));
            }

            $tblStmt = $sqlite->query('SELECT "table_name", "row_count", "sha256" FROM "_koperniq_backup_tables" ORDER BY "table_name"');
            $tblRows = $tblStmt ? $tblStmt->fetchAll(\PDO::FETCH_ASSOC) : [];
            if (!$tblRows) {
                return $finish('error', 0, 0, [], 'Snapshot is missing _koperniq_backup_tables metadata.');
            }

            $criticalSet = array_flip(ccrm_backup_canary_critical_tables());
            $criticalCounts = [];
            $totalRows = 0;

            foreach ($tblRows as $meta) {
                $tName = (string)$meta['table_name'];
                $expectedCount = (int)$meta['row_count'];
                $expectedSha = (string)$meta['sha256'];
                $qSqlite = ccrm_sqlite_quote_ident_sqlite($tName);

                $colInfo = $sqlite->query("PRAGMA table_info({$qSqlite})")->fetchAll(\PDO::FETCH_ASSOC);
                if (!$colInfo) {
                    return $finish('error', count($tblRows), $totalRows, $criticalCounts, "Table '{$tName}' missing from snapshot.");
                }
                $colNames = [];
                $sqliteTypes = [];
                foreach ($colInfo as $ci) {
                    $colNames[] = (string)$ci['name'];
                    $sqliteTypes[] = strtoupper((string)$ci['type']);
                }

                $hashCtx = hash_init('sha256');
                $actualCount = 0;
                $qCols = implode(', ', array_map('ccrm_sqlite_quote_ident_sqlite', $colNames));
                $sStmt = $sqlite->query("SELECT {$qCols} FROM {$qSqlite}");
                while ($row = $sStmt->fetch(\PDO::FETCH_NUM)) {
                    hash_update($hashCtx, ccrm_sqlite_canonical_row_json($row, $sqliteTypes));
                    $actualCount++;
                }
                $sStmt->closeCursor();
                $actualSha = hash_final($hashCtx);

                if ($actualCount !== $expectedCount) {
                    return $finish(
                        'error',
                        count($tblRows),
                        $totalRows,
                        $criticalCounts,
                        "Row count mismatch on table '{$tName}' (expected {$expectedCount}, got {$actualCount})."
                    );
                }
                if ($expectedSha !== '' && !hash_equals($expectedSha, $actualSha)) {
                    return $finish(
                        'error',
                        count($tblRows),
                        $totalRows,
                        $criticalCounts,
                        "SHA-256 checksum mismatch on table '{$tName}' (snapshot tampered or corrupted)."
                    );
                }

                $totalRows += $actualCount;
                if (isset($criticalSet[$tName])) {
                    $criticalCounts[$tName] = $actualCount;
                }
            }

            // Compare critical tables against previous healthy canary run (>30% drop -> warning).
            $prevCounts = ccrm_backup_canary_prev_critical_counts($pdo);
            $drops = [];
            foreach (ccrm_backup_canary_critical_tables() as $tbl) {
                if (!isset($prevCounts[$tbl]) || $prevCounts[$tbl] <= 0) {
                    continue;
                }
                if (!array_key_exists($tbl, $criticalCounts)) {
                    $drops[] = "{$tbl}: missing (was {$prevCounts[$tbl]})";
                    continue;
                }
                $prev = $prevCounts[$tbl];
                $curr = $criticalCounts[$tbl];
                $dropRatio = ($prev - $curr) / $prev;
                if ($dropRatio > 0.30) {
                    $pct = round($dropRatio * 100, 1);
                    $drops[] = "{$tbl}: {$prev} -> {$curr} (-{$pct}%)";
                }
            }

            if ($drops) {
                return $finish(
                    'warning',
                    count($tblRows),
                    $totalRows,
                    $criticalCounts,
                    'Critical table row count dropped >30%: ' . implode(', ', $drops)
                );
            }

            return $finish(
                'ok',
                count($tblRows),
                $totalRows,
                $criticalCounts,
                'Verified ' . count($tblRows) . ' table(s), ' . $totalRows . ' row(s); integrity_check ok.'
            );
        } catch (\Throwable $e) {
            return $finish('error', 0, 0, [], 'Canary verification failed: ' . $e->getMessage());
        } finally {
            foreach ($cleanup as $p) {
                if (is_file($p)) {
                    @unlink($p);
                }
            }
        }
    }
}
