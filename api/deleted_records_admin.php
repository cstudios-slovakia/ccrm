<?php
/**
 * Settings -> Deleted records (the recycle bin, docs/SYNC-SAFETY.md phase 2).
 *
 *   GET  ?action=list&page=&per_page=&q=&entity=&by=<user id>&from=&to=&include_restored=0|1
 *        deleted records grouped by the request that deleted them (a batch), newest first
 *   GET  ?action=batch&batch_id=&page=&per_page=&include_restored=
 *        the records of one batch
 *   POST {"action":"restore","id":<tombstone id>}
 *   POST {"action":"restore_batch","batch_id":"..."}
 *
 * Allowed for people who manage users and settings BY PERMISSION (`pm_managers` at edit level,
 * Admin always); roles are custom per install, so a role name is never compared. Deleted
 * accounts (`users`) are listed and restored for an Admin only: restoring one brings a login back.
 * The snapshot itself is never returned: only labels, ids, counts and who/when.
 */
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/deleted_records_restore.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');
ccrm_send_cors('GET, POST, OPTIONS');

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if (!in_array($method, ['GET', 'POST'], true)) {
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
    ccrm_heal_deleted_records($pdo);
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Database connection failed.']);
    exit;
}

ccrm_require_perm($pdo, $sessionUser, 'pm_managers', 'edit');
$isAdmin = ccrm_is_admin($sessionUser);
$hidden = $isAdmin ? [] : ['users'];

try {
    if ($method === 'GET') {
        $action = (string)($_GET['action'] ?? 'list');
        if ($action === 'batch') {
            $batchId = trim((string)($_GET['batch_id'] ?? ''));
            if ($batchId === '') {
                http_response_code(400);
                echo json_encode(['success' => false, 'message' => 'batch_id is required.']);
                exit;
            }
            echo json_encode(['success' => true] + ccrm_deleted_admin_batch_items($pdo, $batchId, $_GET, $hidden));
            exit;
        }
        echo json_encode(['success' => true] + ccrm_deleted_admin_list($pdo, $_GET, $hidden));
        exit;
    }

    $body = json_decode((string)file_get_contents('php://input'), true);
    $body = is_array($body) ? $body : [];
    $action = (string)($body['action'] ?? '');
    if ($action === 'restore') {
        $id = (int)($body['id'] ?? 0);
        $ent = $pdo->prepare('SELECT `entity` FROM `deleted_records` WHERE `id` = ?');
        $ent->execute([$id]);
        $entity = $ent->fetchColumn();
        if ($entity === false || in_array((string)$entity, $hidden, true)) {
            http_response_code(404);
            echo json_encode(['success' => false, 'code' => 'no_snapshot', 'message' => 'Deleted record not found.']);
            exit;
        }
        $r = ccrm_restore_deleted($pdo, $id, $sessionUser);
        if (!$r['ok']) {
            http_response_code($r['code'] === 'error' ? 500 : 409);
            echo json_encode(['success' => false, 'code' => $r['code'], 'message' => $r['message']]);
            exit;
        }
        echo json_encode(['success' => true, 'restored' => $r['restored'], 'message' => 'Restored.']);
        exit;
    }
    if ($action === 'restore_batch') {
        $batchId = trim((string)($body['batch_id'] ?? ''));
        if ($batchId === '') {
            http_response_code(400);
            echo json_encode(['success' => false, 'message' => 'batch_id is required.']);
            exit;
        }
        $r = ccrm_restore_deleted_batch($pdo, $batchId, $sessionUser, static fn(string $entity): bool => !in_array($entity, $hidden, true));
        if (!$r['ok']) {
            http_response_code(500);
            echo json_encode(['success' => false, 'code' => $r['code'], 'message' => $r['message']]);
            exit;
        }
        $skipped = array_map(static fn($s) => ['id' => $s['id'], 'entity' => $s['entity'], 'label' => $s['label'], 'code' => $s['code']], $r['skipped']);
        echo json_encode(['success' => true, 'restored' => $r['restored'], 'skipped' => $skipped, 'message' => count($r['restored']) . ' restored.']);
        exit;
    }
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'Unknown action.']);
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    http_response_code(500);
    echo json_encode(['success' => false, 'code' => 'error', 'message' => 'The request failed.']);
}
