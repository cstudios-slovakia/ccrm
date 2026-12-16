<?php
/**
 * A save may not reset a stored setting unless the tab proves it loaded it (docs/SYNC-SAFETY.md, phase 4).
 *
 * The 2026-12-14 and 2026-12-15 pushes that wiped records also reset about twenty stored settings to the
 * install defaults (pipeline stages, sources, divisions, project and ticket statuses, the integrations
 * configuration) and, a day before, the finance mode, the simplified table and the bank balances. A save
 * carries the whole settings block, so a tab holding defaults (not loaded yet, signed in again, a closure
 * older than the last pull) overwrote what the install had configured, silently.
 *
 * The server hands every client the version of each stored setting it may write (`settingsVersions`: a keyed hash of the
 * stored text) with the data it pulls, and the client echoes them back in its save (`settingsBase`). A write
 * that would REPLACE a stored value by one that looks like a reset is applied only when the echoed version
 * of that key is the stored one: the tab saw the value it is about to replace. Otherwise the key is skipped,
 * reported like any refused write (`settings:<KEY>` in permissionSkipped, `conflicts.settings`) and the tab
 * pulls again. Changing a value to another real value never needs the proof, and "the user emptied the
 * list" stays possible: a tab that loaded the current value carries the proof.
 *
 * A save that carries no `settingsBase` at all comes from an older bundle (or a script): it cannot prove
 * anything, so every setting it would CHANGE is refused, whether or not the value looks like a reset (a map of
 * defaults such as the task state colours is no recognisable reset). A tab of the current build always sends the
 * map, empty when nothing is stored yet; a key missing from it means "absent", and is accepted only while the key
 * is absent on the server too.
 *
 * "Looks like a reset" (ccrm_settings_looks_like_reset):
 *   - the new value is empty (no list, no map, no text), or
 *   - it is the install default of that key (any of the three languages' lists, a normalizer given nothing), or
 *   - it keeps less than half of the filled-in values of the stored one (the integrations configuration,
 *     whose stored text carries encrypted secrets and so is compared by what it holds, not by its bytes).
 */

/**
 * The version of one stored setting. Not a plain hash of the text: a stored blob can hold a secret in the clear
 * (the Toggl / Clockify credentials) and the version goes to every signed-in person who may write the key, so a
 * plain hash would confirm a guessed secret. A keyed hash (the install's secret key) cannot be tested offline.
 */
function ccrm_setting_version(string $raw): string {
    $key = function_exists('ccrm_secret_key') ? ccrm_secret_key() : '';
    return hash_hmac('sha256', $raw, hash('sha256', $key . '|settings-version-v1', true));
}

/**
 * The stored settings (key => text) a tab may write, by the permission that covers them. The single list the save
 * (sync.php) checks and the versions are handed out by, so a version is never given for a key the person could
 * not send. Secret-bearing rows that are no setting of the app (VAPID_KEYS, GITHUB_WEBHOOK_SECRET, ...) are in no list.
 */
function ccrm_settings_keys_by_permission(): array {
    $tasks = ['TASK_STATES', 'TASK_STATE_COLORS', 'TASK_STATE_TIMER_ACTIONS'];
    $leadCategories = ['LEAD_CATEGORIES', 'LEAD_CATEGORY_IDS', 'LEAD_CATEGORY_COLORS'];
    return [
        'general_config' => array_merge(['SYSTEM_NAME', 'SYSTEM_LANGUAGE', 'SYSTEM_CURRENCY'], $tasks, [
            'CUSTOM_LABELS', 'COMPANY_BILLING_SETTINGS', 'INVOICING_INTEGRATIONS',
            'PROJECT_AUTO_CREATE', 'PROJECT_STATUSES', 'OFFER_STATUSES', 'INVOICE_STATUSES', 'ORDER_STATUSES', 'PRICE_LEVELS', 'TASK_SETTINGS',
            'TICKET_STATUSES', 'TICKET_SETTINGS', 'LEAD_ATTRIBUTES',
        ]),
        'pipeline_stages' => array_merge(['LEAD_STATES', 'LEAD_CATEGORIES', 'LEAD_CATEGORY_IDS',
            'LEAD_STATE_COLORS', 'LEAD_CATEGORY_COLORS', 'LEAD_STAGE_GROUPS', 'LEAD_STATE_PARENTS', 'LEAD_STATE_FOLLOWUP',
            'LEAD_STATE_SLA', 'LEAD_ASSIGNMENT', 'LEAD_ATTRIBUTES']),
        // The settings screen gates the task-state list, the lead category list and the divisions behind this permission.
        'traffic_sources' => array_merge(['LEAD_SOURCES', 'LEAD_SOURCE_IDS', 'LEAD_SOURCE_COLORS'], $tasks, $leadCategories, ['DIVISIONS', 'DIVISION_COLORS']),
        'ai_config' => ['INTEGRATIONS_CONFIG'],
    ];
}

