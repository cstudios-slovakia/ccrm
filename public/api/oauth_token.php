<?php
/**
 * OAuth token endpoint of the MCP gateway (see oauth_lib.php).
 *
 *  grant_type=authorization_code  code + PKCE verifier -> a new connection (grant) and its tokens
 *  grant_type=refresh_token       rotates the refresh token and issues a new access token
 *
 * A code is good for one use: presenting it again revokes the connection it created (RFC 6749
 * §4.1.2). A refresh token used again after CCRM_OAUTH_REFRESH_GRACE seconds was copied, so the
 * connection is revoked too; within the grace window (two requests of one app racing) it simply
 * gets another pair.
 */

require_once __DIR__ . '/oauth_lib.php';

ccrm_oauth_api_headers('POST, OPTIONS');

if (!ccrm_oauth_enabled()) {
    ccrm_oauth_error(400, 'unsupported_grant_type', 'OAuth sign-in is switched off on this server');
}
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    ccrm_oauth_error(405, 'invalid_request', 'Use POST');
}

// The body is application/x-www-form-urlencoded (RFC 6749); JSON is accepted as a courtesy.
$in = $_POST;
if (!$in) {
    $raw = (string)file_get_contents('php://input');
    $json = json_decode($raw, true);
    if (is_array($json)) {
        $in = $json;
    } else {
        parse_str($raw, $in);
    }
}
$p = static fn(string $k, int $max = 2000): string => is_string($in[$k] ?? null) ? substr($in[$k], 0, $max) : '';

$pdo = ccrm_oauth_pdo();

// ------------------------------------------------------------------ client authentication
$clientId = $p('client_id', 500);
$secret = $p('client_secret', 200);
$basic = ccrm_oauth_authorization_header();
if (preg_match('/^Basic\s+(.+)$/i', $basic, $m)) {
    $pair = base64_decode(trim($m[1]), true);
    if ($pair === false || strpos($pair, ':') === false) {
        ccrm_oauth_error(401, 'invalid_client', 'Malformed Basic credentials');
    }
    [$bid, $bsecret] = explode(':', $pair, 2);
    $clientId = urldecode($bid);
    $secret = urldecode($bsecret);
} elseif (!empty($_SERVER['PHP_AUTH_USER'])) {
    $clientId = (string)$_SERVER['PHP_AUTH_USER'];
    $secret = (string)($_SERVER['PHP_AUTH_PW'] ?? '');
}
$client = $clientId !== '' ? ccrm_oauth_get_client($pdo, $clientId) : null;
if ($client === null) {
    ccrm_oauth_error(401, 'invalid_client', 'Unknown client');
}
if (!empty($client['client_secret_hash'])) {
    if ($secret === '' || !hash_equals((string)$client['client_secret_hash'], hash('sha256', $secret))) {
        ccrm_oauth_error(401, 'invalid_client', 'Client authentication failed');
    }
}

$resource = $p('resource', 500);
if (!ccrm_oauth_resource_ok($resource)) {
    ccrm_oauth_error(400, 'invalid_target', 'The resource is not this MCP server');
}

$grantType = $p('grant_type', 50);

