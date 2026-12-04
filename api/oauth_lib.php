<?php
/**
 * OAuth 2.1 sign-in for the MCP gateway, next to the personal keys.
 *
 * An AI app (claude.ai, ChatGPT, Gemini, Grok...) that is given only the MCP URL discovers this
 * server through the 401 answer of api/mcp.php and the two metadata documents, registers itself
 * (Dynamic Client Registration, RFC 7591) or identifies with a Client ID Metadata Document, sends
 * the user here to sign in and approve, and gets short-lived access tokens plus a refresh token.
 * The tokens act with exactly the permissions of the user who approved, like a personal key.
 *
 * What is implemented:
 *  - Protected Resource Metadata (RFC 9728) and Authorization Server Metadata (RFC 8414):
 *    oauth_metadata.php, routed from /.well-known/ by .htaccess.
 *  - Authorization code with PKCE S256 only (OAuth 2.1), resource indicators (RFC 8707),
 *    `iss` in the redirect (RFC 9207): oauth_authorize.php, oauth_token.php.
 *  - Refresh tokens rotated on every use; a refresh token used again after a short grace
 *    window revokes the whole connection (it was copied).
 *  - Connected apps listed and revoked in Settings: oauth_grants.php.
 *
 * Personal keys are untouched: they start with `ccrm_mcp_`, OAuth access tokens with `kpat_`,
 * refresh tokens with `kprt_`, so api/mcp.php knows which table to ask.
 *
 * An operator can switch the whole thing off with `define('CCRM_OAUTH_DISABLED', true);` in
 * config.php; personal keys keep working.
 */

require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/oauth_schema.php';

