<?php
declare(strict_types=1);
/**
 * Active sessions listing and revocation endpoint.
 *
 *   GET  ?action=list_mine
 *   POST ?action=revoke_mine        { id }
 *   POST ?action=revoke_other_mine
 *   GET  ?action=list_all           (admin)
 *   POST ?action=revoke_any         { id } (admin + Sudo)
 *
 * Never exposes raw session_hash or ua_hash values.
 */

require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/security_schema.php';
require_once __DIR__ . '/sudo_lib.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');
ccrm_send_cors('GET, POST, OPTIONS');

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
if ($method === 'POST' && ccrm_is_cross_site_mutation()) {
    http_response_code(403);
    echo json_encode(['success' => false, 'message' => 'Cross-origin request blocked.']);
    exit;
}

$data = [];
if ($method === 'POST') {
    $raw = file_get_contents('php://input');
    $decoded = (is_string($raw) && $raw !== '') ? json_decode($raw, true) : null;
    if (is_array($decoded)) {
        $data = $decoded;
    }
}
$action = trim((string)($_GET['action'] ?? $data['action'] ?? ''));

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    http_response_code(503);
    echo json_encode(['success' => false, 'installed' => false, 'message' => (KOPERNIQ_PRODUCT_NAME . ' is not installed yet.')]);
    exit;
}
require_once $configFile;

try {
    $pdo = get_db_connection();
    ccrm_security_ensure_tables($pdo);
} catch (\Throwable $e) {
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Database connection failed.']);
    exit;
}

