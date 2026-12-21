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
    CREATE TABLE project_types (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        deadline_warning_days INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE leads (
        id TEXT PRIMARY KEY,
        name TEXT NULL,
        status TEXT NULL,
        value REAL NULL,
        is_client INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NULL,
        updated_at TEXT NULL
    );
    CREATE TABLE users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL
    );
    CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        project_type_id TEXT NOT NULL,
        name TEXT NULL,
        lead_id TEXT NULL,
        client_id TEXT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        division TEXT NULL,
        completion_deadline TEXT NULL,
        start_date TEXT NULL,
        finished_at TEXT NULL,
        archived INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NULL
    );
    CREATE TABLE project_managers (
        project_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        PRIMARY KEY (project_id, user_id)
    );
    CREATE TABLE project_employees (
        project_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        PRIMARY KEY (project_id, user_id)
    );
    CREATE TABLE employees (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL
    );
    CREATE TABLE employee_vacations (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        days_count REAL NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'approved'
    );
    CREATE TABLE public_holidays (
        country TEXT NOT NULL,
        date TEXT NOT NULL,
        local_name TEXT NOT NULL,
        name_en TEXT NOT NULL
    );
    CREATE TABLE tickets (
        id TEXT PRIMARY KEY,
        ticket_number TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'new',
        priority TEXT NOT NULL DEFAULT 'normal',
        assignee_id TEXT NULL,
        assignee_name TEXT NULL,
        created_at TEXT NULL
    );
    CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'medium',
        deadline TEXT NOT NULL,
        deadline_time TEXT NULL,
        status TEXT NOT NULL DEFAULT 'todo',
        owner TEXT NOT NULL,
        related_project_id TEXT NULL,
        task_kind TEXT NULL,
        archived INTEGER NOT NULL DEFAULT 0,
        completed_at TEXT NULL
    );
    CREATE TABLE task_assignees (
        task_id TEXT NOT NULL,
        user_name TEXT NOT NULL
    );
    CREATE TABLE custom_calendar_events (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        start_time TEXT NULL,
        end_time TEXT NULL,
        owner TEXT NULL,
        deleted_at TEXT NULL
    );
    CREATE TABLE meeting_notes (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        date TEXT NOT NULL,
        lead_name TEXT NULL,
        archived INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE invoices_offers (
        id TEXT PRIMARY KEY,
        document_number TEXT NOT NULL,
        type TEXT NOT NULL,
        client_name TEXT NOT NULL,
        total_price REAL NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'EUR',
        status TEXT NOT NULL DEFAULT 'sent',
        issued_at TEXT NOT NULL,
        due_date TEXT NULL
    );
    CREATE TABLE financial_records (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        amount_planned REAL NOT NULL DEFAULT 0,
        amount_real REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'paid',
        issue_date TEXT NOT NULL,
        paid_date TEXT NULL
    );
    CREATE TABLE agency_workers (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        preferred_name TEXT NULL,
        worker_status TEXT NOT NULL DEFAULT 'rented'
    );
    CREATE TABLE agency_workplaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE agency_shifts (
        id TEXT PRIMARY KEY,
        worker_id TEXT NOT NULL,
        workplace_id TEXT NULL,
        work_date TEXT NOT NULL,
        shift_label TEXT NULL,
        start_time TEXT NULL,
        end_time TEXT NULL,
        status TEXT NOT NULL DEFAULT 'scheduled'
    );
    CREATE TABLE warehouses (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE warehouse_items (
        id TEXT PRIMARY KEY,
        sku TEXT NOT NULL,
        name TEXT NOT NULL,
        unit TEXT NOT NULL DEFAULT 'ks',
        min_stock REAL NOT NULL DEFAULT 0
    );
    CREATE TABLE warehouse_stock (
        warehouse_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 0,
        reserved_quantity REAL NOT NULL DEFAULT 0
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

// Polling 1 minute later with unchanged content must return the EXACT same filename (no unnecessary e-ink flash)
$workDisplayLater = ccrm_trmnl_handle_display($pdo, [
    'id' => 'AA:BB:CC:11:22:33',
    'access-token' => $apiKey,
], 'https://crm.example.com/api/trmnl', $workTs + 60);
assert($workDisplayLater['body']['filename'] === $workDisplay['body']['filename'], 'Unchanged screen must keep identical filename across polls');

$devAfter = ccrm_devices_get($pdo, $devId);
assert($devAfter['batteryVoltage'] === 4.12 && $devAfter['rssi'] === -61 && $devAfter['fwVersion'] === '1.8.3', 'Telemetry not saved');
assert(ccrm_trmnl_device_lang($devAfter) === 'en', 'Default device language should be en');

// Setting device display language to 'sk' persists in config_json and is used by /api/display
$langUpd = ccrm_devices_update($pdo, $adminScope, $adminUser, $devId, ['config' => ['language' => 'sk']]);
assert($langUpd['ok'] === true && ccrm_trmnl_device_lang($langUpd['device']) === 'sk', 'Device language update failed');
$skDisplay = ccrm_trmnl_handle_display($pdo, [
    'id' => 'AA:BB:CC:11:22:33',
    'access-token' => $apiKey,
], 'https://crm.example.com/api/trmnl', $workTs);
assert($skDisplay['status'] === 200, 'Slovak display poll failed');
ccrm_devices_update($pdo, $adminScope, $adminUser, $devId, ['config' => ['language' => 'en']]);

// Weekend display poll (Sat 2026-12-19 12:00 local -> alternate Weekend Screen + 14400s)
$wkndTs = mktime(12, 0, 0, 12, 19, 2026);
$wkndDisplay = ccrm_trmnl_handle_display($pdo, [
    'id' => 'AA:BB:CC:11:22:33',
    'access-token' => $apiKey,
], 'https://crm.example.com/api/trmnl', $wkndTs);
assert($wkndDisplay['body']['refresh_rate'] === 14400, 'Expected weekend refresh_rate=14400');
assert(str_contains($wkndDisplay['body']['image_url'], 's=' . $scrWeekend['id']), 'Expected alternate weekend screen in URL');
assert($wkndDisplay['body']['filename'] !== $workDisplay['body']['filename'], 'Different screen content must produce a new filename');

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

// 5. Project Deadlines backend query, filter resolution & PNG render
$pdo->exec("
    INSERT INTO system_settings (key, value) VALUES ('DIVISIONS', '[\"HQ\",\"Branch\"]');
    INSERT INTO users (id, name) VALUES ('u-ana', 'Ana'), ('u-bob', 'Bob');
    INSERT INTO project_types (id, name, deadline_warning_days) VALUES ('pt-web', 'Website', 5), ('pt-crm', 'CRM', 7);
    INSERT INTO leads (id, name) VALUES ('c1', 'Acme s.r.o.');
    INSERT INTO projects (id, project_type_id, name, client_id, status, division, completion_deadline, start_date, archived, updated_at) VALUES
        ('pr-1', 'pt-web', 'Web Overdue', 'c1', 'active', 'HQ', '2026-12-15', '2026-12-01', 0, '2026-12-17 10:00:00'),
        ('pr-2', 'pt-crm', 'CRM Today', 'c1', 'active', 'Branch', '2026-12-17', '2026-12-05', 0, '2026-12-17 10:00:00'),
        ('pr-3', 'pt-web', 'Web Done', 'c1', 'completed', 'HQ', '2026-12-20', NULL, 0, '2026-12-17 10:00:00');
    INSERT INTO project_managers (project_id, user_id) VALUES ('pr-1', 'u-ana'), ('pr-2', 'u-bob');
    INSERT INTO project_employees (project_id, user_id) VALUES ('pr-1', 'u-bob'), ('pr-2', 'u-ana');
");

$dlData = ccrm_devices_projects_deadlines($pdo, $workTs); // $workTs is 2026-12-17
assert(count($dlData['projects']) === 3, 'Expected 3 projects with deadlines');
assert(in_array('HQ', $dlData['divisions'], true) && in_array('Branch', $dlData['divisions'], true), 'Divisions missing');

$dlAll = ccrm_trmnl_resolve_deadlines(['mode' => 'projects', 'selection' => 'all', 'includeOverdue' => true], $dlData, $workTs);
assert(count($dlAll) === 2 && $dlAll[0]['id'] === 'pr-1' && $dlAll[0]['daysLeft'] === -2 && $dlAll[0]['tone'] === 'overdue', 'Expected pr-1 -2d overdue');
assert($dlAll[1]['id'] === 'pr-2' && $dlAll[1]['daysLeft'] === 0 && $dlAll[1]['tone'] === 'today', 'Expected pr-2 0d today');

$dlFiltered = ccrm_trmnl_resolve_deadlines([
    'mode' => 'projects',
    'selection' => 'filtered',
    'projectTypeIds' => ['pt-web'],
    'divisions' => ['HQ'],
    'managerIds' => ['u-ana'],
    'employeeIds' => ['u-bob'],
    'includeOverdue' => true,
], $dlData, $workTs);
assert(count($dlFiltered) === 1 && $dlFiltered[0]['id'] === 'pr-1', 'Filtered deadlines mismatch');

$dlCustom = ccrm_trmnl_resolve_deadlines([
    'mode' => 'custom',
    'customLabel' => 'Go Live',
    'customDate' => '2026-12-24',
], $dlData, $workTs);
assert(count($dlCustom) === 1 && $dlCustom[0]['daysLeft'] === 7 && $dlCustom[0]['tone'] === 'soon', 'Custom deadline mismatch');

if (extension_loaded('gd')) {
    $dlScreen = [
        'id' => 'scr-dl',
        'modelKey' => 'trmnl_og',
        'layout' => [
            'version' => 1,
            'bar' => ['position' => 'top'],
            'widgets' => [
                ['id' => 'wd1', 'type' => 'project_deadlines', 'row' => 0, 'col' => 0, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => ['mode' => 'custom', 'customLabel' => 'Overdue Hero', 'customDate' => '2026-12-14']],
                ['id' => 'wd2', 'type' => 'project_deadlines', 'row' => 0, 'col' => 1, 'colSpan' => 2, 'rowSpan' => 1, 'settings' => ['mode' => 'projects', 'selection' => 'all', 'includeOverdue' => true, 'showClient' => true]],
            ],
        ],
    ];
    $dlPng = ccrm_trmnl_render_screen_png($pdo, ['name' => 'Deadlines OG', 'modelKey' => 'trmnl_og'], $dlScreen, $workTs, 'sk', null, $dlData);
    assert(substr($dlPng, 0, 8) === "\x89PNG\r\n\x1a\n" && strlen($dlPng) < 90000, 'Deadlines OG PNG invalid or too large');
}

// 5b. Extended 11 widgets data loader, QR encoder & PNG rendering
$pdo->exec("
    INSERT INTO employees (id, name) VALUES ('emp-1', 'Petra K.');
    INSERT INTO employee_vacations (id, employee_id, start_date, end_date, days_count, status) VALUES ('v-1', 'emp-1', '2026-12-16', '2026-12-18', 3, 'approved');
    INSERT INTO public_holidays (country, date, local_name, name_en) VALUES ('SK', '2026-12-24', 'Štedrý deň', 'Christmas Eve');
    INSERT INTO tickets (id, ticket_number, title, status, priority, assignee_name, created_at) VALUES ('tk-1', 'T-10', 'Server down', 'open', 'critical', 'Roli', '2026-12-17 09:00:00');
    INSERT INTO tasks (id, title, priority, deadline, status, owner, related_project_id) VALUES ('ts-1', 'Ship widgets', 'high', '2026-12-16', 'todo', 'Erik', 'pr-1');
    INSERT INTO custom_calendar_events (id, title, start_date, end_date, start_time, end_time, owner) VALUES ('ce-1', 'Sync', '2026-12-17', '2026-12-17', '14:00', '15:00', 'Erik');
    INSERT INTO meeting_notes (id, title, date, lead_name) VALUES ('mn-1', 'Q4 Review', '2026-12-17', 'Acme s.r.o.');
    INSERT INTO invoices_offers (id, document_number, type, client_name, total_price, currency, status, issued_at, due_date) VALUES ('in-1', '2026010', 'invoice', 'Acme s.r.o.', 1500, 'EUR', 'sent', '2026-12-01', '2026-12-10');
    INSERT INTO financial_records (id, type, amount_planned, amount_real, status, issue_date, paid_date) VALUES ('fr-1', 'income', 5000, 5000, 'paid', '2026-12-05', '2026-12-05');
    INSERT INTO agency_workers (id, full_name, worker_status) VALUES ('aw-1', 'Jozef B.', 'rented');
    INSERT INTO agency_workplaces (id, name, active) VALUES ('wp-1', 'Plant A', 1);
    INSERT INTO agency_shifts (id, worker_id, workplace_id, work_date, start_time, end_time, status) VALUES ('as-1', 'aw-1', 'wp-1', '2026-12-17', '06:00', '14:00', 'sick');
    INSERT INTO warehouses (id, name, is_default) VALUES ('wh-1', 'Main', 1);
    INSERT INTO warehouse_items (id, sku, name, unit, min_stock) VALUES ('wi-1', 'SKU-1', 'Cable', 'ks', 10);
    INSERT INTO warehouse_stock (warehouse_id, item_id, quantity, reserved_quantity) VALUES ('wh-1', 'wi-1', 0, 0);
    INSERT INTO leads (id, name, status, value, created_at) VALUES ('ld-1', 'Alpha Lead', 'qualified', 4200, '2026-12-16 10:00:00'), ('ld-2', 'Beta Lead', 'proposal', 8500, '2026-12-17 09:00:00');
");

$qr = ccrm_trmnl_qr_matrix('https://koperniq.example.com');
assert(is_array($qr) && count($qr) >= 21 && count($qr) === count($qr[0]), 'PHP QR matrix invalid');
$wData = ccrm_trmnl_load_widget_data($pdo, [], $workTs);
assert(count($wData['whosOut']['today']) === 1, 'Expected 1 out today');
assert($wData['tickets']['urgentCount'] === 1, 'Expected 1 urgent ticket');
assert(count($wData['tasks']['items']) === 1, 'Expected 1 task');
assert(count($wData['schedule']['events']) === 2, 'Expected 2 schedule events');
assert($wData['invoicing']['overdueCount'] === 1, 'Expected 1 overdue invoice');
assert(count($wData['agency']['shifts']) === 1, 'Expected 1 agency shift');
assert(count($wData['lowStock']['items']) === 1, 'Expected 1 low stock item');
assert(($wData['kpis']['urgent_tickets']['numericValue'] ?? 0) === 1, 'Expected urgent_tickets KPI=1');

if (extension_loaded('gd')) {
    $widgetBatches = [
        [
            ['id' => 'e1', 'type' => 'rooms_overview', 'row' => 0, 'col' => 0, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => []],
            ['id' => 'e2', 'type' => 'whos_out', 'row' => 0, 'col' => 1, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => []],
            ['id' => 'e3', 'type' => 'qr_code', 'row' => 0, 'col' => 2, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => ['qrMode' => 'url', 'url' => 'https://koperniq.example.com']],
        ],
        [
            ['id' => 'e4', 'type' => 'tickets_queue', 'row' => 0, 'col' => 0, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => []],
            ['id' => 'e5', 'type' => 'tasks_summary', 'row' => 0, 'col' => 1, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => []],
            ['id' => 'e6', 'type' => 'today_schedule', 'row' => 0, 'col' => 2, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => []],
        ],
        [
            ['id' => 'e7', 'type' => 'sales_pipeline', 'row' => 0, 'col' => 0, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => ['showStageBars' => true]],
            ['id' => 'e8', 'type' => 'invoicing_pulse', 'row' => 0, 'col' => 1, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => []],
            ['id' => 'e9', 'type' => 'kpi_tile', 'row' => 0, 'col' => 2, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => ['metric' => 'overdue_invoices']],
        ],
        [
            ['id' => 'e10', 'type' => 'agency_shifts', 'row' => 0, 'col' => 0, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => []],
            ['id' => 'e11', 'type' => 'low_stock', 'row' => 0, 'col' => 1, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => []],
        ],
    ];
    foreach ($widgetBatches as $idx => $batch) {
        $bPng = ccrm_trmnl_render_screen_png($pdo, ['name' => "Batch {$idx}", 'modelKey' => 'trmnl_og'], ['id' => "scr-b{$idx}", 'modelKey' => 'trmnl_og', 'layout' => ['version' => 1, 'bar' => ['position' => 'top'], 'widgets' => $batch]], $workTs, 'en', null, null, $wData);
        assert(substr($bPng, 0, 8) === "\x89PNG\r\n\x1a\n" && strlen($bPng) < 90000, "Batch {$idx} OG PNG invalid or >= 90 KB");
    }

    // Verify bundled Inter TTF fonts and UTF-8 diacritics rendering
    $fonts = ccrm_trmnl_fonts();
    assert(!empty($fonts['regular']) && is_readable($fonts['regular']) && str_ends_with($fonts['regular'], 'Inter-Regular.ttf'), 'Expected bundled Inter-Regular.ttf');
    assert(!empty($fonts['bold']) && is_readable($fonts['bold']) && str_ends_with($fonts['bold'], 'Inter-Bold.ttf'), 'Expected bundled Inter-Bold.ttf');
    assert(ccrm_trmnl_str_upper('Voľná · Ebéd idő · Dnešný prehľad') === 'VOĽNÁ · EBÉD IDŐ · DNEŠNÝ PREHĽAD', 'UTF-8 uppercase failed');
    $utf8Rooms = [
        'settings' => ['openMinute' => 480, 'closeMinute' => 1080, 'allowWeekends' => false],
        'rooms' => [
            ['id' => 'r-sk1', 'name' => 'Zasadačka — Štúdio'],
            ['id' => 'r-sk2', 'name' => 'Tárgyaló'],
        ],
        'reservations' => [
            ['roomId' => 'r-sk1', 'title' => 'Ebéd idő', 'start' => date('Y-m-d', $workTs) . ' 11:15:00', 'end' => date('Y-m-d', $workTs) . ' 12:45:00'],
        ],
        'systemName' => 'Cstudios CRM',
    ];
    $utf8Png = ccrm_trmnl_render_screen_png(
        $pdo,
        ['name' => 'Tárgyaló', 'modelKey' => 'trmnl_og'],
        ['id' => 'scr-utf8', 'modelKey' => 'trmnl_og', 'layout' => ['version' => 1, 'bar' => ['position' => 'top'], 'widgets' => [
            ['id' => 'u1', 'type' => 'meeting_room_occupancy', 'row' => 0, 'col' => 0, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => ['roomId' => 'r-sk1']],
            ['id' => 'u2', 'type' => 'meeting_room_occupancy', 'row' => 0, 'col' => 1, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => ['roomId' => 'r-sk2']],
            ['id' => 'u3', 'type' => 'text', 'row' => 0, 'col' => 2, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => ['title' => 'Dnešný prehľad', 'body' => 'Voľná · Ebéd idő · Mimo rezervačných hodín']],
        ]]],
        $workTs,
        'sk',
        $utf8Rooms
    );
    $utf8Ihdr = unpack('Nwidth/Nheight/Cdepth/Ccolor', substr($utf8Png, 16, 10));
    assert(substr($utf8Png, 0, 8) === "\x89PNG\r\n\x1a\n" && $utf8Ihdr['depth'] === 2 && $utf8Ihdr['color'] === 0 && strlen($utf8Png) < 90000, 'UTF-8 OG PNG invalid');

    // Upcoming meeting in occupancy widget must NOT cause pixel churn 1 minute later (no minute countdown)
    $utf8Png1MinLater = ccrm_trmnl_render_screen_png(
        $pdo,
        ['name' => 'Tárgyaló', 'modelKey' => 'trmnl_og'],
        ['id' => 'scr-utf8', 'modelKey' => 'trmnl_og', 'layout' => ['version' => 1, 'bar' => ['position' => 'top'], 'widgets' => [
            ['id' => 'u1', 'type' => 'meeting_room_occupancy', 'row' => 0, 'col' => 0, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => ['roomId' => 'r-sk1']],
            ['id' => 'u2', 'type' => 'meeting_room_occupancy', 'row' => 0, 'col' => 1, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => ['roomId' => 'r-sk2']],
            ['id' => 'u3', 'type' => 'text', 'row' => 0, 'col' => 2, 'colSpan' => 1, 'rowSpan' => 1, 'settings' => ['title' => 'Dnešný prehľad', 'body' => 'Voľná · Ebéd idő · Mimo rezervačných hodín']],
        ]]],
        $workTs + 60,
        'sk',
        $utf8Rooms
    );
    assert(hash('sha256', $utf8Png) === hash('sha256', $utf8Png1MinLater), 'Occupancy PNG with upcoming meeting must stay byte-identical 1 minute later');
}

// 6. Unpair & cleanup checks
$unpaired = ccrm_devices_unpair($pdo, $adminScope, $adminUser, $devId);
assert($unpaired['ok'] === true && $unpaired['device']['paired'] === false && $unpaired['device']['macAddress'] === null, 'Unpair failed');

$delScr = ccrm_devices_delete_screen($pdo, $adminScope, $adminUser, $scrOg['id']);
assert($delScr['ok'] === true && $delScr['unassignedCount'] === 2, 'Expected 2 unassigned devices');

$deleted = ccrm_devices_delete($pdo, $adminScope, $adminUser, $devId);
assert($deleted['ok'] === true && ccrm_devices_get($pdo, $devId) === null, 'Delete failed');
$pdo->commit();

echo "ALL_DEVICES_TESTS_PASSED\n";
