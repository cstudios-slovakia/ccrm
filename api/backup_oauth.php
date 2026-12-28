<?php
/**
 * Admin-only OAuth 2.0 + PKCE popup flow for backup destinations:
 *   gdrive, onedrive, dropbox
 *
 * Modeled strictly on public/api/graph_oauth.php:
 *   GET/POST ?action=start&provider=gdrive|onedrive|dropbox&destinationId=<id>
 *   GET      ?code=...&state=...    (provider redirect URI callback)
 *   POST     ?action=disconnect     ({ destinationId })
 *
 * state + PKCE verifier + provider + destinationId + user live in PHP session (10 min TTL),
 * single-use on matching state. Encrypted refreshToken is stored directly in
 * backup_destinations.config_json and NEVER returned to the browser.
 * Callback posts { type: 'ccrm-backup-oauth', ok, provider, destinationId, error? } to opener.
 */
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/backups_schema.php';
require_once __DIR__ . '/backup_drivers.php';

ccrm_send_cors('GET, POST, OPTIONS');

if (!defined('CCRM_BACKUP_OAUTH_TTL')) {
    define('CCRM_BACKUP_OAUTH_TTL', 600);
}

if (!function_exists('ccrm_backup_oauth_redirect_uri')) {
    function ccrm_backup_oauth_redirect_uri(\PDO $pdo): string {
        return ccrm_app_base_url($pdo) . 'api/backup_oauth.php';
    }
}

function ccrm_backup_oauth_json(array $payload, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    echo json_encode($payload);
    exit;
}

function ccrm_backup_oauth_page(array $result, string $appUrl, string $lang): void {
    $text = [
        'en' => ['ok' => 'Backup account connected. You can close this window.', 'fail' => 'Could not connect backup account.', 'back' => 'Back to the application'],
        'sk' => ['ok' => 'Účet zálohovania je pripojený. Toto okno môžete zavrieť.', 'fail' => 'Účet zálohovania sa nepodarilo pripojiť.', 'back' => 'Späť do aplikácie'],
        'hu' => ['ok' => 'A biztonsági mentés fiókja csatlakoztatva. Ezt az ablakot bezárhatja.', 'fail' => 'A biztonsági mentés fiókját nem sikerült csatlakoztatni.', 'back' => 'Vissza az alkalmazáshoz'],
    ][in_array($lang, ['sk', 'hu'], true) ? $lang : 'en'];
    $flags = JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT;
    $esc = static fn($s) => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
    http_response_code(200);
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    header('Referrer-Policy: no-referrer');
    echo '<!doctype html><html lang="' . $esc($lang) . '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<title>' . $esc(KOPERNIQ_PRODUCT_NAME) . '</title>'
        . '<style>body{font-family:system-ui,-apple-system,Segoe UI,Arial,sans-serif;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f8fafc;color:#1e293b}'
        . 'main{max-width:440px;padding:32px;text-align:center}h1{font-size:18px;margin:0 0 12px}p{font-size:14px;line-height:1.5;margin:0 0 16px;color:#475569}a{color:#4f46e5;font-weight:600}</style></head><body><main>'
        . '<h1>' . $esc(!empty($result['ok']) ? $text['ok'] : $text['fail']) . '</h1>'
        . (empty($result['ok']) && !empty($result['error']) ? '<p>' . $esc($result['error']) . '</p>' : '')
        . ($appUrl !== '' ? '<p><a href="' . $esc($appUrl) . '">' . $esc($text['back']) . '</a></p>' : '')
        . '</main><script>(function(){var r=' . json_encode(['type' => 'ccrm-backup-oauth'] + $result, $flags) . ';'
        . 'try{if(window.opener&&!window.opener.closed){window.opener.postMessage(r,window.location.origin);window.close();return;}}catch(e){}'
        . ($appUrl !== '' && !empty($result['ok']) ? 'window.location.replace(' . json_encode($appUrl . '#settings/system/backups', $flags) . ');' : '')
        . '})();</script></body></html>';
    exit;
}

