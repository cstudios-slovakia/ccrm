<?php
/**
 * Internal Admin `stdio` MCP Server for unscoped (`$harnessScope === null`)
 * Antigravity CLI (`agy`) runs (Admin Agent Studio, Heartbeats, Admin triggers).
 *
 * Exposes Koperniq's internal memory, artifact, subagent, trigger, schedule,
 * WhatsApp, and Email tools via `ccrm_marveen_execute_agent_tool_call()`.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit(1);
}

ini_set('display_errors', '0');
ini_set('log_errors', '1');
error_reporting(E_ALL);

$specPath = '';
for ($i = 1; $i < count($argv); $i++) {
    if ($argv[$i] === '--spec' && isset($argv[$i + 1])) {
        $specPath = (string)$argv[$i + 1];
        $i++;
    }
}

if ($specPath === '' || !is_file($specPath)) {
    fwrite(STDERR, "[marveen_internal_mcp_stdio] Missing --spec file.\n");
    exit(2);
}

$specRaw = @file_get_contents($specPath);
$spec = is_string($specRaw) ? json_decode($specRaw, true) : null;
if (!is_array($spec) || !is_array($spec['connector'] ?? null)) {
    fwrite(STDERR, "[marveen_internal_mcp_stdio] Invalid internal spec JSON.\n");
    exit(2);
}

if (!empty($spec['uploadsDir']) && is_string($spec['uploadsDir']) && !defined('CCRM_UPLOADS_DIR')) {
    define('CCRM_UPLOADS_DIR', rtrim($spec['uploadsDir'], '/') . '/');
}

$apiDir = dirname(__DIR__);
$pdo = null;

if (!empty($spec['sqlitePath']) && is_string($spec['sqlitePath'])) {
    $pdo = new PDO('sqlite:' . $spec['sqlitePath']);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
} else {
    $configFile = dirname($apiDir) . '/config.php';
    if (!is_file($configFile)) {
        $configFile = dirname($apiDir) . '/public/config.php';
    }
    if (is_file($configFile)) {
        require_once $configFile;
    }
    require_once $apiDir . '/brand.php';
    require_once $apiDir . '/auth.php';
    require_once $apiDir . '/read_scope.php';
    $pdo = function_exists('get_db_connection') ? get_db_connection() : ccrm_auth_pdo();
}

require_once __DIR__ . '/marveen_lib.php';

if (!$pdo instanceof PDO) {
    fwrite(STDERR, "[marveen_internal_mcp_stdio] Failed to obtain database handle.\n");
    exit(2);
}

$connector = $spec['connector'];
$connectorId = (string)($connector['id'] ?? 'default');
$subagentId = isset($spec['subagentId']) && is_string($spec['subagentId']) && $spec['subagentId'] !== ''
    ? $spec['subagentId']
    : null;
$ownerUserId = (string)($spec['ownerUserId'] ?? ($connector['owner_user_id'] ?? ''));
$systemPrompt = (string)($spec['systemPrompt'] ?? '');
$effectiveSystemPrompt = $systemPrompt;
$resultPath = (string)($spec['resultPath'] ?? ($specPath . '.result.json'));
$mcpUrl = (string)($spec['mcpUrl'] ?? '');
$mcpKey = (string)($spec['mcpKey'] ?? '');

$steps = [];
$sentReplyTargets = [];

$saveResult = static function () use ($resultPath, &$steps, &$sentReplyTargets): void {
    $dir = dirname($resultPath);
    if (!is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    $tmp = $resultPath . '.tmp.' . bin2hex(random_bytes(4));
    $payload = json_encode([
        'steps' => $steps,
        'sentReplyTargets' => $sentReplyTargets,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (is_string($payload)) {
        @file_put_contents($tmp, $payload);
        @chmod($tmp, 0600);
        @rename($tmp, $resultPath);
    }
};

$saveResult();

$mcpCall = static function (string $method, array $params = []) use ($mcpUrl, $mcpKey): ?array {
    if ($mcpUrl === '' || $mcpKey === '') {
        return null;
    }
    $caller = ccrm_marveen_mcp_rpc_caller($mcpUrl, $mcpKey);
    return $caller($method, $params);
};

$isSubagent = ($subagentId !== null && $subagentId !== '' && $subagentId !== 'main');
$metaDecls = ccrm_marveen_meta_tool_declarations($isSubagent);
$mcpTools = [];
$allowedInternalNames = [];

foreach ($metaDecls as $fd) {
    $tName = (string)($fd['name'] ?? '');
    if ($tName === '') {
        continue;
    }
    $allowedInternalNames[$tName] = true;
    $schema = isset($fd['parameters']) && is_array($fd['parameters'])
        ? ccrm_marveen_sanitize_json_schema($fd['parameters'], false)
        : ['type' => 'object', 'properties' => (object)[]];
    $mcpTools[] = [
        'name' => $tName,
        'description' => (string)($fd['description'] ?? ''),
        'inputSchema' => $schema,
    ];
}

$delegateRunner = static function (string $subTask, string $targetSubId, int $subDepth) use (
    $pdo,
    $connector,
    $ownerUserId,
    $systemPrompt
): array {
    if ($subDepth > 3) {
        return ['ok' => false, 'error' => 'Max subagent delegation depth exceeded.', 'steps' => []];
    }
    return ccrm_marveen_run_agent($pdo, $connector, $ownerUserId, $subTask, $systemPrompt, $targetSubId, null);
};

$respond = static function ($id, array $result): void {
    $msg = [
        'jsonrpc' => '2.0',
        'id' => $id,
        'result' => $result,
    ];
    fwrite(STDOUT, json_encode($msg, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n");
    fflush(STDOUT);
};

$respondError = static function ($id, int $code, string $message): void {
    $msg = [
        'jsonrpc' => '2.0',
        'id' => $id,
        'error' => ['code' => $code, 'message' => $message],
    ];
    fwrite(STDOUT, json_encode($msg, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n");
    fflush(STDOUT);
};

while (($line = fgets(STDIN)) !== false) {
    $trimmed = trim($line);
    if ($trimmed === '') {
        continue;
    }
    $req = json_decode($trimmed, true);
    if (!is_array($req)) {
        continue;
    }
    $method = (string)($req['method'] ?? '');
    $hasId = array_key_exists('id', $req) && $req['id'] !== null;
    $id = $req['id'] ?? null;
    $params = is_array($req['params'] ?? null) ? $req['params'] : [];

    if (!$hasId) {
        continue;
    }

    if ($method === 'initialize') {
        $clientProto = (string)($params['protocolVersion'] ?? '2024-11-05');
        $respond($id, [
            'protocolVersion' => $clientProto !== '' ? $clientProto : '2024-11-05',
            'capabilities' => [
                'tools' => new stdClass(),
            ],
            'serverInfo' => [
                'name' => 'koperniq_internal',
                'version' => '1.0.0',
            ],
        ]);
        continue;
    }

    if ($method === 'ping') {
        $respond($id, []);
        continue;
    }

    if ($method === 'tools/list') {
        $respond($id, ['tools' => $mcpTools]);
        continue;
    }

    if ($method === 'tools/call') {
        $toolName = trim((string)($params['name'] ?? ''));
        if (!isset($allowedInternalNames[$toolName]) && str_starts_with($toolName, 'mcp_koperniq_internal_')) {
            $stripped = substr($toolName, strlen('mcp_koperniq_internal_'));
            if (isset($allowedInternalNames[$stripped])) {
                $toolName = $stripped;
            }
        }
        $toolArgs = is_array($params['arguments'] ?? null) ? $params['arguments'] : [];

        if (!isset($allowedInternalNames[$toolName])) {
            $respond($id, [
                'content' => [['type' => 'text', 'text' => json_encode(['ok' => false, 'error' => "Unknown internal tool: {$toolName}"])]],
                'isError' => true,
            ]);
            continue;
        }

        $nullScope = null;
        $toolOutText = ccrm_marveen_execute_agent_tool_call(
            $toolName,
            $toolArgs,
            $mcpCall,
            $pdo,
            $connector,
            $connectorId,
            $subagentId,
            0,
            $systemPrompt,
            $effectiveSystemPrompt,
            $steps,
            $sentReplyTargets,
            $delegateRunner,
            $nullScope
        );
        $saveResult();

        $respond($id, [
            'content' => [['type' => 'text', 'text' => (string)$toolOutText]],
            'isError' => false,
        ]);
        continue;
    }

    $respondError($id, -32601, 'Method not found: ' . $method);
}

$saveResult();
