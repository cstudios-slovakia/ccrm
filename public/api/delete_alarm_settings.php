<?php
/**
 * Settings of the mass-deletion alarm (api/delete_alarm.php), shown in Settings -> Audit log.
 *
 *   GET                                       {enabled, threshold, minThreshold, emails}
 *   POST {enabled?, threshold?, emails?}      the same, after saving
 *
 * Administrators only, read and write: the block sits in the administrator-only audit screen, and a
 * setting that decides who is told about deletions must not be editable by the people it watches.
 * Saved straight into system_settings (DELETE_ALARM_ENABLED, DELETE_ALARM_THRESHOLD,
 * DELETE_ALARM_EMAILS) rather than through the big settings blob, like api/lead_quiet.php.
 */
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/delete_alarm.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
ccrm_send_cors('GET, POST, OPTIONS');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    exit(0);
}
$user = ccrm_require_admin();

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    $configFile = dirname(__DIR__, 2) . '/config.php';
}
if (file_exists($configFile)) {
    require_once $configFile;
}

try {
    $pdo = function_exists('get_db_connection') ? get_db_connection() : ccrm_auth_pdo();
    if (!$pdo) {
        throw new Exception('Database connection unavailable.');
    }

    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
        $body = json_decode((string)file_get_contents('php://input'), true);
        if (!is_array($body)) {
            http_response_code(400);
            echo json_encode(['error' => 'Invalid JSON body.']);
            exit;
        }
        $put = $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)");
        if (array_key_exists('enabled', $body)) {
            $put->execute(['DELETE_ALARM_ENABLED', $body['enabled'] ? '1' : '0']);
        }
        if (array_key_exists('threshold', $body)) {
            $put->execute(['DELETE_ALARM_THRESHOLD', (string)ccrm_delete_alarm_normalize_threshold($body['threshold'])]);
        }
        if (array_key_exists('emails', $body)) {
            $put->execute(['DELETE_ALARM_EMAILS', implode(', ', ccrm_delete_alarm_parse_emails(is_string($body['emails']) ? $body['emails'] : ''))]);
        }
        ccrm_audit_log($pdo, $user, 'mass_delete.settings', 'Mass-deletion alarm settings changed');
    }

    $s = ccrm_delete_alarm_settings($pdo);
    echo json_encode([
        'enabled' => $s['enabled'],
        'threshold' => $s['threshold'],
        'minThreshold' => CCRM_DELETE_ALARM_MIN_THRESHOLD,
        'emails' => implode(', ', $s['emails']),
    ]);
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    http_response_code(500);
    echo json_encode(['error' => 'An internal error occurred.']);
}