function ccrm_backup_oauth_provider_app(string $provider, array $cfg, \PDO $pdo): array {
    if ($provider === 'onedrive') {
        return ccrm_backup_onedrive_app($cfg, $pdo);
    }
    if ($provider === 'gdrive') {
        $clientId = trim((string)($cfg['clientId'] ?? ''));
        $clientSecret = (string)($cfg['clientSecret'] ?? '');
        if ($clientId === '' || $clientSecret === '') {
            throw new \RuntimeException('Google Drive OAuth requires clientId and clientSecret saved on this destination first.');
        }
        return ['clientId' => $clientId, 'clientSecret' => $clientSecret];
    }
    if ($provider === 'dropbox') {
        $appKey = trim((string)($cfg['appKey'] ?? ($cfg['clientId'] ?? '')));
        $appSecret = (string)($cfg['appSecret'] ?? ($cfg['clientSecret'] ?? ''));
        if ($appKey === '' || $appSecret === '') {
            throw new \RuntimeException('Dropbox OAuth requires appKey and appSecret saved on this destination first.');
        }
        return ['clientId' => $appKey, 'clientSecret' => $appSecret];
    }
    throw new \RuntimeException('Unsupported OAuth provider: ' . $provider);
}

function ccrm_backup_oauth_authorize_url(string $provider, array $app, string $redirectUri, string $state, string $challenge): string {
    if ($provider === 'gdrive') {
        return 'https://accounts.google.com/o/oauth2/v2/auth?' . http_build_query([
            'client_id'             => $app['clientId'],
            'redirect_uri'          => $redirectUri,
            'response_type'         => 'code',
            'scope'                 => 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email',
            'access_type'           => 'offline',
            'prompt'                => 'consent select_account',
            'include_granted_scopes' => 'true',
            'state'                 => $state,
            'code_challenge'        => $challenge,
            'code_challenge_method' => 'S256',
        ], '', '&', PHP_QUERY_RFC3986);
    }
    if ($provider === 'onedrive') {
        $tenant = (string)($app['tenantId'] ?? 'common');
        return 'https://login.microsoftonline.com/' . rawurlencode($tenant) . '/oauth2/v2.0/authorize?' . http_build_query([
            'client_id'             => $app['clientId'],
            'redirect_uri'          => $redirectUri,
            'response_type'         => 'code',
            'response_mode'         => 'query',
            'scope'                 => 'offline_access Files.ReadWrite.AppFolder User.Read',
            'prompt'                => 'select_account',
            'state'                 => $state,
            'code_challenge'        => $challenge,
            'code_challenge_method' => 'S256',
        ], '', '&', PHP_QUERY_RFC3986);
    }
    if ($provider === 'dropbox') {
        return 'https://www.dropbox.com/oauth2/authorize?' . http_build_query([
            'client_id'             => $app['clientId'],
            'redirect_uri'          => $redirectUri,
            'response_type'         => 'code',
            'token_access_type'     => 'offline',
            'state'                 => $state,
            'code_challenge'        => $challenge,
            'code_challenge_method' => 'S256',
        ], '', '&', PHP_QUERY_RFC3986);
    }
    throw new \RuntimeException('Unsupported OAuth provider: ' . $provider);
}

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    ccrm_backup_oauth_json(['success' => false, 'error' => (KOPERNIQ_PRODUCT_NAME . ' is not installed yet.')], 503);
}
require_once $configFile;

$isCallback = isset($_GET['state']) && (isset($_GET['code']) || isset($_GET['error']));
$action = (string)($_GET['action'] ?? '');
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

$user = ccrm_current_user(true);
if ($user === null) {
    if ($isCallback || ($method === 'GET' && $action === 'start')) {
        ccrm_backup_oauth_page(['ok' => false, 'provider' => '', 'destinationId' => '', 'error' => 'You are not signed in. Please sign in as an administrator and try again.'], '', 'en');
    }
    ccrm_require_auth();
}
if (!ccrm_is_admin($user)) {
    if ($isCallback || ($method === 'GET' && $action === 'start')) {
        ccrm_backup_oauth_page(['ok' => false, 'provider' => '', 'destinationId' => '', 'error' => 'Administrator privileges are required.'], '', 'en');
    }
    ccrm_backup_oauth_json(['success' => false, 'error' => 'Administrator privileges required.'], 403);
}
if (!$isCallback && $method === 'POST' && ccrm_is_cross_site_mutation()) {
    ccrm_backup_oauth_json(['success' => false, 'error' => 'Cross-origin request blocked.'], 403);
}

