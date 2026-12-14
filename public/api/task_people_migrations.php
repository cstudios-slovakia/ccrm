<?php
/**
 * Task people migrations: who a task belongs to, who created and who finished it.
 * Loaded by schema.php and listed in ccrm_schema_fingerprint(). Guarded because
 * `php kprnq update` loads api/ and dist/api/ in one process.
 */
if (!function_exists('ccrm_backfill_task_completion_attribution')) {

    /**
     * One-time, best-effort attribution for tasks completed before `completed_by`
     * was persisted (everything archived up to 1.6.41 shows "Unknown").
     *
     * The real completer was never recorded, so this is an ESTIMATE, not history.
     * It picks the most defensible name available, in order:
     *   1. `created_by` — who opened the task (NULL on pre-1.5 rows, which is why
     *      it cannot be the only source).
     *   2. `owner` — the primary assignee.
     *   3. any row in `task_assignees` — a secondary assignee.
     * Rows with none of the three keep NULL and go on rendering the neutral label.
     *
     * `completed_at` is deliberately NOT invented. That leaves backfilled rows as
     * the only ones with a completer but no timestamp, which is the signal the
     * archive uses to mark the name as estimated rather than recorded.
     *
     * Guarded by a settings marker so it runs exactly once: a task legitimately
     * reopened and left unfinished must not be re-stamped on the next sync.
     */
    function ccrm_backfill_task_completion_attribution(PDO $pdo): void {
        try {
            $done = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'TASK_COMPLETED_BY_BACKFILL'")->fetchColumn();
            if ($done !== false) {
                return; // Already run on this install.
            }

            // "Done" mirrors the frontend's isDoneState(): the literal 'done', or
            // whatever the operator named the last state in their own list.
            $statesRaw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'TASK_STATES'")->fetchColumn();
            $states = is_string($statesRaw) ? json_decode($statesRaw, true) : null;
            $lastState = (is_array($states) && $states) ? (string)end($states) : null;

            // COALESCE over the three candidate names; NULLIF keeps empty strings
            // from winning over a populated lower-priority column.
            $candidate = "COALESCE(NULLIF(t.`created_by`, ''), NULLIF(t.`owner`, ''), NULLIF(a.`user_name`, ''))";
            $sql =
                "UPDATE `tasks` t /* recurring-template: schema and migrations */
                 LEFT JOIN (
                     SELECT `task_id`, MIN(`user_name`) AS `user_name`
                     FROM `task_assignees` GROUP BY `task_id`
                 ) a ON a.`task_id` = t.`id`
                 SET t.`completed_by` = $candidate
                 WHERE t.`completed_by` IS NULL
                   AND (LOWER(t.`status`) = 'done'" . ($lastState !== null ? " OR t.`status` = ?" : "") . ")
                   AND $candidate IS NOT NULL";
            $stmt = $pdo->prepare($sql);
            $stmt->execute($lastState !== null ? [$lastState] : []);

            $mark = $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)");
            $mark->execute(['TASK_COMPLETED_BY_BACKFILL', (string)$stmt->rowCount()]);
        } catch (\Throwable $e) {
            // Never block a sync over a cosmetic backfill.
            error_log('[ccrm schema] completed_by backfill skipped: ' . $e->getMessage());
        }
    }
}

require_once __DIR__ . '/user_refs.php';