if (!function_exists('ccrm_oauth_enabled')) {

    define('CCRM_OAUTH_SCOPE', 'mcp');
    define('CCRM_OAUTH_ACCESS_TTL', 3600);              // 1 hour
    define('CCRM_OAUTH_REFRESH_TTL', 60 * 60 * 24 * 60); // 60 days, renewed on every refresh
    define('CCRM_OAUTH_CODE_TTL', 300);                 // 5 minutes
    define('CCRM_OAUTH_REFRESH_GRACE', 30);             // seconds a just-rotated refresh token still works
    define('CCRM_OAUTH_REGISTER_LIMIT', 30);            // registrations per IP address per hour
    define('CCRM_OAUTH_CIMD_TTL', 86400);               // a fetched Client ID Metadata Document is reused for a day
    define('CCRM_OAUTH_ACCESS_PREFIX', 'kpat_');
    define('CCRM_OAUTH_REFRESH_PREFIX', 'kprt_');

    function ccrm_oauth_enabled(): bool {
        return !(defined('CCRM_OAUTH_DISABLED') && CCRM_OAUTH_DISABLED);
    }

    // ------------------------------------------------------------------ URLs

    /**
     * scheme://host[:port] the request came in on. Taken from the request, not CCRM_APP_URL: an
     * MCP client checks that the metadata's `resource` is the very URL it connected to, and an
     * installation can be reachable under more than one name. A forged Host header only changes
     * the answer for whoever forged it. CCRM_APP_URL is the fallback when there is no Host.
     */
    function ccrm_oauth_origin(): string {
        $host = strtolower((string)($_SERVER['HTTP_HOST'] ?? ''));
        $host = (string)preg_replace('/[^a-z0-9.\-:\[\]]/', '', $host);
        if ($host === '' && defined('CCRM_APP_URL') && is_string(CCRM_APP_URL) && CCRM_APP_URL !== '') {
            $a = parse_url(CCRM_APP_URL);
            if (is_array($a) && !empty($a['host'])) {
                return strtolower((string)($a['scheme'] ?? 'https')) . '://' . strtolower($a['host']) . (isset($a['port']) ? ':' . (int)$a['port'] : '');
            }
        }
        $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
            || strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
        return ($https ? 'https' : 'http') . '://' . ($host !== '' ? $host : 'localhost');
    }

    /** Folder the app is installed in, '' at the web root ("/api/x.php" -> "", "/crm/api/x.php" -> "/crm"). */
    function ccrm_oauth_base_path(): string {
        $script = str_replace('\\', '/', (string)($_SERVER['SCRIPT_NAME'] ?? '/api/x.php'));
        $base = rtrim(str_replace('\\', '/', dirname(dirname($script))), '/');
        return ($base === '.' || $base === '/') ? '' : $base;
    }

    function ccrm_oauth_issuer(): string {
        return ccrm_oauth_origin() . ccrm_oauth_base_path();
    }

    /** The protected resource: the MCP endpoint. */
    function ccrm_oauth_resource(): string {
        return ccrm_oauth_issuer() . '/api/mcp.php';
    }

    function ccrm_oauth_endpoint(string $name): string {
        return ccrm_oauth_issuer() . '/api/oauth_' . $name . '.php';
    }

    /**
     * Where the 401 of api/mcp.php points. The script itself rather than the /.well-known/ path,
     * so this first step works on a host whose rewrite rules are missing.
     */
    function ccrm_oauth_resource_metadata_url(): string {
        return ccrm_oauth_endpoint('metadata') . '?doc=protected-resource';
    }

    /** RFC 9728 document. */
    function ccrm_oauth_protected_resource_metadata(): array {
        return [
            'resource' => ccrm_oauth_resource(),
            'authorization_servers' => [ccrm_oauth_issuer()],
            'scopes_supported' => [CCRM_OAUTH_SCOPE],
            'bearer_methods_supported' => ['header'],
            'resource_name' => KOPERNIQ_PRODUCT_NAME,
        ];
    }

    /** RFC 8414 document. */
    function ccrm_oauth_authorization_server_metadata(): array {
        return [
            'issuer' => ccrm_oauth_issuer(),
            'authorization_endpoint' => ccrm_oauth_endpoint('authorize'),
            'token_endpoint' => ccrm_oauth_endpoint('token'),
            'registration_endpoint' => ccrm_oauth_endpoint('register'),
            'scopes_supported' => [CCRM_OAUTH_SCOPE],
            'response_types_supported' => ['code'],
            'response_modes_supported' => ['query'],
            'grant_types_supported' => ['authorization_code', 'refresh_token'],
            'token_endpoint_auth_methods_supported' => ['none', 'client_secret_basic', 'client_secret_post'],
            'code_challenge_methods_supported' => ['S256'],
            'client_id_metadata_document_supported' => true,
            'authorization_response_iss_parameter_supported' => true,
        ];
    }

    /** True when $resource (RFC 8707) names this MCP endpoint. Empty means "not given" and is fine. */
    function ccrm_oauth_resource_ok(?string $resource): bool {
        $r = trim((string)$resource);
        if ($r === '') {
            return true;
        }
        $norm = static function (string $u): string {
            $p = parse_url($u);
            if (!is_array($p) || empty($p['host'])) {
                return '';
            }
            return strtolower((string)($p['scheme'] ?? '')) . '://' . strtolower($p['host'])
                . (isset($p['port']) ? ':' . (int)$p['port'] : '') . rtrim((string)($p['path'] ?? ''), '/');
        };
        $given = $norm($r);
        return $given !== '' && $given === $norm(ccrm_oauth_resource());
    }

    // ------------------------------------------------------------------ responses

    /** Headers every OAuth JSON answer carries. Public endpoints: any origin may call them, without cookies. */
    function ccrm_oauth_api_headers(string $methods): void {
        header('Content-Type: application/json');
        header('Cache-Control: no-store');
        header('Pragma: no-cache');
        header('Access-Control-Allow-Origin: *');
        header('Access-Control-Allow-Methods: ' . $methods);
        header('Access-Control-Allow-Headers: Content-Type, Authorization, MCP-Protocol-Version');
        if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
            http_response_code(204);
            exit(0);
        }
    }

    function ccrm_oauth_json(int $status, array $body): void {
        http_response_code($status);
        echo json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        exit;
    }

    function ccrm_oauth_error(int $status, string $error, string $description = ''): void {
        $body = ['error' => $error];
        if ($description !== '') {
            $body['error_description'] = $description;
        }
        ccrm_oauth_json($status, $body);
    }

    function ccrm_oauth_pdo(): \PDO {
        $pdo = ccrm_auth_pdo();
        if ($pdo === null) {
            ccrm_oauth_error(500, 'server_error', 'Database connection failed');
        }
        ccrm_oauth_ensure_tables($pdo);
        return $pdo;
    }

    /** The Authorization header, also on Apache setups that hide it from $_SERVER. */
    function ccrm_oauth_authorization_header(): string {
        $h = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? ''));
        if ($h === '' && function_exists('getallheaders')) {
            foreach ((array)getallheaders() as $name => $value) {
                if (strcasecmp((string)$name, 'Authorization') === 0) {
                    $h = (string)$value;
                    break;
                }
            }
        }
        return trim($h);
    }

    // ------------------------------------------------------------------ clients

    /**
     * Whether a redirect URI may be registered: https, http only to this computer (RFC 8252
     * loopback, used by desktop apps and editors), or a private app scheme such as cursor://.
     * Never a fragment, and never a scheme that runs or reads something in the browser.
     */
    function ccrm_oauth_redirect_uri_ok(string $uri): bool {
        if ($uri === '' || strlen($uri) > 2000 || preg_match('/\s/', $uri)) {
            return false;
        }
        $p = parse_url($uri);
        if (!is_array($p) || empty($p['scheme']) || isset($p['fragment'])) {
            return false;
        }
        $scheme = strtolower($p['scheme']);
        if ($scheme === 'https') {
            return !empty($p['host']);
        }
        if ($scheme === 'http') {
            return ccrm_oauth_is_loopback((string)($p['host'] ?? ''));
        }
        if (in_array($scheme, ['javascript', 'data', 'file', 'vbscript', 'blob', 'about', 'ftp', 'ws', 'wss', 'mailto', 'tel', 'chrome', 'view-source'], true)) {
            return false;
        }
        return (bool)preg_match('/^[a-z][a-z0-9+.\-]*$/', $scheme);
    }

    function ccrm_oauth_is_loopback(string $host): bool {
        $h = strtolower(trim($host, '[]'));
        return in_array($h, ['localhost', '127.0.0.1', '::1'], true);
    }

    /**
     * A requested redirect URI against the registered ones: an exact match, except that a
     * loopback address may use any port (RFC 8252 §7.3; the app picks a free one each time).
     */
    function ccrm_oauth_redirect_uri_matches(string $requested, array $registered): bool {
        foreach ($registered as $r) {
            if (!is_string($r)) {
                continue;
            }
            if (hash_equals($r, $requested)) {
                return true;
            }
            $a = parse_url($r);
            $b = parse_url($requested);
            if (is_array($a) && is_array($b)
                && strtolower((string)($a['scheme'] ?? '')) === 'http' && strtolower((string)($b['scheme'] ?? '')) === 'http'
                && ccrm_oauth_is_loopback((string)($a['host'] ?? '')) && strtolower((string)($a['host'] ?? '')) === strtolower((string)($b['host'] ?? ''))
                && (string)($a['path'] ?? '') === (string)($b['path'] ?? '')
                && (string)($a['query'] ?? '') === (string)($b['query'] ?? '')) {
                return true;
            }
        }
        return false;
    }

    /** A client_id that is a Client ID Metadata Document URL: https with a path. */
    function ccrm_oauth_is_cimd_id(string $clientId): bool {
        if (strncmp($clientId, 'https://', 8) !== 0) {
            return false;
        }
        $p = parse_url($clientId);
        return is_array($p) && !empty($p['host']) && !empty($p['path']) && $p['path'] !== '/';
    }

    /**
     * The client, or null when unknown. A Client ID Metadata Document is fetched (and cached
     * for a day) here. Shape: client_id, client_name, client_uri, redirect_uris (array),
     * token_endpoint_auth_method, client_secret_hash, kind.
     */
    function ccrm_oauth_get_client(\PDO $pdo, string $clientId): ?array {
        if ($clientId === '' || strlen($clientId) > 500) {
            return null;
        }
        $stmt = $pdo->prepare(
            "SELECT *, (`metadata_fetched_at` IS NOT NULL AND `metadata_fetched_at` > NOW() - INTERVAL ? SECOND) AS `fresh`
               FROM `oauth_clients` WHERE `client_id` = ? LIMIT 1"
        );
        $stmt->execute([CCRM_OAUTH_CIMD_TTL, $clientId]);
        $row = $stmt->fetch(\PDO::FETCH_ASSOC) ?: null;

        if (ccrm_oauth_is_cimd_id($clientId) && (!$row || empty($row['fresh']))) {
            $doc = ccrm_oauth_fetch_cimd($clientId);
            if ($doc === null) {
                return null;
            }
            $pdo->prepare(
                "INSERT INTO `oauth_clients` (`client_id`, `client_name`, `client_uri`, `redirect_uris`, `token_endpoint_auth_method`, `kind`, `metadata_fetched_at`, `created_at`)
                 VALUES (?, ?, ?, ?, 'none', 'cimd', NOW(), NOW())
                 ON DUPLICATE KEY UPDATE `client_name` = VALUES(`client_name`), `client_uri` = VALUES(`client_uri`),
                   `redirect_uris` = VALUES(`redirect_uris`), `metadata_fetched_at` = NOW()"
            )->execute([$clientId, $doc['client_name'], $doc['client_uri'], json_encode($doc['redirect_uris'], JSON_UNESCAPED_SLASHES)]);
            $stmt->execute([CCRM_OAUTH_CIMD_TTL, $clientId]);
            $row = $stmt->fetch(\PDO::FETCH_ASSOC) ?: null;
        }
        if (!$row) {
            return null;
        }
        $uris = json_decode((string)$row['redirect_uris'], true);
        $row['redirect_uris'] = is_array($uris) ? array_values(array_filter($uris, 'is_string')) : [];
        return $row;
    }

    /**
     * Fetch and check a Client ID Metadata Document. The URL is attacker-chosen, so: https on
     * port 443 only, every address the host resolves to must be public (no private, loopback or
     * reserved ranges), the connection is pinned to the address that was checked (no DNS
     * rebinding), no redirects, 5 seconds, 64 KB.
     */
    function ccrm_oauth_fetch_cimd(string $url): ?array {
        $p = parse_url($url);
        if (!ccrm_oauth_is_cimd_id($url) || isset($p['user']) || isset($p['pass']) || isset($p['fragment'])
            || (isset($p['port']) && (int)$p['port'] !== 443) || !function_exists('curl_init')) {
            return null;
        }
        $host = strtolower(trim((string)$p['host'], '[]'));
        $ips = filter_var($host, FILTER_VALIDATE_IP) ? [$host] : ccrm_oauth_resolve($host);
        if (!$ips) {
            return null;
        }
        foreach ($ips as $ip) {
            if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
                return null;
            }
        }
        $pin = strpos($ips[0], ':') !== false ? '[' . $ips[0] . ']' : $ips[0];

        $body = '';
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RESOLVE => [$host . ':443:' . $pin],
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => 5,
            CURLOPT_HTTPHEADER => ['Accept: application/json'],
            CURLOPT_USERAGENT => KOPERNIQ_PRODUCT_NAME . ' OAuth',
            CURLOPT_WRITEFUNCTION => static function ($ch, string $chunk) use (&$body): int {
                $body .= $chunk;
                return strlen($body) > 65536 ? 0 : strlen($chunk);
            },
        ]);
        if (defined('CURLOPT_PROTOCOLS') && defined('CURLPROTO_HTTPS')) {
            curl_setopt($ch, CURLOPT_PROTOCOLS, CURLPROTO_HTTPS);
        }
        $ok = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        if ($ok === false || $status !== 200) {
            return null;
        }
        return ccrm_oauth_check_cimd($url, json_decode($body, true));
    }

    function ccrm_oauth_resolve(string $host): array {
        $ips = [];
        $records = @dns_get_record($host, DNS_A | DNS_AAAA);
        foreach ((array)$records as $r) {
            if (!empty($r['ip'])) $ips[] = $r['ip'];
            if (!empty($r['ipv6'])) $ips[] = $r['ipv6'];
        }
        return array_values(array_unique($ips));
    }

    /** The parts of a metadata document we use, or null when it does not describe $url properly. */
    function ccrm_oauth_check_cimd(string $url, $doc): ?array {
        if (!is_array($doc) || ($doc['client_id'] ?? null) !== $url) {
            return null;
        }
        $method = (string)($doc['token_endpoint_auth_method'] ?? 'none');
        if ($method !== 'none') {
            return null; // private_key_jwt and friends are not supported; a metadata document cannot hold a shared secret
        }
        $uris = $doc['redirect_uris'] ?? null;
        if (!is_array($uris) || !$uris || count($uris) > 20) {
            return null;
        }
        foreach ($uris as $u) {
            if (!is_string($u) || !ccrm_oauth_redirect_uri_ok($u)) {
                return null;
            }
        }
        $name = is_string($doc['client_name'] ?? null) ? trim($doc['client_name']) : '';
        $clientUri = is_string($doc['client_uri'] ?? null) && strncmp($doc['client_uri'], 'https://', 8) === 0 ? $doc['client_uri'] : null;
        return [
            'client_name' => mb_substr($name !== '' ? $name : (string)parse_url($url, PHP_URL_HOST), 0, 255),
            'client_uri' => $clientUri !== null ? substr($clientUri, 0, 500) : null,
            'redirect_uris' => array_values($uris),
        ];
    }

    // ------------------------------------------------------------------ tokens

    function ccrm_oauth_random(string $prefix = ''): string {
        return $prefix . bin2hex(random_bytes(32));
    }

    function ccrm_oauth_pkce_ok(string $verifier, string $challenge): bool {
        if (!preg_match('/^[A-Za-z0-9\-._~]{43,128}$/', $verifier)) {
            return false;
        }
        $computed = rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '=');
        return hash_equals($challenge, $computed);
    }

    /** A new access + refresh token pair for a grant. Times come from the database clock. */
    function ccrm_oauth_issue_tokens(\PDO $pdo, string $grantId): array {
        $access = ccrm_oauth_random(CCRM_OAUTH_ACCESS_PREFIX);
        $refresh = ccrm_oauth_random(CCRM_OAUTH_REFRESH_PREFIX);
        $ins = $pdo->prepare(
            "INSERT INTO `oauth_tokens` (`token_hash`, `grant_id`, `kind`, `created_at`, `expires_at`) VALUES (?, ?, ?, NOW(), NOW() + INTERVAL ? SECOND)"
        );
        $ins->execute([hash('sha256', $access), $grantId, 'access', CCRM_OAUTH_ACCESS_TTL]);
        $ins->execute([hash('sha256', $refresh), $grantId, 'refresh', CCRM_OAUTH_REFRESH_TTL]);
        return [
            'access_token' => $access,
            'token_type' => 'Bearer',
            'expires_in' => CCRM_OAUTH_ACCESS_TTL,
            'refresh_token' => $refresh,
            'scope' => CCRM_OAUTH_SCOPE,
        ];
    }

    /** End a connection: the grant is marked revoked and its tokens are deleted. */
    function ccrm_oauth_revoke_grant(\PDO $pdo, string $grantId): void {
        $pdo->prepare("UPDATE `oauth_grants` SET `revoked_at` = COALESCE(`revoked_at`, NOW()) WHERE `id` = ?")->execute([$grantId]);
        $pdo->prepare("DELETE FROM `oauth_tokens` WHERE `grant_id` = ?")->execute([$grantId]);
    }

    /** Expired codes and tokens, and registrations that never led anywhere. Cheap; runs now and then. */
    function ccrm_oauth_cleanup(\PDO $pdo): void {
        try {
            $pdo->exec("DELETE FROM `oauth_codes` WHERE `expires_at` < NOW() - INTERVAL 1 DAY");
            $pdo->exec("DELETE FROM `oauth_tokens` WHERE `expires_at` < NOW()");
            $pdo->exec(
                "DELETE c FROM `oauth_clients` c LEFT JOIN `oauth_grants` g ON g.`client_id` = c.`client_id`
                  WHERE g.`id` IS NULL AND c.`last_used_at` IS NULL AND c.`created_at` < NOW() - INTERVAL 30 DAY"
            );
        } catch (\Throwable $e) {
            error_log('[oauth] cleanup failed: ' . $e->getMessage());
        }
    }

    /**
     * The user behind an access token, for api/mcp.php: null when the token is unknown,
     * expired, its connection revoked, its user deleted, or the user's password was changed
     * after the connection was approved (like personal keys and sessions).
     */
    function ccrm_oauth_user_for_access_token(\PDO $pdo, string $token): ?array {
        if (!ccrm_oauth_enabled() || strncmp($token, CCRM_OAUTH_ACCESS_PREFIX, strlen(CCRM_OAUTH_ACCESS_PREFIX)) !== 0) {
            return null;
        }
        try {
            $stmt = $pdo->prepare(
                "SELECT g.`id` AS grant_id, g.`client_name`, g.`resource`, u.`id` AS user_id, u.`name`, u.`email`, u.`role`,
                        (g.`last_used_at` IS NULL OR g.`last_used_at` < NOW() - INTERVAL 60 SECOND) AS `touch`
                   FROM `oauth_tokens` t
                   JOIN `oauth_grants` g ON g.`id` = t.`grant_id`
                   JOIN `users` u ON u.`id` = g.`user_id`
                  WHERE t.`token_hash` = ? AND t.`kind` = 'access' AND t.`expires_at` > NOW()
                    AND g.`revoked_at` IS NULL
                    AND (u.`sessions_valid_from` IS NULL OR u.`sessions_valid_from` <= g.`created_at`)
                  LIMIT 1"
            );
            $stmt->execute([hash('sha256', $token)]);
            $row = $stmt->fetch(\PDO::FETCH_ASSOC);
        } catch (\Throwable $e) {
            return null; // tables not created yet: no token can be valid
        }
        if (!$row || !ccrm_oauth_resource_ok($row['resource'])) {
            return null;
        }
        if (!empty($row['touch'])) {
            $pdo->prepare("UPDATE `oauth_grants` SET `last_used_at` = NOW() WHERE `id` = ?")->execute([$row['grant_id']]);
        }
        return $row;
    }

    /** The WWW-Authenticate value api/mcp.php sends with a 401 (RFC 9728 §5.1). */
    function ccrm_oauth_www_authenticate(bool $invalidToken): string {
        $v = 'Bearer resource_metadata="' . ccrm_oauth_resource_metadata_url() . '", scope="' . CCRM_OAUTH_SCOPE . '"';
        return $invalidToken ? $v . ', error="invalid_token"' : $v;
    }
}
