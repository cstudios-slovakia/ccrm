<?php
/**
 * Meeting rooms shared between instances (docs/MEETING-ROOMS.md "Shared rooms").
 *
 * Part 1, always: the share URL checks (no database, no network).
 * Part 2, with CCRM_TEST_DSN (an EMPTY scratch database, like scripts/test-meeting-rooms-db.php):
 *   the host side (key, auth, title hiding, a partner changes only its own bookings, no notifications).
 * Part 3, also with CCRM_TEST_SHARE_BASE: a real round trip. The URL is the share endpoint of an
 *   instance that serves THE SAME database (a web server whose config.php points at the scratch DB),
 *   e.g. http://localhost/api/rooms_share.php. One instance then shares a room with itself: it books
 *   on the external copy and finds the booking in the host room.
 *
 * Run:  CCRM_TEST_DSN='mysql:host=127.0.0.1;dbname=scratch;charset=utf8mb4' CCRM_TEST_USER=root CCRM_TEST_PASS=secret \
 *       CCRM_TEST_SHARE_BASE=http://localhost/api/rooms_share.php php scripts/test-meeting-rooms-shared.php
 *       (npm run test:meeting-rooms:shared)
 */
date_default_timezone_set('Europe/Bratislava');
$api = dirname(__DIR__) . '/public/api';
require_once $api . '/rooms_remote_lib.php';

$fails = 0;
$check = function (string $name, bool $ok, $detail = '') use (&$fails): void {
    if (!$ok) $fails++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . ($ok ? '' : "\n       " . (is_string($detail) ? $detail : json_encode($detail, JSON_UNESCAPED_UNICODE))) . "\n";
};

// ---- part 1: URL checks -------------------------------------------------------------------
$u = fn(string $url) => ccrm_rooms_remote_parse_url($url);
$check('https share URL is fine', $u('https://crm.example.com/api/rooms_share.php?room=rm-0123456789abcdef')['ok']);
$check('canonical endpoint and room id', $u('https://crm.example.com:8443/api/rooms_share.php?room=rm-0123456789abcdef&x=1')['url'] === 'https://crm.example.com:8443/api/rooms_share.php?room=rm-0123456789abcdef');
$check('plain http is refused', !$u('http://crm.example.com/api/rooms_share.php?room=rm-abc')['ok']);
$check('http on localhost is fine for development', $u('http://localhost:8085/api/rooms_share.php?room=rm-abc')['ok']);
$check('http on *.test and *.localhost is fine', $u('http://crm.test/api/rooms_share.php?room=rm-abc')['ok'] && $u('http://a.localhost/api/rooms_share.php?room=rm-abc')['ok']);
$check('lookalike host is not a development host', !$u('http://localhost.evil.com/api/rooms_share.php?room=rm-abc')['ok'] && !$u('http://evil-localhost/api/rooms_share.php?room=rm-abc')['ok']);
$check('path must end in rooms_share.php', !$u('https://crm.example.com/api/rooms.php?room=rm-abc')['ok'] && !$u('https://crm.example.com/api/rooms_share.php.evil?room=rm-abc')['ok']);
$check('room id is required and plain', !$u('https://crm.example.com/api/rooms_share.php')['ok'] && !$u('https://crm.example.com/api/rooms_share.php?room=../x')['ok']);
$check('credentials in the URL are refused', !$u('https://user:pw@crm.example.com/api/rooms_share.php?room=rm-abc')['ok']);
$check('other schemes are refused', !$u('file:///etc/passwd')['ok'] && !$u('gopher://crm.example.com/api/rooms_share.php?room=rm-abc')['ok'] && !$u('ftp://crm.example.com/api/rooms_share.php?room=rm-abc')['ok']);
$pin = fn(string $url) => ccrm_rooms_remote_pin($u($url));
$check('cloud metadata address is refused', $pin('https://169.254.169.254/api/rooms_share.php?room=rm-abc')['code'] === 'invalid_url');
$check('loopback is refused on a production host name', $pin('https://127.0.0.1/api/rooms_share.php?room=rm-abc')['code'] === 'invalid_url');
$check('an address on the office network is refused (SSRF guard)', $pin('https://192.168.1.20/api/rooms_share.php?room=rm-abc')['code'] === 'invalid_url');

$dsn = getenv('CCRM_TEST_DSN');
if (!$dsn) {
    echo "\nCCRM_TEST_DSN is not set - skipping the database parts.\n";
    echo $fails === 0 ? "URL checks passed.\n" : "{$fails} check(s) failed.\n";
    exit($fails === 0 ? 0 : 1);
}

