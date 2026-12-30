<?php
/**
 * Recycle bin, write side: the snapshot a tombstone keeps of a record that is about to be deleted.
 *
 * Snapshot text (stored in `deleted_records`.`snapshot`):
 *
 *   {"v":1,"summary":{...},"data":{"table":"leads","row":{...},"children":{"timeline_events":[...]},
 *    "nulled":[{"table":"tasks","column":"related_lead_id","parent":"lead-1","ids":["t1"]}],"dropped":{"mcp_keys":2}}}
 *
 * - `row`       the record itself, every column (a users row keeps its password hash: it is needed to
 *               restore the account, and nothing ever returns a snapshot through an API or a log).
 * - `children`  rows the DELETE removes with it: database cascades (read live from the FOREIGN KEYs, and
 *               followed down level by level: the children of a cascaded child go too) plus the explicit
 *               child deletes of the delete code (ccrm_deleted_extra_dependents()).
 * - `nulled`    ids of rows whose reference the DELETE sets NULL (tasks.related_lead_id, employees.user_id,
 *               the link a project's tasks keep); restoring re-links the ones that are still NULL.
 * - `dropped`   rows the delete removes that are deliberately NOT kept, with their count: secrets that
 *               must not come back on their own (remembered logins, API keys, OAuth grants) and rows
 *               whose files were removed from the disk (task files, agency worker files). They are only
 *               COUNTED (SELECT COUNT(*)), never read.
 * - `summary`   small, so the list screen can show counts without parsing megabytes. It is also stored in
 *               its own column (`deleted_records`.`summary`); ccrm_deleted_snapshot_summary() reads the
 *               front of an older snapshot that has no such column value.
 *
 * Memory and size are bounded: children are STREAMED row by row (never fetched into one array) with a
 * running byte count, and collection stops once the budget is spent, with `children_omitted` set in the
 * summary. The budget is min(4 MB, max_allowed_packet - 64 KB) (ccrm_deleted_snapshot_limit()): an INSERT
 * bigger than the server's packet limit can drop the connection, which would break every later statement
 * of the sync transaction. The text is built from rows that are already JSON, so the peak is about the
 * size of the snapshot itself.
 *
 * Fail-soft like the tombstone itself: any error returns null, the delete goes on.
 */

if (!defined('CCRM_DELETED_SNAPSHOT_MAX_BYTES')) {
    define('CCRM_DELETED_SNAPSHOT_MAX_BYTES', 4 * 1024 * 1024);
}
/** Room kept for the other columns of the tombstone INSERT and the packet header. */
if (!defined('CCRM_DELETED_SNAPSHOT_PACKET_MARGIN')) {
    define('CCRM_DELETED_SNAPSHOT_PACKET_MARGIN', 64 * 1024);
}
/** How many levels of cascaded children are followed (a lead -> its rows -> their rows -> ...). */
if (!defined('CCRM_DELETED_SNAPSHOT_MAX_DEPTH')) {
    define('CCRM_DELETED_SNAPSHOT_MAX_DEPTH', 5);
}

if (!function_exists('ccrm_deleted_never_restored_tables')) {
    /** Child tables whose rows are counted but not kept: secrets, and rows whose files are gone. */
    function ccrm_deleted_never_restored_tables(): array {
        return ['user_remember_tokens', 'mcp_keys', 'oauth_grants', 'oauth_tokens', 'oauth_codes', 'task_files', 'agency_worker_files', 'dev_spec_attachments'];
    }
}

