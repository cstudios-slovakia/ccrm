<?php
/**
 * TRMNL BYOS (Bring Your Own Server) device protocol endpoint.
 * Reached via .htaccess rewrite: /api/trmnl/<route> -> api/trmnl.php.
 *
 * Routes:
 *   GET  /api/setup     Provision api_key + friendly_id (auto-discovery or re-setup)
 *   GET  /api/display   Authenticate ID + Access-Token, log telemetry, resolve schedule, return image_url
 *   GET  /image         HMAC-signed 2-bit/4-bit grayscale PNG bitmap stream
 *   POST /api/log       Device telemetry/error log sink
 */

if (!defined('CCRM_DEVICES_LIB_ONLY')) {
    define('CCRM_DEVICES_LIB_ONLY', true);
}
require_once __DIR__ . '/devices.php';
require_once __DIR__ . '/trmnl_render.php';

if (!function_exists('ccrm_trmnl_normalize_mac')) {
    function ccrm_trmnl_normalize_mac(?string $raw): ?string {
        if ($raw === null) return null;
        $hex = strtoupper(preg_replace('/[^0-9a-fA-F]/', '', $raw));
        if (strlen($hex) !== 12) return null;
        return implode(':', str_split($hex, 2));
    }

    function ccrm_trmnl_generate_friendly_id(PDO $pdo): string {
        $alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
        $max = strlen($alphabet) - 1;
        for ($try = 0; $try < 20; $try++) {
            $id = '';
            for ($i = 0; $i < 6; $i++) {
                $id .= $alphabet[random_int(0, $max)];
            }
            $s1 = $pdo->prepare("SELECT 1 FROM `device_pairings` WHERE `friendly_id` = ? LIMIT 1");
            $s1->execute([$id]);
            $s2 = $pdo->prepare("SELECT 1 FROM `external_devices` WHERE `friendly_id` = ? LIMIT 1");
            $s2->execute([$id]);
            if (!$s1->fetchColumn() && !$s2->fetchColumn()) return $id;
        }
        return strtoupper(bin2hex(random_bytes(3)));
    }

    function ccrm_trmnl_device_lang(?array $device): string {
        $raw = is_array($device['config'] ?? null) ? strtolower(trim((string)($device['config']['language'] ?? ''))) : '';
        return in_array($raw, ['en', 'sk', 'hu'], true) ? $raw : 'en';
    }

    function ccrm_trmnl_headers_map(): array {
        $out = [];
        if (function_exists('getallheaders')) {
            foreach (getallheaders() as $k => $v) {
                $out[strtolower((string)$k)] = trim((string)$v);
            }
        }
        foreach ($_SERVER as $k => $v) {
            if (str_starts_with($k, 'HTTP_')) {
                $name = strtolower(str_replace('_', '-', substr($k, 5)));
                if (!isset($out[$name])) $out[$name] = trim((string)$v);
            }
        }
        return $out;
    }

    function ccrm_trmnl_header(array $headers, string $name): string {
        $key = strtolower($name);
        return isset($headers[$key]) ? trim((string)$headers[$key]) : '';
    }

    function ccrm_trmnl_sign_params(array $params): string {
        ksort($params);
        $payload = http_build_query($params, '', '&', PHP_QUERY_RFC3986);
        return hash_hmac('sha256', $payload, ccrm_secret_key());
    }

    function ccrm_trmnl_verify_params(array $params, string $sig): bool {
        if ($sig === '') return false;
        unset($params['sig']);
        $expected = ccrm_trmnl_sign_params($params);
        return hash_equals($expected, $sig);
    }

    function ccrm_trmnl_image_url(string $baseUrl, array $params): string {
        $params['sig'] = ccrm_trmnl_sign_params($params);
        return rtrim($baseUrl, '/') . '/image?' . http_build_query($params, '', '&', PHP_QUERY_RFC3986);
    }

    function ccrm_trmnl_base_url(): string {
        $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
            || (strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https');
        $scheme = $https ? 'https' : 'http';
        $host = (string)($_SERVER['HTTP_HOST'] ?? 'localhost');
        return "{$scheme}://{$host}/api/trmnl";
    }

    function ccrm_trmnl_parse_telemetry(array $headers): array {
        $batRaw = ccrm_trmnl_header($headers, 'battery-voltage');
        $rssiRaw = ccrm_trmnl_header($headers, 'rssi');
        $fwRaw = ccrm_trmnl_header($headers, 'fw-version');
        $modelRaw = ccrm_trmnl_header($headers, 'model');

        $bat = is_numeric($batRaw) ? round((float)$batRaw, 2) : null;
        if ($bat !== null && ($bat < 0 || $bat > 99.99)) $bat = null;
        $rssi = is_numeric($rssiRaw) ? (int)$rssiRaw : null;
        if ($rssi !== null && ($rssi < -200 || $rssi > 20)) $rssi = null;
        $fw = $fwRaw !== '' ? substr($fwRaw, 0, 32) : null;
        $model = $modelRaw !== '' ? substr($modelRaw, 0, 64) : null;

        return [
            'battery' => $bat,
            'rssi' => $rssi,
            'fw' => $fw,
            'model' => $model,
        ];
    }

    function ccrm_trmnl_guess_model_key(?string $hint, array $headers = []): string {
        $w = (int)ccrm_trmnl_header($headers, 'width');
        if ($w >= 1400 || stripos((string)$hint, 'x') !== false) return 'trmnl_x';
        return 'trmnl_og';
    }

    function ccrm_trmnl_handle_setup(PDO $pdo, array $headers, string $baseUrl, ?int $nowTs = null): array {
        $nowTs = $nowTs ?? time();
        $mac = ccrm_trmnl_normalize_mac(ccrm_trmnl_header($headers, 'id'));
        if ($mac === null) {
            return ['status' => 400, 'body' => ['status' => 400, 'error' => 'missing_or_invalid_mac']];
        }
        $tel = ccrm_trmnl_parse_telemetry($headers);
        $nowSql = ccrm_devices_now_sql();
        $apiKey = bin2hex(random_bytes(16));
        $apiKeyHash = hash('sha256', $apiKey);

        $stmt = $pdo->prepare("SELECT `id`, `friendly_id`, `model_key` FROM `external_devices` WHERE `mac_address` = ? LIMIT 1");
        $stmt->execute([$mac]);
        $existingDev = $stmt->fetch(PDO::FETCH_ASSOC);

        if ($existingDev) {
            $friendlyId = !empty($existingDev['friendly_id'])
                ? (string)$existingDev['friendly_id']
                : ccrm_trmnl_generate_friendly_id($pdo);
            $upd = $pdo->prepare(
                "UPDATE `external_devices`
                 SET `friendly_id` = ?, `api_key_hash` = ?, `battery_voltage` = COALESCE(?, `battery_voltage`),
                     `rssi` = COALESCE(?, `rssi`), `fw_version` = COALESCE(?, `fw_version`), `last_seen_at` = ?
                 WHERE `id` = ?"
            );
            $upd->execute([$friendlyId, $apiKeyHash, $tel['battery'], $tel['rssi'], $tel['fw'], $nowSql, $existingDev['id']]);
            $imgUrl = ccrm_trmnl_image_url($baseUrl, ['d' => (string)$existingDev['id'], 't' => (string)$nowTs]);
            return [
                'status' => 200,
                'body' => [
                    'status' => 200,
                    'api_key' => $apiKey,
                    'friendly_id' => $friendlyId,
                    'image_url' => $imgUrl,
                    'filename' => "conn-{$friendlyId}.png",
                    'message' => 'Connected to Koperniq',
                ],
            ];
        }

        $pStmt = $pdo->prepare("SELECT `friendly_id` FROM `device_pairings` WHERE `mac_address` = ? LIMIT 1");
        $pStmt->execute([$mac]);
        $existingPairing = $pStmt->fetch(PDO::FETCH_ASSOC);
        $friendlyId = ($existingPairing && !empty($existingPairing['friendly_id']))
            ? (string)$existingPairing['friendly_id']
            : ccrm_trmnl_generate_friendly_id($pdo);

        $modelHint = $tel['model'] ?: ccrm_trmnl_guess_model_key(null, $headers);
        if ($existingPairing) {
            $upd = $pdo->prepare(
                "UPDATE `device_pairings`
                 SET `api_key_hash` = ?, `model_hint` = ?, `fw_version` = ?, `battery_voltage` = ?, `rssi` = ?, `last_seen_at` = ?
                 WHERE `mac_address` = ?"
            );
            $upd->execute([$apiKeyHash, $modelHint, $tel['fw'], $tel['battery'], $tel['rssi'], $nowSql, $mac]);
        } else {
            $ins = $pdo->prepare(
                "INSERT INTO `device_pairings`
                 (`mac_address`, `friendly_id`, `api_key_hash`, `model_hint`, `fw_version`, `battery_voltage`, `rssi`, `last_seen_at`, `created_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
            );
            $ins->execute([$mac, $friendlyId, $apiKeyHash, $modelHint, $tel['fw'], $tel['battery'], $tel['rssi'], $nowSql, $nowSql]);
        }

        $imgUrl = ccrm_trmnl_image_url($baseUrl, ['pairing' => $friendlyId, 't' => (string)$nowTs]);
        return [
            'status' => 200,
            'body' => [
                'status' => 200,
                'api_key' => $apiKey,
                'friendly_id' => $friendlyId,
                'image_url' => $imgUrl,
                'filename' => "pair-{$friendlyId}.png",
                'message' => 'Pair this Friendly ID in Koperniq',
            ],
        ];
    }

    function ccrm_trmnl_handle_display(PDO $pdo, array $headers, string $baseUrl, ?int $nowTs = null): array {
        $nowTs = $nowTs ?? time();
        $mac = ccrm_trmnl_normalize_mac(ccrm_trmnl_header($headers, 'id'));
        $token = ccrm_trmnl_header($headers, 'access-token');
        if ($mac === null || $token === '') {
            return ['status' => 401, 'body' => ['status' => 401, 'error' => 'unauthorized']];
        }
        $tokenHash = hash('sha256', $token);
        $tel = ccrm_trmnl_parse_telemetry($headers);
        $nowSql = ccrm_devices_now_sql();

        $stmt = $pdo->prepare("SELECT * FROM `external_devices` WHERE `mac_address` = ? LIMIT 1");
        $stmt->execute([$mac]);
        $devRow = $stmt->fetch(PDO::FETCH_ASSOC);

        if ($devRow) {
            $storedHash = (string)($devRow['api_key_hash'] ?? '');
            if ($storedHash !== '' && !hash_equals($storedHash, $tokenHash)) {
                return ['status' => 401, 'body' => ['status' => 401, 'error' => 'unauthorized']];
            }
            // If pre-registered manually by MAC without an initial /api/setup call, adopt token on first poll.
            $upd = $pdo->prepare(
                "UPDATE `external_devices`
                 SET `api_key_hash` = COALESCE(NULLIF(`api_key_hash`, ''), ?),
                     `battery_voltage` = COALESCE(?, `battery_voltage`),
                     `rssi` = COALESCE(?, `rssi`),
                     `fw_version` = COALESCE(?, `fw_version`),
                     `last_seen_at` = ?
                 WHERE `id` = ?"
            );
            $upd->execute([$tokenHash, $tel['battery'], $tel['rssi'], $tel['fw'], $nowSql, $devRow['id']]);

            $device = ccrm_devices_get($pdo, (string)$devRow['id']);
            $screen = (!empty($device['screenId'])) ? ccrm_devices_get_screen($pdo, (string)$device['screenId']) : null;
            $refreshRate = 900;
            $effectiveScreen = $screen;
            if ($screen) {
                $resolved = ccrm_trmnl_resolve_schedule($pdo, $screen, $nowTs);
                $effectiveScreen = $resolved['screen'];
                $refreshRate = $resolved['refreshRate'];
            }

            $rooms = ccrm_devices_rooms_today($pdo);
            $devLang = ccrm_trmnl_device_lang($device);
            $sysName = (string)($rooms['systemName'] ?? (function_exists('kprnq_resolve_title')
                ? kprnq_resolve_title(kprnq_system_title_override($pdo))
                : 'Koperniq'));

            // Hash the actual rendered PNG bytes so TRMNL skips redrawing whenever
            // the displayed pixels have not changed between scheduled polls.
            $contentHash = null;
            if (extension_loaded('gd')) {
                try {
                    if ($effectiveScreen) {
                        $renderedPng = ccrm_trmnl_render_screen_png($pdo, $device, $effectiveScreen, $nowTs, $devLang, $rooms);
                    } else {
                        $renderedPng = ccrm_trmnl_render_status_png(
                            (string)$device['modelKey'],
                            $sysName,
                            'Device Connected',
                            [
                                "Device: {$device['name']}",
                                'Assign a screen in Koperniq -> External Devices.',
                            ]
                        );
                    }
                    $contentHash = substr(hash('sha256', $renderedPng), 0, 12);
                } catch (\Throwable $e) {
                    $contentHash = null;
                }
            }
            if ($contentHash === null) {
                $hashMaterial = json_encode([
                    'd' => $device['id'],
                    'dn' => $device['name'],
                    'lang' => $devLang,
                    'sys' => $sysName,
                    's' => $effectiveScreen['id'] ?? '',
                    'su' => $effectiveScreen['updatedAt'] ?? '',
                    'res' => $rooms['reservations'] ?? [],
                ]);
                $contentHash = substr(hash('sha256', (string)$hashMaterial), 0, 12);
            }
            $filename = 'kpr-' . $contentHash . '.png';
            $params = [
                'd' => (string)$device['id'],
                's' => (string)($effectiveScreen['id'] ?? ''),
                't' => (string)$nowTs,
            ];
            return [
                'status' => 0 === 0 ? 200 : 200,
                'body' => [
                    'status' => 0,
                    'image_url' => ccrm_trmnl_image_url($baseUrl, $params),
                    'filename' => $filename,
                    'refresh_rate' => $refreshRate,
                    'reset_firmware' => false,
                    'update_firmware' => false,
                    'firmware_url' => '',
                    'special_function' => 'none',
                ],
            ];
        }

        // Unclaimed pending pairing?
        $pStmt = $pdo->prepare("SELECT * FROM `device_pairings` WHERE `mac_address` = ? LIMIT 1");
        $pStmt->execute([$mac]);
        $pairing = $pStmt->fetch(PDO::FETCH_ASSOC);
        if (!$pairing || !hash_equals((string)$pairing['api_key_hash'], $tokenHash)) {
            return ['status' => 401, 'body' => ['status' => 401, 'error' => 'unauthorized']];
        }

        $updP = $pdo->prepare(
            "UPDATE `device_pairings`
             SET `battery_voltage` = COALESCE(?, `battery_voltage`),
                 `rssi` = COALESCE(?, `rssi`),
                 `fw_version` = COALESCE(?, `fw_version`),
                 `last_seen_at` = ?
             WHERE `mac_address` = ?"
        );
        $updP->execute([$tel['battery'], $tel['rssi'], $tel['fw'], $nowSql, $mac]);
        $friendlyId = (string)$pairing['friendly_id'];
        return [
            'status' => 200,
            'body' => [
                'status' => 0,
                'image_url' => ccrm_trmnl_image_url($baseUrl, ['pairing' => $friendlyId, 't' => (string)$nowTs]),
                'filename' => "pair-{$friendlyId}.png",
                'refresh_rate' => 60,
                'reset_firmware' => false,
                'update_firmware' => false,
                'firmware_url' => '',
                'special_function' => 'none',
            ],
        ];
    }
}

if (!defined('CCRM_TRMNL_LIB_ONLY')) {
    $configFile = dirname(__DIR__) . '/config.php';
    if (!file_exists($configFile)) {
        http_response_code(503);
        header('Content-Type: application/json');
        echo json_encode(['status' => 503, 'error' => 'not_installed']);
        exit;
    }
    require_once $configFile;

    try {
        $pdo = get_db_connection();
        ccrm_apply_schema($pdo);
        ccrm_devices_ensure_tables($pdo);
    } catch (\Throwable $e) {
        http_response_code(503);
        header('Content-Type: application/json');
        echo json_encode(['status' => 503, 'error' => 'db_error']);
        exit;
    }

    $reqPath = (string)parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH);
    if (preg_match('#/api/trmnl(/.*)?$#', $reqPath, $m)) {
        $route = $m[1] ?? '/';
    } else {
        $route = (string)($_GET['route'] ?? '/');
    }
    $route = '/' . ltrim($route, '/');
    $headers = ccrm_trmnl_headers_map();
    $baseUrl = ccrm_trmnl_base_url();

    if ($route === '/api/setup') {
        $res = ccrm_trmnl_handle_setup($pdo, $headers, $baseUrl);
        http_response_code($res['status']);
        header('Content-Type: application/json');
        header('Cache-Control: no-store');
        echo json_encode($res['body'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    if ($route === '/api/display') {
        $res = ccrm_trmnl_handle_display($pdo, $headers, $baseUrl);
        http_response_code($res['status']);
        header('Content-Type: application/json');
        header('Cache-Control: no-store');
        echo json_encode($res['body'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    if ($route === '/api/log') {
        http_response_code(200);
        header('Content-Type: application/json');
        echo json_encode(['status' => 0]);
        exit;
    }

    if ($route === '/image') {
        $query = $_GET;
        $sig = (string)($query['sig'] ?? '');
        $ts = (int)($query['t'] ?? 0);
        if (!ccrm_trmnl_verify_params($query, $sig) || abs(time() - $ts) > 900) {
            http_response_code(403);
            exit('Forbidden');
        }
        $sysName = function_exists('kprnq_resolve_title')
            ? kprnq_resolve_title(kprnq_system_title_override($pdo))
            : 'Koperniq';

        if (!empty($query['pairing'])) {
            $fid = strtoupper(trim((string)$query['pairing']));
            $pStmt = $pdo->prepare("SELECT * FROM `device_pairings` WHERE `friendly_id` = ? LIMIT 1");
            $pStmt->execute([$fid]);
            $pRow = $pStmt->fetch(PDO::FETCH_ASSOC);
            $modelKey = ccrm_trmnl_guess_model_key($pRow['model_hint'] ?? null);
            $macLine = $pRow ? ('MAC: ' . $pRow['mac_address']) : '';
            $png = ccrm_trmnl_render_status_png(
                $modelKey,
                $sysName,
                'Ready to Pair',
                ['Open Koperniq -> External Devices and enter:', $macLine],
                $fid
            );
            header('Content-Type: image/png');
            header('Content-Length: ' . strlen($png));
            header('Cache-Control: no-store');
            echo $png;
            exit;
        }

        $devId = trim((string)($query['d'] ?? ''));
        $device = $devId !== '' ? ccrm_devices_get($pdo, $devId) : null;
        if (!$device) {
            http_response_code(404);
            exit('Not found');
        }
        $scrId = trim((string)($query['s'] ?? ($device['screenId'] ?? '')));
        $screen = $scrId !== '' ? ccrm_devices_get_screen($pdo, $scrId) : null;
        if (!$screen) {
            $png = ccrm_trmnl_render_status_png(
                (string)$device['modelKey'],
                $sysName,
                'Device Connected',
                [
                    "Device: {$device['name']}",
                    'Assign a screen in Koperniq -> External Devices.',
                ]
            );
        } else {
            $png = ccrm_trmnl_render_screen_png($pdo, $device, $screen, $ts > 0 ? $ts : time(), ccrm_trmnl_device_lang($device));
        }
        header('Content-Type: image/png');
        header('Content-Length: ' . strlen($png));
        header('Cache-Control: no-store');
        echo $png;
        exit;
    }

    http_response_code(404);
    header('Content-Type: application/json');
    echo json_encode(['status' => 404, 'error' => 'not_found']);
}
