<?php
/**
 * ccrm_format_date() must give the same text as formatDateLocalized() in src/utils/localTime.ts
 * (the expected values below are the ones src/utils/localTime.test.ts asserts), and a notification
 * body written once must read correctly for a recipient of every language.
 *
 *   php scripts/test/format-date-parity.php
 */
require_once __DIR__ . '/../../public/api/notifications_lib.php';

$fail = 0;
$check = function (string $label, $actual, $expected) use (&$fail): void {
    if ($actual === $expected) {
        echo "ok   $label\n";
        return;
    }
    $fail++;
    echo "FAIL $label\n  expected: " . var_export($expected, true) . "\n  actual:   " . var_export($actual, true) . "\n";
};

$check('sk', ccrm_format_date('2026-12-03', 'sk'), '3. 12. 2026');
$check('hu', ccrm_format_date('2026-12-03', 'hu'), '2026. 12. 03.');
$check('en', ccrm_format_date('2026-12-03', 'en'), '03/12/2026');
$check('sk with time', ccrm_format_date('2026-12-03 09:30:45', 'sk'), '3. 12. 2026 09:30');
$check('hu with T time', ccrm_format_date('2026-12-03T09:30', 'hu'), '2026. 12. 03. 09:30');
$check('not a date', ccrm_format_date('soon', 'sk'), 'soon');
$check('impossible date', ccrm_format_date('2026-02-31', 'sk'), '2026-02-31');
$check('empty', ccrm_format_date(null, 'sk'), '');

$body = 'qqqq · ' . ccrm_notif_date_token('2026-12-03');
$check('token body sk', ccrm_notif_localize_text($body, 'sk'), 'qqqq · 3. 12. 2026');
$check('token body hu', ccrm_notif_localize_text($body, 'hu'), 'qqqq · 2026. 12. 03.');
$check('token body en', ccrm_notif_localize_text($body, 'en'), 'qqqq · 03/12/2026');
$check('plain text untouched', ccrm_notif_localize_text('wrote 2026-12-03 in the text', 'sk'), 'wrote 2026-12-03 in the text');
$check('empty token', ccrm_notif_date_token(''), '');

exit($fail > 0 ? 1 : 0);
