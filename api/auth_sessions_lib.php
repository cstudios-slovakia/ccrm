<?php
/**
 * Extracted device-session tracking and security e-mail alert helpers for auth.php.
 * Keeps public/api/auth.php within the repository file-size ratchet.
 */

if (!function_exists('ccrm_parse_device_label')) {
    /** Parse a User-Agent string into a short human-readable label (e.g. "Chrome on macOS"). */
    function ccrm_parse_device_label(string $ua): string {
        $ua = trim($ua);
        if ($ua === '') {
            return 'Unknown device';
        }
        $browser = 'Browser';
        if (stripos($ua, 'Edg/') !== false || stripos($ua, 'Edge/') !== false) {
            $browser = 'Edge';
        } elseif (stripos($ua, 'OPR/') !== false || stripos($ua, 'Opera') !== false) {
            $browser = 'Opera';
        } elseif (stripos($ua, 'Firefox/') !== false || stripos($ua, 'FxiOS/') !== false) {
            $browser = 'Firefox';
        } elseif (stripos($ua, 'Chrome/') !== false || stripos($ua, 'CriOS/') !== false) {
            $browser = 'Chrome';
        } elseif (stripos($ua, 'Safari/') !== false) {
            $browser = 'Safari';
        } elseif (stripos($ua, 'curl/') !== false) {
            $browser = 'curl';
        }

        $os = 'Unknown OS';
        if (stripos($ua, 'iPhone') !== false || stripos($ua, 'iPad') !== false || stripos($ua, 'iOS') !== false) {
            $os = 'iOS';
        } elseif (stripos($ua, 'Android') !== false) {
            $os = 'Android';
        } elseif (stripos($ua, 'Macintosh') !== false || stripos($ua, 'Mac OS X') !== false) {
            $os = 'macOS';
        } elseif (stripos($ua, 'Windows') !== false) {
            $os = 'Windows';
        } elseif (stripos($ua, 'Linux') !== false) {
            $os = 'Linux';
        }

        return $browser . ' on ' . $os;
    }
}

if (!function_exists('ccrm_mfa_enroll_required')) {
    /** True when the current login session still needs to enroll an MFA factor. */
    function ccrm_mfa_enroll_required(): bool {
        return !empty($_SESSION['ccrm_mfa_enroll_required']);
    }
}

