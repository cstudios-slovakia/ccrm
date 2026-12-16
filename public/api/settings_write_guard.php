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
 * The server hands every client the version of each stored setting (`settingsVersions`: the SHA-1 of the
 * stored text) with the data it pulls, and the client echoes them back in its save (`settingsBase`). A write
 * that would REPLACE a stored value by one that looks like a reset is applied only when the echoed version
 * of that key is the stored one: the tab saw the value it is about to replace. Otherwise the key is skipped,
 * reported like any refused write (`settings:<KEY>` in permissionSkipped, `conflicts.settings`) and the tab
 * pulls again. Changing a value to another real value never needs the proof, and "the user emptied the
 * list" stays possible: a tab that loaded the current value carries the proof.
 *
 * "Looks like a reset" (ccrm_settings_looks_like_reset):
 *   - the new value is empty (no list, no map, no text), or
 *   - it is the install default of that key (any of the three languages' lists, a normalizer given nothing), or
 *   - it keeps less than half of the filled-in values of the stored one (the integrations configuration,
 *     whose stored text carries encrypted secrets and so is compared by what it holds, not by its bytes).
 */

/** The version of every stored setting: the SHA-1 of its stored text. Handed out with a pull. */
function ccrm_settings_versions(array $stored): array {
    $out = [];
    foreach ($stored as $key => $raw) {
        if (is_string($key)) $out[$key] = sha1((string)$raw);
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
 * Whether this key may be written: it is not a reset, or the tab proves it loaded the stored value.
 * $stored is the stored text (null = never stored), $base the client's echoed `settingsBase`.
 */
function ccrm_settings_write_allowed(string $key, ?string $stored, string $new, $base): bool {
    if ($stored === null || !ccrm_settings_looks_like_reset($key, $stored, $new)) return true;
    return is_array($base) && isset($base[$key]) && is_string($base[$key]) && hash_equals(sha1($stored), $base[$key]);
}

/**
 * The skip report for a refused reset: the tag the client reads in permissionSkipped and the id it
 * reads in `conflicts.settings` (which makes it pull). Call when ccrm_settings_write_allowed() said no.
 */
function ccrm_settings_refuse_reset(string $key, array &$permissionSkipped, array &$conflictedIds, $pdo = null, $sessionUser = null): void {
    $tag = 'settings:' . $key;
    if (!in_array($tag, $permissionSkipped, true)) $permissionSkipped[] = $tag;
    $conflictedIds['settings'][] = $key;
    error_log('[ccrm] REFUSED reset of setting ' . $key . ': the save did not carry the stored version, so it was not loaded by this tab.');
    if ($pdo && $sessionUser && function_exists('ccrm_audit_log')) {
        ccrm_audit_log($pdo, $sessionUser, 'settings.reset_refused', $key);
    }
}

/** One stored setting's text, or null when it was never stored. */
function ccrm_stored_setting(\PDO $pdo, string $key): ?string {
    $st = $pdo->prepare("SELECT `value` FROM `system_settings` WHERE `key` = ?");
    $st->execute([$key]);
    $v = $st->fetchColumn();
    return ($v === false || $v === null) ? null : (string)$v;
}
