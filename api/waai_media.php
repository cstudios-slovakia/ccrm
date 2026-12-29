<?php
declare(strict_types=1);

/**
 * Authenticated read-only media streamer for WAAI (WhatsApp) attachments.
 * Replaces direct web access to /uploads/.waai/accounts/<id>/media/*.
 */

require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/mail_filing.php';
require_once __DIR__ . '/marveen/marveen_lib.php';

ccrm_send_cors('GET, HEAD, OPTIONS');

$method = $_SERVER['REQUEST_METHOD'] ?? '';
if ($method !== 'GET' && $method !== 'HEAD') {
    http_response_code(405);
    header('Content-Type: application/json');
    echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
    exit;
}

$sessionUser = ccrm_require_auth();

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    http_response_code(503);
    header('Content-Type: application/json');
    echo json_encode(['success' => false, 'message' => (KOPERNIQ_PRODUCT_NAME . ' is not installed yet.')]);
    exit;
}
require_once $configFile;

$account = (string)($_GET['account'] ?? '');
$file = (string)($_GET['file'] ?? '');

$allowedExts = 'jpg|jpeg|png|webp|gif|mp4|mp3|ogg|wav|pdf|xlsx|xls|csv|doc|docx|ppt|pptx|txt|rtf|odt|ods|odp|zip|rar|7z|xml|json|bin';
if (
    !preg_match('/^[a-zA-Z0-9_-]{1,64}$/', $account) ||
    !preg_match('/^[a-zA-Z0-9_-]{1,128}\.(' . $allowedExts . ')$/i', $file)
) {
    http_response_code(400);
    header('Content-Type: application/json');
    echo json_encode(['success' => false, 'message' => 'Invalid media parameters.']);
    exit;
}

// Authorization: admins may view any WhatsApp account; non-admins must be assigned to the matching connector.
$isAdmin = strtolower((string)($sessionUser['role'] ?? '')) === 'admin';
if (!$isAdmin) {
    $pdo = get_db_connection();
    $callerId = (string)($sessionUser['id'] ?? '');
    $authorized = false;
    $rows = $pdo->query("SELECT `id`, `address`, `owner_user_id`, `settings_json` FROM `company_mailboxes` WHERE `is_active` = 1")->fetchAll(\PDO::FETCH_ASSOC) ?: [];
    foreach ($rows as $row) {
        $settings = ccrm_company_mailbox_settings($row);
        $cType = strtolower((string)($settings['connectorType'] ?? ''));
        if ($cType !== 'whatsapp' && !ccrm_is_botman_connector($cType)) {
            continue;
        }
        $row['settings'] = $settings;
        if (ccrm_waai_resolve_account_id($row) !== $account) {
            continue;
        }
        $userIds = [];
        if (is_array($settings['userIds'] ?? null)) {
            foreach ($settings['userIds'] as $uid) {
                $u = trim((string)$uid);
                if ($u !== '' && !in_array($u, $userIds, true)) {
                    $userIds[] = $u;
                }
            }
        }
        $ownerId = trim((string)($row['owner_user_id'] ?? ''));
        if ($ownerId !== '' && !in_array($ownerId, $userIds, true)) {
            $userIds[] = $ownerId;
        }
        if (empty($userIds) || in_array($callerId, $userIds, true)) {
            $authorized = true;
            break;
        }
    }
    if (!$authorized) {
        http_response_code(403);
        header('Content-Type: application/json');
        echo json_encode(['success' => false, 'message' => 'Forbidden']);
        exit;
    }
}

$mediaDir = realpath(ccrm_waai_storage_root() . '/accounts/' . $account . '/media');
if ($mediaDir === false || !is_dir($mediaDir)) {
    http_response_code(404);
    exit;
}

$candidate = $mediaDir . DIRECTORY_SEPARATOR . $file;
if (is_link($candidate) || !is_file($candidate)) {
    http_response_code(404);
    exit;
}

$resolved = realpath($candidate);
if ($resolved === false || !str_starts_with($resolved, $mediaDir . DIRECTORY_SEPARATOR) || $resolved !== $candidate) {
    http_response_code(404);
    exit;
}

$ext = strtolower(pathinfo($resolved, PATHINFO_EXTENSION));
$mimeMap = [
    'jpg'  => 'image/jpeg',
    'jpeg' => 'image/jpeg',
    'png'  => 'image/png',
    'webp' => 'image/webp',
    'gif'  => 'image/gif',
    'mp4'  => 'video/mp4',
    'mp3'  => 'audio/mpeg',
    'ogg'  => 'audio/ogg',
    'wav'  => 'audio/wav',
    'pdf'  => 'application/pdf',
];
$inlineMedia = isset($mimeMap[$ext]);
$contentType = $mimeMap[$ext] ?? 'application/octet-stream';
$size = filesize($resolved);

header('Content-Type: ' . $contentType);
header('X-Content-Type-Options: nosniff');
header('Cache-Control: private, max-age=3600');
if ($size !== false) {
    header('Content-Length: ' . (string)$size);
}
if (!$inlineMedia) {
    header('Content-Disposition: attachment; filename="' . basename($resolved) . '"');
    header("Content-Security-Policy: default-src 'none'; sandbox");
}

if ($method === 'HEAD') {
    exit;
}

readfile($resolved);
exit;
