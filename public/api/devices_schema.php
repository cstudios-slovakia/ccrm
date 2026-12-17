<?php
/**
 * External Device Manager: table definition and rollout healing.
 * External devices never go through sync.php. Listed in ccrm_schema_fingerprint().
 */

if (!function_exists('ccrm_devices_schema_statements')) {
    /** @return string[] */
    function ccrm_devices_schema_statements(): array {
        return [
            "CREATE TABLE IF NOT EXISTS `external_devices` (
              `id` VARCHAR(64) NOT NULL,
              `name` VARCHAR(160) NOT NULL COMMENT 'User-assigned device name',
              `model_key` VARCHAR(64) NOT NULL COMMENT 'Immutable code-defined catalog key (e.g. trmnl_og)',
              `location` VARCHAR(160) NULL COMMENT 'Optional physical location',
              `notes` TEXT NULL COMMENT 'Optional plain-text notes',
              `config_json` MEDIUMTEXT NULL COMMENT 'Phase 2+ device-specific configuration JSON',
              `created_by_id` VARCHAR(64) NULL COMMENT 'User id who created the device',
              `created_at` DATETIME NOT NULL,
              `updated_at` DATETIME NOT NULL,
              PRIMARY KEY (`id`),
              INDEX `idx_ext_dev_model` (`model_key`),
              INDEX `idx_ext_dev_updated` (`updated_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
        ];
    }

    /** Idempotent table ensure for rollouts where SCHEMA_FINGERPRINT was stamped by an older worker. */
    function ccrm_devices_ensure_tables(PDO $pdo): void {
        static $done = false;
        if ($done || $pdo->inTransaction()) return;
        foreach (ccrm_devices_schema_statements() as $sql) {
            $pdo->exec($sql);
        }
        $done = true;
    }
}
