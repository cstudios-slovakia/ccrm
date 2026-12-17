<?php
/**
 * Self-check for External Device Manager backend (public/api/devices.php).
 * Runs in-memory on SQLite (no live DB required).
 */

define('CCRM_DEVICES_LIB_ONLY', true);
require_once dirname(__DIR__) . '/public/api/devices.php';

$pdo = new PDO('sqlite::memory:');
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

$pdo->exec("
    CREATE TABLE external_devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        model_key TEXT NOT NULL,
        location TEXT NULL,
        notes TEXT NULL,
        config_json TEXT NULL,
        created_by_id TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE system_settings (
        key TEXT PRIMARY KEY,
        value TEXT NULL
    );
    CREATE TABLE audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_id TEXT NULL,
        actor_email TEXT NULL,
        action TEXT NOT NULL,
        detail TEXT NULL,
        ip TEXT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE deleted_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entity TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        deleted_at TEXT DEFAULT CURRENT_TIMESTAMP,
        deleted_by TEXT NULL,
        label TEXT NULL,
        extra TEXT NULL,
        snapshot TEXT NULL,
        batch_id TEXT NULL,
        deleted_by_id TEXT NULL,
        restored_at TEXT NULL,
        restored_by_id TEXT NULL,
        summary TEXT NULL
    );
");
$pdo->beginTransaction();

$adminScope = ['isAdmin' => true, 'permissions' => []];
$adminUser = ['id' => 'u-admin', 'name' => 'Admin', 'email' => 'admin@example.com', 'role' => 'Admin'];
$noAccessScope = ['isAdmin' => false, 'permissions' => ['devices' => 'nothing', 'devices.delete' => 'nothing']];

// 1. Catalog
$catalog = ccrm_devices_catalog();
assert(isset($catalog['trmnl_og'], $catalog['trmnl_x'], $catalog['trmnl_byod']), 'TRMNL catalog keys missing');

// 2. Permission check
$denied = ccrm_devices_create($pdo, $noAccessScope, $adminUser, ['name' => 'Lobby', 'modelKey' => 'trmnl_og']);
assert($denied['ok'] === false && $denied['code'] === 'forbidden', 'Expected 403 forbidden without devices permission');

// 3. Validation checks
$emptyName = ccrm_devices_create($pdo, $adminScope, $adminUser, ['name' => '   ', 'modelKey' => 'trmnl_og']);
assert($emptyName['ok'] === false && $emptyName['code'] === 'name_required', 'Expected name_required');

$badModel = ccrm_devices_create($pdo, $adminScope, $adminUser, ['name' => 'Sensor 1', 'modelKey' => 'unknown_device']);
assert($badModel['ok'] === false && $badModel['code'] === 'invalid_device_model', 'Expected invalid_device_model');

// 4. Create TRMNL OG
$created = ccrm_devices_create($pdo, $adminScope, $adminUser, ['name' => 'Lobby Display', 'modelKey' => 'trmnl_og']);
assert($created['ok'] === true && !empty($created['device']['id']), 'Create failed');
$devId = $created['device']['id'];
assert($created['device']['manufacturer'] === 'TRMNL', 'Manufacturer mismatch');
assert($created['device']['deviceType'] === 'display', 'Device type mismatch');
assert($created['device']['category'] === 'displays', 'Category mismatch');
assert($created['device']['status'] === 'unconfigured', 'Status mismatch');

// 5. Update keeps model_key immutable
$updated = ccrm_devices_update($pdo, $adminScope, $adminUser, $devId, [
    'name' => 'Reception Display',
    'modelKey' => 'trmnl_x', // attempted overwrite must be ignored
    'location' => 'Front Desk',
    'notes' => 'Mounted on wall',
]);
assert($updated['ok'] === true, 'Update failed');
assert($updated['device']['name'] === 'Reception Display', 'Name not updated');
assert($updated['device']['modelKey'] === 'trmnl_og', 'Model key must remain immutable');
assert($updated['device']['location'] === 'Front Desk', 'Location not updated');
assert($updated['device']['notes'] === 'Mounted on wall', 'Notes not updated');

// 6. Module disabled gate
$pdo->exec("INSERT INTO system_settings (key, value) VALUES ('INTEGRATIONS_CONFIG', '{\"disabledModules\":[\"devices\"]}')");
$disabledRes = ccrm_devices_update($pdo, $adminScope, $adminUser, $devId, ['name' => 'X']);
assert($disabledRes['ok'] === false && $disabledRes['code'] === 'module_disabled', 'Expected module_disabled');
$pdo->exec("DELETE FROM system_settings WHERE key = 'INTEGRATIONS_CONFIG'");

// 7. Delete removes row & writes audit log
$deleted = ccrm_devices_delete($pdo, $adminScope, $adminUser, $devId);
assert($deleted['ok'] === true && $deleted['deletedId'] === $devId, 'Delete failed');
assert(ccrm_devices_get($pdo, $devId) === null, 'Deleted device still returned');

$auditCount = (int)$pdo->query("SELECT COUNT(*) FROM audit_log WHERE action IN ('device.create','device.update','device.delete')")->fetchColumn();
assert($auditCount === 3, "Expected 3 audit log entries, got {$auditCount}");
$tombstoneCount = (int)$pdo->query("SELECT COUNT(*) FROM deleted_records WHERE entity = 'external_devices' AND entity_id = '{$devId}'")->fetchColumn();
assert($tombstoneCount === 1, "Expected 1 deleted_records tombstone, got {$tombstoneCount}");
$pdo->commit();

echo "ALL_DEVICES_TESTS_PASSED\n";
