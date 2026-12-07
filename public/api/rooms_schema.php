<?php
/**
 * Meeting rooms: the columns and tables added for rooms shared between Koperniq instances
 * (docs/MEETING-ROOMS.md "Shared rooms"). One list, used by the migration in schema.php
 * (ccrm_apply_migrations) and by ccrm_rooms_ensure_tables(), which heals a rollout where a worker
 * with the previous schema.php stamped SCHEMA_FINGERPRINT first. Rooms never go through sync.php,
 * so there is no sync.php healing for these columns. Never call inside a transaction (DDL commits).
 * Listed in ccrm_schema_fingerprint().
 */

require_once __DIR__ . '/schema.php';

if (!function_exists('ccrm_rooms_shared_columns')) {
    /** table => [column => definition]. */
    function ccrm_rooms_shared_columns(): array {
        return [
            'rooms' => [
                'share_enabled' => "TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Host: partners may use this room'",
                'share_secret_hash' => "VARCHAR(255) NULL COMMENT 'Host: password_hash of the share key'",
                'share_show_titles' => "TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Host: partners see titles of others bookings'",
                'external_url' => "VARCHAR(500) NULL COMMENT 'Consumer: share URL of the host room'",
                'external_secret' => "TEXT NULL COMMENT 'Consumer: share key, ccrm_encrypt_secret()'",
                'external_owner_title' => "VARCHAR(190) NULL COMMENT 'Consumer: host system title'",
                'external_status' => "VARCHAR(20) NULL COMMENT 'Consumer: ok | unreachable'",
                'external_synced_at' => "DATETIME NULL COMMENT 'Consumer: last successful call, UTC'",
                'external_rules_json' => "TEXT NULL COMMENT 'Consumer: host booking rules'",
            ],
            'room_reservations' => [
                'partner_id' => "VARCHAR(64) NULL COMMENT 'Host: instance that made the booking'",
                'partner_name' => "VARCHAR(190) NULL COMMENT 'Host: that instance company title'",
                'external_user_name' => "VARCHAR(190) NULL COMMENT 'Host: who booked at the partner'",
                'external_ref' => "VARCHAR(100) NULL COMMENT 'Host: partner own reference'",
                'remote_id' => "VARCHAR(50) NULL COMMENT 'Consumer: id of the booking at the host'",
            ],
        ];
    }

    /** Add what is missing. Idempotent; cheap once everything exists. */
    function ccrm_rooms_heal_columns(PDO $pdo): void {
        static $done = false;
        if ($done || $pdo->inTransaction()) return;
        foreach (ccrm_rooms_shared_columns() as $table => $cols) {
            if (!ccrm_table_exists($pdo, $table)) continue;
            foreach ($cols as $col => $def) {
                if (!ccrm_column_exists($pdo, $table, $col)) {
                    $pdo->exec("ALTER TABLE `{$table}` ADD COLUMN `{$col}` {$def}");
                }
            }
        }
        if (ccrm_table_exists($pdo, 'room_reservations')) {
            if (!ccrm_index_exists($pdo, 'room_reservations', 'idx_rr_remote')) $pdo->exec("ALTER TABLE `room_reservations` ADD INDEX `idx_rr_remote` (`remote_id`)");
            if (!ccrm_index_exists($pdo, 'room_reservations', 'idx_rr_partner')) $pdo->exec("ALTER TABLE `room_reservations` ADD INDEX `idx_rr_partner` (`partner_id`)");
        }
        $done = true;
    }

    /** Called from ccrm_apply_migrations(): the tables exist by then (CREATE statements ran). */
    function ccrm_rooms_migrate_shared(PDO $pdo): void {
        ccrm_rooms_heal_columns($pdo);
    }
}
