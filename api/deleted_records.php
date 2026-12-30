<?php
/**
 * Deletion tombstones (`deleted_records`): "which records were deleted since X?".
 *
 * Why: sync.php deletes business records with a plain DELETE, so an assistant polling the app
 * saw a record vanish without any way to tell it from "never existed"
 * (docs/audits/mcp-change-visibility-audit.md, RC7b). One row per record that really went:
 * entity (the table), id, the name it had, who deleted it and when.
 *
 * Written through ccrm_record_deleted() by sync.php's generic delete (ccrm_delete_omitted) and
 * project delete, the task delete endpoint (api/task.php), the voice assistant's delete_project
 * (api/realtime_session.php) and the undo of the client-row migration
 * (api/adjustment_client_migration.php). A new hard delete of a business record calls it too.
 * Never written for:
 * - a delete the mass-delete circuit breaker refused (nothing was deleted, and the row count
 *   check runs on the DELETE itself);
 * - rows rewritten wholesale as part of a parent's save (timeline entries, action items, line
 *   items, Gantt rows, managers): those are child rewrites, not deletions of a record.
 *
 * Read by the MCP tool list_deleted_records (api/mcp_deleted.php).
 *
 * RECYCLE BIN (docs/SYNC-SAFETY.md, phase 2): a tombstone also keeps the WHOLE record for 30 days.
 * `snapshot` is the row, the rows its delete takes with it (cascades and explicit child deletes)
 * and the references the delete sets NULL (api/deleted_records_snapshot.php); `batch_id` groups
 * everything one request or CLI run deleted; `deleted_by_id` is the acting user's id (`deleted_by`
 * stays as the label); `summary` is the small JSON of row counts the list screen reads instead of the
 * snapshot. api/deleted_records_restore.php puts a record back, api/deleted_records_admin.php
 * is the Settings endpoint, and the cron prunes snapshots older than 30 days (the tombstone stays).
 *
 * The write is FAIL-SOFT. sync.php heals the table before its transaction opens, but a worker
 * running a cached schema.php during a deploy can still reach a database without it; a missing
 * table, or any other error here, is logged and swallowed, so a push never answers 500 because
 * a tombstone could not be written. (A failed single INSERT does not abort the transaction.)
 */

require_once __DIR__ . '/delete_alarm.php'; // counts this request's deletions for the mass-deletion alarm
require_once __DIR__ . '/record_versions.php';

if (!function_exists('ccrm_deleted_entities')) {
    /**
     * The tables that leave a tombstone, with the SQL expression of the name the row is
     * remembered by. The entity written is the table name.
     *
     * @return array<string,string> table => label expression (NULL when the row has no name)
     */
    function ccrm_deleted_entities(): array {
        return [
            'leads' => '`name`',
            'tasks' => '`title`',
            'meeting_notes' => '`title`',
            'projects' => '`name`',
            'invoices_offers' => "COALESCE(NULLIF(`document_number`, ''), `title`)",
            'financial_records' => '`title`',
            'employees' => '`name`',
            'employee_salaries' => '`period_key`',
            'employee_vacations' => 'NULL',
            'warehouse_items' => '`name`',
            'warehouse_batches' => '`batch_number`',
            'warehouse_movements' => '`document_number`',
            'suppliers' => '`name`',
            'warehouses' => '`name`',
            'orders' => "COALESCE(NULLIF(`order_number`, ''), `id`)",
            'weekly_plan_cards' => 'LEFT(`content`, 120)',
            'agency_workers' => '`full_name`',
            'rooms' => '`name`',
            'room_reservations' => '`title`',
            'tickets' => "CONCAT(`ticket_number`, ' ', `title`)",
            'support_contracts' => 'NULL',
            'client_contacts' => '`name`',
            'financial_categories' => '`name`',
            'client_categories' => '`name`',
            'offer_categories' => '`name`',
            'custom_dashboards' => '`name`',
            'ai_custom_templates' => '`name`',
            'external_devices' => '`name`',
            'device_screens' => '`name`',
            'dev_specs' => "CONCAT(`code`, ' ', `title`)",
            // Not shown by the MCP tool (mcp_deleted_entity_rules() lists what it exposes); kept for the recycle bin.
            'users' => '`name`',
        ];
    }
}

require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/deleted_records_snapshot.php';

