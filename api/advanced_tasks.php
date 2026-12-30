<?php
/**
 * Advanced Tasks & Visual Chains REST API (`/api/advanced_tasks.php`).
 *
 * GET:
 *   ?action=get_graph&task_id=<id>
 *   ?action=batch_meta&task_ids=id1,id2,...
 *
 * POST (JSON):
 *   action=batch_meta | save_advanced | add_dependency | remove_dependency |
 *          save_chain_rule | delete_chain_rule | complete_with_subtasks
 */
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/task_chains_lib.php';

ccrm_send_cors('GET, POST, OPTIONS');

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'OPTIONS') {
    exit(0);
}

$respond = static function (int $status, array $payload): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
};

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    $configFile = dirname(__DIR__, 2) . '/config.php';
}
if (file_exists($configFile)) {
    require_once $configFile;
}

if (php_sapi_name() !== 'cli') {
    $user = ccrm_require_auth();
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }
} else {
    $user = ['id' => 'cli', 'name' => 'CLI', 'email' => 'cli@localhost', 'role' => 'Admin'];
}

try {
    $pdo = function_exists('get_db_connection') ? get_db_connection() : ccrm_auth_pdo();
    ccrm_apply_schema($pdo);
} catch (\Throwable $e) {
    error_log('[advanced_tasks] DB error: ' . $e->getMessage());
    $respond(500, ['ok' => false, 'error' => 'Database connection failed.']);
}

$scope = ccrm_read_scope($pdo, $user);

if ($method === 'GET') {
    $action = trim((string)($_GET['action'] ?? 'get_graph'));
    switch ($action) {
        case 'get_graph': {
            $res = ccrm_task_chain_get_graph($pdo, $scope, (string)($_GET['task_id'] ?? ''));
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        case 'batch_meta': {
            $raw = trim((string)($_GET['task_ids'] ?? ''));
            $ids = $raw !== '' ? explode(',', $raw) : [];
            $res = ccrm_task_chain_batch_meta($pdo, $scope, $ids);
            $respond(200, $res);
        }
        default:
            $respond(400, ['ok' => false, 'error' => 'Unknown action.']);
    }
}

if ($method === 'POST') {
    $body = json_decode((string)file_get_contents('php://input'), true) ?: [];
    $action = trim((string)($body['action'] ?? ''));
    switch ($action) {
        case 'batch_meta': {
            $ids = is_array($body['task_ids'] ?? null) ? $body['task_ids'] : [];
            $respond(200, ccrm_task_chain_batch_meta($pdo, $scope, $ids));
        }
        case 'save_advanced': {
            $res = ccrm_advanced_task_save($pdo, $scope, $user, $body);
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        case 'add_dependency': {
            if (empty($scope['isAdmin']) && !ccrm_can($scope, 'tasks', 'edit')) {
                $respond(403, ['ok' => false, 'error' => 'Permission tasks (edit) required.']);
            }
            $taskId = trim((string)($body['task_id'] ?? ''));
            $prereqId = trim((string)($body['prerequisite_task_id'] ?? ''));
            if ($taskId === '' || $prereqId === '') {
                $respond(400, ['ok' => false, 'error' => 'task_id and prerequisite_task_id are required.']);
            }
            if (ccrm_task_dep_would_cycle($pdo, $taskId, $prereqId)) {
                $respond(400, ['ok' => false, 'error' => 'Dependency would create a cycle.']);
            }
            $depId = 'tdep-' . bin2hex(random_bytes(8));
            $pdo->prepare("INSERT IGNORE INTO `task_dependencies` (`id`, `task_id`, `prerequisite_task_id`, `created_by`) VALUES (?, ?, ?, ?)")
                ->execute([$depId, $taskId, $prereqId, (string)($user['name'] ?? '')]);
            ccrm_tc_bump_data_version($pdo);
            $respond(200, ['ok' => true, 'id' => $depId, 'task_id' => $taskId, 'prerequisite_task_id' => $prereqId]);
        }
        case 'remove_dependency': {
            if (empty($scope['isAdmin']) && !ccrm_can($scope, 'tasks', 'edit')) {
                $respond(403, ['ok' => false, 'error' => 'Permission tasks (edit) required.']);
            }
            $taskId = trim((string)($body['task_id'] ?? ''));
            $prereqId = trim((string)($body['prerequisite_task_id'] ?? ''));
            $pdo->prepare("DELETE FROM `task_dependencies` WHERE `task_id` = ? AND `prerequisite_task_id` = ?")
                ->execute([$taskId, $prereqId]);
            ccrm_tc_bump_data_version($pdo);
            $respond(200, ['ok' => true, 'task_id' => $taskId, 'prerequisite_task_id' => $prereqId]);
        }
        case 'save_chain_rule': {
            if (empty($scope['isAdmin']) && !ccrm_can($scope, 'tasks', 'edit')) {
                $respond(403, ['ok' => false, 'error' => 'Permission tasks (edit) required.']);
            }
            $anchor = trim((string)($body['trigger_task_id'] ?? ''));
            if ($anchor === '' || trim((string)($body['title'] ?? '')) === '') {
                $respond(400, ['ok' => false, 'error' => 'trigger_task_id and title are required.']);
            }
            $prereqs = is_array($body['prerequisite_task_ids'] ?? null) ? $body['prerequisite_task_ids'] : [$anchor];
            $ruleId = ccrm_tc_insert_rule_with_prereqs($pdo, $body, $anchor, $prereqs, (string)($user['name'] ?? ''), (string)($user['id'] ?? ''));
            ccrm_tc_bump_data_version($pdo);
            $respond(200, ['ok' => true, 'id' => $ruleId]);
        }
        case 'delete_chain_rule': {
            if (empty($scope['isAdmin']) && !ccrm_can($scope, 'tasks', 'edit')) {
                $respond(403, ['ok' => false, 'error' => 'Permission tasks (edit) required.']);
            }
            $ruleId = trim((string)($body['id'] ?? ($body['rule_id'] ?? '')));
            $chk = $pdo->prepare("SELECT `fired_at` FROM `task_chain_rules` WHERE `id` = ? LIMIT 1");
            $chk->execute([$ruleId]);
            if ($chk->fetchColumn()) {
                $respond(409, ['ok' => false, 'error' => 'Cannot delete a chain rule that has already fired.']);
            }
            $pdo->prepare("DELETE FROM `task_chain_rules` WHERE `id` = ? AND `fired_at` IS NULL")->execute([$ruleId]);
            ccrm_tc_bump_data_version($pdo);
            $respond(200, ['ok' => true, 'deleted' => true, 'id' => $ruleId]);
        }
        case 'complete_with_subtasks': {
            $res = ccrm_task_complete_with_subtasks($pdo, $scope, $user, (string)($body['task_id'] ?? ''), !empty($body['include_subtasks']));
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        default:
            $respond(400, ['ok' => false, 'error' => 'Unknown action.']);
    }
}

$respond(405, ['ok' => false, 'error' => 'Method not allowed.']);
