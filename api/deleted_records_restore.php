<?php
/**
 * Recycle bin, read and restore side (docs/SYNC-SAFETY.md, phase 2).
 *
 *   ccrm_restore_deleted()          put one deleted record back (with the rows its delete took with it)
 *   ccrm_restore_deleted_batch()    put back everything one request deleted
 *   ccrm_deleted_admin_list()       the list the Settings screen shows (grouped by batch, no snapshot contents)
 *   ccrm_deleted_admin_batch_items()  the records of one batch
 *   ccrm_prune_deleted_records()    snapshots older than 30 days are dropped (the tombstone stays)
 *
 * Snapshots are written by api/deleted_records_snapshot.php. Nothing here ever returns a snapshot or
 * any of its columns: results carry labels, ids and counts only.
 *
 * Restoring is one transaction. A record whose id exists again is refused (nothing changes); a child
 * row whose own id exists is skipped; columns added or dropped since the delete are tolerated (the
 * intersection of the snapshot's keys and the table's columns is inserted); the tombstone is marked
 * restored, never deleted. `updated_at` is set to now, so a stale tab that omits the record cannot
 * delete it again (its delete only applies to rows not updated after its copy) and the data version
 * changes, which makes open tabs pull the record back.
 */

require_once __DIR__ . '/deleted_records.php';

if (!defined('CCRM_DELETED_RETENTION_DAYS')) {
    define('CCRM_DELETED_RETENTION_DAYS', 30);
}

if (!function_exists('ccrm_deleted_table_columns')) {
    /** Insertable columns of a table (generated ones excluded) with nullability; cached per request. */
    function ccrm_deleted_table_columns(PDO $pdo, string $table): array {
        static $cache = [];
        if (isset($cache[$table])) return $cache[$table];
        $st = $pdo->prepare('SELECT COLUMN_NAME AS c, IS_NULLABLE AS n, EXTRA AS e FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?');
        $st->execute([$table]);
        $cols = [];
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
            if (stripos((string)$r['e'], 'GENERATED') !== false) continue;
            $cols[(string)$r['c']] = ['nullable' => $r['n'] === 'YES'];
        }
        return $cache[$table] = $cols;
    }
}

if (!function_exists('ccrm_deleted_table_fks')) {
    /** Columns of a table that reference another table: column => [table, column]; cached per request. */
    function ccrm_deleted_table_fks(PDO $pdo, string $table): array {
        static $cache = [];
        if (isset($cache[$table])) return $cache[$table];
        $out = [];
        try {
            $st = $pdo->prepare('SELECT COLUMN_NAME AS c, REFERENCED_TABLE_NAME AS rt, REFERENCED_COLUMN_NAME AS rc FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL');
            $st->execute([$table]);
            foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) $out[(string)$r['c']] = [(string)$r['rt'], (string)$r['rc']];
        } catch (\Throwable $e) {
        }
        return $cache[$table] = $out;
    }
}

if (!function_exists('ccrm_deleted_decode_value')) {
    function ccrm_deleted_decode_value($v) {
        if (is_array($v) && isset($v['__b64']) && count($v) === 1) return base64_decode((string)$v['__b64'], true);
        if (is_array($v) || is_object($v)) return json_encode($v, JSON_UNESCAPED_UNICODE);
        return $v;
    }
}