try {
    $pdo = get_db_connection();
    ccrm_backups_ensure_tables($pdo);
} catch (\Throwable $e) {
    if ($isCallback || ($method === 'GET' && $action === 'start')) {
        ccrm_backup_oauth_page(['ok' => false, 'provider' => '', 'destinationId' => '', 'error' => 'Database connection failed.'], '', 'en');
    }
    ccrm_backup_oauth_json(['success' => false, 'error' => 'Database connection failed.'], 500);
}

$lang = 'en';
try {
    $l = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'SYSTEM_LANGUAGE'")->fetchColumn();
    $lang = is_string($l) && $l !== '' ? $l : 'en';
} catch (\Throwable $e) {
}
$appUrl = ccrm_app_base_url($pdo);

// ── OAuth Callback ───────────────────────────────────────────────────────────
if ($isCallback) {
    ccrm_start_session();
    $pending = $_SESSION['ccrm_backup_oauth'] ?? null;
    $state = (string)$_GET['state'];
    $stateMatches = is_array($pending) && hash_equals((string)($pending['state'] ?? ''), $state);
    if ($stateMatches || (is_array($pending) && (int)($pending['started'] ?? 0) < time() - CCRM_BACKUP_OAUTH_TTL)) {
        unset($_SESSION['ccrm_backup_oauth']);
    }
    if (
        !$stateMatches
        || (int)($pending['started'] ?? 0) < time() - CCRM_BACKUP_OAUTH_TTL
        || (string)($pending['user'] ?? '') !== (string)($user['id'] ?? '')
    ) {
        ccrm_backup_oauth_page(['ok' => false, 'provider' => '', 'destinationId' => '', 'error' => 'This OAuth request has expired or was already used. Start again from Backup Settings.'], $appUrl, $lang);
    }

    $provider = (string)($pending['provider'] ?? '');
    $destId = (string)($pending['destinationId'] ?? '');
    $fail = static function (string $msg) use ($provider, $destId, $appUrl, $lang): void {
        ccrm_backup_oauth_page(['ok' => false, 'provider' => $provider, 'destinationId' => $destId, 'error' => $msg], $appUrl, $lang);
    };

    if (isset($_GET['error'])) {
        $desc = trim(preg_replace('/\s+/', ' ', (string)($_GET['error_description'] ?? $_GET['error'])));
        $fail('Authorization cancelled or failed: ' . mb_substr($desc, 0, 240));
    }

    $stmt = $pdo->prepare("SELECT * FROM `backup_destinations` WHERE `id` = ?");
    $stmt->execute([$destId]);
    $destRow = $stmt->fetch(\PDO::FETCH_ASSOC);
    if (!$destRow) {
        $fail('Backup destination no longer exists.');
    }
    $cfg = ccrm_backup_decode_dest_config($destRow, true);
    $rawCfg = ccrm_backup_decode_dest_config($destRow, false);

    try {
        $app = ccrm_backup_oauth_provider_app($provider, $cfg, $pdo);
        $fields = [
            'grant_type'    => 'authorization_code',
            'code'          => (string)$_GET['code'],
            'redirect_uri'  => (string)$pending['redirect'],
            'client_id'     => $app['clientId'],
            'client_secret' => $app['clientSecret'],
            'code_verifier' => (string)$pending['verifier'],
        ];
        if ($provider === 'gdrive') {
            $tokenUrl = 'https://oauth2.googleapis.com/token';
        } elseif ($provider === 'onedrive') {
            $tokenUrl = 'https://login.microsoftonline.com/' . rawurlencode((string)($app['tenantId'] ?? 'common')) . '/oauth2/v2.0/token';
        } else {
            $tokenUrl = 'https://api.dropboxapi.com/oauth2/token';
        }

        $res = ccrm_backup_curl_exec_request('POST', $tokenUrl, [
            'Content-Type: application/x-www-form-urlencoded',
            'Accept: application/json',
        ], http_build_query($fields, '', '&', PHP_QUERY_RFC3986), ['timeout' => 30]);
        $data = json_decode($res['body'], true);
        if ($res['status'] !== 200 || !is_array($data) || empty($data['refresh_token'])) {
            $errHint = is_array($data) ? (string)($data['error_description'] ?? ($data['error'] ?? $res['status'])) : (string)$res['status'];
            $fail('Token exchange did not return a refresh token (' . mb_substr($errHint, 0, 200) . ').');
        }

        $accessToken = (string)($data['access_token'] ?? '');
        $refreshToken = (string)$data['refresh_token'];
        $account = '';
        if ($accessToken !== '') {
            if ($provider === 'gdrive') {
                $me = ccrm_backup_curl_exec_request('GET', 'https://www.googleapis.com/oauth2/v2/userinfo', ['Authorization: Bearer ' . $accessToken], null, ['timeout' => 15]);
                $meData = json_decode($me['body'], true);
                $account = (string)($meData['email'] ?? '');
            } elseif ($provider === 'onedrive') {
                $me = ccrm_backup_curl_exec_request('GET', 'https://graph.microsoft.com/v1.0/me?%24select=mail,userPrincipalName', ['Authorization: Bearer ' . $accessToken], null, ['timeout' => 15]);
                $meData = json_decode($me['body'], true);
                $account = (string)(($meData['mail'] ?? '') ?: ($meData['userPrincipalName'] ?? ''));
            } elseif ($provider === 'dropbox') {
                $me = ccrm_backup_curl_exec_request('POST', 'https://api.dropboxapi.com/2/users/get_current_account', [
                    'Authorization: Bearer ' . $accessToken,
                    'Content-Type: application/json',
                ], 'null', ['timeout' => 15]);
                $meData = json_decode($me['body'], true);
                $account = (string)($meData['email'] ?? '');
            }
        }

        $rawCfg['refreshToken'] = ccrm_encrypt_secret($refreshToken);
        if ($accessToken !== '') {
            $rawCfg['accessToken'] = ccrm_encrypt_secret($accessToken);
            $rawCfg['accessTokenExp'] = time() + max(60, (int)($data['expires_in'] ?? 3600));
        }
        $rawCfg['oauthAccount'] = $account;

        $pdo->prepare("UPDATE `backup_destinations` SET `config_json` = ?, `updated_at` = ? WHERE `id` = ?")
            ->execute([json_encode($rawCfg, JSON_UNESCAPED_UNICODE), gmdate('Y-m-d H:i:s'), $destId]);
        ccrm_audit_log($pdo, $user, 'backup.oauth_connect', 'Connected ' . $provider . ' for destination ' . $destId . ($account !== '' ? ' (' . $account . ')' : ''));

        ccrm_backup_oauth_page(['ok' => true, 'provider' => $provider, 'destinationId' => $destId, 'account' => $account], $appUrl, $lang);
    } catch (\Throwable $e) {
        if (function_exists('ccrm_log_exception')) {
            ccrm_log_exception($e);
        }
        $fail($e->getMessage());
    }
}

