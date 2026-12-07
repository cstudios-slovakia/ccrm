<?php
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/record_delete_lib.php'; // the task delete itself, shared with the MCP connector

header('Content-Type: application/json');
header('Cache-Control: no-store');
ccrm_send_cors('DELETE, OPTIONS');

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'DELETE') {
    http_response_code(405);
    echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
    exit;
}

$sessionUser = ccrm_require_auth();
$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    http_response_code(503);
    echo json_encode(['success' => false, 'message' => (KOPERNIQ_PRODUCT_NAME . ' is not installed.')]);
    exit;
}
require_once $configFile;

try {
    $pdo = get_db_connection();
    ccrm_apply_schema($pdo);
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Database connection failed.']);
    exit;
}

$payload = json_decode(file_get_contents('php://input'), true) ?: [];
$taskId = trim((string)($payload['id'] ?? ''));

try {
    $result = ccrm_delete_task_for_user($pdo, $sessionUser, $taskId);
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Task deletion failed.']);
    exit;
}
if (!$result['ok']) {
    http_response_code($result['status']);
    echo json_encode(['success' => false, 'message' => $result['message']]);
    exit;
}
echo json_encode(['success' => true, 'id' => $taskId]);
