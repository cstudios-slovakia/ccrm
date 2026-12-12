<?php
/**
 * Documents registry backend (docs/DOCUMENTS-REGISTRY.md, Part C3 and C4).
 *
 * The registry is an INDEX, not a store: a document stays owned by its module. These
 * helpers keep what sync data lacks (hash, size, page count, full text, type override,
 * validity) in `document_index`, and list the private files sync never carries.
 *
 * Index keys (B3.3): an uploaded file is its basename under uploads/; a task file is
 * `task:<id>`; an agency file `agency:<id>`; an employee file `employee:<employeeId>:<fileId>`.
 *
 * Timestamps in `document_index` (`uploaded_at`, `updated_at`) are UTC.
 *
 * Every function is guarded with function_exists(): schema.php loads this file (its
 * CREATE TABLE statements live here, once) and so does documents.php, from either
 * public/api/ or api/ in the same process.
 *
 * Each later action of documents.php (duplicates, suggest, zip, storage, views*) is one
 * case in the switch there plus one ccrm_documents_<action>() function at the END of
 * this file.
 */

// No require_once here on purpose: schema.php loads this file for the CREATE TABLE text only.
// documents.php and upload.php load auth.php, read_scope.php (ccrm_can, ccrm_visible_task_ids,
// ccrm_sql_real_tasks) and ccrm_uploads_dir() before calling anything below.

