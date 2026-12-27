<?php
/**
 * Recycle bin, read and restore side (docs/SYNC-SAFETY.md, phase 2).
 *
 *   ccrm_restore_deleted()          put one deleted record back (with the rows its delete took with it)
 *   ccrm_restore_deleted_batch()    put back everything one request deleted (in chunks, in this process)
 *   ccrm_restore_deleted_batch_chunk()  one bounded step of that, for the endpoint (own transaction)
 *   ccrm_restore_deleted_batch_relink() the final pass that re-links "set NULL" references across chunks
 *   ccrm_deleted_admin_list()       the list the Settings screen shows (grouped by batch, no snapshot contents)
 *   ccrm_deleted_admin_batch_items()  the records of one batch
 *   ccrm_prune_deleted_records()    snapshots older than 30 days are dropped (the tombstone stays)
 *
 * Snapshots are written by api/deleted_records_snapshot.php. Nothing here ever returns a snapshot or
 * any of its columns: results carry labels, ids and counts only.
 *
 * Restoring runs in transactions of bounded size (a chunk of tombstones, ~100): a record whose id
 * exists again is refused (nothing of it changes); a child row whose own id exists is skipped; columns
 * added or dropped since the delete are tolerated (the intersection of the snapshot's keys and the
 * table's columns is inserted); the tombstone is marked restored, never deleted. Each chunk is its own
 * transaction and safe to repeat (restored tombstones are skipped), so a timeout loses at most one chunk.
 *
 * LINKS. A row whose foreign key points at a record that is missing is inserted with the link cleared
 * (the row is worth more than the link). To lose as few links as possible:
 *   - inside one batch, a missing parent that is itself waiting in the same batch is restored FIRST
 *     (a task deleted before its lead, "Restore all" after a wipe), recursively and cycle-safe;
 *   - every cleared link is remembered (table, id, column, value) and put back after all rows of the
 *     call are in, where the parent exists by then;
 *   - the "set NULL" references of a record (tasks.related_lead_id) are put back by the final pass,
 *     so a child restored in a LATER chunk is linked too;
 *   - the links that stay cleared are counted in the result (`cleared_references`) and shown.
 *
 * `updated_at` is set to now, so a restored row is never older than a stale tab's copy (its delete by
 * omission only applies to rows not updated after the tab's copy) and the data version changes, which
 * makes open tabs pull the record back. A stale tab can still delete a restored record again through a
 * NAMED delete (a delete-by-id in its save): only phase 4 of docs/SYNC-SAFETY.md (explicit deletes, no
 * delete by omission or by block in a save) closes that.
 */

require_once __DIR__ . '/deleted_records.php';
require_once __DIR__ . '/record_versions.php';

if (!defined('CCRM_DELETED_RETENTION_DAYS')) {
    define('CCRM_DELETED_RETENTION_DAYS', 30);
}
/** Tombstones restored per transaction (and per request of the endpoint). */
if (!defined('CCRM_DELETED_RESTORE_CHUNK')) {
    define('CCRM_DELETED_RESTORE_CHUNK', 100);
}
/** A chunk stops early (and the caller continues from where it stopped) after this many seconds. */
if (!defined('CCRM_DELETED_RESTORE_SECONDS')) {
    define('CCRM_DELETED_RESTORE_SECONDS', 20);
}

if (!function_exists('ccrm_deleted_table_exists')) {
    /** ccrm_table_exists() without the query per call: cached for the request (a table does not appear mid-restore). */
    function ccrm_deleted_table_exists(PDO $pdo, string $table): bool {
        static $cache = [];
        $key = spl_object_id($pdo) . '|' . $table;
        if (!isset($cache[$key])) $cache[$key] = ccrm_table_exists($pdo, $table);
        return $cache[$key];
    }
}

