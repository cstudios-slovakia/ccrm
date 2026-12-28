<?php
/**
 * Security hardening module: table definitions and rollout healing.
 * TOTP 2FA, recovery codes, tracked sessions, security policies, file integrity
 * baseline, export exfiltration events, and backup canary runs never go through
 * sync.php and never bump DATA_VERSION. Listed in ccrm_schema_fingerprint().
 */

if (!function_exists('ccrm_security_schema_statements')) {
    /** @return string[] */
    function ccrm_security_schema_statements(): array {
        return [
            "CREATE TABLE IF NOT EXISTS `user_totp` (
              `user_id` VARCHAR(50) NOT NULL,
              `secret_enc` TEXT NOT NULL,
              `is_enabled` TINYINT(1) NOT NULL DEFAULT 0,
              `last_used_step` BIGINT NULL,
              `enabled_at` DATETIME NULL,
              `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
              PRIMARY KEY (`user_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
            "CREATE TABLE IF NOT EXISTS `user_recovery_codes` (
              `id` BIGINT UNSIGNED AUTO_INCREMENT NOT NULL,
              `user_id` VARCHAR(50) NOT NULL,
              `code_hash` CHAR(64) NOT NULL,
              `used_at` DATETIME NULL,
              `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (`id`),
              INDEX `idx_urc_user` (`user_id`, `used_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
            "CREATE TABLE IF NOT EXISTS `user_sessions` (
              `id` VARCHAR(64) NOT NULL,
              `user_id` VARCHAR(50) NOT NULL,
              `session_hash` CHAR(64) NOT NULL,
              `ip` VARCHAR(45) NULL,
              `ua_hash` CHAR(64) NULL,
              `device_label` VARCHAR(120) NULL,
              `user_agent` VARCHAR(255) NULL,
              `auth_method` VARCHAR(32) NOT NULL DEFAULT 'password',
              `created_at` DATETIME NOT NULL,
              `last_seen_at` DATETIME NOT NULL,
              `revoked_at` DATETIME NULL,
              `revoked_by` VARCHAR(50) NULL,
              PRIMARY KEY (`id`),
              UNIQUE KEY `uniq_us_hash` (`session_hash`),
              INDEX `idx_us_user` (`user_id`, `revoked_at`, `last_seen_at`),
              INDEX `idx_us_user_fp` (`user_id`, `ip`, `ua_hash`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
            "CREATE TABLE IF NOT EXISTS `security_policies` (
              `id` TINYINT NOT NULL,
              `require_admin_mfa` TINYINT(1) NOT NULL DEFAULT 0,
              `lockdown_active` TINYINT(1) NOT NULL DEFAULT 0,
              `lockdown_reason` VARCHAR(500) NULL,
              `lockdown_by_email` VARCHAR(191) NULL,
              `lockdown_at` DATETIME NULL,
              `ssrf_block_private` TINYINT(1) NOT NULL DEFAULT 1,
              `export_alarm_enabled` TINYINT(1) NOT NULL DEFAULT 1,
              `export_alarm_threshold` INT NOT NULL DEFAULT 500,
              `file_watchdog_enabled` TINYINT(1) NOT NULL DEFAULT 1,
              `last_file_scan_at` DATETIME NULL,
              `last_file_scan_status` VARCHAR(24) NULL,
              `last_file_scan_detail` MEDIUMTEXT NULL,
              `last_audit_verify_at` DATETIME NULL,
              `last_audit_verify_status` VARCHAR(24) NULL,
              `updated_at` DATETIME NULL,
              PRIMARY KEY (`id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
            "CREATE TABLE IF NOT EXISTS `file_integrity_baseline` (
              `rel_path` VARCHAR(512) NOT NULL,
              `sha256` CHAR(64) NOT NULL,
              `size_bytes` BIGINT NOT NULL DEFAULT 0,
              `sealed_at` DATETIME NOT NULL,
              PRIMARY KEY (`rel_path`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
            "CREATE TABLE IF NOT EXISTS `export_events` (
              `id` BIGINT UNSIGNED AUTO_INCREMENT NOT NULL,
              `user_id` VARCHAR(50) NULL,
              `user_email` VARCHAR(191) NULL,
              `surface` VARCHAR(64) NOT NULL,
              `item_count` INT NOT NULL DEFAULT 1,
              `ip` VARCHAR(45) NULL,
              `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (`id`),
              INDEX `idx_ee_user_time` (`user_id`, `created_at`),
              INDEX `idx_ee_time` (`created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
            "CREATE TABLE IF NOT EXISTS `backup_canary_runs` (
              `id` BIGINT UNSIGNED AUTO_INCREMENT NOT NULL,
              `status` VARCHAR(24) NOT NULL,
              `snapshot_path` VARCHAR(512) NULL,
              `table_count` INT NOT NULL DEFAULT 0,
              `row_count` BIGINT NOT NULL DEFAULT 0,
              `critical_counts_json` MEDIUMTEXT NULL,
              `detail` TEXT NULL,
              `duration_ms` INT NOT NULL DEFAULT 0,
              `checked_at` DATETIME NOT NULL,
              PRIMARY KEY (`id`),
              INDEX `idx_bcr_checked` (`checked_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
        ];
    }
}

if (!function_exists('ccrm_security_heal_columns')) {
    /** Heal security table columns & indexes (plus audit_log chain & login_attempts email index). Outside tx only. */
    function ccrm_security_heal_columns(PDO $pdo): void {
        static $healed = [];
        $oid = spl_object_id($pdo);
        if (!empty($healed[$oid]) || $pdo->inTransaction()) return;
        if (!function_exists('ccrm_table_exists') || !function_exists('ccrm_column_exists')) {
            return;
        }

        $tables = [
            'user_totp' => [
                'secret_enc' => "TEXT NOT NULL",
                'is_enabled' => "TINYINT(1) NOT NULL DEFAULT 0",
                'last_used_step' => "BIGINT NULL",
                'enabled_at' => "DATETIME NULL",
                'updated_at' => "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP",
            ],
            'user_recovery_codes' => [
                'user_id' => "VARCHAR(50) NOT NULL DEFAULT ''",
                'code_hash' => "CHAR(64) NOT NULL DEFAULT ''",
                'used_at' => "DATETIME NULL",
                'created_at' => "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
            ],
            'user_sessions' => [
                'user_id' => "VARCHAR(50) NOT NULL DEFAULT ''",
                'session_hash' => "CHAR(64) NOT NULL DEFAULT ''",
                'ip' => "VARCHAR(45) NULL",
                'ua_hash' => "CHAR(64) NULL",
                'device_label' => "VARCHAR(120) NULL",
                'user_agent' => "VARCHAR(255) NULL",
                'auth_method' => "VARCHAR(32) NOT NULL DEFAULT 'password'",
                'created_at' => "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
                'last_seen_at' => "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
                'revoked_at' => "DATETIME NULL",
                'revoked_by' => "VARCHAR(50) NULL",
            ],
            'security_policies' => [
                'require_admin_mfa' => "TINYINT(1) NOT NULL DEFAULT 0",
                'lockdown_active' => "TINYINT(1) NOT NULL DEFAULT 0",
                'lockdown_reason' => "VARCHAR(500) NULL",
                'lockdown_by_email' => "VARCHAR(191) NULL",
                'lockdown_at' => "DATETIME NULL",
                'ssrf_block_private' => "TINYINT(1) NOT NULL DEFAULT 1",
                'export_alarm_enabled' => "TINYINT(1) NOT NULL DEFAULT 1",
                'export_alarm_threshold' => "INT NOT NULL DEFAULT 500",
                'file_watchdog_enabled' => "TINYINT(1) NOT NULL DEFAULT 1",
                'last_file_scan_at' => "DATETIME NULL",
                'last_file_scan_status' => "VARCHAR(24) NULL",
                'last_file_scan_detail' => "MEDIUMTEXT NULL",
                'last_audit_verify_at' => "DATETIME NULL",
                'last_audit_verify_status' => "VARCHAR(24) NULL",
                'updated_at' => "DATETIME NULL",
            ],
            'file_integrity_baseline' => [
                'sha256' => "CHAR(64) NOT NULL DEFAULT ''",
                'size_bytes' => "BIGINT NOT NULL DEFAULT 0",
                'sealed_at' => "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
            ],
            'export_events' => [
                'user_id' => "VARCHAR(50) NULL",
                'user_email' => "VARCHAR(191) NULL",
                'surface' => "VARCHAR(64) NOT NULL DEFAULT ''",
                'item_count' => "INT NOT NULL DEFAULT 1",
                'ip' => "VARCHAR(45) NULL",
                'created_at' => "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
            ],
            'backup_canary_runs' => [
                'status' => "VARCHAR(24) NOT NULL DEFAULT 'ok'",
                'snapshot_path' => "VARCHAR(512) NULL",
                'table_count' => "INT NOT NULL DEFAULT 0",
                'row_count' => "BIGINT NOT NULL DEFAULT 0",
                'critical_counts_json' => "MEDIUMTEXT NULL",
                'detail' => "TEXT NULL",
                'duration_ms' => "INT NOT NULL DEFAULT 0",
                'checked_at' => "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
            ],
        ];

        foreach ($tables as $table => $cols) {
            if (!ccrm_table_exists($pdo, $table)) continue;
            foreach ($cols as $col => $def) {
                if (!ccrm_column_exists($pdo, $table, $col)) {
                    $pdo->exec("ALTER TABLE `{$table}` ADD COLUMN `{$col}` {$def}");
                }
            }
        }

        // Tamper-evident hash chain columns on audit_log
        if (ccrm_table_exists($pdo, 'audit_log')) {
            if (!ccrm_column_exists($pdo, 'audit_log', 'prev_hash')) {
                $pdo->exec("ALTER TABLE `audit_log` ADD COLUMN `prev_hash` VARCHAR(64) NULL AFTER `ip`");
            }
            if (!ccrm_column_exists($pdo, 'audit_log', 'entry_hash')) {
                $pdo->exec("ALTER TABLE `audit_log` ADD COLUMN `entry_hash` VARCHAR(64) NULL AFTER `prev_hash`");
            }
        }

        // Per-email brute-force throttle index on login_attempts
        if (function_exists('ccrm_index_exists') && ccrm_table_exists($pdo, 'login_attempts')) {
            if (!ccrm_index_exists($pdo, 'login_attempts', 'idx_email_time')) {
                $pdo->exec("ALTER TABLE `login_attempts` ADD INDEX `idx_email_time` (`email`, `created_at`)");
            }
        }

        // Lazily seed singleton policy row (id = 1)
        if (ccrm_table_exists($pdo, 'security_policies')) {
            try {
                $pdo->exec("INSERT IGNORE INTO `security_policies` (`id`) VALUES (1)");
            } catch (\Throwable $e) {
                error_log('[ccrm security_schema] seed policy row failed: ' . $e->getMessage());
            }
        }

        $healed[$oid] = true;
    }
}

if (!function_exists('ccrm_security_ensure_tables')) {
    /** Idempotent table & column ensure for endpoints that do not load schema.php. */
    function ccrm_security_ensure_tables(PDO $pdo): void {
        static $done = [];
        $oid = spl_object_id($pdo);
        if (!empty($done[$oid]) || $pdo->inTransaction()) return;
        foreach (ccrm_security_schema_statements() as $sql) {
            $pdo->exec($sql);
        }
        ccrm_security_heal_columns($pdo);
        $done[$oid] = true;
    }
}