if (!function_exists('ccrm_deleted_insert_row')) {
    /**
     * Insert one snapshot row. $ignore skips a row that already exists (children). A reference to a
     * row that is gone is cleared when the column allows NULL; otherwise the insert fails and the
     * caller reports "parent_missing". Returns the number of rows written (0 or 1).
     */
    function ccrm_deleted_insert_row(PDO $pdo, string $table, array $row, bool $ignore, int &$cleared): int {
        $cols = ccrm_deleted_table_columns($pdo, $table);
        $fks = ccrm_deleted_table_fks($pdo, $table);
        $names = [];
        $marks = [];
        $vals = [];
        foreach ($row as $col => $v) {
            if (!isset($cols[$col]) || $col === 'updated_at') continue;
            $v = ccrm_deleted_decode_value($v);
            if ($v !== null && isset($fks[$col])) {
                [$rt, $rc] = $fks[$col];
                $chk = $pdo->prepare("SELECT 1 FROM `{$rt}` WHERE `{$rc}` = ? LIMIT 1");
                $chk->execute([$v]);
                if ($chk->fetchColumn() === false && $cols[$col]['nullable']) {
                    $v = null;
                    $cleared++;
                }
            }
            $names[] = '`' . $col . '`';
            $marks[] = '?';
            $vals[] = $v;
        }
        if (isset($cols['updated_at'])) {
            $names[] = '`updated_at`';
            $marks[] = 'NOW(3)';
        }
        if (!$names) return 0;
        $sql = 'INSERT ' . ($ignore ? 'IGNORE ' : '') . "INTO `{$table}` (" . implode(',', $names) . ') VALUES (' . implode(',', $marks) . ')';
        $pdo->prepare($sql)->execute($vals);
        return 1;
    }
}

if (!function_exists('ccrm_deleted_restore_result')) {
    function ccrm_deleted_restore_result(bool $ok, string $code, string $message, array $extra = []): array {
        return ['ok' => $ok, 'code' => $code, 'message' => $message] + $extra;
    }
}

if (!function_exists('ccrm_deleted_restore_one')) {
    /**
     * Restores one tombstone inside the caller's transaction (savepoint-protected: on a refusal nothing
     * of this record stays). Returns ['ok'=>true,'item'=>[..],'nulled'=>[..]] or ['ok'=>false,'code','message'].
     */
    function ccrm_deleted_restore_one(PDO $pdo, int $tombId): array {
        $st = $pdo->prepare('SELECT `id`, `entity`, `entity_id`, `label`, UNIX_TIMESTAMP(`deleted_at`) AS ts, `restored_at`, `snapshot` FROM `deleted_records` WHERE `id` = ? FOR UPDATE');
        $st->execute([$tombId]);
        $t = $st->fetch(PDO::FETCH_ASSOC);
        if (!$t) return ccrm_deleted_restore_result(false, 'no_snapshot', 'This deleted record is not known.');
        $brief = ['id' => (int)$t['id'], 'entity' => (string)$t['entity'], 'entity_id' => (string)$t['entity_id'], 'label' => $t['label']];
        $fail = static fn(string $code, string $msg) => ccrm_deleted_restore_result(false, $code, $msg) + $brief;
        if ($t['restored_at'] !== null) return $fail('already_restored', 'Already restored.');
        if ($t['snapshot'] === null || $t['snapshot'] === '') {
            $old = (int)$t['ts'] < time() - CCRM_DELETED_RETENTION_DAYS * 86400;
            return $fail($old ? 'pruned' : 'no_snapshot', $old ? 'The snapshot was removed after ' . CCRM_DELETED_RETENTION_DAYS . ' days.' : 'This record was deleted without a snapshot.');
        }
        $obj = json_decode((string)$t['snapshot'], true);
        $data = is_array($obj) ? ($obj['data'] ?? null) : null;
        $table = is_array($data) ? (string)($data['table'] ?? '') : '';
        if ($table === '' || $table !== $t['entity'] || !isset(ccrm_deleted_entities()[$table]) || !is_array($data['row'] ?? null)) {
            return $fail('no_snapshot', 'The snapshot cannot be read.');
        }
        if (!ccrm_table_exists($pdo, $table)) return $fail('no_snapshot', 'The table no longer exists.');
        $exists = $pdo->prepare("SELECT 1 FROM `{$table}` WHERE `id` = ? LIMIT 1");
        $exists->execute([$t['entity_id']]);
        if ($exists->fetchColumn() !== false) return $fail('exists', 'A record with this id exists again.');

        $sp = 'ccrm_rb_' . (int)$t['id'];
        $pdo->exec("SAVEPOINT {$sp}");
        $counts = [];
        $cleared = 0;
        try {
            ccrm_deleted_insert_row($pdo, $table, $data['row'], false, $cleared);
            foreach ((array)($data['children'] ?? []) as $childTable => $rows) {
                if (!is_array($rows) || !ccrm_table_exists($pdo, (string)$childTable)) continue;
                $n = 0;
                foreach ($rows as $r) {
                    if (is_array($r)) $n += ccrm_deleted_insert_row($pdo, (string)$childTable, $r, true, $cleared);
                }
                if ($n > 0) $counts[(string)$childTable] = $n;
            }
        } catch (\PDOException $e) {
            $pdo->exec("ROLLBACK TO SAVEPOINT {$sp}");
            $driver = (int)($e->errorInfo[1] ?? 0);
            if ($driver === 1452 || $driver === 1451) return $fail('parent_missing', 'A record this one depends on is gone.');
            if ($driver === 1062) return $fail('exists', 'A record with the same unique value exists.');
            error_log('[ccrm] recycle bin: restore of ' . $table . ' ' . $t['entity_id'] . ' failed: ' . $e->getMessage());
            return $fail('error', 'The record could not be restored.');
        }
        return [
            'ok' => true,
            'item' => $brief + ['children' => $counts, 'cleared_references' => $cleared],
            'nulled' => array_map(static fn($n) => $n + ['parent' => (string)$t['entity_id']], array_values(array_filter((array)($data['nulled'] ?? []), 'is_array'))),
        ];
    }
}

