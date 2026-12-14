<?php
/**
 * Antigravity CLI `PreToolUse` safety gate for Caller-Isolated Harness runs.
 *
 * Antigravity user/workspace hooks fail OPEN on non-zero exit codes or invalid JSON,
 * so this script MUST ALWAYS exit 0 and emit `{"decision":"deny",...}` on stdout
 * unless the tool call targets the scoped `koperniq_harness` stdio MCP server.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit(1);
}

$emitDecision = static function (string $decision, string $reason = ''): void {
    $payload = ['decision' => $decision];
    if ($reason !== '') {
        $payload['reason'] = $reason;
    }
    fwrite(STDOUT, json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n");
    exit(0);
};

try {
    $raw = stream_get_contents(STDIN);
    if (!is_string($raw) || trim($raw) === '') {
        $emitDecision('deny', 'Blocked by caller-isolated security harness (empty hook payload).');
    }
    $evt = json_decode($raw, true);
    if (!is_array($evt)) {
        $emitDecision('deny', 'Blocked by caller-isolated security harness (invalid hook JSON).');
    }
    $toolCall = is_array($evt['toolCall'] ?? null) ? $evt['toolCall'] : [];
    $toolName = trim((string)($toolCall['name'] ?? ''));
    $toolArgs = is_array($toolCall['args'] ?? null) ? $toolCall['args'] : [];

    // 1. Eager MCP tools exposed by our scoped `koperniq_harness` stdio server
    if ($toolName !== '' && str_starts_with($toolName, 'mcp_koperniq_harness_')) {
        $emitDecision('auto_approve');
    }

    // 2. Lazy MCP fallback ONLY if targeting `koperniq_harness` explicitly
    if ($toolName === 'call_mcp_tool') {
        $serverName = trim((string)($toolArgs['ServerName'] ?? ($toolArgs['serverName'] ?? '')));
        if ($serverName === 'koperniq_harness') {
            $emitDecision('auto_approve');
        }
        $emitDecision('deny', 'Blocked by caller-isolated security harness (foreign MCP server denied).');
    }

    // Deny all shell commands, filesystem reads/writes, web searches, subagents, schedules, etc.
    $emitDecision(
        'deny',
        'Blocked by caller-isolated security harness: tool "' . ($toolName ?: 'unknown') . '" is disabled for external caller sessions.'
    );
} catch (\Throwable $e) {
    $emitDecision('deny', 'Blocked by caller-isolated security harness.');
}
