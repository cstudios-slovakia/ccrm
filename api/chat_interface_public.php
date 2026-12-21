<?php
/**
 * Public (Unauthenticated) Endpoint for Shareable Chat Interface Links (`/chat.html?token=...`).
 *
 * Security model:
 *  - Connector resolved strictly by `chatPublicToken` (`hash_equals`) on active `chat_interface` rows
 *    with `chatPublicEnabled === true`.
 *  - Every visitor session holds its own high-entropy `sessionToken` (`hash_equals`) bound to one thread.
 *  - Harness enforces `zeroPiiOut = true` when an AI Agent runs on public visitor threads.
 *  - Internal CRM metadata (sentry system notes, tool call steps, entity IDs, models) are stripped.
 */

require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/mail_filing.php';
require_once __DIR__ . '/marveen/marveen_lib.php';

$action = strtolower(trim((string)($_GET['action'] ?? 'info')));
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($action !== 'media') {
    header('Content-Type: application/json; charset=utf-8');
}
header('Cache-Control: no-store, no-cache, must-revalidate');

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    http_response_code(503);
    echo json_encode(['ok' => false, 'error' => (KOPERNIQ_PRODUCT_NAME . ' is not configured.')]);
    exit;
}
require_once $configFile;

try {
    $pdo = get_db_connection();
} catch (\Throwable $e) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'Database unavailable.']);
    exit;
}

if (!function_exists('ccrm_ci_pub_sanitize_messages')) {
    function ccrm_ci_pub_sanitize_messages(array $msgs, string $token, string $threadId, string $sessionToken): array {
        $out = [];
        $formatted = ccrm_marveen_chat_interface_format_messages_url($msgs, '', $token, $threadId, $sessionToken);
        foreach ($formatted as $m) {
            if (!is_array($m)) {
                continue;
            }
            $role = (string)($m['role'] ?? '');
            if ($role === 'system' || !empty($m['silentSentry'])) {
                continue;
            }
            $atts = [];
            if (!empty($m['attachments']) && is_array($m['attachments'])) {
                foreach ($m['attachments'] as $att) {
                    if (!is_array($att)) continue;
                    $atts[] = [
                        'id' => (string)($att['id'] ?? ''),
                        'fileName' => (string)($att['fileName'] ?? 'file'),
                        'mimeType' => (string)($att['mimeType'] ?? 'application/octet-stream'),
                        'sizeBytes' => (int)($att['sizeBytes'] ?? 0),
                        'url' => (string)($att['url'] ?? ''),
                    ];
                }
            }
            $out[] = [
                'id' => (string)($m['id'] ?? ''),
                'role' => $role,
                'author' => $role === 'visitor' ? (string)($m['author'] ?? 'You') : (string)($m['author'] ?? 'Support'),
                'text' => (string)($m['text'] ?? ''),
                'timestamp' => (string)($m['timestamp'] ?? ''),
                'createdAt' => (string)($m['createdAt'] ?? ''),
                'attachments' => $atts,
            ];
        }
        return $out;
    }
}

$input = $method === 'POST' ? json_decode((string)file_get_contents('php://input'), true) : [];
if (!is_array($input)) {
    $input = [];
}

$token = trim((string)($_GET['token'] ?? ($input['token'] ?? ($_POST['token'] ?? ''))));
$connector = ccrm_marveen_chat_interface_find_by_public_token($pdo, $token);
if (!$connector) {
    http_response_code(404);
    echo json_encode(['ok' => false, 'error' => 'Chat link is invalid or disabled.']);
    exit;
}
$connectorId = (string)$connector['id'];
$settings = is_array($connector['settings'] ?? null) ? $connector['settings'] : [];

