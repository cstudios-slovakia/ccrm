<?php
/**
 * Record versions (docs/SYNC-SAFETY.md, phase 6): a tab can no longer overwrite a newer edit.
 *
 * The problem. A tab loads every record, edits some and saves the ones it changed. Phases 1-5 made
 * deletion explicit; what remained is OVERWRITING: a tab that has not seen another person's newer
 * edit saved its older copy over it. Only clock comparisons (`baseSyncedAt` against `updated_at`)
 * held that back, and only for four tables, never for a parent's child lists (a project's managers
 * and Gantt rows, a meeting's action items, an invoice's lines): sync.php deletes and re-inserts
 * those from whatever the tab sent.
 *
 * The mechanism. The business tables listed in ccrm_rv_tables() carry `version INT UNSIGNED NOT NULL
 * DEFAULT 0`.
 *   - The pull (GET) returns `recordVersions[collection][id]` beside the records.
 *   - A save carries `recordBase[collection][id]`: the version the tab last held for each record it
 *     sends. Before any write, in the save's transaction, ccrm_rv_begin() locks the rows and refuses
 *     (drops from the save, reports in `conflicts`) every record whose stored version differs. A
 *     refused record is neither written nor has its child lists rewritten; the tab re-pulls it.
 *   - ccrm_rv_finish() bumps the version of every record the save really wrote and reports the new
 *     versions in `recordVersions`, so the tab's next save of the same record is not refused.
 *   - Every other writer of these tables calls ccrm_bump_version() (guard: scripts/agent/
 *     record-version-guard.mjs, part of `npm run check`).
 *
 * Rollout, both ways. A record the tab sent no base for (an older bundle, a record created in this tab,
 * a table whose column is not there yet) is not compared: the clock guard of sync.php stays the only
 * check, exactly as before. A stored version of 0 (every row from before the migration) is an ordinary
 * version: a tab that pulled 0 may write. Without the column every function here is a no-op.
 *
 * False refusals are worse than a missed one (a refused save is discarded when the tab re-pulls), so wherever the
 * tab cannot be sure of a version it sends none, and the server then behaves exactly as before phase 6:
 *   - a save whose answer was lost (timeout, network drop) drops the bases it carried (src/utils/recordVersions.ts);
 *   - a request of the tab's own to any other endpoint that bumps a record announces it in the response header
 *     `X-Record-Versions` (below); the tab drops its base for those records and the next save re-proves them;
 *   - the save's own answer lists only the records it wrote (or proved), never one it skipped or refused.
 *
 * Not versioned on purpose: rows that arrive by append and are merged safely, so a newer copy cannot
 * be erased by a stale one (timeline events, ticket client messages: sync.php keeps what is newer than
 * the tab's snapshot). They do not move the version of their parent. A writer that deliberately keeps
 * `updated_at` unchanged (`updated_at = updated_at`: backfills, system bookkeeping) is not an edit and
 * does not bump either.
 */

if (!function_exists('ccrm_rv_tables')) {
    /**
     * Versioned collections: the key a save and a pull use => the table.
     *
     * @return array<string,string>
     */
    function ccrm_rv_tables(): array {
        return [
            'leads' => 'leads',
            'projects' => 'projects',
            'employees' => 'employees',
            'employeeSalaries' => 'employee_salaries',
            'financialRecords' => 'financial_records',
            'invoicesOffers' => 'invoices_offers',
            'meetingNotes' => 'meeting_notes',
            'warehouseMovements' => 'warehouse_movements',
            'orders' => 'orders',
            'tickets' => 'tickets',
        ];
    }
}

if (!function_exists('ccrm_rv_child_tables')) {
    /**
     * Child lists sync.php rewrites from the tab's copy of the parent (delete and insert). A write of one of
     * these outside sync.php is a write of the PARENT: the writer calls ccrm_bump_version() on it. Read by the
     * guard (scripts/agent/record-version-guard.mjs). Append-only children merged safely (timeline events of
     * a lead, ticket messages) are not listed.
     *
     * @return array<string,string> child table => parent table
     */
    function ccrm_rv_child_tables(): array {
        return [
            'project_managers' => 'projects', 'project_employees' => 'projects',
            'lead_categories' => 'leads', 'meeting_tasks' => 'meeting_notes',
            'warehouse_movement_items' => 'warehouse_movements', 'invoice_offer_items' => 'invoices_offers',
            'order_items' => 'orders', 'ticket_task_links' => 'tickets',
        ];
    }
}