if (!function_exists('ccrm_deleted_snapshot')) {
    /**
     * What a tombstone needs from a row that is about to be deleted: its label, and for a
     * `leads` row whether it is a client record (a `client-*` id or adjustment > 0, the
     * rule of mcp_is_client_record), so the leads/clients module split can apply on read.
     * `full` is the recycle-bin snapshot (JSON text, ccrm_deleted_build_snapshot()): the whole
     * row and the rows its delete takes with it. Call this BEFORE the DELETE.
     * Null when the table leaves no tombstone, the row is not there or the read fails; `full`
     * alone is null when only the snapshot could not be built (the tombstone is still written).
     *
     * @return array{label:?string,extra:?string,full?:?string,summary?:?string}|null
     */
    function ccrm_deleted_snapshot(PDO $pdo, string $table, string $id): ?array {
        $entities = ccrm_deleted_entities();
        if (!isset($entities[$table])) return null;
        // A caller that removes child rows before the parent (tickets, item prices) stashed the snapshot first.
        $stashed = ccrm_deleted_stash_take($table, $id);
        if ($stashed !== null) return $stashed;
        try {
            $isLead = $table === 'leads';
            // One read: the row (for the snapshot) and its label (for the list), not two queries per record.
            $stmt = $pdo->prepare("SELECT *, " . $entities[$table] . " AS `__ccrm_label` FROM `{$table}` WHERE `id` = ? LIMIT 1");
            $stmt->execute([$id]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);
            if (!$row) return null;
            $label = $row['__ccrm_label'];
            unset($row['__ccrm_label']);
            $extra = $isLead
                ? json_encode(['client' => strpos($id, 'client-') === 0 || (float)($row['adjustment'] ?? 0) > 0])
                : null;
            $parts = ccrm_deleted_build_snapshot_parts($pdo, $table, $id, $row);
            return [
                'label' => $label === null ? null : mb_substr((string)$label, 0, 255),
                'extra' => $extra,
                'full' => $parts['text'] ?? null,
                'summary' => $parts['summary'] ?? null,
            ];
        } catch (\Throwable $e) {
            error_log('[ccrm] tombstone snapshot of ' . $table . ' skipped: ' . $e->getMessage());
            return null;
        }
    }
}

if (!function_exists('ccrm_deleted_batch_id')) {
    /**
     * One value per HTTP request or CLI run: everything this process deletes belongs to the same
     * "action" in the recycle bin, so a whole accidental wipe can be restored with one click.
     */
    function ccrm_deleted_batch_id(): string {
        static $id = null;
        if ($id === null) $id = gmdate('YmdHis') . '-' . bin2hex(random_bytes(6));
        return $id;
    }
}

if (!function_exists('ccrm_deleted_set_actor')) {
    /** Who a delete in this process is done for, when sync.php's session globals are not there (the MCP delete tools). */
    function ccrm_deleted_set_actor(array $user): void {
        $GLOBALS['ccrm_deleted_actor'] = $user;
    }
}

