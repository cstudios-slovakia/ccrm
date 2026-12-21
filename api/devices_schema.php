<?php
/**
 * External Device Manager: table definitions and rollout healing.
 * External devices, screens, and pairings never go through sync.php. Listed in ccrm_schema_fingerprint().
 */

if (!function_exists('ccrm_devices_schema_statements')) {
    /** @return string[] */
    function ccrm_devices_schema_statements(): array {
        return [
            "CREATE TABLE IF NOT EXISTS `device_screens` (
              `id` VARCHAR(64) NOT NULL,
              `name` VARCHAR(160) NOT NULL COMMENT 'Reusable screen name',
              `model_key` VARCHAR(64) NOT NULL COMMENT 'Target hardware model key (e.g. trmnl_og, trmnl_x, trmnl_byod)',
              `layout_json` MEDIUMTEXT NULL COMMENT 'TrmnlDashboardConfig JSON (bar + sector widgets + schedule)',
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
              `mac_address` VARCHAR(32) NULL COMMENT 'Normalized AA:BB:CC:DD:EE:FF hardware MAC',
              `friendly_id` VARCHAR(16) NULL COMMENT '6-char BYOS pairing ID',
              `api_key_hash` VARCHAR(128) NULL COMMENT 'SHA-256 of TRMNL BYOS Access-Token',
              `battery_voltage` DECIMAL(4,2) NULL COMMENT 'Latest reported Battery-Voltage',
              `rssi` SMALLINT NULL COMMENT 'Latest reported Wi-Fi RSSI (dBm)',
              `fw_version` VARCHAR(32) NULL COMMENT 'Latest reported FW-Version',
              `last_seen_at` DATETIME NULL COMMENT 'Last BYOS check-in (UTC)',
              `location` VARCHAR(160) NULL COMMENT 'Optional physical location',
              `notes` TEXT NULL COMMENT 'Optional plain-text notes',
              `config_json` MEDIUMTEXT NULL COMMENT 'Per-device configuration JSON',
              `created_by_id` VARCHAR(64) NULL COMMENT 'User id who created the device',
              `created_at` DATETIME NOT NULL,
              `updated_at` DATETIME NOT NULL,
              PRIMARY KEY (`id`),
              UNIQUE KEY `uk_ext_dev_mac` (`mac_address`),
              INDEX `idx_ext_dev_model` (`model_key`),
              INDEX `idx_ext_dev_screen` (`screen_id`),
              INDEX `idx_ext_dev_friendly` (`friendly_id`),
              INDEX `idx_ext_dev_updated` (`updated_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
            "CREATE TABLE IF NOT EXISTS `device_pairings` (
              `mac_address` VARCHAR(32) NOT NULL,
              `friendly_id` VARCHAR(16) NOT NULL,
              `api_key_hash` VARCHAR(128) NOT NULL,
              `model_hint` VARCHAR(64) NULL,
              `fw_version` VARCHAR(32) NULL,
              `battery_voltage` DECIMAL(4,2) NULL,
              `rssi` SMALLINT NULL,
              `last_seen_at` DATETIME NOT NULL,
              `created_at` DATETIME NOT NULL,
              PRIMARY KEY (`mac_address`),
              INDEX `idx_dev_pair_friendly` (`friendly_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
        ];
    }

    /** Heal Phase 1/2 external_devices columns & indexes. Must stay outside any transaction. */
    function ccrm_devices_heal_columns(PDO $pdo): void {
        static $healed = false;
        if ($healed || $pdo->inTransaction()) return;
        if (function_exists('ccrm_table_exists') && ccrm_table_exists($pdo, 'external_devices') && function_exists('ccrm_column_exists')) {
            $cols = [
                'screen_id' => "VARCHAR(64) NULL COMMENT 'Assigned device_screens.id' AFTER `model_key`",
                'mac_address' => "VARCHAR(32) NULL COMMENT 'Normalized AA:BB:CC:DD:EE:FF hardware MAC' AFTER `screen_id`",
                'friendly_id' => "VARCHAR(16) NULL COMMENT '6-char BYOS pairing ID' AFTER `mac_address`",
                'api_key_hash' => "VARCHAR(128) NULL COMMENT 'SHA-256 of TRMNL BYOS Access-Token' AFTER `friendly_id`",
                'battery_voltage' => "DECIMAL(4,2) NULL COMMENT 'Latest reported Battery-Voltage' AFTER `api_key_hash`",
                'rssi' => "SMALLINT NULL COMMENT 'Latest reported Wi-Fi RSSI (dBm)' AFTER `battery_voltage`",
                'fw_version' => "VARCHAR(32) NULL COMMENT 'Latest reported FW-Version' AFTER `rssi`",
                'last_seen_at' => "DATETIME NULL COMMENT 'Last BYOS check-in (UTC)' AFTER `fw_version`",
            ];
            foreach ($cols as $col => $def) {
                if (!ccrm_column_exists($pdo, 'external_devices', $col)) {
                    $pdo->exec("ALTER TABLE `external_devices` ADD COLUMN `{$col}` {$def}");
                }
            }
            if (function_exists('ccrm_index_exists')) {
                if (!ccrm_index_exists($pdo, 'external_devices', 'idx_ext_dev_screen')) {
                    $pdo->exec("ALTER TABLE `external_devices` ADD INDEX `idx_ext_dev_screen` (`screen_id`)");
                }
                if (!ccrm_index_exists($pdo, 'external_devices', 'uk_ext_dev_mac')) {
                    $pdo->exec("ALTER TABLE `external_devices` ADD UNIQUE INDEX `uk_ext_dev_mac` (`mac_address`)");
                }
                if (!ccrm_index_exists($pdo, 'external_devices', 'idx_ext_dev_friendly')) {
                    $pdo->exec("ALTER TABLE `external_devices` ADD INDEX `idx_ext_dev_friendly` (`friendly_id`)");
                }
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
