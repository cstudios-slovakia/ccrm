<?php
/**
 * CCRM MCP Server Extensions — Meeting rooms (`rooms`, "Zasadačky")
 *
 * Tools: list_rooms, get_room_occupancy, list_room_reservations, create_room_reservation,
 * update_room_reservation, cancel_room_reservation. Not the Meetings module (meeting_notes).
 *
 * Every rule (overlap, hours, length, weekend, look-ahead, series scope, who may change a
 * booking) lives in rooms_lib.php and record_delete_rooms_lib.php, the same functions
 * api/rooms.php calls. Nothing here decides a rule. Cancelling goes through the delete lib
 * (docs/MCP-DELETES.md: no mcp*.php file contains SQL DELETE). Included by mcp.php.
 */

require_once __DIR__ . '/rooms_lib.php';
require_once __DIR__ . '/record_delete_rooms_lib.php';
require_once __DIR__ . '/rooms_occupancy_lib.php';

function mcp_ext_rooms_permissions(): array {
    return [
        'list_rooms'              => ['view' => ['rooms']],
        'get_room_occupancy'      => ['view' => ['rooms']],
        'list_room_reservations'  => ['view' => ['rooms']],
        'create_room_reservation' => ['edit' => ['rooms']],
        'update_room_reservation' => ['edit' => ['rooms']],
        'cancel_room_reservation' => ['edit' => ['rooms']],
    ];
}