if (!function_exists('ccrm_restore_deleted_many')) {
    /**
     * Restores several tombstones in ONE transaction, in the order they were deleted. A record that
     * is refused is skipped (nothing of it stays), the rest is restored. After all rows are back the
     * "set NULL" references are re-linked (a task whose client came back gets its link again), only
     * where they are still NULL.
     *
     * @param int[] $tombIds
     * @param array|null $actingUser session user (id, email, name)
     * @return array{ok:bool,code:string,message:string,restored:array,skipped:array}
     */
    function ccrm_restore_deleted_many(PDO $pdo, array $tombIds, ?array $actingUser, string $auditNote = ''): array {
        $tombIds = array_values(array_unique(array_map('intval', $tombIds)));
        sort($tombIds);
        $restored = [];
        $skipped = [];
        $relink = [];
        $owns = !$pdo->inTransaction();
        try {
            if ($owns) $pdo->beginTransaction();
            foreach ($tombIds as $tid) {
                $r = ccrm_deleted_restore_one($pdo, $tid);
                if ($r['ok']) {
                    $restored[] = $r['item'];
                    foreach ($r['nulled'] as $n) $relink[] = $n;
                    continue;
                }
                $skipped[] = ['id' => $r['id'] ?? $tid, 'entity' => $r['entity'] ?? null, 'entity_id' => $r['entity_id'] ?? null, 'label' => $r['label'] ?? null, 'code' => $r['code'], 'message' => $r['message']];
            }
            if ($restored) {
                $by = $actingUser && isset($actingUser['id']) ? mb_substr((string)$actingUser['id'], 0, 191) : null;
                $mark = $pdo->prepare('UPDATE `deleted_records` SET `restored_at` = NOW(3), `restored_by_id` = ? WHERE `id` = ? AND `restored_at` IS NULL');
                foreach ($restored as $item) $mark->execute([$by, $item['id']]);
                foreach ($relink as $n) {
                    $t = (string)($n['table'] ?? '');
                    $c = (string)($n['column'] ?? '');
                    $ids = array_values(array_filter(array_map('strval', (array)($n['ids'] ?? [])), static fn($v) => $v !== ''));
                    if ($t === '' || $c === '' || !$ids || !ccrm_table_exists($pdo, $t)) continue;
                    $marks = implode(',', array_fill(0, count($ids), '?'));
                    $pdo->prepare("UPDATE `{$t}` SET `{$c}` = ? WHERE `id` IN ({$marks}) AND `{$c}` IS NULL")->execute(array_merge([(string)$n['parent']], $ids));
                }
                // The version every open tab polls: system_settings is part of it, so tables the checksum does not
                // list (rooms, weekly plan, agency) are pulled again too.
                $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('DELETED_RECORDS_RESTORED_AT', ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)")
                    ->execute([gmdate('c') . ' ' . bin2hex(random_bytes(4))]);
            }
            if ($owns) $pdo->commit();
        } catch (\Throwable $e) {
            if ($owns && $pdo->inTransaction()) $pdo->rollBack();
            error_log('[ccrm] recycle bin: restore aborted: ' . $e->getMessage());
            return ['ok' => false, 'code' => 'error', 'message' => 'The restore failed; nothing was changed.', 'restored' => [], 'skipped' => $skipped];
        }
        if ($restored) {
            $names = [];
            foreach (array_slice($restored, 0, 10) as $it) $names[] = $it['entity'] . ':' . $it['entity_id'];
            if (function_exists('ccrm_audit_log')) ccrm_audit_log($pdo, $actingUser, 'deleted_records.restore', mb_substr($auditNote . count($restored) . ' restored (' . implode(', ', $names) . (count($restored) > 10 ? ', ...' : '') . ')', 0, 2000));
        }
        return ['ok' => true, 'code' => 'ok', 'message' => '', 'restored' => $restored, 'skipped' => $skipped];
    }
}

