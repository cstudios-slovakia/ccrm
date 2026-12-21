<?php
/**
 * Marveen security harness database schema & idempotent migration helpers.
 * Listed in ccrm_schema_fingerprint() in schema.php.
 */

if (!function_exists('ccrm_marveen_schema_statements')) {
    function ccrm_marveen_schema_statements(): array {
        return [
            "CREATE TABLE IF NOT EXISTS `agent_chat_bindings` (
              `connector_id` VARCHAR(64) NOT NULL,
              `chat_id` VARCHAR(190) NOT NULL,
              `channel_type` VARCHAR(32) NOT NULL DEFAULT 'whatsapp',
              `is_group` TINYINT(1) NOT NULL DEFAULT 0,
              `verified_phone_digits` VARCHAR(24) NULL,
              `entity_type` ENUM('agency_worker','lead','ticket','group_watchdog') NOT NULL,
              `entity_id` VARCHAR(100) NOT NULL,
              `intake_state_json` TEXT NULL,
              `synced_media_ids_json` TEXT NULL,
              `last_escalation_task_id` VARCHAR(100) NULL,
              `last_escalation_category` VARCHAR(64) NULL,
              `last_escalation_at` DATETIME NULL,
              `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
              `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
              PRIMARY KEY (`connector_id`, `chat_id`),
              INDEX `idx_acb_phone` (`verified_phone_digits`),
              INDEX `idx_acb_entity` (`entity_type`, `entity_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
        ];
    }
}

if (!function_exists('ccrm_marveen_migrate_schema')) {
    function ccrm_marveen_migrate_schema(PDO $pdo): void {
        if (!function_exists('ccrm_table_exists') || ccrm_table_exists($pdo, 'agent_chat_bindings')) {
            return;
        }
        foreach (ccrm_marveen_schema_statements() as $sql) {
            $pdo->exec($sql);
        }
    }
}