// ------------------------------------------------------------------ authorization_code
if ($grantType === 'authorization_code') {
    $code = $p('code', 200);
    $stmt = $pdo->prepare(
        "SELECT c.*, (c.`expires_at` <= NOW()) AS `expired`, u.`email`,
                (u.`id` IS NULL) AS `no_user`
           FROM `oauth_codes` c LEFT JOIN `users` u ON u.`id` = c.`user_id`
          WHERE c.`code_hash` = ? LIMIT 1"
    );
    $stmt->execute([hash('sha256', $code)]);
    $row = $stmt->fetch(\PDO::FETCH_ASSOC);
    if (!$row || $row['client_id'] !== $clientId) {
        ccrm_oauth_error(400, 'invalid_grant', 'Unknown or foreign authorization code');
    }
    if ($row['used_at'] !== null) {
        if (!empty($row['grant_id'])) {
            ccrm_oauth_revoke_grant($pdo, (string)$row['grant_id']);
        }
        ccrm_oauth_error(400, 'invalid_grant', 'The authorization code was already used; the connection it created has been revoked');
    }
    if (!empty($row['expired']) || !empty($row['no_user'])) {
        ccrm_oauth_error(400, 'invalid_grant', 'The authorization code has expired');
    }
    if ($p('redirect_uri') !== '' && !hash_equals((string)$row['redirect_uri'], $p('redirect_uri'))) {
        ccrm_oauth_error(400, 'invalid_grant', 'redirect_uri does not match the authorization request');
    }
    if (!ccrm_oauth_pkce_ok($p('code_verifier', 200), (string)$row['code_challenge'])) {
        ccrm_oauth_error(400, 'invalid_grant', 'PKCE verification failed');
    }
    if ($resource !== '' && $row['resource'] !== null && !ccrm_oauth_resource_ok((string)$row['resource'])) {
        ccrm_oauth_error(400, 'invalid_target', 'The resource differs from the authorization request');
    }

    $grantId = 'oag_' . bin2hex(random_bytes(8));
    $pdo->beginTransaction();
    try {
        // Claim the code; a parallel request with the same code loses here.
        $claim = $pdo->prepare("UPDATE `oauth_codes` SET `used_at` = NOW(), `grant_id` = ? WHERE `code_hash` = ? AND `used_at` IS NULL");
        $claim->execute([$grantId, $row['code_hash']]);
        if ($claim->rowCount() !== 1) {
            $pdo->rollBack();
            ccrm_oauth_error(400, 'invalid_grant', 'The authorization code was already used');
        }
        $pdo->prepare(
            "INSERT INTO `oauth_grants` (`id`, `user_id`, `client_id`, `client_name`, `scope`, `resource`, `created_at`, `last_used_at`)
             VALUES (?, ?, ?, ?, ?, ?, NOW(), NULL)"
        )->execute([$grantId, $row['user_id'], $clientId, (string)$client['client_name'], CCRM_OAUTH_SCOPE, $row['resource']]);
        $tokens = ccrm_oauth_issue_tokens($pdo, $grantId);
        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        error_log('[oauth] code exchange failed: ' . $e->getMessage());
        ccrm_oauth_error(500, 'server_error', 'Could not issue tokens');
    }
    ccrm_audit_log($pdo, ['id' => $row['user_id'], 'email' => $row['email']], 'oauth.connect',
        'Connected the AI app "' . $client['client_name'] . '" to MCP (' . $grantId . ')');
    if (random_int(1, 20) === 1) {
        ccrm_oauth_cleanup($pdo);
    }
    ccrm_oauth_json(200, $tokens);
}

// ------------------------------------------------------------------ refresh_token
if ($grantType === 'refresh_token') {
    $refresh = $p('refresh_token', 200);
    $stmt = $pdo->prepare(
        "SELECT t.`token_hash`, t.`grant_id`, (t.`expires_at` <= NOW()) AS `expired`,
                (t.`rotated_at` IS NOT NULL) AS `rotated`,
                (t.`rotated_at` IS NOT NULL AND t.`rotated_at` >= NOW() - INTERVAL ? SECOND) AS `in_grace`,
                g.`client_id`, g.`resource`, (g.`revoked_at` IS NOT NULL) AS `revoked`,
                (u.`id` IS NULL OR (u.`sessions_valid_from` IS NOT NULL AND u.`sessions_valid_from` > g.`created_at`)) AS `retired`
           FROM `oauth_tokens` t
           JOIN `oauth_grants` g ON g.`id` = t.`grant_id`
           LEFT JOIN `users` u ON u.`id` = g.`user_id`
          WHERE t.`token_hash` = ? AND t.`kind` = 'refresh' LIMIT 1"
    );
    $stmt->execute([CCRM_OAUTH_REFRESH_GRACE, hash('sha256', $refresh)]);
    $row = $stmt->fetch(\PDO::FETCH_ASSOC);
    if (!$row || $row['client_id'] !== $clientId) {
        ccrm_oauth_error(400, 'invalid_grant', 'Unknown or foreign refresh token');
    }
    if (!empty($row['revoked']) || !empty($row['retired'])) {
        ccrm_oauth_error(400, 'invalid_grant', 'The connection was revoked; connect again');
    }
    // Checked before expiry on purpose: a rotated token stays stored until it would have
    // expired, so that a copy of it presented later is still recognised as one.
    if (!empty($row['rotated']) && empty($row['in_grace'])) {
        ccrm_oauth_revoke_grant($pdo, (string)$row['grant_id']);
        ccrm_oauth_error(400, 'invalid_grant', 'This refresh token was already used; the connection has been revoked');
    }
    if (!empty($row['expired'])) {
        ccrm_oauth_error(400, 'invalid_grant', 'The connection has expired; connect again');
    }
    if ($resource !== '' && $row['resource'] !== null && !ccrm_oauth_resource_ok((string)$row['resource'])) {
        ccrm_oauth_error(400, 'invalid_target', 'The resource differs from the connection');
    }
    $pdo->prepare("UPDATE `oauth_tokens` SET `rotated_at` = NOW() WHERE `token_hash` = ? AND `rotated_at` IS NULL")->execute([$row['token_hash']]);
    ccrm_oauth_json(200, ccrm_oauth_issue_tokens($pdo, (string)$row['grant_id']));
}

ccrm_oauth_error(400, 'unsupported_grant_type', 'grant_type must be authorization_code or refresh_token');