try {
    switch ($action) {
        case 'list_mine': {
            if ($method !== 'GET') {
                http_response_code(405);
                echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
                exit;
            }
            $user = ccrm_require_auth(true);
            $currentSidRow = (string)($_SESSION['ccrm_sid_row'] ?? '');
            if (session_status() === PHP_SESSION_ACTIVE) {
                session_write_close();
            }

            $stmt = $pdo->prepare(
                "SELECT `id`, `ip`, `device_label`, `auth_method`, `created_at`, `last_seen_at`
                   FROM `user_sessions`
                  WHERE `user_id` = ? AND `revoked_at` IS NULL
                  ORDER BY `last_seen_at` DESC"
            );
            $stmt->execute([(string)$user['id']]);
            $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC) ?: [];

            $sessions = [];
            foreach ($rows as $r) {
                $sessions[] = [
                    'id' => (string)$r['id'],
                    'ip' => $r['ip'] !== null ? (string)$r['ip'] : '',
                    'deviceLabel' => (string)($r['device_label'] ?? 'Unknown device'),
                    'authMethod' => (string)($r['auth_method'] ?? 'password'),
                    'createdAt' => (string)$r['created_at'],
                    'lastSeenAt' => (string)$r['last_seen_at'],
                    'isCurrent' => ($currentSidRow !== '' && hash_equals($currentSidRow, (string)$r['id'])),
                ];
            }

            echo json_encode(['success' => true, 'sessions' => $sessions]);
            exit;
        }

        case 'revoke_mine': {
            if ($method !== 'POST') {
                http_response_code(405);
                echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
                exit;
            }
            $user = ccrm_require_auth(true);
            $currentSidRow = (string)($_SESSION['ccrm_sid_row'] ?? '');
            $id = trim((string)($data['id'] ?? ''));
            if ($id === '') {
                if (session_status() === PHP_SESSION_ACTIVE) {
                    session_write_close();
                }
                http_response_code(400);
                echo json_encode(['success' => false, 'message' => 'Session id is required.']);
                exit;
            }

            $upd = $pdo->prepare(
                "UPDATE `user_sessions`
                    SET `revoked_at` = NOW(), `revoked_by` = ?
                  WHERE `id` = ? AND `user_id` = ? AND `revoked_at` IS NULL"
            );
            $upd->execute([(string)$user['id'], $id, (string)$user['id']]);
            $revoked = $upd->rowCount() > 0;

            $isSelf = ($currentSidRow !== '' && hash_equals($currentSidRow, $id));
            if ($revoked && $isSelf) {
                ccrm_destroy_session($pdo);
            } elseif (session_status() === PHP_SESSION_ACTIVE) {
                session_write_close();
            }

            if ($revoked) {
                ccrm_audit_log($pdo, $user, 'security.session_revoked', $isSelf ? 'own current session' : 'own session');
            }
            echo json_encode(['success' => true, 'revoked' => $revoked, 'signedOut' => ($revoked && $isSelf)]);
            exit;
        }

        case 'revoke_other_mine': {
            if ($method !== 'POST') {
                http_response_code(405);
                echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
                exit;
            }
            $user = ccrm_require_auth(true);
            $currentSidRow = (string)($_SESSION['ccrm_sid_row'] ?? '');
            if (session_status() === PHP_SESSION_ACTIVE) {
                session_write_close();
            }

            if ($currentSidRow !== '') {
                $upd = $pdo->prepare(
                    "UPDATE `user_sessions`
                        SET `revoked_at` = NOW(), `revoked_by` = ?
                      WHERE `user_id` = ? AND `id` <> ? AND `revoked_at` IS NULL"
                );
                $upd->execute([(string)$user['id'], (string)$user['id'], $currentSidRow]);
            } else {
                $upd = $pdo->prepare(
                    "UPDATE `user_sessions`
                        SET `revoked_at` = NOW(), `revoked_by` = ?
                      WHERE `user_id` = ? AND `revoked_at` IS NULL"
                );
                $upd->execute([(string)$user['id'], (string)$user['id']]);
            }
            $count = $upd->rowCount();
            if ($count > 0) {
                ccrm_audit_log($pdo, $user, 'security.session_revoked', 'revoked ' . $count . ' other own session(s)');
            }
            echo json_encode(['success' => true, 'revokedCount' => $count]);
            exit;
        }

        case 'list_all': {
            if ($method !== 'GET') {
                http_response_code(405);
                echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
                exit;
            }
            $user = ccrm_require_auth(true);
            if (!ccrm_is_admin($user)) {
                if (session_status() === PHP_SESSION_ACTIVE) {
                    session_write_close();
                }
                http_response_code(403);
                echo json_encode(['success' => false, 'message' => 'Administrator privileges required.']);
                exit;
            }
            $currentSidRow = (string)($_SESSION['ccrm_sid_row'] ?? '');
            if (session_status() === PHP_SESSION_ACTIVE) {
                session_write_close();
            }

            $stmt = $pdo->query(
                "SELECT s.`id`, s.`user_id`, s.`ip`, s.`device_label`, s.`auth_method`, s.`created_at`, s.`last_seen_at`,
                        u.`name` AS `user_name`, u.`email` AS `user_email`, u.`role` AS `user_role`
                   FROM `user_sessions` s
                   LEFT JOIN `users` u ON u.`id` = s.`user_id`
                  WHERE s.`revoked_at` IS NULL
                  ORDER BY s.`last_seen_at` DESC
                  LIMIT 500"
            );
            $rows = $stmt ? ($stmt->fetchAll(\PDO::FETCH_ASSOC) ?: []) : [];

            $sessions = [];
            foreach ($rows as $r) {
                $sessions[] = [
                    'id' => (string)$r['id'],
                    'userId' => (string)$r['user_id'],
                    'userName' => (string)($r['user_name'] ?? ''),
                    'userEmail' => (string)($r['user_email'] ?? ''),
                    'userRole' => ccrm_role_label((string)($r['user_role'] ?? 'Viewer')),
                    'ip' => $r['ip'] !== null ? (string)$r['ip'] : '',
                    'deviceLabel' => (string)($r['device_label'] ?? 'Unknown device'),
                    'authMethod' => (string)($r['auth_method'] ?? 'password'),
                    'createdAt' => (string)$r['created_at'],
                    'lastSeenAt' => (string)$r['last_seen_at'],
                    'isCurrent' => ($currentSidRow !== '' && hash_equals($currentSidRow, (string)$r['id'])),
                ];
            }

            echo json_encode(['success' => true, 'sessions' => $sessions]);
            exit;
        }

        case 'revoke_any': {
            if ($method !== 'POST') {
                http_response_code(405);
                echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
                exit;
            }
            $user = ccrm_require_auth(true);
            if (!ccrm_is_admin($user)) {
                if (session_status() === PHP_SESSION_ACTIVE) {
                    session_write_close();
                }
                http_response_code(403);
                echo json_encode(['success' => false, 'message' => 'Administrator privileges required.']);
                exit;
            }
            ccrm_require_sudo($pdo, $user);

            $id = trim((string)($data['id'] ?? ''));
            if ($id === '') {
                if (session_status() === PHP_SESSION_ACTIVE) {
                    session_write_close();
                }
                http_response_code(400);
                echo json_encode(['success' => false, 'message' => 'Session id is required.']);
                exit;
            }

            $lookup = $pdo->prepare(
                "SELECT s.`id`, s.`user_id`, u.`email` FROM `user_sessions` s LEFT JOIN `users` u ON u.`id` = s.`user_id` WHERE s.`id` = ? LIMIT 1"
            );
            $lookup->execute([$id]);
            $target = $lookup->fetch(\PDO::FETCH_ASSOC);

            $upd = $pdo->prepare(
                "UPDATE `user_sessions` SET `revoked_at` = NOW(), `revoked_by` = ? WHERE `id` = ? AND `revoked_at` IS NULL"
            );
            $upd->execute([(string)$user['id'], $id]);
            $revoked = $upd->rowCount() > 0;

            if (session_status() === PHP_SESSION_ACTIVE) {
                session_write_close();
            }
            if ($revoked) {
                $targetEmail = (string)($target['email'] ?? ($target['user_id'] ?? $id));
                ccrm_audit_log($pdo, $user, 'security.session_revoked', 'admin revoked session for ' . $targetEmail);
            }
            echo json_encode(['success' => true, 'revoked' => $revoked]);
            exit;
        }

        default:
            http_response_code(400);
            echo json_encode(['success' => false, 'message' => 'Unknown action.']);
            exit;
    }
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Session operation failed.']);
    exit;
}
