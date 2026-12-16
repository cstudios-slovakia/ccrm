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
$check('a version is a keyed hash of the stored text: stable, 64 hex, not the plain SHA-1 (a guessed secret cannot be confirmed)',
    $versions['LEAD_STATES'] === ccrm_setting_version($custom) && preg_match('/^[0-9a-f]{64}$/', $versions['LEAD_STATES']) === 1 && $versions['LEAD_STATES'] !== sha1($custom) && $versions['LEAD_STATES'] !== hash('sha256', $custom));
$check('a reset without the stored version is refused', !ccrm_settings_write_allowed('LEAD_STATES', $custom, $skDefault, null));
$check('a reset with an empty base is refused', !ccrm_settings_write_allowed('LEAD_STATES', $custom, $skDefault, []));
$check('a reset with another version of the key is refused (a colleague changed it since)', !ccrm_settings_write_allowed('LEAD_STATES', $custom, $skDefault, ['LEAD_STATES' => ccrm_setting_version('["x"]')]));
$check('a reset with the version of ANOTHER key is refused', !ccrm_settings_write_allowed('LEAD_STATES', $custom, $skDefault, ['DIVISIONS' => $versions['LEAD_STATES']]));
$check('a reset with the stored version is written (the user emptied the list on purpose)', ccrm_settings_write_allowed('LEAD_STATES', $custom, $skDefault, $versions));
$check('an ordinary edit needs no proof when the save carries a base map', ccrm_settings_write_allowed('LEAD_STATES', $custom, $j(['nový', 'obhliadka', 'ponuka', 'vyhral', 'prehral', 'servis', 'hotovo']), []));
$check('a value never stored may be written by a tab that carries a base map (an empty one: "nothing stored")', ccrm_settings_write_allowed('LEAD_STATES', null, $skDefault, []));

// --- an older bundle sends no base at all: nothing may change, whether or not the value looks like a reset
$colors = $j(['todo' => '#111', 'doing' => '#222']);
$check('without any base a changed map of non-default colours is refused', !ccrm_settings_write_allowed('TASK_STATE_COLORS', $colors, $j(['todo' => '#999', 'doing' => '#222']), null));
$check('without any base a changed list is refused even when it is no reset', !ccrm_settings_write_allowed('LEAD_STATES', $custom, $j(['nový', 'obhliadka', 'ponuka', 'vyhral', 'prehral', 'servis', 'hotovo']), null));
$check('without any base a value never stored is refused too (the tab is told to reload)', !ccrm_settings_write_allowed('LEAD_STATES', null, $skDefault, null));
$check('without any base the value the key already holds is no change', ccrm_settings_write_allowed('LEAD_STATES', $custom, $custom, null) && ccrm_settings_write_allowed('LEAD_STATES', $custom, $j(json_decode($custom, true)), null));
$check('a key missing from the base means "absent": accepted while the key is absent, a plain edit while it is stored', ccrm_settings_write_allowed('DIVISIONS', null, $j(['A']), ['LEAD_STATES' => 'x']) && ccrm_settings_write_allowed('DIVISIONS', $j(['B']), $j(['A', 'B']), ['LEAD_STATES' => 'x']));
$check('but "absent" is no proof for a reset of a stored key', !ccrm_settings_write_allowed('DIVISIONS', $j(['B', 'C']), '[]', ['LEAD_STATES' => 'x']));

// --- an older bundle echoing the defaults of keys the install never stored: skipped quietly, no conflict
$check('a base-less echo of the install default of a never-stored key is a quiet skip', ccrm_settings_default_echo('LEAD_STATES', null, $skDefault, null) && ccrm_settings_default_echo('LEAD_STATES', null, $enDefault, null));
$check('a base-less empty value for a never-stored key is a quiet skip', ccrm_settings_default_echo('CUSTOM_LABELS', null, '{}', null) && ccrm_settings_default_echo('DIVISIONS', null, '[]', null));
$check('a base-less REAL value for a never-stored key is still refused (it is an edit)', !ccrm_settings_default_echo('LEAD_STATES', null, $custom, null));
$check('a stored key, or a save that carries a base, is never a quiet skip', !ccrm_settings_default_echo('LEAD_STATES', $custom, $skDefault, null) && !ccrm_settings_default_echo('LEAD_STATES', null, $skDefault, []));
$skipped = []; $conflicts = [];
ccrm_settings_refuse_reset('LEAD_STATES', $skipped, $conflicts, null, null, 'settings.reset_refused', [null, $skDefault, null]);
$check('the quiet skip raises no tag and no conflict', $skipped === [] && $conflicts === [], [$skipped, $conflicts]);
ccrm_settings_refuse_reset('LEAD_STATES', $skipped, $conflicts, null, null, 'settings.reset_refused', [null, $custom, null]);
$check('a refusal with the same context still reports', $skipped === ['settings:LEAD_STATES'], $skipped);