if (!function_exists('ccrm_deleted_extra_dependents')) {
    /**
     * Rows a delete takes with it that no FOREIGN KEY covers: the explicit child deletes in the
     * delete code (record_delete_*_lib.php, sync.php) and the unlinking UPDATEs.
     * mode: 'delete' (removed with the record) or 'null' (reference set NULL).
     * The children of these children are followed through their own entry here and through the
     * FOREIGN KEYs (ccrm_deleted_collect()), so a second level needs no special marker.
     *
     * @return array<string,list<array{table:string,column:string,mode:string}>>
     */
    function ccrm_deleted_extra_dependents(): array {
        return [
            'tasks' => [
                ['table' => 'task_activities', 'column' => 'task_id', 'mode' => 'delete'],
                ['table' => 'task_files', 'column' => 'task_id', 'mode' => 'delete'],
                ['table' => 'tasks', 'column' => 'parent_task_id', 'mode' => 'null'],
                ['table' => 'task_dependencies', 'column' => 'task_id', 'mode' => 'delete'],
                ['table' => 'task_dependencies', 'column' => 'prerequisite_task_id', 'mode' => 'delete'],
            ],
            // The project's tasks stay on the board, unlinked (ccrm_delete_project_rows).
            'projects' => [
                ['table' => 'tasks', 'column' => 'related_project_id', 'mode' => 'null'],
            ],
            'users' => [
                ['table' => 'user_passkeys', 'column' => 'user_id', 'mode' => 'delete'],
                ['table' => 'user_remember_tokens', 'column' => 'user_id', 'mode' => 'delete'],
            ],
            'warehouse_items' => [
                ['table' => 'warehouse_item_prices', 'column' => 'item_id', 'mode' => 'delete'],
            ],
            'warehouse_movements' => [
                ['table' => 'warehouse_movement_items', 'column' => 'movement_id', 'mode' => 'delete'],
            ],
            'room_reservations' => [
                ['table' => 'room_reservation_attendees', 'column' => 'reservation_id', 'mode' => 'delete'],
            ],
            'rooms' => [
                ['table' => 'room_reservations', 'column' => 'room_id', 'mode' => 'delete'],
                ['table' => 'meeting_room_partners', 'column' => 'room_id', 'mode' => 'delete'],
                ['table' => 'room_remote_cache', 'column' => 'room_id', 'mode' => 'delete'],
            ],
            'agency_workers' => [
                ['table' => 'agency_worker_files', 'column' => 'worker_id', 'mode' => 'delete'],
                ['table' => 'agency_worker_checklists', 'column' => 'worker_id', 'mode' => 'delete'],
                ['table' => 'agency_timeline_events', 'column' => 'worker_id', 'mode' => 'delete'],
                ['table' => 'agency_shifts', 'column' => 'worker_id', 'mode' => 'delete'],
                ['table' => 'agency_placements', 'column' => 'worker_id', 'mode' => 'delete'],
                ['table' => 'agency_payments', 'column' => 'worker_id', 'mode' => 'delete'],
            ],
        ];
    }
}

if (!function_exists('ccrm_deleted_fk_edges')) {
    /**
     * Every FOREIGN KEY of the database that points at some table's `id`, loaded ONCE per request
     * (one information_schema read; on MariaDB a query filtered on REFERENCED_TABLE_NAME opens every
     * table, so asking per table, inside the sync transaction, was the expensive way). Not cached
     * across requests on purpose: a temp directory on shared hosting is world-writable, and a
     * forged cache would make snapshots silently skip rows.
     * `$reload` forgets the cached edges (tests that change the schema).
     *
     * @return array<string,list<array{table:string,column:string,mode:string}>> parent table => dependents
     */
    function ccrm_deleted_fk_edges(PDO $pdo, bool $reload = false): array {
        static $cache = [];
        $key = spl_object_id($pdo);
        if ($reload) unset($cache[$key]);
        if (isset($cache[$key])) return $cache[$key];
        $out = [];
        try {
            $st = $pdo->query(
                'SELECT k.REFERENCED_TABLE_NAME AS p, k.TABLE_NAME AS t, k.COLUMN_NAME AS c, r.DELETE_RULE AS d
                   FROM information_schema.KEY_COLUMN_USAGE k
                   JOIN information_schema.REFERENTIAL_CONSTRAINTS r
                     ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
                  WHERE k.TABLE_SCHEMA = DATABASE() AND r.CONSTRAINT_SCHEMA = DATABASE()
                    AND k.REFERENCED_TABLE_NAME IS NOT NULL AND k.REFERENCED_COLUMN_NAME = \'id\''
            );
            foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
                $rule = strtoupper((string)$r['d']);
                if ($rule === 'CASCADE') $out[(string)$r['p']][] = ['table' => (string)$r['t'], 'column' => (string)$r['c'], 'mode' => 'delete'];
                elseif ($rule === 'SET NULL') $out[(string)$r['p']][] = ['table' => (string)$r['t'], 'column' => (string)$r['c'], 'mode' => 'null'];
            }
        } catch (\Throwable $e) {
            error_log('[ccrm] recycle bin: foreign keys not read: ' . $e->getMessage());
        }
        return $cache[$key] = $out;
    }
}

