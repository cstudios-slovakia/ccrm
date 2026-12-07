<?php
/**
 * Meeting rooms on a REAL MySQL / MariaDB: conflicts, the room lock, server rules, permissions,
 * series and cancelling (the offline rules are scripts/test-meeting-rooms.php).
 * Run:  CCRM_TEST_DSN='mysql:host=127.0.0.1;dbname=ccrm_rooms_test;charset=utf8mb4' \
 *       CCRM_TEST_USER=root CCRM_TEST_PASS=secret php scripts/test-meeting-rooms-db.php
 *       (npm run test:meeting-rooms:db)
 *
 * Without CCRM_TEST_DSN it prints a note and exits 0. It REFUSES to run unless the database has no
 * tables: it installs the schema itself, so point it at a scratch database and drop it afterwards.
 * Roles are custom-named on purpose: the module decides by permission keys, never by role name.
 */
$dsn = getenv('CCRM_TEST_DSN');
if (!$dsn) {
    echo "CCRM_TEST_DSN is not set - skipping the database check (the offline one is npm run test:meeting-rooms).\n";
    exit(0);
}
date_default_timezone_set('Europe/Bratislava');
require_once dirname(__DIR__) . '/public/api/schema.php';
require_once dirname(__DIR__) . '/public/api/read_scope.php';
require_once dirname(__DIR__) . '/public/api/rooms_lib.php';
require_once dirname(__DIR__) . '/public/api/record_delete_rooms_lib.php';

