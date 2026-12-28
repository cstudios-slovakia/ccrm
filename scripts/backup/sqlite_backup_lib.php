<?php
/**
 * Pure-PHP consistent MySQL -> SQLite (or SQL) snapshot engine and verified restore.
 * Zero locks via REPEATABLE READ + START TRANSACTION WITH CONSISTENT SNAPSHOT.
 * No side effects on include: functions only.
 */

if (!function_exists('ccrm_sqlite_backup_skipped_tables')) {
    /** Tables skipped entirely because they hold transient backup run state. */
    function ccrm_sqlite_backup_skipped_tables(): array
    {
        return ['backup_runs', 'backup_synced_files'];
    }
}

if (!function_exists('ccrm_sqlite_backup_redacted_tables')) {
    /** Tables whose schema is kept but whose rows are excluded when redactSecrets=true. */
    function ccrm_sqlite_backup_redacted_tables(): array
    {
        return ['user_remember_tokens', 'password_resets'];
    }
}

if (!function_exists('ccrm_sqlite_quote_ident_sqlite')) {
    function ccrm_sqlite_quote_ident_sqlite(string $name): string
    {
        return '"' . str_replace('"', '""', $name) . '"';
    }
}

if (!function_exists('ccrm_sqlite_quote_ident_mysql')) {
    function ccrm_sqlite_quote_ident_mysql(string $name): string
    {
        return '`' . str_replace('`', '``', $name) . '`';
    }
}

if (!function_exists('ccrm_sqlite_map_mysql_type')) {
    /**
     * Map a MySQL column type definition to a SQLite column affinity type.
     * DECIMAL/NUMERIC map to TEXT so exact decimal representations (e.g. 2.345) never lose precision.
     */
    function ccrm_sqlite_map_mysql_type(string $mysqlType): string
    {
        $base = strtolower(trim($mysqlType));
        if (preg_match('/^([a-z]+)/', $base, $m)) {
            $base = $m[1];
        }
        return match ($base) {
            'decimal', 'numeric', 'dec', 'fixed' => 'TEXT',
            'tinyint', 'smallint', 'mediumint', 'int', 'integer', 'bigint' => 'INTEGER',
            'float', 'double', 'real' => 'REAL',
            'binary', 'varbinary', 'tinyblob', 'blob', 'mediumblob', 'longblob', 'bit' => 'BLOB',
            default => 'TEXT',
        };
    }
}

if (!function_exists('ccrm_sqlite_redact_text')) {
    function ccrm_sqlite_redact_text(string $value): string
    {
        if (!str_contains($value, 'enc:v1:')) {
            return $value;
        }
        return (string)preg_replace('/enc:v1:[A-Za-z0-9+\/=]+/', '[REDACTED_IN_BACKUP]', $value);
    }
}

if (!function_exists('ccrm_sqlite_canonical_value')) {
    function ccrm_sqlite_canonical_value(mixed $val, string $sqliteType): mixed
    {
        if ($val === null) {
            return null;
        }
        if ($sqliteType === 'BLOB') {
            return ['__b64' => base64_encode((string)$val)];
        }
        if ($sqliteType === 'INTEGER') {
            if (is_int($val)) {
                return $val;
            }
            $s = (string)$val;
            if (preg_match('/^-?\d+$/', $s) && (string)(int)$s === $s) {
                return (int)$s;
            }
            return $s;
        }
        if ($sqliteType === 'REAL') {
            return (float)$val;
        }
        $s = (string)$val;
        if (!mb_check_encoding($s, 'UTF-8')) {
            return ['__b64' => base64_encode($s)];
        }
        return $s;
    }
}