if (!function_exists('ccrm_deleted_fk_dependents')) {
    /**
     * Tables whose FOREIGN KEY points at `$table`.`id`: ON DELETE CASCADE rows go with the record
     * ('delete'), ON DELETE SET NULL references are cleared ('null'). An error gives an empty list
     * (the explicit list still applies).
     *
     * @return list<array{table:string,column:string,mode:string}>
     */
    function ccrm_deleted_fk_dependents(PDO $pdo, string $table): array {
        return ccrm_deleted_fk_edges($pdo)[$table] ?? [];
    }
}

if (!function_exists('ccrm_deleted_dependents')) {
    /** Every dependent of a table: the live FOREIGN KEYs plus the explicit list, without duplicates. */
    function ccrm_deleted_dependents(PDO $pdo, string $table): array {
        $out = [];
        $seen = [];
        $extra = ccrm_deleted_extra_dependents()[$table] ?? [];
        foreach (array_merge(ccrm_deleted_fk_dependents($pdo, $table), $extra) as $d) {
            $key = $d['table'] . '.' . $d['column'] . '.' . $d['mode'];
            if (isset($seen[$key])) continue;
            $seen[$key] = true;
            $out[] = $d;
        }
        return $out;
    }
}

if (!function_exists('ccrm_deleted_clean_value')) {
    /** A column value that survives json_encode: invalid UTF-8 (binary data) becomes {"__b64": ...}. */
    function ccrm_deleted_clean_value($v) {
        if (is_string($v) && $v !== '' && !mb_check_encoding($v, 'UTF-8')) return ['__b64' => base64_encode($v)];
        return $v;
    }
}

if (!function_exists('ccrm_deleted_clean_rows')) {
    function ccrm_deleted_clean_rows(array $rows): array {
        foreach ($rows as $i => $row) {
            foreach ($row as $col => $v) $rows[$i][$col] = ccrm_deleted_clean_value($v);
        }
        return $rows;
    }
}

if (!function_exists('ccrm_deleted_row_json')) {
    /** One row as JSON text (binary values as {"__b64"}). */
    function ccrm_deleted_row_json(array $row): string {
        foreach ($row as $col => $v) $row[$col] = ccrm_deleted_clean_value($v);
        $j = json_encode($row, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_PARTIAL_OUTPUT_ON_ERROR);
        return $j === false ? '{}' : $j;
    }
}

if (!function_exists('ccrm_deleted_literal_size')) {
    /**
     * An upper bound of the bytes a string takes as a quoted SQL literal (what PDO sends in an
     * INSERT): every character that gets a backslash counts twice.
     */
    function ccrm_deleted_literal_size(string $s): int {
        return strlen($s) + substr_count($s, '\\') + substr_count($s, '"') + substr_count($s, "'") + substr_count($s, "\n") + substr_count($s, "\r") + substr_count($s, "\0") + substr_count($s, "\x1a");
    }
}