if (!function_exists('ccrm_deleted_table_columns')) {
    /** Insertable columns of a table (generated ones excluded) with nullability; cached per request. */
    function ccrm_deleted_table_columns(PDO $pdo, string $table): array {
        static $cache = [];
        $key = spl_object_id($pdo) . '|' . $table;
        if (isset($cache[$key])) return $cache[$key];
        $st = $pdo->prepare('SELECT COLUMN_NAME AS c, IS_NULLABLE AS n, EXTRA AS e FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?');
        $st->execute([$table]);
        $cols = [];
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
            if (stripos((string)$r['e'], 'GENERATED') !== false) continue;
            $cols[(string)$r['c']] = ['nullable' => $r['n'] === 'YES'];
        }
        return $cache[$key] = $cols;
    }
}

if (!function_exists('ccrm_deleted_table_fks')) {
    /** Columns of a table that reference another table: column => [table, column]; cached per request. */
    function ccrm_deleted_table_fks(PDO $pdo, string $table): array {
        static $cache = [];
        $key = spl_object_id($pdo) . '|' . $table;
        if (isset($cache[$key])) return $cache[$key];
        $out = [];
        try {
            $st = $pdo->prepare('SELECT COLUMN_NAME AS c, REFERENCED_TABLE_NAME AS rt, REFERENCED_COLUMN_NAME AS rc FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL');
            $st->execute([$table]);
            foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) $out[(string)$r['c']] = [(string)$r['rt'], (string)$r['rc']];
        } catch (\Throwable $e) {
        }
        return $cache[$key] = $out;
    }
}

if (!function_exists('ccrm_deleted_decode_value')) {
    function ccrm_deleted_decode_value($v) {
        if (is_array($v) && isset($v['__b64']) && count($v) === 1) return base64_decode((string)$v['__b64'], true);
        if (is_array($v) || is_object($v)) return json_encode($v, JSON_UNESCAPED_UNICODE);
        return $v;
    }
}

if (!function_exists('ccrm_deleted_restore_state')) {
    /**
     * What one restore call knows while it runs (reset by ccrm_restore_deleted_many()): the batch it
     * works on, who may be pulled in, the tombstones in progress (cycle guard), the results so far and
     * the per-call caches of "this parent exists / does not exist".
     */
    function &ccrm_deleted_restore_state(bool $reset = false): array {
        static $state = null;
        if ($state === null || $reset) {
            $state = ['batch' => null, 'allow' => null, 'stack' => [], 'done' => [], 'seen' => [], 'present' => [], 'absent' => []];
        }
        return $state;
    }
}

if (!function_exists('ccrm_deleted_parent_exists')) {
    /** Whether `$rt`.`$rc` = $v exists; cached for the call (a hit stays true, a miss is forgotten when a record comes back). */
    function ccrm_deleted_parent_exists(PDO $pdo, string $rt, string $rc, $v): bool {
        $st = &ccrm_deleted_restore_state();
        $key = $rt . '|' . $rc . '|' . (string)$v;
        if (isset($st['present'][$key])) return true;
        if (isset($st['absent'][$key])) return false;
        $chk = $pdo->prepare("SELECT 1 FROM `{$rt}` WHERE `{$rc}` = ? LIMIT 1");
        $chk->execute([$v]);
        if ($chk->fetchColumn() !== false) {
            $st['present'][$key] = true;
            return true;
        }
        $st['absent'][$key] = true;
        return false;
    }
}

