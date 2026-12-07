<?php
/**
 * Offline checks for the Meeting rooms booking rules (api/rooms_lib.php). No database.
 * The same cases as src/utils/roomBooking.test.ts, so the browser and the server agree.
 * Run:  php scripts/test-meeting-rooms.php   (npm run test:meeting-rooms)
 */
chdir(dirname(__DIR__));
date_default_timezone_set('Europe/Bratislava');
require_once __DIR__ . '/../public/api/rooms_lib.php';

$fails = 0;
$same = function (string $name, $actual, $expected) use (&$fails) {
    $ok = $actual === $expected;
    echo ($ok ? "ok   " : "FAIL ") . $name . "\n";
    if (!$ok) {
        $fails++;
        echo "       expected " . json_encode($expected) . "\n       actual   " . json_encode($actual) . "\n";
    }
};
$at = fn(int $y, int $mo, int $d, int $h = 0, int $mi = 0): int => (new DateTimeImmutable(sprintf('%04d-%02d-%02d %02d:%02d:00', $y, $mo, $d, $h, $mi)))->getTimestamp();
$day = fn(int $ts): string => ccrm_rooms_local($ts)->format('Y-m-d');

$rules = ccrm_rooms_default_settings();
$room = ['active' => 1, 'max_minutes' => 120];
$now = $at(2026, 12, 7, 10, 20); // Monday
$v = fn(int $s, int $e, array $r = null, array $set = null, ?int $existing = null, bool $skip = false) =>
    ccrm_rooms_validate($set ?? $rules, $r ?? $room, $s, $e, $now, $existing, $skip);

// ---- validation -------------------------------------------------------------------------
$same('a free slot today is fine', $v($at(2026, 12, 7, 11), $at(2026, 12, 7, 12)), null);
$same('end before start', $v($at(2026, 12, 7, 12), $at(2026, 12, 7, 11)), 'invalid_range');
$same('earlier today is past', $v($at(2026, 12, 7, 9), $at(2026, 12, 7, 10)), 'in_past');
$same('the slot in progress may be booked', $v($at(2026, 12, 7, 10), $at(2026, 12, 7, 11)), null);
$same('longer than the room allows', $v($at(2026, 12, 7, 11), $at(2026, 12, 7, 13, 30)), 'too_long');
$same('before opening', $v($at(2026, 12, 8, 7, 30), $at(2026, 12, 8, 8, 30)), 'outside_hours');
$same('past closing', $v($at(2026, 12, 7, 17, 30), $at(2026, 12, 7, 18, 30)), 'outside_hours');
$same('ending at closing time', $v($at(2026, 12, 7, 17), $at(2026, 12, 7, 18)), null);
$same('weekend', $v($at(2026, 12, 12, 10), $at(2026, 12, 12, 11)), 'weekend');
$same('weekend allowed', $v($at(2026, 12, 12, 11), $at(2026, 12, 12, 12), null, ['allowWeekends' => true] + $rules), null);
$same('beyond the look-ahead window', $v($at(2027, 1, 18, 10), $at(2027, 1, 18, 11)), 'too_far_ahead');
$same('series occurrences skip look-ahead', $v($at(2027, 1, 18, 10), $at(2027, 1, 18, 11), null, null, null, true), null);
$same('inactive room', $v($at(2026, 12, 7, 11), $at(2026, 12, 7, 12), ['active' => 0, 'max_minutes' => 120]), 'room_inactive');
$same('a running booking keeps its past start', $v($at(2026, 12, 7, 9, 30), $at(2026, 12, 7, 11), null, null, $at(2026, 12, 7, 9, 30)), null);
$same('no limit when max is 0', $v($at(2026, 12, 7, 11), $at(2026, 12, 7, 17), ['active' => 1, 'max_minutes' => 0]), null);
$same('across midnight is outside hours', $v($at(2026, 12, 8, 17), $at(2026, 12, 9, 9), ['active' => 1, 'max_minutes' => 0], ['closeMinute' => 1440] + $rules), 'outside_hours');

