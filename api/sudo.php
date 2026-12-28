<?php
declare(strict_types=1);
/**
 * Sudo (step-up) verification endpoint.
 *
 *   POST ?action=verify   { code?, password? }
 *
 * Rate-limited to 5 failures / 10 minutes per session.
 */

require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/security_schema.php';
require_once __DIR__ . '/totp_lib.php';
require_once __DIR__ . '/sudo_lib.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');
ccrm_send_cors('POST, OPTIONS');

if (strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET')) !== 'POST') {
    http_response_code(405);
    echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
    exit;
}
if (ccrm_is_cross_site_mutation()) {
    http_response_code(403);
    echo json_encode(['success' => false, 'message' => 'Cross-origin request blocked.']);
    exit;
}

$raw = file_get_contents('php://input');
$data = (is_string($raw) && $raw !== '') ? (json_decode($raw, true) ?: []) : [];
$action = trim((string)($_GET['action'] ?? $data['action'] ?? 'verify'));

if ($action !== 'verify') {
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'Unknown action.']);
    exit;
}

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

$user = ccrm_require_auth(true);

// Per-session rate limit: 5 failures / 10 minutes
$now = time();
$fails = array_values(array_filter(
    is_array($_SESSION['ccrm_sudo_fails'] ?? null) ? $_SESSION['ccrm_sudo_fails'] : [],
    static fn($ts): bool => is_int($ts) && ($now - $ts) < 600
));
if (count($fails) >= 5) {
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }
    http_response_code(429);
    echo json_encode([
        'success' => false,
        'message' => 'Too many failed verification attempts. Please wait a few minutes.',
    ]);
    exit;
}

$code = trim((string)($data['code'] ?? ''));
$password = (string)($data['password'] ?? '');

if ($code === '' && $password === '') {
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'Verification code or password is required.']);
    exit;
}

$ok = false;
$methodUsed = '';

if ($code !== '') {
    $ok = ccrm_totp_verify_and_consume($pdo, (string)$user['id'], $code);
    $methodUsed = 'totp';
} elseif ($password !== '') {
    try {
        $stmt = $pdo->prepare("SELECT `password_hash` FROM `users` WHERE `id` = ? LIMIT 1");
        $stmt->execute([(string)$user['id']]);
        $stored = (string)$stmt->fetchColumn();
        if ($stored !== '') {
            if (ccrm_is_hash($stored)) {
                $ok = password_verify($password, $stored);
            } else {
                $ok = hash_equals($stored, $password);
            }
        }
    } catch (\Throwable $e) {
        $ok = false;
    }
    $methodUsed = 'password';
}

if (!$ok) {
    $fails[] = $now;
    $_SESSION['ccrm_sudo_fails'] = $fails;
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }
    ccrm_audit_log($pdo, $user, 'auth.sudo_failed', 'method=' . $methodUsed);
    http_response_code(403);
    echo json_encode([
        'success' => false,
        'message' => $methodUsed === 'totp' ? 'Invalid verification code.' : 'Invalid password.',
        'attemptsRemaining' => max(0, 5 - count($fails)),
    ]);
    exit;
}

unset($_SESSION['ccrm_sudo_fails']);
$sudoUntil = ccrm_sudo_grant(600);
if (session_status() === PHP_SESSION_ACTIVE) {
    session_write_close();
}

ccrm_audit_log($pdo, $user, 'auth.sudo_granted', 'method=' . $methodUsed);
echo json_encode([
    'success' => true,
    'sudoUntil' => gmdate('c', $sudoUntil),
]);