function mcp_get_rooms_tool_definitions(): array {
    $tz = 'Times are ISO 8601 with a zone (2026-12-08T09:00:00+01:00 or ...Z); a time without a zone is read as company local time. Times come back as UTC ISO.';
    $recurrence = [
        'type' => 'object',
        'description' => 'Repeat the booking: freq daily|weekly|biweekly|monthly, optional weekdays (1=Monday..7=Sunday) for weekly and biweekly, and either until (YYYY-MM-DD) or count; a rule with neither is ignored and one booking is made. At most 200 occurrences and 366 days. Creates one booking per occurrence.',
        'properties' => [
            'freq' => ['type' => 'string', 'enum' => ['daily', 'weekly', 'biweekly', 'monthly']],
            'weekdays' => ['type' => 'array', 'items' => ['type' => 'integer']],
            'until' => ['type' => 'string'],
            'count' => ['type' => 'integer'],
        ],
    ];
    $scopeProp = ['type' => 'string', 'enum' => ['one', 'following', 'all'], 'description' => 'For a recurring booking: this occurrence only (default), this and the following ones, or the whole series. Occurrences that already ended are left alone.'];
    return [
        [
            'name' => 'list_rooms',
            'description' => 'List the meeting rooms that can be booked (name, capacity, longest booking in minutes, active) and the bookable hours / look-ahead settings. A room with an "external" field is owned by another Koperniq instance and shared with this one (its booking rules are in "rules"; external.status "unreachable" means its owner cannot be reached right now). Meeting rooms are bookable spaces, not the Meetings module.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'includeInactive' => ['type' => 'boolean', 'description' => 'Include switched-off rooms (default false)'],
                ],
            ],
        ],
        [
            'name' => 'get_room_occupancy',
            'description' => 'For every active meeting room the caller can see: is it free now, the current booking (title, organiser, until), when it is free again, the next booking, how long it stays free (freeUntil, null = nothing in the next 7 days) and the longest booking that can be made right now (respects the room\'s longest booking time, the closing time and the next booking; 0 with notBookableReason busy|closed|weekend). Rooms owned by another instance count with their owner\'s bookings; an owner that hides titles shows an empty title and the company as organiser. Use it to answer "which room is free" before create_room_reservation.',
            'inputSchema' => ['type' => 'object', 'properties' => new \stdClass()],
        ],
        [
            'name' => 'list_room_reservations',
            'description' => 'List meeting room bookings that overlap a time window, oldest first. Defaults to the next 7 days. Bookings made by another instance in a shared room come back with source "remote" (or "partner" in a room this instance owns), read-only. ' . $tz,
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'from' => ['type' => 'string', 'description' => 'Window start. Default: now.'],
                    'to' => ['type' => 'string', 'description' => 'Window end. Default: 7 days after from. Max 400 days.'],
                    'roomId' => ['type' => 'string', 'description' => 'Only this room'],
                    'mine' => ['type' => 'boolean', 'description' => 'Only bookings the caller made or attends'],
                ],
            ],
        ],
        [
            'name' => 'create_room_reservation',
            'description' => 'Book a meeting room, once or as a recurring series. Works for a room owned by another instance too (its owner checks the booking with its own rules and may answer remote_unavailable when it cannot be reached). The server refuses overlaps (conflict, with the conflicting bookings), bookings in the past, outside bookable hours, on weekends, too far ahead, longer than the room allows or in a switched-off room. For a series pass skipConflicts=true to skip clashing occurrences instead of refusing all. ' . $tz,
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'roomId' => ['type' => 'string', 'description' => 'Room id from list_rooms'],
                    'title' => ['type' => 'string', 'description' => 'What the booking is for'],
                    'start' => ['type' => 'string', 'description' => 'Start'],
                    'end' => ['type' => 'string', 'description' => 'End'],
                    'note' => ['type' => 'string'],
                    'meetingId' => ['type' => 'string', 'description' => 'Optional id of a Meetings record to link'],
                    'attendeeIds' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'User ids to notify as attendees'],
                    'recurrence' => $recurrence,
                    'skipConflicts' => ['type' => 'boolean'],
                ],
                'required' => ['roomId', 'title', 'start', 'end'],
            ],
        ],
        [
            'name' => 'update_room_reservation',
            'description' => 'Change a booking: title, room, start, end, note, linked meeting or attendees. Only the fields passed change. You may change your own bookings; other people\'s need the rooms.others permission. For a series, the new time of day, length and day shift apply to every touched occurrence. Same rules and error codes as create_room_reservation. ' . $tz,
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'id' => ['type' => 'string', 'description' => 'Reservation id'],
                    'title' => ['type' => 'string'],
                    'roomId' => ['type' => 'string'],
                    'start' => ['type' => 'string'],
                    'end' => ['type' => 'string'],
                    'note' => ['type' => 'string'],
                    'meetingId' => ['type' => 'string', 'description' => 'Empty string unlinks'],
                    'attendeeIds' => ['type' => 'array', 'items' => ['type' => 'string']],
                    'scope' => $scopeProp,
                ],
                'required' => ['id'],
            ],
        ],
        [
            'name' => 'cancel_room_reservation',
            'description' => 'Cancel a booking (it is removed from the schedule and kept in the deleted records). Cancel your own; other people\'s need rooms.others, and the booker is then notified.',
            'inputSchema' => [
                'type' => 'object',
                'properties' => [
                    'id' => ['type' => 'string', 'description' => 'Reservation id'],
                    'scope' => $scopeProp,
                ],
                'required' => ['id'],
            ],
        ],
    ];
}

