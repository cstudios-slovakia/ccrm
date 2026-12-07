<?php
/**
 * Persistent Notifications & Task Followers REST Endpoint.
 *
 *   GET  ?after_id=&limit=50&unread_only=0       list notifications for current user
 *   GET  ?action=task_follow&task_id=<id>        whether current user follows this task
 *   POST { action: 'mark_read', id }             mark one notification read
 *   POST { action: 'mark_all_read' }             mark all notifications read
 *   POST { action: 'toggle_follow', taskId }     toggle current user's follow state on a task
 *   GET  ?action=task_followers&task_id=<id>     the task's followers and who else could be added
 *   POST { action: 'set_follower', taskId, userId, following }   follow / unfollow for oneself or, with
 *                                                the right to edit the task, for someone else
 *   GET  ?action=prefs                           task notification preferences + catalog (task_notify.php)
 *   POST { action: 'save_prefs', prefs }         store the session user's own preferences
 *   POST { action: 'release_note', version, title }   in-app notice that the installed release has
 *                                                its Craft release note (once per user and version)
 */

require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/notifications_lib.php';
require_once __DIR__ . '/task_followers_lib.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
ccrm_send_cors('GET, POST, OPTIONS');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    exit(0);
}

$sessionUser = ccrm_require_auth();
$userId = (string)$sessionUser['id'];

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    $configFile = dirname(__DIR__, 2) . '/config.php';
}
if (!file_exists($configFile)) {
    http_response_code(503);
    echo json_encode(['success' => false, 'error' => 'Not configured.']);
    exit;
}
require_once $configFile;