// ---- settings ---------------------------------------------------------------------------
$same('settings fall back to defaults', ccrm_rooms_normalize_settings(null), $rules);
$same('closing before opening resets the hours', ccrm_rooms_normalize_settings(['openMinute' => 900, 'closeMinute' => 600]), $rules);
$same('step is one of 15/30/60', ccrm_rooms_normalize_settings(['stepMinutes' => 7])['stepMinutes'], 30);
$same('look-ahead is clamped', ccrm_rooms_normalize_settings(['maxDaysAhead' => 9999])['maxDaysAhead'], 365);

// ---- recurrence -------------------------------------------------------------------------
$rule = ccrm_rooms_normalize_rule(['freq' => 'weekly', 'weekdays' => [3, 1, 9], 'until' => '2026-12-21']);
$same('rule normalised', $rule, ['freq' => 'weekly', 'weekdays' => [1, 3], 'until' => '2026-12-21']);
$same('a rule without an end is no rule', ccrm_rooms_normalize_rule(['freq' => 'daily']), null);
$same('an unknown frequency is no rule', ccrm_rooms_normalize_rule(['freq' => 'yearly', 'count' => 3]), null);
$occ = ccrm_rooms_expand_recurrence($at(2026, 12, 7, 11), $at(2026, 12, 7, 12), $rule, false);
$same('weekly Mon+Wed until 21. 12.', array_map(fn($o) => $day($o[0]), $occ), ['2026-12-07', '2026-12-09', '2026-12-14', '2026-12-16', '2026-12-21']);
$same('local time kept', array_unique(array_map(fn($o) => ccrm_rooms_local($o[0])->format('G:i') . '-' . ccrm_rooms_local($o[1])->format('G:i'), $occ)), ['11:00-12:00']);
$thu = [$at(2026, 12, 10, 9), $at(2026, 12, 10, 10)];
$same('daily skips the weekend', array_map(fn($o) => $day($o[0]), ccrm_rooms_expand_recurrence($thu[0], $thu[1], ['freq' => 'daily', 'count' => 4], false)),
    ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15']);
$same('every 2 weeks', array_map(fn($o) => $day($o[0]), ccrm_rooms_expand_recurrence($thu[0], $thu[1], ['freq' => 'biweekly', 'count' => 3], false)),
    ['2026-12-10', '2026-12-24', '2027-01-07']);
$same('monthly on the 29th skips February', array_map(fn($o) => $day($o[0]), ccrm_rooms_expand_recurrence($at(2027, 1, 29, 9), $at(2027, 1, 29, 10), ['freq' => 'monthly', 'until' => '2027-05-31'], true)),
    ['2027-01-29', '2027-03-29', '2027-04-29', '2027-05-29']);
$same('at most 200 occurrences', count(ccrm_rooms_expand_recurrence($thu[0], $thu[1], ['freq' => 'daily', 'count' => 200], true)), 200);
$dst = ccrm_rooms_expand_recurrence($at(2027, 3, 22, 9), $at(2027, 3, 22, 10), ['freq' => 'weekly', 'count' => 2], false);
$same('across the DST change the wall clock stays 9:00', ccrm_rooms_local($dst[1][0])->format('Y-m-d G:i'), '2027-03-29 9:00');

// ---- instants ---------------------------------------------------------------------------
$same('ISO with Z', ccrm_rooms_parse_instant('2026-12-07T10:00:00Z'), $at(2026, 12, 7, 11));
$same('epoch ms', ccrm_rooms_parse_instant(1796637600000), 1796637600);
$same('local wall clock without a zone', ccrm_rooms_parse_instant('2026-12-07 11:00'), $at(2026, 12, 7, 11));
$same('garbage', ccrm_rooms_parse_instant('soon'), null);
$same('UTC round trip', ccrm_rooms_iso(ccrm_rooms_utc_sql($at(2026, 12, 7, 11))), '2026-12-07T10:00:00Z');

echo $fails === 0 ? "\nAll meeting-room checks passed.\n" : "\n{$fails} check(s) failed.\n";
exit($fails === 0 ? 0 : 1);
