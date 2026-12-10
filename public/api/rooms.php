<?php
/**
 * Meeting rooms module ("Zasadačky") REST API. Never routed through sync.php.
 * Not the Meetings module (meeting_notes). Spec: docs/MEETING-ROOMS.md.
 *
 * GET  ?action=bootstrap&from=<ISO>&to=<ISO>   settings, rooms, reservations in the window, caps
 * GET  ?action=reservation&id=<id>              one reservation (deep link #rooms/r/<id>)
 * GET  ?action=by_meeting&meetingId=<id>        reservations linked to a meeting record
 * POST {action: create | update | cancel | save_room | delete_room | reorder_rooms | save_settings}
 * POST {action: external_test | save_external | share_save | share_generate_key}   shared rooms (rooms.manage)
 *
 * Errors: {success:false, code, message?, ...}. 403 forbidden / module_disabled, 404 not_found,
 * 409 conflict (with `conflicts`) / room_has_reservations (with `count`), 422 invalid_input and the
 * booking rules invalid_range, in_past, too_long, outside_hours, weekend, too_far_ahead, room_inactive.
 * On a room of another instance also 503 remote_unavailable (its owner cannot be reached), 422 invalid_url and
 * remote_unauthorized, 409 already_added; the owner's own codes (conflict, too_long ...) pass through unchanged.
 */

require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/deleted_records.php';
require_once __DIR__ . '/rooms_lib.php';
require_once __DIR__ . '/record_delete_rooms_lib.php';
require_once __DIR__ . '/rooms_remote_lib.php';
require_once __DIR__ . '/rooms_share_lib.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');
ccrm_send_cors('GET, POST, OPTIONS');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    exit;
}

$sessionUser = ccrm_require_auth();
$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    http_response_code(503);
    echo json_encode(['success' => false, 'code' => 'not_installed']);
    exit;
}
require_once $configFile;

