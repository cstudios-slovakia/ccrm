<?php
/**
 * Leads without movement: the reminder setting and the snooze (see api/lead_quiet_lib.php).
 *
 *   GET                                  {days}              the "remind after N days" setting (0 = off); any signed-in user
 *   POST {action: "set_days", days}      {days}              change it; needs edit on Settings -> pipeline stages (the SLA gate)
 *   POST {action: "snooze", leadId, days}  {until}           snooze one lead for 7 / 14 / 21 / 28 days; needs edit on leads
 *
 * A snooze is one column on the lead, shared by everyone, and is deliberately not a timeline entry:
 * that would count as movement and end the quiet period it was meant to postpone.
 */
require_once __DIR__ . '/record_versions.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/lead_quiet_lib.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
ccrm_send_cors('GET, POST, OPTIONS');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    exit(0);
}
$user = ccrm_require_auth();

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    $configFile = dirname(__DIR__, 2) . '/config.php';
}
if (file_exists($configFile)) {
    require_once $configFile;
}

if (!function_exists('ccrm_lead_quiet_fail')) {
    function ccrm_lead_quiet_fail(int $status, string $message): void {
        http_response_code($status);
        echo json_encode(['error' => $message]);
        exit;
    }
}

try {
    $pdo = function_exists('get_db_connection') ? get_db_connection() : ccrm_auth_pdo();
    if (!$pdo) {
        throw new Exception('Database connection unavailable.');
    }
    ccrm_apply_schema($pdo);
    ccrm_lead_quiet_heal($pdo);
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    ccrm_lead_quiet_fail(500, 'Database connection failed.');
}

$scope = ccrm_read_scope($pdo, $user);

try {
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
        echo json_encode(['days' => ccrm_lead_quiet_days($pdo)]);
        exit;
    }

    $body = json_decode((string)file_get_contents('php://input'), true);
    if (!is_array($body)) {
        ccrm_lead_quiet_fail(400, 'Invalid JSON body.');
    }
    $action = (string)($body['action'] ?? '');

    if ($action === 'set_days') {
        if (!ccrm_can($scope, 'pipeline_stages', 'edit')) {
            ccrm_lead_quiet_fail(403, "Permission 'pipeline_stages' at level 'edit' required.");
        }
        $days = ccrm_lead_quiet_normalize_days($body['days'] ?? 0);
        $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('LEAD_QUIET_DAYS', ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)")
            ->execute([(string)$days]);
        echo json_encode(['days' => $days]);
        exit;
    }

    if ($action === 'snooze') {
        $leadId = (string)($body['leadId'] ?? '');
        $days = (int)($body['days'] ?? 0);
        if ($leadId === '' || !in_array($days, ccrm_lead_quiet_snooze_choices(), true)) {
            ccrm_lead_quiet_fail(400, 'A lead and 7, 14, 21 or 28 days are required.');
        }
        $stmt = $pdo->prepare("SELECT `id`, `adjustment` FROM `leads` WHERE `id` = ? LIMIT 1");
        $stmt->execute([$leadId]);
        $row = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$row || !ccrm_lead_row_visible($row, $scope)) {
            ccrm_lead_quiet_fail(404, 'The lead does not exist.');
        }
        $module = ccrm_is_client_record($row) ? 'clients' : 'leads';
        if (!ccrm_can($scope, $module, 'edit')) {
            ccrm_lead_quiet_fail(403, "Permission '{$module}' at level 'edit' required.");
        }
        $until = date('Y-m-d', strtotime(date('Y-m-d') . " +{$days} days"));
        // updated_at moves on purpose: the other open browsers notice the change and pick the snooze up.
        $pdo->prepare("UPDATE `leads` SET `stale_snooze_until` = ? WHERE `id` = ?")->execute([$until, $leadId]);
        ccrm_bump_version($pdo, 'leads', $leadId);
        echo json_encode(['until' => $until]);
        exit;
    }

    ccrm_lead_quiet_fail(400, 'Unknown action.');
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    ccrm_lead_quiet_fail(500, 'An internal error occurred.');
}
