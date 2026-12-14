<?php
/**
 * Shared Task Activity, Reactions & Audit Diff Library.
 *
 * Isolates heavy comment streams and uploaded image paths from sync.php's
 * 5-second global poll while maintaining lightweight denormalized badges
 * (`tasks.comment_count`, `tasks.reactions_json`) without extra JOINs.
 *
 * All functions are guarded with function_exists() so dual-path loaders
 * (public/api vs api or update scripts) never trigger fatal redeclarations.
 */

if (!function_exists('ccrm_migrate_task_activities')) {
    function ccrm_migrate_task_activities(PDO $pdo): void {
        try {
            if (!ccrm_table_exists($pdo, 'task_activities')) {
                $pdo->exec(
                    "CREATE TABLE IF NOT EXISTS `task_activities` (
                      `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                      `task_id` VARCHAR(50) NOT NULL,
                      `kind` ENUM('comment', 'state_change') NOT NULL DEFAULT 'comment',
                      `event_type` VARCHAR(32) NULL,
                      `author_name` VARCHAR(100) NOT NULL DEFAULT '',
                      `body` TEXT NULL,
                      `meta_json` TEXT NULL,
                      `reactions_json` VARCHAR(1000) NULL,
                      `deleted_at` DATETIME NULL,
                      `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                      `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
                      INDEX `idx_ta_task_id` (`task_id`, `id`),
                      INDEX `idx_ta_task_updated` (`task_id`, `updated_at`)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
                );
            }
            if (ccrm_table_exists($pdo, 'tasks')) {
                if (!ccrm_column_exists($pdo, 'tasks', 'comment_count')) {
                    $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `comment_count` INT UNSIGNED NOT NULL DEFAULT 0");
                }
                if (!ccrm_column_exists($pdo, 'tasks', 'reactions_json')) {
                    $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `reactions_json` VARCHAR(1000) NULL");
                }
            }
        } catch (\Throwable $e) {
            error_log('[ccrm schema] task_activities migration skipped: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_normalize_reaction_map')) {
    /**
     * Normalize decoded reactions JSON to `array<string, list<string>>`.
     *
     * @return array<string, list<string>>
     */
    function ccrm_normalize_reaction_map($raw): array {
        if (is_string($raw) && $raw !== '') {
            $raw = json_decode($raw, true);
        }
        if (!is_array($raw)) {
            return [];
        }
        $clean = [];
        foreach ($raw as $emoji => $users) {
            if (!is_string($emoji) || !is_array($users)) {
                continue;
            }
            $e = trim($emoji);
            if ($e === '' || mb_strlen($e, 'UTF-8') > 16 || preg_match('/[\x00-\x1F\x7F\r\n\t ]/u', $e)) {
                continue;
            }
            $list = [];
            foreach ($users as $u) {
                $name = trim((string)$u);
                if ($name !== '' && !in_array($name, $list, true)) {
                    $list[] = $name;
                }
            }
            if (!empty($list)) {
                $clean[$e] = $list;
            }
        }
        return $clean;
    }
}

if (!function_exists('ccrm_toggle_reaction_map')) {
    /**
     * Toggle a user's emoji reaction in a JSON map string.
     * Enforces bounded distinct emojis (max 12) and VARCHAR(1000) byte limit.
     *
     * @return array{json: ?string, map: array<string, list<string>>}
     */
    function ccrm_toggle_reaction_map(?string $rawJson, string $emoji, string $userName, ?string $userId = null, ?\PDO $pdo = null): array {
        $e = trim($emoji);
        if ($e === '' || mb_strlen($e, 'UTF-8') > 16 || preg_match('/[\x00-\x1F\x7F\r\n\t ]/u', $e)) {
            throw new \InvalidArgumentException('Invalid emoji reaction.');
        }
        $actor = trim($userName);
        if ($actor === '') {
            throw new \InvalidArgumentException('Invalid user name.');
        }

        $map = ccrm_normalize_reaction_map($rawJson);
        $current = $map[$e] ?? [];
        // With a user id (and a connection to resolve legacy entries) the reaction is stored as the
        // id; an entry written as a NAME before (and still readable) that resolves to this user
        // counts as the same person, so toggling removes it instead of adding a duplicate.
        $isActor = static fn($u) => $u === $actor;
        $actorRef = $actor;
        if ($userId !== null && $userId !== '' && $pdo !== null) {
            require_once __DIR__ . '/task_people.php';
            $actorRef = $userId;
            $isActor = static function ($u) use ($pdo, $userId, $actor): bool {
                $u = (string)$u;
                if ($u === $userId) return true;
                if (ccrm_user_ref_exists($pdo, $u)) return false; // another user's id
                return ccrm_user_ref_match($pdo, $u)[0] === $userId || $u === $actor;
            };
        }
        if (array_filter($current, $isActor)) {
            $next = array_values(array_filter($current, static fn($u) => !$isActor($u)));
            if (empty($next)) {
                unset($map[$e]);
            } else {
                $map[$e] = $next;
            }
        } else {
            if (!isset($map[$e]) && count($map) >= 12) {
                throw new \InvalidArgumentException('Maximum 12 reaction types per item reached.');
            }
            $current[] = $actorRef;
            $map[$e] = $current;
        }

        if (empty($map)) {
            return ['json' => null, 'map' => []];
        }
        $encoded = json_encode($map, JSON_UNESCAPED_UNICODE);
        if ($encoded === false || strlen($encoded) > 950) {
            throw new \InvalidArgumentException('Reaction list limit reached.');
        }
        return ['json' => $encoded, 'map' => $map];
    }
}

if (!function_exists('ccrm_record_task_created')) {
    function ccrm_record_task_created(PDO $pdo, string $taskId, ?string $actorName): void {
        if ($taskId === '') return;
        try {
            $actor = trim((string)$actorName);
            $pdo->prepare(
                "INSERT INTO `task_activities` (`task_id`, `kind`, `event_type`, `author_name`, `meta_json`)
                 VALUES (?, 'state_change', 'created', ?, '{}')"
            )->execute([$taskId, mb_substr($actor, 0, 100, 'UTF-8')]);
        } catch (\Throwable $e) {
            error_log('[ccrm task_activity] record_created failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_record_task_changes')) {
    /**
     * Compare key task fields before vs after a save and batch-insert state_change
     * audit rows in a single INSERT query. Writes nothing when nothing changed.
     */
    function ccrm_record_task_changes(PDO $pdo, string $taskId, array $before, array $after, ?string $actorName): void {
        if ($taskId === '') return;
        try {
            $events = [];

            $oldStatus = trim((string)($before['status'] ?? ''));
            $newStatus = trim((string)($after['status'] ?? ''));
            if ($oldStatus !== '' && $newStatus !== '' && $oldStatus !== $newStatus) {
                $events[] = ['status', ['from' => $oldStatus, 'to' => $newStatus]];
            }

            $oldPrio = trim((string)($before['priority'] ?? ''));
            $newPrio = trim((string)($after['priority'] ?? ''));
            if ($oldPrio !== '' && $newPrio !== '' && $oldPrio !== $newPrio) {
                $events[] = ['priority', ['from' => $oldPrio, 'to' => $newPrio]];
            }

            $oldDead = substr(trim((string)($before['deadline'] ?? '')), 0, 10);
            $newDead = substr(trim((string)($after['deadline'] ?? '')), 0, 10);
            if ($oldDead !== '' && $newDead !== '' && $oldDead !== $newDead) {
                $events[] = ['deadline', ['from' => $oldDead, 'to' => $newDead, 'postponed' => ($newDead > $oldDead)]];
            }

            if (array_key_exists('assignees', $before) && array_key_exists('assignees', $after)) {
                $norm = static function ($list): array {
                    if (!is_array($list)) return [];
                    $out = [];
                    foreach ($list as $n) {
                        $t = trim((string)$n);
                        if ($t !== '' && !in_array($t, $out, true)) $out[] = $t;
                    }
                    return $out;
                };
                $oldAss = $norm($before['assignees']);
                $newAss = $norm($after['assignees']);
                $added = array_values(array_diff($newAss, $oldAss));
                $removed = array_values(array_diff($oldAss, $newAss));
                if (!empty($added) || !empty($removed)) {
                    $events[] = ['assignees', ['added' => $added, 'removed' => $removed]];
                }
            }

            if (array_key_exists('archived', $before) && array_key_exists('archived', $after)) {
                $oldArch = !empty($before['archived']);
                $newArch = !empty($after['archived']);
                if ($oldArch !== $newArch) {
                    $events[] = ['archived', ['archived' => $newArch]];
                }
            }

            if (array_key_exists('conclusion', $after)) {
                $oldConc = trim((string)($before['conclusion'] ?? ''));
                $newConc = trim((string)($after['conclusion'] ?? ''));
                if ($newConc !== '' && $oldConc !== $newConc) {
                    $concMeta = ['text' => mb_substr($newConc, 0, 240, 'UTF-8')];
                    // Stored through an AI assistant (the MCP passes conclusion_source = 'ai'): the timeline says so.
                    if (($after['conclusion_source'] ?? null) === 'ai') $concMeta['via'] = 'ai';
                    $events[] = ['conclusion', $concMeta];
                }
            }

            if (empty($events)) {
                return;
            }

            $actor = mb_substr(trim((string)$actorName), 0, 100, 'UTF-8');
            $placeholders = [];
            $params = [];
            foreach ($events as [$evType, $meta]) {
                $placeholders[] = "(?, 'state_change', ?, ?, ?)";
                $params[] = $taskId;
                $params[] = $evType;
                $params[] = $actor;
                $params[] = json_encode($meta, JSON_UNESCAPED_UNICODE) ?: '{}';
            }

            $sql = "INSERT INTO `task_activities` (`task_id`, `kind`, `event_type`, `author_name`, `meta_json`) VALUES "
                 . implode(', ', $placeholders);
            $pdo->prepare($sql)->execute($params);
        } catch (\Throwable $e) {
            error_log('[ccrm task_activity] record_changes failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_extract_task_upload_paths')) {
    /**
     * Extract validated relative task-chat upload paths (`YYYY-MM/ta_<hex>.<ext>`)
     * from a `task_activities.meta_json` payload so path traversal is impossible.
     *
     * @return string[]
     */
    function ccrm_extract_task_upload_paths(?string $metaJson): array {
        if (!is_string($metaJson) || $metaJson === '') return [];
        $meta = json_decode($metaJson, true);
        if (!is_array($meta) || empty($meta['images']) || !is_array($meta['images'])) {
            return [];
        }
        $paths = [];
        foreach ($meta['images'] as $img) {
            if (!is_array($img) || empty($img['url']) || !is_string($img['url'])) continue;
            if (preg_match('#^/uploads/tasks/(\d{4}-\d{2}/ta_[a-f0-9]{16}\.(?:png|jpe?g|webp|gif))$#i', $img['url'], $m)) {
                $paths[] = $m[1];
            }
        }
        return $paths;
    }
}

if (!function_exists('ccrm_unlink_task_activity_files')) {
    /** @param string[] $relPaths */
    function ccrm_unlink_task_activity_files(array $relPaths): void {
        if (empty($relPaths) || !function_exists('ccrm_uploads_dir')) return;
        $baseDir = ccrm_uploads_dir() . 'tasks/';
        foreach (array_unique($relPaths) as $rel) {
            if (!preg_match('#^\d{4}-\d{2}/ta_[a-f0-9]{16}\.(?:png|jpe?g|webp|gif)$#i', $rel)) {
                continue;
            }
            $full = $baseDir . $rel;
            if (is_file($full)) {
                @unlink($full);
            }
        }
    }
}

if (!function_exists('ccrm_delete_task_activities')) {
    /**
     * Remove all task_activities rows and uploaded chat images for deleted tasks.
     * @param string[] $taskIds
     */
    function ccrm_delete_task_activities(PDO $pdo, array $taskIds): void {
        $ids = array_values(array_unique(array_filter(array_map('strval', $taskIds), static fn($v) => trim($v) !== '')));
        if (empty($ids)) return;
        try {
            if (!ccrm_table_exists($pdo, 'task_activities')) return;
            $ph = implode(',', array_fill(0, count($ids), '?'));
            $stmt = $pdo->prepare("SELECT `meta_json` FROM `task_activities` WHERE `task_id` IN ({$ph}) AND `meta_json` IS NOT NULL");
            $stmt->execute($ids);
            $relPaths = [];
            while ($raw = $stmt->fetchColumn()) {
                foreach (ccrm_extract_task_upload_paths(is_string($raw) ? $raw : null) as $p) {
                    $relPaths[] = $p;
                }
            }
            $pdo->prepare("DELETE FROM `task_activities` WHERE `task_id` IN ({$ph})")->execute($ids);
            ccrm_unlink_task_activity_files($relPaths);
        } catch (\Throwable $e) {
            error_log('[ccrm task_activity] delete_task_activities skipped: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_notify_task_comment')) {
    /**
     * Notify task followers (task_comment) and @mentioned users (mention) through the task
     * notification dispatcher: in-app, push and e-mail as each recipient's preferences allow.
     */
    function ccrm_notify_task_comment(PDO $pdo, string $taskId, string $authorName, string $body, array $images = []): void {
        require_once __DIR__ . '/notifications_lib.php';
        ccrm_notify_task_comment_event($pdo, $taskId, $authorName, $body, $images);
    }
}
