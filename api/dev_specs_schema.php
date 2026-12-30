<?php
/**
 * Developer Specifications (`dev_specs`): table definitions and idempotent migration.
 * Listed in ccrm_schema_fingerprint() in public/api/schema.php.
 *
 * All functions use function_exists() guards so dual-path loaders (public/api vs api)
 * never trigger fatal redeclarations.
 */

if (!function_exists('ccrm_dev_specs_schema_statements')) {
    /** @return string[] */
    function ccrm_dev_specs_schema_statements(): array {
        return [
            "CREATE TABLE IF NOT EXISTS `dev_specs` (
              `id` VARCHAR(64) NOT NULL,
              `code` VARCHAR(32) NOT NULL COMMENT 'Human-readable code e.g. SPEC-2026-0001',
              `title` VARCHAR(255) NOT NULL,
              `content` LONGTEXT NOT NULL,
              `client_id` VARCHAR(50) NULL COMMENT 'Optional linked client/lead id',
              `status` ENUM('draft','active','archived') NOT NULL DEFAULT 'active',
              `current_version` INT UNSIGNED NOT NULL DEFAULT 1,
              `created_by` VARCHAR(100) NULL,
              `created_by_id` VARCHAR(50) NULL,
              `updated_by` VARCHAR(100) NULL,
              `updated_by_id` VARCHAR(50) NULL,
              `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
              PRIMARY KEY (`id`),
              UNIQUE KEY `uq_dev_specs_code` (`code`),
              INDEX `idx_dev_specs_status_updated` (`status`, `updated_at`),
              INDEX `idx_dev_specs_client` (`client_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",

            "CREATE TABLE IF NOT EXISTS `dev_spec_versions` (
              `id` VARCHAR(64) NOT NULL,
              `spec_id` VARCHAR(64) NOT NULL,
              `version` INT UNSIGNED NOT NULL,
              `title` VARCHAR(255) NOT NULL,
              `content` LONGTEXT NOT NULL,
              `change_note` VARCHAR(500) NULL,
              `changed_by` VARCHAR(100) NULL,
              `changed_by_id` VARCHAR(50) NULL,
              `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (`id`),
              UNIQUE KEY `uq_spec_ver` (`spec_id`, `version`),
              CONSTRAINT `fk_dev_spec_ver_spec` FOREIGN KEY (`spec_id`) REFERENCES `dev_specs` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",

            "CREATE TABLE IF NOT EXISTS `dev_spec_attachments` (
              `id` VARCHAR(64) NOT NULL,
              `spec_id` VARCHAR(64) NOT NULL,
              `file_name` VARCHAR(255) NOT NULL,
              `mime_type` VARCHAR(120) NOT NULL DEFAULT 'application/octet-stream',
              `file_size` BIGINT UNSIGNED NOT NULL DEFAULT 0,
              `storage_path` VARCHAR(255) NOT NULL,
              `uploaded_by` VARCHAR(100) NULL,
              `uploaded_by_id` VARCHAR(50) NULL,
              `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (`id`),
              INDEX `idx_spec_att` (`spec_id`),
              CONSTRAINT `fk_dev_spec_att_spec` FOREIGN KEY (`spec_id`) REFERENCES `dev_specs` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",

            "CREATE TABLE IF NOT EXISTS `dev_spec_links` (
              `id` VARCHAR(64) NOT NULL,
              `spec_id` VARCHAR(64) NOT NULL,
              `entity_type` ENUM('project','ticket','task') NOT NULL,
              `entity_id` VARCHAR(64) NOT NULL,
              `linked_by` VARCHAR(100) NULL,
              `linked_by_id` VARCHAR(50) NULL,
              `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (`id`),
              UNIQUE KEY `uq_spec_entity` (`spec_id`, `entity_type`, `entity_id`),
              INDEX `idx_spec_link_entity` (`entity_type`, `entity_id`),
              CONSTRAINT `fk_dev_spec_link_spec` FOREIGN KEY (`spec_id`) REFERENCES `dev_specs` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",

            "CREATE TABLE IF NOT EXISTS `dev_spec_reads` (
              `spec_id` VARCHAR(64) NOT NULL,
              `user_id` VARCHAR(64) NOT NULL,
              `last_seen_version` INT UNSIGNED NOT NULL DEFAULT 0,
              `seen_at` DATETIME NOT NULL,
              PRIMARY KEY (`spec_id`, `user_id`),
              CONSTRAINT `fk_dev_spec_reads_spec` FOREIGN KEY (`spec_id`) REFERENCES `dev_specs` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
        ];
    }
}

if (!function_exists('ccrm_migrate_dev_specs')) {
    function ccrm_migrate_dev_specs(\PDO $pdo): void {
        try {
            foreach (ccrm_dev_specs_schema_statements() as $sql) {
                $pdo->exec($sql);
            }
        } catch (\Throwable $e) {
            error_log('[ccrm schema] dev_specs migration skipped: ' . $e->getMessage());
        }
    }
}
