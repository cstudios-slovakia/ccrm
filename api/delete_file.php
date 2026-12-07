<?php
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/employee_files.php';

header('Content-Type: application/json');
ccrm_send_cors('POST, OPTIONS');

/**
 * This endpoint deletes by filename with no ownership model: any user with the Files delete right
 * can remove any file in uploads/, which mirrors how the CRM treats documents (shared across the
 * workspace). Every removal is audited (file.delete). The rules live in record_delete_modules_lib.php
 * (ccrm_delete_upload_for_user), which the MCP delete_file tool uses too.
 */
require_once __DIR__ . '/record_delete_modules_lib.php';

$sessionUser = null;
if (php_sapi_name() !== 'cli') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        http_response_code(405);
        echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
        exit;
    }

    // SECURITY: only authenticated users may delete files.
    $sessionUser = ccrm_require_auth();

    // The Files delete right is checked in ccrm_delete_upload_for_user(); this only needs the connection.
    $gatePdo = ccrm_auth_pdo();
    if ($gatePdo === null) {
        http_response_code(503);
        echo json_encode(['success' => false, 'message' => 'Database connection failed.']);
        exit;
    }
}

$input = file_get_contents('php://input');
$payload = json_decode($input, true);
$fileName = $payload['fileName'] ?? '';

$res = ccrm_delete_upload_for_user($gatePdo ?? null, $sessionUser, empty($fileName) ? '' : (string)$fileName);
http_response_code($res['status']);
echo json_encode(['success' => $res['ok'], 'message' => $res['message']]);
