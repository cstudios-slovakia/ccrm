<?php
/**
 * Sudo (step-up) authentication helpers.
 * Grants a short-lived elevated window in the PHP session for destructive/security actions.
 */

if (!function_exists('ccrm_sudo_until')) {
    /** Return unix timestamp until Sudo is active, or null if expired/absent. */
    function ccrm_sudo_until(): ?int {
        if (session_status() === PHP_SESSION_NONE && !headers_sent() && function_exists('ccrm_start_session')) {
            ccrm_start_session();
        }
        $until = (int)($_SESSION['ccrm_sudo_until'] ?? 0);
        return $until > time() ? $until : null;
    }
}

if (!function_exists('ccrm_sudo_is_active')) {
    function ccrm_sudo_is_active(): bool {
        return ccrm_sudo_until() !== null;
    }
}

if (!function_exists('ccrm_sudo_grant')) {
    /** Grant Sudo mode in the current session for $ttlSeconds (default 10 min). */
    function ccrm_sudo_grant(int $ttlSeconds = 600): int {
        $wasClosed = (session_status() === PHP_SESSION_NONE);
        if ($wasClosed && !headers_sent() && function_exists('ccrm_start_session')) {
            ccrm_start_session();
        }
        $until = time() + max(60, $ttlSeconds);
        $_SESSION['ccrm_sudo_until'] = $until;
        if ($wasClosed && session_status() === PHP_SESSION_ACTIVE) {
            session_write_close();
        }
        return $until;
    }
}

if (!function_exists('ccrm_require_sudo')) {
    /** Enforce active Sudo mode, emitting HTTP 403 SUDO_REQUIRED JSON and exiting otherwise. */
    function ccrm_require_sudo(PDO $pdo, array $user): void {
        if (ccrm_sudo_is_active()) {
            return;
        }
        http_response_code(403);
        echo json_encode([
            'success' => false,
            'code' => 'SUDO_REQUIRED',
            'error' => 'Step-up authentication required.',
            'methods' => ['totp', 'password'],
        ]);
        exit;
    }
}