if (!function_exists('ccrm_record_deleted')) {
    /**
     * Write one tombstone for a record that was deleted (call it only after the DELETE
     * affected a row). $by defaults to the signed-in user's name that sync.php resolved,
     * $byId to that user's id. Fail-soft, see the file header.
     *
     * @param array{label:?string,extra:?string,full?:?string,summary?:?string}|null $snap from ccrm_deleted_snapshot()
     */
    function ccrm_record_deleted(PDO $pdo, string $table, string $id, ?array $snap, ?string $by = null, ?string $byId = null): void {
        // Resolve who did it FIRST: the alarm e-mail names this person (an MCP or CLI delete has no session).
        try {
            $actor = $GLOBALS['ccrm_deleted_actor'] ?? null;
            $by = $by ?? (string)($GLOBALS['sessionUserName'] ?? '');
            if ($by === '' && is_array($actor)) $by = (string)($actor['name'] ?? $actor['email'] ?? '');
            $byId = $byId ?? (isset($GLOBALS['sessionUser']['id']) ? (string)$GLOBALS['sessionUser']['id'] : (is_array($actor) ? (string)($actor['id'] ?? '') : ''));
        } catch (\Throwable $e) {
            $by = $by ?? '';
            $byId = $byId ?? '';
        }
        if (function_exists('ccrm_delete_alarm_note')) ccrm_delete_alarm_note($table, $id, $by === '' ? null : $by, $byId === '' ? null : $byId);
        try {
            $base = [$table, mb_substr($id, 0, 191), $by === '' ? null : mb_substr($by, 0, 255), $snap['label'] ?? null, $snap['extra'] ?? null];
            $full = $snap['full'] ?? null;
            if ($full !== null && !ccrm_deleted_fits_packet($pdo, $full)) {
                // Never send an INSERT the server would refuse by dropping the connection: that would break
                // every later statement of the sync transaction. The plain tombstone is written below.
                error_log('[ccrm] tombstone for ' . $table . ' ' . $id . ': snapshot (' . strlen($full) . ' bytes) exceeds max_allowed_packet, written without it');
                $full = null;
            }
            try {
                $pdo->prepare('INSERT INTO `deleted_records` (`entity`, `entity_id`, `deleted_by`, `label`, `extra`, `snapshot`, `summary`, `batch_id`, `deleted_by_id`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
                    ->execute(array_merge($base, [$full, $full === null ? null : ($snap['summary'] ?? null), ccrm_deleted_batch_id(), $byId === '' ? null : mb_substr($byId, 0, 191)]));
            } catch (\Throwable $e) {
                try {
                    // A table that has the recycle-bin columns but not `summary` yet (a deploy in progress): keep the snapshot.
                    if ($full === null) throw $e;
                    $pdo->prepare('INSERT INTO `deleted_records` (`entity`, `entity_id`, `deleted_by`, `label`, `extra`, `snapshot`, `batch_id`, `deleted_by_id`) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
                        ->execute(array_merge($base, [$full, ccrm_deleted_batch_id(), $byId === '' ? null : mb_substr($byId, 0, 191)]));
                } catch (\Throwable $e2) {
                    // Older table without the recycle-bin columns, or a snapshot the server refused: the plain
                    // tombstone must still be written.
                    $pdo->prepare('INSERT INTO `deleted_records` (`entity`, `entity_id`, `deleted_by`, `label`, `extra`) VALUES (?, ?, ?, ?, ?)')->execute($base);
                    error_log('[ccrm] tombstone for ' . $table . ' ' . $id . ' written without its snapshot: ' . $e2->getMessage());
                }
            }
        } catch (\Throwable $e) {
            error_log('[ccrm] tombstone for ' . $table . ' ' . $id . ' not written: ' . $e->getMessage());
        }
        ccrm_bump_data_version($pdo);
    }
}

if (!function_exists('ccrm_deleted_records_new_columns')) {
    /** The recycle-bin columns of `deleted_records` (column => definition), in the order they were added. */
    function ccrm_deleted_records_new_columns(): array {
        return [
            'snapshot' => "LONGTEXT NULL COMMENT 'JSON: summary + the whole row + the rows its delete took with it (recycle bin); NULL once pruned'",
            'batch_id' => "VARCHAR(40) NULL COMMENT 'One value per request or CLI run: what one action deleted'",
            'deleted_by_id' => "VARCHAR(191) NULL COMMENT 'users.id of the acting user; deleted_by is the label'",
            'restored_at' => "TIMESTAMP(3) NULL DEFAULT NULL COMMENT 'Set when the record was put back from the recycle bin'",
            'restored_by_id' => "VARCHAR(191) NULL COMMENT 'users.id of the person who restored it'",
            'summary' => "TEXT NULL COMMENT 'Small JSON: row counts of the snapshot, so the list screen never reads the snapshot itself'",
        ];
    }
}

if (!function_exists('ccrm_heal_deleted_records_columns')) {
    /** Adds the recycle-bin columns and the batch index to an existing `deleted_records`. Idempotent; DDL, so never inside a transaction. */
    function ccrm_heal_deleted_records_columns(PDO $pdo): void {
        foreach (ccrm_deleted_records_new_columns() as $col => $def) {
            if (!ccrm_column_exists($pdo, 'deleted_records', $col)) $pdo->exec("ALTER TABLE `deleted_records` ADD COLUMN `{$col}` {$def}");
        }
        $idx = $pdo->query("SHOW INDEX FROM `deleted_records` WHERE Key_name = 'idx_deleted_batch'")->fetch();
        if (!$idx) $pdo->exec('ALTER TABLE `deleted_records` ADD INDEX `idx_deleted_batch` (`batch_id`)');
    }
}

if (!function_exists('ccrm_heal_deleted_records')) {
    /**
     * Brings `deleted_records` up to the current shape: creates the table when it is missing and adds
     * the recycle-bin columns. sync.php calls it before its transaction opens (DDL commits).
     * Self-contained on purpose: during a deploy a worker can still hold an older cached schema.php.
     * The usual case (already complete) costs one information_schema read. Idempotent; an error is
     * logged, never thrown.
     */
    function ccrm_heal_deleted_records(PDO $pdo): void {
        try {
            $cols = array_keys(ccrm_deleted_records_new_columns());
            $have = $pdo->prepare('SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME IN (' . implode(',', array_fill(0, count($cols), '?')) . ')');
            $have->execute(array_merge(['deleted_records'], $cols));
            if ((int)$have->fetchColumn() === count($cols)) return;
            if (!ccrm_table_exists($pdo, 'deleted_records')) ccrm_migrate_deleted_records($pdo);
            if (ccrm_table_exists($pdo, 'deleted_records')) ccrm_heal_deleted_records_columns($pdo);
        } catch (\Throwable $e) {
            error_log('[ccrm] deleted_records heal skipped: ' . $e->getMessage());
        }
    }
}
