<?php
/**
 * Official Google Antigravity CLI (`agy`) Execution & Sandboxing Runner.
 *
 * Powers `antigravity` connectors using the admin's Google Gemini subscription
 * (Google AI Pro / Ultra / Enterprise) in both:
 *  - Caller-Isolated mode (`$harnessScope !== null`): 4-layer sandboxed execution
 *    using an outside-repo ephemeral workspace, `.git/` discovery boundary,
 *    strict `--settings` permission deny/allow lists, `PreToolUse` hook gate, and
 *    scoped `marveen_harness_mcp_stdio.php` (eager tools only).
 *  - Internal Admin mode (`$harnessScope === null`): full CCRM Streamable HTTP MCP
 *    + `marveen_internal_mcp_stdio.php`.
 */

if (!function_exists('ccrm_marveen_find_php_cli')) {
    function ccrm_marveen_find_php_cli(): string {
        if (
            defined('PHP_BINARY')
            && PHP_BINARY !== ''
            && @is_executable(PHP_BINARY)
            && preg_match('/^php(?:\d+(?:\.\d+)?)?$/i', basename(PHP_BINARY))
        ) {
            return PHP_BINARY;
        }
        $found = function_exists('ccrm_marveen_find_bin') ? ccrm_marveen_find_bin('php') : null;
        if ($found !== null) {
            return $found;
        }
        foreach (['/usr/local/bin/php', '/usr/bin/php', '/bin/php'] as $candidate) {
            if (@is_file($candidate) && @is_executable($candidate)) {
                return $candidate;
            }
        }
        return 'php';
    }
}

if (!function_exists('ccrm_marveen_to_agy_model_slug')) {
    /**
     * Maps Koperniq model IDs (e.g. `gemini-4-hydrogen:low`) to official
     * `agy --model` slugs (`gemini-4-hydrogen-low`).
     */
    function ccrm_marveen_to_agy_model_slug(string $rawModel): string {
        $clean = strtolower(preg_replace('#^models/#', '', trim($rawModel)) ?? '');
        if ($clean === '') {
            return 'gemini-4-hydrogen-low';
        }
        if ($clean === 'gemini-4-carbon-xhigh' || $clean === 'gemini-4-carbon:xhigh') {
            return 'gemini-4-carbon-high';
        }
        if (preg_match('/^gemini-4-(?:hydrogen|neon)-(?:low|medium|high|xhigh)$/', $clean)) {
            return $clean;
        }
        if (preg_match('/^gemini-4-carbon-(?:low|medium|high)$/', $clean)) {
            return $clean;
        }
        if (preg_match('/^claude-(?:sonnet|opus)-5-5-(?:low|medium|high)$/', $clean)) {
            return $clean;
        }

        $parsed = function_exists('ccrm_marveen_parse_gemini_model')
            ? ccrm_marveen_parse_gemini_model($clean)
            : ['model' => $clean, 'thinkingLevel' => ''];
        $base = strtolower((string)($parsed['model'] ?? $clean));
        $level = strtolower((string)($parsed['thinkingLevel'] ?? ''));

        if ($base === 'gemini-4-hydrogen') {
            $lvl = in_array($level, ['low', 'medium', 'high', 'xhigh'], true) ? $level : 'low';
            return 'gemini-4-hydrogen-' . $lvl;
        }
        if ($base === 'gemini-4-neon') {
            $lvl = in_array($level, ['low', 'medium', 'high', 'xhigh'], true) ? $level : 'medium';
            return 'gemini-4-neon-' . $lvl;
        }
        if ($base === 'gemini-4-carbon') {
            if ($level === 'xhigh') {
                $level = 'high';
            }
            $lvl = in_array($level, ['low', 'medium', 'high'], true) ? $level : 'medium';
            return 'gemini-4-carbon-' . $lvl;
        }
        if ($base === 'claude-sonnet-5-5' || $base === 'claude-opus-5-5') {
            return $base . '-medium';
        }

        // Enterprise-only or legacy IDs fall back to subscription-universal Gemini 4 Hydrogen (Low)
        return 'gemini-4-hydrogen-low';
    }
}