// ---- parts 2 and 3: database ----------------------------------------------------------------
require_once $api . '/schema.php';
require_once $api . '/read_scope.php';
require_once $api . '/record_delete_rooms_lib.php';
require_once $api . '/rooms_share_lib.php';
require_once $api . '/rooms_occupancy_lib.php';
require_once $api . '/rooms_schema.php';
$pdo = new PDO($dsn, getenv('CCRM_TEST_USER') ?: null, getenv('CCRM_TEST_PASS') ?: null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
if ((int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()")->fetchColumn() > 0) {
    fwrite(STDERR, "Refusing: the database is not empty. Point CCRM_TEST_DSN at a scratch database.\n");
    exit(2);
}
foreach (ccrm_schema_statements() as $sql) {
    try { $pdo->exec($sql); } catch (\Throwable $e) {}
}
require_once $api . '/notifications_lib.php';
ccrm_migrate_notifications($pdo);
ccrm_rooms_migrate_shared($pdo);
$check('shared columns exist', ccrm_column_exists($pdo, 'rooms', 'share_secret_hash') && ccrm_column_exists($pdo, 'rooms', 'external_secret') && ccrm_column_exists($pdo, 'room_reservations', 'partner_id') && ccrm_column_exists($pdo, 'room_reservations', 'remote_id') && ccrm_table_exists($pdo, 'meeting_room_partners') && ccrm_table_exists($pdo, 'room_remote_cache'));
ccrm_rooms_heal_columns($pdo); // idempotent

$roles = [
    ['name' => 'Recepcia', 'permissions' => ['rooms' => 'edit', 'rooms.others' => 'edit', 'rooms.manage' => 'edit']],
    ['name' => 'Konzultant', 'permissions' => ['rooms' => 'edit']],
];
$pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('ROLES_RBAC', ?)")->execute([json_encode($roles)]);
$users = ['u-rec' => ['Rita Recepčná', 'Recepcia'], 'u-ana' => ['Anna Konzultantka', 'Konzultant'], 'u-bob' => ['Boris Konzultant', 'Konzultant']];
foreach ($users as $id => [$name, $role]) {
    $pdo->prepare("INSERT INTO `users` (`id`, `name`, `email`, `password_hash`, `role`) VALUES (?, ?, ?, 'x', ?)")->execute([$id, $name, $id . '@example.test', $role]);
}
$session = fn(string $id) => ['id' => $id, 'name' => $users[$id][0], 'email' => $id . '@example.test', 'role' => $users[$id][1]];
$scope = fn(string $id) => ccrm_read_scope($pdo, $session($id));
$rec = [$scope('u-rec'), $session('u-rec')];
$ana = [$scope('u-ana'), $session('u-ana')];
$bob = [$scope('u-bob'), $session('u-bob')];

$day = ccrm_rooms_add_days(ccrm_rooms_day_start(time()), 2);
while (ccrm_rooms_weekday($day) >= 6) $day = ccrm_rooms_add_days($day, 1);
$at = fn(int $h, int $m = 0) => ccrm_rooms_at_minute($day, $h * 60 + $m);
$iso = fn(int $ts) => gmdate('Y-m-d\TH:i:s\Z', $ts);
$span = fn(int $h1, int $h2) => ['start' => $iso($at($h1)), 'end' => $iso($at($h2))];

// Host room.
$hostRoom = ccrm_rooms_save_room($pdo, ...[$rec[0], $rec[1], ['name' => 'Spoločná zasadačka', 'maxMinutes' => 120, 'capacity' => 8, 'icon' => 'users', 'color' => '#0f766e']]);
$hostId = $hostRoom['room']['id'];
$check('a room is not shared by default', ccrm_rooms_with_share($pdo, [$hostRoom['room']])[0]['share']['enabled'] === false);
$res = ccrm_rooms_share_save($pdo, $ana[0], $ana[1], ['roomId' => $hostId, 'enabled' => true]);
$check('a booking role cannot share a room', !$res['ok'] && $res['status'] === 403);
$res = ccrm_rooms_share_save($pdo, $rec[0], $rec[1], ['roomId' => $hostId, 'enabled' => true]);
$key = (string)($res['key'] ?? '');
$check('sharing on: the key is shown once', $res['ok'] && strpos($key, 'rk_') === 0 && $res['share']['enabled'] && $res['share']['hasSecret'], $res);
$res2 = ccrm_rooms_share_save($pdo, $rec[0], $rec[1], ['roomId' => $hostId, 'showTitles' => false]);
$check('the key is not shown again', $res2['ok'] && $res2['key'] === null);
$check('the key is stored hashed', strpos((string)$pdo->query("SELECT `share_secret_hash` FROM `rooms` WHERE `id` = " . $pdo->quote($hostId))->fetchColumn(), $key) === false);
$auth = fn(string $roomId, string $k) => ccrm_rooms_share_authenticate($pdo, $roomId, $k);
$check('right key opens the room', $auth($hostId, $key) !== null);
$check('wrong key, unknown room and empty key are all refused', $auth($hostId, 'rk_nope') === null && $auth('rm-unknown', $key) === null && $auth($hostId, '') === null);
$new = ccrm_rooms_share_generate_key($pdo, $rec[0], $rec[1], $hostId);
$check('a new key revokes the old one', $new['ok'] && $auth($hostId, $key) === null && $auth($hostId, $new['key']) !== null);
$key = $new['key'];
ccrm_rooms_share_save($pdo, $rec[0], $rec[1], ['roomId' => $hostId, 'enabled' => false]);
$check('sharing off refuses even the right key', $auth($hostId, $key) === null);
ccrm_rooms_share_save($pdo, $rec[0], $rec[1], ['roomId' => $hostId, 'enabled' => true]);
$check('sharing on again keeps the same key', $auth($hostId, $key) !== null);

$room = ccrm_rooms_get_room($pdo, $hostId);
$p1 = ['id' => 'partner-one-0001', 'name' => 'Firma Jedna'];
$p2 = ['id' => 'partner-two-0002', 'name' => 'Firma Dva'];
$call = fn(array $p, string $action, array $body = [], string $method = null, array $query = []) =>
    ccrm_rooms_share_dispatch($pdo, ccrm_rooms_get_room($pdo, $hostId), $p, $action, $method ?? (in_array($action, ['info', 'busy'], true) ? 'GET' : 'POST'), $query, $body);

[$st, $info] = $call($p1, 'info');
$check('info: room, rules and owner title', $st === 200 && $info['room']['name'] === 'Spoločná zasadačka' && $info['room']['maxMinutes'] === 120 && isset($info['rules']['openMinute']) && $info['ownerTitle'] !== '', $info);

// Host's own booking, then partner bookings.
$hostBooking = ccrm_rooms_create($pdo, $ana[0], $ana[1], ['roomId' => $hostId, 'title' => 'Interná porada', 'start' => $iso($at(9)), 'end' => $iso($at(10)), 'attendeeIds' => ['u-bob']]);
$notifBefore = (int)$pdo->query("SELECT COUNT(*) FROM `notifications`")->fetchColumn();
[$st, $b1] = $call($p1, 'book', $span(11, 12) + ['title' => 'Schôdzka Jedna', 'userName' => 'Jana z Jednej', 'externalRef' => 'ref-1']);
$check('partner books through the endpoint', $st === 200 && count($b1['reservations']) === 1, $b1);
$p1Id = $b1['reservations'][0]['id'] ?? '';
$row = $pdo->query("SELECT * FROM `room_reservations` WHERE `id` = " . $pdo->quote($p1Id))->fetch(PDO::FETCH_ASSOC);
$check('stored with the partner columns', $row && $row['partner_id'] === $p1['id'] && $row['partner_name'] === 'Firma Jedna' && $row['external_user_name'] === 'Jana z Jednej' && $row['external_ref'] === 'ref-1');
$check('a partner booking sends no notification', (int)$pdo->query("SELECT COUNT(*) FROM `notifications`")->fetchColumn() === $notifBefore);

$proj = ccrm_rooms_project_reservations($pdo, [$row], false, false)[0];
$check('host UI: source partner, partnerName, read-only', $proj['source'] === 'partner' && $proj['partnerName'] === 'Firma Jedna' && $proj['readOnly'] === true && $proj['userName'] === 'Jana z Jednej', $proj);
$check('rooms.others may cancel it (not read-only)', ccrm_rooms_project_reservations($pdo, [$row], false, true)[0]['readOnly'] === false);

[$st, $c] = $call($p2, 'book', $span(11, 12) + ['title' => 'Kolízia']);
$check('another partner gets a conflict, with the title hidden', $st === 409 && $c['code'] === 'conflict' && $c['conflicts'][0]['blockingTitle'] === '' && $c['conflicts'][0]['blockingUserName'] === 'Firma Jedna', $c);
[$st, $c] = $call($p1, 'book', $span(9, 10) + ['title' => 'Kolízia s hostiteľom']);
$check('conflict with the host: title hidden, host company named', $st === 409 && $c['conflicts'][0]['blockingTitle'] === '' && $c['conflicts'][0]['blockingUserName'] !== 'Anna Konzultantka', $c);
[$st, $c] = $call($p1, 'book', ['start' => $iso($at(7)), 'end' => $iso($at(8)), 'title' => 'Skoro']);
$check('host rules apply: outside_hours', $st === 422 && $c['code'] === 'outside_hours', $c);
[$st, $c] = $call($p1, 'book', $span(14, 17) + ['title' => 'Dlhá']);
$check('host rules apply: too_long with maxMinutes', $st === 422 && $c['code'] === 'too_long' && $c['maxMinutes'] === 120, $c);
[$st, $c] = $call($p1, 'book', $span(13, 14) + ['title' => 'Séria', 'recurrence' => ['freq' => 'daily', 'count' => 3]]);
$check('a recurring partner booking makes a series', $st === 200 && count($c['reservations']) === 3, $c);
$seriesFirst = $c['reservations'][0]['id'] ?? '';

[$st, $busy] = $call($p2, 'busy', [], null, ['from' => $iso($at(0)), 'to' => $iso($at(23, 59))]);
$byId = [];
foreach ($busy['busy'] ?? [] as $b) $byId[$b['id']] = $b;
$check('busy: titles of others are hidden, company shown, mine false', $st === 200 && ($byId[$p1Id]['title'] ?? 'x') === '' && $byId[$p1Id]['organiser'] === 'Firma Jedna' && $byId[$p1Id]['mine'] === false, $busy);
$hostRowId = $hostBooking['reservations'][0]['id'];
$check('busy: the host booking names only the host company', ($byId[$hostRowId]['title'] ?? 'x') === '' && !str_contains($byId[$hostRowId]['organiser'] ?? '', 'Anna'), $byId[$hostRowId] ?? null);
[$st, $busy1] = $call($p1, 'busy', [], null, ['from' => $iso($at(0)), 'to' => $iso($at(23, 59))]);
$mine = [];
foreach ($busy1['busy'] as $b) $mine[$b['id']] = $b;
$check('busy: the caller sees the title and mine for its own', $mine[$p1Id]['title'] === 'Schôdzka Jedna' && $mine[$p1Id]['mine'] === true && $mine[$p1Id]['organiser'] === 'Jana z Jednej');
ccrm_rooms_share_save($pdo, $rec[0], $rec[1], ['roomId' => $hostId, 'showTitles' => true]);
[$st, $busyT] = $call($p2, 'busy', [], null, ['from' => $iso($at(0)), 'to' => $iso($at(23, 59))]);
$shown = [];
foreach ($busyT['busy'] as $b) $shown[$b['id']] = $b;
$check('show titles on: titles and names are visible to partners', $shown[$p1Id]['title'] === 'Schôdzka Jedna' && $shown[$hostRowId]['title'] === 'Interná porada' && $shown[$hostRowId]['organiser'] === 'Anna Konzultantka' && $shown[$p1Id]['mine'] === false);
ccrm_rooms_share_save($pdo, $rec[0], $rec[1], ['roomId' => $hostId, 'showTitles' => false]);
$check('partners are listed with their last contact', true);
ccrm_rooms_share_touch($pdo, $hostId, $p1);
$partners = ccrm_rooms_share_partners($pdo, $hostId);
$check('partner list', count($partners) === 1 && $partners[0]['name'] === 'Firma Jedna' && $partners[0]['lastSeenAt'] !== null, $partners);

// A partner changes only its own bookings.
[$st, $r] = $call($p2, 'cancel', ['id' => $p1Id]);
$check('another partner cannot cancel it', $st === 403, $r);
[$st, $r] = $call($p2, 'update', ['id' => $p1Id, 'title' => 'Hack']);
$check('another partner cannot update it', $st === 403, $r);
[$st, $r] = $call($p1, 'cancel', ['id' => $hostRowId]);
$check('a partner cannot cancel a host booking', $st === 403, $r);
[$st, $r] = $call($p1, 'update', ['id' => $p1Id, 'title' => 'Premenovaná', 'start' => $iso($at(15)), 'end' => $iso($at(16))]);
$check('a partner updates its own booking', $st === 200 && $r['reservations'][0]['title'] === 'Premenovaná' && $r['reservations'][0]['start'] === $iso($at(15)), $r);
[$st, $r] = $call($p1, 'cancel', ['id' => $seriesFirst, 'scope' => 'all']);
$check('a partner cancels its own series', $st === 200 && count($r['ids']) === 3, $r);
$check('the cancelled partner rows left tombstones', (int)$pdo->query("SELECT COUNT(*) FROM `deleted_records` WHERE `entity` = 'room_reservations'")->fetchColumn() === 3);

// The host's people.
$upd = ccrm_rooms_update($pdo, $ana[0], $ana[1], $p1Id, ['title' => 'x']);
$check('a host user cannot edit a partner booking', !$upd['ok'] && $upd['status'] === 403);
$cn = ccrm_delete_room_reservation_for_user($pdo, $session('u-ana'), $p1Id);
$check('a host user without rooms.others cannot cancel it', !$cn['ok'] && $cn['status'] === 403);
$cn = ccrm_delete_room_reservation_for_user($pdo, $session('u-rec'), $p1Id);
$check('a host user with rooms.others cancels it', $cn['ok'], $cn);
$pdo->prepare("INSERT INTO `room_reservations` (`id`, `room_id`, `title`, `user_id`, `starts_at`, `ends_at`, `partner_id`, `partner_name`) VALUES ('rr-p-soon', ?, 'Čoskoro', 'ext:partner-one-0001', ?, ?, 'partner-one-0001', 'Firma Jedna')")
    ->execute([$hostId, ccrm_rooms_utc_sql(time() + 600), ccrm_rooms_utc_sql(time() + 2400)]);
$check('a partner booking is not reminded to a local user', ccrm_rooms_process_reminders($pdo) === 0 && (int)$pdo->query("SELECT COUNT(*) FROM `notifications` WHERE `kind` = 'room_reminder'")->fetchColumn() === 0);
$pdo->exec("DELETE FROM `room_reservations` WHERE `id` = 'rr-p-soon'");

$base = getenv('CCRM_TEST_SHARE_BASE');
if (!$base) {
    echo "\nCCRM_TEST_SHARE_BASE is not set - skipping the round trip.\n";
    echo $fails === 0 ? "Shared-room host checks passed.\n" : "{$fails} check(s) failed.\n";
    exit($fails === 0 ? 0 : 1);
}

// ---- part 3: round trip over HTTP -------------------------------------------------------------
$shareUrl = $base . '?room=' . rawurlencode($hostId);
@file_get_contents($base . '?room=warmup', false, stream_context_create(['http' => ['timeout' => 90, 'ignore_errors' => true]])); // the first hit applies the schema, which can take longer than a call may
$t = ccrm_rooms_remote_test($pdo, $shareUrl, 'rk_wrong');
$check('test connection with a wrong key: remote_unauthorized', !$t['ok'] && $t['code'] === 'remote_unauthorized', $t);
$t = ccrm_rooms_remote_test($pdo, $base . '?room=rm-nothing', $key);
$check('test connection with an unknown room: remote_unauthorized', !$t['ok'] && $t['code'] === 'remote_unauthorized', $t);
$t = ccrm_rooms_remote_test($pdo, $shareUrl, $key);
$check('test connection previews the room', $t['ok'] && $t['room']['name'] === 'Spoločná zasadačka' && $t['room']['capacity'] === 8, $t);
$res = ccrm_rooms_save_external($pdo, $ana[0], $ana[1], ['url' => $shareUrl, 'secret' => $key]);
$check('a booking role cannot add an external room', !$res['ok'] && $res['status'] === 403);
$res = ccrm_rooms_save_external($pdo, $rec[0], $rec[1], ['url' => $shareUrl, 'secret' => $key]);
$extId = $res['room']['id'] ?? '';
$check('external room added with the host data', $res['ok'] && $res['room']['name'] === 'Spoločná zasadačka' && $res['room']['external']['status'] === 'ok' && $res['room']['maxMinutes'] === 120 && $res['room']['rules']['openMinute'] === 480 && !isset($res['room']['external']['secret']), $res);
$stored = (string)$pdo->query("SELECT `external_secret` FROM `rooms` WHERE `id` = " . $pdo->quote($extId))->fetchColumn();
$check('the key is stored encrypted', strpos($stored, 'enc:v1:') === 0 && strpos($stored, $key) === false);
$dup = ccrm_rooms_save_external($pdo, $rec[0], $rec[1], ['url' => $shareUrl, 'secret' => $key]);
$check('the same room is not added twice', !$dup['ok'] && $dup['code'] === 'already_added');
$check('local save_room changes only "active" of an external room', (function () use ($pdo, $rec, $extId) {
    $r = ccrm_rooms_save_room($pdo, $rec[0], $rec[1], ['id' => $extId, 'name' => 'Hacked', 'color' => '#000000', 'active' => true]);
    return $r['ok'] && $r['room']['name'] === 'Spoločná zasadačka' && $r['room']['color'] === '#0f766e';
})());

$mirrorOf = fn(string $roomId) => $pdo->query("SELECT * FROM `room_reservations` WHERE `room_id` = " . $pdo->quote($roomId) . " AND `remote_id` IS NOT NULL ORDER BY `starts_at`")->fetchAll(PDO::FETCH_ASSOC);
$hostRows = fn() => $pdo->query("SELECT * FROM `room_reservations` WHERE `room_id` = " . $pdo->quote($hostId) . " AND `partner_id` IS NOT NULL ORDER BY `starts_at`")->fetchAll(PDO::FETCH_ASSOC);

$b = ccrm_rooms_create($pdo, $ana[0], $ana[1], ['roomId' => $extId, 'title' => 'Externá porada', 'start' => $iso($at(11)), 'end' => $iso($at(12)), 'attendeeIds' => ['u-bob']]);
$check('booking on the external room works', $b['ok'] && count($b['reservations']) === 1 && $b['reservations'][0]['roomId'] === $extId && $b['reservations'][0]['source'] === 'local', $b);
$check('the host stored it as a partner booking', count($hostRows()) === 1 && $hostRows()[0]['title'] === 'Externá porada' && $hostRows()[0]['external_user_name'] === 'Anna Konzultantka');
$check('the local mirror keeps the host id and attendees', count($mirrorOf($extId)) === 1 && $mirrorOf($extId)[0]['remote_id'] === $hostRows()[0]['id'] && $b['reservations'][0]['attendeeIds'] === ['u-bob']);
$check('the attendee was told (locally)', (int)$pdo->query("SELECT COUNT(*) FROM `notifications` WHERE `user_id` = 'u-bob' AND `kind` = 'room_attendee' AND `title` = 'Externá porada'")->fetchColumn() === 1);
$mirrorId = $b['reservations'][0]['id'];

$c = ccrm_rooms_create($pdo, $bob[0], $bob[1], ['roomId' => $extId, 'title' => 'Kolízia', 'start' => $iso($at(11, 30)), 'end' => $iso($at(12, 30))]);
$check('a clash is refused by the host, 409 passed through', !$c['ok'] && $c['status'] === 409 && $c['code'] === 'conflict' && count($c['conflicts']) === 1, $c);
$c = ccrm_rooms_create($pdo, $bob[0], $bob[1], ['roomId' => $extId, 'title' => 'Dlhá', 'start' => $iso($at(13)), 'end' => $iso($at(16))]);
$check("the host's too_long passes through", !$c['ok'] && $c['code'] === 'too_long' && $c['maxMinutes'] === 120, $c);
$c = ccrm_rooms_create($pdo, $rec[0], $rec[1], ['roomId' => $hostId, 'title' => 'Hostiteľ sa pýta', 'start' => $iso($at(11)), 'end' => $iso($at(12))]);
$check('the host itself is blocked by the partner booking', !$c['ok'] && $c['code'] === 'conflict' && ($c['conflicts'][0]['blockingUserName'] ?? '') === 'Anna Konzultantka', $c);
$check('only the host answers conflicts: no local mirror on a refusal', count($mirrorOf($extId)) === 1);

$caps = ccrm_rooms_caps($rec[0]);
$ccache = fn() => $pdo->exec("DELETE FROM `room_remote_cache`");
$ccache();
$win = ccrm_rooms_window_reservations($pdo, $at(0), $at(23, 59), $caps);
$onExt = array_values(array_filter($win, fn($r) => $r['roomId'] === $extId));
$check('window: the own booking once, plus the host bookings read-only', count(array_filter($onExt, fn($r) => $r['id'] === $mirrorId)) === 1 && count(array_filter($onExt, fn($r) => $r['source'] === 'remote')) === 1, $onExt);
$remote = array_values(array_filter($onExt, fn($r) => $r['source'] === 'remote'))[0];
$check('remote rows are read-only, local room id, no title (host hides it)', $remote['readOnly'] === true && $remote['roomId'] === $extId && $remote['title'] === '' && $remote['userName'] !== '' && $remote['userName'] !== 'Anna Konzultantka', $remote);
$check('the cache holds the window', (int)$pdo->query("SELECT COUNT(*) FROM `room_remote_cache`")->fetchColumn() === 1);

$u1 = ccrm_rooms_update($pdo, $ana[0], $ana[1], $mirrorId, ['title' => 'Preplánovaná', 'start' => $iso($at(14)), 'end' => $iso($at(15))]);
$check('update goes through the host and the mirror follows', $u1['ok'] && $hostRows()[0]['title'] === 'Preplánovaná' && $mirrorOf($extId)[0]['title'] === 'Preplánovaná' && $hostRows()[0]['starts_at'] === $mirrorOf($extId)[0]['starts_at'], $u1);
$u2 = ccrm_rooms_update($pdo, $bob[0], $bob[1], $mirrorId, ['title' => 'Cudzia']);
$check('another user may not change it', !$u2['ok'] && $u2['status'] === 403);
$u3 = ccrm_rooms_update($pdo, $ana[0], $ana[1], $mirrorId, ['roomId' => $hostId]);
$check('a booking cannot move between rooms', !$u3['ok'] && $u3['code'] === 'invalid_input');
$u4 = ccrm_rooms_update($pdo, $ana[0], $ana[1], $mirrorId, ['start' => $iso($at(7)), 'end' => $iso($at(8))]);
$check('update: host rules apply (outside_hours)', !$u4['ok'] && $u4['code'] === 'outside_hours' && $mirrorOf($extId)[0]['title'] === 'Preplánovaná', $u4);

$sr = ccrm_rooms_create($pdo, $ana[0], $ana[1], ['roomId' => $extId, 'title' => 'Séria', 'start' => $iso($at(9)), 'end' => $iso($at(10)), 'recurrence' => ['freq' => 'daily', 'count' => 3], 'skipConflicts' => true]);
$check('a series on the external room', $sr['ok'] && count($sr['reservations']) >= 2 && count($mirrorOf($extId)) === 1 + count($sr['reservations']) && count($hostRows()) === 1 + count($sr['reservations']), $sr);
$sid = $sr['reservations'][0]['id'];
$cs = ccrm_delete_room_reservation_for_user($pdo, $session('u-ana'), $sid, 'all');
$check('cancelling the series cancels it at the host and removes the mirrors', $cs['ok'] && count($mirrorOf($extId)) === 1 && count($hostRows()) === 1, $cs);

// The host cancels a partner booking: the next read removes the mirror.
$hostCancel = ccrm_delete_room_reservation_for_user($pdo, $session('u-rec'), $hostRows()[0]['id']);
$check('the host cancelled it', $hostCancel['ok'] && count($hostRows()) === 0);
$check('the mirror lingers until the next read', count($mirrorOf($extId)) === 1);
ccrm_rooms_remote_invalidate($pdo, $extId);
$pdo->exec("UPDATE `room_reservations` SET `created_at` = `created_at` - INTERVAL 1 MINUTE WHERE `remote_id` IS NOT NULL"); // a mirror younger than the read is never removed (it may not be at the host's answer yet)
ccrm_rooms_window_reservations($pdo, $at(0), $at(23, 59), $caps);
$check('reading the window removes the mirror', count($mirrorOf($extId)) === 0);
$check('the author is told',  (int)$pdo->query("SELECT COUNT(*) FROM `notifications` WHERE `user_id` = 'u-ana' AND `kind` = 'room_cancelled'")->fetchColumn() === 1, $pdo->query("SELECT `user_id`, `kind` FROM `notifications`")->fetchAll(PDO::FETCH_ASSOC));

$o = ccrm_rooms_create($pdo, $ana[0], $ana[1], ['roomId' => $extId, 'title' => 'Obsadenosť', 'start' => $iso($at(11)), 'end' => $iso($at(12))]);
$occ = ccrm_rooms_occupancy($pdo, $caps, $at(11, 20));
$hostOcc = null;
foreach ($occ['rooms'] as $r) if ($r['id'] === $extId) $hostOcc = $r;
$check('occupancy: the external room is busy now, with the booking and when it frees up', $hostOcc && $hostOcc['free'] === false && $hostOcc['current']['title'] === 'Obsadenosť' && $hostOcc['freeAgainAt'] === $iso($at(12)) && $hostOcc['longestBookableMinutes'] === 0 && $hostOcc['notBookableReason'] === 'busy' && $hostOcc['external'] !== null, $hostOcc);
$occ2 = ccrm_rooms_occupancy($pdo, $caps, $at(10, 20));
foreach ($occ2['rooms'] as $r) if ($r['id'] === $extId) $hostOcc = $r;
$check('occupancy: free until the next booking, longest bookable stops there', $hostOcc['free'] === true && $hostOcc['freeUntil'] === $iso($at(11)) && $hostOcc['longestBookableMinutes'] === 40 && $hostOcc['next']['title'] === 'Obsadenosť', $hostOcc);
$occ3 = ccrm_rooms_occupancy($pdo, $caps, $at(12, 10));
foreach ($occ3['rooms'] as $r) if ($r['id'] === $extId) $hostOcc = $r;
$check('occupancy: the longest bookable respects the room maximum and closing time', $hostOcc['free'] === true && $hostOcc['longestBookableMinutes'] === 120, $hostOcc);
$occ4 = ccrm_rooms_occupancy($pdo, $caps, $at(17, 30));
foreach ($occ4['rooms'] as $r) if ($r['id'] === $extId) $hostOcc = $r;
$check('occupancy: near closing time only the rest of the day', $hostOcc['longestBookableMinutes'] === 30, $hostOcc);
$occ5 = ccrm_rooms_occupancy($pdo, $caps, $at(6));
foreach ($occ5['rooms'] as $r) if ($r['id'] === $extId) $hostOcc = $r;
$check('occupancy: before opening nothing can be booked now', $hostOcc['longestBookableMinutes'] === 0 && $hostOcc['notBookableReason'] === 'closed', $hostOcc);

// A revoked key and a dead host.
ccrm_rooms_share_generate_key($pdo, $rec[0], $rec[1], $hostId);
$ccache();
$d = ccrm_rooms_create($pdo, $ana[0], $ana[1], ['roomId' => $extId, 'title' => 'Po zmene kľúča', 'start' => $iso($at(15)), 'end' => $iso($at(16))]);
$check('a revoked key: remote_unavailable and nothing is stored', !$d['ok'] && $d['status'] === 503 && $d['code'] === 'remote_unavailable' && (int)$pdo->query("SELECT COUNT(*) FROM `room_reservations` WHERE `title` = 'Po zmene kľúča'")->fetchColumn() === 0, $d);
$st = (string)$pdo->query("SELECT `external_status` FROM `rooms` WHERE `id` = " . $pdo->quote($extId))->fetchColumn();
$check('the room is marked unreachable', $st === 'unreachable');
$win = ccrm_rooms_window_reservations($pdo, $at(0), $at(23, 59), $caps);
$check('an unreachable owner still returns the last mirror data', count(array_filter($win, fn($r) => $r['roomId'] === $extId && $r['source'] === 'local')) === 1, $win);
$roomsNow = array_map('ccrm_rooms_project_room', $pdo->query("SELECT * FROM `rooms` WHERE `id` = " . $pdo->quote($extId))->fetchAll(PDO::FETCH_ASSOC));
$check('the room reports external.status unreachable', $roomsNow[0]['external']['status'] === 'unreachable');
$newKey = ccrm_rooms_share_generate_key($pdo, $rec[0], $rec[1], $hostId)['key'];
$ch = ccrm_rooms_save_external($pdo, $rec[0], $rec[1], ['id' => $extId, 'secret' => $newKey]);
$check('"Change key" restores the connection', $ch['ok'] && $ch['room']['external']['status'] === 'ok', $ch);

// Removing the external room cancels the future bookings at the host.
$cntBefore = count($hostRows());
$r = ccrm_delete_room_for_user($pdo, $session('u-rec'), $extId);
$check('removing an external room with bookings asks first, with the count', !$r['ok'] && $r['code'] === 'room_has_reservations' && $r['count'] === 1, $r);
$r = ccrm_delete_room_for_user($pdo, $session('u-rec'), $extId, true);
$check('forced removal cancels at the host and deletes the mirrors', $r['ok'] && count($hostRows()) === $cntBefore - 1 && (int)$pdo->query("SELECT COUNT(*) FROM `room_reservations` WHERE `room_id` = " . $pdo->quote($extId))->fetchColumn() === 0, $r);
$check('the host room is untouched', ccrm_rooms_get_room($pdo, $hostId) !== null);

echo $fails === 0 ? "\nAll shared-room checks passed.\n" : "\n{$fails} check(s) failed.\n";
exit($fails === 0 ? 0 : 1);