if (!function_exists('ccrm_task_people_add_columns')) {
    /**
     * The users.id columns beside the name columns of the task family. Idempotent; no data
     * is changed. Called by ccrm_apply_migrations() and, before its transaction, by sync.php
     * (column healing: a worker holding an old schema.php can stamp the fingerprint first).
     */
    function ccrm_task_people_add_columns(\PDO $pdo): void {
        $has = static function (string $table, string $column) use ($pdo): bool {
            $s = $pdo->prepare("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?");
            $s->execute([$table, $column]);
            return (int)$s->fetchColumn() > 0;
        };
        $tableExists = static function (string $table) use ($pdo): bool {
            $s = $pdo->prepare("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?");
            $s->execute([$table]);
            return (int)$s->fetchColumn() > 0;
        };
        if ($tableExists('tasks')) {
            if (!$has('tasks', 'owner_id')) {
                $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `owner_id` VARCHAR(50) NULL COMMENT 'users.id of the primary assignee; owner is its label' AFTER `owner`, ADD INDEX `idx_task_owner_id` (`owner_id`)");
            }
            if (!$has('tasks', 'created_by_id')) {
                $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `created_by_id` VARCHAR(50) NULL COMMENT 'users.id of the creator; created_by is its label' AFTER `created_by`, ADD INDEX `idx_task_created_by_id` (`created_by_id`)");
            }
            if (!$has('tasks', 'completed_by_id')) {
                $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `completed_by_id` VARCHAR(50) NULL COMMENT 'users.id of who finished it; completed_by is its label' AFTER `completed_by`");
            }
        }
        if ($tableExists('task_assignees') && !$has('task_assignees', 'user_id')) {
            $pdo->exec("ALTER TABLE `task_assignees` ADD COLUMN `user_id` VARCHAR(50) NULL COMMENT 'users.id; user_name is its label (last known name)' AFTER `user_name`, ADD INDEX `idx_task_assignees_user` (`user_id`)");
        }
        if ($tableExists('tickets') && !$has('tickets', 'watcher_ids_json')) {
            $pdo->exec("ALTER TABLE `tickets` ADD COLUMN `watcher_ids_json` TEXT NULL COMMENT 'JSON list aligned with watchers_json: users.id or null; watchers_json holds the labels' AFTER `watchers_json`");
        }
        if ($tableExists('task_reminder_log') && !$has('task_reminder_log', 'user_id')) {
            $pdo->exec("ALTER TABLE `task_reminder_log` ADD COLUMN `user_id` VARCHAR(50) NULL COMMENT 'users.id of the recipient; user_name is its label' AFTER `user_name`");
        }
        unset($GLOBALS['__ccrm_task_people_ready']);
    }

    /** The name columns the backfill resolves: [table, name column, id column, label]. */
    function ccrm_task_people_backfill_targets(): array {
        return [
            ['task_assignees', 'user_name', 'user_id', 'task assignee'],
            ['tasks', 'owner', 'owner_id', 'task owner'],
            ['tasks', 'created_by', 'created_by_id', 'task creator'],
            ['tasks', 'completed_by', 'completed_by_id', 'task completed by'],
            ['task_reminder_log', 'user_name', 'user_id', 'reminder log'],
        ];
    }

    /**
     * Fill the id columns from the stored names where the id is still NULL. Idempotent: a row
     * that already has an id is never touched, so a second run changes nothing.
     *
     * $accept lists the match kinds written: ['exact'] (one user with exactly that name; what the
     * automatic migration does) or ['exact', 'normalized'] (also one user once case, accents and
     * spacing are ignored, e.g. "David" -> "Dávid"; `php kprnq user-refs --apply` after the report
     * was read). Ambiguous and unmatched names are never written; they stay NULL with their name.
     * $exclude lists names to leave alone. With $apply false nothing is written (the report).
     *
     * @return array list of ['name', 'how', 'userId', 'userName', 'where' => [label => rows], 'written' => rows]
     */
    function ccrm_task_people_backfill(\PDO $pdo, array $accept = ['exact'], bool $apply = true, array $exclude = []): array {
        ccrm_user_ref_forget();
        $report = [];
        foreach (ccrm_task_people_backfill_targets() as [$table, $nameCol, $idCol, $label]) {
            try {
                $rows = $pdo->query("SELECT BINARY `$nameCol` AS `n`, COUNT(*) AS `c` FROM `$table` WHERE `$idCol` IS NULL AND `$nameCol` IS NOT NULL AND `$nameCol` <> '' GROUP BY BINARY `$nameCol`")->fetchAll(\PDO::FETCH_ASSOC); /* recurring-template: backfill covers templates and tasks alike */
            } catch (\Throwable $e) {
                continue; // table or column missing on this install
            }
            foreach ($rows as $r) {
                $name = (string)$r['n'];
                if (!isset($report[$name])) {
                    [$id, $how] = ccrm_user_ref_match($pdo, $name);
                    $report[$name] = [
                        'name' => $name, 'how' => $how, 'userId' => $id,
                        'userName' => $id !== null ? ccrm_user_ref_label($pdo, $id, null) : null,
                        'where' => [], 'written' => 0,
                    ];
                }
                $report[$name]['where'][$label] = ($report[$name]['where'][$label] ?? 0) + (int)$r['c'];
                $entry = $report[$name];
                if ($apply && $entry['userId'] !== null && in_array($entry['how'], $accept, true) && !in_array($name, $exclude, true)) {
                    $u = $pdo->prepare("UPDATE `$table` SET `$idCol` = ? WHERE `$idCol` IS NULL AND BINARY `$nameCol` = BINARY ?"); /* recurring-template: backfill covers templates and tasks alike */
                    $u->execute([$entry['userId'], $name]);
                    $report[$name]['written'] += $u->rowCount();
                }
            }
        }
        ksort($report);
        return array_values($report);
    }

    /**
     * tickets.watcher_ids_json for rows that have none yet: a stored user id, or the one user
     * whose name is exactly the stored name; anything else null (resolved at read time).
     * Idempotent: only rows with watcher_ids_json IS NULL are touched. Returns rows written.
     */
    function ccrm_ticket_watcher_ids_backfill(\PDO $pdo): int {
        $byId = []; $byName = [];
        foreach ($pdo->query("SELECT `id`, `name` FROM `users`")->fetchAll(\PDO::FETCH_ASSOC) as $u) {
            $byId[(string)$u['id']] = true;
            $byName[(string)$u['name']][] = (string)$u['id'];
        }
        $rows = $pdo->query("SELECT `id`, `watchers_json` FROM `tickets` WHERE `watcher_ids_json` IS NULL AND `watchers_json` IS NOT NULL AND `watchers_json` NOT IN ('', '[]')")->fetchAll(\PDO::FETCH_ASSOC);
        $upd = $pdo->prepare("UPDATE `tickets` SET `watcher_ids_json` = ? WHERE `id` = ? AND `watcher_ids_json` IS NULL");
        $n = 0;
        foreach ($rows as $r) {
            $list = json_decode((string)$r['watchers_json'], true);
            if (!is_array($list)) continue;
            $ids = [];
            foreach (array_values($list) as $w) {
                $w = is_scalar($w) ? (string)$w : '';
                $ids[] = isset($byId[$w]) ? $w : ((isset($byName[$w]) && count($byName[$w]) === 1) ? $byName[$w][0] : null);
            }
            $upd->execute([json_encode($ids), $r['id']]);
            $n += $upd->rowCount();
        }
        return $n;
    }

    /** Migration step: columns, then the exact-match backfill. Never blocks a sync. */
    function ccrm_migrate_task_people_ids(\PDO $pdo): void {
        try {
            ccrm_task_people_add_columns($pdo);
            ccrm_task_people_backfill($pdo, ['exact'], true);
            ccrm_ticket_watcher_ids_backfill($pdo);
        } catch (\Throwable $e) {
            error_log('[ccrm schema] task people ids skipped: ' . $e->getMessage());
        }
    }
}
