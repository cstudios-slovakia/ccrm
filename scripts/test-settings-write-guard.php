<?php
/**
 * public/api/settings_write_guard.php: a save may not reset a stored setting unless the tab proves it
 * loaded it (docs/SYNC-SAFETY.md, phase 4). Needs no database:
 *   php scripts/test-settings-write-guard.php      (npm run test:settings-guard)
 */
date_default_timezone_set('Europe/Bratislava');
$root = dirname(__DIR__) . '/public/api';
require_once $root . '/schema.php';
require_once $root . '/auth.php';
require_once $root . '/read_scope.php';
require_once $root . '/lead_attributes.php';
require_once $root . '/settings_write_guard.php';
if (!function_exists('ccrm_normalize_financial_trend')) {
    // sync.php owns it; the guard only needs "nothing stored" to look like an empty trend.
    function ccrm_normalize_financial_trend($raw) { return ['weeklyBankBalances' => (object)[], 'currentBankBalance' => null]; }
}

$fails = 0;
$check = function (string $name, bool $ok, $detail = '') use (&$fails): void {
    if (!$ok) $fails++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . ($ok ? '' : "\n       " . (is_string($detail) ? $detail : json_encode($detail, JSON_UNESCAPED_UNICODE))) . "\n";
};
$j = fn($v) => json_encode($v, JSON_UNESCAPED_UNICODE);

$custom = $j(['nový', 'obhliadka', 'ponuka', 'vyhral', 'prehral', 'servis']);
$skDefault = $j(ccrm_default_lists('sk')['leadStates']);
$enDefault = $j(ccrm_default_lists('en')['leadStates']);

// --- what counts as a reset
$check('the install default list over a custom one is a reset (any language)', ccrm_settings_looks_like_reset('LEAD_STATES', $custom, $skDefault) && ccrm_settings_looks_like_reset('LEAD_STATES', $custom, $enDefault));
$check('an empty list over a custom one is a reset', ccrm_settings_looks_like_reset('LEAD_SOURCES', $j(['web', 'fb']), '[]'));
$check('an empty map over a filled one is a reset', ccrm_settings_looks_like_reset('LEAD_STATE_COLORS', $j(['a' => '#fff']), '{}'));
$check('a different real list is not a reset', !ccrm_settings_looks_like_reset('LEAD_STATES', $custom, $j(['nový', 'obhliadka', 'ponuka', 'vyhral', 'prehral', 'servis', 'archív'])));
$check('the same value is not a reset', !ccrm_settings_looks_like_reset('LEAD_STATES', $custom, $custom));
$check('the same value written in another order of keys is not a reset', !ccrm_settings_looks_like_reset('LEAD_STATE_COLORS', '{"a":"#fff","b":"#000"}', '{"b":"#000","a":"#fff"}'));
$check('writing defaults over defaults is not a reset (nothing configured)', !ccrm_settings_looks_like_reset('LEAD_STATES', $skDefault, $enDefault));
$check('the finance mode going back to the default is a reset', ccrm_settings_looks_like_reset('FINANCIAL_MODE', 'simplified', 'connected'));
$check('an empty simplified table over a filled one is a reset', ccrm_settings_looks_like_reset('FINANCIAL_SIMPLIFIED_TABLE', $j(['rows' => [['a' => 5]]]), '[]'));
$trendStored = $j(['weeklyBankBalances' => ['2026-12-07' => 1200.5, '2026-12-14' => 900.0], 'currentBankBalance' => 900.0]);
$check('empty bank balances over stored ones are a reset', ccrm_settings_looks_like_reset('FINANCIAL_TREND', $trendStored, $j(['weeklyBankBalances' => (object)[], 'currentBankBalance' => null])));
$integrations = $j(['a' => '1', 'b' => '2', 'c' => '3', 'd' => '4', 'e' => '5', 'f' => '6', 'g' => '7', 'h' => '8']);
$check('an integrations blob that lost most of its content is a reset', ccrm_settings_looks_like_reset('INTEGRATIONS_CONFIG', $integrations, $j(['a' => '1', 'b' => '', 'c' => '', 'd' => ''])));
$check('an integrations blob that changed one value is not', !ccrm_settings_looks_like_reset('INTEGRATIONS_CONFIG', $integrations, $j(['a' => '1', 'b' => '2', 'c' => '3', 'd' => '4', 'e' => '5', 'f' => '6', 'g' => '7', 'h' => 'new'])));

// --- proof of load
$versions = ccrm_settings_versions(['LEAD_STATES' => $custom, 'DIVISIONS' => '[]']);
$check('versions are the SHA-1 of the stored text', $versions['LEAD_STATES'] === sha1($custom));
$check('a reset without the stored version is refused', !ccrm_settings_write_allowed('LEAD_STATES', $custom, $skDefault, null));
$check('a reset with an empty base is refused', !ccrm_settings_write_allowed('LEAD_STATES', $custom, $skDefault, []));
$check('a reset with another version of the key is refused (a colleague changed it since)', !ccrm_settings_write_allowed('LEAD_STATES', $custom, $skDefault, ['LEAD_STATES' => sha1('["x"]')]));
$check('a reset with the version of ANOTHER key is refused', !ccrm_settings_write_allowed('LEAD_STATES', $custom, $skDefault, ['DIVISIONS' => $versions['LEAD_STATES']]));
$check('a reset with the stored version is written (the user emptied the list on purpose)', ccrm_settings_write_allowed('LEAD_STATES', $custom, $skDefault, $versions));
$check('an ordinary edit needs no proof', ccrm_settings_write_allowed('LEAD_STATES', $custom, $j(['nový', 'hotovo']) . '', null) === !ccrm_settings_looks_like_reset('LEAD_STATES', $custom, $j(['nový', 'hotovo'])));
$check('a value never stored may be written by anyone', ccrm_settings_write_allowed('LEAD_STATES', null, $skDefault, null));

// --- the report
$skipped = []; $conflicts = [];
ccrm_settings_refuse_reset('LEAD_STATES', $skipped, $conflicts);
ccrm_settings_refuse_reset('LEAD_STATES', $skipped, $conflicts);
$check('a refusal is reported through the skip channel and conflicts, once per tag', $skipped === ['settings:LEAD_STATES'] && $conflicts['settings'][0] === 'LEAD_STATES', [$skipped, $conflicts]);

echo $fails ? "\n$fails FAILED\n" : "\nAll settings guard checks passed.\n";
exit($fails ? 1 : 0);