if (!function_exists('ccrm_deleted_ensure_parent')) {
    /**
     * A missing parent that waits in the same batch is restored now, so the row that needs it keeps its
     * link. Honours the same permission filter as the batch (a deleted account is never pulled in for
     * someone who may not restore accounts). Returns whether the parent was restored.
     */
    function ccrm_deleted_ensure_parent(PDO $pdo, string $rt, string $rc, $v): bool {
        $st = &ccrm_deleted_restore_state();
        if ($rc !== 'id' || $st['batch'] === null || !isset(ccrm_deleted_entities()[$rt])) return false;
        if (is_callable($st['allow']) && !call_user_func($st['allow'], $rt)) return false;
        $q = $pdo->prepare('SELECT `id` FROM `deleted_records` WHERE `entity` = ? AND `entity_id` = ? AND `batch_id` = ? AND `restored_at` IS NULL AND `snapshot` IS NOT NULL ORDER BY `id` DESC LIMIT 1');
        $q->execute([$rt, (string)$v, $st['batch']]);
        $pid = $q->fetchColumn();
        if ($pid === false || in_array((int)$pid, $st['stack'], true) || isset($st['seen'][(int)$pid])) return false;
        $r = ccrm_deleted_restore_one($pdo, (int)$pid);
        return (bool)$r['ok'];
    }
}

