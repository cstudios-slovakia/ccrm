<?php
/**
 * Meeting rooms module ("Zasadačky"): settings, validation, recurrence and the booking
 * operations shared by api/rooms.php and the MCP tools (api/mcp_ext_rooms.php).
 *
 * Not the Meetings module (meeting_notes / MeetingRoomView.tsx). Tables: `rooms`,
 * `room_reservations`, `room_reservation_attendees` (CREATE TABLE in schema.php).
 * Times are stored as UTC DATETIME; wall-clock rules (bookable hours, weekends,
 * "every Monday at 11:00") use the company time zone, date_default_timezone_get().
 * The browser runs the same rules in src/utils/roomBooking.ts: keep them in step.
 * Spec: docs/MEETING-ROOMS.md.
 */

require_once __DIR__ . '/schema.php';

if (!function_exists('ccrm_rooms_icon_keys')) {
    /** The 16 icons a room may use (lucide names, kebab-case). */
    function ccrm_rooms_icon_keys(): array {
        return ['presentation', 'users', 'phone', 'lightbulb', 'monitor', 'video', 'coffee', 'sofa',
            'door-open', 'building', 'sun', 'mic', 'book-open', 'star', 'leaf', 'pencil'];
    }

    function ccrm_rooms_default_settings(): array {
        return ['openMinute' => 480, 'closeMinute' => 1080, 'stepMinutes' => 30, 'maxDaysAhead' => 30, 'allowWeekends' => false];
    }

    /** Clamp settings to sane values; anything missing falls back to the default. */
    function ccrm_rooms_normalize_settings($in): array {
        $d = ccrm_rooms_default_settings();
        $in = is_array($in) ? $in : [];
        $step = (int)($in['stepMinutes'] ?? $d['stepMinutes']);
        if (!in_array($step, [15, 30, 60], true)) $step = $d['stepMinutes'];
        $open = (int)($in['openMinute'] ?? $d['openMinute']);
        $close = (int)($in['closeMinute'] ?? $d['closeMinute']);
        $open = max(0, min(1425, $open - ($open % 15)));
        $close = max(15, min(1440, $close - ($close % 15)));
        if ($close <= $open) { $open = $d['openMinute']; $close = $d['closeMinute']; }
        $ahead = (int)($in['maxDaysAhead'] ?? $d['maxDaysAhead']);
        $ahead = max(0, min(365, $ahead));
        return [
            'openMinute' => $open,
            'closeMinute' => $close,
            'stepMinutes' => $step,
            'maxDaysAhead' => $ahead,
            'allowWeekends' => !empty($in['allowWeekends']),
        ];
    }

    /**
     * The rules a room is booked under: the host's for an external room, the room's own when it has
     * them, otherwise the company rules ($settings, MEETING_ROOMS_SETTINGS). Rooms saved before rules
     * moved to the room have none of their own and keep following the company rules.
     */
    function ccrm_rooms_effective_rules(array $settings, array $room): array {
        $raw = !empty($room['external_url']) ? ($room['external_rules_json'] ?? null) : ($room['rules_json'] ?? null);
        $decoded = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
        return is_array($decoded) ? ccrm_rooms_normalize_settings($decoded) : $settings;
    }

    /** Self-heal for rules_json: the schema fingerprint can skip the migration during a deploy. */
    function ccrm_rooms_ensure_rules_column(PDO $pdo): void {
        static $done = false;
        if ($done) return;
        $done = true;
        try {
            if (!ccrm_column_exists($pdo, 'rooms', 'rules_json')) {
                $pdo->exec("ALTER TABLE `rooms` ADD COLUMN `rules_json` TEXT NULL COMMENT 'Own booking rules; NULL = company rules (MEETING_ROOMS_SETTINGS)' AFTER `external_rules_json`");
            }
        } catch (\Throwable $e) {
            // Saving the room reports the real error.
        }
    }

    function ccrm_rooms_load_settings(PDO $pdo): array {
        try {
            $raw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'MEETING_ROOMS_SETTINGS' LIMIT 1")->fetchColumn();
            $decoded = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
            return ccrm_rooms_normalize_settings($decoded);
        } catch (\Throwable $e) {
            return ccrm_rooms_default_settings();
        }
    }

    function ccrm_rooms_save_settings(PDO $pdo, $input): array {
        $normalized = ccrm_rooms_normalize_settings($input);
        $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('MEETING_ROOMS_SETTINGS', ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)")
            ->execute([json_encode($normalized)]);
        return $normalized;
    }

    /** Settings → Modules switch. On unless an administrator listed `rooms` in disabledModules. */
    function ccrm_rooms_is_module_enabled(PDO $pdo): bool {
        try {
            $raw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'INTEGRATIONS_CONFIG' LIMIT 1")->fetchColumn();
            $cfg = is_string($raw) && $raw !== '' ? json_decode($raw, true) : [];
            $disabled = is_array($cfg['disabledModules'] ?? null) ? $cfg['disabledModules'] : [];
            return !in_array('rooms', $disabled, true);
        } catch (\Throwable $e) {
            return true;
        }
    }

    /**
     * The module's tables may be missing for one request during a rollout (a worker with the
     * previous schema.php can stamp SCHEMA_FINGERPRINT first). Create them from the same
     * statements schema.php uses. Never call inside a transaction (DDL commits).
     */
    function ccrm_rooms_ensure_tables(PDO $pdo): void {
        foreach (['rooms', 'room_reservations', 'room_reservation_attendees', 'meeting_room_partners', 'room_remote_cache'] as $table) {
            if (ccrm_table_exists($pdo, $table)) continue;
            foreach (ccrm_schema_statements() as $sql) {
                if (strpos($sql, "CREATE TABLE IF NOT EXISTS `{$table}`") !== false) {
                    $pdo->exec($sql);
                    break;
                }
            }
        }
        // Columns of shared rooms (rooms_schema.php), same single list the migration uses.
        require_once __DIR__ . '/rooms_schema.php';
        ccrm_rooms_heal_columns($pdo);
    }

    function ccrm_rooms_uid(string $prefix): string {
        return $prefix . '-' . bin2hex(random_bytes(8));
    }

    function ccrm_rooms_tz(): \DateTimeZone {
        try {
            return new \DateTimeZone(date_default_timezone_get() ?: 'UTC');
        } catch (\Throwable $e) {
            return new \DateTimeZone('UTC');
        }
    }

    /** An instant from ISO 8601 (with Z or an offset), epoch ms or epoch seconds. Unix seconds, or null. */
    function ccrm_rooms_parse_instant($value): ?int {
        if (is_int($value) || is_float($value)) {
            $n = (float)$value;
            return (int)($n > 1e11 ? floor($n / 1000) : $n);
        }
        $s = trim((string)$value);
        if ($s === '') return null;
        if (preg_match('/^\d{10,13}$/', $s)) return ccrm_rooms_parse_instant((float)$s);
        try {
            // A string without zone is read as company wall-clock time (MCP callers write "2026-12-07 11:00").
            return (new \DateTimeImmutable($s, ccrm_rooms_tz()))->getTimestamp();
        } catch (\Throwable $e) {
            return null;
        }
    }

    function ccrm_rooms_utc_sql(int $ts): string {
        return gmdate('Y-m-d H:i:s', $ts);
    }

    function ccrm_rooms_ts_from_sql(?string $utc): ?int {
        if ($utc === null || $utc === '') return null;
        try {
            return (new \DateTimeImmutable($utc, new \DateTimeZone('UTC')))->getTimestamp();
        } catch (\Throwable $e) {
            return null;
        }
    }

    function ccrm_rooms_iso(?string $utc): ?string {
        $ts = ccrm_rooms_ts_from_sql($utc);
        return $ts === null ? null : gmdate('Y-m-d\TH:i:s\Z', $ts);
    }

    function ccrm_rooms_local(int $ts): \DateTimeImmutable {
        return (new \DateTimeImmutable('@' . $ts))->setTimezone(ccrm_rooms_tz());
    }

    function ccrm_rooms_minute_of_day(int $ts): int {
        $d = ccrm_rooms_local($ts);
        return (int)$d->format('G') * 60 + (int)$d->format('i');
    }

    /** Local midnight of the day $ts falls on, as a timestamp. */
    function ccrm_rooms_day_start(int $ts): int {
        return ccrm_rooms_local($ts)->setTime(0, 0, 0)->getTimestamp();
    }

    /** Whole local calendar days between the days of $from and $to (DST-safe). */
    function ccrm_rooms_day_diff(int $from, int $to): int {
        $a = ccrm_rooms_local($from)->setTime(12, 0);
        $b = ccrm_rooms_local($to)->setTime(12, 0);
        return (int)round(($b->getTimestamp() - $a->getTimestamp()) / 86400);
    }

    /** ISO weekday 1 (Monday) … 7 (Sunday) in company time. */
    function ccrm_rooms_weekday(int $ts): int {
        return (int)ccrm_rooms_local($ts)->format('N');
    }

    /** The day of $dayTs at $minute after local midnight. */
    function ccrm_rooms_at_minute(int $dayTs, int $minute): int {
        return ccrm_rooms_local($dayTs)->setTime(intdiv($minute, 60), $minute % 60, 0)->getTimestamp();
    }

    function ccrm_rooms_add_days(int $dayTs, int $days): int {
        return ccrm_rooms_local($dayTs)->modify(($days >= 0 ? '+' : '') . $days . ' days')->getTimestamp();
    }

    function ccrm_rooms_floor_to_step(int $ts, int $step): int {
        $m = ccrm_rooms_minute_of_day($ts);
        return ccrm_rooms_at_minute($ts, $m - ($m % max(1, $step)));
    }

    /**
     * First rule a booking breaks, or null. Same order and codes as validateBooking() in
     * src/utils/roomBooking.ts. $room needs `active` and `max_minutes`.
     */
    function ccrm_rooms_validate(array $settings, array $room, int $start, int $end, int $now, ?int $existingStart = null, bool $skipLookAhead = false): ?string {
        $settings = ccrm_rooms_effective_rules($settings, $room);
        if ($end <= $start) return 'invalid_range';
        if ((int)($room['active'] ?? 1) !== 1) return 'room_inactive';
        $keepsRunningStart = $existingStart !== null && $existingStart === $start;
        if (!$keepsRunningStart && $start < ccrm_rooms_floor_to_step($now, (int)$settings['stepMinutes'])) return 'in_past';
        if ($end <= $now) return 'in_past';
        $max = (int)($room['max_minutes'] ?? 0);
        if ($max > 0 && ($end - $start) > $max * 60) return 'too_long';
        if (empty($settings['allowWeekends']) && ccrm_rooms_weekday($start) >= 6) return 'weekend';
        if (ccrm_rooms_day_diff($start, $end - 1) !== 0) return 'outside_hours';
        $startMinute = ccrm_rooms_minute_of_day($start);
        $endMinute = $startMinute + (int)round(($end - $start) / 60);
        if ($startMinute < (int)$settings['openMinute'] || $endMinute > (int)$settings['closeMinute']) return 'outside_hours';
        if (!$skipLookAhead && ccrm_rooms_day_diff($now, $start) > (int)$settings['maxDaysAhead']) return 'too_far_ahead';
        return null;
    }

    /** A recurrence rule from client input, or null for a single booking. */
    function ccrm_rooms_normalize_rule($raw): ?array {
        if (!is_array($raw)) return null;
        $freq = (string)($raw['freq'] ?? '');
        if (!in_array($freq, ['daily', 'weekly', 'biweekly', 'monthly'], true)) return null;
        $rule = ['freq' => $freq];
        if (in_array($freq, ['weekly', 'biweekly'], true) && is_array($raw['weekdays'] ?? null)) {
            $days = array_values(array_unique(array_filter(array_map('intval', $raw['weekdays']), fn($d) => $d >= 1 && $d <= 7)));
            sort($days);
            if ($days) $rule['weekdays'] = $days;
        }
        $until = trim((string)($raw['until'] ?? ''));
        $count = (int)($raw['count'] ?? 0);
        if ($until !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $until)) {
            $rule['until'] = $until;
        } elseif ($count > 0) {
            $rule['count'] = min(200, $count);
        } else {
            return null; // a rule that never ends is not offered
        }
        return $rule;
    }

    /**
     * Every occurrence [start, end] (unix seconds), the first included, keeping the local
     * wall-clock time across DST. Mirrors expandRecurrence() in src/utils/roomBooking.ts:
     * at most 200 occurrences and 366 days; weekends skipped when they are not bookable.
     */
    function ccrm_rooms_expand_recurrence(int $start, int $end, ?array $rule, bool $allowWeekends): array {
        $out = [[$start, $end]];
        if (!$rule) return $out;
        $duration = $end - $start;
        $cap = 200;
        $count = !empty($rule['count']) ? min((int)$rule['count'], $cap) : $cap;
        $firstDay = ccrm_rooms_day_start($start);
        $spanEnd = ccrm_rooms_add_days($firstDay, 366);
        $lastDay = $spanEnd;
        if (!empty($rule['until'])) {
            try {
                $u = (new \DateTimeImmutable($rule['until'] . ' 00:00:00', ccrm_rooms_tz()))->getTimestamp();
                $lastDay = min($u, $spanEnd);
            } catch (\Throwable $e) {}
        } elseif (empty($rule['count'])) {
            return $out;
        }
        $minute = ccrm_rooms_minute_of_day($start);
        $push = function (int $day) use (&$out, $firstDay, $lastDay, $count, $allowWeekends, $minute, $duration): bool {
            if ($day <= $firstDay) return true;
            if ($day > $lastDay || count($out) >= $count) return false;
            if (!$allowWeekends && ccrm_rooms_weekday($day) >= 6) return true;
            $s = ccrm_rooms_at_minute($day, $minute);
            $out[] = [$s, $s + $duration];
            return count($out) < $count;
        };
        $freq = $rule['freq'];
        if ($freq === 'daily') {
            for ($i = 1; $i <= 400; $i++) {
                $day = ccrm_rooms_add_days($firstDay, $i);
                if ($day > $lastDay || !$push($day)) break;
            }
        } elseif ($freq === 'weekly' || $freq === 'biweekly') {
            $interval = $freq === 'biweekly' ? 2 : 1;
            $wanted = !empty($rule['weekdays']) ? $rule['weekdays'] : [ccrm_rooms_weekday($start)];
            sort($wanted);
            $monday0 = ccrm_rooms_add_days($firstDay, 1 - ccrm_rooms_weekday($firstDay));
            for ($week = 0; $week < 60; $week += $interval) {
                $monday = ccrm_rooms_add_days($monday0, $week * 7);
                if ($monday > $lastDay) break;
                foreach ($wanted as $w) {
                    $day = ccrm_rooms_add_days($monday, $w - 1);
                    if ($day <= $firstDay) continue;
                    if (!$push($day)) break 2;
                }
            }
        } elseif ($freq === 'monthly') {
            $base = ccrm_rooms_local($firstDay);
            $dom = (int)$base->format('j');
            for ($i = 1; $i < 30; $i++) {
                $first = $base->setDate((int)$base->format('Y'), (int)$base->format('n') + $i, 1);
                if ($dom > (int)$first->format('t')) continue; // the 31st: skip months without one
                $day = $first->setDate((int)$first->format('Y'), (int)$first->format('n'), $dom)->getTimestamp();
                if ($day > $lastDay || !$push($day)) break;
            }
        }
        return $out;
    }

    // -------------------------------------------------------------------------------- projection

    /** Who made a partner booking: the person at the partner when known, else the partner company. */
    function ccrm_rooms_partner_label(array $r): string {
        $who = trim((string)($r['external_user_name'] ?? ''));
        return $who !== '' ? $who : (string)($r['partner_name'] ?? '');
    }

    function ccrm_rooms_project_room(array $r): array {
        $external = null;
        $rules = null;
        if (!empty($r['external_url'])) {
            $external = [
                'ownerTitle' => (string)($r['external_owner_title'] ?? ''),
                'url' => (string)$r['external_url'],
                'status' => (string)($r['external_status'] ?? '') === 'unreachable' ? 'unreachable' : 'ok',
                'lastSyncAt' => ccrm_rooms_iso((string)($r['external_synced_at'] ?? '')),
            ];
            $decoded = !empty($r['external_rules_json']) ? json_decode((string)$r['external_rules_json'], true) : null;
            $rules = is_array($decoded) ? ccrm_rooms_normalize_settings($decoded) : null;
        } elseif (!empty($r['rules_json'])) {
            // The room's own rules; null means it follows the company rules.
            $decoded = json_decode((string)$r['rules_json'], true);
            $rules = is_array($decoded) ? ccrm_rooms_normalize_settings($decoded) : null;
        }
        return [
            'external' => $external,
            'rules' => $rules,
            'id' => (string)$r['id'],
            'name' => (string)$r['name'],
            'description' => (string)($r['description'] ?? ''),
            'capacity' => isset($r['capacity']) && $r['capacity'] !== null && (int)$r['capacity'] > 0 ? (int)$r['capacity'] : null,
            'maxMinutes' => isset($r['max_minutes']) && $r['max_minutes'] !== null && (int)$r['max_minutes'] > 0 ? (int)$r['max_minutes'] : null,
            'icon' => (string)($r['icon'] ?? 'presentation'),
            'color' => (string)($r['color'] ?? '#4f46e5'),
            'active' => (int)($r['active'] ?? 1) === 1,
            'sortOrder' => (int)($r['sort_order'] ?? 0),
        ];
    }

    /** reservation id => list of attendee user ids. */
    function ccrm_rooms_load_attendees(PDO $pdo, array $ids): array {
        $out = [];
        $ids = array_values(array_unique(array_filter(array_map('strval', $ids))));
        foreach (array_chunk($ids, 500) as $chunk) {
            $in = implode(',', array_fill(0, count($chunk), '?'));
            $stmt = $pdo->prepare("SELECT `reservation_id`, `user_id` FROM `room_reservation_attendees` WHERE `reservation_id` IN ({$in}) ORDER BY `user_id`");
            $stmt->execute($chunk);
            foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
                $out[(string)$row['reservation_id']][] = (string)$row['user_id'];
            }
        }
        return $out;
    }

    /** user id => display name, from `users`. */
    function ccrm_rooms_user_names(PDO $pdo): array {
        $out = [];
        try {
            foreach ($pdo->query("SELECT `id`, `name`, `email` FROM `users`")->fetchAll(PDO::FETCH_ASSOC) as $u) {
                $name = trim((string)($u['name'] ?? ''));
                $out[(string)$u['id']] = $name !== '' ? $name : (string)($u['email'] ?? '');
            }
        } catch (\Throwable $e) {}
        return $out;
    }

    /**
     * Rows as the client reads them. Adds attendees, the booker's name, series position
     * ("1 of 17") and the linked meeting's title when the viewer may see meetings.
     */
    function ccrm_rooms_project_reservations(PDO $pdo, array $rows, bool $canSeeMeetings, bool $canManageOthers = false): array {
        if (!$rows) return [];
        $ids = array_map(fn($r) => (string)$r['id'], $rows);
        $attendees = ccrm_rooms_load_attendees($pdo, $ids);
        $names = ccrm_rooms_user_names($pdo);

        $seriesIds = array_values(array_unique(array_filter(array_map(fn($r) => (string)($r['series_id'] ?? ''), $rows))));
        $seriesPos = [];
        foreach (array_chunk($seriesIds, 200) as $chunk) {
            $in = implode(',', array_fill(0, count($chunk), '?'));
            $stmt = $pdo->prepare("SELECT `id`, `series_id` FROM `room_reservations` WHERE `series_id` IN ({$in}) ORDER BY `series_id`, `starts_at`");
            $stmt->execute($chunk);
            $bySeries = [];
            foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) $bySeries[(string)$row['series_id']][] = (string)$row['id'];
            foreach ($bySeries as $sid => $members) {
                foreach ($members as $i => $mid) $seriesPos[$mid] = [$i + 1, count($members)];
            }
        }

        $meetingTitles = [];
        $meetingIds = array_values(array_unique(array_filter(array_map(fn($r) => (string)($r['meeting_id'] ?? ''), $rows))));
        if ($canSeeMeetings && $meetingIds && ccrm_table_exists($pdo, 'meeting_notes')) {
            foreach (array_chunk($meetingIds, 200) as $chunk) {
                $in = implode(',', array_fill(0, count($chunk), '?'));
                $stmt = $pdo->prepare("SELECT `id`, `title`, `date` FROM `meeting_notes` WHERE `id` IN ({$in})");
                $stmt->execute($chunk);
                foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $m) $meetingTitles[(string)$m['id']] = (string)($m['title'] ?? '');
            }
        }

        $out = [];
        foreach ($rows as $r) {
            $id = (string)$r['id'];
            $rule = null;
            if (!empty($r['recurrence_json'])) {
                $decoded = json_decode((string)$r['recurrence_json'], true);
                $rule = is_array($decoded) ? $decoded : null;
            }
            $uid = (string)$r['user_id'];
            $meetingId = (string)($r['meeting_id'] ?? '');
            $isPartner = (string)($r['partner_id'] ?? '') !== '';
            $out[] = [
                'id' => $id,
                'roomId' => (string)$r['room_id'],
                'title' => (string)$r['title'],
                'userId' => $uid,
                'userName' => $isPartner ? ccrm_rooms_partner_label($r) : ($names[$uid] ?? ''),
                'source' => $isPartner ? 'partner' : 'local',
                'partnerName' => $isPartner ? (string)($r['partner_name'] ?? '') : null,
                'readOnly' => $isPartner && !$canManageOthers,
                'start' => ccrm_rooms_iso((string)$r['starts_at']),
                'end' => ccrm_rooms_iso((string)$r['ends_at']),
                'note' => (string)($r['note'] ?? ''),
                'meetingId' => $meetingId !== '' ? $meetingId : null,
                'meetingTitle' => $meetingId !== '' ? ($meetingTitles[$meetingId] ?? null) : null,
                'seriesId' => !empty($r['series_id']) ? (string)$r['series_id'] : null,
                'seriesIndex' => $seriesPos[$id][0] ?? null,
                'seriesCount' => $seriesPos[$id][1] ?? null,
                'recurrence' => $rule,
                'attendeeIds' => $attendees[$id] ?? [],
                'createdAt' => ccrm_rooms_iso((string)($r['created_at'] ?? '')),
                'updatedAt' => ccrm_rooms_iso((string)($r['updated_at'] ?? '')),
            ];
        }
        return $out;
    }

    /** Reservations overlapping [from, to), oldest first. */
    function ccrm_rooms_fetch_window(PDO $pdo, int $from, int $to, ?string $roomId = null, ?string $userId = null): array {
        $sql = "SELECT * FROM `room_reservations` WHERE `starts_at` < ? AND `ends_at` > ?";
        $params = [ccrm_rooms_utc_sql($to), ccrm_rooms_utc_sql($from)];
        if ($roomId !== null && $roomId !== '') { $sql .= " AND `room_id` = ?"; $params[] = $roomId; }
        if ($userId !== null && $userId !== '') {
            $sql .= " AND (`user_id` = ? OR `id` IN (SELECT `reservation_id` FROM `room_reservation_attendees` WHERE `user_id` = ?))";
            $params[] = $userId;
            $params[] = $userId;
        }
        $sql .= " ORDER BY `starts_at` ASC, `id` ASC LIMIT 5000";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll(PDO::FETCH_ASSOC);
    }

    // -------------------------------------------------------------------------------- permissions

    /** What the caller may do in the module. Admin: everything. */
    function ccrm_rooms_caps(array $scope): array {
        $view = ccrm_can($scope, 'rooms');
        $book = $view && ccrm_can_edit($scope, 'rooms');
        return [
            'view' => $view,
            'book' => $book,
            'manageOthers' => $book && ccrm_can($scope, 'rooms.others'),
            'manageRooms' => ccrm_can($scope, 'rooms.manage'),
            'seeMeetings' => ccrm_can($scope, 'meetings'),
        ];
    }

    function ccrm_rooms_result(bool $ok, int $status, string $code = '', array $extra = []): array {
        return ['ok' => $ok, 'status' => $status, 'code' => $code] + $extra;
    }

    // -------------------------------------------------------------------------------- notifications

    /**
     * In-app + push notice for each user id, minus the actor. Honours the personal
     * notification settings (api/task_notify.php catalog) where the kind is listed there.
     */
    function ccrm_rooms_notify(PDO $pdo, array $userIds, array $event, string $actorId = ''): void {
        try {
            require_once __DIR__ . '/notifications_lib.php';
            if (is_file(__DIR__ . '/task_notify.php')) require_once __DIR__ . '/task_notify.php';
            $userIds = array_values(array_unique(array_filter(array_map('strval', $userIds), fn($u) => $u !== '' && $u !== $actorId)));
            if (!$userIds) return;
            $dir = ccrm_notif_load_users($pdo);
            $kind = (string)$event['kind'];
            $recipients = [];
            $pushTo = [];
            foreach ($userIds as $uid) {
                $u = $dir['byId'][$uid] ?? null;
                if (!$u) continue;
                if (function_exists('ccrm_task_notify_catalog') && isset(ccrm_task_notify_catalog()[$kind])) {
                    $prefs = ccrm_task_notify_load_prefs($pdo, $uid);
                    if (!ccrm_task_notify_wants($prefs, $kind, 'inapp')) continue;
                    if (ccrm_task_notify_wants($prefs, $kind, 'push')) $pushTo[$uid] = true;
                } else {
                    $pushTo[$uid] = true;
                }
                $recipients[] = $u;
            }
            if (!$recipients) return;
            $withPush = array_values(array_filter($recipients, fn($u) => isset($pushTo[$u['id']])));
            $without = array_values(array_filter($recipients, fn($u) => !isset($pushTo[$u['id']])));
            $payload = [
                'kind' => $kind,
                'entityType' => 'room_reservation',
                'entityId' => (string)($event['entityId'] ?? ''),
                'title' => (string)($event['title'] ?? ''),
                'body' => (string)($event['body'] ?? ''),
                'url' => (string)($event['url'] ?? '/#rooms'),
                'actorName' => (string)($event['actorName'] ?? ''),
            ];
            if ($withPush) ccrm_create_notifications($pdo, $withPush, $payload, true);
            if ($without) ccrm_create_notifications($pdo, $without, $payload, false);
        } catch (\Throwable $e) {
            error_log('[ccrm rooms] notify failed: ' . $e->getMessage());
        }
    }

    /** "Veľká zasadačka · 7. 12. 11:00 – 12:00" in company time, for notification bodies. */
    function ccrm_rooms_when_label(string $roomName, int $start, int $end): string {
        $s = ccrm_rooms_local($start);
        $e = ccrm_rooms_local($end);
        return trim($roomName . ' · ' . $s->format('j. n.') . ' ' . $s->format('G:i') . ' – ' . $e->format('G:i'));
    }

    // -------------------------------------------------------------------------------- bookings

    /** Room row locked FOR UPDATE: serialises bookings of one room. Call inside a transaction. */
    function ccrm_rooms_lock_room(PDO $pdo, string $roomId): ?array {
        $stmt = $pdo->prepare("SELECT * FROM `rooms` WHERE `id` = ? FOR UPDATE");
        $stmt->execute([$roomId]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        return $row ?: null;
    }

    /**
     * For each [start, end] interval the first reservation of the room it overlaps
     * (half-open: touching ends do not collide). Locking read: sees the latest commit.
     *
     * @return array<int, array> interval index => conflicting row
     */
    function ccrm_rooms_find_conflicts(PDO $pdo, string $roomId, array $intervals, array $ignoreIds = []): array {
        if (!$intervals) return [];
        $min = min(array_map(fn($i) => $i[0], $intervals));
        $max = max(array_map(fn($i) => $i[1], $intervals));
        $stmt = $pdo->prepare("SELECT * FROM `room_reservations` WHERE `room_id` = ? AND `starts_at` < ? AND `ends_at` > ? ORDER BY `starts_at` FOR UPDATE");
        $stmt->execute([$roomId, ccrm_rooms_utc_sql($max), ccrm_rooms_utc_sql($min)]);
        $existing = [];
        foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (in_array((string)$row['id'], $ignoreIds, true)) continue;
            $row['_s'] = ccrm_rooms_ts_from_sql((string)$row['starts_at']);
            $row['_e'] = ccrm_rooms_ts_from_sql((string)$row['ends_at']);
            $existing[] = $row;
        }
        $out = [];
        foreach ($intervals as $idx => [$s, $e]) {
            foreach ($existing as $row) {
                if ($row['_s'] < $e && $s < $row['_e']) { $out[$idx] = $row; break; }
            }
        }
        return $out;
    }

    /** Conflicts as the client shows them: date, the blocking booking's title and who made it. */
    function ccrm_rooms_describe_conflicts(PDO $pdo, array $intervals, array $conflicts): array {
        if (!$conflicts) return [];
        $names = ccrm_rooms_user_names($pdo);
        $out = [];
        foreach ($conflicts as $idx => $row) {
            $out[] = [
                'index' => (int)$idx,
                'start' => gmdate('Y-m-d\TH:i:s\Z', $intervals[$idx][0]),
                'end' => gmdate('Y-m-d\TH:i:s\Z', $intervals[$idx][1]),
                'blockingId' => (string)$row['id'],
                'blockingTitle' => (string)$row['title'],
                'blockingUserName' => !empty($row['partner_id']) ? ccrm_rooms_partner_label($row) : ($names[(string)$row['user_id']] ?? ''),
                'blockingStart' => ccrm_rooms_iso((string)$row['starts_at']),
                'blockingEnd' => ccrm_rooms_iso((string)$row['ends_at']),
            ];
        }
        return $out;
    }

    /** Valid user ids only, without the booker (who is implied), at most 100. */
    function ccrm_rooms_clean_attendees(PDO $pdo, $raw, string $authorId): array {
        if (!is_array($raw)) return [];
        $known = ccrm_rooms_user_names($pdo);
        $out = [];
        foreach ($raw as $id) {
            $id = trim((string)$id);
            if ($id === '' || $id === $authorId || !isset($known[$id])) continue;
            $out[$id] = true;
            if (count($out) >= 100) break;
        }
        return array_keys($out);
    }

    function ccrm_rooms_clean_meeting(PDO $pdo, $raw): ?string {
        $id = trim((string)($raw ?? ''));
        if ($id === '' || !ccrm_table_exists($pdo, 'meeting_notes')) return null;
        $stmt = $pdo->prepare("SELECT `id` FROM `meeting_notes` WHERE `id` = ? LIMIT 1");
        $stmt->execute([$id]);
        return $stmt->fetchColumn() !== false ? $id : null;
    }

    function ccrm_rooms_set_attendees(PDO $pdo, string $reservationId, array $userIds): void {
        $pdo->prepare("DELETE FROM `room_reservation_attendees` WHERE `reservation_id` = ?")->execute([$reservationId]);
        if (!$userIds) return;
        $ins = $pdo->prepare("INSERT IGNORE INTO `room_reservation_attendees` (`reservation_id`, `user_id`) VALUES (?, ?)");
        foreach ($userIds as $uid) $ins->execute([$reservationId, $uid]);
    }

    function ccrm_rooms_get_room(PDO $pdo, string $id): ?array {
        $stmt = $pdo->prepare("SELECT * FROM `rooms` WHERE `id` = ? LIMIT 1");
        $stmt->execute([$id]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        return $row ?: null;
    }

    function ccrm_rooms_get_reservation(PDO $pdo, string $id, bool $lock = false): ?array {
        $stmt = $pdo->prepare("SELECT * FROM `room_reservations` WHERE `id` = ? LIMIT 1" . ($lock ? ' FOR UPDATE' : ''));
        $stmt->execute([$id]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        return $row ?: null;
    }

    /**
     * Create a booking, or a recurring series (one row per occurrence).
     *
     * $input: roomId, title, start, end (ISO / epoch), note?, meetingId?, attendeeIds?,
     *         recurrence? {freq, weekdays?, until? | count?}, skipConflicts? (series only).
     * Errors: forbidden, module_disabled, invalid_input, not_found, invalid_range, in_past,
     * too_long, outside_hours, weekend, too_far_ahead, room_inactive, conflict (409, with
     * `conflicts`; a series also gets `total`).
     */
    function ccrm_rooms_create(PDO $pdo, array $scope, array $user, array $input, ?array $partner = null): array {
        $caps = $partner !== null ? ['view' => true, 'book' => true, 'manageOthers' => false, 'manageRooms' => false, 'seeMeetings' => false] : ccrm_rooms_caps($scope);
        if (!$caps['book']) return ccrm_rooms_result(false, 403, 'forbidden');
        if (!ccrm_rooms_is_module_enabled($pdo)) return ccrm_rooms_result(false, 403, 'module_disabled');
        $userId = (string)($user['id'] ?? '');
        if ($userId === '') return ccrm_rooms_result(false, 403, 'forbidden');
        $title = mb_substr(trim((string)($input['title'] ?? '')), 0, 255, 'UTF-8');
        $roomId = trim((string)($input['roomId'] ?? ''));
        $start = ccrm_rooms_parse_instant($input['start'] ?? null);
        $end = ccrm_rooms_parse_instant($input['end'] ?? null);
        if ($title === '' || $roomId === '' || $start === null || $end === null) {
            return ccrm_rooms_result(false, 422, 'invalid_input', ['message' => 'title, roomId, start and end are required.']);
        }
        if ($partner === null) {
            // A room of another instance: the host checks and stores first (rooms_remote_lib.php).
            $extRoom = ccrm_rooms_get_room($pdo, $roomId);
            if ($extRoom && !empty($extRoom['external_url'])) {
                require_once __DIR__ . '/rooms_remote_lib.php';
                return ccrm_rooms_remote_create($pdo, $scope, $user, $extRoom, $input);
            }
        }
        $settings = ccrm_rooms_load_settings($pdo);
        $rule = ccrm_rooms_normalize_rule($input['recurrence'] ?? null);
        $note = trim((string)($input['note'] ?? ''));
        $meetingId = $partner === null ? ccrm_rooms_clean_meeting($pdo, $input['meetingId'] ?? null) : null;
        $attendees = $partner === null ? ccrm_rooms_clean_attendees($pdo, $input['attendeeIds'] ?? [], $userId) : [];
        $now = time();

        $pdo->beginTransaction();
        try {
            $room = ccrm_rooms_lock_room($pdo, $roomId);
            if (!$room) { $pdo->rollBack(); return ccrm_rooms_result(false, 404, 'not_found'); }
            $err = ccrm_rooms_validate($settings, $room, $start, $end, $now);
            if ($err) {
                $pdo->rollBack();
                return ccrm_rooms_result(false, 422, $err, ['maxMinutes' => (int)($room['max_minutes'] ?? 0) ?: null]);
            }
            $intervals = ccrm_rooms_expand_recurrence($start, $end, $rule, !empty(ccrm_rooms_effective_rules($settings, $room)['allowWeekends']));
            foreach ($intervals as $i => [$s, $e]) {
                if ($i === 0) continue;
                $occErr = ccrm_rooms_validate($settings, $room, $s, $e, $now, null, true);
                if ($occErr) { $pdo->rollBack(); return ccrm_rooms_result(false, 422, $occErr); }
            }
            $conflicts = ccrm_rooms_find_conflicts($pdo, $roomId, $intervals);
            if ($conflicts) {
                $skip = !empty($input['skipConflicts']) && count($intervals) > 1;
                if (!$skip || count($conflicts) >= count($intervals)) {
                    $described = ccrm_rooms_describe_conflicts($pdo, $intervals, $conflicts);
                    $pdo->rollBack();
                    return ccrm_rooms_result(false, 409, 'conflict', ['conflicts' => $described, 'total' => count($intervals)]);
                }
                $intervals = array_values(array_diff_key($intervals, $conflicts));
            }

            $seriesId = count($intervals) > 1 || $rule ? ccrm_rooms_uid('rrs') : null;
            $nowSql = ccrm_rooms_utc_sql($now);
            $ins = $pdo->prepare(
                "INSERT INTO `room_reservations` (`id`, `room_id`, `title`, `user_id`, `starts_at`, `ends_at`, `note`, `meeting_id`, `series_id`, `recurrence_json`, `created_at`, `updated_at`, `partner_id`, `partner_name`, `external_user_name`, `external_ref`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            );
            $pcols = $partner !== null
                ? [(string)$partner['id'], (string)$partner['name'], (string)($partner['userName'] ?? '') ?: null, (string)($partner['ref'] ?? '') ?: null]
                : [null, null, null, null];
            $ids = [];
            foreach ($intervals as [$s, $e]) {
                $id = ccrm_rooms_uid('rr');
                $ins->execute([$id, $roomId, $title, $userId, ccrm_rooms_utc_sql($s), ccrm_rooms_utc_sql($e), $note !== '' ? $note : null,
                    $meetingId, $seriesId, $rule ? json_encode($rule) : null, $nowSql, $nowSql, $pcols[0], $pcols[1], $pcols[2], $pcols[3]]);
                ccrm_rooms_set_attendees($pdo, $id, $attendees);
                $ids[] = $id;
            }
            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }

        $rows = [];
        foreach ($ids as $id) { $r = ccrm_rooms_get_reservation($pdo, $id); if ($r) $rows[] = $r; }
        $projected = ccrm_rooms_project_reservations($pdo, $rows, $caps['seeMeetings'], $caps['manageOthers']);
        if ($attendees) {
            ccrm_rooms_notify($pdo, $attendees, [
                'kind' => 'room_attendee',
                'entityId' => $ids[0],
                'title' => $title,
                'body' => ccrm_rooms_when_label((string)$room['name'], $intervals[0][0], $intervals[0][1]) . (count($ids) > 1 ? ' (+' . (count($ids) - 1) . ')' : ''),
                'url' => '/#rooms/r/' . rawurlencode($ids[0]),
                'actorName' => (string)($user['name'] ?? ''),
            ], $userId);
        }
        ccrm_audit_log($pdo, $user, 'rooms.reservation_create', count($ids) . " reservation(s) of room {$roomId}: \"{$title}\"");
        return ccrm_rooms_result(true, 200, '', ['reservations' => $projected, 'skipped' => isset($conflicts) ? count($conflicts) : 0]);
    }

    /** True when the user booked it or may change other people's bookings. */
    function ccrm_rooms_may_change(array $caps, array $row, string $userId, ?array $partner = null): bool {
        if ($partner !== null) { // a partner instance changes only what it booked itself
            return (string)($row['partner_id'] ?? '') !== '' && (string)$row['partner_id'] === (string)$partner['id'];
        }
        if (!$caps['book']) return false;
        return (!empty($row['partner_id']) ? false : (string)$row['user_id'] === $userId) || $caps['manageOthers'];
    }

    /**
     * The rows an edit or cancel of $row touches for scope one / following / all. Occurrences
     * that have already ended stay as they were (history), except $row itself.
     */
    function ccrm_rooms_scope_rows(PDO $pdo, array $row, string $scopeName, bool $lock = false): array {
        $seriesId = (string)($row['series_id'] ?? '');
        if ($scopeName === 'one' || $seriesId === '') return [$row];
        $sql = "SELECT * FROM `room_reservations` WHERE `series_id` = ? AND (`ends_at` > ? OR `id` = ?)";
        $params = [$seriesId, ccrm_rooms_utc_sql(time()), (string)$row['id']];
        if ($scopeName === 'following') { $sql .= " AND `starts_at` >= ?"; $params[] = (string)$row['starts_at']; }
        $sql .= " ORDER BY `starts_at`" . ($lock ? ' FOR UPDATE' : '');
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll(PDO::FETCH_ASSOC) ?: [$row];
    }

    /**
     * Change a booking. $input may hold title, roomId, start, end, note, meetingId, attendeeIds;
     * $scopeName one | following | all. For a series the time-of-day, length and day shift of
     * the edited occurrence apply to every touched occurrence. Same error codes as create.
     */
    function ccrm_rooms_update(PDO $pdo, array $scope, array $user, string $id, array $input, string $scopeName = 'one', ?array $partner = null): array {
        $caps = $partner !== null ? ['view' => true, 'book' => true, 'manageOthers' => false, 'manageRooms' => false, 'seeMeetings' => false] : ccrm_rooms_caps($scope);
        if ($partner === null) {
            $peek = ccrm_rooms_get_reservation($pdo, $id);
            if ($peek && (!empty($peek['remote_id']) || !empty($peek['partner_id']))) {
                if (!empty($peek['partner_id'])) return ccrm_rooms_result(false, 403, 'forbidden'); // a partner's booking is the partner's to change
                require_once __DIR__ . '/rooms_remote_lib.php';
                return ccrm_rooms_remote_update($pdo, $scope, $user, $peek, $input, $scopeName);
            }
        }
        $userId = (string)($user['id'] ?? '');
        if (!in_array($scopeName, ['one', 'following', 'all'], true)) $scopeName = 'one';
        $settings = ccrm_rooms_load_settings($pdo);
        $now = time();

        $pdo->beginTransaction();
        try {
            $row = ccrm_rooms_get_reservation($pdo, $id, true);
            if (!$row) { $pdo->rollBack(); return ccrm_rooms_result(false, 404, 'not_found'); }
            if (!ccrm_rooms_may_change($caps, $row, $userId, $partner)) { $pdo->rollBack(); return ccrm_rooms_result(false, 403, 'forbidden'); }
            if ($partner !== null) unset($input['roomId'], $input['meetingId'], $input['attendeeIds']);
            $targetRoomId = trim((string)($input['roomId'] ?? $row['room_id']));
            $room = ccrm_rooms_lock_room($pdo, $targetRoomId);
            if (!$room) { $pdo->rollBack(); return ccrm_rooms_result(false, 404, 'not_found'); }
            if ($targetRoomId !== (string)$row['room_id']) ccrm_rooms_lock_room($pdo, (string)$row['room_id']);

            $oldStart = ccrm_rooms_ts_from_sql((string)$row['starts_at']);
            $oldEnd = ccrm_rooms_ts_from_sql((string)$row['ends_at']);
            $newStart = array_key_exists('start', $input) ? ccrm_rooms_parse_instant($input['start']) : $oldStart;
            $newEnd = array_key_exists('end', $input) ? ccrm_rooms_parse_instant($input['end']) : $oldEnd;
            if ($newStart === null || $newEnd === null) { $pdo->rollBack(); return ccrm_rooms_result(false, 422, 'invalid_input'); }
            $title = array_key_exists('title', $input) ? mb_substr(trim((string)$input['title']), 0, 255, 'UTF-8') : (string)$row['title'];
            if ($title === '') { $pdo->rollBack(); return ccrm_rooms_result(false, 422, 'invalid_input', ['message' => 'title is required.']); }
            $note = array_key_exists('note', $input) ? trim((string)$input['note']) : (string)($row['note'] ?? '');
            $meetingId = array_key_exists('meetingId', $input) ? ccrm_rooms_clean_meeting($pdo, $input['meetingId']) : ($row['meeting_id'] ?? null);
            $authorId = (string)$row['user_id'];
            $newAttendees = array_key_exists('attendeeIds', $input) ? ccrm_rooms_clean_attendees($pdo, $input['attendeeIds'], $authorId) : null;

            $targets = ccrm_rooms_scope_rows($pdo, $row, $scopeName, true);
            $timeChanged = $newStart !== $oldStart || $newEnd !== $oldEnd || $targetRoomId !== (string)$row['room_id'];
            $dayShift = ccrm_rooms_day_diff($oldStart, $newStart);
            $minute = ccrm_rooms_minute_of_day($newStart);
            $duration = $newEnd - $newStart;
            $plan = [];
            foreach ($targets as $t) {
                $ts = ccrm_rooms_ts_from_sql((string)$t['starts_at']);
                $te = ccrm_rooms_ts_from_sql((string)$t['ends_at']);
                if ((string)$t['id'] === (string)$row['id']) {
                    [$s, $e] = [$newStart, $newEnd];
                } elseif ($timeChanged) {
                    $s = ccrm_rooms_at_minute(ccrm_rooms_add_days(ccrm_rooms_day_start($ts), $dayShift), $minute);
                    $e = $s + $duration;
                } else {
                    [$s, $e] = [$ts, $te];
                }
                $plan[] = ['row' => $t, 's' => $s, 'e' => $e, 'oldS' => $ts];
            }
            if ($timeChanged) {
                foreach ($plan as $i => $p) {
                    // A running occurrence may keep its start; the edited one is checked with look-ahead.
                    $err = ccrm_rooms_validate($settings, $room, $p['s'], $p['e'], $now, $p['oldS'], (string)$p['row']['id'] !== (string)$row['id'] || $p['s'] === $p['oldS']);
                    if ($err) {
                        $pdo->rollBack();
                        return ccrm_rooms_result(false, 422, $err, ['maxMinutes' => (int)($room['max_minutes'] ?? 0) ?: null]);
                    }
                }
                $intervals = array_map(fn($p) => [$p['s'], $p['e']], $plan);
                $ignore = array_map(fn($p) => (string)$p['row']['id'], $plan);
                $conflicts = ccrm_rooms_find_conflicts($pdo, $targetRoomId, $intervals, $ignore);
                if ($conflicts) {
                    $described = ccrm_rooms_describe_conflicts($pdo, $intervals, $conflicts);
                    $pdo->rollBack();
                    return ccrm_rooms_result(false, 409, 'conflict', ['conflicts' => $described, 'total' => count($intervals)]);
                }
            }

            $oldAttendees = ccrm_rooms_load_attendees($pdo, [(string)$row['id']])[(string)$row['id']] ?? [];
            $upd = $pdo->prepare("UPDATE `room_reservations` SET `room_id` = ?, `title` = ?, `starts_at` = ?, `ends_at` = ?, `note` = ?, `meeting_id` = ?, `reminded_at` = ?, `updated_at` = ? WHERE `id` = ?");
            $nowSql = ccrm_rooms_utc_sql($now);
            foreach ($plan as $p) {
                $moved = $p['s'] !== $p['oldS'];
                $upd->execute([$targetRoomId, $title, ccrm_rooms_utc_sql($p['s']), ccrm_rooms_utc_sql($p['e']), $note !== '' ? $note : null,
                    $meetingId, $moved ? null : ($p['row']['reminded_at'] ?? null), $nowSql, (string)$p['row']['id']]);
                if ($newAttendees !== null) ccrm_rooms_set_attendees($pdo, (string)$p['row']['id'], $newAttendees);
            }
            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }

        $ids = array_map(fn($p) => (string)$p['row']['id'], $plan);
        $rows = [];
        foreach ($ids as $rid) { $r = ccrm_rooms_get_reservation($pdo, $rid); if ($r) $rows[] = $r; }
        if ($newAttendees !== null) {
            $added = array_values(array_diff($newAttendees, $oldAttendees));
            if ($added) {
                ccrm_rooms_notify($pdo, $added, [
                    'kind' => 'room_attendee',
                    'entityId' => (string)$row['id'],
                    'title' => $title,
                    'body' => ccrm_rooms_when_label((string)$room['name'], $newStart, $newEnd),
                    'url' => '/#rooms/r/' . rawurlencode((string)$row['id']),
                    'actorName' => (string)($user['name'] ?? ''),
                ], $userId);
            }
        }
        ccrm_audit_log($pdo, $user, 'rooms.reservation_update', count($ids) . " reservation(s) ({$scopeName}) from {$id}: \"{$title}\"");
        return ccrm_rooms_result(true, 200, '', ['reservations' => ccrm_rooms_project_reservations($pdo, $rows, $caps['seeMeetings'], $caps['manageOthers'])]);
    }

    // -------------------------------------------------------------------------------- rooms

    /** Create or update a room. Needs rooms.manage. */
    function ccrm_rooms_save_room(PDO $pdo, array $scope, array $user, array $input): array {
        $caps = ccrm_rooms_caps($scope);
        if (!$caps['manageRooms']) return ccrm_rooms_result(false, 403, 'forbidden');
        $name = mb_substr(trim((string)($input['name'] ?? '')), 0, 150, 'UTF-8');
        if ($name === '') return ccrm_rooms_result(false, 422, 'invalid_input', ['message' => 'name is required.']);
        $id = trim((string)($input['id'] ?? ''));
        $icon = (string)($input['icon'] ?? 'presentation');
        if (!in_array($icon, ccrm_rooms_icon_keys(), true)) $icon = 'presentation';
        $color = trim((string)($input['color'] ?? '#4f46e5'));
        if (!preg_match('/^#[0-9a-fA-F]{6}$/', $color)) $color = '#4f46e5';
        $capacity = (int)($input['capacity'] ?? 0);
        $capacity = $capacity > 0 ? min($capacity, 10000) : null;
        $max = (int)($input['maxMinutes'] ?? 0);
        $max = $max > 0 ? min($max, 1440) : null;
        $active = array_key_exists('active', $input) ? (!empty($input['active']) ? 1 : 0) : 1;
        $description = trim((string)($input['description'] ?? ''));
        // Booking rules of the room: an object stores its own, null goes back to the company rules,
        // absent keeps what the room has (older clients send no rules).
        $rulesGiven = array_key_exists('rules', $input);
        $rulesJson = $rulesGiven && is_array($input['rules']) ? json_encode(ccrm_rooms_normalize_settings($input['rules'])) : null;
        if ($rulesGiven) ccrm_rooms_ensure_rules_column($pdo);

        $existing = null;
        if ($id !== '') {
            $stmt = $pdo->prepare("SELECT * FROM `rooms` WHERE `id` = ?");
            $stmt->execute([$id]);
            $existing = $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
            if (!$existing) return ccrm_rooms_result(false, 404, 'not_found');
        }
        if ($existing && !empty($existing['external_url'])) {
            // Name, icon, colour, capacity and length come from the host; only "active" is local.
            $pdo->prepare("UPDATE `rooms` SET `active` = ? WHERE `id` = ?")->execute([$active, $id]);
            if ((int)$existing['active'] === 1 && $active === 0) ccrm_rooms_notify_room_disabled($pdo, $existing, $user);
            ccrm_audit_log($pdo, $user, 'rooms.room_update', "External room {$id} \"" . (string)$existing['name'] . "\" active={$active}");
        } elseif ($existing) {
            $pdo->prepare("UPDATE `rooms` SET `name` = ?, `description` = ?, `capacity` = ?, `max_minutes` = ?, `icon` = ?, `color` = ?, `active` = ? WHERE `id` = ?")
                ->execute([$name, $description !== '' ? $description : null, $capacity, $max, $icon, strtolower($color), $active, $id]);
            if ((int)$existing['active'] === 1 && $active === 0) {
                ccrm_rooms_notify_room_disabled($pdo, $existing, $user);
            }
            if ($rulesGiven) $pdo->prepare("UPDATE `rooms` SET `rules_json` = ? WHERE `id` = ?")->execute([$rulesJson, $id]);
            ccrm_audit_log($pdo, $user, 'rooms.room_update', "Room {$id} \"{$name}\"");
        } else {
            $id = ccrm_rooms_uid('rm');
            $sort = (int)$pdo->query("SELECT COALESCE(MAX(`sort_order`), -1) + 1 FROM `rooms`")->fetchColumn();
            $pdo->prepare("INSERT INTO `rooms` (`id`, `name`, `description`, `capacity`, `max_minutes`, `icon`, `color`, `active`, `sort_order`, `created_by`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
                ->execute([$id, $name, $description !== '' ? $description : null, $capacity, $max, $icon, strtolower($color), $active, $sort, (string)($user['id'] ?? '')]);
            if ($rulesJson !== null) $pdo->prepare("UPDATE `rooms` SET `rules_json` = ? WHERE `id` = ?")->execute([$rulesJson, $id]);
            ccrm_audit_log($pdo, $user, 'rooms.room_create', "Room {$id} \"{$name}\"");
        }
        $stmt = $pdo->prepare("SELECT * FROM `rooms` WHERE `id` = ?");
        $stmt->execute([$id]);
        return ccrm_rooms_result(true, 200, '', ['room' => ccrm_rooms_project_room($stmt->fetch(PDO::FETCH_ASSOC))]);
    }

    /** Authors of a switched-off room's future bookings learn that theirs stay but no new ones can be made. */
    function ccrm_rooms_notify_room_disabled(PDO $pdo, array $room, array $actor): void {
        $stmt = $pdo->prepare("SELECT DISTINCT `user_id` FROM `room_reservations` WHERE `room_id` = ? AND `starts_at` > ?");
        $stmt->execute([(string)$room['id'], ccrm_rooms_utc_sql(time())]);
        $ids = $stmt->fetchAll(PDO::FETCH_COLUMN);
        if (!$ids) return;
        ccrm_rooms_notify($pdo, $ids, [
            'kind' => 'room_disabled',
            'entityId' => (string)$room['id'],
            'title' => (string)$room['name'],
            'body' => '',
            'url' => '/#rooms/mine',
            'actorName' => (string)($actor['name'] ?? ''),
        ], (string)($actor['id'] ?? ''));
    }

    /** Persist a new order of rooms (ids in display order). */
    function ccrm_rooms_reorder(PDO $pdo, array $scope, array $user, $ids): array {
        if (!ccrm_rooms_caps($scope)['manageRooms']) return ccrm_rooms_result(false, 403, 'forbidden');
        if (!is_array($ids)) return ccrm_rooms_result(false, 422, 'invalid_input');
        $upd = $pdo->prepare("UPDATE `rooms` SET `sort_order` = ? WHERE `id` = ?");
        foreach (array_values($ids) as $i => $id) $upd->execute([$i, (string)$id]);
        return ccrm_rooms_result(true, 200);
    }

    // -------------------------------------------------------------------------------- reminders

    /**
     * "In 15 minutes: …" for the booker and the attendees of every booking starting within
     * the next 15 minutes that has not been reminded yet. Called from api/cron.php and,
     * throttled, after sync.php polls. Returns how many bookings were reminded.
     */
    function ccrm_rooms_process_reminders(PDO $pdo, ?int $nowTs = null): int {
        if (!ccrm_table_exists($pdo, 'room_reservations') || !ccrm_rooms_is_module_enabled($pdo)) return 0;
        $now = $nowTs ?? time();
        $stmt = $pdo->prepare(
            "SELECT r.*, rm.`name` AS room_name FROM `room_reservations` r JOIN `rooms` rm ON rm.`id` = r.`room_id`
             WHERE r.`reminded_at` IS NULL AND r.`partner_id` IS NULL AND r.`starts_at` > ? AND r.`starts_at` <= ? ORDER BY r.`starts_at` LIMIT 200"
        );
        $stmt->execute([ccrm_rooms_utc_sql($now), ccrm_rooms_utc_sql($now + 15 * 60)]);
        $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);
        if (!$rows) return 0;
        $mark = $pdo->prepare("UPDATE `room_reservations` SET `reminded_at` = ? WHERE `id` = ? AND `reminded_at` IS NULL");
        $attendees = ccrm_rooms_load_attendees($pdo, array_map(fn($r) => (string)$r['id'], $rows));
        $count = 0;
        foreach ($rows as $r) {
            $mark->execute([ccrm_rooms_utc_sql($now), (string)$r['id']]);
            if ($mark->rowCount() === 0) continue; // another worker took it
            $s = ccrm_rooms_ts_from_sql((string)$r['starts_at']);
            $e = ccrm_rooms_ts_from_sql((string)$r['ends_at']);
            ccrm_rooms_notify($pdo, array_merge([(string)$r['user_id']], $attendees[(string)$r['id']] ?? []), [
                'kind' => 'room_reminder',
                'entityId' => (string)$r['id'],
                'title' => (string)$r['title'],
                'body' => ccrm_rooms_when_label((string)$r['room_name'], $s, $e),
                'url' => '/#rooms/r/' . rawurlencode((string)$r['id']),
                'actorName' => '',
            ]);
            $count++;
        }
        return $count;
    }

    /** At most once a minute across requests; runs after the response (see sync.php). Never throws. */
    function ccrm_rooms_maybe_process_reminders(PDO $pdo): void {
        $fh = null;
        try {
            $file = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'ccrm-room-reminders-' . md5(__DIR__) . '.stamp';
            $fh = @fopen($file, 'c+');
            if (!$fh || !flock($fh, LOCK_EX | LOCK_NB)) return;
            $last = (int)stream_get_contents($fh);
            if (time() - $last < 60) return;
            ftruncate($fh, 0);
            rewind($fh);
            fwrite($fh, (string)time());
            fflush($fh);
            ccrm_rooms_process_reminders($pdo);
        } catch (\Throwable $e) {
            error_log('[ccrm room reminders] ' . $e->getMessage());
        } finally {
            if ($fh) { flock($fh, LOCK_UN); fclose($fh); }
        }
    }
}
