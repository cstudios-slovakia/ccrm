<?php
/**
 * Settings -> Deleted records (the recycle bin, docs/SYNC-SAFETY.md phase 2).
 *
 *   GET  ?action=list&page=&per_page=&q=&entity=&by=<user id>&from=&to=&include_restored=0|1
 *        deleted records grouped by the request that deleted them (a batch), newest first
 *   GET  ?action=batch&batch_id=&page=&per_page=&include_restored=
 *        the records of one batch
 *   POST {"action":"restore","id":<tombstone id>}
 *   POST {"action":"restore_batch","batch_id":"...","after_id":0,"limit":100}
 *        ONE chunk (~100 tombstones, its own transaction) of a batch restore. The answer carries
 *        `next_after_id`, `done`, `total` (still waiting at the start of the call) and what the chunk
 *        restored/skipped; the screen repeats until `done`, then calls relink_batch. A request without
 *        `after_id` (an older screen) runs the chunks itself until done or until 25 seconds are used.
 *   POST {"action":"relink_batch","batch_id":"...","after_id":0}
 *        the final pass: puts back the "set NULL" references of the restored records (a child restored
 *        in a later chunk than its parent). Repeat with `next_after_id` until `done`.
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
// A long restore must not hold the session lock (the user's other tabs would hang on it) and must
// survive a closed tab: each chunk commits on its own.
if (session_status() === PHP_SESSION_ACTIVE) {
    session_write_close();
}
@ignore_user_abort(true);
@set_time_limit(300);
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
    if ($action === 'restore_batch' || $action === 'relink_batch') {
        $batchId = trim((string)($body['batch_id'] ?? ''));
        if ($batchId === '') {
            http_response_code(400);
            echo json_encode(['success' => false, 'message' => 'batch_id is required.']);
            exit;
        }
        if ($action === 'relink_batch') {
            $r = ccrm_restore_deleted_batch_relink($pdo, $batchId, max(0, (int)($body['after_id'] ?? 0)));
            if (!$r['ok']) {
                http_response_code(500);
                echo json_encode(['success' => false, 'code' => 'error', 'message' => 'The links could not be put back.']);
                exit;
            }
            echo json_encode(['success' => true, 'relinked' => $r['relinked'], 'next_after_id' => $r['next_after_id'], 'done' => $r['done']]);
            exit;
        }
        $allow = static fn(string $entity): bool => !in_array($entity, $hidden, true);
        $chunked = array_key_exists('after_id', $body);
        $limit = max(1, min(CCRM_DELETED_RESTORE_CHUNK * 2, (int)($body['limit'] ?? CCRM_DELETED_RESTORE_CHUNK)));
        $after = max(0, (int)($body['after_id'] ?? 0));
        $stopAt = microtime(true) + CCRM_DELETED_RESTORE_SECONDS;
        $total = null;
        $restored = [];
        $skippedAll = [];
        $cleared = 0;
        do {
            $r = ccrm_restore_deleted_batch_chunk($pdo, $batchId, $sessionUser, $allow, $after, $limit, $stopAt);
            if (!$r['ok']) {
                http_response_code(500);
                echo json_encode(['success' => false, 'code' => $r['code'], 'message' => $r['message']]);
                exit;
            }
            $total = $total ?? $r['total'];
            foreach ($r['restored'] as $it) $restored[] = $it;
            foreach ($r['skipped'] as $it) $skippedAll[] = $it;
            $cleared += $r['cleared_references'];
            $after = $r['next_after_id'];
            // An older screen (no after_id) gets the whole batch in one answer, as before, within 25 seconds.
        } while (!$chunked && !$r['done'] && microtime(true) < $stopAt + 5);
        if (!$chunked && $r['done']) {
            $ra = 0;
            for ($g = 0; $g < 200; $g++) {
                $rl = ccrm_restore_deleted_batch_relink($pdo, $batchId, $ra);
                if (!$rl['ok'] || $rl['done']) break;
                $ra = $rl['next_after_id'];
            }
        }
        $skipped = array_map(static fn($s) => ['id' => $s['id'], 'entity' => $s['entity'], 'label' => $s['label'], 'code' => $s['code']], $skippedAll);
        $lost = 0;
        $omitted = 0;
        foreach ($restored as $it) {
            $lost += array_sum($it['children_lost'] ?? []);
            if (!empty($it['children_omitted'])) $omitted++;
        }
        echo json_encode([
            'success' => true,
            'restored' => $restored,
            'skipped' => $skipped,
            'cleared_references' => $cleared,
            'children_lost' => $lost,
            'omitted_records' => $omitted,
            'next_after_id' => $after,
            'done' => (bool)$r['done'],
            'total' => (int)$total,
            'message' => count($restored) . ' restored.',
        ]);
        exit;
    }
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'Unknown action.']);
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    http_response_code(500);
    echo json_encode(['success' => false, 'code' => 'error', 'message' => 'The request failed.']);
}