if (!function_exists('ccrm_sqlite_canonical_row_json')) {
    function ccrm_sqlite_canonical_row_json(array $row, array $sqliteTypes): string
    {
        $canon = [];
        foreach ($row as $i => $val) {
            $canon[] = ccrm_sqlite_canonical_value($val, $sqliteTypes[$i] ?? 'TEXT');
        }
        $json = json_encode($canon, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
        if ($json === false) {
            throw new RuntimeException('Failed to canonical-encode row for SHA-256 checksum: ' . json_last_error_msg());
        }
        return $json . "\n";
    }
}

if (!function_exists('ccrm_sqlite_bind_sqlite_value')) {
    function ccrm_sqlite_bind_sqlite_value(PDOStatement $stmt, int $paramIdx, mixed $val, string $sqliteType): void
    {
        if ($val === null) {
            $stmt->bindValue($paramIdx, null, PDO::PARAM_NULL);
            return;
        }
        if ($sqliteType === 'BLOB') {
            $stmt->bindValue($paramIdx, (string)$val, PDO::PARAM_LOB);
            return;
        }
        if ($sqliteType === 'INTEGER') {
            if (is_int($val)) {
                $stmt->bindValue($paramIdx, $val, PDO::PARAM_INT);
                return;
            }
            $s = (string)$val;
            if (preg_match('/^-?\d+$/', $s) && (string)(int)$s === $s) {
                $stmt->bindValue($paramIdx, (int)$s, PDO::PARAM_INT);
                return;
            }
            $stmt->bindValue($paramIdx, $s, PDO::PARAM_STR);
            return;
        }
        if ($sqliteType === 'REAL') {
            $stmt->bindValue($paramIdx, (float)$val, PDO::PARAM_STR);
            return;
        }
        $stmt->bindValue($paramIdx, (string)$val, PDO::PARAM_STR);
    }
}

if (!function_exists('ccrm_sqlite_open_mysql_readonly')) {
    /**
     * Open a dedicated unbuffered MySQL PDO connection for MVCC snapshot reading.
     *
     * @param array{host:string,port?:int|string,name:string,user:string,pass:string} $dbConfig
     */
    function ccrm_sqlite_open_mysql_readonly(array $dbConfig): PDO
    {
        $host = (string)($dbConfig['host'] ?? '127.0.0.1');
        $port = (int)($dbConfig['port'] ?? 3306);
        $name = (string)($dbConfig['name'] ?? '');
        $user = (string)($dbConfig['user'] ?? '');
        $pass = (string)($dbConfig['pass'] ?? '');
        if ($name === '') {
            throw new RuntimeException('Database name is required in $dbConfig.');
        }

        $unbufferedAttr = defined('Pdo\\Mysql::ATTR_USE_BUFFERED_QUERY')
            ? constant('Pdo\\Mysql::ATTR_USE_BUFFERED_QUERY')
            : PDO::MYSQL_ATTR_USE_BUFFERED_QUERY;

        $dsn = "mysql:host={$host};port={$port};dbname={$name};charset=utf8mb4";
        $pdo = new PDO($dsn, $user, $pass, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_NUM,
            PDO::ATTR_EMULATE_PREPARES => false,
            $unbufferedAttr => false,
        ]);
        return $pdo;
    }
}

if (!function_exists('ccrm_sqlite_gzip_file')) {
    function ccrm_sqlite_gzip_file(string $srcPath, string $outGzPath): int
    {
        if (!function_exists('gzopen')) {
            throw new RuntimeException('PHP zlib extension is required (gzopen missing).');
        }
        $dir = dirname($outGzPath);
        if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw new RuntimeException("Cannot create output directory: {$dir}");
        }
        $partPath = $dir . '/.' . basename($outGzPath) . '.part.' . bin2hex(random_bytes(4));
        $in = @fopen($srcPath, 'rb');
        if ($in === false) {
            throw new RuntimeException("Cannot open source file for gzip: {$srcPath}");
        }
        $gz = @gzopen($partPath, 'wb6');
        if ($gz === false) {
            fclose($in);
            throw new RuntimeException("Cannot open gzip temp file: {$partPath}");
        }
        try {
            while (!feof($in)) {
                $chunk = fread($in, 1048576);
                if ($chunk === false) {
                    throw new RuntimeException("Read failed while gzipping {$srcPath}");
                }
                if ($chunk !== '' && gzwrite($gz, $chunk) === false) {
                    throw new RuntimeException("gzwrite failed for {$partPath}");
                }
            }
            gzclose($gz);
            $gz = null;
            fclose($in);
            $in = null;
            if (!rename($partPath, $outGzPath)) {
                throw new RuntimeException("Cannot move {$partPath} to {$outGzPath}");
            }
            clearstatcache(true, $outGzPath);
            return (int)filesize($outGzPath);
        } catch (\Throwable $e) {
            if ($gz !== null && $gz !== false) gzclose($gz);
            if (is_resource($in)) fclose($in);
            @unlink($partPath);
            throw $e;
        }
    }
}

