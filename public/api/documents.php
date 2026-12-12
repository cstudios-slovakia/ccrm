<?php
/**
 * Documents registry API (docs/DOCUMENTS-REGISTRY.md, C4). JSON, session auth, `files` module:
 * view reads, edit writes.
 *
 *   GET  ?action=extra            rows the sync data lacks (task, agency and employee files)
 *   POST ?action=index            {keys: []}  index metadata for keys
 *   GET  ?action=search&q=        full-text hits
 *   GET  ?action=text&key=        extracted text for the preview panel
 *   POST ?action=meta             {key, docKind?, validUntil?, remindDays?}
 *   POST ?action=reindex          {cursor?}  backfill in batches of 50
 *
 * A later package adds ONE case at the end of the switch and ONE function at the end of
 * documents_lib.php (duplicates, suggest, zip, storage, views, view_save, view_delete).
 */
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/permissions.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/documents_lib.php';

ccrm_send_cors('GET, POST, OPTIONS');

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'OPTIONS') {
    exit(0);
}
if (!in_array($method, ['GET', 'POST'], true)) {
    ccrm_documents_fail(405, 'Method not allowed.');
}

$user = ccrm_require_auth();
if (session_status() === PHP_SESSION_ACTIVE) {
    session_write_close();
}

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    $configFile = dirname(__DIR__, 2) . '/config.php';
}
if (file_exists($configFile)) {
    require_once $configFile;
}
try {
    $pdo = get_db_connection();
    if (!$pdo) {
        throw new \RuntimeException('no connection');
    }
} catch (\Throwable $e) {
    ccrm_documents_fail(503, 'Database connection failed.');
}

$scope = ccrm_read_scope($pdo, $user);
if (!ccrm_can($scope, 'files')) {
    ccrm_documents_fail(403, "Permission 'files' required.");
}

$action = trim((string)($_GET['action'] ?? ''));
$body = [];
if ($method === 'POST') {
    $decoded = json_decode((string)file_get_contents('php://input'), true);
    $body = is_array($decoded) ? $decoded : [];
}

$needWrite = static function () use ($method, $scope): void {
    if ($method !== 'POST') {
        ccrm_documents_fail(405, 'POST required.');
    }
    if (!ccrm_can_edit($scope, 'files')) {
        ccrm_documents_fail(403, "Permission 'files' (edit) required.");
    }
};

try {
    ccrm_documents_ensure_tables($pdo);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    switch ($action) {
        case 'extra':
            $out = ccrm_documents_extra($pdo, $scope);
            break;
        case 'index':
            if ($method !== 'POST') {
                ccrm_documents_fail(405, 'POST required.');
            }
            $out = ccrm_documents_index($pdo, $scope, is_array($body['keys'] ?? null) ? $body['keys'] : []);
            break;
        case 'search':
            $out = ccrm_documents_search($pdo, $scope, (string)($_GET['q'] ?? ''));
            break;
        case 'text':
            $out = ccrm_documents_text($pdo, $scope, (string)($_GET['key'] ?? ''));
            break;
        case 'meta':
            $needWrite();
            $out = ccrm_documents_meta($pdo, $scope, $body);
            break;
        case 'reindex':
            $needWrite();
            $out = ccrm_documents_reindex($pdo, $body);
            break;
        // Later packages: one case each, here, above default.
        default:
            ccrm_documents_fail(400, 'Unknown action.');
    }
    echo json_encode(['success' => true] + $out, JSON_INVALID_UTF8_SUBSTITUTE);
} catch (\Throwable $e) {
    error_log('[ccrm documents] ' . $e->getMessage());
    ccrm_documents_fail(500, 'Documents request failed.');
}
