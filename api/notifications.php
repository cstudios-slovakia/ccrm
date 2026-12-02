<?php
/**
 * Persistent Notifications & Task Followers REST Endpoint.
 *
 *   GET  ?after_id=&limit=50&unread_only=0       list notifications for current user
 *   GET  ?action=task_follow&task_id=<id>        whether current user follows this task
 *   POST { action: 'mark_read', id }             mark one notification read
 *   POST { action: 'mark_all_read' }             mark all notifications read
 *   POST { action: 'toggle_follow', taskId }     toggle current user's follow state on a task
 *   GET  ?action=prefs                           task notification preferences + catalog (task_notify.php)
 *   POST { action: 'save_prefs', prefs }         store the session user's own preferences
 */

require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/notifications_lib.php';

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
            $following = ccrm_task_is_following($pdo, $taskId, $userId);
            echo json_encode(['success' => true, 'following' => $following]);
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
            $following = ccrm_task_toggle_follow($pdo, $taskId, $userId);
            echo json_encode(['success' => true, 'following' => $following]);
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
