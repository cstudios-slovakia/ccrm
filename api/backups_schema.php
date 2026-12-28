<?php
/**
 * Backup system: table definitions and rollout healing.
 * Backup destinations, run logs, synced upload manifest, and alert settings never go
 * through sync.php and never bump data version. Listed in ccrm_schema_fingerprint().
 */

if (!function_exists('ccrm_backups_schema_statements')) {
    /** @return string[] */
    function ccrm_backups_schema_statements(): array {
        return [
            "CREATE TABLE IF NOT EXISTS `backup_destinations` (
              `id` VARCHAR(64) NOT NULL,
              `name` VARCHAR(191) NOT NULL,
              `driver` VARCHAR(32) NOT NULL,
              `format` VARCHAR(16) NOT NULL DEFAULT 'sqlite',
              `include_uploads` TINYINT(1) NOT NULL DEFAULT 0,
              `is_enabled` TINYINT(1) NOT NULL DEFAULT 1,
              `interval_minutes` INT NOT NULL DEFAULT 360,
              `preferred_time` VARCHAR(5) NULL,
              `preferred_weekday` TINYINT NULL,
              `skip_unchanged` TINYINT(1) NOT NULL DEFAULT 1,
              `encryption_mode` VARCHAR(24) NOT NULL DEFAULT 'public_key',
              `redact_secrets` TINYINT(1) NOT NULL DEFAULT 1,
              `retention_mode` VARCHAR(24) NOT NULL DEFAULT 'append_only',
              `keep_remote_days` INT NULL,
              `config_json` MEDIUMTEXT NULL,
              `last_run_at` DATETIME NULL,
              `last_ok_at` DATETIME NULL,
              `last_status` VARCHAR(24) NULL,
              `last_error` TEXT NULL,
              `last_data_version` VARCHAR(64) NULL,
              `created_at` DATETIME NOT NULL,
              `updated_at` DATETIME NOT NULL,
              PRIMARY KEY (`id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
            "CREATE TABLE IF NOT EXISTS `backup_runs` (
              `id` BIGINT AUTO_INCREMENT NOT NULL,
              `destination_id` VARCHAR(64) NOT NULL,
              `trigger_source` VARCHAR(24) NOT NULL,
              `format` VARCHAR(16) NOT NULL DEFAULT 'sqlite',
              `status` VARCHAR(24) NOT NULL,
              `filename` VARCHAR(255) NULL,
              `remote_ref` VARCHAR(512) NULL,
              `table_count` INT NOT NULL DEFAULT 0,
              `row_count` BIGINT NOT NULL DEFAULT 0,
              `files_synced` INT NOT NULL DEFAULT 0,
              `files_bytes` BIGINT NOT NULL DEFAULT 0,
              `raw_bytes` BIGINT NOT NULL DEFAULT 0,
              `uploaded_bytes` BIGINT NOT NULL DEFAULT 0,
              `sha256` VARCHAR(64) NULL,
              `data_version` VARCHAR(64) NULL,
              `duration_ms` INT NOT NULL DEFAULT 0,
              `error_message` TEXT NULL,
              `started_at` DATETIME NOT NULL,
              `finished_at` DATETIME NULL,
              PRIMARY KEY (`id`),
              INDEX `idx_bkr_dest_started` (`destination_id`, `started_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
            "CREATE TABLE IF NOT EXISTS `backup_synced_files` (
              `destination_id` VARCHAR(64) NOT NULL,
              `rel_path` VARCHAR(512) NOT NULL,
              `size_bytes` BIGINT NOT NULL,
              `mtime` BIGINT NOT NULL,
              `sha256` VARCHAR(64) NOT NULL,
              `remote_ref` VARCHAR(512) NULL,
              `synced_at` DATETIME NOT NULL,
              PRIMARY KEY (`destination_id`, `rel_path`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
            "CREATE TABLE IF NOT EXISTS `backup_alert_settings` (
              `id` TINYINT NOT NULL,
              `enabled` TINYINT(1) NOT NULL DEFAULT 1,
              `emails` TEXT NULL,
              `last_alert_at` DATETIME NULL,
              `updated_at` DATETIME NULL,
              PRIMARY KEY (`id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
        ];
    }

    /** Heal backup table columns & indexes. Must stay outside any transaction. */
    function ccrm_backups_heal_columns(PDO $pdo): void {
        static $healed = [];
        $oid = spl_object_id($pdo);
        if (!empty($healed[$oid]) || $pdo->inTransaction()) return;
        if (!function_exists('ccrm_table_exists') || !function_exists('ccrm_column_exists')) {
            return;
        }

        $tables = [
            'backup_destinations' => [
                'name' => "VARCHAR(191) NOT NULL DEFAULT ''",
                'driver' => "VARCHAR(32) NOT NULL DEFAULT ''",
                'format' => "VARCHAR(16) NOT NULL DEFAULT 'sqlite'",
                'include_uploads' => "TINYINT(1) NOT NULL DEFAULT 0",
                'is_enabled' => "TINYINT(1) NOT NULL DEFAULT 1",
                'interval_minutes' => "INT NOT NULL DEFAULT 360",
                'preferred_time' => "VARCHAR(5) NULL",
                'preferred_weekday' => "TINYINT NULL",
                'skip_unchanged' => "TINYINT(1) NOT NULL DEFAULT 1",
                'encryption_mode' => "VARCHAR(24) NOT NULL DEFAULT 'public_key'",
                'redact_secrets' => "TINYINT(1) NOT NULL DEFAULT 1",
                'retention_mode' => "VARCHAR(24) NOT NULL DEFAULT 'append_only'",
                'keep_remote_days' => "INT NULL",
                'config_json' => "MEDIUMTEXT NULL",
                'last_run_at' => "DATETIME NULL",
                'last_ok_at' => "DATETIME NULL",
                'last_status' => "VARCHAR(24) NULL",
                'last_error' => "TEXT NULL",
                'last_data_version' => "VARCHAR(64) NULL",
                'created_at' => "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
                'updated_at' => "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
            ],
            'backup_runs' => [
                'destination_id' => "VARCHAR(64) NOT NULL DEFAULT ''",
                'trigger_source' => "VARCHAR(24) NOT NULL DEFAULT 'manual'",
                'format' => "VARCHAR(16) NOT NULL DEFAULT 'sqlite'",
                'status' => "VARCHAR(24) NOT NULL DEFAULT 'running'",
                'filename' => "VARCHAR(255) NULL",
                'remote_ref' => "VARCHAR(512) NULL",
                'table_count' => "INT NOT NULL DEFAULT 0",
                'row_count' => "BIGINT NOT NULL DEFAULT 0",
                'files_synced' => "INT NOT NULL DEFAULT 0",
                'files_bytes' => "BIGINT NOT NULL DEFAULT 0",
                'raw_bytes' => "BIGINT NOT NULL DEFAULT 0",
                'uploaded_bytes' => "BIGINT NOT NULL DEFAULT 0",
                'sha256' => "VARCHAR(64) NULL",
                'data_version' => "VARCHAR(64) NULL",
                'duration_ms' => "INT NOT NULL DEFAULT 0",
                'error_message' => "TEXT NULL",
                'started_at' => "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
                'finished_at' => "DATETIME NULL",
            ],
            'backup_synced_files' => [
                'size_bytes' => "BIGINT NOT NULL DEFAULT 0",
                'mtime' => "BIGINT NOT NULL DEFAULT 0",
                'sha256' => "VARCHAR(64) NOT NULL DEFAULT ''",
                'remote_ref' => "VARCHAR(512) NULL",
                'synced_at' => "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
            ],
            'backup_alert_settings' => [
                'enabled' => "TINYINT(1) NOT NULL DEFAULT 1",
                'emails' => "TEXT NULL",
                'last_alert_at' => "DATETIME NULL",
                'updated_at' => "DATETIME NULL",
            ],
        ];

        foreach ($tables as $table => $cols) {
            if (!function_exists('ccrm_table_exists') || !function_exists('ccrm_column_exists')) break;
            if (!ccrm_table_exists($pdo, $table)) continue;
            foreach ($cols as $col => $def) {
                if (!ccrm_column_exists($pdo, $table, $col)) {
                    $pdo->exec("ALTER TABLE `{$table}` ADD COLUMN `{$col}` {$def}");
                }
            }
        }

        if (function_exists('ccrm_index_exists') && ccrm_table_exists($pdo, 'backup_runs')) {
            if (!ccrm_index_exists($pdo, 'backup_runs', 'idx_bkr_dest_started')) {
                $pdo->exec("ALTER TABLE `backup_runs` ADD INDEX `idx_bkr_dest_started` (`destination_id`, `started_at`)");
            }
        }

        $healed[$oid] = true;
    }

    /** Idempotent table & column ensure for rollouts where SCHEMA_FINGERPRINT was stamped earlier. */
    function ccrm_backups_ensure_tables(PDO $pdo): void {
        static $done = [];
        $oid = spl_object_id($pdo);
        if (!empty($done[$oid]) || $pdo->inTransaction()) return;
        foreach (ccrm_backups_schema_statements() as $sql) {
            $pdo->exec($sql);
        }
        ccrm_backups_heal_columns($pdo);
        $done[$oid] = true;
    }
}