if (!function_exists('ccrm_deleted_insert_row')) {
    /**
     * Insert one snapshot row. A reference to a row that is gone is cleared when the column allows NULL
     * (and remembered in $cleared, to be put back later); otherwise the insert fails and the caller
     * reports it. A plain INSERT: a failure (foreign key, NOT NULL, duplicate) is an exception, never
     * a silent "0 rows". Returns the number of rows written (0 or 1).
     *
     * @param list<array{table:string,id:?string,column:string,value:mixed,rt:string,rc:string}> $cleared
     */
    function ccrm_deleted_insert_row(PDO $pdo, string $table, array $row, array &$cleared, bool $pullParents = true): int {
        $cols = ccrm_deleted_table_columns($pdo, $table);
        $fks = ccrm_deleted_table_fks($pdo, $table);
        $names = [];
        $marks = [];
        $vals = [];
        $rowId = isset($row['id']) ? (string)$row['id'] : null;
        foreach ($row as $col => $v) {
            if (!isset($cols[$col]) || $col === 'updated_at') continue;
            $v = ccrm_deleted_decode_value($v);
            if ($v !== null && isset($fks[$col])) {
                [$rt, $rc] = $fks[$col];
                if (!ccrm_deleted_parent_exists($pdo, $rt, $rc, $v)) {
                    if ($pullParents && ccrm_deleted_ensure_parent($pdo, $rt, $rc, $v)) {
                        $state = &ccrm_deleted_restore_state();
                        unset($state['absent'][$rt . '|' . $rc . '|' . (string)$v]);
                    } elseif ($cols[$col]['nullable']) {
                        $cleared[] = ['table' => $table, 'id' => $rowId, 'column' => (string)$col, 'value' => $v, 'rt' => $rt, 'rc' => $rc];
                        $v = null;
                    }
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
        $stmt = $pdo->prepare("INSERT INTO `{$table}` (" . implode(',', $names) . ') VALUES (' . implode(',', $marks) . ')');
        $stmt->execute($vals);
        if ($stmt->rowCount() > 0 && $rowId !== null) ccrm_bump_version($pdo, $table, $rowId); // a restored record is a write: a tab that still holds an older copy is refused
        return $stmt->rowCount() > 0 ? 1 : 0;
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
     * of this record stays). Returns ['ok'=>true,'item'=>[..],'nulled'=>[..],'cleared'=>[..]] or
     * ['ok'=>false,'code','message']. A restored record is also recorded in the call state ('done'), so a
     * parent restored on behalf of a child is reported and marked like any other.
     */
    function ccrm_deleted_restore_one(PDO $pdo, int $tombId): array {
        $state = &ccrm_deleted_restore_state();
        $st = $pdo->prepare('SELECT `id`, `entity`, `entity_id`, `label`, UNIX_TIMESTAMP(`deleted_at`) AS ts, `restored_at`, `snapshot` FROM `deleted_records` WHERE `id` = ? FOR UPDATE');
        $st->execute([$tombId]);
        $t = $st->fetch(PDO::FETCH_ASSOC);
        if (!$t) return ccrm_deleted_restore_result(false, 'no_snapshot', 'This deleted record is not known.');
        $brief = ['id' => (int)$t['id'], 'entity' => (string)$t['entity'], 'entity_id' => (string)$t['entity_id'], 'label' => $t['label']];
        $fail = static fn(string $code, string $msg) => ccrm_deleted_restore_result(false, $code, $msg) + $brief;
        if ($t['restored_at'] !== null || isset($state['seen'][$tombId])) return $fail('already_restored', 'Already restored.');
        if ($t['snapshot'] === null || $t['snapshot'] === '') {
            $old = (int)$t['ts'] < time() - CCRM_DELETED_RETENTION_DAYS * 86400;
            return $fail($old ? 'pruned' : 'no_snapshot', $old ? 'The snapshot was removed after ' . CCRM_DELETED_RETENTION_DAYS . ' days.' : 'This record was deleted without a snapshot.');
        }
        $obj = json_decode((string)$t['snapshot'], true);
        unset($t['snapshot']);
        $data = is_array($obj) ? ($obj['data'] ?? null) : null;
        $table = is_array($data) ? (string)($data['table'] ?? '') : '';
        if ($table === '' || $table !== $t['entity'] || !isset(ccrm_deleted_entities()[$table]) || !is_array($data['row'] ?? null)) {
            return $fail('no_snapshot', 'The snapshot cannot be read.');
        }
        if (!ccrm_deleted_table_exists($pdo, $table)) return $fail('no_snapshot', 'The table no longer exists.');
        $exists = $pdo->prepare("SELECT 1 FROM `{$table}` WHERE `id` = ? LIMIT 1");
        $exists->execute([$t['entity_id']]);
        if ($exists->fetchColumn() !== false) return $fail('exists', 'A record with this id exists again.');

        $sp = 'ccrm_rb_' . (int)$t['id'];
        $pdo->exec("SAVEPOINT {$sp}");
        $state['stack'][] = (int)$t['id'];
        $counts = [];
        $lost = [];
        $existing = 0;
        $cleared = [];
        try {
            ccrm_deleted_insert_row($pdo, $table, $data['row'], $cleared);
            // The record is in: a "missing" verdict about it is stale now.
            foreach (array_keys($state['absent']) as $k) {
                if (strpos($k, $table . '|') === 0) unset($state['absent'][$k]);
            }
            foreach ((array)($data['children'] ?? []) as $childTable => $rows) {
                $childTable = (string)$childTable;
                if (!is_array($rows) || !ccrm_deleted_table_exists($pdo, $childTable)) continue;
                $n = 0;
                foreach ($rows as $r) {
                    if (!is_array($r)) continue;
                    try {
                        $n += ccrm_deleted_insert_row($pdo, $childTable, $r, $cleared, false);
                    } catch (\PDOException $e) {
                        $driver = (int)($e->errorInfo[1] ?? 0);
                        if (in_array($driver, [1205, 1213, 2006, 2013], true)) throw $e; // the transaction itself is gone
                        // One row that cannot come back must not take the record with it: count it and say so.
                        if ($driver === 1062) $existing++;
                        else $lost[$childTable] = ($lost[$childTable] ?? 0) + 1;
                    }
                }
                if ($n > 0) $counts[$childTable] = $n;
            }
        } catch (\PDOException $e) {
            array_pop($state['stack']);
            $pdo->exec("ROLLBACK TO SAVEPOINT {$sp}");
            $driver = (int)($e->errorInfo[1] ?? 0);
            if ($driver === 1452 || $driver === 1451) return $fail('parent_missing', 'A record this one depends on is gone.');
            if ($driver === 1062) return $fail('exists', 'A record with the same unique value exists.');
            error_log('[ccrm] recycle bin: restore of ' . $table . ' ' . $t['entity_id'] . ' failed: ' . $e->getMessage());
            return $fail('error', 'The record could not be restored.');
        }
        array_pop($state['stack']);
        $pdo->exec("RELEASE SAVEPOINT {$sp}");
        $state['seen'][(int)$t['id']] = true;
        $sum = is_array($obj) ? ccrm_deleted_summary_normalize($obj['summary'] ?? null) : null;
        $result = [
            'ok' => true,
            'item' => $brief + [
                'children' => $counts,
                'children_lost' => $lost,
                'children_existing' => $existing,
                'children_omitted' => (bool)($sum['children_omitted'] ?? false),
                'cleared_references' => count($cleared),
            ],
            'nulled' => array_map(static fn($n) => $n + ['parent' => (string)$t['entity_id']], array_values(array_filter((array)($data['nulled'] ?? []), 'is_array'))),
            'cleared' => $cleared,
        ];
        $state['done'][] = $result;
        unset($obj, $data);
        return $result;
    }
}

if (!function_exists('ccrm_deleted_relink_nulled')) {
    /**
     * Puts back the "set NULL" references one record's delete cleared: rows whose column is still NULL
     * get the parent again. Returns the rows updated.
     *
     * @param list<array> $entries snapshot `nulled` entries (each with `parent`)
     */
    function ccrm_deleted_relink_nulled(PDO $pdo, array $entries, string $defaultParent): int {
        $n = 0;
        foreach ($entries as $e) {
            $t = (string)($e['table'] ?? '');
            $c = (string)($e['column'] ?? '');
            $parent = (string)($e['parent'] ?? $defaultParent);
            $ids = array_values(array_filter(array_map('strval', (array)($e['ids'] ?? [])), static fn($v) => $v !== ''));
            if ($t === '' || $c === '' || !$ids || !ccrm_deleted_table_exists($pdo, $t)) continue;
            foreach (array_chunk($ids, 500) as $chunk) {
                $marks = implode(',', array_fill(0, count($chunk), '?'));
                $u = $pdo->prepare("UPDATE `{$t}` SET `{$c}` = ? WHERE `id` IN ({$marks}) AND `{$c}` IS NULL");
                $u->execute(array_merge([$parent], $chunk));
                $n += $u->rowCount();
                if ($u->rowCount() > 0) ccrm_bump_version($pdo, $t, $chunk); // a no-op for a table without record versions
            }
        }
        return $n;
    }
}

if (!function_exists('ccrm_restore_deleted_many')) {
    /**
     * Restores several tombstones in ONE transaction, in the order they were deleted. A record that
     * is refused is skipped (nothing of it stays), the rest is restored. After all rows are back the
     * links are put back: references that were cleared because their parent was missing at that moment,
     * and the "set NULL" references of the restored records, each only where the column is still NULL.
     *
     * @param int[] $tombIds
     * @param array|null $actingUser session user (id, email, name)
     * @param string|null $batchId when given, a missing parent waiting in this batch is restored first
     * @param callable|null $allowEntity decides which entities may be restored (also for parents pulled in)
     * @param float $deadline microtime after which no further tombstone is started (0 = none)
     * @return array{ok:bool,code:string,message:string,restored:array,skipped:array,cleared_references:int,processed_through:int,stopped_early:bool}
     */
    function ccrm_restore_deleted_many(PDO $pdo, array $tombIds, ?array $actingUser, string $auditNote = '', ?string $batchId = null, ?callable $allowEntity = null, float $deadline = 0.0): array {
        $tombIds = array_values(array_unique(array_map('intval', $tombIds)));
        sort($tombIds);
        $skipped = [];
        $owns = !$pdo->inTransaction();
        $state = &ccrm_deleted_restore_state(true);
        $state['batch'] = $batchId;
        $state['allow'] = $allowEntity;
        $through = 0;
        $stopped = false;
        $restored = [];
        $clearedLeft = 0;
        try {
            if ($owns) $pdo->beginTransaction();
            foreach ($tombIds as $tid) {
                if ($deadline > 0 && $through > 0 && microtime(true) > $deadline) {
                    $stopped = true;
                    break;
                }
                $through = $tid;
                if (isset($state['seen'][$tid])) continue; // came back as the parent of an earlier record
                $r = ccrm_deleted_restore_one($pdo, $tid);
                if ($r['ok']) continue;
                $skipped[] = ['id' => $r['id'] ?? $tid, 'entity' => $r['entity'] ?? null, 'entity_id' => $r['entity_id'] ?? null, 'label' => $r['label'] ?? null, 'code' => $r['code'], 'message' => $r['message']];
            }
            $done = $state['done'];
            if ($done) {
                $by = $actingUser && isset($actingUser['id']) ? mb_substr((string)$actingUser['id'], 0, 191) : null;
                $mark = $pdo->prepare('UPDATE `deleted_records` SET `restored_at` = NOW(3), `restored_by_id` = ? WHERE `id` = ? AND `restored_at` IS NULL');
                foreach ($done as $r) $mark->execute([$by, $r['item']['id']]);

                // Links cleared because the parent was missing at that moment: the parent may be here by now.
                foreach ($done as $i => $r) {
                    $left = 0;
                    foreach ($r['cleared'] as $c) {
                        $ok = false;
                        if ($c['id'] !== null && ccrm_deleted_table_exists($pdo, $c['table'])) {
                            unset($state['absent'][$c['rt'] . '|' . $c['rc'] . '|' . (string)$c['value']]);
                            if (ccrm_deleted_parent_exists($pdo, $c['rt'], $c['rc'], $c['value'])) {
                                $u = $pdo->prepare("UPDATE `{$c['table']}` SET `{$c['column']}` = ? WHERE `id` = ? AND `{$c['column']}` IS NULL");
                                $u->execute([$c['value'], $c['id']]);
                                $ok = $u->rowCount() > 0;
                            }
                        }
                        if (!$ok) $left++;
                    }
                    $done[$i]['item']['cleared_references'] = $left;
                    $clearedLeft += $left;
                    ccrm_deleted_relink_nulled($pdo, $r['nulled'], (string)$r['item']['entity_id']);
                }
                // The version every open tab polls: system_settings is part of it, so tables the checksum does not
                // list (rooms, weekly plan, agency) are pulled again too.
                $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('DELETED_RECORDS_RESTORED_AT', ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)")
                    ->execute([gmdate('c') . ' ' . bin2hex(random_bytes(4))]);
                $restored = array_map(static fn($r) => $r['item'], $done);
            }
            if ($owns) $pdo->commit();
            if ($restored) ccrm_bump_data_version($pdo);
        } catch (\Throwable $e) {
            if ($owns && $pdo->inTransaction()) $pdo->rollBack();
            error_log('[ccrm] recycle bin: restore aborted: ' . $e->getMessage());
            ccrm_deleted_restore_state(true);
            return ['ok' => false, 'code' => 'error', 'message' => 'The restore failed; nothing was changed.', 'restored' => [], 'skipped' => $skipped, 'cleared_references' => 0, 'processed_through' => 0, 'stopped_early' => false];
        }
        ccrm_deleted_restore_state(true);
        if ($restored) {
            $names = [];
            foreach (array_slice($restored, 0, 10) as $it) $names[] = $it['entity'] . ':' . $it['entity_id'];
            if (function_exists('ccrm_audit_log')) ccrm_audit_log($pdo, $actingUser, 'deleted_records.restore', mb_substr($auditNote . count($restored) . ' restored (' . implode(', ', $names) . (count($restored) > 10 ? ', ...' : '') . ')', 0, 2000));
        }
        return ['ok' => true, 'code' => 'ok', 'message' => '', 'restored' => $restored, 'skipped' => $skipped, 'cleared_references' => $clearedLeft, 'processed_through' => $through, 'stopped_early' => $stopped];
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

if (!function_exists('ccrm_restore_deleted_batch_chunk')) {
    /**
     * One bounded step of "restore everything one request deleted": the next $limit unrestored
     * tombstones of the batch after $afterId (ids ascending), in ONE transaction. The caller repeats
     * with `next_after_id` until `done`. $allowEntity (optional) decides per entity, so a caller can
     * leave out what its user may not restore (those rows stay untouched and are not reported).
     *
     * @return array{ok:bool,code:string,message:string,restored:array,skipped:array,cleared_references:int,next_after_id:int,done:bool,total:int}
     */
    function ccrm_restore_deleted_batch_chunk(PDO $pdo, string $batchId, ?array $actingUser, ?callable $allowEntity = null, int $afterId = 0, int $limit = CCRM_DELETED_RESTORE_CHUNK, float $deadline = 0.0): array {
        $limit = max(1, min(500, $limit));
        $afterId = max(0, $afterId);
        $cnt = $pdo->prepare('SELECT COUNT(*) FROM `deleted_records` WHERE `batch_id` = ? AND `restored_at` IS NULL AND `id` > ?');
        $cnt->execute([$batchId, $afterId]);
        $total = (int)$cnt->fetchColumn();
        $st = $pdo->prepare('SELECT `id`, `entity` FROM `deleted_records` WHERE `batch_id` = ? AND `restored_at` IS NULL AND `id` > ? ORDER BY `id` LIMIT ' . (int)$limit);
        $st->execute([$batchId, $afterId]);
        $rows = $st->fetchAll(PDO::FETCH_ASSOC);
        $ids = [];
        $lastFetched = $afterId;
        foreach ($rows as $r) {
            $lastFetched = (int)$r['id'];
            if ($allowEntity === null || $allowEntity((string)$r['entity'])) $ids[] = (int)$r['id'];
        }
        $res = ccrm_restore_deleted_many($pdo, $ids, $actingUser, 'batch ' . $batchId . ': ', $batchId, $allowEntity, $deadline);
        if (!$res['ok']) return $res + ['next_after_id' => $afterId, 'done' => false, 'total' => $total];
        $next = $res['stopped_early'] ? max($afterId, $res['processed_through']) : $lastFetched;
        $done = !$res['stopped_early'] && count($rows) < $limit;
        unset($res['processed_through'], $res['stopped_early']);
        return $res + ['next_after_id' => $next, 'done' => $done, 'total' => $total];
    }
}

if (!function_exists('ccrm_restore_deleted_batch_relink')) {
    /**
     * The final pass of a batch restore: for the restored records of the batch whose delete cleared
     * "set NULL" references, puts the parent back on the rows that are still NULL. Needed because a
     * child restored in a LATER chunk than its parent was not there when the parent's chunk ran.
     * Bounded like a chunk; repeat with `next_after_id` until `done`.
     *
     * @return array{ok:bool,relinked:int,next_after_id:int,done:bool}
     */
    function ccrm_restore_deleted_batch_relink(PDO $pdo, string $batchId, int $afterId = 0, int $limit = 50): array {
        $limit = max(1, min(200, $limit));
        $relinked = 0;
        $last = $afterId;
        $count = 0;
        $owns = !$pdo->inTransaction();
        try {
            if ($owns) $pdo->beginTransaction();
            $st = $pdo->prepare('SELECT `id`, `entity_id` FROM `deleted_records` WHERE `batch_id` = ? AND `restored_at` IS NOT NULL AND `snapshot` IS NOT NULL AND `id` > ?'
                . ' AND (`summary` IS NULL OR `summary` NOT LIKE \'%"nulled":0,%\') ORDER BY `id` LIMIT ' . (int)$limit);
            $st->execute([$batchId, $afterId]);
            $rows = $st->fetchAll(PDO::FETCH_ASSOC);
            $count = count($rows);
            foreach ($rows as $r) {
                $last = (int)$r['id'];
                $q = $pdo->prepare('SELECT `snapshot` FROM `deleted_records` WHERE `id` = ?');
                $q->execute([$last]);
                $obj = json_decode((string)$q->fetchColumn(), true);
                $entries = is_array($obj) ? array_values(array_filter((array)($obj['data']['nulled'] ?? []), 'is_array')) : [];
                if ($entries) $relinked += ccrm_deleted_relink_nulled($pdo, $entries, (string)$r['entity_id']);
                unset($obj, $entries);
            }
            if ($owns) $pdo->commit();
            if ($relinked > 0) ccrm_bump_data_version($pdo);
        } catch (\Throwable $e) {
            if ($owns && $pdo->inTransaction()) $pdo->rollBack();
            error_log('[ccrm] recycle bin: relink pass failed: ' . $e->getMessage());
            return ['ok' => false, 'relinked' => 0, 'next_after_id' => $afterId, 'done' => false];
        }
        return ['ok' => true, 'relinked' => $relinked, 'next_after_id' => $last, 'done' => $count < $limit];
    }
}

if (!function_exists('ccrm_restore_deleted_batch')) {
    /**
     * Restores everything one request deleted, in chunks of CCRM_DELETED_RESTORE_CHUNK tombstones (each
     * its own transaction), then the final link pass. For callers that run in one process (tests, CLI);
     * the endpoint hands the same steps to the browser one request at a time.
     */
    function ccrm_restore_deleted_batch(PDO $pdo, string $batchId, ?array $actingUser, ?callable $allowEntity = null, int $chunk = CCRM_DELETED_RESTORE_CHUNK): array {
        $all = ['ok' => true, 'code' => 'ok', 'message' => '', 'restored' => [], 'skipped' => [], 'cleared_references' => 0, 'relinked' => 0, 'chunks' => 0];
        $after = 0;
        for ($guard = 0; $guard < 10000; $guard++) {
            $r = ccrm_restore_deleted_batch_chunk($pdo, $batchId, $actingUser, $allowEntity, $after, $chunk);
            if (!$r['ok']) {
                return ['ok' => false, 'code' => $r['code'], 'message' => $r['message']] + $all;
            }
            $all['chunks']++;
            foreach ($r['restored'] as $it) $all['restored'][] = $it;
            foreach ($r['skipped'] as $it) $all['skipped'][] = $it;
            $all['cleared_references'] += $r['cleared_references'];
            $after = $r['next_after_id'];
            if ($r['done']) break;
        }
        $after = 0;
        for ($guard = 0; $guard < 10000; $guard++) {
            $r = ccrm_restore_deleted_batch_relink($pdo, $batchId, $after);
            if (!$r['ok']) break;
            $all['relinked'] += $r['relinked'];
            $after = $r['next_after_id'];
            if ($r['done']) break;
        }
        return $all;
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
        $sum = ccrm_deleted_summary_from_json($r['summary'] ?? null) ?? ccrm_deleted_snapshot_summary($r['head'] ?? null);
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
        // The counts come from the small `summary` column. Only a row without one (written before the column
        // existed) reads the front of the snapshot: a LEFT() over a LONGTEXT fetches the whole value, so it
        // must not run for rows that have a summary.
        return 'SELECT `id`, `entity`, `entity_id`, `label`, `deleted_by`, `deleted_by_id`, `batch_id`, `restored_by_id`, `summary`, '
            . 'UNIX_TIMESTAMP(`deleted_at`) AS deleted_at__ts, UNIX_TIMESTAMP(`restored_at`) AS restored_at__ts, '
            . '(`snapshot` IS NOT NULL) AS has_snapshot, (CASE WHEN `summary` IS NULL AND `snapshot` IS NOT NULL THEN LEFT(`snapshot`, 4000) END) AS head FROM `deleted_records`';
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
                    SUM(`snapshot` IS NOT NULL AND `restored_at` IS NULL) AS restorable_cnt,
                    SUM(`restored_at` IS NULL AND `summary` LIKE '%\"children_omitted\":true%') AS omitted_cnt, MAX(`id`) AS last_id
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
                'omitted_count' => (int)$g['omitted_cnt'],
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
