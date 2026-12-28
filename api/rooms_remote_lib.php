<?php
/**
 * Meeting rooms shared between Koperniq instances: the CONSUMER side (docs/MEETING-ROOMS.md,
 * "Shared rooms"). An external room is a `rooms` row with `external_url`; its owner (the host)
 * is the source of truth. This file calls the host's api/rooms_share.php (rooms_share_lib.php is
 * the host side) to read its bookings, to book, change and cancel, and keeps local mirror rows
 * (`room_reservations.remote_id`) of this instance's own bookings so "my bookings", attendees,
 * reminders and the meeting link keep working.
 *
 * Safety: the share URL is checked (https, or http on localhost / *.test / *.localhost; path ends
 * in rooms_share.php; no credentials), no redirect is followed, the host name is resolved once and
 * pinned (loopback / link-local / reserved addresses refused), every call has a few seconds' timeout.
 */

require_once __DIR__ . '/rooms_lib.php';
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/ssrf_guard.php';

if (!defined('CCRM_ROOMS_REMOTE_TTL')) define('CCRM_ROOMS_REMOTE_TTL', 20);

if (!function_exists('ccrm_rooms_remote_parse_url')) {

    function ccrm_rooms_is_dev_host(string $host): bool {
        $h = strtolower(trim($host, '[]'));
        return $h === 'localhost' || substr($h, -5) === '.test' || substr($h, -10) === '.localhost';
    }

    /**
     * A share URL as {ok, endpoint (no query), roomId, dev, host, port, scheme}, or {ok:false, code}.
     * Never contacts the network.
     */
    function ccrm_rooms_remote_parse_url(string $url): array {
        $bad = ['ok' => false, 'code' => 'invalid_url'];
        $url = trim($url);
        if ($url === '' || strlen($url) > 500) return $bad;
        $p = parse_url($url);
        if (!is_array($p) || empty($p['host']) || empty($p['scheme']) || isset($p['user']) || isset($p['pass']) || isset($p['fragment'])) return $bad;
        $scheme = strtolower((string)$p['scheme']);
        $host = strtolower((string)$p['host']);
        $dev = ccrm_rooms_is_dev_host($host);
        if ($scheme !== 'https' && !($scheme === 'http' && $dev)) return $bad;
        $path = (string)($p['path'] ?? '');
        if (!preg_match('#(^|/)rooms_share\.php$#', $path)) return $bad;
        parse_str((string)($p['query'] ?? ''), $q);
        $roomId = trim((string)($q['room'] ?? ''));
        if (!preg_match('/^[A-Za-z0-9_-]{3,50}$/', $roomId)) return $bad;
        $port = isset($p['port']) ? (int)$p['port'] : ($scheme === 'https' ? 443 : 80);
        $defaultPort = $scheme === 'https' ? 443 : 80;
        $endpoint = $scheme . '://' . $host . ($port !== $defaultPort ? ':' . $port : '') . $path;
        return ['ok' => true, 'endpoint' => $endpoint, 'roomId' => $roomId, 'dev' => $dev, 'host' => $host, 'port' => $port, 'scheme' => $scheme,
            'url' => $endpoint . '?room=' . rawurlencode($roomId)];
    }

    /** The address to connect to (pinned), '' for a development host, or an error code. */
    function ccrm_rooms_remote_pin(array $parsed): array {
        if (!empty($parsed['dev'])) return ['ok' => true, 'ip' => ''];
        $url = (string)($parsed['url'] ?? ($parsed['endpoint'] ?? ''));
        try {
            $ssrf = ccrm_ssrf_validate_url($url, [
                'allowedSchemes'  => ['https', 'http'],
                'allowPrivateLan' => false,
                'allowLoopback'   => false,
            ]);
            return ['ok' => true, 'ip' => $ssrf['ips'][0]];
        } catch (\RuntimeException $e) {
            $msg = $e->getMessage();
            if (stripos($msg, 'Unable to resolve host') !== false) {
                return ['ok' => false, 'code' => 'remote_unavailable'];
            }
            return ['ok' => false, 'code' => 'invalid_url'];
        }
    }

    /** Stable id of this instance (the licence instance id when there is one). */
    function ccrm_rooms_instance_id(PDO $pdo): string {
        try {
            require_once __DIR__ . '/license_client.php';
            if (function_exists('ccrm_license_instance_id')) {
                $id = ccrm_license_instance_id($pdo);
                if ($id !== '') return $id;
            }
        } catch (\Throwable $e) {}
        $raw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'ROOMS_INSTANCE_ID' LIMIT 1")->fetchColumn();
        if (is_string($raw) && preg_match('/^[a-f0-9]{32}$/', $raw)) return $raw;
        $pdo->prepare("INSERT IGNORE INTO `system_settings` (`key`, `value`) VALUES ('ROOMS_INSTANCE_ID', ?)")->execute([bin2hex(random_bytes(16))]);
        return (string)$pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'ROOMS_INSTANCE_ID' LIMIT 1")->fetchColumn();
    }

    /** The company's system title, or the product name when it has none. */
    function ccrm_rooms_instance_name(PDO $pdo): string {
        return kprnq_resolve_title(kprnq_system_title_override($pdo));
    }

    /**
     * Run requests in parallel. Each: {url, headers[], body? (array = POST JSON), pin? {host, port, ip}}.
     * Returns the same keys with {ok, http, json, err}. ok = a JSON object came back with success:true.
     */
    function ccrm_rooms_remote_exec(array $reqs): array {
        $out = [];
        if (!function_exists('curl_init')) {
            foreach ($reqs as $k => $_) $out[$k] = ['ok' => false, 'http' => 0, 'json' => null, 'err' => 'curl missing'];
            return $out;
        }
        $mh = curl_multi_init();
        $handles = [];
        foreach ($reqs as $k => $r) {
            $ch = curl_init($r['url']);
            $headers = array_merge(['Accept: application/json'], $r['headers'] ?? []);
            $opts = [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 4,
                CURLOPT_CONNECTTIMEOUT => 3,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                CURLOPT_USERAGENT => 'Koperniq-Rooms/1',
                CURLOPT_MAXFILESIZE => 4 * 1024 * 1024,
            ];
            if (array_key_exists('body', $r) && $r['body'] !== null) {
                $opts[CURLOPT_POST] = true;
                $opts[CURLOPT_POSTFIELDS] = json_encode($r['body'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
                $headers[] = 'Content-Type: application/json';
            }
            if (!empty($r['pin']['ip'])) {
                $opts[CURLOPT_RESOLVE] = [$r['pin']['host'] . ':' . $r['pin']['port'] . ':' . $r['pin']['ip']];
            }
            $opts[CURLOPT_HTTPHEADER] = $headers;
            curl_setopt_array($ch, $opts);
            curl_multi_add_handle($mh, $ch);
            $handles[$k] = $ch;
        }
        $running = 0;
        do {
            $status = curl_multi_exec($mh, $running);
            if ($running > 0) curl_multi_select($mh, 0.2);
        } while ($running > 0 && $status === CURLM_OK);
        foreach ($handles as $k => $ch) {
            $body = curl_multi_getcontent($ch);
            $http = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            $err = curl_error($ch);
            $json = is_string($body) && $body !== '' ? json_decode($body, true) : null;
            $json = is_array($json) ? $json : null;
            $out[$k] = ['ok' => $json !== null && !empty($json['success']) && $http >= 200 && $http < 300, 'http' => $http, 'json' => $json, 'err' => $err];
            curl_multi_remove_handle($mh, $ch);
            curl_close($ch);
        }
        curl_multi_close($mh);
        return $out;
    }

    /** The request for one action on an external room (or a not-yet-saved url + secret). */
    function ccrm_rooms_remote_request(PDO $pdo, string $url, string $secret, string $action, array $query = [], ?array $body = null): array {
        $parsed = ccrm_rooms_remote_parse_url($url);
        if (!$parsed['ok']) return ['error' => 'invalid_url'];
        $pin = ccrm_rooms_remote_pin($parsed);
        if (!$pin['ok']) return ['error' => $pin['code']];
        $q = ['room' => $parsed['roomId'], 'action' => $action] + $query;
        return [
            'url' => $parsed['endpoint'] . '?' . http_build_query($q),
            'headers' => [
                'Authorization: Bearer ' . $secret,
                'X-Koperniq-Instance-Id: ' . ccrm_rooms_instance_id($pdo),
                'X-Koperniq-Instance-Name: ' . preg_replace('/[\r\n]+/', ' ', mb_substr(ccrm_rooms_instance_name($pdo), 0, 150, 'UTF-8')),
            ],
            'body' => $body,
            'pin' => ['host' => trim((string)$parsed['host'], '[]'), 'port' => $parsed['port'], 'ip' => $pin['ip']],
        ];
    }

    function ccrm_rooms_remote_secret(array $room): string {
        return ccrm_decrypt_secret((string)($room['external_secret'] ?? ''));
    }

    /** One call to the host of an external room. {ok, status, json, code}. Updates the room's status. */
    function ccrm_rooms_remote_call(PDO $pdo, array $room, string $action, array $query = [], ?array $body = null): array {
        $req = ccrm_rooms_remote_request($pdo, (string)$room['external_url'], ccrm_rooms_remote_secret($room), $action, $query, $body);
        if (isset($req['error'])) return ['ok' => false, 'status' => 503, 'json' => null, 'code' => 'remote_unavailable'];
        $res = ccrm_rooms_remote_exec([0 => $req])[0];
        $res['status'] = $res['http'];
        $res['code'] = '';
        if (!$res['ok']) {
            $reachable = $res['http'] > 0 && $res['json'] !== null && $res['http'] !== 401 && $res['http'] < 500 && $res['http'] !== 429;
            $res['code'] = $reachable ? (string)($res['json']['code'] ?? 'error') : 'remote_unavailable';
            if (!$reachable) ccrm_rooms_remote_mark($pdo, (string)$room['id'], 'unreachable');
        } else {
            ccrm_rooms_remote_mark($pdo, (string)$room['id'], 'ok');
        }
        return $res;
    }

    function ccrm_rooms_remote_mark(PDO $pdo, string $roomId, string $status): void {
        try {
            if ($status === 'ok') {
                $pdo->prepare("UPDATE `rooms` SET `external_status` = 'ok', `external_synced_at` = ? WHERE `id` = ? AND (`external_status` IS NULL OR `external_status` <> 'ok' OR `external_synced_at` IS NULL OR `external_synced_at` < ?)")
                    ->execute([ccrm_rooms_utc_sql(time()), $roomId, ccrm_rooms_utc_sql(time() - 60)]);
            } else {
                $pdo->prepare("UPDATE `rooms` SET `external_status` = ? WHERE `id` = ? AND (`external_status` IS NULL OR `external_status` <> ?)")->execute([$status, $roomId, $status]);
            }
        } catch (\Throwable $e) {}
    }

    /** A failed call as a lib result: the host's code and body pass through, a dead host is remote_unavailable. */
    function ccrm_rooms_remote_fail(array $call): array {
        $extra = [];
        $status = (int)$call['status'];
        if ($call['code'] === 'remote_unavailable' || $status < 400) {
            return ccrm_rooms_result(false, 503, 'remote_unavailable');
        }
        foreach ((array)($call['json'] ?? []) as $k => $v) {
            if (!in_array($k, ['success', 'code'], true)) $extra[$k] = $v;
        }
        return ccrm_rooms_result(false, $status, (string)$call['code'], $extra);
    }

    function ccrm_rooms_remote_invalidate(PDO $pdo, string $roomId): void {
        try { $pdo->prepare("DELETE FROM `room_remote_cache` WHERE `room_id` = ?")->execute([$roomId]); } catch (\Throwable $e) {}
    }

    /** Copy what the host says about the room (name, icon, colour, seats, length, rules) into the local row. */
    function ccrm_rooms_remote_apply_info(PDO $pdo, array $room, array $json): void {
        $r = is_array($json['room'] ?? null) ? $json['room'] : [];
        if (!$r) return;
        $icon = (string)($r['icon'] ?? 'presentation');
        if (!in_array($icon, ccrm_rooms_icon_keys(), true)) $icon = 'presentation';
        $color = (string)($r['color'] ?? '#4f46e5');
        if (!preg_match('/^#[0-9a-fA-F]{6}$/', $color)) $color = '#4f46e5';
        $rules = ccrm_rooms_normalize_settings($json['rules'] ?? null);
        $name = mb_substr(trim((string)($r['name'] ?? '')), 0, 150, 'UTF-8');
        if ($name === '') return;
        $vals = [
            $name,
            trim((string)($r['description'] ?? '')) ?: null,
            (int)($r['capacity'] ?? 0) > 0 ? (int)$r['capacity'] : null,
            (int)($r['maxMinutes'] ?? 0) > 0 ? (int)$r['maxMinutes'] : null,
            $icon, strtolower($color),
            mb_substr(trim((string)($json['ownerTitle'] ?? '')), 0, 190, 'UTF-8'),
            json_encode($rules),
        ];
        $same = (string)$room['name'] === $vals[0] && ((string)($room['description'] ?? '') ?: null) === $vals[1]
            && (int)($room['capacity'] ?? 0) === (int)$vals[2] && (int)($room['max_minutes'] ?? 0) === (int)$vals[3]
            && (string)$room['icon'] === $vals[4] && strtolower((string)$room['color']) === $vals[5]
            && (string)($room['external_owner_title'] ?? '') === $vals[6] && (string)($room['external_rules_json'] ?? '') === $vals[7];
        if ($same) return;
        $pdo->prepare("UPDATE `rooms` SET `name` = ?, `description` = ?, `capacity` = ?, `max_minutes` = ?, `icon` = ?, `color` = ?, `external_owner_title` = ?, `external_rules_json` = ? WHERE `id` = ?")
            ->execute(array_merge($vals, [(string)$room['id']]));
    }

    function ccrm_rooms_remote_rooms(PDO $pdo): array {
        return $pdo->query("SELECT * FROM `rooms` WHERE `external_url` IS NOT NULL AND `external_url` <> '' ORDER BY `sort_order`, `name`")->fetchAll(PDO::FETCH_ASSOC);
    }

    // -------------------------------------------------------------------------------- window merge

    /** A host busy row as a read-only reservation of the local room. */
    function ccrm_rooms_remote_project_busy(array $room, array $b): array {
        $organiser = trim((string)($b['organiser'] ?? ''));
        $partner = trim((string)($b['partnerName'] ?? ''));
        return [
            'id' => 'rx-' . (string)$b['id'],
            'roomId' => (string)$room['id'],
            'title' => (string)($b['title'] ?? ''),
            'userId' => '',
            'userName' => $organiser !== '' ? $organiser : $partner,
            'start' => (string)$b['start'],
            'end' => (string)$b['end'],
            'note' => '',
            'meetingId' => null,
            'meetingTitle' => null,
            'seriesId' => null,
            'seriesIndex' => null,
            'seriesCount' => null,
            'recurrence' => null,
            'attendeeIds' => [],
            'createdAt' => null,
            'updatedAt' => null,
            'source' => 'remote',
            'partnerName' => $partner !== '' ? $partner : null,
            'readOnly' => true,
        ];
    }

    /**
     * The busy intervals of every active external room in [from, to): from a cache of at most
     * CCRM_ROOMS_REMOTE_TTL seconds, else from the hosts (in parallel). Also refreshes each room's
     * copied data and status, and drops local mirrors the host no longer has (cancelled there).
     *
     * @return array<string, array{rows: array, fresh: bool, ok: bool}> roomId => ...
     */
    function ccrm_rooms_remote_window(PDO $pdo, int $from, int $to, ?string $onlyRoomId = null): array {
        $rooms = array_filter(ccrm_rooms_remote_rooms($pdo), fn($r) => (int)$r['active'] === 1 && ($onlyRoomId === null || $onlyRoomId === (string)$r['id']));
        if (!$rooms) return [];
        $wFrom = intdiv($from, 3600) * 3600;
        $wTo = min((int)(ceil($to / 3600) * 3600), $wFrom + 400 * 86400);
        $key = md5($wFrom . '|' . $wTo);
        $out = [];
        $reqs = [];
        $meta = [];
        $now = time();
        foreach ($rooms as $room) {
            $rid = (string)$room['id'];
            $cached = null;
            try {
                $st = $pdo->prepare("SELECT `payload`, `fetched_at` FROM `room_remote_cache` WHERE `room_id` = ? AND `window_key` = ?");
                $st->execute([$rid, $key]);
                $cached = $st->fetch(PDO::FETCH_ASSOC) ?: null;
            } catch (\Throwable $e) {}
            $cachedTs = $cached ? ccrm_rooms_ts_from_sql((string)$cached['fetched_at']) : null;
            $payload = $cached ? json_decode((string)$cached['payload'], true) : null;
            if ($cached && is_array($payload) && $cachedTs !== null && $now - $cachedTs < CCRM_ROOMS_REMOTE_TTL) {
                $out[$rid] = ['rows' => (array)($payload['busy'] ?? []), 'fresh' => true, 'ok' => true, 'ts' => $cachedTs];
                continue;
            }
            $req = ccrm_rooms_remote_request($pdo, (string)$room['external_url'], ccrm_rooms_remote_secret($room), 'busy',
                ['from' => gmdate('Y-m-d\TH:i:s\Z', $wFrom), 'to' => gmdate('Y-m-d\TH:i:s\Z', $wTo)]);
            $meta[$rid] = ['room' => $room, 'stale' => is_array($payload) ? (array)($payload['busy'] ?? []) : null];
            if (isset($req['error'])) {
                $out[$rid] = ['rows' => $meta[$rid]['stale'] ?? [], 'fresh' => false, 'ok' => false];
                ccrm_rooms_remote_mark($pdo, $rid, 'unreachable');
                unset($meta[$rid]);
                continue;
            }
            $reqs[$rid] = $req;
        }
        if ($reqs) {
            $started = time();
            $results = ccrm_rooms_remote_exec($reqs);
            foreach ($results as $rid => $res) {
                $room = $meta[$rid]['room'];
                if ($res['ok'] && is_array($res['json']['busy'] ?? null)) {
                    $json = $res['json'];
                    try {
                        $pdo->prepare("INSERT INTO `room_remote_cache` (`room_id`, `window_key`, `payload`, `fetched_at`) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE `payload` = VALUES(`payload`), `fetched_at` = VALUES(`fetched_at`)")
                            ->execute([$rid, $key, json_encode(['busy' => $json['busy']]), ccrm_rooms_utc_sql($started)]);
                    } catch (\Throwable $e) {}
                    ccrm_rooms_remote_apply_info($pdo, $room, $json);
                    ccrm_rooms_remote_mark($pdo, $rid, 'ok');
                    $out[$rid] = ['rows' => $json['busy'], 'fresh' => true, 'ok' => true, 'ts' => $started];
                } else {
                    ccrm_rooms_remote_mark($pdo, $rid, 'unreachable');
                    $out[$rid] = ['rows' => $meta[$rid]['stale'] ?? [], 'fresh' => false, 'ok' => false];
                }
            }
        }
        foreach ($out as $rid => $o) {
            if (!empty($o['ok']) && isset($o['ts'])) ccrm_rooms_remote_reconcile($pdo, $rid, $wFrom, $wTo, $o['rows'], (int)$o['ts']);
        }
        return $out;
    }

    /** Mirrors in the window that the host no longer lists as ours were cancelled at the host: remove them here. */
    function ccrm_rooms_remote_reconcile(PDO $pdo, string $roomId, int $from, int $to, array $busy, int $fetchedAt): void {
        try {
            $mine = [];
            foreach ($busy as $b) if (!empty($b['mine'])) $mine[(string)$b['id']] = true;
            $st = $pdo->prepare("SELECT * FROM `room_reservations` WHERE `room_id` = ? AND `remote_id` IS NOT NULL AND `starts_at` < ? AND `ends_at` > ?");
            $st->execute([$roomId, ccrm_rooms_utc_sql($to), ccrm_rooms_utc_sql($from)]);
            $gone = [];
            foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $m) {
                $created = ccrm_rooms_ts_from_sql((string)$m['created_at']) ?? 0;
                if (!isset($mine[(string)$m['remote_id']]) && $created < $fetchedAt - 2) $gone[] = $m;
            }
            foreach ($gone as $m) {
                $pdo->prepare("DELETE FROM `room_reservation_attendees` WHERE `reservation_id` = ?")->execute([(string)$m['id']]);
                $pdo->prepare("DELETE FROM `room_reservations` WHERE `id` = ?")->execute([(string)$m['id']]);
            }
            if ($gone) {
                $room = ccrm_rooms_get_room($pdo, $roomId);
                foreach ($gone as $m) {
                    ccrm_rooms_notify($pdo, [(string)$m['user_id']], [
                        'kind' => 'room_cancelled',
                        'entityId' => (string)$m['id'],
                        'title' => (string)$m['title'],
                        'body' => ccrm_rooms_when_label((string)($room['name'] ?? ''), (int)ccrm_rooms_ts_from_sql((string)$m['starts_at']), (int)ccrm_rooms_ts_from_sql((string)$m['ends_at'])),
                        'url' => '/#rooms/mine',
                        'actorName' => (string)($room['external_owner_title'] ?? ''),
                    ]);
                }
            }
        } catch (\Throwable $e) {
            error_log('[ccrm rooms] reconcile failed: ' . $e->getMessage());
        }
    }

    /**
     * Every reservation in [from, to) as the client reads them: this instance's rows (including
     * its mirrors of bookings on external rooms) plus the host's other bookings, read-only.
     * Call BEFORE loading the room rows: it refreshes external rooms' data and status.
     */
    function ccrm_rooms_window_reservations(PDO $pdo, int $from, int $to, array $caps, ?string $roomId = null, ?string $userId = null): array {
        $remote = $userId === null ? ccrm_rooms_remote_window($pdo, $from, $to, $roomId) : [];
        $rows = ccrm_rooms_fetch_window($pdo, $from, $to, $roomId, $userId);
        $projected = ccrm_rooms_project_reservations($pdo, $rows, $caps['seeMeetings'], $caps['manageOthers']);
        if (!$remote) return $projected;
        $mirrors = [];
        foreach ($rows as $r) if (!empty($r['remote_id'])) $mirrors[(string)$r['room_id'] . '|' . (string)$r['remote_id']] = true;
        $roomsById = [];
        foreach (ccrm_rooms_remote_rooms($pdo) as $r) $roomsById[(string)$r['id']] = $r;
        foreach ($remote as $rid => $o) {
            foreach ($o['rows'] as $b) {
                if (!is_array($b) || empty($b['id']) || empty($b['start']) || empty($b['end'])) continue;
                $s = ccrm_rooms_parse_instant($b['start']);
                $e = ccrm_rooms_parse_instant($b['end']);
                if ($s === null || $e === null || $s >= $to || $e <= $from) continue;
                if (!empty($b['mine']) && isset($mirrors[$rid . '|' . $b['id']])) continue; // the local mirror stands for it
                $projected[] = ccrm_rooms_remote_project_busy($roomsById[$rid], $b);
            }
        }
        usort($projected, fn($a, $b) => strcmp((string)$a['start'], (string)$b['start']) ?: strcmp((string)$a['id'], (string)$b['id']));
        return $projected;
    }

    // -------------------------------------------------------------------------------- settings

    /** Preview a share URL + key without saving: {ok, room, ownerTitle, rules} or a failure result. */
    function ccrm_rooms_remote_test(PDO $pdo, string $url, string $secret): array {
        $req = ccrm_rooms_remote_request($pdo, $url, $secret, 'info');
        if (isset($req['error'])) return ccrm_rooms_result(false, $req['error'] === 'invalid_url' ? 422 : 503, $req['error']);
        $res = ccrm_rooms_remote_exec([0 => $req])[0];
        $res['status'] = $res['http'];
        if (!$res['ok'] || !is_array($res['json']['room'] ?? null)) {
            if ($res['http'] === 401) return ccrm_rooms_result(false, 422, 'remote_unauthorized');
            return ccrm_rooms_result(false, 503, 'remote_unavailable');
        }
        $j = $res['json'];
        $preview = ccrm_rooms_project_room([
            'id' => '', 'name' => (string)($j['room']['name'] ?? ''), 'description' => $j['room']['description'] ?? '',
            'capacity' => $j['room']['capacity'] ?? null, 'max_minutes' => $j['room']['maxMinutes'] ?? null,
            'icon' => $j['room']['icon'] ?? 'presentation', 'color' => $j['room']['color'] ?? '#4f46e5', 'active' => 1, 'sort_order' => 0,
        ]);
        return ccrm_rooms_result(true, 200, '', ['room' => $preview, 'ownerTitle' => (string)($j['ownerTitle'] ?? ''), 'rules' => ccrm_rooms_normalize_settings($j['rules'] ?? null), '_json' => $j, '_url' => ccrm_rooms_remote_parse_url($url)['url']]);
    }

    /**
     * Add an external room, or change one: `active` and (with `secret`) a new key. Needs rooms.manage.
     * Input: id? url? secret? active?
     */
    function ccrm_rooms_save_external(PDO $pdo, array $scope, array $user, array $input): array {
        if (!ccrm_rooms_caps($scope)['manageRooms']) return ccrm_rooms_result(false, 403, 'forbidden');
        $id = trim((string)($input['id'] ?? ''));
        $secret = trim((string)($input['secret'] ?? ''));
        $active = array_key_exists('active', $input) ? (!empty($input['active']) ? 1 : 0) : 1;
        if ($id !== '') {
            $room = ccrm_rooms_get_room($pdo, $id);
            if (!$room || empty($room['external_url'])) return ccrm_rooms_result(false, 404, 'not_found');
            if ($secret !== '') {
                $t = ccrm_rooms_remote_test($pdo, (string)$room['external_url'], $secret);
                if (!$t['ok']) return $t;
                $pdo->prepare("UPDATE `rooms` SET `external_secret` = ? WHERE `id` = ?")->execute([ccrm_encrypt_secret($secret), $id]);
                $room['external_secret'] = ccrm_encrypt_secret($secret);
                ccrm_rooms_remote_apply_info($pdo, $room, $t['_json']);
                ccrm_rooms_remote_mark($pdo, $id, 'ok');
                ccrm_rooms_remote_invalidate($pdo, $id);
                ccrm_audit_log($pdo, $user, 'rooms.external_key_change', "External room {$id}");
            }
            if (array_key_exists('active', $input)) {
                $res = ccrm_rooms_save_room($pdo, $scope, $user, ['id' => $id, 'name' => (string)$room['name'], 'active' => $active]);
                if (!$res['ok']) return $res;
            }
            return ccrm_rooms_result(true, 200, '', ['room' => ccrm_rooms_project_room(ccrm_rooms_get_room($pdo, $id))]);
        }
        $url = trim((string)($input['url'] ?? ''));
        if ($url === '' || $secret === '') return ccrm_rooms_result(false, 422, 'invalid_input', ['message' => 'url and secret are required.']);
        $t = ccrm_rooms_remote_test($pdo, $url, $secret);
        if (!$t['ok']) return $t;
        $canonical = (string)$t['_url'];
        $dup = $pdo->prepare("SELECT `id` FROM `rooms` WHERE `external_url` = ? LIMIT 1");
        $dup->execute([$canonical]);
        if ($dup->fetchColumn() !== false) return ccrm_rooms_result(false, 409, 'already_added');
        $id = ccrm_rooms_uid('rm');
        $sort = (int)$pdo->query("SELECT COALESCE(MAX(`sort_order`), -1) + 1 FROM `rooms`")->fetchColumn();
        $r = $t['room'];
        $pdo->prepare("INSERT INTO `rooms` (`id`, `name`, `description`, `capacity`, `max_minutes`, `icon`, `color`, `active`, `sort_order`, `created_by`, `external_url`, `external_secret`, `external_owner_title`, `external_status`, `external_synced_at`, `external_rules_json`)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ok', ?, ?)")
            ->execute([$id, $r['name'], $r['description'] !== '' ? $r['description'] : null, $r['capacity'], $r['maxMinutes'], $r['icon'], $r['color'], $active, $sort,
                (string)($user['id'] ?? ''), $canonical, ccrm_encrypt_secret($secret), $t['ownerTitle'], ccrm_rooms_utc_sql(time()), json_encode($t['rules'])]);
        ccrm_audit_log($pdo, $user, 'rooms.external_add', "External room {$id} \"" . $r['name'] . "\" of " . $t['ownerTitle']);
        return ccrm_rooms_result(true, 200, '', ['room' => ccrm_rooms_project_room(ccrm_rooms_get_room($pdo, $id))]);
    }

    // -------------------------------------------------------------------------------- bookings

    function ccrm_rooms_remote_iso(int $ts): string {
        return gmdate('Y-m-d\TH:i:s\Z', $ts);
    }

    /** Book at the host first; only then write the local mirrors. */
    function ccrm_rooms_remote_create(PDO $pdo, array $scope, array $user, array $room, array $input): array {
        $caps = ccrm_rooms_caps($scope);
        if (!$caps['book']) return ccrm_rooms_result(false, 403, 'forbidden');
        if (!ccrm_rooms_is_module_enabled($pdo)) return ccrm_rooms_result(false, 403, 'module_disabled');
        $userId = (string)($user['id'] ?? '');
        if ($userId === '') return ccrm_rooms_result(false, 403, 'forbidden');
        $title = mb_substr(trim((string)($input['title'] ?? '')), 0, 255, 'UTF-8');
        $start = ccrm_rooms_parse_instant($input['start'] ?? null);
        $end = ccrm_rooms_parse_instant($input['end'] ?? null);
        if ($title === '' || $start === null || $end === null) {
            return ccrm_rooms_result(false, 422, 'invalid_input', ['message' => 'title, roomId, start and end are required.']);
        }
        if ((int)$room['active'] !== 1) return ccrm_rooms_result(false, 422, 'room_inactive');
        $rule = ccrm_rooms_normalize_rule($input['recurrence'] ?? null);
        $note = trim((string)($input['note'] ?? ''));
        $meetingId = ccrm_rooms_clean_meeting($pdo, $input['meetingId'] ?? null);
        $attendees = ccrm_rooms_clean_attendees($pdo, $input['attendeeIds'] ?? [], $userId);
        $ref = ccrm_rooms_uid('rrs');

        $call = ccrm_rooms_remote_call($pdo, $room, 'book', [], [
            'title' => $title, 'start' => ccrm_rooms_remote_iso($start), 'end' => ccrm_rooms_remote_iso($end),
            'note' => $note, 'recurrence' => $rule, 'skipConflicts' => !empty($input['skipConflicts']),
            'userName' => (string)($user['name'] ?? $user['email'] ?? ''), 'externalRef' => $ref,
        ]);
        if (!$call['ok']) return ccrm_rooms_remote_fail($call);
        $hostRows = array_values(array_filter((array)($call['json']['reservations'] ?? []), fn($r) => is_array($r) && !empty($r['id'])));
        if (!$hostRows) return ccrm_rooms_result(false, 503, 'remote_unavailable');
        ccrm_rooms_remote_invalidate($pdo, (string)$room['id']);

        $ids = [];
        $nowSql = ccrm_rooms_utc_sql(time());
        $seriesId = count($hostRows) > 1 || $rule ? $ref : null;
        try {
            $pdo->beginTransaction();
            $ins = $pdo->prepare(
                "INSERT INTO `room_reservations` (`id`, `room_id`, `title`, `user_id`, `starts_at`, `ends_at`, `note`, `meeting_id`, `series_id`, `recurrence_json`, `created_at`, `updated_at`, `remote_id`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            );
            foreach ($hostRows as $h) {
                $s = ccrm_rooms_parse_instant($h['start'] ?? null);
                $e = ccrm_rooms_parse_instant($h['end'] ?? null);
                if ($s === null || $e === null) continue;
                $id = ccrm_rooms_uid('rr');
                $ins->execute([$id, (string)$room['id'], $title, $userId, ccrm_rooms_utc_sql($s), ccrm_rooms_utc_sql($e), $note !== '' ? $note : null,
                    $meetingId, $seriesId, $rule ? json_encode($rule) : null, $nowSql, $nowSql, (string)$h['id']]);
                ccrm_rooms_set_attendees($pdo, $id, $attendees);
                $ids[] = $id;
            }
            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            foreach ($hostRows as $h) ccrm_rooms_remote_call($pdo, $room, 'cancel', [], ['id' => (string)$h['id'], 'scope' => 'one']); // do not leave a booking nobody can see
            throw $e;
        }
        $rows = [];
        foreach ($ids as $id) { $r = ccrm_rooms_get_reservation($pdo, $id); if ($r) $rows[] = $r; }
        if ($attendees && $ids) {
            $first = ccrm_rooms_parse_instant($hostRows[0]['start'] ?? null) ?? $start;
            $firstEnd = ccrm_rooms_parse_instant($hostRows[0]['end'] ?? null) ?? $end;
            ccrm_rooms_notify($pdo, $attendees, [
                'kind' => 'room_attendee', 'entityId' => $ids[0], 'title' => $title,
                'body' => ccrm_rooms_when_label((string)$room['name'], $first, $firstEnd) . (count($ids) > 1 ? ' (+' . (count($ids) - 1) . ')' : ''),
                'url' => '/#rooms/r/' . rawurlencode($ids[0]), 'actorName' => (string)($user['name'] ?? ''),
            ], $userId);
        }
        ccrm_audit_log($pdo, $user, 'rooms.reservation_create', count($ids) . " reservation(s) of external room {$room['id']}: \"{$title}\"");
        return ccrm_rooms_result(true, 200, '', [
            'reservations' => ccrm_rooms_project_reservations($pdo, $rows, $caps['seeMeetings'], $caps['manageOthers']),
            'skipped' => (int)($call['json']['skipped'] ?? 0),
        ]);
    }

    /** Change a mirrored booking at the host, then in the mirrors. $row is the mirror the user picked. */
    function ccrm_rooms_remote_update(PDO $pdo, array $scope, array $user, array $row, array $input, string $scopeName): array {
        $caps = ccrm_rooms_caps($scope);
        $userId = (string)($user['id'] ?? '');
        if (!in_array($scopeName, ['one', 'following', 'all'], true)) $scopeName = 'one';
        if (!ccrm_rooms_may_change($caps, $row, $userId)) return ccrm_rooms_result(false, 403, 'forbidden');
        $room = ccrm_rooms_get_room($pdo, (string)$row['room_id']);
        if (!$room || empty($room['external_url'])) return ccrm_rooms_result(false, 404, 'not_found');
        if (array_key_exists('roomId', $input) && trim((string)$input['roomId']) !== (string)$row['room_id']) {
            return ccrm_rooms_result(false, 422, 'invalid_input', ['message' => 'A booking cannot be moved to another room.']);
        }
        $body = ['id' => (string)$row['remote_id'], 'scope' => $scopeName];
        foreach (['title', 'note'] as $k) if (array_key_exists($k, $input)) $body[$k] = (string)$input[$k];
        foreach (['start', 'end'] as $k) {
            if (!array_key_exists($k, $input)) continue;
            $ts = ccrm_rooms_parse_instant($input[$k]);
            if ($ts === null) return ccrm_rooms_result(false, 422, 'invalid_input');
            $body[$k] = ccrm_rooms_remote_iso($ts);
        }
        if (array_key_exists('title', $body) && trim($body['title']) === '') return ccrm_rooms_result(false, 422, 'invalid_input', ['message' => 'title is required.']);
        $hostFields = count($body) > 2;

        $hostRows = [];
        if ($hostFields) {
            $call = ccrm_rooms_remote_call($pdo, $room, 'update', [], $body);
            if (!$call['ok']) return ccrm_rooms_remote_fail($call);
            ccrm_rooms_remote_invalidate($pdo, (string)$room['id']);
            foreach ((array)($call['json']['reservations'] ?? []) as $h) if (is_array($h) && !empty($h['id'])) $hostRows[(string)$h['id']] = $h;
        }
        $targets = ccrm_rooms_scope_rows($pdo, $row, $scopeName);
        $meetingGiven = array_key_exists('meetingId', $input);
        $meetingId = $meetingGiven ? ccrm_rooms_clean_meeting($pdo, $input['meetingId']) : null;
        $newAttendees = array_key_exists('attendeeIds', $input) ? ccrm_rooms_clean_attendees($pdo, $input['attendeeIds'], (string)$row['user_id']) : null;
        $oldAttendees = ccrm_rooms_load_attendees($pdo, [(string)$row['id']])[(string)$row['id']] ?? [];
        $nowSql = ccrm_rooms_utc_sql(time());
        $touched = [];
        $pdo->beginTransaction();
        try {
            foreach ($targets as $t) {
                $h = $hostRows[(string)$t['remote_id']] ?? null;
                if ($hostFields && !$h) continue; // the host did not touch this occurrence
                $sets = ['`updated_at` = ?'];
                $vals = [$nowSql];
                if ($h) {
                    $s = ccrm_rooms_parse_instant($h['start'] ?? null);
                    $e = ccrm_rooms_parse_instant($h['end'] ?? null);
                    if ($s !== null && $e !== null) {
                        $moved = ccrm_rooms_utc_sql($s) !== (string)$t['starts_at'];
                        array_push($sets, '`starts_at` = ?', '`ends_at` = ?', '`title` = ?', '`note` = ?');
                        array_push($vals, ccrm_rooms_utc_sql($s), ccrm_rooms_utc_sql($e), (string)($h['title'] ?? $t['title']), trim((string)($h['note'] ?? '')) !== '' ? trim((string)$h['note']) : null);
                        if ($moved) $sets[] = '`reminded_at` = NULL';
                    }
                }
                if ($meetingGiven) { $sets[] = '`meeting_id` = ?'; $vals[] = $meetingId; }
                $vals[] = (string)$t['id'];
                $pdo->prepare("UPDATE `room_reservations` SET " . implode(', ', $sets) . " WHERE `id` = ?")->execute($vals);
                if ($newAttendees !== null) ccrm_rooms_set_attendees($pdo, (string)$t['id'], $newAttendees);
                $touched[] = (string)$t['id'];
            }
            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
        $rows = [];
        foreach ($touched as $rid) { $r = ccrm_rooms_get_reservation($pdo, $rid); if ($r) $rows[] = $r; }
        if ($newAttendees !== null && $rows) {
            $added = array_values(array_diff($newAttendees, $oldAttendees));
            if ($added) {
                ccrm_rooms_notify($pdo, $added, [
                    'kind' => 'room_attendee', 'entityId' => (string)$row['id'], 'title' => (string)$rows[0]['title'],
                    'body' => ccrm_rooms_when_label((string)$room['name'], (int)ccrm_rooms_ts_from_sql((string)$rows[0]['starts_at']), (int)ccrm_rooms_ts_from_sql((string)$rows[0]['ends_at'])),
                    'url' => '/#rooms/r/' . rawurlencode((string)$row['id']), 'actorName' => (string)($user['name'] ?? ''),
                ], $userId);
            }
        }
        ccrm_audit_log($pdo, $user, 'rooms.reservation_update', count($touched) . " reservation(s) ({$scopeName}) of external room from {$row['id']}");
        return ccrm_rooms_result(true, 200, '', ['reservations' => ccrm_rooms_project_reservations($pdo, $rows, $caps['seeMeetings'], $caps['manageOthers'])]);
    }

    /** Cancel a mirrored booking at the host. A booking the host no longer has counts as cancelled. */
    function ccrm_rooms_remote_cancel(PDO $pdo, array $row, string $scopeName): array {
        $room = ccrm_rooms_get_room($pdo, (string)$row['room_id']);
        if (!$room || empty($room['external_url'])) return ['ok' => true, 'status' => 200, 'code' => ''];
        $call = ccrm_rooms_remote_call($pdo, $room, 'cancel', [], ['id' => (string)$row['remote_id'], 'scope' => $scopeName]);
        ccrm_rooms_remote_invalidate($pdo, (string)$room['id']);
        if ($call['ok'] || ($call['status'] === 404 && $call['code'] === 'not_found')) return ['ok' => true, 'status' => 200, 'code' => ''];
        $f = ccrm_rooms_remote_fail($call);
        return ['ok' => false, 'status' => $f['status'], 'code' => $f['code']];
    }

    /** Removing an external room: cancel this instance's future bookings at the host, best effort. */
    function ccrm_rooms_remote_cancel_all(PDO $pdo, array $room): int {
        $st = $pdo->prepare("SELECT `remote_id` FROM `room_reservations` WHERE `room_id` = ? AND `remote_id` IS NOT NULL AND `ends_at` > ? LIMIT 200");
        $st->execute([(string)$room['id'], ccrm_rooms_utc_sql(time())]);
        $n = 0;
        foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $remoteId) {
            $c = ccrm_rooms_remote_call($pdo, $room, 'cancel', [], ['id' => (string)$remoteId, 'scope' => 'one']);
            if ($c['ok']) $n++;
            elseif ($c['code'] === 'remote_unavailable') break; // the host is away; the rest would time out one by one
        }
        return $n;
    }
}
