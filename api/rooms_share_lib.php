<?php
/**
 * Meeting rooms shared between Koperniq instances: the HOST side (docs/MEETING-ROOMS.md,
 * "Shared rooms"). The instance that owns a room is the source of truth. It can switch sharing on
 * per room; a partner instance then calls api/rooms_share.php with the share key and books in the
 * same schedule. Partner bookings live in `room_reservations` (partner_id, partner_name,
 * external_user_name, external_ref) and block time like any booking.
 *
 * This file: the sharing settings (rooms.manage) and the dispatcher behind api/rooms_share.php.
 * The booking rules themselves are the ones in rooms_lib.php, called with a $partner.
 */

require_once __DIR__ . '/rooms_lib.php';
require_once __DIR__ . '/record_delete_rooms_lib.php';
require_once __DIR__ . '/rooms_remote_lib.php';

if (!function_exists('ccrm_rooms_share_url')) {

    /** The URL a partner is given (the key travels separately). */
    function ccrm_rooms_share_url(string $roomId): string {
        $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
        $host = preg_replace('/[^A-Za-z0-9.:\[\]-]/', '', (string)($_SERVER['HTTP_HOST'] ?? 'localhost'));
        return ($https ? 'https' : 'http') . '://' . $host . '/api/rooms_share.php?room=' . rawurlencode($roomId);
    }

    function ccrm_rooms_share_partners(PDO $pdo, string $roomId): array {
        $st = $pdo->prepare("SELECT `partner_id`, `partner_name`, `last_seen_at` FROM `meeting_room_partners` WHERE `room_id` = ? ORDER BY `last_seen_at` DESC");
        $st->execute([$roomId]);
        return array_map(fn($p) => [
            'id' => (string)$p['partner_id'],
            'name' => (string)$p['partner_name'],
            'lastSeenAt' => ccrm_rooms_iso((string)($p['last_seen_at'] ?? '')),
        ], $st->fetchAll(PDO::FETCH_ASSOC));
    }

    /** RoomShare of a room this instance owns. */
    function ccrm_rooms_share_state(PDO $pdo, array $row): array {
        return [
            'enabled' => (int)($row['share_enabled'] ?? 0) === 1,
            'url' => ccrm_rooms_share_url((string)$row['id']),
            'showTitles' => (int)($row['share_show_titles'] ?? 0) === 1,
            'hasSecret' => (string)($row['share_secret_hash'] ?? '') !== '',
            'partners' => ccrm_rooms_share_partners($pdo, (string)$row['id']),
        ];
    }

    /** Add `share` to the projected rooms this instance owns (only for people who manage rooms). */
    function ccrm_rooms_with_share(PDO $pdo, array $projected): array {
        if (!$projected) return $projected;
        $ids = array_map(fn($r) => (string)$r['id'], $projected);
        $in = implode(',', array_fill(0, count($ids), '?'));
        $st = $pdo->prepare("SELECT * FROM `rooms` WHERE `id` IN ({$in})");
        $st->execute($ids);
        $rows = [];
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) $rows[(string)$r['id']] = $r;
        foreach ($projected as &$p) {
            $row = $rows[(string)$p['id']] ?? null;
            $p['share'] = $row && empty($row['external_url']) ? ccrm_rooms_share_state($pdo, $row) : null;
        }
        unset($p);
        return $projected;
    }

    function ccrm_rooms_share_new_key(): string {
        return 'rk_' . bin2hex(random_bytes(24));
    }

    /**
     * Switch sharing on or off and the title switch. Turning it on for the first time makes the key,
     * returned once as `key`. Local rooms only. Needs rooms.manage.
     */
    function ccrm_rooms_share_save(PDO $pdo, array $scope, array $user, array $input): array {
        if (!ccrm_rooms_caps($scope)['manageRooms']) return ccrm_rooms_result(false, 403, 'forbidden');
        $room = ccrm_rooms_get_room($pdo, trim((string)($input['roomId'] ?? '')));
        if (!$room || !empty($room['external_url'])) return ccrm_rooms_result(false, 404, 'not_found');
        $enabled = array_key_exists('enabled', $input) ? (!empty($input['enabled']) ? 1 : 0) : (int)$room['share_enabled'];
        $titles = array_key_exists('showTitles', $input) ? (!empty($input['showTitles']) ? 1 : 0) : (int)$room['share_show_titles'];
        $key = null;
        $hash = (string)($room['share_secret_hash'] ?? '');
        if ($enabled === 1 && $hash === '') {
            $key = ccrm_rooms_share_new_key();
            $hash = password_hash($key, PASSWORD_DEFAULT);
        }
        $pdo->prepare("UPDATE `rooms` SET `share_enabled` = ?, `share_show_titles` = ?, `share_secret_hash` = ? WHERE `id` = ?")
            ->execute([$enabled, $titles, $hash !== '' ? $hash : null, (string)$room['id']]);
        ccrm_audit_log($pdo, $user, 'rooms.share_update', "Room {$room['id']} sharing=" . $enabled . ' titles=' . $titles);
        $fresh = ccrm_rooms_get_room($pdo, (string)$room['id']);
        return ccrm_rooms_result(true, 200, '', ['share' => ccrm_rooms_share_state($pdo, $fresh), 'key' => $key]);
    }

    /** A new key; the old one stops working at once and the partner list starts empty. Shown once. */
    function ccrm_rooms_share_generate_key(PDO $pdo, array $scope, array $user, string $roomId): array {
        if (!ccrm_rooms_caps($scope)['manageRooms']) return ccrm_rooms_result(false, 403, 'forbidden');
        $room = ccrm_rooms_get_room($pdo, trim($roomId));
        if (!$room || !empty($room['external_url'])) return ccrm_rooms_result(false, 404, 'not_found');
        $key = ccrm_rooms_share_new_key();
        $pdo->prepare("UPDATE `rooms` SET `share_secret_hash` = ? WHERE `id` = ?")->execute([password_hash($key, PASSWORD_DEFAULT), (string)$room['id']]);
        $pdo->prepare("DELETE FROM `meeting_room_partners` WHERE `room_id` = ?")->execute([(string)$room['id']]);
        ccrm_audit_log($pdo, $user, 'rooms.share_key', "Room {$room['id']} new share key");
        return ccrm_rooms_result(true, 200, '', ['share' => ccrm_rooms_share_state($pdo, ccrm_rooms_get_room($pdo, (string)$room['id'])), 'key' => $key]);
    }

    // -------------------------------------------------------------------------------- partner side of the endpoint

    /** Bearer key from the request. */
    function ccrm_rooms_share_request_key(): string {
        $h = '';
        foreach (['HTTP_AUTHORIZATION', 'REDIRECT_HTTP_AUTHORIZATION'] as $k) {
            if (!empty($_SERVER[$k])) { $h = (string)$_SERVER[$k]; break; }
        }
        if ($h === '' && function_exists('getallheaders')) {
            foreach ((getallheaders() ?: []) as $name => $val) if (strtolower((string)$name) === 'authorization') $h = (string)$val;
        }
        return preg_match('/^Bearer\s+(\S{8,200})$/i', trim($h), $m) ? $m[1] : '';
    }

    /**
     * The room if sharing is on and the key fits, else null. A wrong key, an unknown room, a room
     * that is not shared and a missing key cost the same (one password_verify) and look the same.
     */
    function ccrm_rooms_share_authenticate(PDO $pdo, string $roomId, string $key): ?array {
        static $dummy = null;
        $dummy = $dummy ?? password_hash('x', PASSWORD_DEFAULT);
        $room = $roomId !== '' ? ccrm_rooms_get_room($pdo, $roomId) : null;
        $shared = $room && empty($room['external_url']) && (int)$room['share_enabled'] === 1 && (string)$room['share_secret_hash'] !== '';
        $ok = password_verify($key, $shared ? (string)$room['share_secret_hash'] : $dummy);
        return ($ok && $shared && $key !== '') ? $room : null;
    }

    /** The caller as the booking code wants it, or null when it did not identify itself properly. */
    function ccrm_rooms_share_partner(): ?array {
        $id = trim((string)($_SERVER['HTTP_X_KOPERNIQ_INSTANCE_ID'] ?? ''));
        if (!preg_match('/^[A-Za-z0-9_-]{8,40}$/', $id)) return null;
        $name = trim(preg_replace('/\s+/u', ' ', (string)($_SERVER['HTTP_X_KOPERNIQ_INSTANCE_NAME'] ?? '')));
        $name = mb_substr($name !== '' ? $name : $id, 0, 190, 'UTF-8');
        return ['id' => $id, 'name' => $name];
    }

    function ccrm_rooms_share_touch(PDO $pdo, string $roomId, array $partner): void {
        try {
            $pdo->prepare("INSERT INTO `meeting_room_partners` (`room_id`, `partner_id`, `partner_name`, `last_seen_at`) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE `partner_name` = VALUES(`partner_name`), `last_seen_at` = VALUES(`last_seen_at`)")
                ->execute([$roomId, $partner['id'], $partner['name'], ccrm_rooms_utc_sql(time())]);
        } catch (\Throwable $e) {}
    }

    /** What a partner may know about one booking. */
    function ccrm_rooms_share_view_row(array $row, array $names, array $room, array $partner): array {
        $hostTitle = ccrm_rooms_instance_name_cached();
        $isPartner = (string)($row['partner_id'] ?? '') !== '';
        $mine = $isPartner && (string)$row['partner_id'] === $partner['id'];
        $showTitles = (int)($room['share_show_titles'] ?? 0) === 1;
        $company = $isPartner ? (string)$row['partner_name'] : $hostTitle;
        $person = $isPartner ? ccrm_rooms_partner_label($row) : ($names[(string)$row['user_id']] ?? '');
        $open = $mine || $showTitles;
        return [
            'id' => (string)$row['id'],
            'start' => ccrm_rooms_iso((string)$row['starts_at']),
            'end' => ccrm_rooms_iso((string)$row['ends_at']),
            'title' => $open ? (string)$row['title'] : '',
            'organiser' => $open && $person !== '' ? $person : $company,
            'partnerName' => $company,
            'mine' => $mine,
        ];
    }

    function ccrm_rooms_instance_name_cached(?string $set = null): string {
        static $name = '';
        if ($set !== null) $name = $set;
        return $name;
    }

    /** 409 conflicts shown to a partner: other people's titles stay hidden unless the host allows them. */
    function ccrm_rooms_share_hide_conflicts(PDO $pdo, array $result, array $room, array $partner): array {
        if (empty($result['conflicts'])) return $result;
        $names = ccrm_rooms_user_names($pdo);
        foreach ($result['conflicts'] as &$c) {
            $row = ccrm_rooms_get_reservation($pdo, (string)$c['blockingId']);
            if (!$row) continue;
            $v = ccrm_rooms_share_view_row($row, $names, $room, $partner);
            $c['blockingTitle'] = $v['title'];
            $c['blockingUserName'] = $v['organiser'];
        }
        unset($c);
        return $result;
    }

    function ccrm_rooms_share_room_info(array $room): array {
        $p = ccrm_rooms_project_room($room);
        return ['id' => $p['id'], 'name' => $p['name'], 'description' => $p['description'], 'capacity' => $p['capacity'],
            'maxMinutes' => $p['maxMinutes'], 'icon' => $p['icon'], 'color' => $p['color'], 'active' => $p['active']];
    }

    /**
     * Run one authenticated partner call. Returns [status, payload]: payload has success true and the
     * data, or success false and a code.
     */
    function ccrm_rooms_share_dispatch(PDO $pdo, array $room, array $partner, string $action, string $method, array $query, array $body): array {
        ccrm_rooms_instance_name_cached(ccrm_rooms_instance_name($pdo));
        $fail = fn(string $code, int $status, array $extra = []) => [$status, ['success' => false, 'code' => $code] + $extra];
        $isRead = in_array($action, ['info', 'busy'], true);
        if ($isRead && $method !== 'GET') return $fail('method_not_allowed', 405);
        if (!$isRead && $method !== 'POST') return $fail('method_not_allowed', 405);
        if (!ccrm_rooms_is_module_enabled($pdo)) return $fail('module_disabled', 403);
        $pseudo = ['id' => 'ext:' . $partner['id'], 'name' => $partner['name']];
        $roomId = (string)$room['id'];
        // The partner books under this room's rules (its own, or the company rules).
        $settings = ccrm_rooms_effective_rules(ccrm_rooms_load_settings($pdo), $room);
        $emit = function (array $res) use ($pdo, $room, $partner, $fail) {
            if (!empty($res['ok'])) {
                $rows = [];
                foreach ((array)($res['reservations'] ?? []) as $r) {
                    $rows[] = ['id' => $r['id'], 'start' => $r['start'], 'end' => $r['end'], 'title' => $r['title'], 'note' => $r['note'], 'seriesId' => $r['seriesId']];
                }
                $out = ['success' => true, 'reservations' => $rows];
                if (isset($res['skipped'])) $out['skipped'] = (int)$res['skipped'];
                return [200, $out];
            }
            $res = ccrm_rooms_share_hide_conflicts($pdo, $res, $room, $partner);
            $extra = array_diff_key($res, array_flip(['ok', 'status', 'code']));
            return $fail((string)($res['code'] ?: 'error'), (int)($res['status'] ?? 400), $extra);
        };

        switch ($action) {
            case 'info':
                return [200, ['success' => true, 'room' => ccrm_rooms_share_room_info($room), 'rules' => $settings,
                    'ownerTitle' => ccrm_rooms_instance_name_cached(), 'serverNow' => gmdate('Y-m-d\TH:i:s\Z'), 'timeZone' => date_default_timezone_get()]];

            case 'busy': {
                $from = ccrm_rooms_parse_instant($query['from'] ?? null) ?? ccrm_rooms_day_start(time());
                $to = ccrm_rooms_parse_instant($query['to'] ?? null) ?? ($from + 7 * 86400);
                if ($to <= $from) $to = $from + 86400;
                if ($to - $from > 400 * 86400) $to = $from + 400 * 86400;
                $rows = ccrm_rooms_fetch_window($pdo, $from, $to, $roomId);
                $names = ccrm_rooms_user_names($pdo);
                return [200, ['success' => true, 'room' => ccrm_rooms_share_room_info($room), 'rules' => $settings,
                    'ownerTitle' => ccrm_rooms_instance_name_cached(), 'serverNow' => gmdate('Y-m-d\TH:i:s\Z'),
                    'busy' => array_map(fn($r) => ccrm_rooms_share_view_row($r, $names, $room, $partner), $rows)]];
            }

            case 'book': {
                $input = [
                    'roomId' => $roomId, 'title' => $body['title'] ?? '', 'start' => $body['start'] ?? null, 'end' => $body['end'] ?? null,
                    'note' => $body['note'] ?? '', 'recurrence' => $body['recurrence'] ?? null, 'skipConflicts' => !empty($body['skipConflicts']),
                ];
                $p = $partner + [
                    'userName' => mb_substr(trim((string)($body['userName'] ?? '')), 0, 190, 'UTF-8'),
                    'ref' => mb_substr(trim((string)($body['externalRef'] ?? '')), 0, 100, 'UTF-8'),
                ];
                return $emit(ccrm_rooms_create($pdo, [], $pseudo, $input, $p));
            }

            case 'update':
            case 'cancel': {
                $id = trim((string)($body['id'] ?? ''));
                $row = $id !== '' ? ccrm_rooms_get_reservation($pdo, $id) : null;
                if (!$row || (string)$row['room_id'] !== $roomId) return $fail('not_found', 404);
                if ((string)($row['partner_id'] ?? '') !== $partner['id']) return $fail('forbidden', 403);
                $scopeName = (string)($body['scope'] ?? 'one');
                if ($action === 'update') {
                    $fields = array_intersect_key($body, array_flip(['title', 'start', 'end', 'note']));
                    return $emit(ccrm_rooms_update($pdo, [], $pseudo, $id, $fields, $scopeName, $partner));
                }
                $res = ccrm_delete_room_reservation_for_user($pdo, $pseudo, $id, $scopeName, '[partner] ', $partner);
                if (!empty($res['ok'])) return [200, ['success' => true, 'ids' => $res['ids'] ?? []]];
                return $fail((string)($res['code'] ?? 'error'), (int)($res['status'] ?? 400));
            }
        }
        return $fail('unknown_action', 400);
    }
}
