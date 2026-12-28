<?php
/**
 * Security policy reader and emergency read-only lockdown enforcement/control.
 */

require_once __DIR__ . '/security_schema.php';

if (!function_exists('ccrm_security_default_policies')) {
    function ccrm_security_default_policies(): array {
        return [
            'require_admin_mfa' => false,
            'lockdown_active' => false,
            'lockdown_reason' => '',
            'lockdown_by_email' => '',
            'lockdown_at' => null,
            'ssrf_block_private' => true,
            'export_alarm_enabled' => true,
            'export_alarm_threshold' => 500,
            'file_watchdog_enabled' => true,
            'last_file_scan_at' => null,
            'last_file_scan_status' => null,
            'last_file_scan_detail' => null,
            'last_audit_verify_at' => null,
            'last_audit_verify_status' => null,
            'updated_at' => null,
            // camelCase mirrors
            'requireAdminMfa' => false,
            'lockdownActive' => false,
            'lockdownReason' => '',
            'lockdownByEmail' => '',
            'lockdownAt' => null,
            'ssrfBlockPrivate' => true,
            'exportAlarmEnabled' => true,
            'exportAlarmThreshold' => 500,
            'fileWatchdogEnabled' => true,
            'lastFileScanAt' => null,
            'lastFileScanStatus' => null,
            'lastFileScanDetail' => null,
            'lastAuditVerifyAt' => null,
            'lastAuditVerifyStatus' => null,
            'updatedAt' => null,
        ];
    }
}

if (!function_exists('ccrm_security_get_policies')) {
    /**
     * Load singleton security_policies row (id = 1).
     * Fail-open (lockdown_active = false) when table does not exist yet.
     */
    function ccrm_security_get_policies(PDO $pdo): array {
        $defaults = ccrm_security_default_policies();
        try {
            $stmt = $pdo->query("SELECT * FROM `security_policies` WHERE `id` = 1 LIMIT 1");
            $row = $stmt ? $stmt->fetch(\PDO::FETCH_ASSOC) : false;
            if (!$row) {
                if (!$pdo->inTransaction()) {
                    try {
                        $pdo->exec("INSERT IGNORE INTO `security_policies` (`id`) VALUES (1)");
                    } catch (\Throwable $e) { /* ignore */ }
                }
                return $defaults;
            }
            $requireAdminMfa = ((int)($row['require_admin_mfa'] ?? 0)) === 1;
            $lockdownActive = ((int)($row['lockdown_active'] ?? 0)) === 1;
            $lockdownReason = (string)($row['lockdown_reason'] ?? '');
            $lockdownByEmail = (string)($row['lockdown_by_email'] ?? '');
            $lockdownAt = $row['lockdown_at'] !== null ? (string)$row['lockdown_at'] : null;
            $ssrfBlockPrivate = ((int)($row['ssrf_block_private'] ?? 1)) === 1;
            $exportAlarmEnabled = ((int)($row['export_alarm_enabled'] ?? 1)) === 1;
            $exportAlarmThreshold = max(1, (int)($row['export_alarm_threshold'] ?? 500));
            $fileWatchdogEnabled = ((int)($row['file_watchdog_enabled'] ?? 1)) === 1;
            $lastFileScanAt = $row['last_file_scan_at'] !== null ? (string)$row['last_file_scan_at'] : null;
            $lastFileScanStatus = $row['last_file_scan_status'] !== null ? (string)$row['last_file_scan_status'] : null;
            $lastFileScanDetail = $row['last_file_scan_detail'] !== null ? (string)$row['last_file_scan_detail'] : null;
            $lastAuditVerifyAt = $row['last_audit_verify_at'] !== null ? (string)$row['last_audit_verify_at'] : null;
            $lastAuditVerifyStatus = $row['last_audit_verify_status'] !== null ? (string)$row['last_audit_verify_status'] : null;
            $updatedAt = $row['updated_at'] !== null ? (string)$row['updated_at'] : null;

            return [
                'require_admin_mfa' => $requireAdminMfa,
                'lockdown_active' => $lockdownActive,
                'lockdown_reason' => $lockdownReason,
                'lockdown_by_email' => $lockdownByEmail,
                'lockdown_at' => $lockdownAt,
                'ssrf_block_private' => $ssrfBlockPrivate,
                'export_alarm_enabled' => $exportAlarmEnabled,
                'export_alarm_threshold' => $exportAlarmThreshold,
                'file_watchdog_enabled' => $fileWatchdogEnabled,
                'last_file_scan_at' => $lastFileScanAt,
                'last_file_scan_status' => $lastFileScanStatus,
                'last_file_scan_detail' => $lastFileScanDetail,
                'last_audit_verify_at' => $lastAuditVerifyAt,
                'last_audit_verify_status' => $lastAuditVerifyStatus,
                'updated_at' => $updatedAt,
                // camelCase mirrors
                'requireAdminMfa' => $requireAdminMfa,
                'lockdownActive' => $lockdownActive,
                'lockdownReason' => $lockdownReason,
                'lockdownByEmail' => $lockdownByEmail,
                'lockdownAt' => $lockdownAt,
                'ssrfBlockPrivate' => $ssrfBlockPrivate,
                'exportAlarmEnabled' => $exportAlarmEnabled,
                'exportAlarmThreshold' => $exportAlarmThreshold,
                'fileWatchdogEnabled' => $fileWatchdogEnabled,
                'lastFileScanAt' => $lastFileScanAt,
                'lastFileScanStatus' => $lastFileScanStatus,
                'lastFileScanDetail' => $lastFileScanDetail,
                'lastAuditVerifyAt' => $lastAuditVerifyAt,
                'lastAuditVerifyStatus' => $lastAuditVerifyStatus,
                'updatedAt' => $updatedAt,
            ];
        } catch (\Throwable $e) {
            return $defaults;
        }
    }
}