if (!function_exists('ccrm_restore_deleted')) {
    /** Restores one tombstone. Same result shape as ccrm_restore_deleted_many(), with 'code' of the refusal. */
    function ccrm_restore_deleted(PDO $pdo, int $tombstoneId, ?array $actingUser): array {
        $r = ccrm_restore_deleted_many($pdo, [$tombstoneId], $actingUser);
        if ($r['ok'] && !$r['restored'] && $r['skipped']) {
            return ['ok' => false, 'code' => $r['skipped'][0]['code'], 'message' => $r['skipped'][0]['message'], 'restored' => [], 'skipped' => $r['skipped']];
        }
        return $r;
    }
}

if (!function_exists('ccrm_restore_deleted_batch')) {
    /**
     * Restores everything one request deleted. $allowEntity (optional) decides per entity, so a caller
     * can leave out what its user may not restore (those rows stay untouched and are not reported).
     */
    function ccrm_restore_deleted_batch(PDO $pdo, string $batchId, ?array $actingUser, ?callable $allowEntity = null): array {
        $st = $pdo->prepare('SELECT `id`, `entity` FROM `deleted_records` WHERE `batch_id` = ? AND `restored_at` IS NULL ORDER BY `id`');
        $st->execute([$batchId]);
        $ids = [];
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
            if ($allowEntity === null || $allowEntity((string)$r['entity'])) $ids[] = (int)$r['id'];
        }
        return ccrm_restore_deleted_many($pdo, $ids, $actingUser, 'batch ' . $batchId . ': ');
    }
}

if (!function_exists('ccrm_prune_deleted_records')) {
    /**
     * Drops the snapshot of tombstones older than the retention (the tombstone row stays: MCP reads it).
     * Runs from the cron, never from the poll and never as a migration. Returns the rows pruned.
     */
    function ccrm_prune_deleted_records(PDO $pdo, int $maxRows = 5000): int {
        try {
            if (!ccrm_column_exists($pdo, 'deleted_records', 'snapshot')) return 0;
            $n = $pdo->exec('UPDATE `deleted_records` SET `snapshot` = NULL WHERE `snapshot` IS NOT NULL AND `deleted_at` < (NOW() - INTERVAL ' . (int)CCRM_DELETED_RETENTION_DAYS . ' DAY) LIMIT ' . (int)$maxRows);
            return (int)$n;
        } catch (\Throwable $e) {
            error_log('[ccrm] recycle bin: prune skipped: ' . $e->getMessage());
            return 0;
        }
    }
}

