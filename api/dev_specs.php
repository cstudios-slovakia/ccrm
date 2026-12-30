<?php
/**
 * Developer Specifications REST API (`/api/dev_specs.php`).
 *
 * GET:
 *   ?action=list[&status=&client_id=&search=&limit=&offset=]
 *   ?action=get&id=<specId>[&version=<N>]
 *   ?action=versions&id=<specId>
 *   ?action=for_entity&entity_type=project|ticket|task&entity_id=<id>
 *   ?action=download&id=<specId>&format=md|pdf[&version=<N>]
 *   ?action=download_attachment&id=<attId>
 *   ?action=search_entities&entity_type=project|ticket|task&q=<term>
 *
 * POST (JSON or multipart for upload_attachment):
 *   action=create | update | archive | delete | upload_attachment |
 *          delete_attachment | link | unlink | mark_read
 */
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/dev_specs_lib.php';
require_once __DIR__ . '/dev_specs_pdf.php';

ccrm_send_cors('GET, POST, OPTIONS');

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'OPTIONS') {
    exit(0);
}

$respond = static function (int $status, array $payload): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
};

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    $configFile = dirname(__DIR__, 2) . '/config.php';
}
if (file_exists($configFile)) {
    require_once $configFile;
}

if (php_sapi_name() !== 'cli') {
    $user = ccrm_require_auth();
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }
} else {
    $user = ['id' => 'cli', 'name' => 'CLI', 'email' => 'cli@localhost', 'role' => 'Admin'];
}

try {
    $pdo = function_exists('get_db_connection') ? get_db_connection() : ccrm_auth_pdo();
    ccrm_apply_schema($pdo);
} catch (\Throwable $e) {
    error_log('[dev_specs] DB error: ' . $e->getMessage());
    $respond(500, ['ok' => false, 'error' => 'Database connection failed.']);
}

$scope = ccrm_read_scope($pdo, $user);

