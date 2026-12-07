<?php
/**
 * Meeting rooms shared between Koperniq instances: the server-to-server endpoint of the HOST.
 * No session, no cookies. Spec: docs/MEETING-ROOMS.md, "Shared rooms".
 *
 * URL:     /api/rooms_share.php?room=<room id>&action=<info|busy|book|update|cancel>
 * Auth:    Authorization: Bearer <share key of that room>   (password_verify against an enabled share)
 * Caller:  X-Koperniq-Instance-Id (stable per instance), X-Koperniq-Instance-Name (company title)
 *
 * GET  info                     room data, the host's booking rules, the host's title
 * GET  busy  from, to           the room's bookings (titles only for the caller's own, or all when the host allows)
 * POST book / update / cancel   same payload, validation and error codes as api/rooms.php; update and
 *                               cancel only touch bookings this caller made
 * A wrong key, an unknown room and a room that is not shared all answer 401 {code:"unauthorized"}.
 * Too many calls: 429. Errors: {success:false, code, ...}.
 */

@ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

require_once __DIR__ . '/auth.php';
$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    http_response_code(503);
    echo json_encode(['success' => false, 'code' => 'not_installed']);
    exit;
}
require_once $configFile;
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/deleted_records.php';
require_once __DIR__ . '/rooms_share_lib.php';

function ccrm_rooms_share_out(int $status, array $payload): void {
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

try {
    $pdo = get_db_connection();
    ccrm_apply_schema($pdo); // fingerprint-gated: one SELECT once the schema is current
} catch (\Throwable $e) {
    ccrm_rooms_share_out(503, ['success' => false, 'code' => 'db_error']);
}

try {
    $ip = (string)($_SERVER['REMOTE_ADDR'] ?? '');
    // Never run DDL for an anonymous caller: while the ledger table is missing the limiter fails open.
    if (ccrm_rate_limit_exceeded($pdo, 'rooms_share', $ip, 240, 60, false)) {
        header('Retry-After: 30');
        ccrm_rooms_share_out(429, ['success' => false, 'code' => 'rate_limited']);
    }
    $roomId = trim((string)($_GET['room'] ?? ''));
    $action = trim((string)($_GET['action'] ?? ''));
    $room = ccrm_rooms_share_authenticate($pdo, $roomId, ccrm_rooms_share_request_key());
    if (!$room) ccrm_rooms_share_out(401, ['success' => false, 'code' => 'unauthorized']);
    $partner = ccrm_rooms_share_partner();
    if (!$partner) ccrm_rooms_share_out(400, ['success' => false, 'code' => 'invalid_input', 'message' => 'X-Koperniq-Instance-Id is required.']);
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $body = [];
    if ($method === 'POST') {
        $raw = (string)file_get_contents('php://input', false, null, 0, 262144);
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) $body = $decoded;
    }
    // Authenticated callers: a limit per partner and room; the ledger may be created for them.
    if (ccrm_rate_limit_exceeded($pdo, 'rooms_share_ok', substr($partner['id'] . '|' . $room['id'], 0, 64), 240, 60)) {
        header('Retry-After: 30');
        ccrm_rooms_share_out(429, ['success' => false, 'code' => 'rate_limited']);
    }
    ccrm_rooms_share_touch($pdo, (string)$room['id'], $partner);
    [$status, $payload] = ccrm_rooms_share_dispatch($pdo, $room, $partner, $action, $method, $_GET, $body);
    ccrm_rooms_share_out($status, $payload);
} catch (\Throwable $e) {
    if (function_exists('ccrm_log_exception')) ccrm_log_exception($e);
    error_log('[ccrm rooms share] ' . $e->getMessage());
    ccrm_rooms_share_out(500, ['success' => false, 'code' => 'server_error']);
}