if (!function_exists('ccrm_sqlite_gunzip_file')) {
    function ccrm_sqlite_gunzip_file(string $gzPath, string $outPath): int
    {
        if (!function_exists('gzopen')) {
            throw new RuntimeException('PHP zlib extension is required (gzopen missing).');
        }
        $gz = @gzopen($gzPath, 'rb');
        if ($gz === false) {
            throw new RuntimeException("Cannot open gzip file: {$gzPath}");
        }
        $out = @fopen($outPath, 'wb');
        if ($out === false) {
            gzclose($gz);
            throw new RuntimeException("Cannot open output file: {$outPath}");
        }
        $total = 0;
        try {
            while (!gzeof($gz)) {
                $chunk = gzread($gz, 1048576);
                if ($chunk === false) {
                    throw new RuntimeException("Failed while decompressing {$gzPath}");
                }
                if ($chunk !== '') {
                    if (fwrite($out, $chunk) !== strlen($chunk)) {
                        throw new RuntimeException("Failed writing decompressed data to {$outPath}");
                    }
                    $total += strlen($chunk);
                }
            }
            fclose($out);
            $out = null;
            gzclose($gz);
            $gz = null;
            return $total;
        } catch (\Throwable $e) {
            if (is_resource($out)) fclose($out);
            if ($gz !== null && $gz !== false) gzclose($gz);
            @unlink($outPath);
            throw $e;
        }
    }
}