if (!function_exists('ccrm_deleted_packet_size')) {
    /** The server's max_allowed_packet for this connection, read once per connection (1 MB when it cannot be read). */
    function ccrm_deleted_packet_size(PDO $pdo, bool $reload = false): int {
        static $cache = [];
        $key = spl_object_id($pdo);
        if ($reload) unset($cache[$key]);
        if (isset($cache[$key])) return $cache[$key];
        $packet = 1048576;
        try {
            $v = (int)$pdo->query('SELECT @@session.max_allowed_packet')->fetchColumn();
            if ($v > 0) $packet = $v;
        } catch (\Throwable $e) {
        }
        return $cache[$key] = $packet;
    }
}

if (!function_exists('ccrm_deleted_snapshot_limit')) {
    /** The most bytes a snapshot text may have: min(4 MB, packet - 64 KB), never below 16 KB. */
    function ccrm_deleted_snapshot_limit(PDO $pdo): int {
        return max(16 * 1024, min(CCRM_DELETED_SNAPSHOT_MAX_BYTES, ccrm_deleted_packet_size($pdo) - CCRM_DELETED_SNAPSHOT_PACKET_MARGIN));
    }
}

if (!function_exists('ccrm_deleted_fits_packet')) {
    /** Whether a tombstone INSERT carrying this snapshot text stays under the server's packet limit. */
    function ccrm_deleted_fits_packet(PDO $pdo, string $text): bool {
        return ccrm_deleted_literal_size($text) + CCRM_DELETED_SNAPSHOT_PACKET_MARGIN <= ccrm_deleted_packet_size($pdo);
    }
}

if (!function_exists('ccrm_deleted_in_chunks')) {
    /** @return list<list<string>> */
    function ccrm_deleted_in_chunks(array $ids, int $size = 400): array {
        return array_chunk(array_values($ids), max(1, $size));
    }
}

if (!function_exists('ccrm_deleted_nonempty_deps')) {
    /**
     * Which of the dependents have at least one row for these ids: ONE query (UNION ALL of
     * indexed probes) instead of one per dependent table. A table that does not exist, or any
     * error, falls back to "all of them" (the streaming step then skips what is not there).
     *
     * @param list<array{table:string,column:string,mode:string}> $deps
     * @param list<string> $ids
     * @return list<array{table:string,column:string,mode:string}>
     */
    function ccrm_deleted_nonempty_deps(PDO $pdo, array $deps, array $ids): array {
        if (count($deps) < 3 || !$ids || count($ids) > 50) return $deps;
        try {
            $marks = implode(',', array_fill(0, count($ids), '?'));
            $parts = [];
            $params = [];
            foreach ($deps as $i => $d) {
                $parts[] = "(SELECT {$i} AS k FROM `{$d['table']}` WHERE `{$d['column']}` IN ({$marks}) LIMIT 1)";
                foreach ($ids as $id) $params[] = $id;
            }
            $st = $pdo->prepare(implode(' UNION ALL ', $parts));
            $st->execute($params);
            $hit = array_flip(array_map('intval', $st->fetchAll(PDO::FETCH_COLUMN)));
            return array_values(array_filter($deps, static fn($d, $i) => isset($hit[$i]), ARRAY_FILTER_USE_BOTH));
        } catch (\Throwable $e) {
            return $deps;
        }
    }
}

if (!function_exists('ccrm_deleted_stream')) {
    /**
     * Runs a SELECT without buffering the result (rows come one at a time, memory stays flat) and
     * hands each row to $each, which returns false to stop. The cursor is always closed, so the
     * connection is usable again even when $each or the fetch throws.
     */
    function ccrm_deleted_stream(PDO $pdo, string $sql, array $params, callable $each): void {
        $st = $pdo->prepare($sql, [PDO::MYSQL_ATTR_USE_BUFFERED_QUERY => false]);
        try {
            $st->execute($params);
            while (($row = $st->fetch(PDO::FETCH_ASSOC)) !== false) {
                if ($each($row) === false) break;
            }
        } finally {
            try { $st->closeCursor(); } catch (\Throwable $e) { /* nothing left to read */ }
        }
    }
}

