<?php
/**
 * External Device Manager REST API (never routed through sync.php).
 *
 * GET  ?action=bootstrap   list devices + caller caps (requires `devices` view)
 * GET  ?action=get&id=<id> single device + caller caps (requires `devices` view)
 * POST { action: create | update | delete }
 *
 * Errors: {success:false, code}. 403 forbidden / module_disabled, 404 not_found,
 * 422 invalid_input / name_required / invalid_device_model.
 */

require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/deleted_records.php';
require_once __DIR__ . '/devices_schema.php';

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

    function ccrm_devices_project(array $row): array {
        $catalog = ccrm_devices_catalog();
        $modelKey = (string)$row['model_key'];
        $spec = $catalog[$modelKey] ?? [
            'modelKey' => $modelKey,
            'manufacturer' => 'Unknown',
            'modelName' => $modelKey,
            'deviceType' => 'other',
            'category' => 'other',
            'editorKey' => 'generic',
        ];
        $config = null;
        if (isset($row['config_json']) && is_string($row['config_json']) && $row['config_json'] !== '') {
            $decoded = json_decode($row['config_json'], true);
            if (is_array($decoded)) $config = $decoded;
        }
        // ponytail: status derived from config_json; add status/last_seen_at columns in Phase 2
        $status = empty($config) ? 'unconfigured' : 'configured';
        return [
            'id' => (string)$row['id'],
            'name' => (string)$row['name'],
            'modelKey' => $modelKey,
            'manufacturer' => $spec['manufacturer'],
            'modelName' => $spec['modelName'],
            'deviceType' => $spec['deviceType'],
            'category' => $spec['category'],
            'editorKey' => $spec['editorKey'],
            'location' => isset($row['location']) && $row['location'] !== '' ? (string)$row['location'] : null,
            'notes' => isset($row['notes']) && $row['notes'] !== '' ? (string)$row['notes'] : null,
            'config' => $config,
            'status' => $status,
            'createdById' => isset($row['created_by_id']) ? (string)$row['created_by_id'] : null,
            'createdAt' => ccrm_devices_iso($row['created_at'] ?? null),
            'updatedAt' => ccrm_devices_iso($row['updated_at'] ?? null),
        ];
    }

    function ccrm_devices_list(PDO $pdo): array {
        $rows = $pdo->query("SELECT * FROM `external_devices` ORDER BY `created_at` DESC, `id` DESC")->fetchAll(PDO::FETCH_ASSOC);
        return array_map('ccrm_devices_project', $rows);
    }

    function ccrm_devices_get(PDO $pdo, string $id): ?array {
        $stmt = $pdo->prepare("SELECT * FROM `external_devices` WHERE `id` = ? LIMIT 1");
        $stmt->execute([$id]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        return $row ? ccrm_devices_project($row) : null;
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

        $location = ccrm_devices_clean_optional(isset($input['location']) ? (string)$input['location'] : null, 160);
        $notes = ccrm_devices_clean_optional(isset($input['notes']) ? (string)$input['notes'] : null, 10000);
        $id = 'dev-' . bin2hex(random_bytes(8));
        $now = ccrm_devices_now_sql();
        $userId = isset($user['id']) ? (string)$user['id'] : null;

        $stmt = $pdo->prepare(
            "INSERT INTO `external_devices` (`id`, `name`, `model_key`, `location`, `notes`, `config_json`, `created_by_id`, `created_at`, `updated_at`)
             VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)"
        );
        $stmt->execute([$id, $name, $modelKey, $location, $notes, $userId, $now, $now]);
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
             SET `name` = ?, `location` = ?, `notes` = ?, `config_json` = ?, `updated_at` = ?
             WHERE `id` = ?"
        );
        $upd->execute([$name, $location, $notes, $configJson, $now, $id]);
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
    $readActions = ['bootstrap', 'get'];
    if (in_array($action, $readActions, true) && $method !== 'GET') $fail('method_not_allowed', 405);
    if (!in_array($action, $readActions, true) && $method !== 'POST') $fail('method_not_allowed', 405);

    try {
        switch ($action) {
            case 'bootstrap':
                if (!$caps['view']) $fail('forbidden', 403);
                if (!ccrm_devices_is_module_enabled($pdo)) $fail('module_disabled', 403);
                $respond(['devices' => ccrm_devices_list($pdo), 'caps' => $caps]);
                break;
            case 'get':
                if (!$caps['view']) $fail('forbidden', 403);
                if (!ccrm_devices_is_module_enabled($pdo)) $fail('module_disabled', 403);
                $dev = ccrm_devices_get($pdo, trim((string)($_GET['id'] ?? '')));
                if (!$dev) $fail('not_found', 404);
                $respond(['device' => $dev, 'caps' => $caps]);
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
            default:
                $fail('invalid_input', 400);
        }
    } catch (\Throwable $e) {
        $fail('server_error', 500);
    }
}
