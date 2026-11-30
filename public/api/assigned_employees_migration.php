<?php
/**
 * One Project Manager plus any number of assigned employees, on leads, clients and projects alike.
 *
 * - `leads.assigned_employees` (TEXT, JSON array of user names): the people working on a lead or client
 *   besides its Project Manager (`leads.owner`). Same kind of id as `owner` and `project_employees.user_id`.
 *
 * Rolled back (hotfix after 1.14.22): this file used to also run a one-time data move (marker
 * `ASSIGNED_EMPLOYEES_MIGRATION` in system_settings) that kept one manager per project and took the owner
 * off every lead owned by a user without the "Project Manager" role. That role is an ordinary, renamable
 * role name, not a fixed one, so the move hit real assignments. It never runs any more: an install that
 * has not run it keeps its data, and one that did is restored from a backup with
 * docs/ops/restore-pm-assignments.md (the marker's {"projects":N,"leads":M} says how much it moved).
 *
 * Runs from ccrm_apply_migrations, never from the probe path; listed in ccrm_schema_fingerprint().
 * sync.php heals the column itself before its transaction.
 */

if (!function_exists('ccrm_migrate_assigned_employees')) {
    function ccrm_migrate_assigned_employees(PDO $pdo): void {
        if (!ccrm_table_exists($pdo, 'leads')) return;
        if (!ccrm_column_exists($pdo, 'leads', 'assigned_employees')) {
            $pdo->exec("ALTER TABLE `leads` ADD COLUMN `assigned_employees` TEXT NULL COMMENT 'JSON array of user names working on the lead besides its owner' AFTER `owner`");
        }
    }
}
