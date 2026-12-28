<?php
declare(strict_types=1);
/**
 * TOTP 2FA HTTP endpoint.
 *
 *   GET  ?action=status
 *   POST ?action=begin_setup
 *   POST ?action=confirm_setup       { code }
 *   POST ?action=regenerate_recovery (Sudo required)
 *   POST ?action=disable             (Sudo required)
 *   POST ?action=verify_login        { code, useRecovery? }
 */

require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/security_schema.php';
require_once __DIR__ . '/totp_lib.php';
require_once __DIR__ . '/sudo_lib.php';
require_once __DIR__ . '/lockdown_lib.php';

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
    $decoded = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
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
        case 'status': {
            if ($method !== 'GET') {
                http_response_code(405);
                echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
                exit;
            }
            $user = ccrm_require_auth();
            $mfa = ccrm_user_has_mfa($pdo, (string)$user['id']);
            $enabledAt = null;
            try {
                $stmt = $pdo->prepare("SELECT `enabled_at` FROM `user_totp` WHERE `user_id` = ? AND `is_enabled` = 1 LIMIT 1");
                $stmt->execute([$user['id']]);
                $val = $stmt->fetchColumn();
                $enabledAt = ($val !== false && $val !== null) ? (string)$val : null;
            } catch (\Throwable $e) { /* ignore */ }

            echo json_encode([
                'success' => true,
                'enabled' => $mfa['totp'],
                'enabledAt' => $enabledAt,
                'recoveryRemaining' => $mfa['recoveryRemaining'],
                'hasPasskey' => $mfa['passkey'],
            ]);
            exit;
        }

        case 'begin_setup': {
            if ($method !== 'POST') {
                http_response_code(405);
                echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
                exit;
            }
            $user = ccrm_require_auth(true);
            $mfa = ccrm_user_has_mfa($pdo, (string)$user['id']);
            if ($mfa['totp']) {
                http_response_code(409);
                echo json_encode(['success' => false, 'message' => 'Two-factor authentication is already enabled. Disable it first before re-enrolling.']);
                exit;
            }

            $secret = ccrm_totp_generate_secret(20);
            $issuer = defined('KOPERNIQ_PRODUCT_NAME') ? KOPERNIQ_PRODUCT_NAME : 'Koperniq';
            $email = (string)($user['email'] ?? '');
            $_SESSION['ccrm_totp_pending_secret'] = [
                'secret' => $secret,
                'uid' => (string)$user['id'],
                'exp' => time() + 600,
            ];
            if (session_status() === PHP_SESSION_ACTIVE) {
                session_write_close();
            }

            echo json_encode([
                'success' => true,
                'secret' => $secret,
                'otpauthUri' => ccrm_totp_otpauth_uri($secret, $email, $issuer),
                'period' => CCRM_TOTP_PERIOD,
                'digits' => CCRM_TOTP_DIGITS,
            ]);
            exit;
        }

        case 'confirm_setup': {
            if ($method !== 'POST') {
                http_response_code(405);
                echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
                exit;
            }
            $user = ccrm_require_auth(true);
            $pending = $_SESSION['ccrm_totp_pending_secret'] ?? null;
            if (!is_array($pending)
                || ($pending['uid'] ?? '') !== (string)$user['id']
                || (int)($pending['exp'] ?? 0) < time()
                || empty($pending['secret'])
            ) {
                unset($_SESSION['ccrm_totp_pending_secret']);
                if (session_status() === PHP_SESSION_ACTIVE) {
                    session_write_close();
                }
                http_response_code(400);
                echo json_encode(['success' => false, 'message' => 'Setup session expired. Please start again.']);
                exit;
            }

            $code = (string)($data['code'] ?? '');
            $secret = (string)$pending['secret'];
            $matchedStep = ccrm_totp_verify_secret_code($secret, $code);
            if ($matchedStep === null) {
                if (session_status() === PHP_SESSION_ACTIVE) {
                    session_write_close();
                }
                http_response_code(400);
                echo json_encode(['success' => false, 'message' => 'Invalid verification code.']);
                exit;
            }

            $secretEnc = ccrm_encrypt_secret($secret);
            $pdo->prepare(
                "INSERT INTO `user_totp` (`user_id`, `secret_enc`, `is_enabled`, `last_used_step`, `enabled_at`, `updated_at`)
                 VALUES (?, ?, 1, ?, NOW(), NOW())
                 ON DUPLICATE KEY UPDATE
                   `secret_enc` = VALUES(`secret_enc`),
                   `is_enabled` = 1,
                   `last_used_step` = VALUES(`last_used_step`),
                   `enabled_at` = NOW(),
                   `updated_at` = NOW()"
            )->execute([(string)$user['id'], $secretEnc, $matchedStep]);

            $recoveryCodes = ccrm_recovery_generate_codes($pdo, (string)$user['id'], 8);
            unset($_SESSION['ccrm_totp_pending_secret']);
            $_SESSION['ccrm_mfa_enroll_required'] = false;
            ccrm_sudo_grant(600);
            if (session_status() === PHP_SESSION_ACTIVE) {
                session_write_close();
            }

            ccrm_audit_log($pdo, $user, 'security.totp_enabled', 'TOTP 2FA enabled');
            echo json_encode([
                'success' => true,
                'recoveryCodes' => $recoveryCodes,
            ]);
            exit;
        }

        case 'regenerate_recovery': {
            if ($method !== 'POST') {
                http_response_code(405);
                echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
                exit;
            }
            $user = ccrm_require_auth(true);
            ccrm_require_sudo($pdo, $user);
            $mfa = ccrm_user_has_mfa($pdo, (string)$user['id']);
            if (!$mfa['totp']) {
                if (session_status() === PHP_SESSION_ACTIVE) {
                    session_write_close();
                }
                http_response_code(400);
                echo json_encode(['success' => false, 'message' => 'Two-factor authentication is not enabled.']);
                exit;
            }

            $recoveryCodes = ccrm_recovery_generate_codes($pdo, (string)$user['id'], 8);
            if (session_status() === PHP_SESSION_ACTIVE) {
                session_write_close();
            }
            ccrm_audit_log($pdo, $user, 'security.totp_recovery_regenerated', 'Recovery codes regenerated');
            echo json_encode([
                'success' => true,
                'recoveryCodes' => $recoveryCodes,
            ]);
            exit;
        }

        case 'disable': {
            if ($method !== 'POST') {
                http_response_code(405);
                echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
                exit;
            }
            $user = ccrm_require_auth(true);
            ccrm_require_sudo($pdo, $user);

            $policies = ccrm_security_get_policies($pdo);
            if (!empty($policies['require_admin_mfa']) && ccrm_is_admin($user)) {
                $mfa = ccrm_user_has_mfa($pdo, (string)$user['id']);
                if (!$mfa['passkey']) {
                    if (session_status() === PHP_SESSION_ACTIVE) {
                        session_write_close();
                    }
                    http_response_code(400);
                    echo json_encode([
                        'success' => false,
                        'message' => 'Cannot disable TOTP while admin MFA is required and no passkey is registered.',
                    ]);
                    exit;
                }
            }

            $pdo->prepare("DELETE FROM `user_totp` WHERE `user_id` = ?")->execute([(string)$user['id']]);
            $pdo->prepare("DELETE FROM `user_recovery_codes` WHERE `user_id` = ?")->execute([(string)$user['id']]);
            if (session_status() === PHP_SESSION_ACTIVE) {
                session_write_close();
            }

            ccrm_audit_log($pdo, $user, 'security.totp_disabled', 'TOTP 2FA disabled');
            echo json_encode(['success' => true]);
            exit;
        }

        case 'verify_login': {
            if ($method !== 'POST') {
                http_response_code(405);
                echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
                exit;
            }
            ccrm_start_session();
            $pending = $_SESSION['ccrm_pending_2fa'] ?? null;
            if (!is_array($pending) || empty($pending['uid']) || (int)($pending['exp'] ?? 0) < time()) {
                unset($_SESSION['ccrm_pending_2fa']);
                if (session_status() === PHP_SESSION_ACTIVE) {
                    session_write_close();
                }
                http_response_code(401);
                echo json_encode(['success' => false, 'message' => 'Two-factor challenge expired. Please sign in again.']);
                exit;
            }

            // Rate-limit 2FA attempts inside pending session (5 failures / 10 min).
            $now = time();
            $fails = array_values(array_filter(
                is_array($_SESSION['ccrm_2fa_fails'] ?? null) ? $_SESSION['ccrm_2fa_fails'] : [],
                static fn($ts): bool => is_int($ts) && ($now - $ts) < 600
            ));
            if (count($fails) >= 5) {
                unset($_SESSION['ccrm_pending_2fa']);
                $_SESSION['ccrm_2fa_fails'] = $fails;
                if (session_status() === PHP_SESSION_ACTIVE) {
                    session_write_close();
                }
                http_response_code(429);
                echo json_encode(['success' => false, 'message' => 'Too many invalid codes. Please sign in again.']);
                exit;
            }

            $userId = (string)$pending['uid'];
            $remember = !empty($pending['remember']);
            $code = trim((string)($data['code'] ?? ''));
            $useRecovery = !empty($data['useRecovery']);

            $stmt = $pdo->prepare("SELECT * FROM `users` WHERE `id` = ? LIMIT 1");
            $stmt->execute([$userId]);
            $row = $stmt->fetch(\PDO::FETCH_ASSOC);
            if (!$row) {
                unset($_SESSION['ccrm_pending_2fa']);
                if (session_status() === PHP_SESSION_ACTIVE) {
                    session_write_close();
                }
                http_response_code(401);
                echo json_encode(['success' => false, 'message' => 'Account not found.']);
                exit;
            }

            $lockdown = ccrm_is_locked_down($pdo);
            if (!empty($lockdown['active']) && !ccrm_is_admin($row)) {
                unset($_SESSION['ccrm_pending_2fa']);
                if (session_status() === PHP_SESSION_ACTIVE) {
                    session_write_close();
                }
                http_response_code(503);
                echo json_encode([
                    'success' => false,
                    'code' => 'SYSTEM_LOCKDOWN',
                    'message' => 'System is in emergency read-only lockdown.',
                    'reason' => $lockdown['reason'],
                ]);
                exit;
            }

            $normalizedDigits = (string)preg_replace('/[\s-]+/', '', $code);
            $ok = false;
            $usedRecovery = false;
            if (!$useRecovery && preg_match('/^\d{6}$/', $normalizedDigits)) {
                $ok = ccrm_totp_verify_and_consume($pdo, $userId, $normalizedDigits);
            } else {
                $ok = ccrm_recovery_consume_code($pdo, $userId, $code);
                $usedRecovery = $ok;
            }

            if (!$ok) {
                $fails[] = $now;
                $_SESSION['ccrm_2fa_fails'] = $fails;
                if (session_status() === PHP_SESSION_ACTIVE) {
                    session_write_close();
                }
                ccrm_audit_log($pdo, ['id' => $row['id'], 'email' => $row['email']], 'auth.login_failed', 'invalid 2fa code');
                http_response_code(401);
                echo json_encode([
                    'success' => false,
                    'message' => 'Invalid verification code.',
                    'attemptsRemaining' => max(0, 5 - count($fails)),
                ]);
                exit;
            }

            unset($_SESSION['ccrm_pending_2fa'], $_SESSION['ccrm_2fa_fails']);

            $clientIp = $_SERVER['REMOTE_ADDR'] ?? '';
            try {
                $pdo->prepare("DELETE FROM `login_attempts` WHERE `ip` = ? OR `email` = ?")
                    ->execute([$clientIp, (string)$row['email']]);
            } catch (\Throwable $e) { /* ignore */ }

            $authMethod = $usedRecovery ? 'recovery' : 'totp';
            $profile = ccrm_establish_login_session($pdo, $row, $remember, $authMethod);
            $_SESSION['ccrm_pw_auth_at'] = time();
            $_SESSION['ccrm_mfa_enroll_required'] = false;
            if (session_status() === PHP_SESSION_ACTIVE) {
                session_write_close();
            }

            $detail = $usedRecovery ? '2fa recovery code' : '2fa totp';
            if ($remember) {
                $detail .= ' (remember me)';
            }
            ccrm_audit_log($pdo, ['id' => $row['id'], 'email' => $row['email']], 'auth.login_success', $detail);

            echo json_encode([
                'success' => true,
                'user' => $profile,
                'usedRecovery' => $usedRecovery,
            ]);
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
    echo json_encode(['success' => false, 'message' => 'Two-factor operation failed.']);
    exit;
}