if (!function_exists('ccrm_auth_record_session')) {
    /** Persist an active session row in user_sessions (fail-soft if table is not migrated yet). */
    function ccrm_auth_record_session(\PDO $pdo, array $row, string $authMethod): void {
        try {
            $sid = session_id();
            if ($sid === '' || $pdo->inTransaction()) {
                return;
            }
            $rowId = 'sid_' . bin2hex(random_bytes(16));
            $sessionHash = hash('sha256', $sid);
            $ip = (string)($_SERVER['REMOTE_ADDR'] ?? '');
            $ua = (string)($_SERVER['HTTP_USER_AGENT'] ?? '');
            $uaClip = function_exists('mb_substr') ? mb_substr($ua, 0, 255) : substr($ua, 0, 255);
            $uaHash = hash('sha256', $uaClip);
            $deviceLabel = ccrm_parse_device_label($uaClip);
            $method = trim($authMethod) !== '' ? substr(trim($authMethod), 0, 32) : 'password';

            $pdo->prepare(
                "INSERT INTO `user_sessions`
                   (`id`, `user_id`, `session_hash`, `ip`, `ua_hash`, `device_label`, `user_agent`, `auth_method`, `created_at`, `last_seen_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
                 ON DUPLICATE KEY UPDATE
                   `id` = VALUES(`id`),
                   `user_id` = VALUES(`user_id`),
                   `ip` = VALUES(`ip`),
                   `ua_hash` = VALUES(`ua_hash`),
                   `device_label` = VALUES(`device_label`),
                   `user_agent` = VALUES(`user_agent`),
                   `auth_method` = VALUES(`auth_method`),
                   `last_seen_at` = NOW(),
                   `revoked_at` = NULL,
                   `revoked_by` = NULL"
            )->execute([
                $rowId,
                (string)$row['id'],
                $sessionHash,
                $ip !== '' ? $ip : null,
                $uaHash,
                $deviceLabel,
                $uaClip !== '' ? $uaClip : null,
                $method,
            ]);
            $_SESSION['ccrm_sid_row'] = $rowId;
        } catch (\Throwable $e) {
            // Fail-soft when security tables are not migrated yet.
        }
    }
}

if (!function_exists('ccrm_auth_is_new_admin_device')) {
    /** Return true if this (ip, ua_hash) has not previously signed in for this admin user. */
    function ccrm_auth_is_new_admin_device(\PDO $pdo, array $row, string $ip, string $uaHash): bool {
        try {
            $totalStmt = $pdo->prepare("SELECT COUNT(*) FROM `user_sessions` WHERE `user_id` = ?");
            $totalStmt->execute([(string)$row['id']]);
            if ((int)$totalStmt->fetchColumn() <= 0) {
                return false;
            }
            $seenStmt = $pdo->prepare(
                "SELECT 1 FROM `user_sessions` WHERE `user_id` = ? AND COALESCE(`ip`, '') = ? AND `ua_hash` = ? LIMIT 1"
            );
            $seenStmt->execute([(string)$row['id'], $ip, $uaHash]);
            return !$seenStmt->fetchColumn();
        } catch (\Throwable $e) {
            return false;
        }
    }
}

if (!function_exists('ccrm_send_security_alert_emails')) {
    /** Deliver a security alert e-mail to every admin address (fail-soft). */
    function ccrm_send_security_alert_emails(\PDO $pdo, array $admins, string $title, string $body): void {
        try {
            $mailBroker = __DIR__ . '/mail_broker.php';
            if (is_file($mailBroker)) {
                require_once $mailBroker;
            }
            if (!function_exists('ccrm_send_system_mail') || !function_exists('ccrm_load_integrations_config')) {
                return;
            }
            $mailCfg = ccrm_load_integrations_config($pdo);
            $canSend = !function_exists('ccrm_system_mail_configured') || ccrm_system_mail_configured($mailCfg);
            if (!$canSend) {
                return;
            }
            $subject = '[Koperniq Security] ' . $title;
            $html = '<p><strong>' . htmlspecialchars($title, ENT_QUOTES, 'UTF-8') . '</strong></p>'
                . '<p>' . htmlspecialchars($body, ENT_QUOTES, 'UTF-8') . '</p>'
                . '<p>Time (UTC): ' . gmdate('Y-m-d H:i:s') . '</p>';
            foreach ($admins as $email) {
                try {
                    ccrm_send_system_mail($mailCfg, (string)$email, $subject, $html);
                } catch (\Throwable $e) {
                    error_log('[ccrm security alert mail] to ' . $email . ' failed: ' . $e->getMessage());
                }
            }
        } catch (\Throwable $e) {
            error_log('[ccrm security alert mail] ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_security_alert_actions')) {
    /**
     * Audit actions that tell the administrators as they happen, not only when
     * somebody opens the audit log. Value = push notification title.
     */
    function ccrm_security_alert_actions(): array {
        return [
            'auth.lockout'               => 'Login lockout',
            'auth.new_device'            => 'New admin device sign-in',
            'user.role_change'           => 'User role changed',
            'user.delete'                => 'User removed',
            'generate_mcp_key'           => 'MCP API key created',
            'integration.token_issue'    => 'Integration API token created',
            'api_key.reset'              => 'Lead intake API key reset',
            'error_logs.clear'           => 'Error logs cleared',
            'security.lockdown_on'       => 'Emergency lockdown enabled',
            'security.lockdown_off'      => 'Emergency lockdown lifted',
            'security.totp_disabled'     => 'Two-factor authentication disabled',
            'security.audit_chain_broken'=> 'Audit log integrity broken',
            'security.file_tampered'     => 'File integrity mismatch',
            'security.mass_export'       => 'Unusual mass export detected',
            'backup.canary_warning'      => 'Backup canary check warning',
            'backup.destination_deleted' => 'Backup destination deleted',
        ];
    }
}

if (!function_exists('ccrm_queue_security_alert')) {
    /**
     * Web Push + throttled e-mail to every administrator for a security-relevant audit event.
     *
     * Runs after the response is sent: the push/SMTP goes out over the network and
     * several callers hold an open database transaction. Repeated bursts of noisy
     * alerts send at most once per ten minutes.
     */
    function ccrm_queue_security_alert(\PDO $pdo, string $action, ?array $actor, ?string $detail): void {
        $titles = ccrm_security_alert_actions();
        if (!isset($titles[$action])) return;

        $who = (string)($actor['email'] ?? '');
        $body = trim(($who !== '' ? $who . ': ' : '') . (string)$detail);
        $body = mb_substr($body !== '' ? $body : $action, 0, 140);

        $emailActions = [
            'auth.new_device',
            'security.lockdown_on',
            'security.lockdown_off',
            'security.totp_disabled',
            'security.audit_chain_broken',
            'security.file_tampered',
            'security.mass_export',
            'backup.canary_warning',
            'backup.destination_deleted',
        ];
        $throttledActions = [
            'auth.lockout',
            'security.mass_export',
            'security.file_tampered',
            'security.audit_chain_broken',
        ];
        $sendEmail = in_array($action, $emailActions, true);
        $shouldThrottle = in_array($action, $throttledActions, true);

        register_shutdown_function(static function () use ($pdo, $action, $titles, $body, $sendEmail, $shouldThrottle): void {
            try {
                if (function_exists('fastcgi_finish_request')) {
                    @fastcgi_finish_request();
                }
                if ($shouldThrottle) {
                    $recent = $pdo->prepare(
                        "SELECT COUNT(*) FROM `audit_log` WHERE `action` = ? AND `created_at` > (NOW() - INTERVAL 10 MINUTE)"
                    );
                    $recent->execute([$action]);
                    if ((int)$recent->fetchColumn() > 1) return;
                }
                $admins = $pdo->query(
                    "SELECT `email` FROM `users` WHERE LOWER(TRIM(`role`)) = 'admin' AND `email` <> ''"
                )->fetchAll(\PDO::FETCH_COLUMN);
                if (!$admins) return;

                try {
                    require_once __DIR__ . '/webpush.php';
                    foreach ($admins as $email) {
                        ccrm_send_push_notification($pdo, (string)$email, '🔐 ' . $titles[$action], $body, '/#settings/audit');
                    }
                } catch (\Throwable $e) {
                    error_log('[ccrm security alert push] ' . $e->getMessage());
                }

                if ($sendEmail) {
                    ccrm_send_security_alert_emails($pdo, $admins, $titles[$action], $body);
                }
            } catch (\Throwable $e) {
                error_log('[ccrm security alert] ' . $e->getMessage());
            }
        });
    }
}
