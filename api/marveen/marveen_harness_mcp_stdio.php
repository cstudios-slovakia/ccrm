<?php
/**
 * Scoped `stdio` MCP Server for Caller-Isolated Antigravity CLI (`agy`) sessions.
 *
 * Exposes ONLY the tools authorized by `ccrm_marveen_harness_tool_declarations()`
 * (plus any explicitly allowlisted read-only safe-catalog CRM tools in Active mode)
 * and persists execution steps & reply targets atomically to `$spec['resultPath']`.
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
    fwrite(STDERR, "[marveen_harness_mcp_stdio] Missing --spec file.\n");
    exit(2);
}

$specRaw = @file_get_contents($specPath);
$spec = is_string($specRaw) ? json_decode($specRaw, true) : null;
if (!is_array($spec) || !is_array($spec['harnessScope'] ?? null) || !is_array($spec['connector'] ?? null)) {
    fwrite(STDERR, "[marveen_harness_mcp_stdio] Invalid harness spec JSON.\n");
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
    fwrite(STDERR, "[marveen_harness_mcp_stdio] Failed to obtain database handle.\n");
    exit(2);
}

$connector = $spec['connector'];
$ownerUserId = (string)($spec['ownerUserId'] ?? ($connector['owner_user_id'] ?? ''));
$harnessScope = $spec['harnessScope'];
$resultPath = (string)($spec['resultPath'] ?? ($specPath . '.result.json'));
$mcpUrl = (string)($spec['mcpUrl'] ?? '');
$mcpKey = (string)($spec['mcpKey'] ?? '');

$steps = [];
$sentReplyTargets = [];

$saveResult = static function () use ($resultPath, &$steps, &$sentReplyTargets, &$harnessScope): void {
    $dir = dirname($resultPath);
    if (!is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    $tmp = $resultPath . '.tmp.' . bin2hex(random_bytes(4));
    $payload = json_encode([
        'steps' => $steps,
        'sentReplyTargets' => $sentReplyTargets,
        'harnessScope' => $harnessScope,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (is_string($payload)) {
        @file_put_contents($tmp, $payload);
        @chmod($tmp, 0600);
        @rename($tmp, $resultPath);
    }
};

// Pre-seed result file so parent always finds valid JSON even if no tool is called
$saveResult();

$mcpCall = static function (string $method, array $params = []) use ($mcpUrl, $mcpKey): ?array {
    if ($mcpUrl === '' || $mcpKey === '') {
        return null;
    }
    $caller = ccrm_marveen_mcp_rpc_caller($mcpUrl, $mcpKey);
    return $caller($method, $params);
};

$decls = ccrm_marveen_collect_agent_tools($mcpCall, false, false, $harnessScope);
$mcpTools = [];
$harnessToolNames = [];
foreach (ccrm_marveen_harness_tool_declarations($harnessScope, false) as $hd) {
    $hName = (string)($hd['name'] ?? '');
    if ($hName !== '') {
        $harnessToolNames[$hName] = true;
    }
}

$safeCatalogNames = [];
$allowedMcp = is_array($harnessScope['allowedMcpTools'] ?? null) ? $harnessScope['allowedMcpTools'] : [];
$safeCatalog = function_exists('ccrm_marveen_safe_catalog_mcp_tools') ? ccrm_marveen_safe_catalog_mcp_tools() : [];
if (($harnessScope['chatMode'] ?? 'active') !== 'sentry' && !empty($allowedMcp)) {
    foreach ($allowedMcp as $am) {
        if (in_array($am, $safeCatalog, true)) {
            $safeCatalogNames[(string)$am] = true;
        }
    }
}

foreach ($decls as $decl) {
    $tName = (string)($decl['name'] ?? '');
    if ($tName === '') {
        continue;
    }
    $schema = is_array($decl['parameters'] ?? null)
        ? $decl['parameters']
        : ['type' => 'object', 'properties' => (object)[]];
    $mcpTools[] = [
        'name' => $tName,
        'description' => (string)($decl['description'] ?? ''),
        'inputSchema' => $schema,
    ];
}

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

    // JSON-RPC notifications have no id and expect no response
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
                'name' => 'koperniq_harness',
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
        if (!isset($harnessToolNames[$toolName]) && !isset($safeCatalogNames[$toolName]) && str_starts_with($toolName, 'mcp_koperniq_harness_')) {
            $stripped = substr($toolName, strlen('mcp_koperniq_harness_'));
            if (isset($harnessToolNames[$stripped]) || isset($safeCatalogNames[$stripped])) {
                $toolName = $stripped;
            }
        }
        $toolArgs = is_array($params['arguments'] ?? null) ? $params['arguments'] : [];

        if (isset($safeCatalogNames[$toolName]) && !isset($harnessToolNames[$toolName])) {
            $rpcResp = $mcpCall('tools/call', [
                'name' => $toolName,
                'arguments' => (object)$toolArgs,
            ]);
            if (is_array($rpcResp) && isset($rpcResp['result']['content'][0]['text'])) {
                $toolOutText = (string)$rpcResp['result']['content'][0]['text'];
            } else {
                $toolOutText = json_encode($rpcResp ?? ['ok' => false, 'error' => 'MCP catalog call failed'], JSON_UNESCAPED_UNICODE);
            }
            $steps[] = [
                'id' => uniqid('st_', false),
                'kind' => 'mcp',
                'tool' => $toolName,
                'label' => 'Called CRM catalog tool: ' . $toolName,
            ];
            $saveResult();
            $respond($id, [
                'content' => [['type' => 'text', 'text' => (string)$toolOutText]],
                'isError' => false,
            ]);
            continue;
        }

        if (!isset($harnessToolNames[$toolName])) {
            $denyText = json_encode([
                'ok' => false,
                'error' => "HARNESS_DENIED: Tool '{$toolName}' is not permitted in this caller session.",
            ], JSON_UNESCAPED_UNICODE);
            $steps[] = [
                'id' => uniqid('st_', false),
                'kind' => 'security',
                'tool' => $toolName,
                'label' => "HARNESS_DENIED: {$toolName}",
            ];
            $saveResult();
            $respond($id, [
                'content' => [['type' => 'text', 'text' => $denyText]],
                'isError' => true,
            ]);
            continue;
        }

        $toolOutText = ccrm_marveen_execute_harness_tool(
            $pdo,
            $harnessScope,
            $connector,
            $ownerUserId,
            $toolName,
            $toolArgs,
            $steps,
            $sentReplyTargets
        );
        $saveResult();

        $decodedOut = json_decode($toolOutText, true);
        $isErr = is_array($decodedOut) && array_key_exists('ok', $decodedOut) && $decodedOut['ok'] === false;
        $respond($id, [
            'content' => [['type' => 'text', 'text' => $toolOutText]],
            'isError' => $isErr,
        ]);
        continue;
    }

    $respondError($id, -32601, 'Method not found: ' . $method);
}

$saveResult();