if (!function_exists('ccrm_deleted_collect')) {
    /**
     * The dependents of one record, read now (before the DELETE), within a byte budget.
     *
     * `children` holds each row already as JSON text, so the final snapshot is a concatenation.
     * Cascades are followed level by level (children of children, bounded depth, each row expanded
     * once so cycles end). Only the top level records `nulled` references. `omitted` is true when
     * the budget (or a read error) left rows out.
     *
     * @return array{children:array<string,list<string>>,nulled:list<array>,dropped:array<string,int>,omitted:bool,bytes:int}
     */
    function ccrm_deleted_collect(PDO $pdo, string $table, string $id, int $budget): array {
        $children = [];
        $nulled = [];
        $dropped = [];
        $omitted = false;
        $bytes = 0;
        $never = ccrm_deleted_never_restored_tables();
        $perTable = max(1024, intdiv($budget, 2));
        $tableBytes = [];
        $expanded = [];            // table => [id => true]: rows whose own children were already looked up
        $level = [[$table, [$id]]]; // [table, ids] pairs of this level
        $top = true;

        for ($depth = 0; $depth < CCRM_DELETED_SNAPSHOT_MAX_DEPTH && $level && !$omitted; $depth++) {
            $next = [];
            foreach ($level as [$parentTable, $parentIds]) {
                $deps = ccrm_deleted_dependents($pdo, $parentTable);
                if (!$top) $deps = array_values(array_filter($deps, static fn($d) => $d['mode'] === 'delete'));
                if (!$deps) continue;
                foreach (ccrm_deleted_in_chunks($parentIds, 400) as $chunk) {
                    foreach (ccrm_deleted_nonempty_deps($pdo, $deps, $chunk) as $d) {
                        if ($omitted) break 3;
                        $t = $d['table'];
                        $c = $d['column'];
                        $marks = implode(',', array_fill(0, count($chunk), '?'));
                        try {
                            if ($d['mode'] === 'null') {
                                $sel = "SELECT `id` FROM `{$t}` WHERE `{$c}` IN ({$marks})";
                                $ids = [];
                                ccrm_deleted_stream($pdo, $sel, $chunk, static function ($r) use (&$ids, &$bytes, &$omitted, $budget) {
                                    $ids[] = (string)$r['id'];
                                    $bytes += strlen((string)$r['id']) + 4;
                                    if ($bytes > $budget) { $omitted = true; return false; }
                                    return true;
                                });
                                if ($ids) $nulled[] = ['table' => $t, 'column' => $c, 'parent' => (string)$parentIds[0], 'ids' => $ids];
                                continue;
                            }
                            if (in_array($t, $never, true)) {
                                $q = $pdo->prepare("SELECT COUNT(*) FROM `{$t}` WHERE `{$c}` IN ({$marks})");
                                $q->execute($chunk);
                                $n = (int)$q->fetchColumn();
                                if ($n > 0) $dropped[$t] = ($dropped[$t] ?? 0) + $n;
                                continue;
                            }
                            $newIds = [];
                            ccrm_deleted_stream($pdo, "SELECT * FROM `{$t}` WHERE `{$c}` IN ({$marks})", $chunk,
                                static function ($row) use (&$children, &$bytes, &$omitted, &$tableBytes, &$newIds, &$expanded, $t, $budget, $perTable) {
                                    $rid = isset($row['id']) ? (string)$row['id'] : null;
                                    if ($rid !== null && isset($expanded[$t][$rid])) return true; // reached through two parents
                                    $json = ccrm_deleted_row_json($row);
                                    $size = strlen($json) + 1;
                                    if ($bytes + $size > $budget || ($tableBytes[$t] ?? 0) + $size > $perTable) {
                                        $omitted = true;
                                        return false;
                                    }
                                    $bytes += $size;
                                    $tableBytes[$t] = ($tableBytes[$t] ?? 0) + $size;
                                    $children[$t][] = $json;
                                    if ($rid !== null) {
                                        $expanded[$t][$rid] = true;
                                        $newIds[] = $rid;
                                    }
                                    return true;
                                });
                            if ($newIds) $next[$t] = array_merge($next[$t] ?? [], $newIds);
                        } catch (\Throwable $e) {
                            // 42S02: a table this install does not have (a module that was never opened): nothing to keep.
                            if ((string)$e->getCode() !== '42S02') {
                                $omitted = true;
                                error_log('[ccrm] recycle bin: rows of ' . $t . '.' . $c . ' not kept: ' . $e->getMessage());
                            }
                        }
                    }
                }
            }
            if ($omitted) break;
            $top = false;
            $level = [];
            foreach ($next as $t => $ids) $level[] = [$t, $ids];
        }
        if ($level && !$omitted && $depth >= CCRM_DELETED_SNAPSHOT_MAX_DEPTH) {
            // Still rows with children of their own below the depth bound.
            foreach ($level as [$lt, $lids]) {
                if (ccrm_deleted_dependents($pdo, $lt)) { $omitted = true; break; }
            }
        }
        return ['children' => $children, 'nulled' => $nulled, 'dropped' => $dropped, 'omitted' => $omitted, 'bytes' => $bytes];
    }
}