if ($method === 'GET') {
    $action = trim((string)($_GET['action'] ?? 'list'));
    switch ($action) {
        case 'list': {
            $res = ccrm_dev_spec_list($pdo, $scope, $_GET);
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        case 'get': {
            $ver = isset($_GET['version']) && is_numeric($_GET['version']) ? (int)$_GET['version'] : null;
            $res = ccrm_dev_spec_get($pdo, $scope, (string)($_GET['id'] ?? ''), $ver);
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        case 'versions': {
            $res = ccrm_dev_spec_versions($pdo, $scope, (string)($_GET['id'] ?? ''));
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        case 'for_entity': {
            $res = ccrm_dev_spec_for_entity($pdo, $scope, (string)($_GET['entity_type'] ?? ''), (string)($_GET['entity_id'] ?? ''));
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        case 'search_entities': {
            $res = ccrm_dev_spec_search_entities($pdo, $scope, (string)($_GET['entity_type'] ?? ''), (string)($_GET['q'] ?? ''));
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        case 'download': {
            $specId = (string)($_GET['id'] ?? '');
            $format = strtolower(trim((string)($_GET['format'] ?? 'md')));
            $ver = isset($_GET['version']) && is_numeric($_GET['version']) ? (int)$_GET['version'] : null;
            $res = ccrm_dev_spec_get($pdo, $scope, $specId, $ver);
            if (!$res['ok']) {
                $respond((int)($res['status'] ?? 400), $res);
            }
            $spec = $res['spec'];
            $safeCode = preg_replace('/[^A-Za-z0-9\-_]+/', '_', (string)($spec['code'] ?? 'SPEC'));
            $vNum = (int)($spec['viewed_version'] ?? $spec['current_version'] ?? 1);
            header('X-Content-Type-Options: nosniff');
            header("Content-Security-Policy: sandbox");
            header('Cache-Control: private, no-store');
            if ($format === 'pdf') {
                $bytes = ccrm_dev_spec_export_pdf($spec);
                $fname = "{$safeCode}-v{$vNum}.pdf";
                header('Content-Type: application/pdf');
                header("Content-Disposition: attachment; filename=\"{$fname}\"; filename*=UTF-8''" . rawurlencode($fname));
                header('Content-Length: ' . strlen($bytes));
                echo $bytes;
                exit;
            }
            $bytes = ccrm_dev_spec_export_markdown($spec);
            $fname = "{$safeCode}-v{$vNum}.md";
            header('Content-Type: text/markdown; charset=utf-8');
            header("Content-Disposition: attachment; filename=\"{$fname}\"; filename*=UTF-8''" . rawurlencode($fname));
            header('Content-Length: ' . strlen($bytes));
            echo $bytes;
            exit;
        }
        case 'download_attachment': {
            $res = ccrm_dev_spec_get_attachment_file($pdo, $scope, (string)($_GET['id'] ?? ''));
            if (!$res['ok']) {
                $respond((int)($res['status'] ?? 400), $res);
            }
            $att = $res['attachment'];
            $path = $res['path'];
            $rawName = (string)($att['file_name'] ?? 'attachment');
            $asciiName = preg_replace('/[^A-Za-z0-9._\-]/', '_', $rawName);
            header('X-Content-Type-Options: nosniff');
            header("Content-Security-Policy: sandbox");
            header('Cache-Control: private, no-store');
            header('Content-Type: ' . (string)($att['mime_type'] ?? 'application/octet-stream'));
            header("Content-Disposition: attachment; filename=\"{$asciiName}\"; filename*=UTF-8''" . rawurlencode($rawName));
            header('Content-Length: ' . filesize($path));
            readfile($path);
            exit;
        }
        default:
            $respond(400, ['ok' => false, 'error' => 'Unknown action.']);
    }
}

if ($method === 'POST') {
    $isMultipart = str_contains(strtolower((string)($_SERVER['CONTENT_TYPE'] ?? '')), 'multipart/form-data');
    $body = $isMultipart ? $_POST : (json_decode((string)file_get_contents('php://input'), true) ?: []);
    $action = trim((string)($body['action'] ?? ($_GET['action'] ?? '')));

    switch ($action) {
        case 'create': {
            $res = ccrm_dev_spec_create($pdo, $scope, $user, $body);
            $respond($res['ok'] ? 201 : (int)($res['status'] ?? 400), $res);
        }
        case 'update': {
            $res = ccrm_dev_spec_update($pdo, $scope, $user, (string)($body['id'] ?? ''), $body);
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        case 'archive': {
            $res = ccrm_dev_spec_update($pdo, $scope, $user, (string)($body['id'] ?? ''), ['status' => 'archived']);
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        case 'delete': {
            $hard = !empty($body['hard_delete']);
            $res = ccrm_dev_spec_delete($pdo, $scope, $user, (string)($body['id'] ?? ''), $hard);
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        case 'upload_attachment': {
            $specId = trim((string)($body['spec_id'] ?? ($body['id'] ?? '')));
            if ($isMultipart && isset($_FILES['file']) && is_array($_FILES['file'])) {
                $err = (int)($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE);
                if ($err !== UPLOAD_ERR_OK) {
                    $respond(400, ['ok' => false, 'error' => 'Upload failed (error code ' . $err . ').']);
                }
                $bytes = (string)@file_get_contents((string)$_FILES['file']['tmp_name']);
                $name = (string)($_FILES['file']['name'] ?? 'file');
                $res = ccrm_dev_spec_add_attachment($pdo, $scope, $user, $specId, $name, $bytes);
                $respond($res['ok'] ? 201 : (int)($res['status'] ?? 400), $res);
            }
            $name = (string)($body['file_name'] ?? '');
            $b64 = (string)($body['content_base64'] ?? ($body['data_url'] ?? ''));
            if (str_contains($b64, ',')) {
                $b64 = substr($b64, strpos($b64, ',') + 1);
            }
            $bytes = base64_decode($b64, true);
            if ($bytes === false) {
                $respond(400, ['ok' => false, 'error' => 'Invalid base64 attachment payload.']);
            }
            $res = ccrm_dev_spec_add_attachment($pdo, $scope, $user, $specId, $name, $bytes);
            $respond($res['ok'] ? 201 : (int)($res['status'] ?? 400), $res);
        }
        case 'delete_attachment': {
            $res = ccrm_dev_spec_delete_attachment($pdo, $scope, $user, (string)($body['id'] ?? ($body['attachment_id'] ?? '')));
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        case 'link': {
            $res = ccrm_dev_spec_link($pdo, $scope, $user, (string)($body['spec_id'] ?? ''), (string)($body['entity_type'] ?? ''), (string)($body['entity_id'] ?? ''));
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        case 'unlink': {
            $res = ccrm_dev_spec_unlink($pdo, $scope, $user, (string)($body['spec_id'] ?? ''), (string)($body['entity_type'] ?? ''), (string)($body['entity_id'] ?? ''));
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        case 'mark_read': {
            $ver = isset($body['version']) && is_numeric($body['version']) ? (int)$body['version'] : null;
            $res = ccrm_dev_spec_mark_read($pdo, $scope, (string)($body['spec_id'] ?? ($body['id'] ?? '')), $ver);
            $respond($res['ok'] ? 200 : (int)($res['status'] ?? 400), $res);
        }
        default:
            $respond(400, ['ok' => false, 'error' => 'Unknown action.']);
    }
}

$respond(405, ['ok' => false, 'error' => 'Method not allowed.']);