try {
    if ($action === 'info' && $method === 'GET') {
        $resolved = ccrm_marveen_chat_interface_resolve_agent($pdo, $connector);
        echo json_encode([
            'ok' => true,
            'channelName' => (string)($connector['name'] ?? 'Live Chat'),
            'welcomeMessage' => trim((string)($settings['chatWelcomeMessage'] ?? '')),
            'hasAgent' => $resolved !== null,
            'defaultMode' => (string)($settings['chatDefaultMode'] ?? ($resolved ? 'active' : 'off')),
        ]);
        exit;
    }

    if ($action === 'start' && $method === 'POST') {
        $created = ccrm_marveen_chat_interface_create_thread($pdo, $connector, $input, 'visitor');
        $thread = $created['thread'];
        $tid = (string)$thread['id'];
        $sessTok = (string)$thread['sessionToken'];
        echo json_encode([
            'ok' => true,
            'threadId' => $tid,
            'sessionToken' => $sessTok,
            'channelName' => (string)($connector['name'] ?? 'Live Chat'),
            'thread' => [
                'id' => $tid,
                'name' => (string)($thread['name'] ?? ''),
                'phone' => (string)($thread['phone'] ?? ''),
                'email' => (string)($thread['email'] ?? ''),
            ],
            'messages' => ccrm_ci_pub_sanitize_messages($created['messages'], $token, $tid, $sessTok),
        ]);
        exit;
    }

    $threadId = trim((string)($_GET['threadId'] ?? ($input['threadId'] ?? ($_POST['threadId'] ?? ''))));
    $sessionToken = trim((string)($_GET['sessionToken'] ?? ($input['sessionToken'] ?? ($_POST['sessionToken'] ?? ''))));
    $store = ccrm_marveen_chat_interface_store_read($connectorId);
    $thread = $store['threads'][$threadId] ?? null;

    if (
        !is_array($thread) ||
        ($thread['kind'] ?? '') !== 'visitor' ||
        empty($thread['sessionToken']) ||
        $sessionToken === '' ||
        !hash_equals((string)$thread['sessionToken'], $sessionToken)
    ) {
        http_response_code(403);
        echo json_encode(['ok' => false, 'error' => 'Session expired or invalid. Please start a new chat.']);
        exit;
    }

    if ($action === 'state' && $method === 'GET') {
        $rawMsgs = is_array($store['messages'][$threadId] ?? null) ? $store['messages'][$threadId] : [];
        echo json_encode([
            'ok' => true,
            'channelName' => (string)($connector['name'] ?? 'Live Chat'),
            'thread' => [
                'id' => $threadId,
                'name' => (string)($thread['name'] ?? ''),
                'phone' => (string)($thread['phone'] ?? ''),
                'email' => (string)($thread['email'] ?? ''),
            ],
            'messages' => ccrm_ci_pub_sanitize_messages($rawMsgs, $token, $threadId, $sessionToken),
        ]);
        exit;
    }

    if ($action === 'upload' && $method === 'POST') {
        if (empty($_FILES['file'])) {
            throw new \InvalidArgumentException('No file uploaded.');
        }
        $att = ccrm_marveen_chat_interface_save_upload($connectorId, $_FILES['file']);
        $att['url'] = '/api/chat_interface_public.php?action=media'
            . '&token=' . rawurlencode($token)
            . '&threadId=' . rawurlencode($threadId)
            . '&sessionToken=' . rawurlencode($sessionToken)
            . '&file=' . rawurlencode((string)$att['storageName']);
        echo json_encode(['ok' => true, 'attachment' => $att]);
        exit;
    }

    if ($action === 'media' && $method === 'GET') {
        $file = trim((string)($_GET['file'] ?? ''));
        $owned = false;
        foreach (($store['messages'][$threadId] ?? []) as $m) {
            foreach (($m['attachments'] ?? []) as $att) {
                if ((string)($att['storageName'] ?? '') === $file) {
                    $owned = true;
                    break 2;
                }
            }
        }
        if (!$owned) {
            http_response_code(404);
            exit;
        }
        ccrm_marveen_chat_interface_stream_media($connectorId, $file);
    }

    if ($action === 'send' && $method === 'POST') {
        $text = (string)($input['text'] ?? '');
        $rawAtts = is_array($input['attachments'] ?? null) ? $input['attachments'] : [];
        $validAtts = [];
        $mediaDir = realpath(ccrm_marveen_chat_interface_dir($connectorId) . '/media');
        foreach ($rawAtts as $att) {
            if (!is_array($att)) continue;
            $sName = basename(trim((string)($att['storageName'] ?? '')));
            if (!preg_match('/^att_[a-f0-9]+\.[a-z0-9]+$/i', $sName)) continue;
            $real = $mediaDir !== false ? realpath($mediaDir . DIRECTORY_SEPARATOR . $sName) : false;
            if ($mediaDir === false || $real === false || !str_starts_with($real, $mediaDir . DIRECTORY_SEPARATOR)) continue;
            $validAtts[] = [
                'id' => (string)($att['id'] ?? ('att-' . bin2hex(random_bytes(4)))),
                'fileName' => mb_substr(basename((string)($att['fileName'] ?? $sName)), 0, 180, 'UTF-8'),
                'storageName' => $sName,
                'mimeType' => mb_substr((string)($att['mimeType'] ?? 'application/octet-stream'), 0, 120, 'UTF-8'),
                'sizeBytes' => (int)(@filesize($real) ?: 0),
                'url' => '',
            ];
        }

        ccrm_marveen_chat_interface_send(
            $pdo,
            $connector,
            $threadId,
            'visitor',
            (string)($thread['name'] ?? 'Visitor'),
            $text,
            $validAtts,
            ''
        );
        $updated = ccrm_marveen_chat_interface_store_read($connectorId);
        $rawMsgs = is_array($updated['messages'][$threadId] ?? null) ? $updated['messages'][$threadId] : [];
        echo json_encode([
            'ok' => true,
            'messages' => ccrm_ci_pub_sanitize_messages($rawMsgs, $token, $threadId, $sessionToken),
        ]);
        exit;
    }

    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'Unsupported action.']);
} catch (\Throwable $e) {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => $e->getMessage()]);
}