if (!function_exists('ccrm_documents_table_sql')) {
    /** CREATE TABLE statement for one of the registry tables (single source for schema.php and lazy creation). */
    function ccrm_documents_table_sql(string $table): string {
        if ($table === 'document_index') {
            return "CREATE TABLE IF NOT EXISTS `document_index` (
              `doc_key` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
              `sha256` CHAR(64) NULL,
              `size_bytes` BIGINT NULL,
              `mime` VARCHAR(120) NULL,
              `page_count` INT NULL,
              `extracted_text` MEDIUMTEXT NULL COMMENT 'Full extracted text (cap 1 MB); the timeline entry keeps only a 20 kB copy',
              `doc_kind` VARCHAR(40) NULL COMMENT 'Document type override (Zmenit typ)',
              `valid_until` DATE NULL,
              `remind_days` INT NULL,
              `uploaded_by` VARCHAR(190) NULL,
              `uploaded_at` DATETIME NULL COMMENT 'UTC',
              `updated_at` DATETIME NULL COMMENT 'UTC',
              KEY `idx_di_sha` (`sha256`),
              KEY `idx_di_valid` (`valid_until`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";
        }
        return "CREATE TABLE IF NOT EXISTS `document_views` (
              `id` VARCHAR(64) NOT NULL PRIMARY KEY,
              `owner_user_id` VARCHAR(64) NOT NULL,
              `name` VARCHAR(190) NOT NULL,
              `filters_json` TEXT NOT NULL,
              `shared` TINYINT(1) NOT NULL DEFAULT 0,
              `created_at` DATETIME NOT NULL,
              `updated_at` DATETIME NULL,
              KEY `idx_dv_owner` (`owner_user_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";
    }
}

if (!function_exists('ccrm_documents_ensure_tables')) {
    /** Lazy creation (A4): cheap, idempotent, never DDL inside a transaction (callers have none open). */
    function ccrm_documents_ensure_tables(\PDO $pdo): void {
        static $done = false;
        if ($done) {
            return;
        }
        $pdo->exec(ccrm_documents_table_sql('document_index'));
        $pdo->exec(ccrm_documents_table_sql('document_views'));
        $done = true;
    }
}

if (!function_exists('ccrm_documents_migrate_collation')) {
    /**
     * `doc_key` is case- and accent-sensitive (utf8mb4_bin): two uploads whose names differ only in case
     * or accents are two files. Idempotent; called from ccrm_apply_migrations() (schema.php), never per request.
     */
    function ccrm_documents_migrate_collation(\PDO $pdo): void {
        try {
            $st = $pdo->query("SELECT COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'document_index' AND COLUMN_NAME = 'doc_key'");
            $coll = $st ? $st->fetchColumn() : false;
            if ($coll !== false && $coll !== null && strtolower((string)$coll) !== 'utf8mb4_bin') {
                $pdo->exec("ALTER TABLE `document_index` MODIFY `doc_key` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL");
            }
        } catch (\Throwable $e) {
            error_log('[ccrm documents] collation migration skipped: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_documents_forget')) {
    /** Drop the index row of a deleted file (key = upload basename, `task:<id>` or `agency:<id>`). Never throws: a missing table is fine. */
    function ccrm_documents_forget(?\PDO $pdo, string $key): void {
        if ($pdo === null || $key === '' || strlen($key) > 255) {
            return;
        }
        try {
            $pdo->prepare("DELETE FROM `document_index` WHERE `doc_key` = ?")->execute([$key]);
        } catch (\Throwable $e) {
            // Table not created yet (or no connection): nothing to forget.
        }
    }
}

if (!function_exists('ccrm_documents_mime')) {
    function ccrm_documents_mime(string $path, string $fileName = ''): string {
        $mime = '';
        if (function_exists('finfo_open')) {
            $f = @finfo_open(FILEINFO_MIME_TYPE);
            if ($f) {
                $mime = (string)@finfo_file($f, $path);
                @finfo_close($f);
            }
        }
        if ($mime === '' || $mime === 'application/octet-stream') {
            $map = ['pdf' => 'application/pdf', 'png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg',
                'gif' => 'image/gif', 'webp' => 'image/webp', 'txt' => 'text/plain', 'csv' => 'text/csv',
                'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'pptx' => 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                'doc' => 'application/msword', 'xls' => 'application/vnd.ms-excel', 'zip' => 'application/zip'];
            $ext = strtolower(pathinfo($fileName !== '' ? $fileName : $path, PATHINFO_EXTENSION));
            $mime = $map[$ext] ?? ($mime !== '' ? $mime : 'application/octet-stream');
        }
        return substr($mime, 0, 120);
    }
}

if (!function_exists('ccrm_documents_pdf_pages')) {
    /** Page count of a PDF by counting page objects, streamed in 1 MB chunks; null when the file is large or has none (best effort). */
    function ccrm_documents_pdf_pages(string $path): ?int {
        $size = @filesize($path);
        if ($size === false || $size <= 0 || $size > 30 * 1024 * 1024) {
            return null;
        }
        $h = @fopen($path, 'rb');
        if (!$h) {
            return null;
        }
        $count = 0;
        $tail = '';
        $first = true;
        $margin = 8; // a match must have this many bytes after it so the (?![a-zA-Z]) lookahead sees a real character
        while (true) {
            $chunk = fread($h, 1048576);
            $final = $chunk === false || $chunk === '' || feof($h);
            if ($chunk === false) {
                $chunk = '';
            }
            if ($first && strncmp($chunk, '%PDF', 4) !== 0) {
                fclose($h);
                return null;
            }
            $buf = $tail . $chunk;
            $len = strlen($buf);
            $lo = $first ? 0 : max(0, strlen($tail) - $margin);
            if (preg_match_all('/\/Type\s*\/Page(?![a-zA-Z])/', $buf, $m, PREG_OFFSET_CAPTURE)) {
                foreach ($m[0] as $hit) {
                    $end = $hit[1] + strlen($hit[0]);
                    if ($end > $lo && ($final || $end <= $len - $margin)) {
                        $count++;
                    }
                }
            }
            $first = false;
            if ($final) {
                break;
            }
            $tail = substr($buf, -64);
        }
        fclose($h);
        return $count > 0 ? $count : null;
    }
}

if (!function_exists('ccrm_documents_upsert_file')) {
    /**
     * Write or refresh the index row of a stored file. Keeps `doc_kind`, `valid_until` and
     * `remind_days` of an existing row. Returns false instead of throwing: indexing must never fail an upload.
     */
    function ccrm_documents_upsert_file(\PDO $pdo, string $key, string $path, string $fileName, ?string $text, string $uploadedBy, ?string $uploadedAtUtc = null): bool {
        try {
            if ($key === '' || strlen($key) > 255 || !is_file($path)) {
                return false;
            }
            ccrm_documents_ensure_tables($pdo);
            $size = @filesize($path);
            // Files over 200 MB are recorded by size only (no hash, no page count): reading them would stall a request.
            $huge = $size !== false && $size > 200 * 1024 * 1024;
            $sha = $huge ? false : @hash_file('sha256', $path);
            $pages = !$huge && strtolower(pathinfo($fileName, PATHINFO_EXTENSION)) === 'pdf' ? ccrm_documents_pdf_pages($path) : null;
            $now = gmdate('Y-m-d H:i:s');
            $stmt = $pdo->prepare(
                "INSERT INTO `document_index` (`doc_key`, `sha256`, `size_bytes`, `mime`, `page_count`, `extracted_text`, `uploaded_by`, `uploaded_at`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE `sha256` = VALUES(`sha256`), `size_bytes` = VALUES(`size_bytes`), `mime` = VALUES(`mime`),
                   `page_count` = VALUES(`page_count`), `extracted_text` = VALUES(`extracted_text`), `uploaded_by` = VALUES(`uploaded_by`),
                   `uploaded_at` = VALUES(`uploaded_at`), `updated_at` = VALUES(`updated_at`)"
            );
            $stmt->execute([
                $key,
                $sha !== false ? $sha : null,
                $size !== false ? $size : null,
                ccrm_documents_mime($path, $fileName),
                $pages,
                ($text !== null && $text !== '') ? $text : null,
                $uploadedBy !== '' ? substr($uploadedBy, 0, 190) : null,
                $uploadedAtUtc ?? $now,
                $now,
            ]);
            return true;
        } catch (\Throwable $e) {
            error_log('[ccrm documents] index write skipped: ' . $e->getMessage());
            return false;
        }
    }
}

if (!function_exists('ccrm_documents_fail')) {
    function ccrm_documents_fail(int $status, string $msg): void {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        echo json_encode(['success' => false, 'error' => $msg]);
        exit;
    }
}

if (!function_exists('ccrm_documents_is_plain_key')) {
    /** A plain key is an upload basename; the private sources use a prefix. */
    function ccrm_documents_is_plain_key(string $key): bool {
        return strncmp($key, 'task:', 5) !== 0 && strncmp($key, 'agency:', 7) !== 0 && strncmp($key, 'employee:', 9) !== 0;
    }
}

if (!function_exists('ccrm_documents_upload_exists')) {
    /** Does the upload behind a plain key exist on disk (top level of uploads/)? */
    function ccrm_documents_upload_exists(string $key): bool {
        return $key !== '' && $key[0] !== '.' && strpbrk($key, "/\\\0") === false && is_file(ccrm_uploads_dir() . $key);
    }
}

if (!function_exists('ccrm_documents_allowed_keys')) {
    /**
     * The keys of `$keys` this caller may see, in input order. A plain key (an upload) needs the Files module
     * and its file on disk (`$checkFiles`); private sources need their own permission, exactly as their download
     * endpoints. Task and agency lookups are batched, not one query per key.
     * @param string[] $keys @return string[]
     */
    function ccrm_documents_allowed_keys(\PDO $pdo, array $scope, array $keys, bool $checkFiles = true): array {
        if (!ccrm_can($scope, 'files')) {
            return [];
        }
        $allowAllTasks = !empty($scope['isAdmin']) || ccrm_can($scope, 'tasks.view_all');
        $canTasks = ccrm_can($scope, 'tasks');
        $canAgency = ccrm_can($scope, 'agency');
        $personal = ccrm_can($scope, 'agency.personal');
        $canEmp = ccrm_can($scope, 'employees') && ccrm_can($scope, 'employees.files');
        $ok = [];
        $taskIds = [];
        $agencyIds = [];
        foreach ($keys as $key) {
            if (strncmp($key, 'task:', 5) === 0) {
                if ($canTasks) {
                    if ($allowAllTasks) { $ok[$key] = true; } else { $taskIds[substr($key, 5)] = $key; }
                }
            } elseif (strncmp($key, 'agency:', 7) === 0) {
                if ($canAgency) {
                    if ($personal) { $ok[$key] = true; } else { $agencyIds[substr($key, 7)] = $key; }
                }
            } elseif (strncmp($key, 'employee:', 9) === 0) {
                if ($canEmp) { $ok[$key] = true; }
            } elseif (!$checkFiles || ccrm_documents_upload_exists($key)) {
                $ok[$key] = true;
            }
        }
        if ($taskIds) {
            $fileTask = [];
            foreach (array_chunk(array_keys($taskIds), 500) as $chunk) {
                $in = implode(',', array_fill(0, count($chunk), '?'));
                $stmt = $pdo->prepare("SELECT `id`, `task_id` FROM `task_files` WHERE `id` IN ($in) AND `deleted_at` IS NULL");
                $stmt->execute(array_map('strval', $chunk));
                while ($r = $stmt->fetch(\PDO::FETCH_ASSOC)) {
                    $fileTask[(string)$r['id']] = (string)$r['task_id'];
                }
            }
            $visible = $fileTask ? ccrm_visible_task_ids($pdo, $scope, array_values(array_unique($fileTask))) : [];
            foreach ($fileTask as $fid => $tid) {
                if (isset($visible[$tid])) {
                    $ok[$taskIds[$fid] ?? 'task:' . $fid] = true;
                }
            }
        }
        if ($agencyIds) {
            // Same rule as agency_file.php and extra: the personal categories need agency.personal.
            $sensitive = ['passport', 'permit', 'id_doc', 'medical'];
            foreach (array_chunk(array_keys($agencyIds), 500) as $chunk) {
                $in = implode(',', array_fill(0, count($chunk), '?'));
                $stmt = $pdo->prepare("SELECT `id`, `category` FROM `agency_worker_files` WHERE `id` IN ($in)");
                $stmt->execute(array_map('strval', $chunk));
                while ($r = $stmt->fetch(\PDO::FETCH_ASSOC)) {
                    if (!in_array((string)$r['category'], $sensitive, true)) {
                        $ok[$agencyIds[(string)$r['id']] ?? 'agency:' . $r['id']] = true;
                    }
                }
            }
        }
        return array_values(array_filter($keys, static fn($k) => isset($ok[$k])));
    }
}

if (!function_exists('ccrm_documents_key_allowed')) {
    /** May this caller see the index entry of this key? See ccrm_documents_allowed_keys(). */
    function ccrm_documents_key_allowed(\PDO $pdo, array $scope, string $key, bool $checkFiles = true): bool {
        return $key !== '' && strlen($key) <= 255 && count(ccrm_documents_allowed_keys($pdo, $scope, [$key], $checkFiles)) === 1;
    }
}

if (!function_exists('ccrm_documents_item')) {
    function ccrm_documents_item(array $r): array {
        return [
            'sha256' => $r['sha256'] ?? null,
            'sizeBytes' => isset($r['size_bytes']) ? (int)$r['size_bytes'] : null,
            'mime' => $r['mime'] ?? null,
            'pageCount' => isset($r['page_count']) ? (int)$r['page_count'] : null,
            'docKind' => $r['doc_kind'] ?? null,
            'validUntil' => $r['valid_until'] ?? null,
            'remindDays' => isset($r['remind_days']) ? (int)$r['remind_days'] : null,
            'uploadedBy' => $r['uploaded_by'] ?? null,
            'uploadedAt' => $r['uploaded_at'] ?? null,
            'hasText' => !empty($r['has_text']),
        ];
    }
}

if (!function_exists('ccrm_documents_index')) {
    /** @param string[] $keys @return array{items: array<string,array>} */
    function ccrm_documents_index(\PDO $pdo, array $scope, array $keys): array {
        $keys = array_values(array_unique(array_filter(array_map(
            static fn($k) => is_string($k) ? $k : '',
            array_slice($keys, 0, 2000)
        ), static fn($k) => $k !== '' && strlen($k) <= 255)));
        $keys = ccrm_documents_allowed_keys($pdo, $scope, $keys);
        $items = [];
        foreach (array_chunk($keys, 500) as $chunk) {
            $in = implode(',', array_fill(0, count($chunk), '?'));
            $stmt = $pdo->prepare(
                "SELECT `doc_key`, `sha256`, `size_bytes`, `mime`, `page_count`, `doc_kind`, `valid_until`, `remind_days`,
                        `uploaded_by`, `uploaded_at`, (`extracted_text` IS NOT NULL AND `extracted_text` <> '') AS has_text
                 FROM `document_index` WHERE `doc_key` IN ($in)"
            );
            $stmt->execute($chunk);
            while ($r = $stmt->fetch(\PDO::FETCH_ASSOC)) {
                $items[(string)$r['doc_key']] = ccrm_documents_item($r);
            }
        }
        return ['items' => (object)$items];
    }
}

if (!function_exists('ccrm_documents_like')) {
    function ccrm_documents_like(string $q): string {
        // Escape character '!' (not backslash): backslash escapes change meaning under NO_BACKSLASH_ESCAPES.
        return '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $q) . '%';
    }
}

if (!function_exists('ccrm_documents_search')) {
    /** Full-text hits (max 200). The match is accent- and case-insensitive (utf8mb4_unicode_ci). */
    function ccrm_documents_search(\PDO $pdo, array $scope, string $q): array {
        $q = trim($q);
        if (function_exists('mb_strlen') ? mb_strlen($q, 'UTF-8') < 2 : strlen($q) < 2) {
            return ['hits' => []];
        }
        if (strlen($q) > 200) {
            $q = function_exists('mb_strcut') ? mb_strcut($q, 0, 200, 'UTF-8') : substr($q, 0, 200);
        }
        // LOCATE() uses the column collation, so it finds "zaruka" in "Záruka". The count is approximate
        // (REPLACE is accent-sensitive) but never below 1 for a hit.
        $stmt = $pdo->prepare(
            "SELECT `doc_key`,
                    LOCATE(:q1, `extracted_text`) AS pos,
                    GREATEST(1, FLOOR((CHAR_LENGTH(`extracted_text`) - CHAR_LENGTH(REPLACE(LOWER(`extracted_text`), LOWER(:q2), ''))) / GREATEST(1, CHAR_LENGTH(:q3)))) AS cnt,
                    SUBSTRING(`extracted_text`, GREATEST(1, LOCATE(:q4, `extracted_text`) - 60), 180) AS snippet
             FROM `document_index`
             WHERE `extracted_text` LIKE :like ESCAPE '!'
             ORDER BY `uploaded_at` DESC, `doc_key` ASC
             LIMIT 200"
        );
        $stmt->execute([':q1' => $q, ':q2' => $q, ':q3' => $q, ':q4' => $q, ':like' => ccrm_documents_like($q)]);
        $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC);
        $allowed = array_flip(ccrm_documents_allowed_keys($pdo, $scope, array_map(static fn($r) => (string)$r['doc_key'], $rows)));
        $hits = [];
        foreach ($rows as $r) {
            $key = (string)$r['doc_key'];
            if (!isset($allowed[$key])) {
                continue;
            }
            $snippet = trim(preg_replace('/\s+/u', ' ', (string)$r['snippet']) ?? '');
            $hits[] = ['key' => $key, 'snippet' => $snippet, 'count' => (int)$r['cnt']];
        }
        return ['hits' => $hits];
    }
}

if (!function_exists('ccrm_documents_text')) {
    function ccrm_documents_text(\PDO $pdo, array $scope, string $key): array {
        if ($key === '' || strlen($key) > 255 || !ccrm_documents_key_allowed($pdo, $scope, $key)) {
            return ['text' => ''];
        }
        $stmt = $pdo->prepare("SELECT `extracted_text` FROM `document_index` WHERE `doc_key` = ? LIMIT 1");
        $stmt->execute([$key]);
        $t = $stmt->fetchColumn();
        return ['text' => $t === false || $t === null ? '' : (string)$t];
    }
}

if (!function_exists('ccrm_documents_meta')) {
    /** Set the type override, validity date and reminder lead time. A field that is absent stays; null clears it. */
    function ccrm_documents_meta(\PDO $pdo, array $scope, array $in): array {
        $key = (string)($in['key'] ?? '');
        if ($key === '' || strlen($key) > 255 || !ccrm_documents_key_allowed($pdo, $scope, $key, false)) {
            ccrm_documents_fail(403, 'Not allowed.');
        }
        if (ccrm_documents_is_plain_key($key) && !ccrm_documents_upload_exists($key)) {
            ccrm_documents_fail(404, 'File not found.');
        }
        $set = [];
        if (array_key_exists('docKind', $in)) {
            $k = $in['docKind'];
            if ($k !== null && (!is_string($k) || !preg_match('/^[a-z0-9_]{1,40}$/', $k))) {
                ccrm_documents_fail(400, 'Invalid docKind.');
            }
            $set['doc_kind'] = $k;
        }
        if (array_key_exists('validUntil', $in)) {
            $v = $in['validUntil'];
            if ($v !== null) {
                $d = is_string($v) ? \DateTime::createFromFormat('!Y-m-d', $v) : false;
                if (!$d || $d->format('Y-m-d') !== $v) {
                    ccrm_documents_fail(400, 'Invalid validUntil.');
                }
            }
            $set['valid_until'] = $v;
        }
        if (array_key_exists('remindDays', $in)) {
            $n = $in['remindDays'];
            if ($n !== null && (!is_numeric($n) || (int)$n < 0 || (int)$n > 3650)) {
                ccrm_documents_fail(400, 'Invalid remindDays.');
            }
            $set['remind_days'] = $n === null ? null : (int)$n;
        }
        if (!$set) {
            return ['ok' => true];
        }
        $now = gmdate('Y-m-d H:i:s');
        $cols = array_keys($set);
        $sql = "INSERT INTO `document_index` (`doc_key`, `" . implode('`, `', $cols) . "`, `updated_at`) VALUES (?, "
            . implode(', ', array_fill(0, count($cols), '?')) . ", ?) ON DUPLICATE KEY UPDATE "
            . implode(', ', array_map(static fn($c) => "`$c` = VALUES(`$c`)", $cols)) . ", `updated_at` = VALUES(`updated_at`)";
        $pdo->prepare($sql)->execute(array_merge([$key], array_values($set), [$now]));
        return ['ok' => true];
    }
}

if (!function_exists('ccrm_documents_event_text')) {
    /** Text after the "--- Document Content ---" marker of a timeline entry's content, or ''. */
    function ccrm_documents_event_text(string $content): string {
        $marker = '--- Document Content ---';
        $pos = strpos($content, $marker);
        if ($pos === false) {
            return '';
        }
        $text = trim(substr($content, $pos + strlen($marker)));
        if (strlen($text) > 1000000) {
            $text = function_exists('mb_strcut') ? mb_strcut($text, 0, 1000000, 'UTF-8') : substr($text, 0, 1000000);
        }
        return $text;
    }
}

if (!function_exists('ccrm_documents_owner_event')) {
    /** The timeline entry that owns `{eventId}_{name}` (event ids may contain "_"), or null. */
    function ccrm_documents_owner_event(\PDO $pdo, string $basename): ?array {
        $cands = [];
        $off = 0;
        while (($p = strpos($basename, '_', $off)) !== false) {
            if ($p > 0) {
                $cands[] = substr($basename, 0, $p);
            }
            $off = $p + 1;
        }
        if (!$cands) {
            return null;
        }
        $in = implode(',', array_fill(0, count($cands), '?'));
        $stmt = $pdo->prepare("SELECT `id`, `content`, `author`, `attachments_json`, `file_name` FROM `timeline_events` WHERE `id` IN ($in) ORDER BY CHAR_LENGTH(`id`) DESC LIMIT 1");
        $stmt->execute($cands);
        $r = $stmt->fetch(\PDO::FETCH_ASSOC);
        return $r ?: null;
    }
}

if (!function_exists('ccrm_documents_reindex')) {
    /**
     * Backfill: walk uploads/ (top-level files only), index every file that has no row, 50 per call.
     * `cursor` is the last file name examined; `next` is returned until the walk is finished.
     * Text comes from the owning timeline entry when that entry carries a single file.
     * Never call this from a migration or from sync.php.
     */
    function ccrm_documents_reindex(\PDO $pdo, array $in): array {
        ccrm_documents_ensure_tables($pdo);
        $started = microtime(true);
        $cursor = (string)($in['cursor'] ?? '');
        $dir = ccrm_uploads_dir();
        // First call of a walk: drop the rows of uploads whose file is gone (deleted before the index knew).
        if ($cursor === '') {
            $rows = $pdo->query("SELECT `doc_key` FROM `document_index` WHERE `doc_key` NOT LIKE 'task:%' AND `doc_key` NOT LIKE 'agency:%' AND `doc_key` NOT LIKE 'employee:%'")->fetchAll(\PDO::FETCH_COLUMN);
            foreach ($rows as $k) {
                if (!ccrm_documents_upload_exists((string)$k)) {
                    ccrm_documents_forget($pdo, (string)$k);
                }
            }
        }
        $names = @scandir($dir) ?: [];
        sort($names, SORT_STRING);
        $indexed = 0;
        $examined = '';
        $names = array_values(array_filter($names, static function ($n) use ($dir, $cursor) {
            return $n !== '' && $n[0] !== '.' && ($cursor === '' || strcmp($n, $cursor) > 0) && is_file($dir . $n);
        }));
        foreach (array_chunk($names, 100) as $chunk) {
            $in2 = implode(',', array_fill(0, count($chunk), '?'));
            // A stub row (type or validity set before the file was indexed) has no hash: it is not indexed yet.
            // A file over the 200 MB hashing cap is recorded by size only and counts as done.
            $st = $pdo->prepare("SELECT `doc_key` FROM `document_index` WHERE `doc_key` IN ($in2) AND (`sha256` IS NOT NULL OR `size_bytes` > 209715200)");
            $st->execute($chunk);
            $have = array_flip($st->fetchAll(\PDO::FETCH_COLUMN));
            foreach ($chunk as $name) {
                $examined = $name;
                if (isset($have[$name])) {
                    continue;
                }
                $path = $dir . $name;
                $mtime = @filemtime($path);
                $event = ccrm_documents_owner_event($pdo, $name);
                $text = null;
                $by = '';
                if ($event) {
                    $by = (string)($event['author'] ?? '');
                    $att = json_decode((string)($event['attachments_json'] ?? ''), true);
                    $fileCount = is_array($att) ? count($att) : (((string)($event['file_name'] ?? '')) !== '' ? 1 : 0);
                    if ($fileCount <= 1) {
                        $text = ccrm_documents_event_text((string)($event['content'] ?? ''));
                    }
                }
                if (ccrm_documents_upsert_file($pdo, $name, $path, $name, $text, $by, $mtime ? gmdate('Y-m-d H:i:s', $mtime) : null)) {
                    $indexed++;
                }
                if ($indexed >= 50 || microtime(true) - $started > 20) {
                    return ['done' => false, 'next' => $examined, 'indexed' => $indexed];
                }
            }
        }
        return ['done' => true, 'indexed' => $indexed];
    }
}

if (!function_exists('ccrm_documents_extra')) {
    /**
     * Rows the sync data lacks: task files (only of tasks the caller may see), agency files and
     * employee files (only with their permission). Tickets travel in sync data, so they are not listed.
     */
    function ccrm_documents_extra(\PDO $pdo, array $scope): array {
        $rows = [];

        // Task files.
        if (ccrm_can($scope, 'tasks')) {
            // Visibility is applied in SQL (before the limit), so a task the caller cannot see never uses up a slot.
            $visibleSql = '';
            if (empty($scope['isAdmin']) && !ccrm_can($scope, 'tasks.view_all')) {
                $withFiles = $pdo->query("SELECT DISTINCT `task_id` FROM `task_files` WHERE `deleted_at` IS NULL")->fetchAll(\PDO::FETCH_COLUMN);
                $visible = array_keys(ccrm_visible_task_ids($pdo, $scope, array_map('strval', $withFiles)));
                $visibleSql = $visible ? ' AND f.`task_id` IN (' . implode(',', array_map(static fn($id) => $pdo->quote((string)$id), $visible)) . ')' : ' AND 1 = 0';
            }
            // created_at is written in the MySQL session zone; hand it out as UTC (raw value when the zone cannot be converted).
            $stmt = $pdo->query(
                "SELECT f.`id`, f.`task_id`, f.`file_name`, f.`mime_type`, f.`size_bytes`, f.`uploaded_by`,
                        COALESCE(CONVERT_TZ(f.`created_at`, @@session.time_zone, '+00:00'), f.`created_at`) AS created_utc,
                        t.`title` AS task_title, t.`related_project_id`, t.`related_lead_id`,
                        p.`name` AS project_name, l.`name` AS lead_name
                 FROM `task_files` f
                 JOIN `tasks` t ON t.`id` = f.`task_id` AND " . ccrm_sql_real_tasks('t') . "
                 LEFT JOIN `projects` p ON p.`id` = t.`related_project_id`
                 LEFT JOIN `leads` l ON l.`id` = t.`related_lead_id`
                 WHERE f.`deleted_at` IS NULL" . $visibleSql . "
                 ORDER BY f.`created_at` DESC LIMIT 5000"
            );
            foreach ($stmt->fetchAll(\PDO::FETCH_ASSOC) as $r) {
                $rows[] = [
                    'key' => 'task:' . $r['id'], 'source' => 'task', 'id' => (string)$r['id'],
                    'fileName' => (string)$r['file_name'], 'mime' => (string)$r['mime_type'], 'sizeBytes' => (int)$r['size_bytes'],
                    'addedAt' => (string)$r['created_utc'], 'addedBy' => (string)$r['uploaded_by'],
                    'taskId' => (string)$r['task_id'], 'taskTitle' => (string)$r['task_title'],
                    'projectId' => $r['related_project_id'] ?: null, 'projectName' => $r['project_name'] ?: null,
                    'clientId' => $r['related_lead_id'] ?: null, 'clientName' => $r['lead_name'] ?: null,
                    'downloadUrl' => '/api/task_files.php?action=download&id=' . rawurlencode((string)$r['id']),
                ];
            }
        }

        // Agency worker files.
        if (ccrm_can($scope, 'agency')) {
            $sensitive = ['passport', 'permit', 'id_doc', 'medical'];
            $personal = ccrm_can($scope, 'agency.personal');
            $stmt = $pdo->query(
                "SELECT f.`id`, f.`worker_id`, f.`category`, f.`file_name`, f.`mime_type`, f.`size_bytes`, f.`uploaded_by`,
                        COALESCE(CONVERT_TZ(f.`created_at`, @@session.time_zone, '+00:00'), f.`created_at`) AS created_utc, w.`full_name`
                 FROM `agency_worker_files` f LEFT JOIN `agency_workers` w ON w.`id` = f.`worker_id`
                 ORDER BY f.`created_at` DESC LIMIT 5000"
            );
            while ($r = $stmt->fetch(\PDO::FETCH_ASSOC)) {
                if (in_array((string)$r['category'], $sensitive, true) && !$personal) {
                    continue;
                }
                $rows[] = [
                    'key' => 'agency:' . $r['id'], 'source' => 'agency', 'id' => (string)$r['id'],
                    'fileName' => (string)$r['file_name'], 'mime' => (string)$r['mime_type'], 'sizeBytes' => (int)$r['size_bytes'],
                    'addedAt' => (string)$r['created_utc'], 'addedBy' => (string)$r['uploaded_by'],
                    'personId' => (string)$r['worker_id'], 'personName' => (string)($r['full_name'] ?? ''), 'category' => (string)$r['category'],
                    'downloadUrl' => '/api/agency_file.php?id=' . rawurlencode((string)$r['id']) . '&download=1',
                ];
            }
        }

        // Employee files.
        if (ccrm_can($scope, 'employees') && ccrm_can($scope, 'employees.files')) {
            $stmt = $pdo->query("SELECT `id`, `name`, `files_json` FROM `employees` WHERE `files_json` IS NOT NULL AND `files_json` <> '' AND `files_json` <> '[]'");
            while ($e = $stmt->fetch(\PDO::FETCH_ASSOC)) {
                $files = json_decode((string)$e['files_json'], true);
                if (!is_array($files)) {
                    continue;
                }
                foreach ($files as $f) {
                    if (!is_array($f) || empty($f['id'])) {
                        continue;
                    }
                    $rows[] = [
                        'key' => 'employee:' . $e['id'] . ':' . $f['id'], 'source' => 'employee', 'id' => (string)$f['id'],
                        'fileName' => (string)($f['name'] ?? ''), 'mime' => '', 'sizeBytes' => isset($f['size']) ? (int)$f['size'] : null,
                        'addedAt' => (string)($f['uploadedAt'] ?? ''), 'addedBy' => '',
                        'personId' => (string)$e['id'], 'personName' => (string)$e['name'],
                        'downloadUrl' => '/api/employee_file.php?employee=' . rawurlencode((string)$e['id']) . '&file=' . rawurlencode((string)$f['id']) . '&download=1',
                    ];
                }
            }
        }

        return ['rows' => $rows];
    }
}

// ---- Later packages add their action function BELOW this line (one function per action). ----