if (!function_exists('ccrm_deleted_build_snapshot_parts')) {
    /**
     * The snapshot of one record: ['text' => the snapshot JSON, 'summary' => the small summary JSON],
     * or null when the row is not there or anything fails. Call it BEFORE the DELETE. $row is the
     * record when the caller has just read it.
     *
     * @return array{text:string,summary:string}|null
     */
    function ccrm_deleted_build_snapshot_parts(PDO $pdo, string $table, string $id, ?array $row = null): ?array {
        try {
            if ($row === null) {
                $st = $pdo->prepare("SELECT * FROM `{$table}` WHERE `id` = ? LIMIT 1");
                $st->execute([$id]);
                $row = $st->fetch(PDO::FETCH_ASSOC);
                if (!$row) return null;
            }
            $rowJson = ccrm_deleted_row_json($row);
            $limit = ccrm_deleted_snapshot_limit($pdo);
            // The collected bytes are raw; quoting adds a little, so keep a margin of ~20 %.
            $budget = max(0, (int)(($limit - strlen($rowJson) - 4096) / 1.2));
            $dep = ccrm_deleted_collect($pdo, $table, $id, $budget);

            $build = static function (bool $withChildren) use ($table, $rowJson, $dep): array {
                $kids = [];
                if ($withChildren) {
                    foreach ($dep['children'] as $t => $rows) $kids[] = json_encode((string)$t) . ':[' . implode(',', $rows) . ']';
                }
                $nulled = $withChildren ? $dep['nulled'] : [];
                $nulledCount = 0;
                foreach ($dep['nulled'] as $n) $nulledCount += count($n['ids']);
                $summary = [
                    'children' => array_map('count', $dep['children']),
                    'nulled' => $nulledCount,
                    'dropped' => (object)$dep['dropped'],
                    'children_omitted' => !$withChildren ? (bool)($dep['children'] || $dep['nulled'] || $dep['omitted']) : (bool)$dep['omitted'],
                ];
                if (!$summary['children']) $summary['children'] = (object)[];
                $sumJson = json_encode($summary, JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR);
                $nulledJson = json_encode($nulled, JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR);
                $dropJson = json_encode((object)$dep['dropped']);
                $text = '{"v":1,"summary":' . $sumJson . ',"data":{"table":' . json_encode($table) . ',"row":' . $rowJson
                    . ',"children":{' . implode(',', $kids) . '},"nulled":' . $nulledJson . ',"dropped":' . $dropJson . '}}';
                return ['text' => $text, 'summary' => (string)$sumJson];
            };
            $parts = $build(true);
            if (ccrm_deleted_literal_size($parts['text']) + CCRM_DELETED_SNAPSHOT_PACKET_MARGIN > ccrm_deleted_packet_size($pdo)
                || strlen($parts['text']) > $limit) {
                $parts = $build(false);
                if (ccrm_deleted_literal_size($parts['text']) + CCRM_DELETED_SNAPSHOT_PACKET_MARGIN > ccrm_deleted_packet_size($pdo)) return null;
            }
            return $parts;
        } catch (\Throwable $e) {
            error_log('[ccrm] recycle bin: snapshot of ' . $table . ' ' . $id . ' skipped: ' . $e->getMessage());
            return null;
        }
    }
}

