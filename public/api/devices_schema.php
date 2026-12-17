<?php
/**
 * External Device Manager: table definitions and rollout healing.
 * External devices and screens never go through sync.php. Listed in ccrm_schema_fingerprint().
 */

if (!function_exists('ccrm_devices_schema_statements')) {
    /** @return string[] */
    function ccrm_devices_schema_statements(): array {
        return [
            "CREATE TABLE IF NOT EXISTS `device_screens` (
              `id` VARCHAR(64) NOT NULL,
              `name` VARCHAR(160) NOT NULL COMMENT 'Reusable screen name',
              `model_key` VARCHAR(64) NOT NULL COMMENT 'Target hardware model key (e.g. trmnl_og, trmnl_x, trmnl_byod)',
              `layout_json` MEDIUMTEXT NULL COMMENT 'TrmnlDashboardConfig JSON (bar + sector widgets)',
              `created_by_id` VARCHAR(64) NULL COMMENT 'User id who created the screen',
              `created_at` DATETIME NOT NULL,
              `updated_at` DATETIME NOT NULL,
              PRIMARY KEY (`id`),
              INDEX `idx_dev_scr_model` (`model_key`),
              INDEX `idx_dev_scr_updated` (`updated_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
            "CREATE TABLE IF NOT EXISTS `external_devices` (
              `id` VARCHAR(64) NOT NULL,
              `name` VARCHAR(160) NOT NULL COMMENT 'User-assigned device name',
              `model_key` VARCHAR(64) NOT NULL COMMENT 'Immutable code-defined catalog key (e.g. trmnl_og)',
              `screen_id` VARCHAR(64) NULL COMMENT 'Assigned device_screens.id',
              `location` VARCHAR(160) NULL COMMENT 'Optional physical location',
              `notes` TEXT NULL COMMENT 'Optional plain-text notes',
              `config_json` MEDIUMTEXT NULL COMMENT 'Phase 2+ device-specific configuration JSON',
              `created_by_id` VARCHAR(64) NULL COMMENT 'User id who created the device',
              `created_at` DATETIME NOT NULL,
              `updated_at` DATETIME NOT NULL,
              PRIMARY KEY (`id`),
              INDEX `idx_ext_dev_model` (`model_key`),
              INDEX `idx_ext_dev_screen` (`screen_id`),
              INDEX `idx_ext_dev_updated` (`updated_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
        ];
    }

    /** Add screen_id to Phase 1 external_devices tables. Must stay outside any transaction. */
    function ccrm_devices_heal_columns(PDO $pdo): void {
        static $healed = false;
        if ($healed || $pdo->inTransaction()) return;
        if (function_exists('ccrm_table_exists') && ccrm_table_exists($pdo, 'external_devices')) {
            if (function_exists('ccrm_column_exists') && !ccrm_column_exists($pdo, 'external_devices', 'screen_id')) {
                $pdo->exec("ALTER TABLE `external_devices` ADD COLUMN `screen_id` VARCHAR(64) NULL COMMENT 'Assigned device_screens.id' AFTER `model_key`");
            }
            if (function_exists('ccrm_index_exists') && !ccrm_index_exists($pdo, 'external_devices', 'idx_ext_dev_screen')) {
                $pdo->exec("ALTER TABLE `external_devices` ADD INDEX `idx_ext_dev_screen` (`screen_id`)");
            }
        }
        $healed = true;
    }

    /** Idempotent table & column ensure for rollouts where SCHEMA_FINGERPRINT was stamped earlier. */
    function ccrm_devices_ensure_tables(PDO $pdo): void {
        static $done = false;
        if ($done || $pdo->inTransaction()) return;
        foreach (ccrm_devices_schema_statements() as $sql) {
            $pdo->exec($sql);
        }
        ccrm_devices_heal_columns($pdo);
        $done = true;
    }
}
