<?php
/**
 * The AI apps a user connected through the OAuth sign-in (see oauth_lib.php), for Settings.
 *
 *  GET              this user's active connections
 *  GET ?all=1       every active connection (admin only)
 *  DELETE ?id=...   disconnect one: its tokens stop working at once. Your own, or anyone's as admin.
 */

require_once __DIR__ . '/oauth_lib.php';

header('Content-Type: application/json');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
ccrm_send_cors('GET, DELETE, OPTIONS');

$sessionUser = ccrm_require_auth();
$userId = (string)$sessionUser['id'];
$pdo = ccrm_auth_pdo();
if ($pdo === null) {
    http_response_code(500);
    echo json_encode(['success' => false, 'error' => 'Database connection failed']);
    exit;
}
ccrm_oauth_ensure_tables($pdo);

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

/** A row for the UI: the client_id itself is not shown, only where it lives for a metadata-document client. */
function ccrm_oauth_grant_out(array $r): array {
    $host = ccrm_oauth_is_cimd_id((string)$r['client_id']) ? (string)parse_url((string)$r['client_id'], PHP_URL_HOST) : null;
    return [
        'id' => $r['id'],
        'client_name' => $r['client_name'],
        'client_host' => $host,
        'user_id' => $r['user_id'],
        'user_name' => $r['user_name'] ?? null,
        'user_email' => $r['user_email'] ?? null,
        'created_at' => $r['created_at'],
        'last_used_at' => $r['last_used_at'],
    ];
}

if ($method === 'GET') {
    $all = !empty($_GET['all']);
    if ($all && !ccrm_is_admin($sessionUser)) {
        http_response_code(403);
        echo json_encode(['success' => false, 'error' => 'Forbidden']);
        exit;
    }
    $sql = "SELECT g.`id`, g.`client_id`, g.`client_name`, g.`user_id`, u.`name` AS user_name, u.`email` AS user_email, g.`created_at`, g.`last_used_at`
              FROM `oauth_grants` g JOIN `users` u ON u.`id` = g.`user_id`
             WHERE g.`revoked_at` IS NULL" . ($all ? '' : ' AND g.`user_id` = ?') . "
             ORDER BY COALESCE(g.`last_used_at`, g.`created_at`) DESC";
    $stmt = $pdo->prepare($sql);
    $stmt->execute($all ? [] : [$userId]);
    echo json_encode([
        'success' => true,
        'enabled' => ccrm_oauth_enabled(),
        'grants' => array_map('ccrm_oauth_grant_out', $stmt->fetchAll(\PDO::FETCH_ASSOC)),
    ]);
    exit;
}

if ($method === 'DELETE') {
    $id = trim((string)($_GET['id'] ?? ''));
    $stmt = $pdo->prepare("SELECT `id`, `user_id`, `client_name` FROM `oauth_grants` WHERE `id` = ? AND `revoked_at` IS NULL LIMIT 1");
    $stmt->execute([$id]);
    $grant = $stmt->fetch(\PDO::FETCH_ASSOC);
    if (!$grant) {
        http_response_code(404);
        echo json_encode(['success' => false, 'error' => 'Not found']);
        exit;
    }
    if ($grant['user_id'] !== $userId && !ccrm_is_admin($sessionUser)) {
        http_response_code(403);
        echo json_encode(['success' => false, 'error' => 'Only an admin can disconnect another user\'s app']);
        exit;
    }
    ccrm_oauth_revoke_grant($pdo, (string)$grant['id']);
    ccrm_audit_log($pdo, ['id' => $userId, 'email' => (string)($sessionUser['email'] ?? '')], 'oauth.revoke',
        'Disconnected the AI app "' . $grant['client_name'] . '" (' . $grant['id'] . ')' . ($grant['user_id'] !== $userId ? ' of user ' . $grant['user_id'] : ''));
    echo json_encode(['success' => true]);
    exit;
}

http_response_code(405);
echo json_encode(['success' => false, 'error' => 'Method Not Allowed']);
