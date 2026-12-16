<?php
/**
 * Recycle bin, write side: the snapshot a tombstone keeps of a record that is about to be deleted.
 *
 * Snapshot text (stored in `deleted_records`.`snapshot`):
 *
 *   {"v":1,"summary":{...},"data":{"table":"leads","row":{...},"children":{"timeline_events":[...]},
 *    "nulled":[{"table":"tasks","column":"related_lead_id","ids":["t1"]}],"dropped":{"mcp_keys":2}}}
 *
 * - `row`       the record itself, every column (a users row keeps its password hash: it is needed to
 *               restore the account, and nothing ever returns a snapshot through an API or a log).
 * - `children`  rows the DELETE removes with it: database cascades (read live from the FOREIGN KEYs)
 *               plus the explicit child deletes of the delete code (ccrm_deleted_extra_dependents()).
 * - `nulled`    ids of rows whose reference the DELETE sets NULL (tasks.related_lead_id, employees.user_id,
 *               the link a project's tasks keep); restoring re-links the ones that are still NULL.
 * - `dropped`   rows the delete removes that are deliberately NOT kept, with their count: secrets that
 *               must not come back on their own (remembered logins, API keys, OAuth grants) and rows
 *               whose files were removed from the disk (task files, agency worker files).
 * - `summary`   small, at the front of the text, so the list screen can show counts without parsing
 *               megabytes (ccrm_deleted_snapshot_summary()).
 *
 * A snapshot over ~4 MB is stored without `children` and flagged (`children_omitted`).
 *
 * Fail-soft like the tombstone itself: any error returns null, the delete goes on.
 */

if (!defined('CCRM_DELETED_SNAPSHOT_MAX_BYTES')) {
    define('CCRM_DELETED_SNAPSHOT_MAX_BYTES', 4 * 1024 * 1024);
}

if (!function_exists('ccrm_deleted_never_restored_tables')) {
    /** Child tables whose rows are counted but not kept: secrets, and rows whose files are gone. */
    function ccrm_deleted_never_restored_tables(): array {
        return ['user_remember_tokens', 'mcp_keys', 'oauth_grants', 'oauth_tokens', 'oauth_codes', 'task_files', 'agency_worker_files'];
    }
}