if (!function_exists('ccrm_deleted_iso')) {
    function ccrm_deleted_iso($epoch): ?string {
        return $epoch === null ? null : gmdate('Y-m-d\TH:i:s', (int)$epoch) . '.' . sprintf('%03d', (int)round(((float)$epoch - floor((float)$epoch)) * 1000)) . 'Z';
    }
}

if (!function_exists('ccrm_deleted_people')) {
    /** id => name for the given user ids (users that no longer exist are absent). */
    function ccrm_deleted_people(PDO $pdo, array $ids): array {
        $ids = array_values(array_unique(array_filter(array_map('strval', $ids), static fn($v) => $v !== '')));
        if (!$ids) return [];
        $st = $pdo->prepare('SELECT `id`, `name` FROM `users` WHERE `id` IN (' . implode(',', array_fill(0, count($ids), '?')) . ')');
        $st->execute($ids);
        return $st->fetchAll(PDO::FETCH_KEY_PAIR);
    }
}

if (!function_exists('ccrm_deleted_admin_item')) {
    /** One tombstone row as the Settings list shows it: a safe summary, never the snapshot. */
    function ccrm_deleted_admin_item(array $r, array $people): array {
        $sum = ccrm_deleted_snapshot_summary($r['head'] ?? null);
        $restored = $r['restored_at__ts'] !== null;
        $has = (int)$r['has_snapshot'] === 1 && $sum !== null;
        $reason = $restored ? 'restored' : ($has ? null : ((int)$r['deleted_at__ts'] < time() - CCRM_DELETED_RETENTION_DAYS * 86400 ? 'pruned' : 'no_snapshot'));
        $person = static function ($id, $label) use ($people) {
            if ($id !== null && $id !== '' && isset($people[$id])) return ['id' => (string)$id, 'name' => (string)$people[$id]];
            if ($label !== null && $label !== '') return ['id' => ($id !== null && $id !== '') ? (string)$id : null, 'name' => (string)$label];
            return null;
        };
        return [
            'id' => (int)$r['id'],
            'entity' => (string)$r['entity'],
            'entity_id' => (string)$r['entity_id'],
            'label' => $r['label'],
            'deleted_at' => ccrm_deleted_iso($r['deleted_at__ts']),
            'by' => $person($r['deleted_by_id'], $r['deleted_by']),
            'restored_at' => $restored ? ccrm_deleted_iso($r['restored_at__ts']) : null,
            'restored_by' => $restored ? $person($r['restored_by_id'], null) : null,
            'children' => $sum ? $sum['children'] : (object)[],
            'children_omitted' => $sum ? $sum['children_omitted'] : false,
            'restorable' => $reason === null,
            'reason' => $reason,
        ];
    }
}

if (!function_exists('ccrm_deleted_admin_select')) {
    function ccrm_deleted_admin_select(): string {
        return 'SELECT `id`, `entity`, `entity_id`, `label`, `deleted_by`, `deleted_by_id`, `batch_id`, `restored_by_id`, '
            . 'UNIX_TIMESTAMP(`deleted_at`) AS deleted_at__ts, UNIX_TIMESTAMP(`restored_at`) AS restored_at__ts, '
            . '(`snapshot` IS NOT NULL) AS has_snapshot, LEFT(`snapshot`, 4000) AS head FROM `deleted_records`';
    }
}

