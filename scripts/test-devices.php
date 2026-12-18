<?php
/**
 * Self-check for External Device Manager + TRMNL BYOS + PHP PNG renderer.
 * Runs in-memory on SQLite (no live DB required).
 */

define('CCRM_DEVICES_LIB_ONLY', true);
define('CCRM_TRMNL_LIB_ONLY', true);
require_once dirname(__DIR__) . '/public/api/trmnl.php';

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
        mac_address TEXT NULL UNIQUE,
        friendly_id TEXT NULL,
        api_key_hash TEXT NULL,
        battery_voltage REAL NULL,
        rssi INTEGER NULL,
        fw_version TEXT NULL,
        last_seen_at TEXT NULL,
        location TEXT NULL,
        notes TEXT NULL,
        config_json TEXT NULL,
        created_by_id TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE device_pairings (
        mac_address TEXT PRIMARY KEY,
        friendly_id TEXT NOT NULL,
        api_key_hash TEXT NOT NULL,
        model_hint TEXT NULL,
        fw_version TEXT NULL,
        battery_voltage REAL NULL,
        rssi INTEGER NULL,
        last_seen_at TEXT NOT NULL,
        created_at TEXT NOT NULL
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

// 1. Catalog & permissions & validation
$catalog = ccrm_devices_catalog();
assert(isset($catalog['trmnl_og'], $catalog['trmnl_x'], $catalog['trmnl_byod']), 'TRMNL catalog keys missing');
$denied = ccrm_devices_create($pdo, $noAccessScope, $adminUser, ['name' => 'Lobby', 'modelKey' => 'trmnl_og']);
assert($denied['ok'] === false && $denied['code'] === 'forbidden', 'Expected 403 forbidden');
$emptyName = ccrm_devices_create($pdo, $adminScope, $adminUser, ['name' => '   ', 'modelKey' => 'trmnl_og']);
assert($emptyName['ok'] === false && $emptyName['code'] === 'name_required', 'Expected name_required');
$badModel = ccrm_devices_create($pdo, $adminScope, $adminUser, ['name' => 'Sensor 1', 'modelKey' => 'unknown_device']);
assert($badModel['ok'] === false && $badModel['code'] === 'invalid_device_model', 'Expected invalid_device_model');

// 2. Create devices & screens (including weekend alternate screen + schedule)
$devId = ccrm_devices_create($pdo, $adminScope, $adminUser, ['name' => 'Lobby Display', 'modelKey' => 'trmnl_og'])['device']['id'];
$devId2 = ccrm_devices_create($pdo, $adminScope, $adminUser, ['name' => 'Hallway Display', 'modelKey' => 'trmnl_og'])['device']['id'];

$scrWeekend = ccrm_devices_create_screen($pdo, $adminScope, $adminUser, [
    'name' => 'Weekend Screen',
    'modelKey' => 'trmnl_og',
    'layout' => [
        'version' => 1,
        'bar' => ['position' => 'bottom'],
        'widgets' => [
            ['id' => 'ww', 'type' => 'text', 'row' => 0, 'col' => 0, 'colSpan' => 3, 'rowSpan' => 1, 'settings' => ['title' => 'Closed', 'body' => 'Enjoy your weekend!', 'size' => 'lg', 'align' => 'center', 'invert' => true]],
        ],
    ],
])['screen'];

$scrOg = ccrm_devices_create_screen($pdo, $adminScope, $adminUser, [
    'name' => 'Shared Reception Board',
    'modelKey' => 'trmnl_og',
    'layout' => [
        'version' => 1,
        'bar' => ['position' => 'top'],
        'widgets' => [
            ['id' => 'w1', 'type' => 'text', 'row' => 0, 'col' => 0, 'colSpan' => 3, 'rowSpan' => 1, 'settings' => ['title' => 'Vitajte', 'body' => '**Príjemný deň**', 'size' => 'md', 'align' => 'left', 'invert' => false]],
        ],
        'schedule' => [
            'defaultRefreshSeconds' => 1800,
            'rules' => [
                ['id' => 'r-work', 'label' => 'Work', 'days' => [1, 2, 3, 4, 5], 'fromMinute' => 480, 'toMinute' => 1080, 'refreshSeconds' => 300, 'screenId' => null],
                ['id' => 'r-wknd', 'label' => 'Weekend', 'days' => [6, 7], 'fromMinute' => 0, 'toMinute' => 1440, 'refreshSeconds' => 14400, 'screenId' => $scrWeekend['id']],
            ],
        ],
    ],
])['screen'];

$scrX = ccrm_devices_create_screen($pdo, $adminScope, $adminUser, ['name' => 'Big X Board', 'modelKey' => 'trmnl_x'])['screen'];
assert(ccrm_devices_update($pdo, $adminScope, $adminUser, $devId, ['screenId' => $scrX['id']])['code'] === 'screen_model_mismatch');

ccrm_devices_update($pdo, $adminScope, $adminUser, $devId, ['screenId' => $scrOg['id'], 'name' => 'Reception Display']);
ccrm_devices_update($pdo, $adminScope, $adminUser, $devId2, ['screenId' => $scrOg['id']]);

// 3. BYOS setup -> auto-discovery pairing -> /api/display auth + telemetry + schedule
$setupRes = ccrm_trmnl_handle_setup($pdo, ['id' => 'aa:bb:cc:11:22:33', 'fw-version' => '1.8.2', 'battery-voltage' => '4.17', 'rssi' => '-54'], 'https://crm.example.com/api/trmnl', 1766052000);
assert($setupRes['status'] === 200, 'Setup failed');
$apiKey = $setupRes['body']['api_key'];
$friendlyId = $setupRes['body']['friendly_id'];
assert(strlen($friendlyId) === 6 && !empty($apiKey), 'Missing friendly_id or api_key');
assert(count(ccrm_devices_list_pairings($pdo)) === 1, 'Expected 1 pending pairing');

// Unclaimed display poll works with valid token
$unclaimedDisplay = ccrm_trmnl_handle_display($pdo, ['id' => 'AA-BB-CC-11-22-33', 'access-token' => $apiKey], 'https://crm.example.com/api/trmnl', 1766052000);
assert($unclaimedDisplay['status'] === 200 && $unclaimedDisplay['body']['refresh_rate'] === 60, 'Expected unclaimed pairing poll refresh_rate=60');

// Claim pairing onto devId
$pairRes = ccrm_devices_pair($pdo, $adminScope, $adminUser, $devId, ['friendlyId' => $friendlyId]);
assert($pairRes['ok'] === true && $pairRes['device']['paired'] === true, 'Pairing failed');
assert($pairRes['device']['macAddress'] === 'AA:BB:CC:11:22:33', 'MAC mismatch after pair');
assert(count(ccrm_devices_list_pairings($pdo)) === 0, 'Pending pairing should be cleared after claim');

// Reject duplicate MAC on second device
$dupPair = ccrm_devices_pair($pdo, $adminScope, $adminUser, $devId2, ['macAddress' => 'AA:BB:CC:11:22:33']);
assert($dupPair['ok'] === false && $dupPair['code'] === 'mac_already_paired', 'Expected mac_already_paired');

// Reject wrong Access-Token
$badTok = ccrm_trmnl_handle_display($pdo, ['id' => 'AA:BB:CC:11:22:33', 'access-token' => 'wrong'], 'https://crm.example.com/api/trmnl');
assert($badTok['status'] === 401, 'Expected 401 on wrong token');

// Weekday work hours display poll (Thu 2026-12-17 10:00 local)
$workTs = mktime(10, 0, 0, 12, 17, 2026);
$workDisplay = ccrm_trmnl_handle_display($pdo, [
    'id' => 'AA:BB:CC:11:22:33',
    'access-token' => $apiKey,
    'battery-voltage' => '4.12',
    'rssi' => '-61',
    'fw-version' => '1.8.3',
], 'https://crm.example.com/api/trmnl', $workTs);
assert($workDisplay['status'] === 200, 'Work display poll failed');
assert($workDisplay['body']['refresh_rate'] === 300, 'Expected work-hours refresh_rate=300');
assert(strlen($workDisplay['body']['filename']) <= 31, 'Filename must stay <= 31 chars');
assert(str_contains($workDisplay['body']['image_url'], 's=' . $scrOg['id']), 'Expected primary screen in URL');

$devAfter = ccrm_devices_get($pdo, $devId);
assert($devAfter['batteryVoltage'] === 4.12 && $devAfter['rssi'] === -61 && $devAfter['fwVersion'] === '1.8.3', 'Telemetry not saved');

// Weekend display poll (Sat 2026-12-19 12:00 local -> alternate Weekend Screen + 14400s)
$wkndTs = mktime(12, 0, 0, 12, 19, 2026);
$wkndDisplay = ccrm_trmnl_handle_display($pdo, [
    'id' => 'AA:BB:CC:11:22:33',
    'access-token' => $apiKey,
], 'https://crm.example.com/api/trmnl', $wkndTs);
assert($wkndDisplay['body']['refresh_rate'] === 14400, 'Expected weekend refresh_rate=14400');
assert(str_contains($wkndDisplay['body']['image_url'], 's=' . $scrWeekend['id']), 'Expected alternate weekend screen in URL');

// 4. Verify PHP GD 2-bit & 4-bit grayscale PNG renderer
if (extension_loaded('gd')) {
    $ogPng = ccrm_trmnl_render_screen_png($pdo, $devAfter, $scrOg, $workTs, 'sk', [
        'systemName' => 'Koperniq',
        'settings' => ['openMinute' => 480, 'closeMinute' => 1080, 'allowWeekends' => false],
        'rooms' => [],
        'reservations' => [],
    ]);
    assert(substr($ogPng, 0, 8) === "\x89PNG\r\n\x1a\n", 'OG PNG signature invalid');
    assert(strlen($ogPng) < 90000, 'OG PNG exceeded 90 KB non-PSRAM limit: ' . strlen($ogPng));
    $ihdr = unpack('Nw/Nh/Cdepth/Ccolor', substr($ogPng, 16, 10));
    assert($ihdr['w'] === 800 && $ihdr['h'] === 480 && $ihdr['depth'] === 2 && $ihdr['color'] === 0, 'Expected 800x480 2-bit grayscale IHDR');

    $pairPng = ccrm_trmnl_render_status_png('trmnl_og', 'Koperniq', 'Ready to Pair', ['Enter code in Koperniq'], $friendlyId);
    assert(substr($pairPng, 0, 8) === "\x89PNG\r\n\x1a\n" && strlen($pairPng) < 90000, 'Pairing PNG invalid');

    $xPng = ccrm_trmnl_render_screen_png($pdo, ['name' => 'Wall X', 'modelKey' => 'trmnl_x'], $scrX, $workTs, 'en', [
        'systemName' => 'Koperniq',
        'settings' => ['openMinute' => 480, 'closeMinute' => 1080, 'allowWeekends' => false],
        'rooms' => [],
        'reservations' => [],
    ]);
    $ihdrX = unpack('Nw/Nh/Cdepth/Ccolor', substr($xPng, 16, 10));
    assert($ihdrX['w'] === 1872 && $ihdrX['h'] === 1404 && $ihdrX['depth'] === 4 && $ihdrX['color'] === 0, 'Expected 1872x1404 4-bit grayscale IHDR');
}

// 5. Unpair & cleanup checks
$unpaired = ccrm_devices_unpair($pdo, $adminScope, $adminUser, $devId);
assert($unpaired['ok'] === true && $unpaired['device']['paired'] === false && $unpaired['device']['macAddress'] === null, 'Unpair failed');

$delScr = ccrm_devices_delete_screen($pdo, $adminScope, $adminUser, $scrOg['id']);
assert($delScr['ok'] === true && $delScr['unassignedCount'] === 2, 'Expected 2 unassigned devices');

$deleted = ccrm_devices_delete($pdo, $adminScope, $adminUser, $devId);
assert($deleted['ok'] === true && ccrm_devices_get($pdo, $devId) === null, 'Delete failed');
$pdo->commit();

echo "ALL_DEVICES_TESTS_PASSED\n";
