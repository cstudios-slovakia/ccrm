<?php
/**
 * External Device Manager REST API (never routed through sync.php).
 *
 * GET  ?action=bootstrap          list devices, screens + caller caps (requires `devices` view)
 * GET  ?action=get&id=<id>        single device + screens + caller caps (requires `devices` view)
 * GET  ?action=get_screen&id=<id> single screen + devices + caller caps (requires `devices` view)
 * GET  ?action=rooms_today        active rooms, rules, today's bookings & systemName (requires `devices` view)
 * GET  ?action=projects_deadlines project deadlines + types/divisions/statuses/users filters (requires `devices` view)
 * GET  ?action=widget_data        unified live CRM widget datasets (requires `devices` view)
 * POST { action: create | update | delete | create_screen | update_screen | delete_screen }
 *
 * Errors: {success:false, code}. 403 forbidden / module_disabled, 404 not_found / screen_not_found,
 * 422 invalid_input / name_required / invalid_device_model / screen_model_mismatch.
 */

require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/deleted_records.php';
require_once __DIR__ . '/devices_schema.php';
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/trmnl_widgets_data.php';

if (!function_exists('ccrm_devices_catalog')) {
    /**
     * Canonical code-defined hardware catalog (never user-administerable).
     * Mirrors src/utils/deviceCatalog.ts.
     *
     * @return array<string,array<string,string>>
     */
    function ccrm_devices_catalog(): array {
        return [
            'trmnl_og' => [
                'modelKey' => 'trmnl_og',
                'manufacturer' => 'TRMNL',
                'modelName' => 'TRMNL OG',
                'deviceType' => 'display',
                'category' => 'displays',
                'editorKey' => 'trmnl',
            ],
            'trmnl_x' => [
                'modelKey' => 'trmnl_x',
                'manufacturer' => 'TRMNL',
                'modelName' => 'TRMNL X',
                'deviceType' => 'display',
                'category' => 'displays',
                'editorKey' => 'trmnl',
            ],
            'trmnl_byod' => [
                'modelKey' => 'trmnl_byod',
                'manufacturer' => 'TRMNL',
                'modelName' => 'TRMNL BYOD',
                'deviceType' => 'display',
                'category' => 'displays',
                'editorKey' => 'trmnl',
            ],
        ];
    }

    function ccrm_devices_is_module_enabled(PDO $pdo): bool {
        try {
            $raw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'INTEGRATIONS_CONFIG' LIMIT 1")->fetchColumn();
            $cfg = is_string($raw) && $raw !== '' ? json_decode($raw, true) : [];
            $disabled = is_array($cfg['disabledModules'] ?? null) ? $cfg['disabledModules'] : [];
            return !in_array('devices', $disabled, true);
        } catch (\Throwable $e) {
            return true;
        }
    }

    /** @return array{view:bool,edit:bool,delete:bool} */
    function ccrm_devices_caps(array $scope): array {
        $view = ccrm_can($scope, 'devices');
        $edit = $view && ccrm_can_edit($scope, 'devices');
        return [
            'view' => $view,
            'edit' => $edit,
            'delete' => $edit && ccrm_can_edit($scope, 'devices.delete'),
        ];
    }

    function ccrm_devices_now_sql(): string {
        return gmdate('Y-m-d H:i:s');
    }

    function ccrm_devices_iso(?string $sql): ?string {
        if (!$sql) return null;
        return str_replace(' ', 'T', $sql) . 'Z';
    }

    function ccrm_devices_spec(string $modelKey): array {
        $catalog = ccrm_devices_catalog();
        return $catalog[$modelKey] ?? [
            'modelKey' => $modelKey,
            'manufacturer' => 'Unknown',
            'modelName' => $modelKey,
            'deviceType' => 'other',
            'category' => 'other',
            'editorKey' => 'generic',
        ];
    }

    function ccrm_devices_project(array $row, ?string $screenName = null): array {
        $modelKey = (string)$row['model_key'];
        $spec = ccrm_devices_spec($modelKey);
        $config = null;
        if (isset($row['config_json']) && is_string($row['config_json']) && $row['config_json'] !== '') {
            $decoded = json_decode($row['config_json'], true);
            if (is_array($decoded)) $config = $decoded;
        }
        $screenId = isset($row['screen_id']) && $row['screen_id'] !== '' ? (string)$row['screen_id'] : null;
        $resolvedScreenName = $screenName ?? (isset($row['screen_name']) && $row['screen_name'] !== '' ? (string)$row['screen_name'] : null);
        // ponytail: status derived from screen_id/config_json; add status/last_seen_at columns in Phase 3
        $status = ($screenId !== null || !empty($config)) ? 'configured' : 'unconfigured';
        return [
            'id' => (string)$row['id'],
            'name' => (string)$row['name'],
            'modelKey' => $modelKey,
            'manufacturer' => $spec['manufacturer'],
            'modelName' => $spec['modelName'],
            'deviceType' => $spec['deviceType'],
            'category' => $spec['category'],
            'editorKey' => $spec['editorKey'],
            'screenId' => $screenId,
            'screenName' => $resolvedScreenName,
            'macAddress' => isset($row['mac_address']) && $row['mac_address'] !== '' ? (string)$row['mac_address'] : null,
            'friendlyId' => isset($row['friendly_id']) && $row['friendly_id'] !== '' ? (string)$row['friendly_id'] : null,
            'paired' => !empty($row['mac_address']),
            'batteryVoltage' => isset($row['battery_voltage']) && $row['battery_voltage'] !== null ? (float)$row['battery_voltage'] : null,
            'rssi' => isset($row['rssi']) && $row['rssi'] !== null ? (int)$row['rssi'] : null,
            'fwVersion' => isset($row['fw_version']) && $row['fw_version'] !== '' ? (string)$row['fw_version'] : null,
            'lastSeenAt' => ccrm_devices_iso($row['last_seen_at'] ?? null),
            'location' => isset($row['location']) && $row['location'] !== '' ? (string)$row['location'] : null,
            'notes' => isset($row['notes']) && $row['notes'] !== '' ? (string)$row['notes'] : null,
            'config' => $config,
            'status' => $status,
            'createdById' => isset($row['created_by_id']) ? (string)$row['created_by_id'] : null,
            'createdAt' => ccrm_devices_iso($row['created_at'] ?? null),
            'updatedAt' => ccrm_devices_iso($row['updated_at'] ?? null),
        ];
    }

    function ccrm_devices_project_screen(array $row, ?int $assignedCount = null): array {
        $modelKey = (string)$row['model_key'];
        $spec = ccrm_devices_spec($modelKey);
        $layout = null;
        if (isset($row['layout_json']) && is_string($row['layout_json']) && $row['layout_json'] !== '') {
            $decoded = json_decode($row['layout_json'], true);
            if (is_array($decoded)) $layout = $decoded;
        }
        $count = $assignedCount ?? (int)($row['assigned_count'] ?? 0);
        return [
            'id' => (string)$row['id'],
            'name' => (string)$row['name'],
            'modelKey' => $modelKey,
            'manufacturer' => $spec['manufacturer'],
            'modelName' => $spec['modelName'],
            'deviceType' => $spec['deviceType'],
            'layout' => $layout,
            'assignedDeviceCount' => $count,
            'createdById' => isset($row['created_by_id']) ? (string)$row['created_by_id'] : null,
            'createdAt' => ccrm_devices_iso($row['created_at'] ?? null),
            'updatedAt' => ccrm_devices_iso($row['updated_at'] ?? null),
        ];
    }

    function ccrm_devices_list(PDO $pdo): array {
        $rows = $pdo->query(
            "SELECT d.*, s.`name` AS `screen_name`
             FROM `external_devices` d
             LEFT JOIN `device_screens` s ON s.`id` = d.`screen_id`
             ORDER BY d.`created_at` DESC, d.`id` DESC"
        )->fetchAll(PDO::FETCH_ASSOC);
        return array_map(fn($r) => ccrm_devices_project($r), $rows);
    }

    function ccrm_devices_get(PDO $pdo, string $id): ?array {
        $stmt = $pdo->prepare(
            "SELECT d.*, s.`name` AS `screen_name`
             FROM `external_devices` d
             LEFT JOIN `device_screens` s ON s.`id` = d.`screen_id`
             WHERE d.`id` = ? LIMIT 1"
        );
        $stmt->execute([$id]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        return $row ? ccrm_devices_project($row) : null;
    }

    function ccrm_devices_list_screens(PDO $pdo): array {
        $rows = $pdo->query(
            "SELECT s.*, (SELECT COUNT(*) FROM `external_devices` d WHERE d.`screen_id` = s.`id`) AS `assigned_count`
             FROM `device_screens` s
             ORDER BY s.`updated_at` DESC, s.`id` DESC"
        )->fetchAll(PDO::FETCH_ASSOC);
        return array_map(fn($r) => ccrm_devices_project_screen($r), $rows);
    }

    function ccrm_devices_get_screen(PDO $pdo, string $id): ?array {
        $stmt = $pdo->prepare(
            "SELECT s.*, (SELECT COUNT(*) FROM `external_devices` d WHERE d.`screen_id` = s.`id`) AS `assigned_count`
             FROM `device_screens` s
             WHERE s.`id` = ? LIMIT 1"
        );
        $stmt->execute([$id]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        return $row ? ccrm_devices_project_screen($row) : null;
    }

    function ccrm_devices_res(bool $ok, int $status, string $code = '', array $extra = []): array {
        return ['ok' => $ok, 'status' => $status, 'code' => $code] + $extra;
    }

    function ccrm_devices_clean_optional(?string $val, int $max): ?string {
        if ($val === null) return null;
        $trimmed = trim($val);
        if ($trimmed === '') return null;
        return function_exists('mb_substr') ? mb_substr($trimmed, 0, $max, 'UTF-8') : substr($trimmed, 0, $max);
    }

    /** Validate an optional screenId against device model_key; returns ['ok'=>true, 'screenId'=>?string] or error result. */
    function ccrm_devices_validate_screen_ref(PDO $pdo, $rawScreenId, string $deviceModelKey): array {
        if ($rawScreenId === null || trim((string)$rawScreenId) === '') {
            return ['ok' => true, 'screenId' => null];
        }
        $sid = trim((string)$rawScreenId);
        $stmt = $pdo->prepare("SELECT `id`, `model_key` FROM `device_screens` WHERE `id` = ? LIMIT 1");
        $stmt->execute([$sid]);
        $scr = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$scr) return ccrm_devices_res(false, 404, 'screen_not_found');
        if ((string)$scr['model_key'] !== $deviceModelKey) return ccrm_devices_res(false, 422, 'screen_model_mismatch');
        return ['ok' => true, 'screenId' => $sid];
    }

    function ccrm_devices_create(PDO $pdo, array $scope, array $user, array $input): array {
        $caps = ccrm_devices_caps($scope);
        if (!$caps['edit']) return ccrm_devices_res(false, 403, 'forbidden');
        if (!ccrm_devices_is_module_enabled($pdo)) return ccrm_devices_res(false, 403, 'module_disabled');

        $name = trim((string)($input['name'] ?? ''));
        if ($name === '') return ccrm_devices_res(false, 422, 'name_required');
        $name = function_exists('mb_substr') ? mb_substr($name, 0, 160, 'UTF-8') : substr($name, 0, 160);

        $modelKey = trim((string)($input['modelKey'] ?? ''));
        $catalog = ccrm_devices_catalog();
        if (!isset($catalog[$modelKey])) return ccrm_devices_res(false, 422, 'invalid_device_model');

        $screenId = null;
        if (array_key_exists('screenId', $input)) {
            $check = ccrm_devices_validate_screen_ref($pdo, $input['screenId'], $modelKey);
            if (!$check['ok']) return $check;
            $screenId = $check['screenId'];
        }

        $location = ccrm_devices_clean_optional(isset($input['location']) ? (string)$input['location'] : null, 160);
        $notes = ccrm_devices_clean_optional(isset($input['notes']) ? (string)$input['notes'] : null, 10000);
        $id = 'dev-' . bin2hex(random_bytes(8));
        $now = ccrm_devices_now_sql();
        $userId = isset($user['id']) ? (string)$user['id'] : null;

        $stmt = $pdo->prepare(
            "INSERT INTO `external_devices` (`id`, `name`, `model_key`, `screen_id`, `location`, `notes`, `config_json`, `created_by_id`, `created_at`, `updated_at`)
             VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)"
        );
        $stmt->execute([$id, $name, $modelKey, $screenId, $location, $notes, $userId, $now, $now]);
        ccrm_audit_log($pdo, $user, 'device.create', "Created external device {$id} ({$modelKey}): \"{$name}\"");

        return ccrm_devices_res(true, 200, '', ['device' => ccrm_devices_get($pdo, $id)]);
    }

    function ccrm_devices_update(PDO $pdo, array $scope, array $user, string $id, array $input): array {
        $caps = ccrm_devices_caps($scope);
        if (!$caps['edit']) return ccrm_devices_res(false, 403, 'forbidden');
        if (!ccrm_devices_is_module_enabled($pdo)) return ccrm_devices_res(false, 403, 'module_disabled');

        $id = trim($id);
        if ($id === '') return ccrm_devices_res(false, 422, 'invalid_input');
        $stmt = $pdo->prepare("SELECT * FROM `external_devices` WHERE `id` = ? LIMIT 1");
        $stmt->execute([$id]);
        $existing = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$existing) return ccrm_devices_res(false, 404, 'not_found');

        $name = array_key_exists('name', $input) ? trim((string)$input['name']) : (string)$existing['name'];
        if ($name === '') return ccrm_devices_res(false, 422, 'name_required');
        $name = function_exists('mb_substr') ? mb_substr($name, 0, 160, 'UTF-8') : substr($name, 0, 160);

        $screenId = $existing['screen_id'] ?? null;
        if (array_key_exists('screenId', $input)) {
            $check = ccrm_devices_validate_screen_ref($pdo, $input['screenId'], (string)$existing['model_key']);
            if (!$check['ok']) return $check;
            $screenId = $check['screenId'];
        }

        $location = array_key_exists('location', $input)
            ? ccrm_devices_clean_optional($input['location'] === null ? null : (string)$input['location'], 160)
            : ($existing['location'] ?? null);
        $notes = array_key_exists('notes', $input)
            ? ccrm_devices_clean_optional($input['notes'] === null ? null : (string)$input['notes'], 10000)
            : ($existing['notes'] ?? null);
        $configJson = $existing['config_json'] ?? null;
        if (array_key_exists('config', $input)) {
            $configJson = is_array($input['config'])
                ? json_encode($input['config'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)
                : null;
        }
        $now = ccrm_devices_now_sql();

        // model_key is immutable after creation.
        $upd = $pdo->prepare(
            "UPDATE `external_devices`
             SET `name` = ?, `screen_id` = ?, `location` = ?, `notes` = ?, `config_json` = ?, `updated_at` = ?
             WHERE `id` = ?"
        );
        $upd->execute([$name, $screenId, $location, $notes, $configJson, $now, $id]);
        ccrm_audit_log($pdo, $user, 'device.update', "Updated external device {$id}: \"{$name}\"");

        return ccrm_devices_res(true, 200, '', ['device' => ccrm_devices_get($pdo, $id)]);
    }

    function ccrm_devices_delete(PDO $pdo, array $scope, array $user, string $id): array {
        $caps = ccrm_devices_caps($scope);
        if (!$caps['delete']) return ccrm_devices_res(false, 403, 'forbidden');
        if (!ccrm_devices_is_module_enabled($pdo)) return ccrm_devices_res(false, 403, 'module_disabled');

        $id = trim($id);
        if ($id === '') return ccrm_devices_res(false, 422, 'invalid_input');
        $userId = isset($user['id']) ? (string)$user['id'] : null;
        $userName = (string)($user['name'] ?? $user['email'] ?? 'System');

        $owns = !$pdo->inTransaction();
        if ($owns) $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare("SELECT `id`, `name`, `model_key` FROM `external_devices` WHERE `id` = ? LIMIT 1");
            $stmt->execute([$id]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);
            if (!$row) {
                if ($owns) $pdo->rollBack();
                return ccrm_devices_res(false, 404, 'not_found');
            }
            $snap = function_exists('ccrm_deleted_snapshot') ? ccrm_deleted_snapshot($pdo, 'external_devices', $id) : null;
            $del = $pdo->prepare("DELETE FROM `external_devices` WHERE `id` = ?");
            $del->execute([$id]);
            if ($del->rowCount() > 0 && function_exists('ccrm_record_deleted')) {
                ccrm_record_deleted($pdo, 'external_devices', $id, $snap, $userName, $userId);
            }
            if ($owns) $pdo->commit();
        } catch (\Throwable $e) {
            if ($owns && $pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
        ccrm_audit_log($pdo, $user, 'device.delete', "Deleted external device {$id} ({$row['model_key']}): \"{$row['name']}\"");
        return ccrm_devices_res(true, 200, '', ['deletedId' => $id]);
    }

    function ccrm_devices_create_screen(PDO $pdo, array $scope, array $user, array $input): array {
        $caps = ccrm_devices_caps($scope);
        if (!$caps['edit']) return ccrm_devices_res(false, 403, 'forbidden');
        if (!ccrm_devices_is_module_enabled($pdo)) return ccrm_devices_res(false, 403, 'module_disabled');

        $name = trim((string)($input['name'] ?? ''));
        if ($name === '') return ccrm_devices_res(false, 422, 'name_required');
        $name = function_exists('mb_substr') ? mb_substr($name, 0, 160, 'UTF-8') : substr($name, 0, 160);

        $modelKey = trim((string)($input['modelKey'] ?? ''));
        $catalog = ccrm_devices_catalog();
        if (!isset($catalog[$modelKey])) return ccrm_devices_res(false, 422, 'invalid_device_model');

        $layoutJson = null;
        if (isset($input['layout']) && is_array($input['layout'])) {
            $layoutJson = json_encode($input['layout'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        }
        $id = 'scr-' . bin2hex(random_bytes(8));
        $now = ccrm_devices_now_sql();
        $userId = isset($user['id']) ? (string)$user['id'] : null;

        $stmt = $pdo->prepare(
            "INSERT INTO `device_screens` (`id`, `name`, `model_key`, `layout_json`, `created_by_id`, `created_at`, `updated_at`)
             VALUES (?, ?, ?, ?, ?, ?, ?)"
        );
        $stmt->execute([$id, $name, $modelKey, $layoutJson, $userId, $now, $now]);
        ccrm_audit_log($pdo, $user, 'device_screen.create', "Created device screen {$id} ({$modelKey}): \"{$name}\"");

        return ccrm_devices_res(true, 200, '', ['screen' => ccrm_devices_get_screen($pdo, $id)]);
    }

    function ccrm_devices_update_screen(PDO $pdo, array $scope, array $user, string $id, array $input): array {
        $caps = ccrm_devices_caps($scope);
        if (!$caps['edit']) return ccrm_devices_res(false, 403, 'forbidden');
        if (!ccrm_devices_is_module_enabled($pdo)) return ccrm_devices_res(false, 403, 'module_disabled');

        $id = trim($id);
        if ($id === '') return ccrm_devices_res(false, 422, 'invalid_input');
        $stmt = $pdo->prepare("SELECT * FROM `device_screens` WHERE `id` = ? LIMIT 1");
        $stmt->execute([$id]);
        $existing = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$existing) return ccrm_devices_res(false, 404, 'not_found');

        $name = array_key_exists('name', $input) ? trim((string)$input['name']) : (string)$existing['name'];
        if ($name === '') return ccrm_devices_res(false, 422, 'name_required');
        $name = function_exists('mb_substr') ? mb_substr($name, 0, 160, 'UTF-8') : substr($name, 0, 160);

        $layoutJson = $existing['layout_json'] ?? null;
        if (array_key_exists('layout', $input)) {
            $layoutJson = is_array($input['layout'])
                ? json_encode($input['layout'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)
                : null;
        }
        $now = ccrm_devices_now_sql();

        // model_key is immutable after creation so assigned devices never mismatch.
        $upd = $pdo->prepare(
            "UPDATE `device_screens`
             SET `name` = ?, `layout_json` = ?, `updated_at` = ?
             WHERE `id` = ?"
        );
        $upd->execute([$name, $layoutJson, $now, $id]);
        ccrm_audit_log($pdo, $user, 'device_screen.update', "Updated device screen {$id}: \"{$name}\"");

        return ccrm_devices_res(true, 200, '', ['screen' => ccrm_devices_get_screen($pdo, $id)]);
    }

    function ccrm_devices_delete_screen(PDO $pdo, array $scope, array $user, string $id): array {
        $caps = ccrm_devices_caps($scope);
        if (!$caps['delete']) return ccrm_devices_res(false, 403, 'forbidden');
        if (!ccrm_devices_is_module_enabled($pdo)) return ccrm_devices_res(false, 403, 'module_disabled');

        $id = trim($id);
        if ($id === '') return ccrm_devices_res(false, 422, 'invalid_input');
        $userId = isset($user['id']) ? (string)$user['id'] : null;
        $userName = (string)($user['name'] ?? $user['email'] ?? 'System');
        $now = ccrm_devices_now_sql();
        $unassignedCount = 0;

        $owns = !$pdo->inTransaction();
        if ($owns) $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare("SELECT `id`, `name`, `model_key` FROM `device_screens` WHERE `id` = ? LIMIT 1");
            $stmt->execute([$id]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);
            if (!$row) {
                if ($owns) $pdo->rollBack();
                return ccrm_devices_res(false, 404, 'not_found');
            }
            $snap = function_exists('ccrm_deleted_snapshot') ? ccrm_deleted_snapshot($pdo, 'device_screens', $id) : null;
            $unassign = $pdo->prepare("UPDATE `external_devices` SET `screen_id` = NULL, `updated_at` = ? WHERE `screen_id` = ?");
            $unassign->execute([$now, $id]);
            $unassignedCount = $unassign->rowCount();

            $del = $pdo->prepare("DELETE FROM `device_screens` WHERE `id` = ?");
            $del->execute([$id]);
            if ($del->rowCount() > 0 && function_exists('ccrm_record_deleted')) {
                ccrm_record_deleted($pdo, 'device_screens', $id, $snap, $userName, $userId);
            }
            if ($owns) $pdo->commit();
        } catch (\Throwable $e) {
            if ($owns && $pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
        ccrm_audit_log($pdo, $user, 'device_screen.delete', "Deleted device screen {$id} ({$row['model_key']}): \"{$row['name']}\" (unassigned {$unassignedCount})");
        return ccrm_devices_res(true, 200, '', ['deletedId' => $id, 'unassignedCount' => $unassignedCount]);
    }

    function ccrm_devices_list_pairings(PDO $pdo): array {
        try {
            $rows = $pdo->query("SELECT * FROM `device_pairings` ORDER BY `last_seen_at` DESC")->fetchAll(PDO::FETCH_ASSOC);
            return array_map(fn($r) => [
                'macAddress' => (string)$r['mac_address'],
                'friendlyId' => (string)$r['friendly_id'],
                'modelHint' => isset($r['model_hint']) ? (string)$r['model_hint'] : null,
                'fwVersion' => isset($r['fw_version']) ? (string)$r['fw_version'] : null,
                'batteryVoltage' => isset($r['battery_voltage']) && $r['battery_voltage'] !== null ? (float)$r['battery_voltage'] : null,
                'rssi' => isset($r['rssi']) && $r['rssi'] !== null ? (int)$r['rssi'] : null,
                'lastSeenAt' => ccrm_devices_iso($r['last_seen_at'] ?? null),
            ], $rows);
        } catch (\Throwable $e) {
            return [];
        }
    }

    function ccrm_devices_norm_mac(string $raw): ?string {
        $hex = strtoupper(preg_replace('/[^0-9a-fA-F]/', '', $raw));
        if (strlen($hex) !== 12) return null;
        return implode(':', str_split($hex, 2));
    }

    function ccrm_devices_pair(PDO $pdo, array $scope, array $user, string $deviceId, array $input): array {
        $caps = ccrm_devices_caps($scope);
        if (!$caps['edit']) return ccrm_devices_res(false, 403, 'forbidden');
        if (!ccrm_devices_is_module_enabled($pdo)) return ccrm_devices_res(false, 403, 'module_disabled');

        $deviceId = trim($deviceId);
        if ($deviceId === '' || !ccrm_devices_get($pdo, $deviceId)) {
            return ccrm_devices_res(false, 404, 'not_found');
        }

        $friendlyId = strtoupper(trim((string)($input['friendlyId'] ?? '')));
        $macInput = trim((string)($input['macAddress'] ?? ''));
        $mac = $macInput !== '' ? ccrm_devices_norm_mac($macInput) : null;
        if ($friendlyId === '' && $mac === null) {
            return ccrm_devices_res(false, 422, 'invalid_input');
        }

        $owns = !$pdo->inTransaction();
        if ($owns) $pdo->beginTransaction();
        try {
            $pairing = null;
            if ($friendlyId !== '') {
                $st = $pdo->prepare("SELECT * FROM `device_pairings` WHERE `friendly_id` = ? LIMIT 1");
                $st->execute([$friendlyId]);
                $pairing = $st->fetch(PDO::FETCH_ASSOC) ?: null;
            }
            if (!$pairing && $mac !== null) {
                $st = $pdo->prepare("SELECT * FROM `device_pairings` WHERE `mac_address` = ? LIMIT 1");
                $st->execute([$mac]);
                $pairing = $st->fetch(PDO::FETCH_ASSOC) ?: null;
            }

            if (!$pairing && $mac === null) {
                if ($owns) $pdo->rollBack();
                return ccrm_devices_res(false, 404, 'pairing_not_found');
            }

            $finalMac = $pairing ? (string)$pairing['mac_address'] : $mac;
            $dup = $pdo->prepare("SELECT `id` FROM `external_devices` WHERE `mac_address` = ? AND `id` <> ? LIMIT 1");
            $dup->execute([$finalMac, $deviceId]);
            if ($dup->fetchColumn()) {
                if ($owns) $pdo->rollBack();
                return ccrm_devices_res(false, 409, 'mac_already_paired');
            }

            $now = ccrm_devices_now_sql();
            if ($pairing) {
                $upd = $pdo->prepare(
                    "UPDATE `external_devices`
                     SET `mac_address` = ?, `friendly_id` = ?, `api_key_hash` = ?,
                         `battery_voltage` = ?, `rssi` = ?, `fw_version` = ?, `last_seen_at` = ?, `updated_at` = ?
                     WHERE `id` = ?"
                );
                $upd->execute([
                    $finalMac,
                    (string)$pairing['friendly_id'],
                    (string)$pairing['api_key_hash'],
                    $pairing['battery_voltage'] ?? null,
                    $pairing['rssi'] ?? null,
                    $pairing['fw_version'] ?? null,
                    $pairing['last_seen_at'] ?? $now,
                    $now,
                    $deviceId,
                ]);
                $pdo->prepare("DELETE FROM `device_pairings` WHERE `mac_address` = ?")->execute([$finalMac]);
            } else {
                $upd = $pdo->prepare(
                    "UPDATE `external_devices`
                     SET `mac_address` = ?, `friendly_id` = NULL, `api_key_hash` = NULL, `updated_at` = ?
                     WHERE `id` = ?"
                );
                $upd->execute([$finalMac, $now, $deviceId]);
            }
            if ($owns) $pdo->commit();
        } catch (\Throwable $e) {
            if ($owns && $pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
        ccrm_audit_log($pdo, $user, 'device.pair', "Paired external device {$deviceId} to MAC {$finalMac}");
        return ccrm_devices_res(true, 200, '', [
            'device' => ccrm_devices_get($pdo, $deviceId),
            'pendingPairings' => ccrm_devices_list_pairings($pdo),
        ]);
    }

    function ccrm_devices_unpair(PDO $pdo, array $scope, array $user, string $deviceId): array {
        $caps = ccrm_devices_caps($scope);
        if (!$caps['edit']) return ccrm_devices_res(false, 403, 'forbidden');
        if (!ccrm_devices_is_module_enabled($pdo)) return ccrm_devices_res(false, 403, 'module_disabled');

        $deviceId = trim($deviceId);
        if ($deviceId === '' || !ccrm_devices_get($pdo, $deviceId)) {
            return ccrm_devices_res(false, 404, 'not_found');
        }
        $now = ccrm_devices_now_sql();
        $pdo->prepare(
            "UPDATE `external_devices`
             SET `mac_address` = NULL, `friendly_id` = NULL, `api_key_hash` = NULL,
                 `battery_voltage` = NULL, `rssi` = NULL, `fw_version` = NULL, `last_seen_at` = NULL, `updated_at` = ?
             WHERE `id` = ?"
        )->execute([$now, $deviceId]);
        ccrm_audit_log($pdo, $user, 'device.unpair', "Unpaired external device {$deviceId}");
        return ccrm_devices_res(true, 200, '', ['device' => ccrm_devices_get($pdo, $deviceId)]);
    }

    function ccrm_devices_rooms_today(PDO $pdo): array {
        $systemName = kprnq_resolve_title(kprnq_system_title_override($pdo));
        $now = time();
        $defaultSettings = [
            'openMinute' => 480,
            'closeMinute' => 1080,
            'stepMinutes' => 30,
            'maxDaysAhead' => 30,
            'allowWeekends' => false,
        ];
        try {
            require_once __DIR__ . '/rooms_lib.php';
            require_once __DIR__ . '/rooms_remote_lib.php';
            $settings = ccrm_rooms_load_settings($pdo);
            $dayStart = ccrm_rooms_day_start($now);
            $dayEnd = ccrm_rooms_add_days($dayStart, 1);
            $rows = $pdo->query("SELECT * FROM `rooms` ORDER BY `sort_order` ASC, `name` ASC")->fetchAll(PDO::FETCH_ASSOC);
            $rooms = [];
            foreach ($rows as $r) {
                $proj = ccrm_rooms_project_room($r);
                if (!empty($proj['active'])) $rooms[] = $proj;
            }
            $reservations = ccrm_rooms_window_reservations($pdo, $dayStart, $dayEnd, [
                'seeMeetings' => false,
                'manageOthers' => false,
            ]);
            return [
                'systemName' => $systemName,
                'now' => gmdate('Y-m-d\TH:i:s\Z', $now),
                'settings' => $settings,
                'rooms' => $rooms,
                'reservations' => $reservations,
            ];
        } catch (\Throwable $e) {
            return [
                'systemName' => $systemName,
                'now' => gmdate('Y-m-d\TH:i:s\Z', $now),
                'settings' => $defaultSettings,
                'rooms' => [],
                'reservations' => [],
            ];
        }
    }

    function ccrm_devices_projects_deadlines(PDO $pdo, ?int $nowTs = null): array {
        $today = date('Y-m-d', $nowTs ?? time());
        $statusDefs = function_exists('ccrm_project_status_defs') ? ccrm_project_status_defs($pdo) : [];
        $groupByStatus = [];
        $statuses = [];
        foreach ($statusDefs as $sd) {
            $k = (string)($sd['key'] ?? '');
            if ($k === '') continue;
            $grp = (string)($sd['group'] ?? 'in_progress');
            $groupByStatus[$k] = $grp;
            $statuses[] = [
                'key' => $k,
                'label' => isset($sd['label']) && trim((string)$sd['label']) !== '' ? (string)$sd['label'] : ucwords(str_replace('_', ' ', $k)),
                'group' => $grp,
            ];
        }

        $projects = [];
        $projectTypes = [];
        $divisionsMap = [];
        $users = [];

        try {
            $divRaw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'DIVISIONS' LIMIT 1")->fetchColumn();
            $divList = is_string($divRaw) && $divRaw !== '' ? json_decode($divRaw, true) : null;
            if (is_array($divList)) {
                foreach ($divList as $dv) {
                    $s = trim((string)$dv);
                    if ($s !== '') $divisionsMap[$s] = true;
                }
            }
        } catch (\Throwable $e) {
        }

        try {
            $ptRows = $pdo->query("SELECT `id`, `name` FROM `project_types` ORDER BY `name` ASC")->fetchAll(PDO::FETCH_ASSOC);
            foreach ($ptRows as $pt) {
                $projectTypes[] = ['id' => (string)$pt['id'], 'name' => (string)$pt['name']];
            }
        } catch (\Throwable $e) {
        }

        try {
            $uRows = $pdo->query("SELECT `id`, `name` FROM `users` ORDER BY `name` ASC")->fetchAll(PDO::FETCH_ASSOC);
            foreach ($uRows as $u) {
                $users[] = ['id' => (string)$u['id'], 'name' => (string)$u['name']];
            }
        } catch (\Throwable $e) {
        }

        $managersByProj = [];
        try {
            foreach ($pdo->query("SELECT `project_id`, `user_id` FROM `project_managers`")->fetchAll(PDO::FETCH_ASSOC) as $pm) {
                $managersByProj[(string)$pm['project_id']][] = (string)$pm['user_id'];
            }
        } catch (\Throwable $e) {
        }

        $employeesByProj = [];
        try {
            foreach ($pdo->query("SELECT `project_id`, `user_id` FROM `project_employees`")->fetchAll(PDO::FETCH_ASSOC) as $pe) {
                $employeesByProj[(string)$pe['project_id']][] = (string)$pe['user_id'];
            }
        } catch (\Throwable $e) {
        }

        try {
            $rows = $pdo->query(
                "SELECT p.`id`, p.`name`, p.`project_type_id`, p.`client_id`, p.`lead_id`,
                        p.`status`, p.`division`, p.`completion_deadline`, p.`start_date`, p.`finished_at`,
                        pt.`name` AS `project_type_name`, pt.`deadline_warning_days`,
                        COALESCE(NULLIF(TRIM(l.`name`), ''), '') AS `client_name`
                 FROM `projects` p
                 LEFT JOIN `project_types` pt ON pt.`id` = p.`project_type_id`
                 LEFT JOIN `leads` l ON l.`id` = COALESCE(NULLIF(p.`client_id`, ''), p.`lead_id`)
                 WHERE COALESCE(p.`archived`, 0) = 0
                   AND p.`completion_deadline` IS NOT NULL
                   AND TRIM(p.`completion_deadline`) <> ''
                   AND (p.`finished_at` IS NULL OR TRIM(p.`finished_at`) = '')
                 ORDER BY p.`completion_deadline` ASC, p.`name` ASC"
            )->fetchAll(PDO::FETCH_ASSOC);

            foreach ($rows as $r) {
                $pid = (string)$r['id'];
                $status = (string)($r['status'] ?? 'active');
                $division = trim((string)($r['division'] ?? ''));
                if ($division !== '') $divisionsMap[$division] = true;
                $deadline = substr(trim((string)($r['completion_deadline'] ?? '')), 0, 10);
                if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $deadline)) continue;
                $startRaw = substr(trim((string)($r['start_date'] ?? '')), 0, 10);
                $projects[] = [
                    'id' => $pid,
                    'name' => trim((string)($r['name'] ?? '')) ?: $pid,
                    'clientName' => trim((string)($r['client_name'] ?? '')),
                    'projectTypeId' => (string)($r['project_type_id'] ?? ''),
                    'projectTypeName' => (string)($r['project_type_name'] ?? ''),
                    'division' => $division,
                    'status' => $status,
                    'statusGroup' => $groupByStatus[$status] ?? 'in_progress',
                    'completionDeadline' => $deadline,
                    'startDate' => preg_match('/^\d{4}-\d{2}-\d{2}$/', $startRaw) ? $startRaw : '',
                    'warningDays' => max(0, (int)($r['deadline_warning_days'] ?? 0)),
                    'managerIds' => array_values(array_unique($managersByProj[$pid] ?? [])),
                    'employeeIds' => array_values(array_unique($employeesByProj[$pid] ?? [])),
                ];
            }
        } catch (\Throwable $e) {
        }

        return [
            'today' => $today,
            'projects' => $projects,
            'projectTypes' => $projectTypes,
            'statuses' => $statuses,
            'divisions' => array_keys($divisionsMap),
            'users' => $users,
        ];
    }
}

if (!defined('CCRM_DEVICES_LIB_ONLY')) {
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    ccrm_send_cors('GET, POST, OPTIONS');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') exit;

    $fail = function (string $code, int $status = 400): void {
        http_response_code($status);
        echo json_encode(['success' => false, 'code' => $code], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    };
    $respond = function (array $payload, int $status = 200): void {
        http_response_code($status);
        echo json_encode($payload + ['success' => true], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
        exit;
    };
    $emit = function (array $res) use ($fail, $respond): void {
        if (!empty($res['ok'])) {
            unset($res['ok'], $res['status'], $res['code']);
            $respond($res);
        }
        $fail((string)($res['code'] ?? 'error') ?: 'error', (int)($res['status'] ?? 400));
    };

    $sessionUser = ccrm_require_auth();
    $configFile = dirname(__DIR__) . '/config.php';
    if (!file_exists($configFile)) $fail('not_installed', 503);
    require_once $configFile;

    try {
        $pdo = get_db_connection();
        ccrm_apply_schema($pdo);
        ccrm_devices_ensure_tables($pdo);
    } catch (\Throwable $e) {
        $fail('db_error', 503);
    }

    $scope = ccrm_read_scope($pdo, $sessionUser);
    $caps = ccrm_devices_caps($scope);
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $body = [];
    if ($method === 'POST') {
        $decoded = json_decode((string)file_get_contents('php://input'), true);
        if (is_array($decoded)) $body = $decoded;
    }
    $action = trim((string)($_GET['action'] ?? $body['action'] ?? ($method === 'GET' ? 'bootstrap' : '')));
    $readActions = ['bootstrap', 'get', 'get_screen', 'rooms_today', 'projects_deadlines', 'widget_data'];
    if (in_array($action, $readActions, true) && $method !== 'GET') $fail('method_not_allowed', 405);
    if (!in_array($action, $readActions, true) && $method !== 'POST') $fail('method_not_allowed', 405);

    try {
        switch ($action) {
            case 'bootstrap':
                if (!$caps['view']) $fail('forbidden', 403);
                if (!ccrm_devices_is_module_enabled($pdo)) $fail('module_disabled', 403);
                $respond([
                    'devices' => ccrm_devices_list($pdo),
                    'screens' => ccrm_devices_list_screens($pdo),
                    'pendingPairings' => ccrm_devices_list_pairings($pdo),
                    'caps' => $caps,
                ]);
                break;
            case 'get':
                if (!$caps['view']) $fail('forbidden', 403);
                if (!ccrm_devices_is_module_enabled($pdo)) $fail('module_disabled', 403);
                $dev = ccrm_devices_get($pdo, trim((string)($_GET['id'] ?? '')));
                if (!$dev) $fail('not_found', 404);
                $respond([
                    'device' => $dev,
                    'screens' => ccrm_devices_list_screens($pdo),
                    'pendingPairings' => ccrm_devices_list_pairings($pdo),
                    'caps' => $caps,
                ]);
                break;
            case 'get_screen':
                if (!$caps['view']) $fail('forbidden', 403);
                if (!ccrm_devices_is_module_enabled($pdo)) $fail('module_disabled', 403);
                $scr = ccrm_devices_get_screen($pdo, trim((string)($_GET['id'] ?? '')));
                if (!$scr) $fail('not_found', 404);
                $respond([
                    'screen' => $scr,
                    'devices' => ccrm_devices_list($pdo),
                    'caps' => $caps,
                ]);
                break;
            case 'rooms_today':
                if (!$caps['view']) $fail('forbidden', 403);
                if (!ccrm_devices_is_module_enabled($pdo)) $fail('module_disabled', 403);
                $respond(ccrm_devices_rooms_today($pdo));
                break;
            case 'projects_deadlines':
                if (!$caps['view']) $fail('forbidden', 403);
                if (!ccrm_devices_is_module_enabled($pdo)) $fail('module_disabled', 403);
                $respond(ccrm_devices_projects_deadlines($pdo));
                break;
            case 'widget_data':
                if (!$caps['view']) $fail('forbidden', 403);
                if (!ccrm_devices_is_module_enabled($pdo)) $fail('module_disabled', 403);
                $respond(['widgetData' => ccrm_trmnl_load_widget_data($pdo, [])]);
                break;
            case 'create':
                $emit(ccrm_devices_create($pdo, $scope, $sessionUser, $body));
                break;
            case 'update':
                $emit(ccrm_devices_update($pdo, $scope, $sessionUser, (string)($body['id'] ?? ''), $body));
                break;
            case 'delete':
                $emit(ccrm_devices_delete($pdo, $scope, $sessionUser, (string)($body['id'] ?? '')));
                break;
            case 'create_screen':
                $emit(ccrm_devices_create_screen($pdo, $scope, $sessionUser, $body));
                break;
            case 'update_screen':
                $emit(ccrm_devices_update_screen($pdo, $scope, $sessionUser, (string)($body['id'] ?? ''), $body));
                break;
            case 'delete_screen':
                $emit(ccrm_devices_delete_screen($pdo, $scope, $sessionUser, (string)($body['id'] ?? '')));
                break;
            case 'pair_device':
                $emit(ccrm_devices_pair($pdo, $scope, $sessionUser, (string)($body['id'] ?? ''), $body));
                break;
            case 'unpair_device':
                $emit(ccrm_devices_unpair($pdo, $scope, $sessionUser, (string)($body['id'] ?? '')));
                break;
            case 'preview_png': {
                if (!$caps['view']) $fail('forbidden', 403);
                if (!ccrm_devices_is_module_enabled($pdo)) $fail('module_disabled', 403);
                require_once __DIR__ . '/trmnl_render.php';
                $modelKey = trim((string)($body['modelKey'] ?? 'trmnl_og'));
                if (!isset(ccrm_devices_catalog()[$modelKey])) $modelKey = 'trmnl_og';
                $deviceName = trim((string)($body['deviceName'] ?? '')) ?: 'Preview Device';
                $lang = in_array((string)($body['lang'] ?? 'en'), ['en', 'sk', 'hu'], true) ? (string)$body['lang'] : 'en';
                $layout = is_array($body['layout'] ?? null) ? $body['layout'] : [];
                $png = ccrm_trmnl_render_screen_png(
                    $pdo,
                    ['name' => $deviceName, 'modelKey' => $modelKey],
                    ['modelKey' => $modelKey, 'layout' => $layout],
                    time(),
                    $lang
                );
                header('Content-Type: image/png');
                header('Content-Length: ' . strlen($png));
                header('Cache-Control: no-store');
                echo $png;
                exit;
            }
            default:
                $fail('invalid_input', 400);
        }
    } catch (\Throwable $e) {
        $fail('server_error', 500);
    }
}
