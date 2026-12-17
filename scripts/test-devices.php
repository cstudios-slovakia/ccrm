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
    CREATE TABLE device_screens (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        model_key TEXT NOT NULL,
        layout_json TEXT NULL,
        created_by_id TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE external_devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        model_key TEXT NOT NULL,
        screen_id TEXT NULL,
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

// 4. Create TRMNL OG devices
$created = ccrm_devices_create($pdo, $adminScope, $adminUser, ['name' => 'Lobby Display', 'modelKey' => 'trmnl_og']);
assert($created['ok'] === true && !empty($created['device']['id']), 'Create failed');
$devId = $created['device']['id'];
assert($created['device']['manufacturer'] === 'TRMNL', 'Manufacturer mismatch');
assert($created['device']['deviceType'] === 'display', 'Device type mismatch');
assert($created['device']['category'] === 'displays', 'Category mismatch');
assert($created['device']['status'] === 'unconfigured', 'Status mismatch');

$created2 = ccrm_devices_create($pdo, $adminScope, $adminUser, ['name' => 'Hallway Display', 'modelKey' => 'trmnl_og']);
assert($created2['ok'] === true);
$devId2 = $created2['device']['id'];

// 5. Create OG & X screens, assign OG screen to both OG devices, reject X screen on OG device
$scrOg = ccrm_devices_create_screen($pdo, $adminScope, $adminUser, [
    'name' => 'Shared Reception Board',
    'modelKey' => 'trmnl_og',
    'layout' => [
        'version' => 1,
        'bar' => ['position' => 'top'],
        'widgets' => [
            ['id' => 'w1', 'type' => 'text', 'row' => 0, 'col' => 0, 'colSpan' => 3, 'rowSpan' => 1, 'settings' => ['title' => 'Hi', 'body' => 'All', 'size' => 'md', 'align' => 'left', 'invert' => false]],
        ],
    ],
]);
assert($scrOg['ok'] === true && !empty($scrOg['screen']['id']), 'Create screen failed');
$scrOgId = $scrOg['screen']['id'];

$scrX = ccrm_devices_create_screen($pdo, $adminScope, $adminUser, ['name' => 'Big X Board', 'modelKey' => 'trmnl_x']);
assert($scrX['ok'] === true);
$scrXId = $scrX['screen']['id'];

$mismatch = ccrm_devices_update($pdo, $adminScope, $adminUser, $devId, ['screenId' => $scrXId]);
assert($mismatch['ok'] === false && $mismatch['code'] === 'screen_model_mismatch', 'Expected screen_model_mismatch');

// 6. Update device 1 & 2 to share OG screen + keep model_key immutable
$updated = ccrm_devices_update($pdo, $adminScope, $adminUser, $devId, [
    'name' => 'Reception Display',
    'modelKey' => 'trmnl_x', // attempted overwrite must be ignored
    'screenId' => $scrOgId,
    'location' => 'Front Desk',
    'notes' => 'Mounted on wall',
]);
assert($updated['ok'] === true, 'Update failed');
assert($updated['device']['name'] === 'Reception Display', 'Name not updated');
assert($updated['device']['modelKey'] === 'trmnl_og', 'Model key must remain immutable');
assert($updated['device']['screenId'] === $scrOgId, 'Screen not assigned');
assert($updated['device']['screenName'] === 'Shared Reception Board', 'Screen name not joined');
assert($updated['device']['status'] === 'configured', 'Expected configured once screen assigned');

$updated2 = ccrm_devices_update($pdo, $adminScope, $adminUser, $devId2, ['screenId' => $scrOgId]);
assert($updated2['ok'] === true && $updated2['device']['screenId'] === $scrOgId, 'Second device assign failed');

$scrCheck = ccrm_devices_get_screen($pdo, $scrOgId);
assert($scrCheck && $scrCheck['assignedDeviceCount'] === 2, 'Expected 2 devices assigned to shared screen');

// 7. Update shared screen layout
$updScr = ccrm_devices_update_screen($pdo, $adminScope, $adminUser, $scrOgId, [
    'name' => 'Updated Shared Board',
    'layout' => ['version' => 1, 'bar' => ['position' => 'bottom'], 'widgets' => []],
]);
assert($updScr['ok'] === true && $updScr['screen']['name'] === 'Updated Shared Board', 'Update screen failed');
assert(ccrm_devices_get($pdo, $devId2)['screenName'] === 'Updated Shared Board', 'Shared screen rename did not propagate');

// 8. Delete shared screen unassigns both devices without deleting devices
$delScr = ccrm_devices_delete_screen($pdo, $adminScope, $adminUser, $scrOgId);
assert($delScr['ok'] === true && $delScr['unassignedCount'] === 2, 'Expected 2 unassigned devices on screen delete');
assert(ccrm_devices_get($pdo, $devId)['screenId'] === null, 'Device 1 should be unassigned');
assert(ccrm_devices_get($pdo, $devId2)['screenId'] === null, 'Device 2 should be unassigned');

// 9. Module disabled gate
$pdo->exec("INSERT INTO system_settings (key, value) VALUES ('INTEGRATIONS_CONFIG', '{\"disabledModules\":[\"devices\"]}')");
$disabledRes = ccrm_devices_update($pdo, $adminScope, $adminUser, $devId, ['name' => 'X']);
assert($disabledRes['ok'] === false && $disabledRes['code'] === 'module_disabled', 'Expected module_disabled');
$pdo->exec("DELETE FROM system_settings WHERE key = 'INTEGRATIONS_CONFIG'");

// 10. rooms_today fails soft when rooms tables don't exist in SQLite
$roomsSnap = ccrm_devices_rooms_today($pdo);
assert(is_array($roomsSnap['rooms']) && isset($roomsSnap['systemName']), 'Expected rooms_today fallback payload');

// 11. Delete device removes row & writes tombstone + audit log
$deleted = ccrm_devices_delete($pdo, $adminScope, $adminUser, $devId);
assert($deleted['ok'] === true && $deleted['deletedId'] === $devId, 'Delete failed');
assert(ccrm_devices_get($pdo, $devId) === null, 'Deleted device still returned');

$scrTombstone = (int)$pdo->query("SELECT COUNT(*) FROM deleted_records WHERE entity = 'device_screens' AND entity_id = '{$scrOgId}'")->fetchColumn();
assert($scrTombstone === 1, "Expected 1 device_screens tombstone, got {$scrTombstone}");
$devTombstone = (int)$pdo->query("SELECT COUNT(*) FROM deleted_records WHERE entity = 'external_devices' AND entity_id = '{$devId}'")->fetchColumn();
assert($devTombstone === 1, "Expected 1 external_devices tombstone, got {$devTombstone}");

$auditCount = (int)$pdo->query("SELECT COUNT(*) FROM audit_log WHERE action IN ('device.create','device.update','device.delete','device_screen.create','device_screen.update','device_screen.delete')")->fetchColumn();
assert($auditCount === 9, "Expected 9 audit log entries, got {$auditCount}");
$pdo->commit();

echo "ALL_DEVICES_TESTS_PASSED\n";
