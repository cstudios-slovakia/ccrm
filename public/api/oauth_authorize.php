<?php
/**
 * OAuth authorization endpoint of the MCP gateway (see oauth_lib.php): the page where a user
 * approves an AI app.
 *
 *  GET   checks the request, sends a signed-out user to the app's login (which comes back here
 *        through ?oauth_continue=, see src/utils/oauthContinue.ts) and shows the consent page.
 *  POST  the consent form: Allow issues a one-time code, Deny answers access_denied.
 *
 * Until the client and its redirect URI are verified, errors are shown here and never sent
 * anywhere (RFC 6749 §4.1.2.1). The answer to the form is a small page that moves on by
 * meta refresh instead of a 302: the app's Content-Security-Policy has form-action 'self',
 * and browsers apply that to redirects that follow a form submission.
 */

require_once __DIR__ . '/oauth_lib.php';

header('Cache-Control: no-store');
header('Pragma: no-cache');
header('X-Robots-Tag: noindex');
header('Referrer-Policy: no-referrer');
// Never inside a frame (clickjacking the Allow button). frame-ancestors overrides the site-wide
// X-Frame-Options: SAMEORIGIN, and a second X-Frame-Options value would only conflict with it.
header("Content-Security-Policy: frame-ancestors 'none'");

function ccrm_oauth_h(string $s): string {
    return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function ccrm_oauth_page_strings(): array {
    return [
        'title' => ['en' => 'Connect an AI app', 'sk' => 'Pripojenie AI aplikácie', 'hu' => 'AI-alkalmazás csatlakoztatása'],
        'lead' => [
            'en' => '{app} wants to connect to {system}.',
            'sk' => '{app} sa chce pripojiť k {system}.',
            'hu' => 'A(z) {app} csatlakozni szeretne ehhez: {system}.',
        ],
        'as' => ['en' => 'Signed in as {user}', 'sk' => 'Prihlásený: {user}', 'hu' => 'Bejelentkezve: {user}'],
        'what' => [
            'en' => 'It will be able to read and change what you can read and change in {product}, with your permissions, until you disconnect it in your settings under AI assistant.',
            'sk' => 'Bude môcť čítať a meniť to, čo v {product} môžete čítať a meniť vy, s vašimi oprávneniami, kým ju neodpojíte v nastaveniach v časti AI asistent.',
            'hu' => 'Az Ön jogosultságaival olvashatja és módosíthatja mindazt, amit Ön olvashat és módosíthat a(z) {product} rendszerben, amíg le nem választja a beállítások AI-asszisztens részében.',
        ],
        'back' => [
            'en' => 'After you allow it, you will be sent back to:',
            'sk' => 'Po povolení vás presmerujeme sem:',
            'hu' => 'Az engedélyezés után ide küldjük vissza:',
        ],
        'warn' => [
            'en' => 'Allow it only if you started this connection yourself and you recognize this address.',
            'sk' => 'Povoľte to, len ak ste toto pripojenie spustili sami a túto adresu poznáte.',
            'hu' => 'Csak akkor engedélyezze, ha Ön indította ezt a csatlakozást, és ismeri ezt a címet.',
        ],
        'allow' => ['en' => 'Allow', 'sk' => 'Povoliť', 'hu' => 'Engedélyezés'],
        'deny' => ['en' => 'Deny', 'sk' => 'Zamietnuť', 'hu' => 'Elutasítás'],
        'continue_title' => ['en' => 'Returning to the app', 'sk' => 'Návrat do aplikácie', 'hu' => 'Visszatérés az alkalmazásba'],
        'continue' => ['en' => 'Continue', 'sk' => 'Pokračovať', 'hu' => 'Tovább'],
        'error_title' => ['en' => 'The connection cannot continue', 'sk' => 'Pripojenie nemôže pokračovať', 'hu' => 'A csatlakozás nem folytatható'],
        'unknown_client' => [
            'en' => 'This app is not registered here, or its details could not be loaded. Start the connection again in the AI app.',
            'sk' => 'Táto aplikácia tu nie je zaregistrovaná alebo sa nepodarilo načítať jej údaje. Spustite pripojenie v AI aplikácii znova.',
            'hu' => 'Ez az alkalmazás nincs itt regisztrálva, vagy az adatai nem tölthetők be. Indítsa újra a csatlakozást az AI-alkalmazásban.',
        ],
        'bad_redirect' => [
            'en' => 'The app asked to send you to an address it did not register. For your safety the connection was stopped.',
            'sk' => 'Aplikácia žiadala presmerovanie na adresu, ktorú si nezaregistrovala. Pre vašu bezpečnosť sme pripojenie zastavili.',
            'hu' => 'Az alkalmazás olyan címre akarta átirányítani, amelyet nem regisztrált. Biztonsága érdekében a csatlakozást leállítottuk.',
        ],
        'expired' => [
            'en' => 'This page has expired. Start the connection again in the AI app.',
            'sk' => 'Platnosť tejto stránky vypršala. Spustite pripojenie v AI aplikácii znova.',
            'hu' => 'Ez az oldal lejárt. Indítsa újra a csatlakozást az AI-alkalmazásban.',
        ],
        'disabled' => [
            'en' => 'Sign-in for AI apps is switched off on this server. Ask your administrator, or connect with a personal key.',
            'sk' => 'Prihlásenie AI aplikácií je na tomto serveri vypnuté. Obráťte sa na administrátora alebo sa pripojte osobným kľúčom.',
            'hu' => 'Az AI-alkalmazások bejelentkezése ezen a szerveren ki van kapcsolva. Forduljon a rendszergazdához, vagy csatlakozzon személyes kulccsal.',
        ],
    ];
}

function ccrm_oauth_t(string $key, string $lang, array $vars = []): string {
    $s = ccrm_oauth_page_strings();
    $text = $s[$key][$lang] ?? ($s[$key]['en'] ?? $key);
    foreach ($vars as $k => $v) {
        $text = str_replace('{' . $k . '}', $v, $text);
    }
    return $text;
}

/** A complete small page; $bodyHtml is already escaped. */
function ccrm_oauth_page(int $status, string $lang, string $title, string $bodyHtml, string $head = ''): void {
    http_response_code($status);
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><html lang="' . $lang . '"><head><meta charset="utf-8">'
        . '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">' . $head
        . '<title>' . ccrm_oauth_h($title) . '</title><style>'
        . 'body{margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#1e293b}'
        . 'main{max-width:460px;margin:10vh auto 0;background:#fff;border-radius:12px;padding:32px 28px;box-shadow:0 1px 3px rgba(15,23,42,.12)}'
        . 'h1{font-size:20px;margin:0 0 14px}p{font-size:15px;line-height:1.5;margin:0 0 14px}'
        . '.muted{font-size:13px;color:#64748b}.host{font-family:Consolas,monospace;font-size:14px;background:#f1f5f9;border-radius:6px;padding:8px 10px;word-break:break-all;margin:0 0 14px}'
        . '.warn{font-size:13px;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px 12px}'
        . '.row{display:flex;gap:10px;margin-top:22px}button,.btn{flex:1;border-radius:8px;padding:11px 18px;font-size:15px;cursor:pointer;text-align:center;text-decoration:none}'
        . '.primary{background:#2563eb;color:#fff;border:0}.primary:hover{background:#1d4ed8}'
        . '.secondary{background:#fff;color:#1e293b;border:1px solid #cbd5e1}.secondary:hover{background:#f8fafc}'
        . '@media(max-width:480px){main{margin:0;border-radius:0;min-height:100vh;box-sizing:border-box}}'
        . '</style></head><body><main><h1>' . ccrm_oauth_h($title) . '</h1>' . $bodyHtml . '</main></body></html>';
    exit;
}

function ccrm_oauth_fail_page(string $lang, string $key): void {
    ccrm_oauth_page(400, $lang, ccrm_oauth_t('error_title', $lang), '<p>' . ccrm_oauth_h(ccrm_oauth_t($key, $lang)) . '</p>');
}

function ccrm_oauth_redirect_with(string $uri, array $params): string {
    $params = array_filter($params, static fn($v) => $v !== null && $v !== '');
    return $uri . (strpos($uri, '?') === false ? '?' : '&') . http_build_query($params, '', '&', PHP_QUERY_RFC3986);
}

/** Send the browser on to the app after the form: a page that moves on by itself (see the file comment). */
function ccrm_oauth_continue_page(string $lang, string $url): void {
    $u = ccrm_oauth_h($url);
    ccrm_oauth_page(200, $lang, ccrm_oauth_t('continue_title', $lang),
        '<div class="row"><a class="btn primary" href="' . $u . '">' . ccrm_oauth_h(ccrm_oauth_t('continue', $lang)) . '</a></div>',
        '<meta http-equiv="refresh" content="0;url=' . $u . '">');
}

// ------------------------------------------------------------------ request

$isPost = ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST';
$in = $isPost ? $_POST : $_GET;
$str = static fn(string $k, int $max = 2000): string => is_string($in[$k] ?? null) ? substr($in[$k], 0, $max) : '';

$pdo = ccrm_auth_pdo();
$lang = 'sk';
$override = '';
if ($pdo !== null) {
    try {
        $setting = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'SYSTEM_LANGUAGE'")->fetchColumn();
        $lang = in_array($setting, ['en', 'sk', 'hu'], true) ? $setting : 'sk';
    } catch (\Throwable $e) { /* keep sk */ }
    $override = kprnq_system_title_override($pdo);
}
if (!ccrm_oauth_enabled()) {
    ccrm_oauth_fail_page($lang, 'disabled');
}
if ($pdo === null) {
    ccrm_oauth_page(500, $lang, ccrm_oauth_t('error_title', $lang), '<p>Database connection failed.</p>');
}
ccrm_oauth_ensure_tables($pdo);

$clientId = $str('client_id', 500);
$client = $clientId !== '' ? ccrm_oauth_get_client($pdo, $clientId) : null;
if ($client === null) {
    ccrm_oauth_fail_page($lang, 'unknown_client');
}
$redirectUri = $str('redirect_uri');
if ($redirectUri === '' && count($client['redirect_uris']) === 1) {
    $redirectUri = $client['redirect_uris'][0];
}
if ($redirectUri === '' || !ccrm_oauth_redirect_uri_matches($redirectUri, $client['redirect_uris'])) {
    ccrm_oauth_fail_page($lang, 'bad_redirect');
}

// From here on the redirect URI is trusted, so errors go back to the app.
$state = $str('state', 1000);
$issuer = ccrm_oauth_issuer();
$failToApp = static function (string $error, string $description) use ($redirectUri, $state, $issuer, $isPost, $lang): void {
    $url = ccrm_oauth_redirect_with($redirectUri, ['error' => $error, 'error_description' => $description, 'state' => $state, 'iss' => $issuer]);
    if ($isPost) {
        ccrm_oauth_continue_page($lang, $url);
    }
    header('Location: ' . $url, true, 302);
    exit;
};

if ($str('response_type', 50) !== 'code') {
    $failToApp('unsupported_response_type', 'Only response_type=code is supported');
}
$challenge = $str('code_challenge', 200);
if ($str('code_challenge_method', 20) !== 'S256' || !preg_match('/^[A-Za-z0-9\-._~]{43,128}$/', $challenge)) {
    $failToApp('invalid_request', 'PKCE with code_challenge_method=S256 is required');
}
$resource = $str('resource', 500);
if (!ccrm_oauth_resource_ok($resource)) {
    $failToApp('invalid_target', 'The resource is not this MCP server');
}

$user = ccrm_current_user(true);
if ($user === null) {
    // Sign in first; the app's login page sends the browser back here afterwards.
    $params = ['response_type' => 'code', 'client_id' => $clientId, 'redirect_uri' => $redirectUri, 'code_challenge' => $challenge,
        'code_challenge_method' => 'S256', 'state' => $state, 'scope' => $str('scope', 500), 'resource' => $resource];
    $back = ccrm_oauth_redirect_with(ccrm_oauth_base_path() . '/api/oauth_authorize.php', $params);
    header('Location: ' . ccrm_oauth_base_path() . '/?oauth_continue=' . rawurlencode($back), true, 302);
    exit;
}
$userRow = $pdo->prepare("SELECT `name`, `email` FROM `users` WHERE `id` = ? LIMIT 1");
$userRow->execute([$user['id']]);
$userRow = $userRow->fetch(\PDO::FETCH_ASSOC) ?: ['name' => '', 'email' => $user['email']];

if (empty($_SESSION['ccrm_oauth_csrf'])) {
    $_SESSION['ccrm_oauth_csrf'] = bin2hex(random_bytes(32));
}

if ($isPost) {
    if (!hash_equals((string)$_SESSION['ccrm_oauth_csrf'], $str('csrf', 100))) {
        ccrm_oauth_fail_page($lang, 'expired');
    }
    if ($str('decision', 10) !== 'allow') {
        $failToApp('access_denied', 'The user denied access');
    }
    $code = ccrm_oauth_random();
    $pdo->prepare(
        "INSERT INTO `oauth_codes` (`code_hash`, `client_id`, `user_id`, `redirect_uri`, `code_challenge`, `scope`, `resource`, `created_at`, `expires_at`)
         VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), NOW() + INTERVAL ? SECOND)"
    )->execute([hash('sha256', $code), $clientId, $user['id'], $redirectUri, $challenge, CCRM_OAUTH_SCOPE, $resource !== '' ? $resource : null, CCRM_OAUTH_CODE_TTL]);
    $pdo->prepare("UPDATE `oauth_clients` SET `last_used_at` = NOW() WHERE `client_id` = ?")->execute([$clientId]);
    ccrm_audit_log($pdo, ['id' => $user['id'], 'email' => $user['email']], 'oauth.authorize',
        'Approved MCP access for the app "' . $client['client_name'] . '" (' . $clientId . ')');
    ccrm_oauth_continue_page($lang, ccrm_oauth_redirect_with($redirectUri, ['code' => $code, 'state' => $state, 'iss' => $issuer]));
}

