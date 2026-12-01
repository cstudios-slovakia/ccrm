<?php
/**
 * Unified Persistent Notifications & Task Followers Library.
 *
 * All functions are guarded with function_exists() so dual-path loaders
 * (public/api vs api or schema migrations) never trigger fatal redeclarations.
 */

if (!function_exists('ccrm_migrate_notifications')) {
    function ccrm_migrate_notifications(PDO $pdo): void {
        try {
            $pdo->exec(
                "CREATE TABLE IF NOT EXISTS `notifications` (
                  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                  `user_id` VARCHAR(64) NOT NULL,
                  `actor_name` VARCHAR(100) NOT NULL DEFAULT '',
                  `kind` VARCHAR(24) NOT NULL,
                  `entity_type` VARCHAR(24) NOT NULL,
                  `entity_id` VARCHAR(80) NOT NULL DEFAULT '',
                  `title` VARCHAR(255) NOT NULL,
                  `body` VARCHAR(320) NOT NULL DEFAULT '',
                  `url` VARCHAR(255) NOT NULL DEFAULT '/#tasks',
                  `is_read` TINYINT(1) NOT NULL DEFAULT 0,
                  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                  INDEX `idx_notif_user_read_id` (`user_id`, `is_read`, `id`),
                  INDEX `idx_notif_user_id` (`user_id`, `id`)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
            );
            $pdo->exec(
                "CREATE TABLE IF NOT EXISTS `task_followers` (
                  `task_id` VARCHAR(50) NOT NULL,
                  `user_id` VARCHAR(64) NOT NULL,
                  `following` TINYINT(1) NOT NULL DEFAULT 1,
                  PRIMARY KEY (`task_id`, `user_id`)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
            );
        } catch (\Throwable $e) {
            error_log('[ccrm schema] notifications migration skipped: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_notif_system_language')) {
    function ccrm_notif_system_language(PDO $pdo): string {
        $sysLang = 'sk';
        try {
            $val = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'SYSTEM_LANGUAGE' LIMIT 1")->fetchColumn();
            if (is_string($val)) {
                $clean = strtolower(trim($val, "\" \t"));
                if (in_array($clean, ['en', 'sk', 'hu'], true)) {
                    $sysLang = $clean;
                }
            }
        } catch (\Throwable $e) {}
        return $sysLang;
    }
}

if (!function_exists('ccrm_notif_load_users')) {
    /**
     * Load all users indexed by lowercase name, lowercase email, and id.
     *
     * @return array{byId: array<string, array>, byKey: array<string, array>, list: array<int, array>, sysLang: string}
     */
    function ccrm_notif_load_users(PDO $pdo): array {
        $sysLang = ccrm_notif_system_language($pdo);
        $byId = [];
        $byKey = [];
        $list = [];
        try {
            $stmt = $pdo->query("SELECT `id`, `name`, `email`, `metadata_json` FROM `users`");
            if ($stmt) {
                foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $u) {
                    $id = trim((string)($u['id'] ?? ''));
                    $name = trim((string)($u['name'] ?? ''));
                    $email = trim((string)($u['email'] ?? ''));
                    if ($id === '' || ($name === '' && $email === '')) continue;
                    $meta = json_decode((string)($u['metadata_json'] ?? ''), true);
                    $lang = (is_array($meta) && !empty($meta['language']) && in_array($meta['language'], ['en', 'sk', 'hu'], true))
                        ? $meta['language']
                        : $sysLang;
                    $entry = [
                        'id' => $id,
                        'name' => $name !== '' ? $name : $email,
                        'email' => $email,
                        'lang' => $lang,
                    ];
                    $byId[$id] = $entry;
                    if ($name !== '') {
                        $byKey[mb_strtolower($name, 'UTF-8')] = $entry;
                    }
                    if ($email !== '') {
                        $byKey[mb_strtolower($email, 'UTF-8')] = $entry;
                    }
                    $list[] = $entry;
                }
            }
        } catch (\Throwable $e) {
            error_log('[ccrm notifications] load_users failed: ' . $e->getMessage());
        }
        return ['byId' => $byId, 'byKey' => $byKey, 'list' => $list, 'sysLang' => $sysLang];
    }
}

if (!function_exists('ccrm_notif_resolve_user')) {
    function ccrm_notif_resolve_user(array $directory, ?string $needle): ?array {
        $raw = trim((string)($needle ?? ''));
        if ($raw === '') return null;
        if (isset($directory['byId'][$raw])) return $directory['byId'][$raw];
        $lower = mb_strtolower($raw, 'UTF-8');
        return $directory['byKey'][$lower] ?? null;
    }
}

if (!function_exists('ccrm_notif_plain_text')) {
    /**
     * Convert HTML, BlockEditor JSON blocks, or markdown-ish text into plain text
     * so @mentions and excerpts work uniformly across every editor.
     */
    function ccrm_notif_plain_text(?string $raw): string {
        $s = trim((string)($raw ?? ''));
        if ($s === '') return '';
        if ($s[0] === '[' || $s[0] === '{') {
            $decoded = json_decode($s, true);
            if (is_array($decoded)) {
                $parts = [];
                $walk = static function ($node) use (&$walk, &$parts): void {
                    if (is_string($node)) {
                        $t = trim($node);
                        if ($t !== '') $parts[] = $t;
                        return;
                    }
                    if (!is_array($node)) return;
                    foreach (['content', 'text', 'caption', 'title'] as $k) {
                        if (isset($node[$k])) {
                            if (is_string($node[$k])) {
                                $t = trim($node[$k]);
                                if ($t !== '') $parts[] = $t;
                            } elseif (is_array($node[$k])) {
                                $walk($node[$k]);
                            }
                        }
                    }
                    if (isset($node['items']) && is_array($node['items'])) {
                        $walk($node['items']);
                    }
                    if (isset($node['children']) && is_array($node['children'])) {
                        $walk($node['children']);
                    }
                    if (array_is_list($node)) {
                        foreach ($node as $child) {
                            if (is_array($child) || is_string($child)) {
                                $walk($child);
                            }
                        }
                    }
                };
                $walk($decoded);
                if (!empty($parts)) {
                    $s = implode(' ', $parts);
                }
            }
        }
        $s = preg_replace('#<(br|p|div|li|tr|h[1-6])\b[^>]*>#i', ' ', $s);
        $s = strip_tags((string)$s);
        $s = html_entity_decode($s, ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $s = preg_replace('/\s+/u', ' ', trim($s));
        return (string)$s;
    }
}

if (!function_exists('ccrm_notif_excerpt')) {
    function ccrm_notif_excerpt(?string $raw, int $maxLen = 220): string {
        $plain = ccrm_notif_plain_text($raw);
        if (mb_strlen($plain, 'UTF-8') > $maxLen) {
            return mb_substr($plain, 0, $maxLen - 1, 'UTF-8') . '…';
        }
        return $plain;
    }
}

if (!function_exists('ccrm_extract_mentioned_users')) {
    /**
     * Extract @Name mentions cleanly against the known user directory.
     * - Longest user name wins first so "@Peter Novak" doesn't also trigger "@Peter".
     * - Ignores email addresses (requires start-of-string or non-identifier char before "@").
     * - Requires whitespace, punctuation, or end-of-string immediately after the name.
     *
     * @param array<int, array> $userList
     * @return array<string, array> keyed by user_id
     */
    function ccrm_extract_mentioned_users(?string $rawText, array $userList, ?string $excludeActor = null): array {
        $text = ccrm_notif_plain_text($rawText);
        if ($text === '' || strpos($text, '@') === false || empty($userList)) {
            return [];
        }

        $candidates = array_values(array_filter($userList, static function ($u) {
            return !empty($u['id']) && trim((string)($u['name'] ?? '')) !== '';
        }));
        usort($candidates, static function ($a, $b) {
            return mb_strlen($b['name'], 'UTF-8') <=> mb_strlen($a['name'], 'UTF-8');
        });

        $excludeLower = mb_strtolower(trim((string)($excludeActor ?? '')), 'UTF-8');
        $found = [];
        $claimedSpans = [];

        foreach ($candidates as $u) {
            $uName = trim((string)$u['name']);
            $uId = (string)$u['id'];
            if ($excludeLower !== '' && ($excludeLower === mb_strtolower($uName, 'UTF-8') || $excludeLower === mb_strtolower((string)($u['email'] ?? ''), 'UTF-8') || $excludeActor === $uId)) {
                continue;
            }
            $pattern = '/(?<![\p{L}\p{N}._-])@' . preg_quote($uName, '/') . '(?![\p{L}\p{N}_])/iu';
            if (preg_match_all($pattern, $text, $matches, PREG_OFFSET_CAPTURE)) {
                foreach ($matches[0] as [$matchStr, $byteOffset]) {
                    $spanStart = (int)$byteOffset;
                    $spanEnd = $spanStart + strlen($matchStr);
                    $overlaps = false;
                    foreach ($claimedSpans as [$cs, $ce]) {
                        if ($spanStart < $ce && $spanEnd > $cs) {
                            $overlaps = true;
                            break;
                        }
                    }
                    if (!$overlaps) {
                        $claimedSpans[] = [$spanStart, $spanEnd];
                        $found[$uId] = $u;
                        break;
                    }
                }
            }
        }
        return $found;
    }
}

if (!function_exists('ccrm_extract_new_mentions')) {
    /**
     * Return only users mentioned in $afterText who were NOT already mentioned in $beforeText.
     *
     * @return array<string, array> keyed by user_id
     */
    function ccrm_extract_new_mentions(?string $beforeText, ?string $afterText, array $userList, ?string $excludeActor = null): array {
        $after = ccrm_extract_mentioned_users($afterText, $userList, $excludeActor);
        if (empty($after)) return [];
        $before = ccrm_extract_mentioned_users($beforeText, $userList, $excludeActor);
        if (empty($before)) return $after;
        return array_diff_key($after, $before);
    }
}

if (!function_exists('ccrm_task_auto_follow')) {
    /**
     * Auto-subscribe a user to task comments unless they previously unfollowed
     * (INSERT IGNORE preserves any explicit following = 0 row).
     */
    function ccrm_task_auto_follow(PDO $pdo, string $taskId, ?string $userId): void {
        $uid = trim((string)$userId);
        if ($taskId === '' || $uid === '') return;
        try {
            $pdo->prepare(
                "INSERT IGNORE INTO `task_followers` (`task_id`, `user_id`, `following`) VALUES (?, ?, 1)"
            )->execute([$taskId, $uid]);
        } catch (\Throwable $e) {
            error_log('[ccrm notifications] task_auto_follow failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_task_resolve_follower_ids')) {
    /**
     * Effective follower user IDs for a task:
     * union of (owner, created_by, task_assignees, task_followers.following = 1)
     * minus (task_followers.following = 0).
     *
     * @return string[]
     */
    function ccrm_task_resolve_follower_ids(PDO $pdo, string $taskId, ?array $directory = null): array {
        if ($taskId === '') return [];
        $directory = $directory ?? ccrm_notif_load_users($pdo);

        $implicitNames = [];
        try {
            $tStmt = $pdo->prepare(
                "SELECT `owner`, `created_by` FROM `tasks` WHERE `id` = ? AND `task_kind` IS NULL LIMIT 1" /* recurring-template: single real task */
            );
            $tStmt->execute([$taskId]);
            $tRow = $tStmt->fetch(PDO::FETCH_ASSOC);
            if ($tRow) {
                if (!empty($tRow['owner'])) $implicitNames[] = (string)$tRow['owner'];
                if (!empty($tRow['created_by'])) $implicitNames[] = (string)$tRow['created_by'];
            }
            $aStmt = $pdo->prepare("SELECT `user_name` FROM `task_assignees` WHERE `task_id` = ?");
            $aStmt->execute([$taskId]);
            foreach ($aStmt->fetchAll(PDO::FETCH_COLUMN) ?: [] as $nm) {
                if (trim((string)$nm) !== '') $implicitNames[] = (string)$nm;
            }
        } catch (\Throwable $e) {}

        $followerMap = [];
        foreach ($implicitNames as $nm) {
            $u = ccrm_notif_resolve_user($directory, $nm);
            if ($u) {
                $followerMap[$u['id']] = true;
            }
        }

        try {
            $fStmt = $pdo->prepare("SELECT `user_id`, `following` FROM `task_followers` WHERE `task_id` = ?");
            $fStmt->execute([$taskId]);
            foreach ($fStmt->fetchAll(PDO::FETCH_ASSOC) ?: [] as $row) {
                $uid = trim((string)$row['user_id']);
                if ($uid === '') continue;
                if ((int)$row['following'] === 1) {
                    $followerMap[$uid] = true;
                } else {
                    unset($followerMap[$uid]);
                }
            }
        } catch (\Throwable $e) {}

        return array_keys($followerMap);
    }
}

if (!function_exists('ccrm_task_is_following')) {
    function ccrm_task_is_following(PDO $pdo, string $taskId, string $userId, ?array $directory = null): bool {
        if ($taskId === '' || $userId === '') return false;
        try {
            $stmt = $pdo->prepare("SELECT `following` FROM `task_followers` WHERE `task_id` = ? AND `user_id` = ? LIMIT 1");
            $stmt->execute([$taskId, $userId]);
            $explicit = $stmt->fetchColumn();
            if ($explicit !== false) {
                return (int)$explicit === 1;
            }
        } catch (\Throwable $e) {}
        $followers = ccrm_task_resolve_follower_ids($pdo, $taskId, $directory);
        return in_array($userId, $followers, true);
    }
}

if (!function_exists('ccrm_task_toggle_follow')) {
    function ccrm_task_toggle_follow(PDO $pdo, string $taskId, string $userId): bool {
        $next = !ccrm_task_is_following($pdo, $taskId, $userId);
        $pdo->prepare(
            "INSERT INTO `task_followers` (`task_id`, `user_id`, `following`)
             VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE `following` = VALUES(`following`)"
        )->execute([$taskId, $userId, $next ? 1 : 0]);
        return $next;
    }
}

if (!function_exists('ccrm_notif_push_title')) {
    function ccrm_notif_push_title(string $kind, string $entityTitle, string $lang): string {
        $t = static fn(string $en, string $sk, string $hu): string => $lang === 'sk' ? $sk : ($lang === 'hu' ? $hu : $en);
        $prefix = match ($kind) {
            'task_assigned' => $t('New Task Assigned', 'Nová priradená úloha', 'Új feladat kijelölve'),
            'task_completed' => $t('Task Completed', 'Úloha dokončená', 'Feladat befejezve'),
            'task_comment' => $t('New comment on task', 'Nový komentár k úlohe', 'Új hozzászólás a feladathoz'),
            'chat_mention' => $t('Tagged in chat', 'Označenie v chate', 'Megjelölés a csevegésben'),
            default => $t('You were mentioned', 'Spomenuli vás', 'Megemlítettek'),
        };
        return trim($entityTitle) !== '' ? ($prefix . ': ' . trim($entityTitle)) : $prefix;
    }
}

if (!function_exists('ccrm_create_notifications')) {
    /**
     * Persist one notification row per recipient and optionally dispatch Web Push.
     * ponytail: no retention cron; add periodic prune when notifications exceeds ~100k rows.
     *
     * @param array<int|string, array> $recipientUsers
     * @param array{kind:string,entityType:string,entityId:string,title:string,body?:string,url:string,actorName?:string} $event
     */
    function ccrm_create_notifications(PDO $pdo, array $recipientUsers, array $event, bool $sendPush = true): int {
        if (empty($recipientUsers)) return 0;

        $kind = substr(trim((string)($event['kind'] ?? 'mention')), 0, 24);
        $entityType = substr(trim((string)($event['entityType'] ?? 'task')), 0, 24);
        $entityId = substr(trim((string)($event['entityId'] ?? '')), 0, 80);
        $title = mb_substr(trim((string)($event['title'] ?? 'CCRM')), 0, 255, 'UTF-8');
        $body = ccrm_notif_excerpt((string)($event['body'] ?? ''), 300);
        $url = substr(trim((string)($event['url'] ?? '/#tasks')), 0, 255);
        $actorRaw = trim((string)($event['actorName'] ?? ''));
        $actorName = $actorRaw;
        if ($actorRaw !== '') {
            $dir = ccrm_notif_load_users($pdo);
            if ($resolvedActor = ccrm_notif_resolve_user($dir, $actorRaw)) {
                $actorName = (string)$resolvedActor['name'];
            }
        }
        $actorName = mb_substr($actorName, 0, 100, 'UTF-8');
        $actorLower = mb_strtolower($actorName, 'UTF-8');
        $actorRawLower = mb_strtolower($actorRaw, 'UTF-8');

        $seen = [];
        $ins = $pdo->prepare(
            "INSERT INTO `notifications` (`user_id`, `actor_name`, `kind`, `entity_type`, `entity_id`, `title`, `body`, `url`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        );

        if ($sendPush) {
            require_once __DIR__ . '/webpush.php';
        }

        $created = 0;
        foreach ($recipientUsers as $u) {
            $uid = trim((string)($u['id'] ?? ''));
            $uName = trim((string)($u['name'] ?? ''));
            $uEmail = trim((string)($u['email'] ?? ''));
            if ($uid === '' || isset($seen[$uid])) continue;
            $uKeys = [mb_strtolower($uid, 'UTF-8'), mb_strtolower($uName, 'UTF-8'), mb_strtolower($uEmail, 'UTF-8')];
            if (($actorLower !== '' && in_array($actorLower, $uKeys, true)) || ($actorRawLower !== '' && in_array($actorRawLower, $uKeys, true))) {
                continue;
            }
            $seen[$uid] = true;

            try {
                $ins->execute([$uid, $actorName, $kind, $entityType, $entityId, $title, $body, $url]);
                $notifId = (int)$pdo->lastInsertId();
                $created++;

                if ($sendPush) {
                    $lang = (string)($u['lang'] ?? 'sk');
                    $pushTitle = ccrm_notif_push_title($kind, $title, $lang);
                    $pushBody = ($actorName !== '' ? $actorName . ': ' : '') . ($body !== '' ? $body : $title);
                    $pushExtra = [
                        'notificationId' => $notifId,
                        'entityType' => $entityType,
                        'entityId' => $entityId,
                        'kind' => $kind,
                        'url' => $url,
                    ];
                    // Match subscriptions stored under user_id or legacy user_name/user_email.
                    $res = ccrm_send_push_notification($pdo, $uid, $pushTitle, $pushBody, $url, $pushExtra);
                    if (($res['total'] ?? 0) === 0 && $uName !== '') {
                        ccrm_send_push_notification($pdo, $uName, $pushTitle, $pushBody, $url, $pushExtra);
                    }
                }
            } catch (\Throwable $e) {
                error_log('[ccrm notifications] insert/push failed for ' . $uid . ': ' . $e->getMessage());
            }
        }
        return $created;
    }
}

if (!function_exists('ccrm_notify_mentions')) {
    /**
     * Detect newly added @mentions between $beforeText and $afterText and send
     * Sidebar + Push notifications (no email). Fail-soft, never throws.
     */
    function ccrm_notify_mentions(
        PDO $pdo,
        string $entityType,
        string $entityId,
        string $title,
        string $url,
        ?string $actorName,
        ?string $beforeText,
        ?string $afterText,
        string $kind = 'mention'
    ): void {
        try {
            if (strpos((string)$afterText, '@') === false) return;
            $dir = ccrm_notif_load_users($pdo);
            $mentioned = ccrm_extract_new_mentions($beforeText, $afterText, $dir['list'], $actorName);
            if (empty($mentioned)) return;

            ccrm_create_notifications($pdo, $mentioned, [
                'kind' => $kind,
                'entityType' => $entityType,
                'entityId' => $entityId,
                'title' => $title !== '' ? $title : ucfirst($entityType),
                'body' => (string)$afterText,
                'url' => $url,
                'actorName' => (string)($actorName ?? ''),
            ], true);
        } catch (\Throwable $e) {
            error_log('[ccrm notifications] notify_mentions failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_notify_task_comment_event')) {
    /**
     * Notify task followers and @mentioned users of a new task comment (Sidebar + Push, no email).
     * Deduplicates so anyone both following AND @mentioned receives a single chat_mention notification.
     */
    function ccrm_notify_task_comment_event(PDO $pdo, string $taskId, string $authorName, string $body, array $images = []): void {
        try {
            $tStmt = $pdo->prepare(
                "SELECT `id`, `title`, `owner`, `created_by` FROM `tasks` WHERE `id` = ? AND `task_kind` IS NULL LIMIT 1" /* recurring-template: comment notification */
            );
            $tStmt->execute([$taskId]);
            $taskRow = $tStmt->fetch(PDO::FETCH_ASSOC);
            if (!$taskRow) return;

            $dir = ccrm_notif_load_users($pdo);
            if ($authorUser = ccrm_notif_resolve_user($dir, $authorName)) {
                ccrm_task_auto_follow($pdo, $taskId, $authorUser['id']);
            }

            $mentioned = ccrm_extract_mentioned_users($body, $dir['list'], $authorName);
            foreach ($mentioned as $mu) {
                ccrm_task_auto_follow($pdo, $taskId, $mu['id']);
            }

            $followerIds = ccrm_task_resolve_follower_ids($pdo, $taskId, $dir);
            $followerUsers = [];
            foreach ($followerIds as $fid) {
                if (isset($mentioned[$fid]) || !isset($dir['byId'][$fid])) continue;
                $followerUsers[$fid] = $dir['byId'][$fid];
            }

            $preview = trim($body);
            if ($preview === '' && !empty($images)) {
                $preview = '[Image]';
            }
            $url = '/#task-' . rawurlencode($taskId);
            $taskTitle = (string)($taskRow['title'] ?? 'Task');

            if (!empty($mentioned)) {
                ccrm_create_notifications($pdo, $mentioned, [
                    'kind' => 'chat_mention',
                    'entityType' => 'task',
                    'entityId' => $taskId,
                    'title' => $taskTitle,
                    'body' => $preview,
                    'url' => $url,
                    'actorName' => $authorName,
                ], true);
            }
            if (!empty($followerUsers)) {
                ccrm_create_notifications($pdo, $followerUsers, [
                    'kind' => 'task_comment',
                    'entityType' => 'task',
                    'entityId' => $taskId,
                    'title' => $taskTitle,
                    'body' => $preview,
                    'url' => $url,
                    'actorName' => $authorName,
                ], true);
            }
        } catch (\Throwable $e) {
            error_log('[ccrm notifications] task_comment failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_notify_task_assigned_event')) {
    /**
     * Persist task_assigned Sidebar notifications, auto-follow assignees, and send Push
     * for ALL priorities (low, medium, high). Email remains handled separately for medium/high.
     */
    function ccrm_notify_task_assigned_event(PDO $pdo, array $task, ?string $actorName = null): void {
        try {
            $taskId = trim((string)($task['id'] ?? ''));
            $dir = ccrm_notif_load_users($pdo);
            $actor = trim((string)($actorName ?: ($task['createdBy'] ?? 'Team')));

            if ($actorUser = ccrm_notif_resolve_user($dir, $actor)) {
                ccrm_task_auto_follow($pdo, $taskId, $actorUser['id']);
            }

            $recipients = [];
            $candidates = [];
            if (!empty($task['owner'])) $candidates[] = trim((string)$task['owner']);
            if (!empty($task['assignedUsers']) && is_array($task['assignedUsers'])) {
                foreach ($task['assignedUsers'] as $u) {
                    $c = trim((string)$u);
                    if ($c !== '') $candidates[] = $c;
                }
            }
            foreach (array_unique($candidates) as $cand) {
                $u = ccrm_notif_resolve_user($dir, $cand);
                if ($u) {
                    ccrm_task_auto_follow($pdo, $taskId, $u['id']);
                    $recipients[$u['id']] = $u;
                }
            }
            if (empty($recipients)) return;

            $taskTitle = (string)($task['title'] ?? 'Task');
            $deadline = !empty($task['deadline']) ? (' · ' . (string)$task['deadline']) : '';
            $body = ccrm_notif_excerpt((string)($task['description'] ?? ''), 180);
            if ($body === '') {
                $body = trim($taskTitle . $deadline);
            } elseif ($deadline !== '') {
                $body = trim($body . $deadline);
            }

            $url = $taskId !== '' ? ('/#task-' . rawurlencode($taskId)) : '/#tasks';
            ccrm_create_notifications($pdo, $recipients, [
                'kind' => 'task_assigned',
                'entityType' => 'task',
                'entityId' => $taskId,
                'title' => $taskTitle,
                'body' => $body,
                'url' => $url,
                'actorName' => $actor,
            ], true);
        } catch (\Throwable $e) {
            error_log('[ccrm notifications] task_assigned failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_notify_task_completed_event')) {
    /**
     * Persist task_completed Sidebar notification for all effective task followers
     * (creator, owner, assignees, manual/comment followers, excluding explicit unfollows
     * and the actor who closed the task) and send Web Push.
     */
    function ccrm_notify_task_completed_event(PDO $pdo, array $task, ?string $completerName = null): void {
        try {
            $taskId = trim((string)($task['id'] ?? ''));
            $completer = trim((string)($completerName ?: ($task['completedBy'] ?? 'Someone')));
            $dir = ccrm_notif_load_users($pdo);

            $recipients = [];
            if ($taskId !== '') {
                foreach (ccrm_task_resolve_follower_ids($pdo, $taskId, $dir) as $fid) {
                    if (isset($dir['byId'][$fid])) {
                        $recipients[$fid] = $dir['byId'][$fid];
                    }
                }
            }
            if (empty($recipients) && !empty($task['createdBy'])) {
                if ($cu = ccrm_notif_resolve_user($dir, (string)$task['createdBy'])) {
                    $recipients[$cu['id']] = $cu;
                }
            }
            if (empty($recipients)) return;

            $url = $taskId !== '' ? ('/#task-' . rawurlencode($taskId)) : '/#tasks';
            ccrm_create_notifications($pdo, $recipients, [
                'kind' => 'task_completed',
                'entityType' => 'task',
                'entityId' => $taskId,
                'title' => (string)($task['title'] ?? 'Task'),
                'body' => !empty($task['conclusion']) ? (string)$task['conclusion'] : (string)($task['title'] ?? ''),
                'url' => $url,
                'actorName' => $completer,
            ], true);
        } catch (\Throwable $e) {
            error_log('[ccrm notifications] task_completed failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_notif_old_timeline')) {
    function ccrm_notif_old_timeline(PDO $pdo, string $leadId): array {
        $out = [];
        try {
            $s = $pdo->prepare("SELECT `id`, `title`, `content` FROM `timeline_events` WHERE `lead_id` = ? AND `id` NOT LIKE 'email-%'");
            $s->execute([$leadId]);
            foreach ($s->fetchAll(PDO::FETCH_ASSOC) ?: [] as $r) {
                $out[(string)$r['id']] = trim((string)($r['title'] ?? '') . ' ' . (string)($r['content'] ?? ''));
            }
        } catch (\Throwable $e) {}
        return $out;
    }
}

if (!function_exists('ccrm_notif_old_ticket_msgs')) {
    function ccrm_notif_old_ticket_msgs(PDO $pdo, string $ticketId): array {
        $out = [];
        try {
            $s = $pdo->prepare("SELECT `id`, `body` FROM `ticket_messages` WHERE `ticket_id` = ?");
            $s->execute([$ticketId]);
            foreach ($s->fetchAll(PDO::FETCH_ASSOC) ?: [] as $r) {
                $out[(string)$r['id']] = (string)($r['body'] ?? '');
            }
        } catch (\Throwable $e) {}
        return $out;
    }
}

if (!function_exists('ccrm_notif_sync_lead_timeline')) {
    /** Snapshot previous timeline texts once and return newly added/edited @mentions per lead/client. */
    function ccrm_notif_sync_lead_timeline(PDO $pdo, string $leadId, string $leadTitle, array $oldContents, array $timeline, ?string $actorName): void {
        try {
            $isClient = strpos($leadId, 'client-') === 0;
            $entityType = $isClient ? 'client' : 'lead';
            $url = $isClient ? ('/#' . rawurlencode($leadId)) : ('/#lead-' . rawurlencode($leadId));
            foreach ($timeline as $te) {
                $teId = (string)($te['id'] ?? '');
                if ($teId === '' || strpos($teId, 'email-') === 0) continue;
                $after = trim((string)($te['title'] ?? '') . ' ' . (string)($te['content'] ?? ''));
                if (strpos($after, '@') === false) continue;
                $before = $oldContents[$teId] ?? '';
                ccrm_notify_mentions($pdo, $entityType, $leadId, $leadTitle !== '' ? $leadTitle : $leadId, $url, $actorName, $before, $after, 'mention');
            }
        } catch (\Throwable $e) {
            error_log('[ccrm notifications] sync_lead_timeline failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_notif_sync_ticket_messages')) {
    /** Compare saved ticket messages against prior DB snapshot and notify newly @mentioned users. */
    function ccrm_notif_sync_ticket_messages(PDO $pdo, string $ticketId, string $ticketTitle, array $oldBodies, array $messages, ?string $fallbackActor): void {
        try {
            $url = '/#ticket-' . rawurlencode($ticketId);
            foreach ($messages as $msg) {
                $mId = (string)($msg['id'] ?? '');
                $body = (string)($msg['body'] ?? '');
                if ($mId === '' || strpos($body, '@') === false) continue;
                if (($msg['authorType'] ?? 'agent') === 'system') continue;
                $actor = trim((string)($msg['authorName'] ?? ($fallbackActor ?? '')));
                $before = $oldBodies[$mId] ?? '';
                ccrm_notify_mentions($pdo, 'ticket', $ticketId, $ticketTitle !== '' ? $ticketTitle : $ticketId, $url, $actor, $before, $body, 'chat_mention');
            }
        } catch (\Throwable $e) {
            error_log('[ccrm notifications] sync_ticket_messages failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_notif_sync_task_mentions')) {
    /** Notify users newly @mentioned across task title, description, or conclusion on save. */
    function ccrm_notif_sync_task_mentions(PDO $pdo, string $taskId, array $t, ?array $oldRow, string $incomingConclusion, bool $isNewTask, ?string $actorName): void {
        $oldConclusion = $oldRow['conclusion'] ?? '';
        $before = $isNewTask ? '' : trim(($oldRow['title'] ?? '') . ' ' . ($oldRow['description'] ?? '') . ' ' . $oldConclusion);
        $after = trim(($t['title'] ?? '') . ' ' . ($t['description'] ?? '') . ' ' . $incomingConclusion);
        ccrm_notify_mentions($pdo, 'task', $taskId, (string)($t['title'] ?? 'Task'), '/#task-' . rawurlencode($taskId), $actorName, $before, $after, 'mention');
    }
}