$fails = 0;
$check = function (string $name, bool $ok, $detail = '') use (&$fails): void {
    if (!$ok) $fails++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . ($ok ? '' : "\n       " . (is_string($detail) ? $detail : json_encode($detail, JSON_UNESCAPED_UNICODE))) . "\n";
};
$opts = [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION];
$pdo = new PDO($dsn, getenv('CCRM_TEST_USER') ?: null, getenv('CCRM_TEST_PASS') ?: null, $opts);
if ((int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()")->fetchColumn() > 0) {
    fwrite(STDERR, "Refusing: the database is not empty. Point CCRM_TEST_DSN at a scratch database.\n");
    exit(2);
}
foreach (ccrm_schema_statements() as $sql) {
    try { $pdo->exec($sql); } catch (\Throwable $e) { /* statements for optional features may need data; tables are what matter */ }
}
require_once dirname(__DIR__) . '/public/api/notifications_lib.php';
ccrm_migrate_notifications($pdo);
$check('module tables exist', ccrm_table_exists($pdo, 'rooms') && ccrm_table_exists($pdo, 'room_reservations') && ccrm_table_exists($pdo, 'room_reservation_attendees'));

// Users and custom roles (never the built-in names).
$roles = [
    ['name' => 'Recepcia', 'permissions' => ['rooms' => 'edit', 'rooms.others' => 'edit', 'rooms.manage' => 'edit']],
    ['name' => 'Konzultant', 'permissions' => ['rooms' => 'edit']],
    ['name' => 'Externista', 'permissions' => ['rooms' => 'view']],
];
$pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('ROLES_RBAC', ?)")->execute([json_encode($roles)]);
$users = [
    'u-rec' => ['Rita Recepčná', 'Recepcia'],
    'u-ana' => ['Anna Konzultantka', 'Konzultant'],
    'u-bob' => ['Boris Konzultant', 'Konzultant'],
    'u-ext' => ['Eva Externá', 'Externista'],
];
foreach ($users as $id => [$name, $role]) {
    $pdo->prepare("INSERT INTO `users` (`id`, `name`, `email`, `password_hash`, `role`) VALUES (?, ?, ?, 'x', ?)")->execute([$id, $name, $id . '@example.test', $role]);
}
$session = fn(string $id) => ['id' => $id, 'name' => $users[$id][0], 'email' => $id . '@example.test', 'role' => $users[$id][1]];
$scope = fn(string $id) => ccrm_read_scope($pdo, $session($id));

$check('custom role "Konzultant" may book but not manage others', ccrm_rooms_caps($scope('u-ana'))['book'] && !ccrm_rooms_caps($scope('u-ana'))['manageOthers']);
$check('custom role "Externista" sees but cannot book', ccrm_rooms_caps($scope('u-ext'))['view'] && !ccrm_rooms_caps($scope('u-ext'))['book']);
$check('custom role "Recepcia" manages rooms and others', ccrm_rooms_caps($scope('u-rec'))['manageRooms'] && ccrm_rooms_caps($scope('u-rec'))['manageOthers']);

// Rooms.
$res = ccrm_rooms_save_room($pdo, $scope('u-ana'), $session('u-ana'), ['name' => 'Nope']);
$check('booking role cannot create rooms', !$res['ok'] && $res['status'] === 403);
$big = ccrm_rooms_save_room($pdo, $scope('u-rec'), $session('u-rec'), ['name' => 'Veľká zasadačka', 'capacity' => 12, 'maxMinutes' => 120, 'icon' => 'presentation', 'color' => '#4F46E5']);
$check('room created', $big['ok'] && $big['room']['maxMinutes'] === 120 && $big['room']['color'] === '#4f46e5', $big);
$small = ccrm_rooms_save_room($pdo, $scope('u-rec'), $session('u-rec'), ['name' => 'Malá zasadačka', 'icon' => 'not-an-icon', 'color' => 'red']);
$check('bad icon and colour fall back', $small['ok'] && $small['room']['icon'] === 'presentation' && $small['room']['color'] === '#4f46e5');
$bigId = $big['room']['id'];
$smallId = $small['room']['id'];

// A working day 2..6 days ahead at 11:00, so the test does not depend on today.
$day = ccrm_rooms_add_days(ccrm_rooms_day_start(time()), 2);
while (ccrm_rooms_weekday($day) >= 6) $day = ccrm_rooms_add_days($day, 1);
$at = fn(int $h, int $m = 0, int $plusDays = 0) => ccrm_rooms_at_minute(ccrm_rooms_add_days($day, $plusDays), $h * 60 + $m);
$iso = fn(int $ts) => gmdate('Y-m-d\TH:i:s\Z', $ts);

$a = ccrm_rooms_create($pdo, $scope('u-ana'), $session('u-ana'), ['roomId' => $bigId, 'title' => 'Porada', 'start' => $iso($at(11)), 'end' => $iso($at(12)), 'attendeeIds' => ['u-bob', 'u-ana', 'ghost']]);
$check('booking created', $a['ok'] && count($a['reservations']) === 1, $a);
$check('attendees cleaned (no author, no unknown user)', ($a['reservations'][0]['attendeeIds'] ?? null) === ['u-bob'], $a['reservations'][0] ?? null);
$check('attendee was notified', (int)$pdo->query("SELECT COUNT(*) FROM `notifications` WHERE `user_id` = 'u-bob' AND `kind` = 'room_attendee'")->fetchColumn() === 1);
$aId = $a['reservations'][0]['id'] ?? '';

$c = ccrm_rooms_create($pdo, $scope('u-bob'), $session('u-bob'), ['roomId' => $bigId, 'title' => 'Iná', 'start' => $iso($at(11, 30)), 'end' => $iso($at(12, 30))]);
$check('overlapping booking refused with conflict', !$c['ok'] && $c['status'] === 409 && $c['code'] === 'conflict' && ($c['conflicts'][0]['blockingTitle'] ?? '') === 'Porada', $c);
$check('conflict names who booked it', ($c['conflicts'][0]['blockingUserName'] ?? '') === 'Anna Konzultantka');
$t = ccrm_rooms_create($pdo, $scope('u-bob'), $session('u-bob'), ['roomId' => $bigId, 'title' => 'Hneď potom', 'start' => $iso($at(12)), 'end' => $iso($at(13))]);
$check('touching booking is fine', $t['ok'], $t);
$o = ccrm_rooms_create($pdo, $scope('u-bob'), $session('u-bob'), ['roomId' => $smallId, 'title' => 'Iná miestnosť', 'start' => $iso($at(11)), 'end' => $iso($at(12))]);
$check('same time in another room is fine', $o['ok']);

$long = ccrm_rooms_create($pdo, $scope('u-bob'), $session('u-bob'), ['roomId' => $bigId, 'title' => 'Dlhá', 'start' => $iso($at(14)), 'end' => $iso($at(16, 30))]);
$check('over the room maximum: too_long', !$long['ok'] && $long['code'] === 'too_long' && $long['maxMinutes'] === 120, $long);
$early = ccrm_rooms_create($pdo, $scope('u-bob'), $session('u-bob'), ['roomId' => $bigId, 'title' => 'Skoro', 'start' => $iso($at(7)), 'end' => $iso($at(8))]);
$check('before opening: outside_hours', !$early['ok'] && $early['code'] === 'outside_hours');
$past = ccrm_rooms_create($pdo, $scope('u-bob'), $session('u-bob'), ['roomId' => $bigId, 'title' => 'Včera', 'start' => $iso(time() - 3 * 86400), 'end' => $iso(time() - 3 * 86400 + 1800)]);
$check('in the past refused', !$past['ok'] && in_array($past['code'], ['in_past', 'weekend', 'outside_hours'], true), $past);
$far = ccrm_rooms_create($pdo, $scope('u-bob'), $session('u-bob'), ['roomId' => $bigId, 'title' => 'Ďaleko', 'start' => $iso($at(9, 0, 60)), 'end' => $iso($at(10, 0, 60))]);
$check('beyond look-ahead refused', !$far['ok'] && in_array($far['code'], ['too_far_ahead', 'weekend'], true), $far);
$noTitle = ccrm_rooms_create($pdo, $scope('u-bob'), $session('u-bob'), ['roomId' => $bigId, 'title' => '  ', 'start' => $iso($at(15)), 'end' => $iso($at(16))]);
$check('title required', !$noTitle['ok'] && $noTitle['code'] === 'invalid_input');
$ext = ccrm_rooms_create($pdo, $scope('u-ext'), $session('u-ext'), ['roomId' => $bigId, 'title' => 'Ext', 'start' => $iso($at(15)), 'end' => $iso($at(16))]);
$check('view-only role cannot book', !$ext['ok'] && $ext['status'] === 403);

// Inactive room keeps bookings, refuses new ones.
ccrm_rooms_save_room($pdo, $scope('u-rec'), $session('u-rec'), ['id' => $smallId, 'name' => 'Malá zasadačka', 'active' => false]);
$off = ccrm_rooms_create($pdo, $scope('u-ana'), $session('u-ana'), ['roomId' => $smallId, 'title' => 'X', 'start' => $iso($at(15)), 'end' => $iso($at(16))]);
$check('inactive room refuses new bookings', !$off['ok'] && $off['code'] === 'room_inactive');
$check('inactive room keeps its bookings', (int)$pdo->query("SELECT COUNT(*) FROM `room_reservations` WHERE `room_id` = " . $pdo->quote($smallId))->fetchColumn() === 1);
$check('its booker was told the room was switched off', (int)$pdo->query("SELECT COUNT(*) FROM `notifications` WHERE `user_id` = 'u-bob' AND `kind` = 'room_disabled'")->fetchColumn() === 1);

// The room lock: while one transaction holds it, a second connection cannot book the room.
$pdo2 = new PDO($dsn, getenv('CCRM_TEST_USER') ?: null, getenv('CCRM_TEST_PASS') ?: null, $opts);
$pdo2->exec("SET SESSION innodb_lock_wait_timeout = 1");
$pdo->beginTransaction();
ccrm_rooms_lock_room($pdo, $bigId);
$pdo->prepare("INSERT INTO `room_reservations` (`id`, `room_id`, `title`, `user_id`, `starts_at`, `ends_at`) VALUES ('rr-race', ?, 'Prvý', 'u-ana', ?, ?)")
    ->execute([$bigId, ccrm_rooms_utc_sql($at(15)), ccrm_rooms_utc_sql($at(16))]);
$blocked = false;
try {
    ccrm_rooms_create($pdo2, $scope('u-bob'), $session('u-bob'), ['roomId' => $bigId, 'title' => 'Druhý', 'start' => $iso($at(15)), 'end' => $iso($at(16))]);
} catch (\Throwable $e) {
    $blocked = stripos($e->getMessage(), 'lock wait timeout') !== false;
}
$check('a second booking of the same room waits for the lock', $blocked);
$pdo->commit();
$after = ccrm_rooms_create($pdo2, $scope('u-bob'), $session('u-bob'), ['roomId' => $bigId, 'title' => 'Druhý', 'start' => $iso($at(15)), 'end' => $iso($at(16))]);
$check('after the first commits, the second sees the conflict', !$after['ok'] && $after['code'] === 'conflict', $after);

// Editing: only the author or rooms.others.
$u = ccrm_rooms_update($pdo, $scope('u-bob'), $session('u-bob'), $aId, ['title' => 'Prevzaté']);
$check('someone else without rooms.others cannot edit', !$u['ok'] && $u['status'] === 403);
$u = ccrm_rooms_update($pdo, $scope('u-ana'), $session('u-ana'), $aId, ['start' => $iso($at(12, 30)), 'end' => $iso($at(13, 30))]);
$check('moving onto another booking conflicts', !$u['ok'] && $u['code'] === 'conflict');
$u = ccrm_rooms_update($pdo, $scope('u-ana'), $session('u-ana'), $aId, ['start' => $iso($at(10, 30)), 'end' => $iso($at(12)), 'title' => 'Porada tímu']);
$check('author extends her own booking (ignores itself)', $u['ok'] && $u['reservations'][0]['title'] === 'Porada tímu', $u);
$u = ccrm_rooms_update($pdo, $scope('u-rec'), $session('u-rec'), $aId, ['note' => 'Projektor', 'attendeeIds' => ['u-bob', 'u-ext']]);
$check('rooms.others may edit another person\'s booking', $u['ok'] && $u['reservations'][0]['note'] === 'Projektor');
$check('a newly added attendee is notified', (int)$pdo->query("SELECT COUNT(*) FROM `notifications` WHERE `user_id` = 'u-ext' AND `kind` = 'room_attendee'")->fetchColumn() === 1);

// Series.
$series = ccrm_rooms_create($pdo, $scope('u-ana'), $session('u-ana'), ['roomId' => $bigId, 'title' => 'Týždenná', 'start' => $iso($at(9)), 'end' => $iso($at(10)), 'recurrence' => ['freq' => 'weekly', 'count' => 4]]);
$check('weekly series of 4 created', $series['ok'] && count($series['reservations']) === 4, $series);
$sIds = array_map(fn($r) => $r['id'], $series['reservations'] ?? []);
$check('series position is reported', ($series['reservations'][1]['seriesIndex'] ?? 0) === 2 && ($series['reservations'][1]['seriesCount'] ?? 0) === 4);
$s2 = ccrm_rooms_create($pdo, $scope('u-rec'), $session('u-rec'), ['roomId' => $bigId, 'title' => 'Druhá séria', 'start' => $iso($at(9, 30)), 'end' => $iso($at(10, 30)), 'recurrence' => ['freq' => 'weekly', 'count' => 4]]);
$check('a colliding series lists every collision', !$s2['ok'] && $s2['code'] === 'conflict' && count($s2['conflicts']) === 4 && $s2['total'] === 4, $s2);
$block = ccrm_rooms_create($pdo, $scope('u-bob'), $session('u-bob'), ['roomId' => $bigId, 'title' => 'Blokuje', 'start' => $iso($at(14, 0, 14)), 'end' => $iso($at(15, 0, 14))]);
$check('a single booking in week 3 created', $block['ok'], $block);
$skipIn = ['roomId' => $bigId, 'title' => 'Preskoč', 'start' => $iso($at(14)), 'end' => $iso($at(15)), 'recurrence' => ['freq' => 'weekly', 'count' => 4]];
$s5 = ccrm_rooms_create($pdo, $scope('u-rec'), $session('u-rec'), $skipIn);
$check('a series with one taken week is refused first', !$s5['ok'] && count($s5['conflicts']) === 1 && $s5['total'] === 4, $s5);
$s5 = ccrm_rooms_create($pdo, $scope('u-rec'), $session('u-rec'), $skipIn + ['skipConflicts' => true]);
$check('skipConflicts books the other 3', $s5['ok'] && count($s5['reservations']) === 3 && $s5['skipped'] === 1, $s5);

$up = ccrm_rooms_update($pdo, $scope('u-ana'), $session('u-ana'), $sIds[1], ['title' => 'Týždenná (nová)'], 'following');
$check('edit "this and following" touches 3 of 4', $up['ok'] && count($up['reservations']) === 3, $up);
$first = ccrm_rooms_get_reservation($pdo, $sIds[0]);
$check('the earlier occurrence keeps its title', $first['title'] === 'Týždenná');
$mv = ccrm_rooms_update($pdo, $scope('u-ana'), $session('u-ana'), $sIds[0], ['start' => $iso($at(16, 0)), 'end' => $iso($at(17, 0))], 'all');
$moved = array_unique(array_map(fn($r) => ccrm_rooms_local(strtotime($r['start']))->format('G:i'), $mv['reservations'] ?? []));
$check('moving the whole series keeps each date and changes the time', $mv['ok'] && count($mv['reservations']) === 4 && $moved === ['16:00'], $mv);
$cn = ccrm_delete_room_reservation_for_user($pdo, $session('u-bob'), $sIds[2], 'all');
$check('someone else cannot cancel the series', !$cn['ok'] && $cn['status'] === 403);
$cn = ccrm_delete_room_reservation_for_user($pdo, $session('u-rec'), $sIds[2], 'following');
$check('rooms.others cancels this and following', $cn['ok'] && count($cn['ids']) === 2, $cn);
$check('the author was told it was cancelled', (int)$pdo->query("SELECT COUNT(*) FROM `notifications` WHERE `user_id` = 'u-ana' AND `kind` = 'room_cancelled'")->fetchColumn() === 1);
$check('cancelled rows left tombstones', (int)$pdo->query("SELECT COUNT(*) FROM `deleted_records` WHERE `entity` = 'room_reservations'")->fetchColumn() === 2);

// Deleting a room with future bookings asks first.
$del = ccrm_delete_room_for_user($pdo, $session('u-rec'), $bigId);
$check('room with future bookings: room_has_reservations', !$del['ok'] && $del['code'] === 'room_has_reservations' && $del['count'] > 0, $del);
$del = ccrm_delete_room_for_user($pdo, $session('u-ana'), $bigId, true);
$check('booking role cannot delete a room', !$del['ok'] && $del['status'] === 403);
$del = ccrm_delete_room_for_user($pdo, $session('u-rec'), $bigId, true);
$check('forced delete removes the room and its bookings', $del['ok'] && (int)$pdo->query("SELECT COUNT(*) FROM `room_reservations` WHERE `room_id` = " . $pdo->quote($bigId))->fetchColumn() === 0);

// Reminders.
$pdo->exec("UPDATE `rooms` SET `active` = 1");
$soon = time() + 10 * 60;
$pdo->prepare("INSERT INTO `room_reservations` (`id`, `room_id`, `title`, `user_id`, `starts_at`, `ends_at`) VALUES ('rr-soon', ?, 'Čoskoro', 'u-ana', ?, ?)")
    ->execute([$smallId, ccrm_rooms_utc_sql($soon), ccrm_rooms_utc_sql($soon + 1800)]);
$pdo->exec("INSERT INTO `room_reservation_attendees` VALUES ('rr-soon', 'u-bob')");
$check('reminder sent once', ccrm_rooms_process_reminders($pdo) === 1 && ccrm_rooms_process_reminders($pdo) === 0);
$check('booker and attendee reminded', (int)$pdo->query("SELECT COUNT(*) FROM `notifications` WHERE `kind` = 'room_reminder'")->fetchColumn() === 2);

echo $fails === 0 ? "\nAll meeting-room database checks passed.\n" : "\n{$fails} check(s) failed.\n";
exit($fails === 0 ? 0 : 1);