// --- roles: a save that sends back exactly the registry the tab loaded changes nothing and conflicts with nothing
$rolesLoaded = $j([['name' => 'Admin'], ['name' => 'Redaktor', 'permissions' => ['leads' => 'view']]]);
$check('echoes_base: the text the tab loaded matches its version, another text does not', ccrm_settings_echoes_base('ROLES_RBAC', [$rolesLoaded], ['ROLES_RBAC' => ccrm_setting_version($rolesLoaded)])
    && ccrm_settings_echoes_base('ROLES_RBAC', ['x', $rolesLoaded], ['ROLES_RBAC' => ccrm_setting_version($rolesLoaded)])
    && !ccrm_settings_echoes_base('ROLES_RBAC', [$j([['name' => 'Admin']])], ['ROLES_RBAC' => ccrm_setting_version($rolesLoaded)])
    && !ccrm_settings_echoes_base('ROLES_RBAC', [$rolesLoaded], null) && !ccrm_settings_echoes_base('ROLES_RBAC', [$rolesLoaded], []));

// --- the role registry needs the stored version for ANY change, never a guess about the value
$rolesStored = $j([['name' => 'Admin'], ['name' => 'Redaktor', 'permissions' => ['leads' => 'view']]]);
$rolesNew = $j([['name' => 'Admin'], ['name' => 'Redaktor', 'permissions' => ['leads' => 'edit']]]);
$check('roles: a change without the stored version is refused, with it written, twice in a row',
    !ccrm_settings_write_allowed_versioned('ROLES_RBAC', $rolesStored, $rolesNew, null) && !ccrm_settings_write_allowed_versioned('ROLES_RBAC', $rolesStored, $rolesNew, [])
    && !ccrm_settings_write_allowed_versioned('ROLES_RBAC', $rolesStored, $rolesNew, ['ROLES_RBAC' => ccrm_setting_version($rolesNew)])
    && ccrm_settings_write_allowed_versioned('ROLES_RBAC', $rolesStored, $rolesNew, ['ROLES_RBAC' => ccrm_setting_version($rolesStored)])
    && ccrm_settings_write_allowed_versioned('ROLES_RBAC', $rolesNew, $rolesStored, ['ROLES_RBAC' => ccrm_setting_version($rolesNew)]));
$check('roles: never stored is writable, the same value is no change', ccrm_settings_write_allowed_versioned('ROLES_RBAC', null, $rolesNew, null) && ccrm_settings_write_allowed_versioned('ROLES_RBAC', $rolesNew, $rolesNew, null));

// --- who is told which versions
$stored = ['LEAD_STATES' => $custom, 'DIVISIONS' => '[]', 'VAPID_KEYS' => '{"private":"x"}', 'GITHUB_WEBHOOK_SECRET' => 'shh', 'ROLES_RBAC' => $rolesStored, 'EMPLOYEE_SETTINGS' => '{}', 'FINANCIAL_MODE' => 'simplified', 'INTEGRATIONS_CONFIG' => '{"k":"enc:v1:x"}'];
$admin = ccrm_settings_versions($stored, ['isAdmin' => true, 'permissions' => []]);
$check('an administrator gets the keys of the app, never a secret-bearing row that is no setting', isset($admin['LEAD_STATES'], $admin['ROLES_RBAC'], $admin['EMPLOYEE_SETTINGS'], $admin['FINANCIAL_MODE'], $admin['INTEGRATIONS_CONFIG']) && !isset($admin['VAPID_KEYS']) && !isset($admin['GITHUB_WEBHOOK_SECRET']), array_keys($admin));
$pipeline = ccrm_settings_versions($stored, ['isAdmin' => false, 'permissions' => ['pipeline_stages' => 'edit']]);
$check('a person with one settings permission gets only what it covers (no roles, no integrations, no finance, no employees)', array_keys($pipeline) === ['LEAD_STATES'], array_keys($pipeline));
$nobody = ccrm_settings_versions($stored, ['isAdmin' => false, 'permissions' => []]);
$check('a person who writes no setting gets no version', $nobody === [], array_keys($nobody));
$written = ccrm_settings_written_versions($stored, ['LEAD_STATES' => true, 'MISSING' => true]);
$check('the versions of the keys a save wrote come back, a key that is not stored is left out', array_keys($written) === ['LEAD_STATES'] && $written['LEAD_STATES'] === ccrm_setting_version($custom));
$check('the write keys come from one list', ccrm_settings_block_keys(['isAdmin' => true, 'permissions' => []]) === array_values(array_unique(array_merge(...array_values(ccrm_settings_keys_by_permission())))));

// --- the report
$skipped = []; $conflicts = [];
ccrm_settings_refuse_reset('LEAD_STATES', $skipped, $conflicts);
ccrm_settings_refuse_reset('LEAD_STATES', $skipped, $conflicts);
$check('a refusal is reported through the skip channel and conflicts, once per tag', $skipped === ['settings:LEAD_STATES'] && $conflicts['settings'][0] === 'LEAD_STATES', [$skipped, $conflicts]);

echo $fails ? "\n$fails FAILED\n" : "\nAll settings guard checks passed.\n";
exit($fails ? 1 : 0);