if (!function_exists('ccrm_marveen_agy_env')) {
    function ccrm_marveen_agy_env(string $agyBin, string $workerHome, string $phpBin = ''): array {
        foreach ([
            $workerHome,
            $workerHome . '/.config',
            $workerHome . '/.local/share',
            $workerHome . '/.cache',
            $workerHome . '/.gemini',
        ] as $dir) {
            if (!is_dir($dir)) {
                @mkdir($dir, 0700, true);
            }
        }
        $pathParts = [dirname($agyBin)];
        if ($phpBin !== '' && str_contains($phpBin, '/')) {
            $pathParts[] = dirname($phpBin);
        }
        $pathParts[] = '/usr/local/bin';
        $pathParts[] = '/usr/bin';
        $pathParts[] = '/bin';
        return [
            'PATH' => implode(':', array_unique($pathParts)),
            'HOME' => $workerHome,
            'XDG_CONFIG_HOME' => $workerHome . '/.config',
            'XDG_DATA_HOME' => $workerHome . '/.local/share',
            'XDG_CACHE_HOME' => $workerHome . '/.cache',
            'AGY_CLI_DISABLE_AUTO_UPDATE' => 'true',
            'DISABLE_AUTOUPDATER' => '1',
            'LANG' => 'en_US.UTF-8',
        ];
    }
}