try {
    $pdo = function_exists('get_db_connection') ? get_db_connection() : ccrm_auth_pdo();
    if (!$pdo) {
        throw new \RuntimeException('Database unavailable.');
    }
    ccrm_apply_schema($pdo);
    ccrm_migrate_notifications($pdo);
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    http_response_code(500);
    echo json_encode(['success' => false, 'error' => 'Database connection failed.']);
    exit;
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = trim((string)($_GET['action'] ?? ''));

/**
 * The task a follow action names, after checking the caller can see it. Following a task one
 * cannot open would send its comments to someone outside its audience. Stops with 404 / 403.
 * $selfOnly: the caller only reads or stops their own following, which is allowed even after
 * losing access (unassigned, or the role lost task view), so nobody is stuck receiving a task's
 * notifications without a way to see or switch that off. Nothing about the task is returned then.
 */
$followTask = static function (string $taskId, bool $selfOnly = false) use ($pdo, $sessionUser): array {
    $task = ccrm_task_followers_load_task($pdo, $taskId);
    if ($task === null) {
        http_response_code(404);
        echo json_encode(['success' => false, 'error' => 'Task not found.']);
        exit;
    }
    $scope = ccrm_read_scope($pdo, $sessionUser);
    if (!$selfOnly && !ccrm_task_followers_can_view($task, $scope)) {
        http_response_code(403);
        echo json_encode(['success' => false, 'error' => 'You do not have permission to view this task.']);
        exit;
    }
    return [$task, $scope];
};

$mapRow = static function (array $r): array {
    return [
        'id' => (int)$r['id'],
        'actorName' => (string)$r['actor_name'],
        'kind' => (string)$r['kind'],
        'entityType' => (string)$r['entity_type'],
        'entityId' => (string)$r['entity_id'],
        'title' => (string)$r['title'],
        'body' => (string)$r['body'],
        'url' => (string)$r['url'],
        'isRead' => (int)$r['is_read'] === 1,
        // ISO-8601 UTC with a "Z": a bare DATETIME is read as browser-local time, which made a
        // notification from a minute ago show "1h" for anyone east of UTC.
        'createdAt' => isset($r['created_ts']) && $r['created_ts'] !== null
            ? gmdate('Y-m-d\TH:i:s\Z', (int)$r['created_ts'])
            : (string)$r['created_at'],
    ];
};

try {
    if ($method === 'GET') {
        if ($action === 'task_follow') {
            $taskId = trim((string)($_GET['task_id'] ?? ''));
            if ($taskId === '') {
                http_response_code(400);
                echo json_encode(['success' => false, 'error' => 'task_id required.']);
                exit;
            }
            // Only the caller's own flag: readable without access, so they can see they still follow.
            $followTask($taskId, true);
            $following = ccrm_task_is_following($pdo, $taskId, $userId);
            echo json_encode(['success' => true, 'following' => $following]);
            exit;
        }

        if ($action === 'task_followers') {
            $taskId = trim((string)($_GET['task_id'] ?? ''));
            if ($taskId === '') {
                http_response_code(400);
                echo json_encode(['success' => false, 'error' => 'task_id required.']);
                exit;
            }
            [$task, $scope] = $followTask($taskId);
            echo json_encode(['success' => true] + ccrm_task_followers_payload($pdo, $task, $scope), JSON_UNESCAPED_UNICODE);
            exit;
        }

        if ($action === 'prefs') {
            $emailStmt = $pdo->prepare("SELECT `email` FROM `users` WHERE `id` = ? LIMIT 1");
            $emailStmt->execute([$userId]);
            echo json_encode([
                'success' => true,
                'prefs' => ccrm_task_notify_load_prefs($pdo, $userId),
                'defaults' => ccrm_task_notify_default_prefs(),
                'presets' => ccrm_task_notify_presets(),
                'events' => ccrm_task_notify_events(),
                'mailConfigured' => ccrm_task_notify_mail_config($pdo) !== null,
                'hasEmail' => (bool)filter_var(trim((string)$emailStmt->fetchColumn()), FILTER_VALIDATE_EMAIL),
            ], JSON_UNESCAPED_UNICODE);
            exit;
        }

        $afterId = max(0, (int)($_GET['after_id'] ?? 0));
        $limit = max(1, min(100, (int)($_GET['limit'] ?? 50)));
        $unreadOnly = !empty($_GET['unread_only']) && $_GET['unread_only'] !== '0' && $_GET['unread_only'] !== 'false';

        $where = ["`user_id` = ?"];
        $params = [$userId];
        if ($afterId > 0) {
            $where[] = "`id` > ?";
            $params[] = $afterId;
        } elseif ($unreadOnly) {
            $where[] = "`is_read` = 0";
        }

        $sql = "SELECT `id`, `actor_name`, `kind`, `entity_type`, `entity_id`, `title`, `body`, `url`, `is_read`, `created_at`, UNIX_TIMESTAMP(`created_at`) AS `created_ts`
                  FROM `notifications`
                 WHERE " . implode(' AND ', $where) . "
                 ORDER BY `id` DESC
                 LIMIT {$limit}";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $rows = $stmt->fetchAll(PDO::FETCH_ASSOC) ?: [];

        $cntStmt = $pdo->prepare("SELECT COUNT(*) FROM `notifications` WHERE `user_id` = ? AND `is_read` = 0");
        $cntStmt->execute([$userId]);
        $unreadCount = (int)$cntStmt->fetchColumn();

        $maxStmt = $pdo->prepare("SELECT COALESCE(MAX(`id`), 0) FROM `notifications` WHERE `user_id` = ?");
        $maxStmt->execute([$userId]);
        $latestId = (int)$maxStmt->fetchColumn();

        echo json_encode([
            'success' => true,
            'items' => array_map($mapRow, $rows),
            'unreadCount' => $unreadCount,
            'latestId' => $latestId,
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }

    if ($method === 'POST') {
        $body = json_decode((string)file_get_contents('php://input'), true);
        if (!is_array($body)) $body = [];
        $postAction = trim((string)($body['action'] ?? $action));

        if ($postAction === 'mark_read') {
            $id = (int)($body['id'] ?? 0);
            if ($id <= 0) {
                http_response_code(400);
                echo json_encode(['success' => false, 'error' => 'Valid id required.']);
                exit;
            }
            $pdo->prepare("UPDATE `notifications` SET `is_read` = 1 WHERE `id` = ? AND `user_id` = ?")->execute([$id, $userId]);
            echo json_encode(['success' => true]);
            exit;
        }

        if ($postAction === 'mark_all_read') {
            $pdo->prepare("UPDATE `notifications` SET `is_read` = 1 WHERE `user_id` = ? AND `is_read` = 0")->execute([$userId]);
            echo json_encode(['success' => true]);
            exit;
        }

        if ($postAction === 'toggle_follow') {
            $taskId = trim((string)($body['taskId'] ?? ''));
            if ($taskId === '') {
                http_response_code(400);
                echo json_encode(['success' => false, 'error' => 'taskId required.']);
                exit;
            }
            // A toggle while following is an unfollow, which needs no view right.
            $followTask($taskId, ccrm_task_is_following($pdo, $taskId, $userId));
            $following = ccrm_task_toggle_follow($pdo, $taskId, $userId);
            echo json_encode(['success' => true, 'following' => $following]);
            exit;
        }

        if ($postAction === 'set_follower') {
            $taskId = trim((string)($body['taskId'] ?? ''));
            $targetId = trim((string)($body['userId'] ?? ''));
            if ($taskId === '' || $targetId === '' || !array_key_exists('following', $body)) {
                http_response_code(400);
                echo json_encode(['success' => false, 'error' => 'taskId, userId and following required.']);
                exit;
            }
            $follow = $body['following'] === true || $body['following'] === 1 || $body['following'] === '1';
            $unfollowingSelf = $targetId === $userId && !$follow;
            [$task, $scope] = $followTask($taskId, $unfollowingSelf);
            if ($unfollowingSelf && !ccrm_task_followers_can_view($task, $scope)) {
                // Lost access: stop the notifications, but show nothing about the task's audience.
                ccrm_task_set_follower($pdo, $taskId, $userId, false);
                echo json_encode(['success' => true, 'following' => false, 'canManage' => false, 'followers' => [], 'candidates' => []]);
                exit;
            }
            if ($targetId !== $userId) {
                if (!ccrm_task_followers_can_manage($task, $scope)) {
                    http_response_code(403);
                    echo json_encode(['success' => false, 'error' => 'Only someone who can edit the task changes its other followers.']);
                    exit;
                }
                $target = ccrm_notif_resolve_user(ccrm_notif_load_users($pdo), $targetId);
                if ($target === null || $target['id'] !== $targetId) {
                    http_response_code(404);
                    echo json_encode(['success' => false, 'error' => 'User not found.']);
                    exit;
                }
                if ($follow && !isset(ccrm_task_followers_viewer_ids($pdo, $task)[$targetId])) {
                    http_response_code(422);
                    echo json_encode(['success' => false, 'error' => 'This person cannot see the task.']);
                    exit;
                }
                if (!$follow && ccrm_task_followers_is_assignee($task, $target['name'])) {
                    http_response_code(422);
                    echo json_encode(['success' => false, 'error' => 'An assignee unfollows the task themselves.']);
                    exit;
                }
            }
            ccrm_task_set_follower($pdo, $taskId, $targetId, $follow);
            echo json_encode(['success' => true] + ccrm_task_followers_payload($pdo, $task, $scope), JSON_UNESCAPED_UNICODE);
            exit;
        }

        if ($postAction === 'release_note') {
            // The installed release got its Craft "What's new" note (src/utils/releaseNotifier.ts).
            // One in-app row per user and version, never Web Push or e-mail; a second tab or
            // device asking for the same version gets success without a duplicate.
            $version = trim((string)($body['version'] ?? ''));
            if (!preg_match('/^\d+(\.\d+){1,3}([-.][A-Za-z0-9]+)?$/', $version)) {
                http_response_code(400);
                echo json_encode(['success' => false, 'error' => 'Valid version required.']);
                exit;
            }
            $title = trim((string)($body['title'] ?? ''));
            $title = mb_substr($title !== '' ? $title : $version, 0, 255, 'UTF-8');
            $stmt = $pdo->prepare(
                "INSERT INTO `notifications` (`user_id`, `actor_name`, `kind`, `entity_type`, `entity_id`, `title`, `body`, `url`)
                 SELECT ?, '', 'app_update', 'updates', ?, ?, ?, '#updates' FROM DUAL
                 WHERE NOT EXISTS (
                     SELECT 1 FROM `notifications` WHERE `user_id` = ? AND `kind` = 'app_update' AND `entity_id` = ?
                 )"
            );
            $stmt->execute([$userId, $version, $title, $version, $userId, $version]);
            echo json_encode(['success' => true, 'created' => $stmt->rowCount() > 0]);
            exit;
        }

        if ($postAction === 'save_prefs') {
            try {
                $saved = ccrm_task_notify_save_prefs($pdo, $userId, $body['prefs'] ?? null);
            } catch (\InvalidArgumentException $e) {
                http_response_code(400);
                echo json_encode(['success' => false, 'error' => $e->getMessage()]);
                exit;
            }
            echo json_encode(['success' => true, 'prefs' => $saved], JSON_UNESCAPED_UNICODE);
            exit;
        }

        http_response_code(400);
        echo json_encode(['success' => false, 'error' => 'Unsupported action.']);
        exit;
    }

    http_response_code(405);
    echo json_encode(['success' => false, 'error' => 'Method not allowed.']);
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    http_response_code(500);
    echo json_encode(['success' => false, 'error' => 'Notifications operation failed.']);
}
