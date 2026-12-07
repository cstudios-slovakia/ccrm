<?php
/**
 * The one encoder for `system_settings` JSON values.
 *
 * The installer, the demo seed, the schema migrations and sync.php each used to
 * call json_encode with their own flags, so the same value was stored as "Nový"
 * by one writer and "Nový" by another, and an empty map as "{}" or "[]".
 * sync.php compares a setting a role may not write against the stored value, and
 * an untouched echo then looked like an edit ("Some changes were not saved").
 * Every writer goes through here instead, so equal values are equal strings.
 *
 * Kept free of other dependencies: the demo seeder and the migrations load it
 * without auth.php.
 */

if (!function_exists('ccrm_settings_json')) {
    /**
     * Settings sent by the client whose value is a name → value map. The client
     * sends `{}` for an empty one, which json_decode turns into `[]`; the GET
     * hands an empty map back as `{}`, so that is how it is stored too.
     */
    function ccrm_settings_map_keys(): array {
        return [
            'divisionColors', 'leadStateColors', 'leadSourceColors', 'leadCategoryColors',
            'leadStageGroups', 'leadStateParents', 'leadStateFollowUp', 'taskStateColors',
        ];
    }

    /** JSON for a system_settings value. `$map` stores an empty array as `{}`. */
    function ccrm_settings_json($value, bool $map = false): string {
        if ($map && $value === []) {
            $value = (object)[];
        }
        $out = json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
        if ($out === false) {
            // Never store a placeholder over a real setting.
            throw new \RuntimeException('Could not encode a settings value: ' . json_last_error_msg());
        }
        return $out;
    }
}