/** The keys of the `settings` block of a save that this person may write. */
function ccrm_settings_block_keys(array $scope): array {
    $keys = [];
    foreach (ccrm_settings_keys_by_permission() as $permission => $list) {
        if (ccrm_can($scope, $permission, 'edit')) $keys = array_merge($keys, $list);
    }
    return array_values(array_unique($keys));
}

/** Every stored setting this person's save may carry: the settings block, the finance and employee blobs, the roles. */
function ccrm_settings_guarded_keys(array $scope): array {
    $keys = ccrm_settings_block_keys($scope);
    if (ccrm_can($scope, 'financial', 'edit')) array_push($keys, 'FINANCIAL_TREND', 'FINANCIAL_MODE', 'FINANCIAL_SIMPLIFIED_TABLE');
    if (ccrm_can($scope, 'general_config', 'edit')) $keys[] = 'EMPLOYEE_SETTINGS';
    if (!empty($scope['isAdmin'])) $keys[] = 'ROLES_RBAC';
    return array_values(array_unique($keys));
}

/**
 * The version of each stored setting this person may write, handed out with a pull; the tab echoes them in its
 * next save. Without a scope, every stored key (tests). A key that is not stored has no entry: "absent".
 */
function ccrm_settings_versions(array $stored, ?array $scope = null): array {
    $allowed = $scope === null ? null : array_flip(ccrm_settings_guarded_keys($scope));
    $out = [];
    foreach ($stored as $key => $raw) {
        if (!is_string($key) || ($allowed !== null && !isset($allowed[$key]))) continue;
        $out[$key] = ccrm_setting_version((string)$raw);
    }
    return $out;
}

/** The versions of the keys one save wrote (or found already holding the value): what the tab adopts as its base. */
function ccrm_settings_written_versions(array $stored, array $written): array {
    $out = [];
    foreach (array_keys($written) as $key) {
        if (is_string($key) && array_key_exists($key, $stored)) $out[$key] = ccrm_setting_version((string)$stored[$key]);
    }
    return $out;
}

/** Filled-in scalar values of a decoded JSON value (a number, a non-empty string, true). */
function ccrm_settings_filled_leaves($value): int {
    if (is_array($value)) {
        $n = 0;
        foreach ($value as $v) $n += ccrm_settings_filled_leaves($v);
        return $n;
    }
    if ($value === null || $value === false || $value === '' || $value === 0 || $value === 0.0) return 0;
    return 1;
}

/** The install default of a key as a decoded value (null when this key has no fixed default). */
function ccrm_settings_install_defaults(string $key): array {
    $lists = ['LEAD_STATES' => 'leadStates', 'LEAD_SOURCES' => 'leadSources', 'LEAD_CATEGORIES' => 'leadCategories', 'DIVISIONS' => 'divisions', 'TASK_STATES' => 'taskStates'];
    if (isset($lists[$key]) && function_exists('ccrm_default_lists')) {
        $out = [];
        foreach (['en', 'sk', 'hu'] as $lang) $out[] = ccrm_default_lists($lang)[$lists[$key]] ?? [];
        return $out;
    }
    $viaNormalizer = [
        'LEAD_STATE_SLA' => 'ccrm_normalize_lead_state_sla', 'LEAD_ASSIGNMENT' => 'ccrm_normalize_lead_assignment',
        'LEAD_ATTRIBUTES' => 'ccrm_normalize_lead_attributes', 'PROJECT_AUTO_CREATE' => 'ccrm_normalize_project_auto_create',
        'PROJECT_STATUSES' => 'ccrm_normalize_project_statuses', 'PRICE_LEVELS' => 'ccrm_normalize_price_levels',
        'OFFER_STATUSES' => 'ccrm_normalize_offer_statuses', 'TASK_SETTINGS' => 'ccrm_normalize_task_settings',
        'FINANCIAL_TREND' => 'ccrm_normalize_financial_trend',
    ];
    if (isset($viaNormalizer[$key]) && function_exists($viaNormalizer[$key])) return [($viaNormalizer[$key])(null)];
    if ($key === 'INVOICE_STATUSES' && function_exists('ccrm_normalize_offer_statuses') && function_exists('ccrm_default_invoice_status_defs')) {
        return [ccrm_normalize_offer_statuses(null, ccrm_default_invoice_status_defs())];
    }
    if ($key === 'FINANCIAL_MODE') return ['connected'];
    return [];
}

/** Whether replacing the stored text by the new text would reset the setting. Equal values never do. */
function ccrm_settings_looks_like_reset(string $key, string $stored, string $new): bool {
    if ($stored === '' || $stored === $new) return false;
    $a = json_decode($stored, true);
    $b = json_decode($new, true);
    if ($a === null && $stored !== 'null') $a = $stored; // plain text such as FINANCIAL_MODE
    if ($b === null && $new !== 'null') $b = $new;
    if (function_exists('ccrm_json_same') && ccrm_json_same($a, $b)) return false;
    $storedFilled = ccrm_settings_filled_leaves($a);
    if ($storedFilled === 0) return false; // nothing configured there, nothing to lose
    $defaults = ccrm_settings_install_defaults($key);
    foreach ($defaults as $default) {
        if (function_exists('ccrm_json_same') && ccrm_json_same($default, $a)) return false; // the stored value is a default itself
    }
    if (ccrm_settings_filled_leaves($b) === 0) return true;
    foreach ($defaults as $default) {
        if (function_exists('ccrm_json_same') && ccrm_json_same($default, $b)) return true;
    }
    return $storedFilled >= 6 && ccrm_settings_filled_leaves($b) * 2 < $storedFilled;
}

