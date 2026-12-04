<?php
/**
 * Dynamic Client Registration (RFC 7591) for the MCP gateway's OAuth sign-in (see oauth_lib.php).
 *
 * Open by design, as the MCP authorization spec expects: registering grants nothing. A client
 * only ever acts after a signed-in user approved it on the consent page, which shows its name
 * and where it sends the user back to. Registrations are limited per IP address, and ones that
 * never led to a connection are deleted after 30 days.
 */

require_once __DIR__ . '/oauth_lib.php';

ccrm_oauth_api_headers('POST, OPTIONS');

if (!ccrm_oauth_enabled()) {
    ccrm_oauth_error(404, 'not_found', 'OAuth sign-in is switched off on this server. Connect with a personal key.');
}
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    ccrm_oauth_error(405, 'invalid_request', 'Use POST');
}

$meta = json_decode((string)file_get_contents('php://input'), true);
if (!is_array($meta)) {
    ccrm_oauth_error(400, 'invalid_client_metadata', 'The body must be a JSON object');
}

$uris = $meta['redirect_uris'] ?? null;
if (!is_array($uris) || !$uris || count($uris) > 20) {
    ccrm_oauth_error(400, 'invalid_redirect_uri', 'redirect_uris must list 1 to 20 addresses');
}
foreach ($uris as $u) {
    if (!is_string($u) || !ccrm_oauth_redirect_uri_ok($u)) {
        ccrm_oauth_error(400, 'invalid_redirect_uri', 'A redirect URI must be https, http to localhost, or an app scheme, without a fragment');
    }
}

// RFC 7591 §2: the default is client_secret_basic. MCP clients normally ask for "none".
$method = (string)($meta['token_endpoint_auth_method'] ?? 'client_secret_basic');
if (!in_array($method, ['none', 'client_secret_basic', 'client_secret_post'], true)) {
    ccrm_oauth_error(400, 'invalid_client_metadata', 'token_endpoint_auth_method must be none, client_secret_basic or client_secret_post');
}
$grantTypes = $meta['grant_types'] ?? ['authorization_code'];
if (!is_array($grantTypes) || !in_array('authorization_code', $grantTypes, true)) {
    ccrm_oauth_error(400, 'invalid_client_metadata', 'grant_types must include authorization_code');
}
$responseTypes = $meta['response_types'] ?? ['code'];
if (!is_array($responseTypes) || !in_array('code', $responseTypes, true)) {
    ccrm_oauth_error(400, 'invalid_client_metadata', 'response_types must include code');
}

$name = is_string($meta['client_name'] ?? null) ? trim(preg_replace('/[\x00-\x1F\x7F]/u', '', $meta['client_name'])) : '';
if ($name === '') {
    $name = (string)(parse_url((string)$uris[0], PHP_URL_HOST) ?: 'AI app');
}
$name = mb_substr($name, 0, 255);
$clientUri = is_string($meta['client_uri'] ?? null) && strncmp($meta['client_uri'], 'https://', 8) === 0 ? substr($meta['client_uri'], 0, 500) : null;

$pdo = ccrm_oauth_pdo();
$ip = substr((string)($_SERVER['REMOTE_ADDR'] ?? ''), 0, 45);
$count = $pdo->prepare("SELECT COUNT(*) FROM `oauth_clients` WHERE `registered_ip` = ? AND `created_at` > NOW() - INTERVAL 1 HOUR");
$count->execute([$ip]);
if ((int)$count->fetchColumn() >= CCRM_OAUTH_REGISTER_LIMIT) {
    header('Retry-After: 3600');
    ccrm_oauth_error(429, 'too_many_requests', 'Too many registrations from this address; try again later');
}
if (random_int(1, 20) === 1) {
    ccrm_oauth_cleanup($pdo);
}

$clientId = 'kpc_' . bin2hex(random_bytes(16));
$secret = $method === 'none' ? null : ccrm_oauth_random('kpcs_');
$pdo->prepare(
    "INSERT INTO `oauth_clients` (`client_id`, `client_secret_hash`, `client_name`, `client_uri`, `redirect_uris`, `token_endpoint_auth_method`, `kind`, `registered_ip`, `created_at`)
     VALUES (?, ?, ?, ?, ?, ?, 'dcr', ?, NOW())"
)->execute([$clientId, $secret !== null ? hash('sha256', $secret) : null, $name, $clientUri, json_encode(array_values($uris), JSON_UNESCAPED_SLASHES), $method, $ip !== '' ? $ip : null]);

$out = [
    'client_id' => $clientId,
    'client_id_issued_at' => time(),
    'client_name' => $name,
    'redirect_uris' => array_values($uris),
    'grant_types' => ['authorization_code', 'refresh_token'],
    'response_types' => ['code'],
    'token_endpoint_auth_method' => $method,
    'scope' => CCRM_OAUTH_SCOPE,
];
if ($clientUri !== null) {
    $out['client_uri'] = $clientUri;
}
if ($secret !== null) {
    $out['client_secret'] = $secret;
    $out['client_secret_expires_at'] = 0;
}
ccrm_oauth_json(201, $out);
