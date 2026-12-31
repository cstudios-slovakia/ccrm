<?php
/**
 * Recursive Subtasks & Visual Task Chains: table definitions and idempotent migration.
 * Listed in ccrm_schema_fingerprint() in public/api/schema.php.
 *
 * All functions use function_exists() guards for dual-path safety.
 */

if (!function_exists('ccrm_task_chains_schema_statements')) {
    /** @return string[] */
    function ccrm_task_chains_schema_statements(): array {
        return [
            "CREATE TABLE IF NOT EXISTS `task_dependencies` (
              `id` VARCHAR(64) NOT NULL,
              `task_id` VARCHAR(50) NOT NULL COMMENT 'Downstream task waiting on prerequisite',
              `prerequisite_task_id` VARCHAR(50) NOT NULL COMMENT 'Upstream prerequisite task',
              `created_by` VARCHAR(100) NULL,
              `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (`id`),
              UNIQUE KEY `uq_task_dep` (`task_id`, `prerequisite_task_id`),
              INDEX `idx_task_dep_prereq` (`prerequisite_task_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",

            "CREATE TABLE IF NOT EXISTS `task_chain_rules` (
              `id` VARCHAR(64) NOT NULL,
              `trigger_task_id` VARCHAR(50) NOT NULL COMMENT 'Primary anchor task for UI placement and inheritance',
              `sort_order` INT NOT NULL DEFAULT 0,
              `title` VARCHAR(255) NOT NULL,
              `description` LONGTEXT NULL,
              `priority` VARCHAR(20) NOT NULL DEFAULT 'medium',
              `assignee_ids_json` TEXT NULL COMMENT 'JSON array of user names/ids',
              `deadline_mode` ENUM('after_completion_workdays','after_completion_days','after_parent_deadline_workdays','after_parent_deadline_days','fixed_date') NOT NULL DEFAULT 'after_completion_workdays',
              `deadline_offset_days` INT NOT NULL DEFAULT 3,
              `fixed_deadline` DATE NULL,
              `category` VARCHAR(100) NULL,
              `requires_conclusion` TINYINT(1) NOT NULL DEFAULT 0,
              `inherit_links` TINYINT(1) NOT NULL DEFAULT 1 COMMENT '1 = inherit project/lead/ticket/specs from trigger task',
              `related_lead_id` VARCHAR(50) NULL,
              `related_project_id` VARCHAR(50) NULL,
              `related_ticket_id` VARCHAR(50) NULL,
              `related_agency_worker_id` VARCHAR(50) NULL,
              `dev_spec_ids_json` TEXT NULL COMMENT 'Explicit dev_specs.id JSON array',
              `acceptance_criteria_json` TEXT NULL COMMENT 'Acceptance criteria checklist JSON copied onto spawned task',
              `subtasks_blueprint_json` LONGTEXT NULL COMMENT 'Recursive subtask blueprints materialized when spawned',
              `next_rules_blueprint_json` LONGTEXT NULL COMMENT 'Nested downstream chain rules anchored to spawned task',
              `fired_at` DATETIME NULL COMMENT 'Set atomically on spawn to guarantee fire-once idempotency',
              `spawned_task_id` VARCHAR(50) NULL,
              `created_by` VARCHAR(100) NULL,
              `created_by_id` VARCHAR(50) NULL,
              `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
              PRIMARY KEY (`id`),
              INDEX `idx_chain_trigger` (`trigger_task_id`),
              INDEX `idx_chain_spawned` (`spawned_task_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",

            "CREATE TABLE IF NOT EXISTS `task_chain_rule_prerequisites` (
              `rule_id` VARCHAR(64) NOT NULL,
              `prerequisite_task_id` VARCHAR(50) NOT NULL,
              PRIMARY KEY (`rule_id`, `prerequisite_task_id`),
              INDEX `idx_chain_prereq_task` (`prerequisite_task_id`),
              CONSTRAINT `fk_chain_rule_prereq_rule` FOREIGN KEY (`rule_id`) REFERENCES `task_chain_rules` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
        ];
    }
}

if (!function_exists('ccrm_migrate_task_chains')) {
    function ccrm_migrate_task_chains(\PDO $pdo): void {
        try {
            foreach (ccrm_task_chains_schema_statements() as $sql) {
                $pdo->exec($sql);
            }
            if (ccrm_table_exists($pdo, 'tasks')) {
                $tasksHealed = false;
                if (!ccrm_column_exists($pdo, 'tasks', 'parent_task_id')) {
                    $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `parent_task_id` VARCHAR(50) NULL, ADD INDEX `idx_task_parent` (`parent_task_id`)");
                    $tasksHealed = true;
                }
                if (!ccrm_column_exists($pdo, 'tasks', 'acceptance_criteria_json')) {
                    $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `acceptance_criteria_json` TEXT NULL");
                    $tasksHealed = true;
                }
                if ($tasksHealed && function_exists('ccrm_invalidate_schema_cache')) {
                    ccrm_invalidate_schema_cache($pdo, 'tasks');
                }
            }
            if (ccrm_table_exists($pdo, 'task_chain_rules') && !ccrm_column_exists($pdo, 'task_chain_rules', 'acceptance_criteria_json')) {
                $pdo->exec("ALTER TABLE `task_chain_rules` ADD COLUMN `acceptance_criteria_json` TEXT NULL");
                if (function_exists('ccrm_invalidate_schema_cache')) {
                    ccrm_invalidate_schema_cache($pdo, 'task_chain_rules');
                }
            }
        } catch (\Throwable $e) {
            error_log('[ccrm schema] task_chains migration skipped: ' . $e->getMessage());
        }
    }
}
