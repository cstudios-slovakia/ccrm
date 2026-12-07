<?php
/**
 * Meeting rooms: who is in each room right now and what can be booked now (MCP tool
 * get_room_occupancy, mcp_ext_rooms.php). Uses the same window the schedule shows, so an external
 * room (owned by another instance) counts with the owner's bookings, read in rooms_remote_lib.php.
 * Spec: docs/MEETING-ROOMS.md.
 */

require_once __DIR__ . '/rooms_lib.php';
require_once __DIR__ . '/rooms_remote_lib.php';

if (!function_exists('ccrm_rooms_occupancy')) {

    /** A booking as the occupancy answer shows it. */
    function ccrm_rooms_occupancy_booking(array $r): array {
        return [
            'title' => (string)$r['title'], // "" when the owner of an external room hides titles
            'organiser' => (string)$r['userName'],
            'company' => $r['partnerName'] ?? null,
            'start' => (string)$r['start'],
            'until' => (string)$r['end'],
        ];
    }

    /**
     * Every active room the caller can see, with its state at $now.
     *
     * Per room: free, current {title, organiser, start, until}, freeAgainAt (end of the current
     * run of back-to-back bookings), next {...}, freeUntil (start of the next booking, null when
     * nothing is booked in the next 7 days), longestBookableMinutes and, when that is 0, why
     * (inactive | busy | closed | weekend). The longest bookable time respects the room's maxMinutes,
     * the closing time and the next booking; an external room uses its owner's rules.
     */
    function ccrm_rooms_occupancy(PDO $pdo, array $caps, ?int $now = null): array {
        $now = $now ?? time();
        $horizon = $now + 7 * 86400;
        $settings = ccrm_rooms_load_settings($pdo);
        $reservations = ccrm_rooms_window_reservations($pdo, $now, $horizon, $caps); // refreshes external rooms first
        $rooms = array_map('ccrm_rooms_project_room', $pdo->query("SELECT * FROM `rooms` ORDER BY `sort_order` ASC, `name` ASC")->fetchAll(PDO::FETCH_ASSOC));
        $byRoom = [];
        foreach ($reservations as $r) {
            $s = ccrm_rooms_parse_instant($r['start']);
            $e = ccrm_rooms_parse_instant($r['end']);
            if ($s === null || $e === null || $e <= $now) continue;
            $byRoom[(string)$r['roomId']][] = ['s' => $s, 'e' => $e, 'r' => $r];
        }
        $out = [];
        foreach ($rooms as $room) {
            if (!$room['active']) continue;
            $rules = $room['rules'] ?? $settings;
            $list = $byRoom[$room['id']] ?? [];
            usort($list, fn($a, $b) => $a['s'] <=> $b['s']);
            $current = null;
            $next = null;
            foreach ($list as $b) {
                if ($b['s'] <= $now && $now < $b['e']) $current = $current ?? $b;
                elseif ($b['s'] > $now) { $next = $b; break; }
            }
            $freeAgain = null;
            if ($current) {
                $freeAgain = $current['e'];
                foreach ($list as $b) if ($b['s'] <= $freeAgain && $b['e'] > $freeAgain) $freeAgain = $b['e'];
            }
            $minutes = 0;
            $reason = null;
            $minuteNow = ccrm_rooms_minute_of_day($now);
            if ($current) $reason = 'busy';
            elseif (empty($rules['allowWeekends']) && ccrm_rooms_weekday($now) >= 6) $reason = 'weekend';
            elseif ($minuteNow < (int)$rules['openMinute'] || $minuteNow >= (int)$rules['closeMinute']) $reason = 'closed';
            else {
                $minutes = (int)$rules['closeMinute'] - $minuteNow;
                if ($room['maxMinutes']) $minutes = min($minutes, (int)$room['maxMinutes']);
                if ($next) $minutes = min($minutes, intdiv($next['s'] - $now, 60));
                if ($minutes <= 0) { $minutes = 0; $reason = 'busy'; }
            }
            $out[] = [
                'id' => $room['id'],
                'name' => $room['name'],
                'capacity' => $room['capacity'],
                'external' => $room['external'] ? ['ownerTitle' => $room['external']['ownerTitle'], 'status' => $room['external']['status']] : null,
                'free' => $current === null,
                'current' => $current ? ccrm_rooms_occupancy_booking($current['r']) : null,
                'freeAgainAt' => $freeAgain !== null ? gmdate('Y-m-d\TH:i:s\Z', $freeAgain) : null,
                'next' => $next ? ccrm_rooms_occupancy_booking($next['r']) : null,
                'freeUntil' => $current ? null : ($next ? gmdate('Y-m-d\TH:i:s\Z', $next['s']) : null),
                'longestBookableMinutes' => $minutes,
                'notBookableReason' => $minutes > 0 ? null : $reason,
            ];
        }
        return ['now' => gmdate('Y-m-d\TH:i:s\Z', $now), 'timeZone' => date_default_timezone_get(), 'rooms' => $out];
    }
}
