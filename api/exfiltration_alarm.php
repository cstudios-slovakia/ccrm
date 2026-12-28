<?php
/**
 * Exfiltration & Mass-Export Alarm helper.
 *
 * Tracks exports across surfaces (audit CSV, SQLite backup downloads, CRM exports,
 * etc.) in `export_events`. When a single user's rolling 15-minute total exceeds
 * `security_policies.export_alarm_threshold` (while `export_alarm_enabled = 1`),
 * emits `security.mass_export` to `audit_log` (throttled to 1 alert per 15 min
 * per user).
 */

if (!function_exists('ccrm_export_alarm_policy')) {
    /** @return array{enabled:bool,threshold:int} */
    function ccrm_export_alarm_policy(\PDO $pdo): array {
        $enabled = true;
        $threshold = 500;
        try {
            $stmt = $pdo->query("SELECT `export_alarm_enabled`, `export_alarm_threshold` FROM `security_policies` WHERE `id` = 1 LIMIT 1");
            if ($stmt) {
                $row = $stmt->fetch(\PDO::FETCH_ASSOC);
                if (is_array($row)) {
                    $enabled = !empty($row['export_alarm_enabled']);
                    $t = (int)($row['export_alarm_threshold'] ?? 500);
                    if ($t > 0) {
                        $threshold = $t;
                    }
                }
            }
        } catch (\Throwable $e) {
            // Fail-soft defaults when security_policies is not yet initialized.
        }
        return ['enabled' => $enabled, 'threshold' => $threshold];
    }
}

if (!function_exists('ccrm_export_alert_throttled')) {
    function ccrm_export_alert_throttled(\PDO $pdo, ?string $userId, ?string $userEmail, int $windowMinutes = 15): bool {
        try {
            $driver = strtolower((string)$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME));
            $timeCond = $driver === 'sqlite'
                ? "`created_at` >= datetime('now', '-" . (int)$windowMinutes . " minutes')"
                : "`created_at` >= (NOW() - INTERVAL " . (int)$windowMinutes . " MINUTE)";

            if ($userId !== null && $userId !== '') {
                $stmt = $pdo->prepare(
                    "SELECT COUNT(*) FROM `audit_log` WHERE `action` = 'security.mass_export' AND `actor_id` = ? AND {$timeCond}"
                );
                $stmt->execute([$userId]);
            } elseif ($userEmail !== null && $userEmail !== '') {
                $stmt = $pdo->prepare(
                    "SELECT COUNT(*) FROM `audit_log` WHERE `action` = 'security.mass_export' AND `actor_email` = ? AND {$timeCond}"
                );
                $stmt->execute([$userEmail]);
            } else {
                $stmt = $pdo->query(
                    "SELECT COUNT(*) FROM `audit_log` WHERE `action` = 'security.mass_export' AND `actor_id` IS NULL AND `actor_email` IS NULL AND {$timeCond}"
                );
            }
            return (int)$stmt->fetchColumn() > 0;
        } catch (\Throwable $e) {
            return false;
        }
    }
}

if (!function_exists('ccrm_record_export_event')) {
    /**
     * Record an export event and trigger `security.mass_export` if the 15-minute threshold is exceeded.
     *
     * @return array{triggered:bool,windowTotal:int,threshold:int}
     */
    function ccrm_record_export_event(\PDO $pdo, ?array $user, string $surface, int $itemCount = 1): array {
        $surface = trim($surface);
        if ($surface === '') {
            $surface = 'unknown';
        }
        if (strlen($surface) > 64) {
            $surface = substr($surface, 0, 64);
        }
        $itemCount = max(1, min(10000000, $itemCount));
        $userId = isset($user['id']) && $user['id'] !== '' ? (string)$user['id'] : null;
        $userEmail = isset($user['email']) && $user['email'] !== '' ? (string)$user['email'] : null;
        $ip = isset($_SERVER['REMOTE_ADDR']) ? (string)$_SERVER['REMOTE_ADDR'] : null;
        $nowSql = gmdate('Y-m-d H:i:s');
        $cutoffSql = gmdate('Y-m-d H:i:s', time() - 900);

        $policy = ccrm_export_alarm_policy($pdo);
        $windowTotal = $itemCount;

        try {
            $ins = $pdo->prepare(
                "INSERT INTO `export_events` (`user_id`, `user_email`, `surface`, `item_count`, `ip`, `created_at`)
                 VALUES (?, ?, ?, ?, ?, ?)"
            );
            $ins->execute([$userId, $userEmail, $surface, $itemCount, $ip, $nowSql]);

            if ($userId !== null) {
                $sumStmt = $pdo->prepare(
                    "SELECT COALESCE(SUM(`item_count`), 0) FROM `export_events` WHERE `user_id` = ? AND `created_at` >= ?"
                );
                $sumStmt->execute([$userId, $cutoffSql]);
            } elseif ($userEmail !== null) {
                $sumStmt = $pdo->prepare(
                    "SELECT COALESCE(SUM(`item_count`), 0) FROM `export_events` WHERE `user_email` = ? AND `created_at` >= ?"
                );
                $sumStmt->execute([$userEmail, $cutoffSql]);
            } else {
                $sumStmt = $pdo->prepare(
                    "SELECT COALESCE(SUM(`item_count`), 0) FROM `export_events` WHERE `ip` = ? AND `created_at` >= ?"
                );
                $sumStmt->execute([$ip, $cutoffSql]);
            }
            $windowTotal = (int)$sumStmt->fetchColumn();
        } catch (\Throwable $e) {
            return [
                'triggered'   => false,
                'windowTotal' => $windowTotal,
                'threshold'   => $policy['threshold'],
            ];
        }

        $triggered = false;
        if ($policy['enabled'] && $windowTotal > $policy['threshold']) {
            if (!ccrm_export_alert_throttled($pdo, $userId, $userEmail, 15)) {
                $triggered = true;
                if (function_exists('ccrm_audit_log')) {
                    $detail = 'Mass export detected on ' . $surface . ': ' . $windowTotal . ' items in 15 min (threshold ' . $policy['threshold'] . ')';
                    ccrm_audit_log($pdo, $user, 'security.mass_export', $detail);
                }
            }
        }

        return [
            'triggered'   => $triggered,
            'windowTotal' => $windowTotal,
            'threshold'   => $policy['threshold'],
        ];
    }
}