if (!function_exists('ccrm_is_locked_down')) {
    /** @return array{active: bool, reason: string, byEmail: string, at: ?string} */
    function ccrm_is_locked_down(PDO $pdo): array {
        $p = ccrm_security_get_policies($pdo);
        return [
            'active' => !empty($p['lockdown_active']),
            'reason' => (string)($p['lockdown_reason'] ?? ''),
            'byEmail' => (string)($p['lockdown_by_email'] ?? ''),
            'at' => $p['lockdown_at'] ?? null,
        ];
    }
}

if (!function_exists('ccrm_assert_not_locked_down')) {
    /** Block mutating requests with HTTP 503 SYSTEM_LOCKDOWN when lockdown is active. */
    function ccrm_assert_not_locked_down(PDO $pdo): void {
        $state = ccrm_is_locked_down($pdo);
        if (empty($state['active'])) {
            return;
        }
        http_response_code(503);
        header('Content-Type: application/json');
        echo json_encode([
            'success' => false,
            'code' => 'SYSTEM_LOCKDOWN',
            'message' => 'System is in emergency read-only lockdown.',
            'reason' => $state['reason'],
        ]);
        exit;
    }
}

if (!function_exists('ccrm_security_trigger_lockdown_backup')) {
    /** Best-effort immediate backup via scripts/backup/auto_backup.php with short timeout. */
    function ccrm_security_trigger_lockdown_backup(): void {
        $candidates = [
            dirname(__DIR__, 2) . '/scripts/backup/auto_backup.php',
            dirname(__DIR__) . '/scripts/backup/auto_backup.php',
        ];
        $script = null;
        foreach ($candidates as $c) {
            if (is_file($c)) {
                $script = $c;
                break;
            }
        }
        if ($script === null || !function_exists('proc_open')) {
            return;
        }
        try {
            $cmd = escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($script) . ' --force';
            $descriptors = [
                0 => ['pipe', 'r'],
                1 => ['file', '/dev/null', 'w'],
                2 => ['file', '/dev/null', 'w'],
            ];
            $proc = @proc_open($cmd, $descriptors, $pipes);
            if (!is_resource($proc)) {
                return;
            }
            if (isset($pipes[0])) {
                @fclose($pipes[0]);
            }
            $deadline = microtime(true) + 5.0;
            while (microtime(true) < $deadline) {
                $st = @proc_get_status($proc);
                if (!$st || empty($st['running'])) {
                    break;
                }
                usleep(100000);
            }
            $st = @proc_get_status($proc);
            if ($st && !empty($st['running'])) {
                @proc_terminate($proc);
            }
            @proc_close($proc);
        } catch (\Throwable $e) {
            error_log('[ccrm lockdown] best-effort backup failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_security_set_lockdown')) {
    /**
     * Toggle emergency read-only lockdown.
     * On activation: best-effort immediate backup, sets flag, revokes all non-admin sessions
     * and remember-me tokens, and writes an audit_log entry.
     *
     * @return array{active: bool, reason: string, byEmail: string, at: ?string}
     */
    function ccrm_security_set_lockdown(PDO $pdo, bool $active, ?array $actor, string $reason = ''): array {
        if (!$pdo->inTransaction()) {
            ccrm_security_ensure_tables($pdo);
        }
        $cleanReason = trim((string)($reason));
        if (function_exists('mb_substr')) {
            $cleanReason = mb_substr($cleanReason, 0, 500);
        } else {
            $cleanReason = substr($cleanReason, 0, 500);
        }
        $actorEmail = trim((string)($actor['email'] ?? 'cli'));
        if ($actorEmail === '') {
            $actorEmail = 'cli';
        }
        $actorId = $actor['id'] ?? null;

        if ($active) {
            ccrm_security_trigger_lockdown_backup();

            $pdo->prepare(
                "INSERT INTO `security_policies` (`id`, `lockdown_active`, `lockdown_reason`, `lockdown_by_email`, `lockdown_at`, `updated_at`)
                 VALUES (1, 1, ?, ?, NOW(), NOW())
                 ON DUPLICATE KEY UPDATE
                   `lockdown_active` = 1,
                   `lockdown_reason` = VALUES(`lockdown_reason`),
                   `lockdown_by_email` = VALUES(`lockdown_by_email`),
                   `lockdown_at` = VALUES(`lockdown_at`),
                   `updated_at` = VALUES(`updated_at`)"
            )->execute([$cleanReason !== '' ? $cleanReason : null, $actorEmail]);

            // Revoke all non-admin tracked sessions
            try {
                $pdo->prepare(
                    "UPDATE `user_sessions`
                        SET `revoked_at` = NOW(), `revoked_by` = ?
                      WHERE `revoked_at` IS NULL
                        AND `user_id` NOT IN (SELECT `id` FROM `users` WHERE LOWER(TRIM(`role`)) = 'admin')"
                )->execute([$actorId !== null ? (string)$actorId : 'lockdown']);
            } catch (\Throwable $e) {
                error_log('[ccrm lockdown] revoke user_sessions failed: ' . $e->getMessage());
            }

            // Revoke all non-admin remember-me tokens
            try {
                $pdo->exec(
                    "DELETE FROM `user_remember_tokens`
                      WHERE `user_id` NOT IN (SELECT `id` FROM `users` WHERE LOWER(TRIM(`role`)) = 'admin')"
                );
            } catch (\Throwable $e) {
                error_log('[ccrm lockdown] revoke user_remember_tokens failed: ' . $e->getMessage());
            }

            if (function_exists('ccrm_audit_log')) {
                ccrm_audit_log(
                    $pdo,
                    $actor ?? ['id' => null, 'email' => $actorEmail],
                    'security.lockdown_on',
                    $cleanReason !== '' ? $cleanReason : 'Emergency read-only lockdown enabled'
                );
            }
        } else {
            $pdo->prepare(
                "INSERT INTO `security_policies` (`id`, `lockdown_active`, `lockdown_reason`, `lockdown_by_email`, `lockdown_at`, `updated_at`)
                 VALUES (1, 0, NULL, NULL, NULL, NOW())
                 ON DUPLICATE KEY UPDATE
                   `lockdown_active` = 0,
                   `lockdown_reason` = NULL,
                   `lockdown_by_email` = NULL,
                   `lockdown_at` = NULL,
                   `updated_at` = VALUES(`updated_at`)"
            )->execute();

            if (function_exists('ccrm_audit_log')) {
                ccrm_audit_log(
                    $pdo,
                    $actor ?? ['id' => null, 'email' => $actorEmail],
                    'security.lockdown_off',
                    $cleanReason !== '' ? $cleanReason : 'Emergency read-only lockdown lifted'
                );
            }
        }

        return ccrm_is_locked_down($pdo);
    }
}