$input = $method === 'POST' ? json_decode((string)file_get_contents('php://input'), true) : [];
if (!is_array($input)) {
    $input = [];
}

// ── Start OAuth ──────────────────────────────────────────────────────────────
if ($action === 'start' && ($method === 'GET' || $method === 'POST')) {
    $provider = strtolower(trim((string)($_GET['provider'] ?? ($input['provider'] ?? ''))));
    $destId = trim((string)($_GET['destinationId'] ?? ($input['destinationId'] ?? '')));
    if (!in_array($provider, ['gdrive', 'onedrive', 'dropbox'], true) || $destId === '') {
        if ($method === 'GET') {
            ccrm_backup_oauth_page(['ok' => false, 'provider' => $provider, 'destinationId' => $destId, 'error' => 'Invalid provider or missing destinationId.'], $appUrl, $lang);
        }
        ccrm_backup_oauth_json(['success' => false, 'error' => 'Invalid provider or missing destinationId.'], 400);
    }

    $stmt = $pdo->prepare("SELECT * FROM `backup_destinations` WHERE `id` = ?");
    $stmt->execute([$destId]);
    $destRow = $stmt->fetch(\PDO::FETCH_ASSOC);
    if (!$destRow) {
        if ($method === 'GET') {
            ccrm_backup_oauth_page(['ok' => false, 'provider' => $provider, 'destinationId' => $destId, 'error' => 'Save the destination first before connecting OAuth.'], $appUrl, $lang);
        }
        ccrm_backup_oauth_json(['success' => false, 'error' => 'Backup destination not found. Save it first.'], 404);
    }
    $cfg = ccrm_backup_decode_dest_config($destRow, true);
    try {
        $app = ccrm_backup_oauth_provider_app($provider, $cfg, $pdo);
    } catch (\Throwable $e) {
        if ($method === 'GET') {
            ccrm_backup_oauth_page(['ok' => false, 'provider' => $provider, 'destinationId' => $destId, 'error' => $e->getMessage()], $appUrl, $lang);
        }
        ccrm_backup_oauth_json(['success' => false, 'error' => $e->getMessage()], 409);
    }

    $redirect = ccrm_backup_oauth_redirect_uri($pdo);
    $state = bin2hex(random_bytes(24));
    $verifier = rtrim(strtr(base64_encode(random_bytes(48)), '+/', '-_'), '=');
    $challenge = rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '=');

    ccrm_start_session();
    $_SESSION['ccrm_backup_oauth'] = [
        'state'         => $state,
        'verifier'      => $verifier,
        'redirect'      => $redirect,
        'provider'      => $provider,
        'destinationId' => $destId,
        'user'          => (string)($user['id'] ?? ''),
        'started'       => time(),
    ];

    $authUrl = ccrm_backup_oauth_authorize_url($provider, $app, $redirect, $state, $challenge);
    if ($method === 'GET') {
        header('Cache-Control: no-store');
        header('Location: ' . $authUrl, true, 302);
        exit;
    }
    ccrm_backup_oauth_json(['success' => true, 'url' => $authUrl]);
}