if (!function_exists('ccrm_rv_columns')) {
    /**
     * The versioned tables that exist and have the `version` column: one information_schema read per
     * request (cached; pass $refresh after adding the column). table => true.
     *
     * @return array<string,true>
     */
    function ccrm_rv_columns(PDO $pdo, bool $refresh = false): array {
        static $have = null;
        if ($have !== null && !$refresh) return $have;
        $have = [];
        try {
            $tables = array_values(ccrm_rv_tables());
            $stmt = $pdo->prepare('SELECT TABLE_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = \'version\' AND TABLE_NAME IN (' . implode(',', array_fill(0, count($tables), '?')) . ')');
            $stmt->execute($tables);
            foreach ($stmt->fetchAll(PDO::FETCH_COLUMN) as $t) $have[(string)$t] = true;
        } catch (\Throwable $e) {
            error_log('[ccrm] record versions: column probe skipped: ' . $e->getMessage());
        }
        return $have;
    }
}

if (!function_exists('ccrm_heal_record_versions')) {
    /**
     * Adds `version` to the versioned tables that exist without it. sync.php calls it before its
     * transaction opens (DDL commits) with the keys of the save, and the migration calls it for every
     * table. The usual case (column there) is one information_schema read; the ALTER is a constant
     * default on an integer, instant on current MariaDB and MySQL 8. Idempotent; an error is logged,
     * never thrown.
     *
     * @param string[]|null $keys collections to heal (null = all)
     */
    function ccrm_heal_record_versions(PDO $pdo, ?array $keys = null): void {
        try {
            $want = [];
            foreach (ccrm_rv_tables() as $key => $table) {
                if ($keys === null || in_array($key, $keys, true)) $want[] = $table;
            }
            if (!$want) return;
            $have = ccrm_rv_columns($pdo, true);
            $missing = array_values(array_filter($want, fn($t) => !isset($have[$t])));
            if (!$missing) return;
            $exists = $pdo->prepare('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (' . implode(',', array_fill(0, count($missing), '?')) . ')');
            $exists->execute($missing);
            foreach ($exists->fetchAll(PDO::FETCH_COLUMN) as $t) {
                $pdo->exec("ALTER TABLE `{$t}` ADD COLUMN `version` INT UNSIGNED NOT NULL DEFAULT 0");
            }
            ccrm_rv_columns($pdo, true);
        } catch (\Throwable $e) {
            error_log('[ccrm] record versions: heal skipped: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_bump_version')) {
    /**
     * Counts one write of these records. Every writer of a versioned table that edits a record calls
     * this after its UPDATE (any path: an API endpoint, the MCP gateway, a restore, a backend job).
     * `updated_at = updated_at` keeps the clock guard exactly as it was: the bump is not an edit of
     * the content. Fail-soft: an old database without the column, or any error, is logged and
     * swallowed, so a writer never fails over it. The ids are announced in the response header
     * (ccrm_rv_announce) so the tab that made the request does not hold a version it never saw.
     *
     * @param string|int|array $ids
     */
    function ccrm_bump_version(PDO $pdo, string $table, $ids): void {
        if (!in_array($table, ccrm_rv_tables(), true)) return;
        $list = [];
        foreach ((array)$ids as $id) {
            if (is_string($id) || is_int($id)) {
                $id = (string)$id;
                if ($id !== '') $list[$id] = $id;
            }
        }
        if (!$list) return;
        try {
            foreach (array_chunk(array_values($list), 400) as $chunk) {
                $pdo->prepare("UPDATE `{$table}` SET `version` = COALESCE(`version`, 0) + 1, `updated_at` = `updated_at` WHERE `id` IN (" . implode(',', array_fill(0, count($chunk), '?')) . ')')->execute($chunk);
            }
            $state = &ccrm_rv_state();
            foreach ($list as $id) {
                if (!empty($state['finished'])) $state['late'][$table][$id] = true; // after the save's answer was computed (workflows, recurring generators)
                if (empty($state['quiet'])) ccrm_rv_announce($table, $id);
            }
            ccrm_bump_data_version($pdo);
        } catch (\Throwable $e) {
            error_log('[ccrm] record versions: bump of ' . $table . ' skipped: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_dv_pending')) {
    /** Per-PDO deferred DATA_VERSION flush flags (prevents mid-transaction row lock contention). */
    function &ccrm_dv_pending(): array {
        static $pending = [];
        return $pending;
    }
}

if (!function_exists('ccrm_flush_data_version')) {
    /**
     * Persist a fresh monotonic DATA_VERSION token in `system_settings`.
     * Refuses to write while `$pdo->inTransaction()` is active so no writer ever
     * takes a row lock on `system_settings` mid-transaction. Fail-soft for CLI/test DBs.
     */
    function ccrm_flush_data_version(PDO $pdo): ?string {
        $oid = spl_object_id($pdo);
        if ($pdo->inTransaction()) {
            return null;
        }
        $pending = &ccrm_dv_pending();
        unset($pending[$oid]);
        try {
            $token = sprintf('%.6f-%s', microtime(true), bin2hex(random_bytes(3)));
            $pdo->prepare(
                "INSERT INTO `system_settings` (`key`, `value`) VALUES ('DATA_VERSION', ?)
                 ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)"
            )->execute([$token]);
            return $token;
        } catch (\Throwable $e) {
            error_log('[ccrm] DATA_VERSION flush skipped: ' . $e->getMessage());
            return null;
        }
    }
}

if (!function_exists('ccrm_bump_data_version')) {
    /**
     * Bump the O(1) monotonic `DATA_VERSION` token. When called inside an active
     * transaction, marks a per-PDO deferred flag and registers a one-shot shutdown
     * flush that writes only once `!$pdo->inTransaction()`.
     */
    function ccrm_bump_data_version(PDO $pdo): string {
        $oid = spl_object_id($pdo);
        if ($pdo->inTransaction()) {
            $pending = &ccrm_dv_pending();
            if (empty($pending[$oid])) {
                $pending[$oid] = true;
                register_shutdown_function(static function () use ($pdo, $oid): void {
                    $p = &ccrm_dv_pending();
                    if (!empty($p[$oid]) && !$pdo->inTransaction()) {
                        ccrm_flush_data_version($pdo);
                    }
                });
            }
            return '';
        }
        return ccrm_flush_data_version($pdo) ?? '';
    }
}

if (!function_exists('ccrm_get_data_version')) {
    /**
     * Read the current `DATA_VERSION` token in O(1). Uses `$settings['DATA_VERSION']`
     * with 0 SQL queries when already loaded. Seeds one persistent initial token if
     * missing so consecutive idle `?probe=1` polls return the exact same value.
     */
    function ccrm_get_data_version(PDO $pdo, ?array $settings = null): string {
        if ($settings !== null && isset($settings['DATA_VERSION']) && is_string($settings['DATA_VERSION']) && $settings['DATA_VERSION'] !== '') {
            return $settings['DATA_VERSION'];
        }
        try {
            $stmt = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'DATA_VERSION' LIMIT 1");
            $val = $stmt ? $stmt->fetchColumn() : false;
            if (is_string($val) && $val !== '') {
                return $val;
            }
            $seed = sprintf('%.6f-%s', microtime(true), bin2hex(random_bytes(3)));
            $pdo->prepare(
                "INSERT IGNORE INTO `system_settings` (`key`, `value`) VALUES ('DATA_VERSION', ?)"
            )->execute([$seed]);
            $stmt2 = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'DATA_VERSION' LIMIT 1");
            $val2 = $stmt2 ? $stmt2->fetchColumn() : false;
            if (is_string($val2) && $val2 !== '') {
                return $val2;
            }
            return $seed;
        } catch (\Throwable $e) {
            return '0';
        }
    }
}

if (!function_exists('ccrm_rv_announce')) {
    /**
     * Tells the tab that made this request which records a write of this request moved, in the response
     * header `X-Record-Versions: {"projects":["p-1"],"leads":"*"}` (collection key => ids, or "*" for "too many to
     * list: all of them"). The tab drops its base for those records (src/utils/recordVersions.ts, the fetch
     * tap), so its next save of one is not refused for a bump it caused itself. Every bump goes through
     * ccrm_bump_version(), so a new endpoint cannot forget. A no-op once output has started, outside a request, and for a request without a session cookie.
     */
    function ccrm_rv_announce(string $table, string $id): void {
        static $sent = [];
        $key = array_search($table, ccrm_rv_tables(), true);
        if ($key === false) return;
        $sent[$key][$id] = true;
        if (headers_sent() || empty($_COOKIE['CCRMSESSID'])) return; // only a request that carries a session (a tab); a public form or a webhook learns no record id
        $out = [];
        $total = 0;
        foreach ($sent as $k => $ids) {
            $total += count($ids);
            $out[$k] = count($ids) > 40 ? '*' : array_keys($ids);
        }
        $json = json_encode($out, JSON_UNESCAPED_SLASHES);
        if ($json === false || strlen($json) > 3000) $json = json_encode(array_fill_keys(array_keys($out), '*'));
        if ($json !== false) @header('X-Record-Versions: ' . $json);
    }
}

if (!function_exists('ccrm_rv_state')) {
    /** What the running save knows (one save per request). @return array<string,mixed> */
    function &ccrm_rv_state(bool $reset = false): array {
        static $state = ['tracked' => [], 'accepted' => [], 'marked' => [], 'derived' => [], 'drop' => [], 'quiet' => false, 'finished' => false, 'late' => []];
        if ($reset) $state = ['tracked' => [], 'accepted' => [], 'marked' => [], 'derived' => [], 'drop' => [], 'quiet' => false, 'finished' => false, 'late' => []];
        return $state;
    }
}

if (!function_exists('ccrm_rv_mark')) {
    /**
     * A record the running save changed without sending it (a child list of its own, a row the save
     * derives from another): it counts as written when the save ends. A no-op outside a save, so a
     * helper shared with other endpoints may call it freely.
     *
     * `$derived` = the save wrote content the TAB DID NOT AUTHOR (the salary expense derived from an employee, a ticket a
     * completed task resolved). The row is bumped, but its new version is not handed to the tab: it has not seen that
     * content, and a base it adopted would let its next edit of the row overwrite the derived content from a stale copy.
     * The answer tells the tab to drop its base instead (`recordVersionsDrop`).
     *
     * @param string|int $id
     */
    function ccrm_rv_mark(string $table, $id, bool $derived = false): void {
        $state = &ccrm_rv_state();
        if (in_array($table, ccrm_rv_tables(), true) && (is_string($id) || is_int($id)) && (string)$id !== '') {
            $state['marked'][$table][(string)$id] = true;
            if ($derived) $state['derived'][$table][(string)$id] = true;
        }
    }
}

if (!function_exists('ccrm_rv_base')) {
    /**
     * The clock the conflict guard of sync.php compares a record against. A record whose version the
     * tab proved is settled by that proof (null = never "newer than the snapshot"); every other
     * record keeps the clock, as before.
     */
    function ccrm_rv_base(?string $baseSyncedAt, string $table, $id): ?string {
        $state = &ccrm_rv_state();
        return isset($state['accepted'][$table][(string)$id]) ? null : $baseSyncedAt;
    }
}

if (!function_exists('ccrm_rv_row_hash')) {
    /** The content of a stored row, without the two columns a write moves on its own. */
    function ccrm_rv_row_hash(array $row): string {
        unset($row['version'], $row['updated_at']);
        return md5(json_encode($row, JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE));
    }
}

if (!function_exists('ccrm_rv_ids_of')) {
    /** The string ids of the records of one collection of a payload. @return string[] */
    function ccrm_rv_ids_of($records): array {
        $ids = [];
        if (!is_array($records)) return $ids;
        foreach ($records as $rec) {
            if (is_array($rec) && isset($rec['id']) && (is_string($rec['id']) || is_int($rec['id'])) && (string)$rec['id'] !== '') $ids[] = (string)$rec['id'];
        }
        return array_values(array_unique($ids));
    }
}

if (!function_exists('ccrm_rv_probed')) {
    /** @return array<string,array<string,true>> table => ids that existed before the transaction opened */
    function &ccrm_rv_probed(bool $reset = false): array {
        static $probed = [];
        if ($reset) $probed = [];
        return $probed;
    }
}

if (!function_exists('ccrm_rv_existing')) {
    /**
     * Which of these ids exist. A plain read (no lock, no gap lock). @param string[] $ids @return array<string,true>
     */
    function ccrm_rv_existing(PDO $pdo, string $table, array $ids): array {
        $found = [];
        foreach (array_chunk(array_values(array_unique($ids)), 400) as $chunk) {
            $stmt = $pdo->prepare("SELECT `id` FROM `{$table}` WHERE `id` IN (" . implode(',', array_fill(0, count($chunk), '?')) . ')');
            $stmt->execute($chunk);
            foreach ($stmt->fetchAll(PDO::FETCH_COLUMN) as $id) $found[(string)$id] = true;
        }
        return $found;
    }
}

if (!function_exists('ccrm_rv_probe')) {
    /**
     * BEFORE the save's transaction opens (sync.php calls it beside the column healing): which records of
     * the payload already exist. The transaction then locks exactly those. Locking an id that does not
     * exist (`SELECT ... FOR UPDATE` on a missing key) takes a GAP lock in InnoDB, and two saves that both
     * create a record then each wait for the other's gap: a deadlock, a 500 and a lost save. A read made
     * here (autocommit) also leaves no snapshot behind that the save's later reads would be stuck on.
     *
     * @param array<string,mixed> $payload
     */
    function ccrm_rv_probe(PDO $pdo, array $payload): void {
        $probed = &ccrm_rv_probed(true);
        try {
            $have = ccrm_rv_columns($pdo);
            foreach (ccrm_rv_tables() as $key => $table) {
                if (!isset($have[$table]) || empty($payload[$key])) continue;
                $ids = ccrm_rv_ids_of($payload[$key]);
                if ($ids) $probed[$table] = ccrm_rv_existing($pdo, $table, $ids);
            }
        } catch (\Throwable $e) {
            $probed = [];
            error_log('[ccrm] record versions: probe skipped: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_rv_fetch_rows')) {
    /**
     * @param string[] $ids
     * @param array<string,true>|null $only with $lock: the ids to lock (those that exist); the others are not touched
     * @return array<string,array<string,mixed>> id => row
     */
    function ccrm_rv_fetch_rows(PDO $pdo, string $table, array $ids, bool $lock, ?array $only = null): array {
        $rows = [];
        $ids = array_values(array_unique($ids));
        if ($lock) $ids = $only === null ? array_keys(ccrm_rv_existing($pdo, $table, $ids)) : array_values(array_filter($ids, fn($i) => isset($only[$i])));
        sort($ids, SORT_STRING); // the same lock order in every save
        foreach (array_chunk($ids, 400) as $chunk) {
            $stmt = $pdo->prepare("SELECT * FROM `{$table}` WHERE `id` IN (" . implode(',', array_fill(0, count($chunk), '?')) . ')' . ($lock ? ' FOR UPDATE' : ''));
            $stmt->execute($chunk);
            while ($r = $stmt->fetch(PDO::FETCH_ASSOC)) $rows[(string)$r['id']] = $r;
        }
        return $rows;
    }
}

if (!function_exists('ccrm_rv_child_sets')) {
    /**
     * Child lists sync.php rewrites that no `ccrm_child_bump()` watches: table => [child table, parent column].
     * Their content before and after a save tells whether the save changed them. (Managers, Gantt rows, invoice
     * lines, meeting actions and movement lines are marked by ccrm_child_bump(); a project's custom data and
     * timeline count through the `carried` rule of ccrm_rv_finish.)
     *
     * @return array<string,array{0:string,1:string}>
     */
    function ccrm_rv_child_sets(): array {
        return ['leads' => ['lead_categories', 'lead_id'], 'orders' => ['order_items', 'order_id'], 'tickets' => ['ticket_task_links', 'ticket_id']];
    }
}

if (!function_exists('ccrm_rv_child_hashes')) {
    /**
     * A hash of the child list of each parent id (ids and timestamps of the child rows do not count: a client
     * that mints fresh ids on every save must not look like an edit). @param string[] $ids @return array<string,string>
     */
    function ccrm_rv_child_hashes(PDO $pdo, string $table, array $ids): array {
        $set = ccrm_rv_child_sets()[$table] ?? null;
        if (!$set || !$ids) return [];
        $groups = [];
        try {
            foreach (array_chunk($ids, 400) as $chunk) {
                $stmt = $pdo->prepare("SELECT * FROM `{$set[0]}` WHERE `{$set[1]}` IN (" . implode(',', array_fill(0, count($chunk), '?')) . ')');
                $stmt->execute($chunk);
                while ($r = $stmt->fetch(PDO::FETCH_ASSOC)) {
                    $parent = (string)$r[$set[1]];
                    unset($r['id'], $r['created_at'], $r['updated_at']);
                    $groups[$parent][] = json_encode($r, JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
                }
            }
        } catch (\Throwable $e) {
            error_log('[ccrm] record versions: child read of ' . $table . ' skipped: ' . $e->getMessage());
            return [];
        }
        $out = [];
        foreach ($ids as $id) {
            $g = $groups[$id] ?? [];
            sort($g, SORT_STRING);
            $out[$id] = md5(implode("\n", $g));
        }
        return $out;
    }
}

if (!function_exists('ccrm_rv_lock')) {
    /**
     * The locking step of ccrm_rv_begin: every versioned collection of the save, in the registry's fixed order,
     * ids sorted, only rows that exist. @return array<string,array<string,array<string,mixed>>> collection => id => row
     */
    function ccrm_rv_lock(PDO $pdo, array $payload): array {
        $have = ccrm_rv_columns($pdo);
        $probed = &ccrm_rv_probed();
        $stored = [];
        foreach (ccrm_rv_tables() as $key => $table) {
            if (!isset($have[$table]) || empty($payload[$key]) || !is_array($payload[$key])) continue;
            $ids = ccrm_rv_ids_of($payload[$key]);
            if (!$ids) continue;
            $stored[$key] = ccrm_rv_fetch_rows($pdo, $table, $ids, true, $probed[$table] ?? null);
        }
        return $stored;
    }
}

if (!function_exists('ccrm_rv_begin')) {
    /**
     * Start of a save's transaction, before any collection is written. For every versioned collection
     * the save carries: lock the rows that exist, compare each record's base version with the stored
     * one, and take the records that differ OUT of the payload, so no loop writes them or rewrites
     * their children. They are reported as conflicts (the tab re-pulls). Records without a base are
     * left to the clock guard. A deadlock or lock wait (1213 / 1205) in the locking step, which is the first
     * thing the transaction does, rolls it back and tries again (three attempts, a short random pause).
     *
     * @param array<string,mixed> $payload
     * @param array<string,string[]> $conflicted collection => ids (the `conflicts` of the answer)
     */
    function ccrm_rv_begin(PDO $pdo, array &$payload, array &$conflicted): void {
        $state = &ccrm_rv_state(true);
        $have = ccrm_rv_columns($pdo);
        $attempt = 0;
        while (true) {
            try {
                $locked = ccrm_rv_lock($pdo, $payload);
                break;
            } catch (\PDOException $e) {
                $code = (int)($e->errorInfo[1] ?? 0);
                if (($code !== 1213 && $code !== 1205) || ++$attempt >= 3) throw $e;
                try { if ($pdo->inTransaction()) $pdo->rollBack(); } catch (\Throwable $ignored) {}
                usleep(random_int(30000, 120000) * $attempt);
                $pdo->beginTransaction(); // nothing but the locking step has run in it yet
            }
        }
        ccrm_rv_probed(true); // a probe serves one save only
        $bases = (isset($payload['recordBase']) && is_array($payload['recordBase'])) ? $payload['recordBase'] : [];
        foreach (ccrm_rv_tables() as $key => $table) {
            if (!isset($locked[$key])) continue;
            $stored = $locked[$key];
            $base = (isset($bases[$key]) && is_array($bases[$key])) ? $bases[$key] : [];
            $kept = [];
            $track = ['key' => $key, 'before' => [], 'carried' => [], 'children' => ccrm_rv_child_hashes($pdo, $table, array_keys($stored))];
            foreach ($payload[$key] as $rec) {
                $id = (is_array($rec) && isset($rec['id']) && (is_string($rec['id']) || is_int($rec['id']))) ? (string)$rec['id'] : '';
                $sent = ($id !== '' && array_key_exists($id, $base) && (is_int($base[$id]) || (is_string($base[$id]) && ctype_digit($base[$id])))) ? (int)$base[$id] : null;
                if ($id !== '' && $sent !== null && isset($stored[$id])) {
                    if ((int)($stored[$id]['version'] ?? 0) !== $sent) {
                        $conflicted[$key][] = $id;
                        continue;
                    }
                    $state['accepted'][$table][$id] = true;
                    $track['carried'][$id] = true;
                }
                $kept[] = $rec;
                if ($id !== '') $track['before'][$id] = isset($stored[$id]) ? ccrm_rv_row_hash($stored[$id]) : null;
            }
            if (count($kept) !== count($payload[$key])) $payload[$key] = $kept;
            $state['tracked'][$table] = $track;
        }
    }
}

if (!function_exists('ccrm_rv_finish')) {
    /**
     * End of a save, before the commit. Bumps the version of every record the save REALLY wrote (its stored
     * content changed, it is new, a child list of it changed) and returns the version of each record the tab
     * may adopt: the ones just written and the ones whose base it proved. A record the save skipped (no
     * permission, outside the scope, refused by the clock guard) is neither bumped nor reported: a viewer's
     * tab that pushes local normalisations must not refuse every real editor, and the stored version of a
     * record the save did not take must not become the tab's. A carried PROJECT still counts as written
     * (its custom data, Gantt rows and timeline are rewritten from the tab's copy and cannot be compared
     * cheaply), unless the whole `projects` collection was refused. A record the save DERIVED (ccrm_rv_mark with
     * $derived) is bumped but never reported: see ccrm_rv_drops().
     *
     * @param array<string,string[]> $conflicted what the clock guard refused (the answer's `conflicts`)
     * @param string[] $skipped sync.php's permissionSkipped tags
     * @return array<string,array<string,int>> collection => id => version
     */
    function ccrm_rv_finish(PDO $pdo, array $conflicted = [], array $skipped = []): array {
        $state = &ccrm_rv_state();
        $out = [];
        $have = ccrm_rv_columns($pdo);
        $keyOf = array_flip(ccrm_rv_tables());
        $tables = array_unique(array_merge(array_keys($state['tracked']), array_keys($state['marked'])));
        $state['quiet'] = true; // this save's own bumps are answered in the body, not announced
        foreach ($tables as $table) {
            if (!isset($have[$table])) continue;
            $track = $state['tracked'][$table] ?? ['key' => $keyOf[$table], 'before' => [], 'carried' => [], 'children' => []];
            $key = $track['key'];
            $refused = array_flip(array_map('strval', $conflicted[$key] ?? []));
            $marked = array_keys($state['marked'][$table] ?? []);
            $ids = array_values(array_unique(array_merge(array_map('strval', array_keys($track['before'])), array_map('strval', $marked))));
            $after = ccrm_rv_fetch_rows($pdo, $table, $ids, false);
            $childAfter = $track['children'] ? ccrm_rv_child_hashes($pdo, $table, array_keys($track['children'])) : [];
            $bump = [];
            $report = [];
            foreach ($after as $id => $row) {
                $id = (string)$id;
                if (isset($refused[$id])) continue;
                $was = array_key_exists($id, $track['before']) ? $track['before'][$id] : false;
                $written = isset($state['marked'][$table][$id])
                    || $was === null
                    || ($was !== false && $was !== ccrm_rv_row_hash($row))
                    || (isset($track['children'][$id], $childAfter[$id]) && $track['children'][$id] !== $childAfter[$id])
                    || ($table === 'projects' && !empty($track['carried'][$id]) && !in_array('projects', $skipped, true));
                if ($written) $bump[] = $id;
                if (isset($state['derived'][$table][$id])) { $state['drop'][$key][] = $id; continue; } // content the tab never saw: no version for it, it drops its base
                if ($written || !empty($track['carried'][$id])) $report[] = $id;
            }
            ccrm_bump_version($pdo, $table, $bump);
            $fresh = $report ? ccrm_rv_fetch_rows($pdo, $table, $report, false) : [];
            foreach ($report as $id) $out[$key][$id] = (int)(($fresh[$id] ?? $after[$id])['version'] ?? 0);
        }
        $state['quiet'] = false;
        $state['finished'] = true; // a bump from here on (workflows, recurring generators) is not in the answer
        return $out;
    }
}

if (!function_exists('ccrm_rv_answer')) {
    /**
     * The versions the answer of a save hands the tab: what ccrm_rv_finish() reported, minus every record a
     * writer bumped AFTER that (post-commit workflows): the tab never saw that change, so it is announced in
     * the response header instead and the tab drops its base for the record.
     *
     * @param array<string,array<string,int>> $versions
     * @return array<string,object> collection => (id => version)
     */
    function ccrm_rv_answer(array $versions): array {
        $state = &ccrm_rv_state();
        foreach (ccrm_rv_tables() as $key => $table) {
            foreach (array_keys($state['late'][$table] ?? []) as $id) unset($versions[$key][(string)$id]);
            if (isset($versions[$key])) {
                if ($versions[$key]) $versions[$key] = (object)$versions[$key]; // an id such as "0" must not turn the map into a JSON list
                else unset($versions[$key]);
            }
        }
        return $versions;
    }
}

if (!function_exists('ccrm_rv_drops')) {
    /**
     * Records this save moved whose content the tab never saw (rows it derived): the answer's `recordVersionsDrop`
     * (collection key => ids). The tab forgets its base for them, so its next save of one behaves as before phase 6.
     *
     * @return array<string,string[]>
     */
    function ccrm_rv_drops(): array {
        $state = &ccrm_rv_state();
        $out = [];
        foreach ((array)$state['drop'] as $key => $ids) if ($ids) $out[$key] = array_values(array_unique(array_map('strval', $ids)));
        return $out;
    }
}

if (!function_exists('ccrm_rv_pull_begin')) {
    /**
     * Start of a pull, BEFORE the records are read: remembers every stored version. A record read after
     * this point can only be newer than the version held here, so a tab that adopts the pair errs towards
     * refusing its own save (it re-pulls), never towards overwriting an edit it has not seen.
     */
    function ccrm_rv_pull_begin(PDO $pdo): void {
        $snap = &ccrm_rv_pull_snapshot(true);
        $have = ccrm_rv_columns($pdo);
        foreach (ccrm_rv_tables() as $key => $table) {
            if (!isset($have[$table])) continue;
            try {
                $stmt = $pdo->query("SELECT `id`, `version` FROM `{$table}`");
                $map = [];
                while ($r = $stmt->fetch(PDO::FETCH_NUM)) $map[(string)$r[0]] = (int)$r[1];
                $snap[$key] = $map;
            } catch (\Throwable $e) {
                error_log('[ccrm] record versions: pull of ' . $table . ' skipped: ' . $e->getMessage());
            }
        }
    }
}

if (!function_exists('ccrm_rv_pull_snapshot')) {
    /** @return array<string,array<string,int>> */
    function &ccrm_rv_pull_snapshot(bool $reset = false): array {
        static $snap = [];
        if ($reset) $snap = [];
        return $snap;
    }
}

if (!function_exists('ccrm_rv_pull_end')) {
    /**
     * The versions of the records a pull returns (only those: a person who may not see a record learns
     * nothing about it).
     *
     * @param array<string,mixed> $collections collection key => the records of the response
     * @return object collection => id => version
     */
    function ccrm_rv_pull_end(array $collections) {
        $snap = ccrm_rv_pull_snapshot();
        $out = [];
        foreach ($snap as $key => $map) {
            $list = $collections[$key] ?? null;
            if (!is_array($list)) continue;
            $m = [];
            foreach ($list as $rec) {
                $id = is_array($rec) ? ($rec['id'] ?? null) : null;
                if ((is_string($id) || is_int($id)) && isset($map[(string)$id])) $m[(string)$id] = $map[(string)$id];
            }
            if ($m) $out[$key] = (object)$m;
        }
        return (object)$out;
    }
}
