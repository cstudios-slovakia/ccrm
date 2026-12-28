<?php
/**
 * Server-side credential verification. Replaces the previous client-side
 * password comparison (which required broadcasting every user's password to
 * the browser). On success it establishes a session and returns the user
 * profile WITHOUT any password material.
 */
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/security_schema.php';
require_once __DIR__ . '/totp_lib.php';
require_once __DIR__ . '/lockdown_lib.php';

header('Content-Type: application/json');
ccrm_send_cors('POST, OPTIONS');

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    http_response_code(405);
    echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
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
} catch (\Exception $e) {
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Database connection failed.']);
    exit;
}

$data     = json_decode(file_get_contents('php://input'), true) ?: [];
$email    = trim((string)($data['email'] ?? ''));
$password = (string)($data['password'] ?? '');
$remember = !empty($data['remember']);

if ($email === '' || $password === '') {
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'Email and password are required.']);
    exit;
}

// --- Login rate limiting ---------------------------------------------------
// Throttle repeated failures per client IP to blunt online password guessing.
// Deliberately fail-open: any error in the throttle path must never block a
// legitimate login.
$clientIp = $_SERVER['REMOTE_ADDR'] ?? '';
// Failures allowed per IP (and per email) in the 15-minute window before the
// throttle answers 429. The login screen warns when few are left, so the number lives here once.
if (!defined('CCRM_LOGIN_MAX_ATTEMPTS')) {
    define('CCRM_LOGIN_MAX_ATTEMPTS', 20);
}
if (!defined('CCRM_LOGIN_MAX_EMAIL_ATTEMPTS')) {
    define('CCRM_LOGIN_MAX_EMAIL_ATTEMPTS', 12);
}
$recentFailures = 0;
$recentEmailFailures = 0;
$recordLoginFailure = function (string $reason = 'bad password') use ($pdo, $clientIp, $email) {
    try {
        $pdo->prepare("INSERT INTO `login_attempts` (`ip`, `email`) VALUES (?, ?)")->execute([$clientIp, $email]);
    } catch (\Throwable $e) { /* ignore */ }
    // Forensic trail (VULN-24). The attempted address is recorded, never the password.
    ccrm_audit_log($pdo, ['id' => null, 'email' => mb_substr($email, 0, 255)], 'auth.login_failed', $reason);
};
try {
    $pdo->exec("CREATE TABLE IF NOT EXISTS `login_attempts` (
        `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
        `ip` VARCHAR(45) NULL,
        `email` VARCHAR(255) NULL,
        `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX `idx_ip_time` (`ip`, `created_at`),
        INDEX `idx_email_time` (`email`, `created_at`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");
    // Prune rows older than the throttle window. Nothing ever deleted these
    // except a successful login from the same IP, so on an instance that gets
    // scanned the table grew without bound and made the COUNT below slower over
    // time. Runs occasionally rather than on every attempt.
    if (random_int(1, 20) === 1) {
        $pdo->exec("DELETE FROM `login_attempts` WHERE `created_at` < (NOW() - INTERVAL 1 DAY)");
    }
    $cntStmt = $pdo->prepare("SELECT COUNT(*) FROM `login_attempts` WHERE `ip` = ? AND `created_at` > (NOW() - INTERVAL 15 MINUTE)");
    $cntStmt->execute([$clientIp]);
    $recentFailures = (int)$cntStmt->fetchColumn();

    $emailCntStmt = $pdo->prepare("SELECT COUNT(*) FROM `login_attempts` WHERE `email` = ? AND `created_at` > (NOW() - INTERVAL 15 MINUTE)");
    $emailCntStmt->execute([$email]);
    $recentEmailFailures = (int)$emailCntStmt->fetchColumn();

    if ($recentFailures >= CCRM_LOGIN_MAX_ATTEMPTS || $recentEmailFailures >= CCRM_LOGIN_MAX_EMAIL_ATTEMPTS) {
        $lockReason = $recentFailures >= CCRM_LOGIN_MAX_ATTEMPTS
            ? 'Too many failed logins from this address'
            : 'Too many failed logins for this account';
        // Log the lockout once per window and address, not once per blocked request.
        try {
            $seen = $pdo->prepare("SELECT 1 FROM `audit_log` WHERE `action` = 'auth.lockout' AND (`ip` = ? OR `actor_email` = ?) AND `created_at` > (NOW() - INTERVAL 15 MINUTE) LIMIT 1");
            $seen->execute([$clientIp, mb_substr($email, 0, 255)]);
            if (!$seen->fetchColumn()) {
                ccrm_audit_log($pdo, ['id' => null, 'email' => mb_substr($email, 0, 255)], 'auth.lockout', $lockReason);
            }
        } catch (\Throwable $e) { /* never block the response on the audit trail */ }
        http_response_code(429);
        echo json_encode([
            'success' => false,
            'locked' => true,
            'lock_minutes' => 15,
            'message' => 'Too many login attempts. Please wait a few minutes and try again.',
        ]);
        exit;
    }
} catch (\Throwable $e) {
    // fail open — never lock users out because of a throttle-store error
}

$stmt = $pdo->prepare("SELECT * FROM `users` WHERE `email` = ? LIMIT 1");
$stmt->execute([$email]);
$row = $stmt->fetch();

// The message never says which half was wrong. attempts_remaining counts this
// failure too; the login screen only mentions it once few are left.
$genericError = [
    'success' => false,
    'message' => 'Invalid email or password.',
    'attempts_remaining' => max(0, min(CCRM_LOGIN_MAX_ATTEMPTS - $recentFailures, CCRM_LOGIN_MAX_EMAIL_ATTEMPTS - $recentEmailFailures) - 1),
    'lock_minutes' => 15,
];

if (!$row) {
    // Constant-ish work factor to blunt user-enumeration timing.
    password_verify($password, '$2y$10$usesomesillystringforsalt0000000000000000000000000000');
    $recordLoginFailure('unknown account');
    http_response_code(401);
    echo json_encode($genericError);
    exit;
}

$stored = (string)$row['password_hash'];
$ok = false;

if (ccrm_is_hash($stored)) {
    $ok = password_verify($password, $stored);
} else {
    // Legacy rows created before hashing: compare plain text, then upgrade.
    $ok = hash_equals($stored, $password);
    if ($ok) {
        $upd = $pdo->prepare("UPDATE `users` SET `password_hash` = ? WHERE `id` = ?");
        $upd->execute([password_hash($password, PASSWORD_DEFAULT), $row['id']]);
    }
}

if (!$ok) {
    $recordLoginFailure();
    http_response_code(401);
    echo json_encode($genericError);
    exit;
}

// Emergency read-only lockdown: only administrators may sign in.
$policies = ccrm_security_get_policies($pdo);
if (!empty($policies['lockdown_active']) && !ccrm_is_admin($row)) {
    http_response_code(503);
    echo json_encode([
        'success' => false,
        'code' => 'SYSTEM_LOCKDOWN',
        'message' => 'System is in emergency read-only lockdown.',
        'reason' => (string)($policies['lockdown_reason'] ?? ''),
    ]);
    exit;
}

// Check MFA status (fail-soft if security tables are not created yet).
$mfa = ccrm_user_has_mfa($pdo, (string)$row['id']);
if ($mfa['totp']) {
    ccrm_start_session();
    session_regenerate_id(true);
    $_SESSION['ccrm_pending_2fa'] = [
        'uid' => (string)$row['id'],
        'email' => (string)$row['email'],
        'remember' => $remember,
        'exp' => time() + 300,
    ];
    unset($_SESSION['ccrm_uid'], $_SESSION['ccrm_role'], $_SESSION['ccrm_email'], $_SESSION['ccrm_2fa_fails']);
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }
    echo json_encode([
        'success' => false,
        'requires2fa' => true,
        'email' => $row['email'],
        'methods' => ['totp', 'recovery'],
    ]);
    exit;
}

// Successful login — clear this IP's and email's recent failures.
try {
    $pdo->prepare("DELETE FROM `login_attempts` WHERE `ip` = ? OR `email` = ?")->execute([$clientIp, $email]);
} catch (\Throwable $e) { /* ignore */ }

$profile = ccrm_establish_login_session($pdo, $row, $remember, 'password');
// Lets this session add a passkey without retyping the password for a few
// minutes (passkeys.php register_options). Set after the call above, which
// regenerates the session id and clears any older marker.
$_SESSION['ccrm_pw_auth_at'] = time();

$mfaEnrollmentRequired = (!empty($policies['require_admin_mfa']) && ccrm_is_admin($row) && !$mfa['any']);
$_SESSION['ccrm_mfa_enroll_required'] = $mfaEnrollmentRequired;

ccrm_audit_log($pdo, ['id' => $row['id'], 'email' => $row['email']], 'auth.login_success', $remember ? 'remember me' : null);

$response = [
    'success' => true,
    'user' => $profile,
];
if ($mfaEnrollmentRequired) {
    $response['mfaEnrollmentRequired'] = true;
}
echo json_encode($response);