/** A rooms-lib failure as an MCP error: the code first, then the message and any conflicts. */
function mcp_ext_rooms_fail(array $res): void {
    $code = (string)($res['code'] ?? '') ?: 'error';
    $msg = $code . (!empty($res['message']) ? ': ' . (string)$res['message'] : '');
    foreach (['conflicts', 'total', 'count'] as $k) {
        if (isset($res[$k])) $msg .= ' ' . json_encode([$k => $res[$k]], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }
    throw new \Exception($msg);
}

function mcp_ext_rooms_execute(\PDO $pdo, array $user, string $tool, array $args): mixed {
    if (!array_key_exists($tool, mcp_ext_rooms_permissions())) {
        return MCP_NOT_MINE;
    }
    ccrm_rooms_ensure_tables($pdo);
    if (!ccrm_rooms_is_module_enabled($pdo)) {
        throw new \Exception('module_disabled: the Meeting rooms module is switched off in Settings > Modules.');
    }
    $scope = ccrm_read_scope($pdo, $user);
    $caps = ccrm_rooms_caps($scope);
    $userId = (string)($user['id'] ?? '');

    switch ($tool) {
        case 'list_rooms': {
            if (!$caps['view']) throw new \Exception('forbidden');
            ccrm_rooms_remote_window($pdo, time(), time() + 3600); // refreshes external rooms' data and status
            $rooms = array_map('ccrm_rooms_project_room',
                $pdo->query("SELECT * FROM `rooms` ORDER BY `sort_order` ASC, `name` ASC")->fetchAll(\PDO::FETCH_ASSOC));
            if (empty($args['includeInactive'])) $rooms = array_values(array_filter($rooms, fn($r) => $r['active']));
            return ['rooms' => $rooms, 'settings' => ccrm_rooms_load_settings($pdo), 'timeZone' => date_default_timezone_get()];
        }

        case 'get_room_occupancy': {
            if (!$caps['view']) throw new \Exception('forbidden');
            return ccrm_rooms_occupancy($pdo, $caps);
        }

        case 'list_room_reservations': {
            if (!$caps['view']) throw new \Exception('forbidden');
            $from = ccrm_rooms_parse_instant($args['from'] ?? null) ?? time();
            $to = ccrm_rooms_parse_instant($args['to'] ?? null) ?? ($from + 7 * 86400);
            if ($to <= $from) throw new \InvalidArgumentException("'to' must be after 'from'.");
            if ($to - $from > 400 * 86400) $to = $from + 400 * 86400;
            $roomId = trim((string)($args['roomId'] ?? ''));
            $reservations = ccrm_rooms_window_reservations($pdo, $from, $to, $caps, $roomId !== '' ? $roomId : null, !empty($args['mine']) ? $userId : null);
            return [
                'reservations' => $reservations,
                'window' => ['from' => gmdate('Y-m-d\TH:i:s\Z', $from), 'to' => gmdate('Y-m-d\TH:i:s\Z', $to)],
            ];
        }

        case 'create_room_reservation': {
            $input = array_intersect_key($args, array_flip(['roomId', 'title', 'start', 'end', 'note', 'meetingId', 'attendeeIds', 'recurrence', 'skipConflicts']));
            $res = ccrm_rooms_create($pdo, $scope, $user, $input);
            if (empty($res['ok'])) mcp_ext_rooms_fail($res);
            mcp_audit($pdo, $user, 'rooms.reservation_create', count($res['reservations'] ?? []) . ' reservation(s) "' . (string)($args['title'] ?? '') . '"');
            return ['reservations' => $res['reservations'] ?? [], 'skipped' => $res['skipped'] ?? 0];
        }

        case 'update_room_reservation': {
            $id = trim((string)($args['id'] ?? ''));
            if ($id === '') throw new \InvalidArgumentException("'id' is required.");
            $fields = array_intersect_key($args, array_flip(['title', 'roomId', 'start', 'end', 'note', 'meetingId', 'attendeeIds']));
            $scopeName = mcp_enum($args, 'scope', ['one', 'following', 'all'], 'one');
            $res = ccrm_rooms_update($pdo, $scope, $user, $id, $fields, $scopeName);
            if (empty($res['ok'])) mcp_ext_rooms_fail($res);
            mcp_audit($pdo, $user, 'rooms.reservation_update', count($res['reservations'] ?? []) . " reservation(s) ({$scopeName}) from {$id}");
            return ['reservations' => $res['reservations'] ?? []];
        }

        case 'cancel_room_reservation': {
            $id = trim((string)($args['id'] ?? ''));
            if ($id === '') throw new \InvalidArgumentException("'id' is required.");
            $scopeName = mcp_enum($args, 'scope', ['one', 'following', 'all'], 'one');
            $res = ccrm_delete_room_reservation_for_user($pdo, $user, $id, $scopeName, '[via MCP] ');
            if (empty($res['ok'])) mcp_ext_rooms_fail(['code' => $res['code'] ?? 'error', 'message' => $res['message'] ?? '']);
            return ['cancelled' => $res['ids'] ?? [], 'title' => $res['title'] ?? ''];
        }
    }
    return MCP_NOT_MINE;
}
