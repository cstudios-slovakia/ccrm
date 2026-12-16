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
     * swallowed, so a writer never fails over it.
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
        } catch (\Throwable $e) {
            error_log('[ccrm] record versions: bump of ' . $table . ' skipped: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_rv_state')) {
    /** What the running save knows (one save per request). @return array<string,mixed> */
    function &ccrm_rv_state(bool $reset = false): array {
        static $state = ['tracked' => [], 'accepted' => [], 'marked' => []];
        if ($reset) $state = ['tracked' => [], 'accepted' => [], 'marked' => []];
        return $state;
    }
}

if (!function_exists('ccrm_rv_mark')) {
    /**
     * A record the running save changed without sending it (a child list of its own, a row the save
     * derives from another): it counts as written when the save ends. A no-op outside a save, so a
     * helper shared with other endpoints may call it freely.
     *
     * @param string|int $id
     */
    function ccrm_rv_mark(string $table, $id): void {
        $state = &ccrm_rv_state();
        if (in_array($table, ccrm_rv_tables(), true) && (is_string($id) || is_int($id)) && (string)$id !== '') {
            $state['marked'][$table][(string)$id] = true;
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

if (!function_exists('ccrm_rv_fetch_rows')) {
    /**
     * @param string[] $ids
     * @return array<string,array<string,mixed>> id => row
     */
    function ccrm_rv_fetch_rows(PDO $pdo, string $table, array $ids, bool $lock): array {
        $rows = [];
        $ids = array_values(array_unique($ids));
        sort($ids, SORT_STRING); // the same lock order in every save
        foreach (array_chunk($ids, 400) as $chunk) {
            $stmt = $pdo->prepare("SELECT * FROM `{$table}` WHERE `id` IN (" . implode(',', array_fill(0, count($chunk), '?')) . ')' . ($lock ? ' FOR UPDATE' : ''));
            $stmt->execute($chunk);
            while ($r = $stmt->fetch(PDO::FETCH_ASSOC)) $rows[(string)$r['id']] = $r;
        }
        return $rows;
    }
}

if (!function_exists('ccrm_rv_begin')) {
    /**
     * Start of a save's transaction, before any collection is written. For every versioned collection
     * the save carries: lock the rows it names, compare each record's base version with the stored
     * one, and take the records that differ OUT of the payload, so no loop writes them or rewrites
     * their children. They are reported as conflicts (the tab re-pulls). Records without a base are
     * left to the clock guard.
     *
     * @param array<string,mixed> $payload
     * @param array<string,string[]> $conflicted collection => ids (the `conflicts` of the answer)
     */
    function ccrm_rv_begin(PDO $pdo, array &$payload, array &$conflicted): void {
        $state = &ccrm_rv_state(true);
        $have = ccrm_rv_columns($pdo);
        $bases = (isset($payload['recordBase']) && is_array($payload['recordBase'])) ? $payload['recordBase'] : [];
        foreach (ccrm_rv_tables() as $key => $table) {
            if (!isset($have[$table]) || empty($payload[$key]) || !is_array($payload[$key])) continue;
            $ids = [];
            foreach ($payload[$key] as $rec) {
                if (is_array($rec) && isset($rec['id']) && (is_string($rec['id']) || is_int($rec['id'])) && (string)$rec['id'] !== '') $ids[] = (string)$rec['id'];
            }
            if (!$ids) continue;
            $stored = ccrm_rv_fetch_rows($pdo, $table, $ids, true);
            $base = (isset($bases[$key]) && is_array($bases[$key])) ? $bases[$key] : [];
            $kept = [];
            $track = ['key' => $key, 'before' => [], 'carried' => []];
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
     * End of a save, before the commit. Bumps the version of every record that was really written (its
     * stored content changed, it is new, a child list of it changed, or a tab that proves versions sent
     * it) and returns the version each record the save touched has now, for the tab to adopt.
     *
     * @return array<string,array<string,int>> collection => id => version
     */
    function ccrm_rv_finish(PDO $pdo): array {
        $state = &ccrm_rv_state();
        $out = [];
        $have = ccrm_rv_columns($pdo);
        $keyOf = array_flip(ccrm_rv_tables());
        $tables = array_unique(array_merge(array_keys($state['tracked']), array_keys($state['marked'])));
        foreach ($tables as $table) {
            if (!isset($have[$table])) continue;
            $track = $state['tracked'][$table] ?? ['key' => $keyOf[$table], 'before' => [], 'carried' => []];
            $marked = array_keys($state['marked'][$table] ?? []);
            $ids = array_values(array_unique(array_merge(array_map('strval', array_keys($track['before'])), array_map('strval', $marked))));
            $after = ccrm_rv_fetch_rows($pdo, $table, $ids, false);
            $bump = [];
            foreach ($after as $id => $row) {
                $was = array_key_exists($id, $track['before']) ? $track['before'][$id] : false;
                if (isset($state['marked'][$table][$id]) || !empty($track['carried'][$id]) || $was === null || ($was !== false && $was !== ccrm_rv_row_hash($row))) {
                    $bump[] = (string)$id;
                }
            }
            ccrm_bump_version($pdo, $table, $bump);
            if ($bump) {
                $fresh = ccrm_rv_fetch_rows($pdo, $table, $bump, false);
                foreach ($after as $id => $row) if (isset($fresh[$id])) $after[$id] = $fresh[$id];
            }
            foreach ($after as $id => $row) $out[$track['key']][(string)$id] = (int)($row['version'] ?? 0);
        }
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