// ── Disconnect OAuth ─────────────────────────────────────────────────────────
if ($method === 'POST' && $action === 'disconnect') {
    $destId = trim((string)($input['destinationId'] ?? ($input['id'] ?? '')));
    if ($destId === '') {
        ccrm_backup_oauth_json(['success' => false, 'error' => 'destinationId is required.'], 400);
    }
    $stmt = $pdo->prepare("SELECT * FROM `backup_destinations` WHERE `id` = ?");
    $stmt->execute([$destId]);
    $destRow = $stmt->fetch(\PDO::FETCH_ASSOC);
    if (!$destRow) {
        ccrm_backup_oauth_json(['success' => false, 'error' => 'Destination not found.'], 404);
    }
    $rawCfg = ccrm_backup_decode_dest_config($destRow, false);
    unset($rawCfg['refreshToken'], $rawCfg['accessToken'], $rawCfg['accessTokenExp'], $rawCfg['oauthAccount']);
    $pdo->prepare("UPDATE `backup_destinations` SET `config_json` = ?, `updated_at` = ? WHERE `id` = ?")
        ->execute([json_encode($rawCfg, JSON_UNESCAPED_UNICODE), gmdate('Y-m-d H:i:s'), $destId]);
    ccrm_audit_log($pdo, $user, 'backup.oauth_disconnect', 'Disconnected OAuth for backup destination ' . $destId);
    ccrm_backup_oauth_json(['success' => true]);
}

ccrm_backup_oauth_json(['success' => false, 'error' => 'Unknown action.'], 400);