/**
 * Whether this key may be written. $stored is the stored text (null = never stored), $base the client's echoed
 * `settingsBase` (key => version), null when the save carried none.
 *   - A value the key already holds is always fine.
 *   - Without any `settingsBase` the save is from an older bundle: nothing may change.
 *   - With one, a value that is not a reset needs no proof, and a reset needs the version of the stored value.
 *   - A key that was never stored may be written by any current tab (its version is "absent").
 */
function ccrm_settings_write_allowed(string $key, ?string $stored, string $new, $base): bool {
    if ($stored !== null && ($stored === $new || (function_exists('ccrm_setting_value_same') && ccrm_setting_value_same($key, $stored, $new)))) return true;
    if (!is_array($base)) return false;
    if ($stored === null || !ccrm_settings_looks_like_reset($key, $stored, $new)) return true;
    return isset($base[$key]) && is_string($base[$key]) && hash_equals(ccrm_setting_version($stored), $base[$key]);
}

/**
 * A write that replaces the stored value of an UNSTRUCTURED, security-relevant blob (the role registry) must
 * carry the version it was based on, whatever the new value looks like: a stale tab cannot overwrite the roles
 * a colleague saved since. Never-stored: allowed. No `settingsBase` at all: refused when it would change the value.
 */
function ccrm_settings_write_allowed_versioned(string $key, ?string $stored, string $new, $base): bool {
    if ($stored === null) return true;
    if ($stored === $new) return true;
    return is_array($base) && isset($base[$key]) && is_string($base[$key]) && hash_equals(ccrm_setting_version($stored), $base[$key]);
}

/**
 * An older bundle (no `settingsBase`) echoes the defaults of keys the install never stored, on every save. That is
 * no edit and nothing to refuse: the value is empty or an install default of the key, so the save skips it quietly
 * (no conflict, no toast, nothing written). Anything else a base-less save would change is still refused.
 */
function ccrm_settings_default_echo(string $key, ?string $stored, string $new, $base): bool {
    if ($stored !== null || is_array($base)) return false;
    $value = json_decode($new, true);
    if ($value === null && $new !== 'null') $value = $new;
    if (ccrm_settings_filled_leaves($value) === 0) return true;
    foreach (ccrm_settings_install_defaults($key) as $default) {
        if (function_exists('ccrm_json_same') && ccrm_json_same($default, $value)) return true;
    }
    return false;
}

/**
 * Whether the save sends back exactly what the tab loaded (`settingsBase` version of this key equals the version of
 * the sent text): it changed nothing, so a registry that has moved on since is not overwritten and not a conflict.
 * Any of $texts (the same value encoded the ways the server stores it) may be the one the tab loaded.
 */
function ccrm_settings_echoes_base(string $key, array $texts, $base): bool {
    if (!is_array($base) || !isset($base[$key]) || !is_string($base[$key])) return false;
    foreach ($texts as $text) {
        if (is_string($text) && hash_equals(ccrm_setting_version($text), $base[$key])) return true;
    }
    return false;
}

/**
 * The skip report for a refused reset: the tag the client reads in permissionSkipped and the id it
 * reads in `conflicts.settings` (which makes it pull). Call when ccrm_settings_write_allowed() said no.
 * `$echo` = [stored, new, base] of the refused write lets a never-stored default echo of an older bundle pass quietly.
 */
function ccrm_settings_refuse_reset(string $key, array &$permissionSkipped, array &$conflictedIds, $pdo = null, $sessionUser = null, string $action = 'settings.reset_refused', ?array $echo = null): void {
    if ($echo !== null && ccrm_settings_default_echo($key, $echo[0], $echo[1], $echo[2])) return;
    $tag = 'settings:' . $key;
    if (!in_array($tag, $permissionSkipped, true)) $permissionSkipped[] = $tag;
    $conflictedIds['settings'][] = $key;
    error_log('[ccrm] REFUSED write of setting ' . $key . ': the save did not carry the stored version, so it was not loaded by this tab.');
    if ($pdo && $sessionUser && function_exists('ccrm_audit_log')) {
        ccrm_audit_log($pdo, $sessionUser, $action, $key);
    }
}

/** One stored setting's text, or null when it was never stored. */
function ccrm_stored_setting(\PDO $pdo, string $key): ?string {
    $st = $pdo->prepare("SELECT `value` FROM `system_settings` WHERE `key` = ?");
    $st->execute([$key]);
    $v = $st->fetchColumn();
    return ($v === false || $v === null) ? null : (string)$v;
}