if (!function_exists('ccrm_deleted_admin_filters')) {
    /** @return array{0:string[],1:array} WHERE parts and params from the list query ($q) and the caller's entity limits. */
    function ccrm_deleted_admin_filters(array $q, array $hiddenEntities): array {
        $where = ['1=1'];
        $params = [];
        $text = trim((string)($q['q'] ?? ''));
        if ($text !== '') {
            $like = '%' . addcslashes($text, '%_\\') . '%';
            $where[] = "(`label` LIKE ? ESCAPE '\\\\' OR `entity_id` LIKE ? ESCAPE '\\\\')";
            array_push($params, $like, $like);
        }
        $entity = trim((string)($q['entity'] ?? ''));
        if ($entity !== '') { $where[] = '`entity` = ?'; $params[] = $entity; }
        $by = trim((string)($q['by'] ?? ''));
        if ($by !== '') { $where[] = '`deleted_by_id` = ?'; $params[] = $by; }
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)($q['from'] ?? ''))) { $where[] = '`deleted_at` >= ?'; $params[] = $q['from'] . ' 00:00:00'; }
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)($q['to'] ?? ''))) { $where[] = '`deleted_at` <= ?'; $params[] = $q['to'] . ' 23:59:59.999'; }
        if (empty($q['include_restored']) || $q['include_restored'] === '0') $where[] = '`restored_at` IS NULL';
        if ($hiddenEntities) {
            $where[] = '`entity` NOT IN (' . implode(',', array_fill(0, count($hiddenEntities), '?')) . ')';
            foreach ($hiddenEntities as $h) $params[] = $h;
        }
        return [$where, $params];
    }
}

if (!function_exists('ccrm_deleted_admin_list')) {
    /**
     * The groups of the Settings list: one per batch, a row without a batch is a group of its own.
     *
     * @param string[] $hiddenEntities entities the caller may not see
     */
    function ccrm_deleted_admin_list(PDO $pdo, array $q, array $hiddenEntities = []): array {
        $page = max(1, (int)($q['page'] ?? 1));
        $per = min(100, max(1, (int)($q['per_page'] ?? 30)));
        [$where, $params] = ccrm_deleted_admin_filters($q, $hiddenEntities);
        $w = implode(' AND ', $where);
        $key = "COALESCE(`batch_id`, CONCAT('single-', `id`))";

        $tot = $pdo->prepare("SELECT COUNT(DISTINCT {$key}) FROM `deleted_records` WHERE {$w}");
        $tot->execute($params);
        $total = (int)$tot->fetchColumn();

        $gs = $pdo->prepare(
            "SELECT {$key} AS gkey, MAX(`batch_id`) AS batch_id, COUNT(*) AS cnt, SUM(`restored_at` IS NOT NULL) AS restored_cnt,
                    SUM(`snapshot` IS NOT NULL AND `restored_at` IS NULL) AS restorable_cnt, MAX(`id`) AS last_id
               FROM `deleted_records` WHERE {$w} GROUP BY gkey ORDER BY last_id DESC LIMIT {$per} OFFSET " . (($page - 1) * $per)
        );
        $gs->execute($params);
        $groups = $gs->fetchAll(PDO::FETCH_ASSOC);

        $all = [];
        $itemsByGroup = [];
        foreach ($groups as $g) {
            $isBatch = $g['batch_id'] !== null;
            $it = $pdo->prepare(ccrm_deleted_admin_select() . ' WHERE ' . $w . ($isBatch ? ' AND `batch_id` = ?' : ' AND `id` = ?') . ' ORDER BY `id` LIMIT 25');
            $it->execute(array_merge($params, [$isBatch ? $g['batch_id'] : (int)substr((string)$g['gkey'], 7)]));
            $rows = $it->fetchAll(PDO::FETCH_ASSOC);
            $itemsByGroup[$g['gkey']] = $rows;
            foreach ($rows as $r) { $all[] = $r['deleted_by_id']; $all[] = $r['restored_by_id']; }
        }
        $people = ccrm_deleted_people($pdo, $all);

        $out = [];
        foreach ($groups as $g) {
            $rows = $itemsByGroup[$g['gkey']] ?? [];
            $items = array_map(static fn($r) => ccrm_deleted_admin_item($r, $people), $rows);
            $ent = [];
            if ($g['batch_id'] !== null) {
                $es = $pdo->prepare("SELECT `entity`, COUNT(*) AS n FROM `deleted_records` WHERE {$w} AND `batch_id` = ? GROUP BY `entity`");
                $es->execute(array_merge($params, [$g['batch_id']]));
                foreach ($es->fetchAll(PDO::FETCH_ASSOC) as $e) $ent[$e['entity']] = (int)$e['n'];
                $time = $pdo->prepare('SELECT UNIX_TIMESTAMP(MIN(`deleted_at`)) FROM `deleted_records` WHERE `batch_id` = ?');
                $time->execute([$g['batch_id']]);
                $at = $time->fetchColumn();
            } else {
                $at = $rows ? $rows[0]['deleted_at__ts'] : null;
                if ($rows) $ent[$rows[0]['entity']] = 1;
            }
            $out[] = [
                'batch_id' => $g['batch_id'],
                'count' => (int)$g['cnt'],
                'restorable_count' => (int)$g['restorable_cnt'],
                'restored_count' => (int)$g['restored_cnt'],
                'deleted_at' => ccrm_deleted_iso($at),
                'by' => $items ? $items[0]['by'] : null,
                'entities' => (object)$ent,
                'items' => $items,
                'items_more' => (int)$g['cnt'] > count($items),
            ];
        }

        $ents = $pdo->query('SELECT DISTINCT `entity` FROM `deleted_records` ORDER BY `entity`')->fetchAll(PDO::FETCH_COLUMN);
        $ents = array_values(array_filter($ents, static fn($e) => !in_array($e, $hiddenEntities, true)));
        $pids = $pdo->query('SELECT DISTINCT `deleted_by_id` FROM `deleted_records` WHERE `deleted_by_id` IS NOT NULL')->fetchAll(PDO::FETCH_COLUMN);
        $names = ccrm_deleted_people($pdo, $pids);
        $people = [];
        foreach ($pids as $pid) $people[] = ['id' => (string)$pid, 'name' => (string)($names[$pid] ?? $pid)];

        return ['page' => $page, 'per_page' => $per, 'total_groups' => $total, 'entities' => $ents, 'people' => $people, 'groups' => $out];
    }
}