// ------------------------------------------------------------------ consent page

$who = trim((string)$userRow['name']) !== '' ? $userRow['name'] . ' (' . $userRow['email'] . ')' : (string)$userRow['email'];
$target = parse_url($redirectUri);
$scheme = strtolower((string)($target['scheme'] ?? ''));
$shownTarget = in_array($scheme, ['http', 'https'], true) ? $scheme . '://' . ($target['host'] ?? '') . (isset($target['port']) ? ':' . $target['port'] : '') : $scheme . '://';

$hidden = '';
foreach (['response_type' => 'code', 'client_id' => $clientId, 'redirect_uri' => $redirectUri, 'code_challenge' => $challenge,
    'code_challenge_method' => 'S256', 'state' => $state, 'scope' => $str('scope', 500), 'resource' => $resource, 'csrf' => $_SESSION['ccrm_oauth_csrf']] as $k => $v) {
    $hidden .= '<input type="hidden" name="' . ccrm_oauth_h($k) . '" value="' . ccrm_oauth_h((string)$v) . '">';
}
$app = '<strong>' . ccrm_oauth_h((string)$client['client_name']) . '</strong>';
$body = '<p>' . ccrm_oauth_t('lead', $lang, ['app' => $app, 'system' => '<strong>' . ccrm_oauth_h(kprnq_title_with_product($override)) . '</strong>']) . '</p>'
    . '<p class="muted">' . ccrm_oauth_h(ccrm_oauth_t('as', $lang, ['user' => $who])) . '</p>'
    . '<p>' . ccrm_oauth_h(ccrm_oauth_t('what', $lang, ['product' => KOPERNIQ_PRODUCT_NAME])) . '</p>'
    . '<p class="muted">' . ccrm_oauth_h(ccrm_oauth_t('back', $lang)) . '</p>'
    . '<div class="host">' . ccrm_oauth_h($shownTarget) . '</div>'
    . '<p class="warn">' . ccrm_oauth_h(ccrm_oauth_t('warn', $lang)) . '</p>'
    . '<form method="post" action="' . ccrm_oauth_h(ccrm_oauth_base_path() . '/api/oauth_authorize.php') . '">' . $hidden
    . '<div class="row"><button type="submit" name="decision" value="deny" class="secondary">' . ccrm_oauth_h(ccrm_oauth_t('deny', $lang)) . '</button>'
    . '<button type="submit" name="decision" value="allow" class="primary">' . ccrm_oauth_h(ccrm_oauth_t('allow', $lang)) . '</button></div></form>';
ccrm_oauth_page(200, $lang, ccrm_oauth_t('title', $lang), $body);
