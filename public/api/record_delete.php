<?php
/**
 * The app's record delete (docs/SYNC-SAFETY.md, phase 4): a deletion is a request of its own.
 *
 *   POST {"items":[{"entity":"project","id":"p-1"}, {"entity":"unified_entry_row","registry":"ue-x","id":"r-1"}, ...]}
 *   -> {"success":true,"deleted":N,"results":[{"entity","id","status":"deleted|not_found|refused","message"}]}
 *
 * sync.php no longer deletes anything: a record missing from a save, or named in its `deleted`
 * block, is ignored there. Here the signed-in person names the ids, each is checked against what
 * that person may delete (the permission and visibility sync.php applied), all in one transaction
 * with a savepoint per item, so one refusal never stops the others. Every delete leaves its recycle-bin
 * snapshot and tombstone and counts for the mass-deletion alarm. No threshold applies: these are
 * deletions the person asked for by name. A "not_found" is already gone and counts as done.
 * Logic: api/record_delete_app_lib.php.
 */
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/record_delete_app_lib.php';
require_once __DIR__ . '/lockdown_lib.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');
ccrm_send_cors('POST, OPTIONS');

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    http_response_code(405);
    echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
    exit;
}

// Same session and cross-site checks as every write endpoint (ccrm_require_auth).
$sessionUser = ccrm_require_auth();
if (session_status() === PHP_SESSION_ACTIVE) session_write_close();
$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    http_response_code(503);
    echo json_encode(['success' => false, 'message' => (KOPERNIQ_PRODUCT_NAME . ' is not installed.')]);
    exit;
}
require_once $configFile;

$body = json_decode((string)file_get_contents('php://input'), true);
$items = is_array($body) && is_array($body['items'] ?? null) ? array_values($body['items']) : null;
if ($items === null || !$items) {
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'items must be a non-empty list of {entity, id}.']);
    exit;
}
if (count($items) > CCRM_RECORD_DELETE_MAX_ITEMS) {
    http_response_code(413);
    echo json_encode(['success' => false, 'message' => 'At most ' . CCRM_RECORD_DELETE_MAX_ITEMS . ' records per request.']);
    exit;
}

try {
    $pdo = get_db_connection();
    ccrm_apply_schema($pdo);
    ccrm_heal_deleted_records($pdo); // DDL: before the transaction opens
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Database connection failed.']);
    exit;
}

ccrm_assert_not_locked_down($pdo);

try {
    $out = ccrm_app_delete_items($pdo, $sessionUser, $items);
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Deletion failed.']);
    exit;
}
// DDL and file clean-up of what was deleted, now that the transaction is closed.
ccrm_app_delete_after_commit($pdo, $out['post']);
echo json_encode(['success' => true, 'deleted' => $out['deleted'], 'results' => $out['results']], JSON_UNESCAPED_UNICODE);