if (!function_exists('ccrm_deleted_admin_batch_items')) {
    /** The records of one batch, a page at a time. */
    function ccrm_deleted_admin_batch_items(PDO $pdo, string $batchId, array $q, array $hiddenEntities = []): array {
        $page = max(1, (int)($q['page'] ?? 1));
        $per = min(200, max(1, (int)($q['per_page'] ?? 50)));
        [$where, $params] = ccrm_deleted_admin_filters($q, $hiddenEntities);
        $where[] = '`batch_id` = ?';
        $params[] = $batchId;
        $w = implode(' AND ', $where);
        $c = $pdo->prepare("SELECT COUNT(*) FROM `deleted_records` WHERE {$w}");
        $c->execute($params);
        $st = $pdo->prepare(ccrm_deleted_admin_select() . " WHERE {$w} ORDER BY `id` LIMIT {$per} OFFSET " . (($page - 1) * $per));
        $st->execute($params);
        $rows = $st->fetchAll(PDO::FETCH_ASSOC);
        $ids = [];
        foreach ($rows as $r) { $ids[] = $r['deleted_by_id']; $ids[] = $r['restored_by_id']; }
        $people = ccrm_deleted_people($pdo, $ids);
        return ['batch_id' => $batchId, 'count' => (int)$c->fetchColumn(), 'page' => $page, 'per_page' => $per,
            'items' => array_map(static fn($r) => ccrm_deleted_admin_item($r, $people), $rows)];
    }
}