if (!function_exists('ccrm_marveen_agy_auth_status')) {
    /**
     * Checks `agy login --status` and returns `['authenticated' => bool, 'account' => string, 'raw' => string]`.
     */
    function ccrm_marveen_agy_auth_status(string $agyBin, string $workerHome): array {
        if ($agyBin === '' || !function_exists('ccrm_marveen_can_proc_open') || !ccrm_marveen_can_proc_open()) {
            return ['authenticated' => false, 'account' => '', 'raw' => ''];
        }
        $env = ccrm_marveen_agy_env($agyBin, $workerHome);
        $descriptors = [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']];
        $proc = @proc_open([$agyBin, 'login', '--status'], $descriptors, $pipes, $workerHome, $env);
        if (!is_resource($proc)) {
            return ['authenticated' => false, 'account' => '', 'raw' => ''];
        }
        fclose($pipes[0]);
        stream_set_blocking($pipes[1], false);
        stream_set_blocking($pipes[2], false);
        $out = '';
        $err = '';
        $deadline = microtime(true) + 8.0;
        while (microtime(true) < $deadline) {
            $status = proc_get_status($proc);
            $r = [$pipes[1], $pipes[2]];
            $w = null;
            $e = null;
            @stream_select($r, $w, $e, 0, 200000);
            foreach ($r as $stream) {
                $chunk = @fread($stream, 8192);
                if (is_string($chunk) && $chunk !== '') {
                    if ($stream === $pipes[1]) {
                        $out .= $chunk;
                    } else {
                        $err .= $chunk;
                    }
                }
            }
            if (!$status['running']) {
                break;
            }
        }
        $status = proc_get_status($proc);
        if ($status['running']) {
            @proc_terminate($proc, 9);
            fclose($pipes[1]);
            fclose($pipes[2]);
            proc_close($proc);
            return ['authenticated' => false, 'account' => '', 'raw' => ''];
        }
        $out .= (string)@stream_get_contents($pipes[1]);
        $err .= (string)@stream_get_contents($pipes[2]);
        fclose($pipes[1]);
        fclose($pipes[2]);
        $exit = proc_close($proc);
        if ($exit === -1 && isset($status['exitcode'])) {
            $exit = (int)$status['exitcode'];
        }
        $combined = trim($out . "\n" . $err);
        $account = '';
        if (preg_match('/Signed in as\s+([^\r\n]+?)(?:\.)?$/mi', $combined, $m)) {
            $account = trim($m[1]);
        }
        return [
            'authenticated' => $exit === 0,
            'account' => $account,
            'raw' => $combined,
        ];
    }
}

if (!function_exists('ccrm_marveen_agy_is_authenticated')) {
    function ccrm_marveen_agy_is_authenticated(string $agyBin, string $workerHome): bool {
        return !empty(ccrm_marveen_agy_auth_status($agyBin, $workerHome)['authenticated']);
    }
}

if (!function_exists('ccrm_marveen_agy_exec_stream_turn')) {
    /**
     * Runs a single non-interactive turn via `agy --input-format stream-json --output-format stream-json`.
     */
    function ccrm_marveen_agy_exec_stream_turn(
        string $agyBin,
        string $workerHome,
        string $runWorkspace,
        string $phpBin,
        string $agySlug,
        string $settingsJson,
        string $prompt,
        int $timeoutSeconds = 65
    ): array {
        $cmd = [
            $agyBin,
            '--input-format', 'stream-json',
            '--output-format', 'stream-json',
            '--disable-slash-commands',
            '--print-timeout', max(15, $timeoutSeconds - 5) . 's',
            '--model', $agySlug,
            '--settings', $settingsJson,
        ];
        $env = ccrm_marveen_agy_env($agyBin, $workerHome, $phpBin);
        $descriptors = [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']];
        $proc = @proc_open($cmd, $descriptors, $pipes, $runWorkspace, $env);
        if (!is_resource($proc)) {
            return ['ok' => false, 'error' => 'Failed to spawn Antigravity CLI process.'];
        }

        $inputLine = json_encode([
            'event' => 'user',
            'message' => ['content' => $prompt],
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n";
        @fwrite($pipes[0], $inputLine);
        @fclose($pipes[0]);

        stream_set_blocking($pipes[1], false);
        stream_set_blocking($pipes[2], false);

        $stdoutBuf = '';
        $stderrBuf = '';
        $cliToolSteps = [];
        $resultPayload = null;
        $deadline = microtime(true) + (float)$timeoutSeconds;
        $openOut = true;
        $openErr = true;

        $parseLine = static function (string $line) use (&$cliToolSteps, &$resultPayload): void {
            $trim = trim($line);
            if ($trim === '' || $trim[0] !== '{') {
                return;
            }
            $evt = json_decode($trim, true);
            if (!is_array($evt)) {
                return;
            }
            $type = (string)($evt['event'] ?? '');
            if ($type === 'step_update' && is_array($evt['step_update'] ?? null)) {
                $su = $evt['step_update'];
                if (($su['state'] ?? '') === 'DONE' && ($su['step_type'] ?? '') === 'tool') {
                    $tName = (string)($su['tool_info']['name'] ?? ($su['tool_name'] ?? 'tool'));
                    $cliToolSteps[] = [
                        'id' => uniqid('st_', false),
                        'kind' => 'mcp',
                        'tool' => $tName,
                        'label' => 'Called tool: ' . $tName,
                    ];
                }
            } elseif ($type === 'result' && is_array($evt['result'] ?? null)) {
                $resultPayload = $evt['result'];
            }
        };

        while (($openOut || $openErr) && microtime(true) < $deadline) {
            $read = [];
            if ($openOut) {
                $read[] = $pipes[1];
            }
            if ($openErr) {
                $read[] = $pipes[2];
            }
            if (empty($read)) {
                break;
            }
            $w = null;
            $e = null;
            @stream_select($read, $w, $e, 0, 250000);
            foreach ($read as $stream) {
                $chunk = @fread($stream, 65536);
                if ($chunk === '' || $chunk === false) {
                    if (@feof($stream)) {
                        if ($stream === $pipes[1]) {
                            $openOut = false;
                        } else {
                            $openErr = false;
                        }
                    }
                    continue;
                }
                if ($stream === $pipes[1]) {
                    $stdoutBuf .= $chunk;
                    while (($nlPos = strpos($stdoutBuf, "\n")) !== false) {
                        $line = substr($stdoutBuf, 0, $nlPos);
                        $stdoutBuf = substr($stdoutBuf, $nlPos + 1);
                        $parseLine($line);
                    }
                } else {
                    $stderrBuf .= $chunk;
                }
            }
            if ($resultPayload !== null && !$openOut) {
                break;
            }
        }

        if ($stdoutBuf !== '') {
            $parseLine($stdoutBuf);
        }

        $procStatus = proc_get_status($proc);
        $timedOut = false;
        if (!empty($procStatus['running'])) {
            $timedOut = true;
            @proc_terminate($proc, 9);
        }
        @fclose($pipes[1]);
        @fclose($pipes[2]);
        $exitCode = proc_close($proc);
        if ($exitCode === -1 && isset($procStatus['exitcode'])) {
            $exitCode = (int)$procStatus['exitcode'];
        }

        if ($timedOut && $resultPayload === null) {
            return [
                'ok' => false,
                'error' => 'Antigravity CLI timed out after ' . $timeoutSeconds . 's.',
                'steps' => $cliToolSteps,
            ];
        }

        if (is_array($resultPayload)) {
            $st = strtoupper((string)($resultPayload['status'] ?? ''));
            if ($st === 'SUCCESS') {
                return [
                    'ok' => true,
                    'text' => trim((string)($resultPayload['response'] ?? '')),
                    'usage' => is_array($resultPayload['usage'] ?? null) ? $resultPayload['usage'] : [],
                    'cliToolSteps' => $cliToolSteps,
                ];
            }
            $err = trim((string)($resultPayload['error'] ?? ($stderrBuf ?: 'Antigravity CLI failed (' . $st . ')')));
            return [
                'ok' => false,
                'error' => $err,
                'cliToolSteps' => $cliToolSteps,
            ];
        }

        $errMsg = trim($stderrBuf) ?: ('Antigravity CLI exited with status ' . $exitCode . ' without a result event.');
        return [
            'ok' => false,
            'error' => $errMsg,
            'cliToolSteps' => $cliToolSteps,
        ];
    }
}

if (!function_exists('ccrm_marveen_run_agy_agent')) {
    /**
     * Executes an `antigravity` connector turn via official `agy` CLI backed by the
     * admin's Google Gemini subscription, with full 4-layer caller-isolation when
     * `$harnessScope !== null`.
     */
    function ccrm_marveen_run_agy_agent(
        PDO $pdo,
        array $connector,
        string $userId,
        string $prompt,
        string $systemPrompt = '',
        string $model = '',
        ?string $subagentId = null,
        ?array $harnessScope = null,
        string $mcpUrl = '',
        string $mcpKey = ''
    ): array {
        $connectorId = (string)($connector['id'] ?? 'default');
        $settings = is_array($connector['settings'] ?? null) ? $connector['settings'] : [];
        $token = trim((string)($settings['subscriptionToken'] ?? ''));
        $agyBin = function_exists('ccrm_marveen_find_bin') ? ccrm_marveen_find_bin('agy') : null;
        if ($agyBin === null) {
            return [
                'ok' => false,
                'error' => 'Antigravity CLI (`agy`) is not installed on this server.',
                'connectorId' => $connectorId,
                'provider' => 'antigravity',
                'steps' => [],
            ];
        }

        $safeId = preg_replace('/[^a-zA-Z0-9_-]/', '_', $connectorId ?: 'default');
        $workerHome = ccrm_marveen_storage_root() . '/connectors/' . $safeId;
        if (str_starts_with($token, 'agy-oauth:') && function_exists('ccrm_marveen_hydrate_agy_home')) {
            ccrm_marveen_hydrate_agy_home($workerHome, $token, false);
        }

        $phpBin = ccrm_marveen_find_php_cli();
        $runId = 'run_' . bin2hex(random_bytes(8));
        $specDir = rtrim(sys_get_temp_dir(), '/') . '/ccrm_agy_specs';
        if (!is_dir($specDir)) {
            @mkdir($specDir, 0700, true);
        }
        $specFile = $specDir . '/' . $runId . '.json';
        $resultFile = $specDir . '/' . $runId . '.result.json';

        $builtSystem = ccrm_marveen_build_agent_system_prompt($pdo, $connector, $systemPrompt, $subagentId, $harnessScope);
        $isIsolated = ($harnessScope !== null);
        $runWorkspace = $isIsolated
            ? (rtrim(sys_get_temp_dir(), '/') . '/ccrm_agy_runs/' . $runId)
            : ($workerHome . '/workspace_admin');

        foreach ([$runWorkspace, $runWorkspace . '/.git', $runWorkspace . '/.agents'] as $d) {
            if (!is_dir($d)) {
                @mkdir($d, 0700, true);
            }
        }

        $stripConnectorSecrets = $connector;
        if (isset($stripConnectorSecrets['settings']) && is_array($stripConnectorSecrets['settings'])) {
            unset($stripConnectorSecrets['settings']['subscriptionToken'], $stripConnectorSecrets['settings']['apiKey']);
        }

        $uploadsRoot = defined('CCRM_UPLOADS_DIR') ? rtrim((string)CCRM_UPLOADS_DIR, '/') : '';

        if ($isIsolated) {
            $isSentry = ($harnessScope['chatMode'] ?? 'active') === 'sentry';
            $cliInstructions = "\n\n## Antigravity Runtime Execution Rules (Mandatory)\n"
                . "- Your ONLY available tools are on the scoped MCP server `koperniq_harness` (exposed as `mcp_koperniq_harness_*`).\n"
                . "- Shell commands, filesystem reads/writes, web browsing, and subagent delegation are disabled by hardware security policy — never attempt them.\n"
                . ($isSentry
                    ? "- SILENT SENTRY MODE IS ACTIVE: Do NOT attempt to reply to the caller. Only call `mcp_koperniq_harness_create_caller_task` if a genuine emergency/problem requires escalation, then reply with `[NO_ESCALATION]` (or brief internal confirmation)."
                    : "- ACTIVE CALLER MODE: Call any needed CRM intake/lookup tools (`mcp_koperniq_harness_*`), call `mcp_koperniq_harness_reply_to_current_chat` ONCE with your final message to the user, and then end with a brief 1-line confirmation.");

            @file_put_contents($runWorkspace . '/AGENTS.md', $builtSystem . $cliInstructions . "\n");
            @chmod($runWorkspace . '/AGENTS.md', 0600);

            $eagerMap = [];
            foreach (ccrm_marveen_harness_tool_declarations($harnessScope, false) as $hd) {
                $hName = (string)($hd['name'] ?? '');
                if ($hName !== '') {
                    $eagerMap[$hName] = ['eager' => true];
                }
            }
            $allowedMcp = is_array($harnessScope['allowedMcpTools'] ?? null) ? $harnessScope['allowedMcpTools'] : [];
            $safeCatalog = function_exists('ccrm_marveen_safe_catalog_mcp_tools') ? ccrm_marveen_safe_catalog_mcp_tools() : [];
            if (!$isSentry) {
                foreach ($allowedMcp as $am) {
                    if (in_array($am, $safeCatalog, true)) {
                        $eagerMap[(string)$am] = ['eager' => true];
                    }
                }
            }

            $specPayload = [
                'connector' => $stripConnectorSecrets,
                'ownerUserId' => $userId,
                'harnessScope' => $harnessScope,
                'resultPath' => $resultFile,
                'mcpUrl' => $mcpUrl,
                'mcpKey' => $mcpKey,
            ];
            if ($uploadsRoot !== '') {
                $specPayload['uploadsDir'] = $uploadsRoot;
            }
            @file_put_contents($specFile, json_encode($specPayload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
            @chmod($specFile, 0600);

            $mcpConfig = [
                'mcpServers' => [
                    'koperniq_harness' => [
                        'command' => $phpBin,
                        'args' => [__DIR__ . '/marveen_harness_mcp_stdio.php', '--spec', $specFile],
                        'tools' => (object)$eagerMap,
                        'timeoutSeconds' => 45,
                    ],
                ],
            ];
            @file_put_contents($runWorkspace . '/.agents/mcp_config.json', json_encode($mcpConfig, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n");
            @chmod($runWorkspace . '/.agents/mcp_config.json', 0600);

            $gateCmd = escapeshellarg($phpBin) . ' ' . escapeshellarg(__DIR__ . '/marveen_harness_gate.php')
                . ' || printf \'{"decision":"deny","reason":"Harness security gate error"}\'';
            $hooksConfig = [
                'koperniq-harness-gate' => [
                    'PreToolUse' => [
                        [
                            'matcher' => '*',
                            'hooks' => [
                                [
                                    'type' => 'command',
                                    'command' => $gateCmd,
                                    'timeout' => 5,
                                ],
                            ],
                        ],
                    ],
                ],
            ];
            @file_put_contents($runWorkspace . '/.agents/hooks.json', json_encode($hooksConfig, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n");
            @chmod($runWorkspace . '/.agents/hooks.json', 0600);

            $settingsJson = json_encode([
                'agentMode' => '',
                'toolPermission' => 'request-review',
                'allowNonWorkspaceAccess' => false,
                'enableTerminalSandbox' => true,
                'permissions' => [
                    'deny' => [
                        'command(*)',
                        'unsandboxed(*)',
                        'read_file(*)',
                        'write_file(*)',
                        'read_url(*)',
                        'execute_url(*)',
                        'download_url(*)',
                    ],
                    'allow' => ['mcp(koperniq_harness/*)'],
                ],
            ], JSON_UNESCAPED_SLASHES);
        } else {
            @file_put_contents($runWorkspace . '/AGENTS.md', $builtSystem . "\n");
            @chmod($runWorkspace . '/AGENTS.md', 0600);

            $specPayload = [
                'connector' => $stripConnectorSecrets,
                'subagentId' => $subagentId,
                'ownerUserId' => $userId,
                'systemPrompt' => $systemPrompt,
                'resultPath' => $resultFile,
                'mcpUrl' => $mcpUrl,
                'mcpKey' => $mcpKey,
            ];
            if ($uploadsRoot !== '') {
                $specPayload['uploadsDir'] = $uploadsRoot;
            }
            @file_put_contents($specFile, json_encode($specPayload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
            @chmod($specFile, 0600);

            $mcpServers = [
                'koperniq_internal' => [
                    'command' => $phpBin,
                    'args' => [__DIR__ . '/marveen_internal_mcp_stdio.php', '--spec', $specFile],
                    'tools' => [
                        'memory_read' => ['eager' => true],
                        'memory_write' => ['eager' => true],
                        'memory_append' => ['eager' => true],
                        'whatsapp_list_chats' => ['eager' => true],
                        'whatsapp_read_messages' => ['eager' => true],
                        'whatsapp_send_message' => ['eager' => true],
                        'email_list_messages' => ['eager' => true],
                        'email_read_thread' => ['eager' => true],
                    ],
                    'timeoutSeconds' => 60,
                ],
            ];
            if ($mcpUrl !== '' && $mcpKey !== '') {
                $mcpServers['ccrm'] = [
                    'serverUrl' => $mcpUrl,
                    'headers' => [
                        'Authorization' => 'Bearer ' . $mcpKey,
                        'X-CCRM-MCP-KEY' => $mcpKey,
                    ],
                    'timeoutSeconds' => 60,
                ];
            }
            @file_put_contents($runWorkspace . '/.agents/mcp_config.json', json_encode(['mcpServers' => $mcpServers], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n");
            @chmod($runWorkspace . '/.agents/mcp_config.json', 0600);

            $settingsJson = json_encode([
                'agentMode' => '',
                'toolPermission' => 'request-review',
                'allowNonWorkspaceAccess' => false,
                'permissions' => [
                    'deny' => ['command(*)', 'unsandboxed(*)'],
                    'allow' => ['mcp(ccrm/*)', 'mcp(koperniq_internal/*)'],
                ],
            ], JSON_UNESCAPED_SLASHES);
        }

        $agySlug = ccrm_marveen_to_agy_model_slug($model);
        $usedSlug = $agySlug;

        try {
            $execRes = ccrm_marveen_agy_exec_stream_turn(
                $agyBin,
                $workerHome,
                $runWorkspace,
                $phpBin,
                $usedSlug,
                $settingsJson ?: '{}',
                $prompt,
                65
            );
            if (
                empty($execRes['ok'])
                && $usedSlug !== 'gemini-4-hydrogen-low'
                && preg_match('/invalid model selection|not recognized as a known model|ineligible|quota/i', (string)($execRes['error'] ?? ''))
            ) {
                $usedSlug = 'gemini-4-hydrogen-low';
                $execRes = ccrm_marveen_agy_exec_stream_turn(
                    $agyBin,
                    $workerHome,
                    $runWorkspace,
                    $phpBin,
                    $usedSlug,
                    $settingsJson ?: '{}',
                    $prompt,
                    65
                );
            }

            $steps = [];
            $updatedHarnessScope = $harnessScope;
            if (is_file($resultFile)) {
                $resData = json_decode((string)@file_get_contents($resultFile), true);
                if (is_array($resData)) {
                    if (is_array($resData['steps'] ?? null)) {
                        $steps = $resData['steps'];
                    }
                    if ($isIsolated && is_array($resData['harnessScope'] ?? null)) {
                        $updatedHarnessScope = $resData['harnessScope'];
                    }
                }
            }
            if (empty($steps) && !empty($execRes['cliToolSteps']) && !$isIsolated) {
                $steps = $execRes['cliToolSteps'];
            }

            if (empty($execRes['ok'])) {
                $outErr = [
                    'ok' => false,
                    'error' => (string)($execRes['error'] ?? 'Antigravity CLI execution failed'),
                    'model' => $usedSlug,
                    'actualModel' => $usedSlug,
                    'mode' => 'agy_cli',
                    'connectorId' => $connectorId,
                    'provider' => 'antigravity',
                    'steps' => $steps,
                ];
                if ($isIsolated) {
                    $outErr['harnessScope'] = $updatedHarnessScope;
                }
                return $outErr;
            }

            $finalText = trim((string)($execRes['text'] ?? ''));
            $out = [
                'ok' => true,
                'text' => $finalText !== '' ? $finalText : '[IDLE]',
                'model' => $usedSlug,
                'actualModel' => $usedSlug,
                'mode' => 'agy_cli',
                'connectorId' => $connectorId,
                'provider' => 'antigravity',
                'steps' => $steps,
                'usage' => $execRes['usage'] ?? [],
            ];
            if ($isIsolated) {
                $out['harnessScope'] = $updatedHarnessScope;
            }
            return $out;
        } finally {
            if ($isIsolated && function_exists('ccrm_marveen_rm_tree')) {
                ccrm_marveen_rm_tree($runWorkspace);
            } elseif ($isIsolated) {
                @unlink($runWorkspace . '/.agents/mcp_config.json');
            }
            @unlink($specFile);
            @unlink($resultFile);
        }
    }
}