if (!function_exists('ccrm_sqlite_snapshot_create')) {
    /**
     * Create a consistent MySQL snapshot compressed to gzip as SQLite (.sqlite.gz) or SQL (.sql.gz).
     *
     * @param array{host:string,port?:int|string,name:string,user:string,pass:string} $dbConfig
     * @param array{format?:string,redactSecrets?:bool,appVersion?:string,sourceHost?:string,dataVersion?:string,sleepUs?:int} $opts
     * @return array{ok:bool,path:string,format:string,tableCount:int,rowCount:int,rawBytes:int,gzBytes:int,sha256:string,durationMs:int}
     */
    function ccrm_sqlite_snapshot_create(array $dbConfig, string $outGzPath, array $opts = []): array
    {
        $t0 = hrtime(true);
        $format = strtolower((string)($opts['format'] ?? 'sqlite'));
        if (!in_array($format, ['sqlite', 'sql'], true)) {
            throw new RuntimeException("Unsupported backup format '{$format}' (expected sqlite or sql).");
        }
        $redactSecrets = array_key_exists('redactSecrets', $opts) ? (bool)$opts['redactSecrets'] : true;
        $appVersion = (string)($opts['appVersion'] ?? '');
        $sourceHost = (string)($opts['sourceHost'] ?? (gethostname() ?: ''));
        $dataVersion = (string)($opts['dataVersion'] ?? '');
        $sleepUs = max(0, (int)($opts['sleepUs'] ?? 1000));

        $outDir = dirname($outGzPath);
        if (!is_dir($outDir) && !mkdir($outDir, 0700, true) && !is_dir($outDir)) {
            throw new RuntimeException("Cannot create output directory: {$outDir}");
        }

        $skipTables = array_flip(ccrm_sqlite_backup_skipped_tables());
        $redactedTables = array_flip(ccrm_sqlite_backup_redacted_tables());

        $mysql = ccrm_sqlite_open_mysql_readonly($dbConfig);
        $inTx = false;
        $tmpSqlite = null;
        $sqlite = null;
        $sqlPart = null;
        $gz = null;

        try {
            $mysql->exec('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
            $mysql->exec('START TRANSACTION WITH CONSISTENT SNAPSHOT');
            $inTx = true;

            // Enumerate base tables first (unbuffered connection allows one active cursor at a time).
            $stmt = $mysql->query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'");
            $tables = [];
            while ($row = $stmt->fetch(PDO::FETCH_NUM)) {
                $tName = (string)$row[0];
                if (isset($skipTables[$tName])) {
                    continue;
                }
                $tables[] = $tName;
            }
            $stmt->closeCursor();
            sort($tables, SORT_STRING);

            // Gather CREATE TABLE SQL and column metadata for every table.
            $tableMeta = [];
            foreach ($tables as $tName) {
                $qName = ccrm_sqlite_quote_ident_mysql($tName);
                $cs = $mysql->query("SHOW CREATE TABLE {$qName}");
                $cRow = $cs->fetch(PDO::FETCH_NUM);
                $cs->closeCursor();
                if (!$cRow || empty($cRow[1])) {
                    throw new RuntimeException("SHOW CREATE TABLE returned no SQL for {$tName}.");
                }
                $colStmt = $mysql->query("SHOW COLUMNS FROM {$qName}");
                $cols = [];
                while ($col = $colStmt->fetch(PDO::FETCH_NUM)) {
                    $cols[] = [
                        'name' => (string)$col[0],
                        'mysqlType' => (string)$col[1],
                        'sqliteType' => ccrm_sqlite_map_mysql_type((string)$col[1]),
                    ];
                }
                $colStmt->closeCursor();
                $tableMeta[$tName] = [
                    'createSql' => (string)$cRow[1],
                    'cols' => $cols,
                ];
            }

            if ($format === 'sql') {
                $sqlPart = $outDir . '/.' . basename($outGzPath) . '.part.' . bin2hex(random_bytes(4));
                if (!function_exists('gzopen')) {
                    throw new RuntimeException('PHP zlib extension is required (gzopen missing).');
                }
                $gz = @gzopen($sqlPart, 'wb6');
                if ($gz === false) {
                    throw new RuntimeException("Cannot open gzip temp file: {$sqlPart}");
                }
                $rawBytes = 0;
                $write = function (string $s) use ($gz, &$rawBytes): void {
                    if ($s === '') return;
                    if (gzwrite($gz, $s) === false) {
                        throw new RuntimeException('gzwrite failed while writing SQL snapshot.');
                    }
                    $rawBytes += strlen($s);
                };

                $write("-- Koperniq Pure-PHP SQL Backup\n");
                $write('-- Created: ' . gmdate('c') . "\n");
                $write('-- Database: ' . (string)$dbConfig['name'] . "\n");
                if ($appVersion !== '') $write("-- App-Version: {$appVersion}\n");
                if ($dataVersion !== '') $write("-- Data-Version: {$dataVersion}\n");
                $write('-- Redacted: ' . ($redactSecrets ? '1' : '0') . "\n\n");
                $write("SET NAMES utf8mb4;\n");
                $write("SET FOREIGN_KEY_CHECKS = 0;\n");
                $write("SET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';\n\n");

                $totalRows = 0;
                foreach ($tables as $tName) {
                    $meta = $tableMeta[$tName];
                    $qTable = ccrm_sqlite_quote_ident_mysql($tName);
                    $write("DROP TABLE IF EXISTS {$qTable};\n");
                    $write($meta['createSql'] . ";\n");

                    if ($redactSecrets && isset($redactedTables[$tName])) {
                        $write("\n");
                        continue;
                    }

                    $colNames = array_map(fn($c) => ccrm_sqlite_quote_ident_mysql($c['name']), $meta['cols']);
                    $sqliteTypes = array_column($meta['cols'], 'sqliteType');
                    $insertPrefix = "INSERT INTO {$qTable} (" . implode(', ', $colNames) . ") VALUES\n";

                    $dataStmt = $mysql->query("SELECT * FROM {$qTable}");
                    $batch = [];
                    while ($row = $dataStmt->fetch(PDO::FETCH_NUM)) {
                        $vals = [];
                        foreach ($row as $i => $v) {
                            $st = $sqliteTypes[$i] ?? 'TEXT';
                            if ($v === null) {
                                $vals[] = 'NULL';
                            } elseif ($st === 'BLOB') {
                                $hex = bin2hex((string)$v);
                                $vals[] = $hex === '' ? "X''" : '0x' . $hex;
                            } elseif ($st === 'INTEGER') {
                                if (is_int($v) || preg_match('/^-?\d+$/', (string)$v)) {
                                    $vals[] = (string)$v;
                                } else {
                                    $vals[] = $mysql->quote((string)$v);
                                }
                            } elseif ($st === 'REAL') {
                                if (is_int($v) || is_float($v) || is_numeric($v)) {
                                    $vals[] = (string)$v;
                                } else {
                                    $vals[] = $mysql->quote((string)$v);
                                }
                            } else {
                                $sv = (string)$v;
                                if ($redactSecrets) {
                                    $sv = ccrm_sqlite_redact_text($sv);
                                }
                                $vals[] = $mysql->quote($sv);
                            }
                        }
                        $batch[] = '(' . implode(', ', $vals) . ')';
                        $totalRows++;
                        if (count($batch) >= 500) {
                            $write($insertPrefix . implode(",\n", $batch) . ";\n");
                            $batch = [];
                            if ($sleepUs > 0) usleep($sleepUs);
                        }
                    }
                    $dataStmt->closeCursor();
                    if ($batch) {
                        $write($insertPrefix . implode(",\n", $batch) . ";\n");
                    }
                    $write("\n");
                }

                $write("SET FOREIGN_KEY_CHECKS = 1;\n");
                gzclose($gz);
                $gz = null;

                if (!rename($sqlPart, $outGzPath)) {
                    throw new RuntimeException("Cannot finalize {$outGzPath}");
                }
                $sqlPart = null;
                clearstatcache(true, $outGzPath);
                $gzBytes = (int)filesize($outGzPath);
                $sha256 = (string)hash_file('sha256', $outGzPath);
                $durationMs = (int)round((hrtime(true) - $t0) / 1e6);

                return [
                    'ok' => true,
                    'path' => $outGzPath,
                    'format' => 'sql',
                    'tableCount' => count($tables),
                    'rowCount' => $totalRows,
                    'rawBytes' => $rawBytes,
                    'gzBytes' => $gzBytes,
                    'sha256' => $sha256,
                    'durationMs' => $durationMs,
                ];
            }

            // SQLite format
            if (!extension_loaded('pdo_sqlite')) {
                throw new RuntimeException('PHP pdo_sqlite extension is required for SQLite snapshots.');
            }
            $tmpSqlite = $outDir . '/.' . basename($outGzPath) . '.sqlite.part.' . bin2hex(random_bytes(4));
            $sqlite = new PDO('sqlite:' . $tmpSqlite, null, null, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            ]);
            $sqlite->exec('PRAGMA journal_mode = OFF');
            $sqlite->exec('PRAGMA synchronous = OFF');
            $sqlite->exec('PRAGMA temp_store = MEMORY');

            $sqlite->exec('CREATE TABLE "_koperniq_backup_meta" ("k" TEXT PRIMARY KEY, "v" TEXT)');
            $sqlite->exec('CREATE TABLE "_koperniq_backup_tables" ("table_name" TEXT PRIMARY KEY, "mysql_create_sql" TEXT, "row_count" INTEGER, "sha256" TEXT)');

            $totalRows = 0;
            $metaTblStmt = $sqlite->prepare('INSERT INTO "_koperniq_backup_tables" ("table_name", "mysql_create_sql", "row_count", "sha256") VALUES (?, ?, ?, ?)');

            foreach ($tables as $tName) {
                $meta = $tableMeta[$tName];
                $qSqliteTable = ccrm_sqlite_quote_ident_sqlite($tName);
                $colDefs = [];
                $sqliteColNames = [];
                $sqliteTypes = [];
                foreach ($meta['cols'] as $c) {
                    $qn = ccrm_sqlite_quote_ident_sqlite($c['name']);
                    $colDefs[] = "{$qn} {$c['sqliteType']}";
                    $sqliteColNames[] = $qn;
                    $sqliteTypes[] = $c['sqliteType'];
                }
                $sqlite->exec("CREATE TABLE {$qSqliteTable} (" . implode(', ', $colDefs) . ')');

                $hashCtx = hash_init('sha256');
                $rowCount = 0;

                if (!($redactSecrets && isset($redactedTables[$tName]))) {
                    $placeholders = implode(', ', array_fill(0, count($sqliteColNames), '?'));
                    $ins = $sqlite->prepare("INSERT INTO {$qSqliteTable} (" . implode(', ', $sqliteColNames) . ") VALUES ({$placeholders})");
                    $qMysqlTable = ccrm_sqlite_quote_ident_mysql($tName);
                    $dataStmt = $mysql->query("SELECT * FROM {$qMysqlTable}");

                    $batchCount = 0;
                    $sqlite->beginTransaction();
                    try {
                        while ($row = $dataStmt->fetch(PDO::FETCH_NUM)) {
                            foreach ($row as $i => $val) {
                                $st = $sqliteTypes[$i] ?? 'TEXT';
                                if ($redactSecrets && $st === 'TEXT' && $val !== null) {
                                    $val = ccrm_sqlite_redact_text((string)$val);
                                    $row[$i] = $val;
                                }
                                ccrm_sqlite_bind_sqlite_value($ins, $i + 1, $val, $st);
                            }
                            $ins->execute();
                            hash_update($hashCtx, ccrm_sqlite_canonical_row_json($row, $sqliteTypes));
                            $rowCount++;
                            $batchCount++;

                            if ($batchCount >= 1000) {
                                $sqlite->commit();
                                if ($sleepUs > 0) usleep($sleepUs);
                                $sqlite->beginTransaction();
                                $batchCount = 0;
                            }
                        }
                        $sqlite->commit();
                    } catch (\Throwable $e) {
                        if ($sqlite->inTransaction()) {
                            $sqlite->rollBack();
                        }
                        throw $e;
                    } finally {
                        $dataStmt->closeCursor();
                    }
                }

                $tableSha = hash_final($hashCtx);
                $metaTblStmt->execute([$tName, $meta['createSql'], $rowCount, $tableSha]);
                $totalRows += $rowCount;
            }

            $metaEntries = [
                'format_version' => '1',
                'created_at' => gmdate('c'),
                'app_version' => $appVersion,
                'source_host' => $sourceHost,
                'db_name' => (string)$dbConfig['name'],
                'data_version' => $dataVersion,
                'redacted' => $redactSecrets ? '1' : '0',
                'table_count' => (string)count($tables),
                'row_count' => (string)$totalRows,
            ];
            $metaIns = $sqlite->prepare('INSERT INTO "_koperniq_backup_meta" ("k", "v") VALUES (?, ?)');
            foreach ($metaEntries as $k => $v) {
                $metaIns->execute([$k, $v]);
            }

            $check = $sqlite->query('PRAGMA quick_check')->fetchColumn();
            if ($check !== 'ok') {
                throw new RuntimeException('SQLite PRAGMA quick_check failed: ' . var_export($check, true));
            }

            // Close SQLite connection before measuring/compressing.
            $metaIns = null;
            $metaTblStmt = null;
            $sqlite = null;

            clearstatcache(true, $tmpSqlite);
            $rawBytes = (int)filesize($tmpSqlite);
            $gzBytes = ccrm_sqlite_gzip_file($tmpSqlite, $outGzPath);
            $sha256 = (string)hash_file('sha256', $outGzPath);
            $durationMs = (int)round((hrtime(true) - $t0) / 1e6);

            return [
                'ok' => true,
                'path' => $outGzPath,
                'format' => 'sqlite',
                'tableCount' => count($tables),
                'rowCount' => $totalRows,
                'rawBytes' => $rawBytes,
                'gzBytes' => $gzBytes,
                'sha256' => $sha256,
                'durationMs' => $durationMs,
            ];
        } finally {
            if ($gz !== null && $gz !== false) gzclose($gz);
            if ($sqlPart !== null && file_exists($sqlPart)) @unlink($sqlPart);
            $sqlite = null;
            if ($tmpSqlite !== null && file_exists($tmpSqlite)) @unlink($tmpSqlite);
            if ($inTx) {
                try {
                    $mysql->exec('COMMIT');
                } catch (\Throwable $e) {
                }
            }
            $mysql = null;
        }
    }
}