function ccrm_rooms_respond(array $payload, int $status = 200): void {
    http_response_code($status);
    echo json_encode($payload + ['success' => true], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function ccrm_rooms_fail(string $code, int $status = 400, array $extra = []): void {
    http_response_code($status);
    echo json_encode(['success' => false, 'code' => $code] + $extra, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

/** A lib result as the response: success with its payload, or its code and status. */
function ccrm_rooms_emit(array $result): void {
    $payload = $result;
    unset($payload['ok'], $payload['status'], $payload['code']);
    if (!empty($result['ok'])) {
        ccrm_rooms_respond($payload);
    }
    $code = (string)($result['code'] ?? '') ?: 'error';
    unset($payload['message']);
    if (!empty($result['message']) && $code !== 'error') $payload['message'] = (string)$result['message'];
    ccrm_rooms_fail($code, (int)($result['status'] ?? 400), $payload);
}

try {
    $pdo = get_db_connection();
    ccrm_apply_schema($pdo);
    ccrm_rooms_ensure_tables($pdo);
} catch (\Throwable $e) {
    ccrm_rooms_fail('db_error', 503);
}

$scope = ccrm_read_scope($pdo, $sessionUser);
$caps = ccrm_rooms_caps($scope);
$me = ['id' => (string)($sessionUser['id'] ?? ''), 'name' => (string)($sessionUser['name'] ?? $sessionUser['email'] ?? '')];
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$body = [];
if ($method === 'POST') {
    $decoded = json_decode((string)file_get_contents('php://input'), true);
    if (is_array($decoded)) $body = $decoded;
}
$action = trim((string)($_GET['action'] ?? $body['action'] ?? ($method === 'GET' ? 'bootstrap' : '')));
$readActions = ['bootstrap', 'reservation', 'by_meeting'];
if (in_array($action, $readActions, true) && $method !== 'GET') ccrm_rooms_fail('method_not_allowed', 405);
if (!in_array($action, $readActions, true) && $method !== 'POST') ccrm_rooms_fail('method_not_allowed', 405);

try {
    switch ($action) {
        case 'bootstrap': {
            if (!$caps['view'] && !$caps['manageRooms']) ccrm_rooms_fail('forbidden', 403);
            $settings = ccrm_rooms_load_settings($pdo);
            $now = time();
            $from = ccrm_rooms_parse_instant($_GET['from'] ?? null) ?? ccrm_rooms_add_days(ccrm_rooms_day_start($now), -7);
            $to = ccrm_rooms_parse_instant($_GET['to'] ?? null) ?? ccrm_rooms_add_days(ccrm_rooms_day_start($now), 60);
            if ($to <= $from) $to = $from + 86400;
            if ($to - $from > 400 * 86400) $to = $from + 400 * 86400;
            // Before the room rows: reading the owners' bookings also refreshes external rooms' data and status.
            $reservations = $caps['view'] ? ccrm_rooms_window_reservations($pdo, $from, $to, $caps) : [];
            $rooms = array_map('ccrm_rooms_project_room',
                $pdo->query("SELECT * FROM `rooms` ORDER BY `sort_order` ASC, `name` ASC")->fetchAll(PDO::FETCH_ASSOC));
            if ($caps['manageRooms']) $rooms = ccrm_rooms_with_share($pdo, $rooms);
            ccrm_rooms_respond([
                'settings' => $settings,
                'rooms' => $rooms,
                'reservations' => $reservations,
                'caps' => $caps,
                'me' => $me,
                'moduleEnabled' => ccrm_rooms_is_module_enabled($pdo),
                'serverNow' => gmdate('Y-m-d\TH:i:s\Z', $now),
                'timeZone' => date_default_timezone_get(),
                'window' => ['from' => gmdate('Y-m-d\TH:i:s\Z', $from), 'to' => gmdate('Y-m-d\TH:i:s\Z', $to)],
            ]);
        }

        case 'reservation': {
            if (!$caps['view']) ccrm_rooms_fail('forbidden', 403);
            $row = ccrm_rooms_get_reservation($pdo, trim((string)($_GET['id'] ?? '')));
            if (!$row) ccrm_rooms_fail('not_found', 404);
            ccrm_rooms_respond(['reservation' => ccrm_rooms_project_reservations($pdo, [$row], $caps['seeMeetings'], $caps['manageOthers'])[0]]);
        }

        case 'by_meeting': {
            if (!$caps['view']) ccrm_rooms_fail('forbidden', 403);
            $meetingId = trim((string)($_GET['meetingId'] ?? ''));
            if ($meetingId === '') ccrm_rooms_fail('invalid_input', 422);
            $stmt = $pdo->prepare("SELECT * FROM `room_reservations` WHERE `meeting_id` = ? ORDER BY `starts_at` ASC LIMIT 50");
            $stmt->execute([$meetingId]);
            ccrm_rooms_respond(['reservations' => ccrm_rooms_project_reservations($pdo, $stmt->fetchAll(PDO::FETCH_ASSOC), $caps['seeMeetings'], $caps['manageOthers'])]);
        }

        case 'create':
            ccrm_rooms_emit(ccrm_rooms_create($pdo, $scope, $sessionUser, $body));

        case 'update': {
            $id = trim((string)($body['id'] ?? ''));
            if ($id === '') ccrm_rooms_fail('invalid_input', 422);
            $fields = array_intersect_key($body, array_flip(['title', 'roomId', 'start', 'end', 'note', 'meetingId', 'attendeeIds']));
            ccrm_rooms_emit(ccrm_rooms_update($pdo, $scope, $sessionUser, $id, $fields, (string)($body['scope'] ?? 'one')));
        }

        case 'cancel': {
            $res = ccrm_delete_room_reservation_for_user($pdo, $sessionUser, (string)($body['id'] ?? ''), (string)($body['scope'] ?? 'one'));
            if (!empty($res['ok'])) ccrm_rooms_respond(['ids' => $res['ids'] ?? []]);
            ccrm_rooms_fail((string)($res['code'] ?? 'error'), (int)$res['status']);
        }

        case 'save_room': {
            $res = ccrm_rooms_save_room($pdo, $scope, $sessionUser, is_array($body['room'] ?? null) ? $body['room'] : []);
            if (!empty($res['ok']) && !empty($res['room'])) $res['room'] = ccrm_rooms_with_share($pdo, [$res['room']])[0];
            ccrm_rooms_emit($res);
        }

        case 'external_test': { // preview a share URL + key, or re-test a saved external room (id)
            if (!$caps['manageRooms']) ccrm_rooms_fail('forbidden', 403);
            $url = trim((string)($body['url'] ?? ''));
            $secret = trim((string)($body['secret'] ?? ''));
            $id = trim((string)($body['id'] ?? ''));
            if ($id !== '') {
                $existing = ccrm_rooms_get_room($pdo, $id);
                if (!$existing || empty($existing['external_url'])) ccrm_rooms_fail('not_found', 404);
                $url = (string)$existing['external_url'];
                if ($secret === '') $secret = ccrm_rooms_remote_secret($existing);
            }
            $res = ccrm_rooms_remote_test($pdo, $url, $secret);
            if (!empty($res['ok']) && $id !== '') {
                ccrm_rooms_remote_apply_info($pdo, ccrm_rooms_get_room($pdo, $id), $res['_json']);
                ccrm_rooms_remote_mark($pdo, $id, 'ok');
            } elseif (empty($res['ok']) && $id !== '') {
                ccrm_rooms_remote_mark($pdo, $id, 'unreachable');
            }
            unset($res['_json'], $res['_url']);
            ccrm_rooms_emit($res);
        }

        case 'save_external': {
            $res = ccrm_rooms_save_external($pdo, $scope, $sessionUser, $body);
            if (!empty($res['ok']) && !empty($res['room'])) $res['room'] = ccrm_rooms_with_share($pdo, [$res['room']])[0];
            ccrm_rooms_emit($res);
        }

        case 'share_save':
            ccrm_rooms_emit(ccrm_rooms_share_save($pdo, $scope, $sessionUser, $body));

        case 'share_generate_key':
            ccrm_rooms_emit(ccrm_rooms_share_generate_key($pdo, $scope, $sessionUser, (string)($body['roomId'] ?? '')));

        case 'delete_room': {
            $res = ccrm_delete_room_for_user($pdo, $sessionUser, (string)($body['id'] ?? ''), !empty($body['force']));
            if (!empty($res['ok'])) ccrm_rooms_respond(['id' => $res['id'], 'cancelled' => $res['cancelled']]);
            ccrm_rooms_fail((string)($res['code'] ?? 'error'), (int)$res['status'], isset($res['count']) ? ['count' => (int)$res['count']] : []);
        }

        case 'reorder_rooms':
            ccrm_rooms_emit(ccrm_rooms_reorder($pdo, $scope, $sessionUser, $body['ids'] ?? null));

        case 'save_settings': {
            if (!$caps['manageRooms']) ccrm_rooms_fail('forbidden', 403);
            $saved = ccrm_rooms_save_settings($pdo, $body['settings'] ?? []);
            ccrm_audit_log($pdo, $sessionUser, 'rooms.settings_update', json_encode($saved));
            ccrm_rooms_respond(['settings' => $saved]);
        }

        default:
            ccrm_rooms_fail('unknown_action', 400);
    }
} catch (\Throwable $e) {
    if (function_exists('ccrm_log_exception')) ccrm_log_exception($e);
    error_log('[ccrm rooms] ' . $e->getMessage());
    ccrm_rooms_fail('server_error', 500);
}