if (!function_exists('ccrm_deleted_build_snapshot')) {
    /** The snapshot text of one record (see the file header), or null. Call it BEFORE the DELETE. */
    function ccrm_deleted_build_snapshot(PDO $pdo, string $table, string $id): ?string {
        $p = ccrm_deleted_build_snapshot_parts($pdo, $table, $id);
        return $p === null ? null : $p['text'];
    }
}

if (!function_exists('ccrm_deleted_summary_normalize')) {
    /** @return array{children:array<string,int>,nulled:int,dropped:array<string,int>,children_omitted:bool}|null */
    function ccrm_deleted_summary_normalize($s): ?array {
        if (!is_array($s)) return null;
        return [
            'children' => array_map('intval', (array)($s['children'] ?? [])),
            'nulled' => (int)($s['nulled'] ?? 0),
            'dropped' => array_map('intval', (array)($s['dropped'] ?? [])),
            'children_omitted' => !empty($s['children_omitted']),
        ];
    }
}

if (!function_exists('ccrm_deleted_summary_from_json')) {
    /** The summary column (small JSON) as an array. */
    function ccrm_deleted_summary_from_json(?string $json): ?array {
        if ($json === null || $json === '') return null;
        return ccrm_deleted_summary_normalize(json_decode($json, true));
    }
}

if (!function_exists('ccrm_deleted_snapshot_summary')) {
    /**
     * The summary of a stored snapshot from its first characters only (never the whole text); for a
     * tombstone written before the `summary` column existed.
     *
     * @param string|null $head LEFT(snapshot, 4000) of the row
     * @return array{children:array<string,int>,nulled:int,dropped:array<string,int>,children_omitted:bool}|null
     */
    function ccrm_deleted_snapshot_summary(?string $head): ?array {
        if ($head === null || $head === '') return null;
        $cut = strpos($head, ',"data":');
        if ($cut === false) return null;
        $obj = json_decode(substr($head, 0, $cut) . '}', true);
        return ccrm_deleted_summary_normalize(is_array($obj) ? ($obj['summary'] ?? null) : null);
    }
}

if (!function_exists('ccrm_deleted_snapshot_stash')) {
    /**
     * For a caller that removes child rows BEFORE the parent delete (tickets, item prices): take the
     * snapshots now; ccrm_deleted_snapshot() hands them out later, once, instead of reading the
     * already-emptied tables.
     */
    function ccrm_deleted_snapshot_stash(PDO $pdo, string $table, array $ids): void {
        foreach ($ids as $id) {
            $snap = ccrm_deleted_snapshot($pdo, $table, (string)$id);
            if ($snap !== null) $GLOBALS['ccrm_deleted_stash'][$table][(string)$id] = $snap;
        }
    }
    function ccrm_deleted_stash_take(string $table, string $id): ?array {
        $snap = $GLOBALS['ccrm_deleted_stash'][$table][$id] ?? null;
        if ($snap === null) return null;
        unset($GLOBALS['ccrm_deleted_stash'][$table][$id]);
        return $snap;
    }
}