if (!function_exists('ccrm_sqlite_restore_to_mysql')) {
    /**
     * Verify and restore a .sqlite, .sqlite.gz, .enc, or .seal snapshot into target MySQL PDO.
     *
     * @param array{privateKeyPem?:string,passphrase?:string} $opts
     * @return array{ok:bool,tableCount:int,rowCount:int}
     */
    function ccrm_sqlite_restore_to_mysql(PDO $targetPdo, string $inputPath, array $opts = []): array
    {
        if (!is_file($inputPath) || !is_readable($inputPath)) {
            throw new RuntimeException("Backup file not readable: {$inputPath}");
        }
        if (!extension_loaded('pdo_sqlite')) {
            throw new RuntimeException('PHP pdo_sqlite extension is required to restore SQLite backups.');
        }

        $cleanup = [];
        $sqlite = null;
        $workPath = $inputPath;
        $fkDisabled = false;
        $prevSqlMode = null;

        try {
            // 1) Detect encryption by magic header.
            $fp = fopen($workPath, 'rb');
            if ($fp === false) {
                throw new RuntimeException("Cannot open backup file: {$workPath}");
            }
            $head = fread($fp, 10);
            fclose($fp);

            if ($head === 'KPRNQSEAL1' || $head === "KPRNQENC1\x00") {
                require_once __DIR__ . '/backup_crypto_lib.php';
                $decPath = sys_get_temp_dir() . '/kprnq_restore_dec_' . bin2hex(random_bytes(8));
                $cleanup[] = $decPath;
                ccrm_backup_decrypt_file($workPath, $decPath, $opts);
                $workPath = $decPath;

                $fp = fopen($workPath, 'rb');
                $head = $fp ? fread($fp, 10) : '';
                if ($fp) fclose($fp);
            }

            // 2) Detect gzip by magic header.
            if (strlen($head) >= 2 && substr($head, 0, 2) === "\x1f\x8b") {
                $unzPath = sys_get_temp_dir() . '/kprnq_restore_db_' . bin2hex(random_bytes(8)) . '.sqlite';
                $cleanup[] = $unzPath;
                ccrm_sqlite_gunzip_file($workPath, $unzPath);
                $workPath = $unzPath;
            }

            // 3) Open SQLite snapshot and verify integrity + every table checksum BEFORE writing MySQL.
            $sqlite = new PDO('sqlite:' . $workPath, null, null, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            ]);
            $check = $sqlite->query('PRAGMA quick_check')->fetchColumn();
            if ($check !== 'ok') {
                throw new RuntimeException('SQLite snapshot integrity check failed: ' . var_export($check, true));
            }

            $tblRows = $sqlite->query('SELECT "table_name", "mysql_create_sql", "row_count", "sha256" FROM "_koperniq_backup_tables" ORDER BY "table_name"')->fetchAll(PDO::FETCH_ASSOC);
            if (!is_array($tblRows)) {
                throw new RuntimeException('Snapshot is missing _koperniq_backup_tables metadata.');
            }

            $verifiedTables = [];
            foreach ($tblRows as $meta) {
                $tName = (string)$meta['table_name'];
                $expectedCount = (int)$meta['row_count'];
                $expectedSha = (string)$meta['sha256'];
                $createSql = (string)$meta['mysql_create_sql'];

                $qSqlite = ccrm_sqlite_quote_ident_sqlite($tName);
                $colInfo = $sqlite->query("PRAGMA table_info({$qSqlite})")->fetchAll(PDO::FETCH_ASSOC);
                if (!$colInfo) {
                    throw new RuntimeException("Table '{$tName}' missing from SQLite snapshot.");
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
                while ($row = $sStmt->fetch(PDO::FETCH_NUM)) {
                    hash_update($hashCtx, ccrm_sqlite_canonical_row_json($row, $sqliteTypes));
                    $actualCount++;
                }
                $sStmt->closeCursor();
                $actualSha = hash_final($hashCtx);

                if ($actualCount !== $expectedCount) {
                    throw new RuntimeException("Row count mismatch on table '{$tName}' (expected {$expectedCount}, got {$actualCount}).");
                }
                if ($expectedSha !== '' && !hash_equals($expectedSha, $actualSha)) {
                    throw new RuntimeException("SHA-256 mismatch on table '{$tName}' (snapshot tampered or corrupted).");
                }

                $verifiedTables[] = [
                    'name' => $tName,
                    'createSql' => $createSql,
                    'colNames' => $colNames,
                    'sqliteTypes' => $sqliteTypes,
                    'rowCount' => $actualCount,
                ];
            }

            // 4) Restore into MySQL (all checksums passed).
            $targetPdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
            $prevSqlMode = (string)$targetPdo->query('SELECT @@SESSION.sql_mode')->fetchColumn();
            $targetPdo->exec('SET FOREIGN_KEY_CHECKS = 0');
            $fkDisabled = true;
            if (!str_contains($prevSqlMode, 'NO_AUTO_VALUE_ON_ZERO')) {
                $newMode = $prevSqlMode === '' ? 'NO_AUTO_VALUE_ON_ZERO' : ($prevSqlMode . ',NO_AUTO_VALUE_ON_ZERO');
                $targetPdo->exec('SET SESSION sql_mode = ' . $targetPdo->quote($newMode));
            }

            $existingStmt = $targetPdo->query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()');
            $existing = array_flip(array_map('strval', $existingStmt->fetchAll(PDO::FETCH_COLUMN)));

            $totalRows = 0;
            foreach ($verifiedTables as $vt) {
                $tName = $vt['name'];
                $qMysql = ccrm_sqlite_quote_ident_mysql($tName);
                if (isset($existing[$tName])) {
                    $targetPdo->exec("DROP TABLE IF EXISTS {$qMysql}");
                }
                $targetPdo->exec($vt['createSql']);

                if ($vt['rowCount'] === 0) {
                    continue;
                }

                $colCount = count($vt['colNames']);
                $qMysqlCols = implode(', ', array_map('ccrm_sqlite_quote_ident_mysql', $vt['colNames']));
                $rowPh = '(' . implode(', ', array_fill(0, $colCount, '?')) . ')';

                $qSqlite = ccrm_sqlite_quote_ident_sqlite($tName);
                $qSqliteCols = implode(', ', array_map('ccrm_sqlite_quote_ident_sqlite', $vt['colNames']));
                $sStmt = $sqlite->query("SELECT {$qSqliteCols} FROM {$qSqlite}");

                $batch = [];
                $flushBatch = function (array $rows) use ($targetPdo, $qMysql, $qMysqlCols, $rowPh, $vt): void {
                    if (!$rows) return;
                    $sql = "INSERT INTO {$qMysql} ({$qMysqlCols}) VALUES " . implode(', ', array_fill(0, count($rows), $rowPh));
                    $ins = $targetPdo->prepare($sql);
                    $idx = 1;
                    foreach ($rows as $r) {
                        foreach ($r as $ci => $val) {
                            $st = $vt['sqliteTypes'][$ci] ?? 'TEXT';
                            if ($val === null) {
                                $ins->bindValue($idx, null, PDO::PARAM_NULL);
                            } elseif ($st === 'BLOB') {
                                $ins->bindValue($idx, (string)$val, PDO::PARAM_LOB);
                            } elseif ($st === 'INTEGER' && is_int($val)) {
                                $ins->bindValue($idx, $val, PDO::PARAM_INT);
                            } else {
                                $ins->bindValue($idx, (string)$val, PDO::PARAM_STR);
                            }
                            $idx++;
                        }
                    }
                    $ins->execute();
                };

                while ($row = $sStmt->fetch(PDO::FETCH_NUM)) {
                    $batch[] = $row;
                    $totalRows++;
                    if (count($batch) >= 500) {
                        $flushBatch($batch);
                        $batch = [];
                    }
                }
                $sStmt->closeCursor();
                if ($batch) {
                    $flushBatch($batch);
                }
            }

            return [
                'ok' => true,
                'tableCount' => count($verifiedTables),
                'rowCount' => $totalRows,
            ];
        } finally {
            if ($fkDisabled) {
                try {
                    $targetPdo->exec('SET FOREIGN_KEY_CHECKS = 1');
                } catch (\Throwable $e) {
                }
            }
            if ($prevSqlMode !== null) {
                try {
                    $targetPdo->exec('SET SESSION sql_mode = ' . $targetPdo->quote($prevSqlMode));
                } catch (\Throwable $e) {
                }
            }
            $sqlite = null;
            foreach ($cleanup as $f) {
                if (is_string($f) && file_exists($f)) {
                    @unlink($f);
                }
            }
        }
    }
}