if (!function_exists('ccrm_deleted_extra_dependents')) {
    /**
     * Rows a delete takes with it that no FOREIGN KEY covers: the explicit child deletes in the
     * delete code (record_delete_*_lib.php, sync.php) and the unlinking UPDATEs.
     * mode: 'delete' (removed with the record) or 'null' (reference set NULL).
     * `via` makes it a second level: rows of `table` whose `column` points at the `via` child rows.
     *
     * @return array<string,list<array{table:string,column:string,mode:string,via?:string}>>
     */
    function ccrm_deleted_extra_dependents(): array {
        return [
            'tasks' => [
                ['table' => 'task_activities', 'column' => 'task_id', 'mode' => 'delete'],
                ['table' => 'task_files', 'column' => 'task_id', 'mode' => 'delete'],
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
                ['table' => 'room_reservation_attendees', 'column' => 'reservation_id', 'mode' => 'delete', 'via' => 'room_reservations'],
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

if (!function_exists('ccrm_deleted_fk_dependents')) {
    /**
     * Tables whose FOREIGN KEY points at `$table`.`id`, from the live database: ON DELETE CASCADE
     * rows go with the record ('delete'), ON DELETE SET NULL references are cleared ('null').
     * Cached per request; an error gives an empty list (the explicit list still applies).
     *
     * @return list<array{table:string,column:string,mode:string}>
     */
    function ccrm_deleted_fk_dependents(PDO $pdo, string $table): array {
        static $cache = [];
        if (isset($cache[$table])) return $cache[$table];
        $out = [];
        try {
            $st = $pdo->prepare(
                'SELECT k.TABLE_NAME AS t, k.COLUMN_NAME AS c, r.DELETE_RULE AS d
                   FROM information_schema.KEY_COLUMN_USAGE k
                   JOIN information_schema.REFERENTIAL_CONSTRAINTS r
                     ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
                  WHERE k.TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME = ? AND k.REFERENCED_COLUMN_NAME = \'id\''
            );
            $st->execute([$table]);
            foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
                $rule = strtoupper((string)$r['d']);
                if ($rule === 'CASCADE') $out[] = ['table' => (string)$r['t'], 'column' => (string)$r['c'], 'mode' => 'delete'];
                elseif ($rule === 'SET NULL') $out[] = ['table' => (string)$r['t'], 'column' => (string)$r['c'], 'mode' => 'null'];
            }
        } catch (\Throwable $e) {
            error_log('[ccrm] recycle bin: foreign keys of ' . $table . ' not read: ' . $e->getMessage());
        }
        return $cache[$table] = $out;
    }
}

if (!function_exists('ccrm_deleted_dependents')) {
    /** Every dependent of a table: the live FOREIGN KEYs plus the explicit list, without duplicates. */
    function ccrm_deleted_dependents(PDO $pdo, string $table): array {
        $out = [];
        $seen = [];
        $extra = ccrm_deleted_extra_dependents()[$table] ?? [];
        foreach (array_merge(ccrm_deleted_fk_dependents($pdo, $table), $extra) as $d) {
            $key = $d['table'] . '.' . $d['column'] . '.' . $d['mode'] . '.' . ($d['via'] ?? '');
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

if (!function_exists('ccrm_deleted_collect')) {
    /**
     * The dependents of one record, read now (before the DELETE).
     *
     * @return array{children:array<string,list<array>>,nulled:list<array>,dropped:array<string,int>}
     */
    function ccrm_deleted_collect(PDO $pdo, string $table, string $id): array {
        $children = [];
        $nulled = [];
        $dropped = [];
        $never = ccrm_deleted_never_restored_tables();
        $deps = ccrm_deleted_dependents($pdo, $table);
        // First level before second level (`via`), so the parent rows are known.
        usort($deps, static fn($a, $b) => (isset($a['via']) ? 1 : 0) <=> (isset($b['via']) ? 1 : 0));
        foreach ($deps as $d) {
            try {
                $t = $d['table'];
                $c = $d['column'];
                if ($d['mode'] === 'null') {
                    $st = $pdo->prepare("SELECT `id` FROM `{$t}` WHERE `{$c}` = ?");
                    $st->execute([$id]);
                    $ids = array_map('strval', $st->fetchAll(PDO::FETCH_COLUMN));
                    if ($ids) $nulled[] = ['table' => $t, 'column' => $c, 'ids' => $ids];
                    continue;
                }
                if (isset($d['via'])) {
                    $parentIds = array_map(static fn($r) => (string)($r['id'] ?? ''), $children[$d['via']] ?? []);
                    $parentIds = array_values(array_filter($parentIds, static fn($v) => $v !== ''));
                    if (!$parentIds) continue;
                    $marks = implode(',', array_fill(0, count($parentIds), '?'));
                    $st = $pdo->prepare("SELECT * FROM `{$t}` WHERE `{$c}` IN ({$marks})");
                    $st->execute($parentIds);
                } else {
                    $st = $pdo->prepare("SELECT * FROM `{$t}` WHERE `{$c}` = ?");
                    $st->execute([$id]);
                }
                $rows = $st->fetchAll(PDO::FETCH_ASSOC);
                if (!$rows) continue;
                if (in_array($t, $never, true)) {
                    $dropped[$t] = ($dropped[$t] ?? 0) + count($rows);
                    continue;
                }
                $children[$t] = array_merge($children[$t] ?? [], ccrm_deleted_clean_rows($rows));
            } catch (\Throwable $e) {
                // A table this install does not have (a module that was never opened): nothing to keep.
            }
        }
        return ['children' => $children, 'nulled' => $nulled, 'dropped' => $dropped];
    }
}

if (!function_exists('ccrm_deleted_build_snapshot')) {
    /**
     * The snapshot text of one record (see the file header), or null when the row is not there or
     * anything fails. Call it BEFORE the DELETE.
     */
    function ccrm_deleted_build_snapshot(PDO $pdo, string $table, string $id): ?string {
        try {
            $st = $pdo->prepare("SELECT * FROM `{$table}` WHERE `id` = ? LIMIT 1");
            $st->execute([$id]);
            $row = $st->fetch(PDO::FETCH_ASSOC);
            if (!$row) return null;
            $row = ccrm_deleted_clean_rows([$row])[0];
            $dep = ccrm_deleted_collect($pdo, $table, $id);
            $build = static function (bool $withChildren) use ($table, $row, $dep): ?string {
                $children = $withChildren ? $dep['children'] : [];
                $nulled = $withChildren ? $dep['nulled'] : [];
                $summary = [
                    'children' => array_map('count', $dep['children']),
                    'nulled' => array_sum(array_map(static fn($n) => count($n['ids']), $dep['nulled'])),
                    'dropped' => $dep['dropped'],
                    'children_omitted' => !$withChildren && ($dep['children'] || $dep['nulled']),
                ];
                $data = ['table' => $table, 'row' => $row, 'children' => (object)$children, 'nulled' => $nulled, 'dropped' => (object)$dep['dropped']];
                $dataJson = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_PARTIAL_OUTPUT_ON_ERROR);
                $sumJson = json_encode($summary, JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR);
                if ($dataJson === false || $sumJson === false) return null;
                return '{"v":1,"summary":' . $sumJson . ',"data":' . $dataJson . '}';
            };
            $text = $build(true);
            if ($text !== null && strlen($text) > CCRM_DELETED_SNAPSHOT_MAX_BYTES) $text = $build(false);
            return $text;
        } catch (\Throwable $e) {
            error_log('[ccrm] recycle bin: snapshot of ' . $table . ' ' . $id . ' skipped: ' . $e->getMessage());
            return null;
        }
    }
}

if (!function_exists('ccrm_deleted_snapshot_summary')) {
    /**
     * The summary of a stored snapshot from its first characters only (never the whole text).
     *
     * @param string|null $head LEFT(snapshot, 4000) of the row
     * @return array{children:array<string,int>,nulled:int,dropped:array<string,int>,children_omitted:bool}|null
     */
    function ccrm_deleted_snapshot_summary(?string $head): ?array {
        if ($head === null || $head === '') return null;
        $cut = strpos($head, ',"data":');
        if ($cut === false) return null;
        $obj = json_decode(substr($head, 0, $cut) . '}', true);
        $s = is_array($obj) ? ($obj['summary'] ?? null) : null;
        if (!is_array($s)) return null;
        return [
            'children' => array_map('intval', (array)($s['children'] ?? [])),
            'nulled' => (int)($s['nulled'] ?? 0),
            'dropped' => array_map('intval', (array)($s['dropped'] ?? [])),
            'children_omitted' => !empty($s['children_omitted']),
        ];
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
