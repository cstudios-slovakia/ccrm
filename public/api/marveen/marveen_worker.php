<?php
/**
 * Worker isolation and CCRM MCP wiring.
 * Split out of marveen_lib.php (pure move); loaded by it.
 */

// -----------------------------------------------------------------------------
// Worker Isolation & CCRM MCP Wiring (from Szotasz/marveen src/web/agent-worker.ts)
// -----------------------------------------------------------------------------

if (!function_exists('ccrm_marveen_build_worker_claude_json')) {
    /**
     * Port of Szotasz/marveen buildWorkerClaudeJson + stampWorkerFirstRun:
     * Pre-accepts all first-run modals (hasCompletedOnboarding, fullscreenUpsellSeenCount,
     * hasTrustDialogAccepted) and registers ONLY the CCRM MCP server for the worker's home.
     */
    function ccrm_marveen_build_worker_claude_json(string $workerHome, string $mcpUrl, string $mcpBearerKey): array {
        $mcpServerDef = [
            'type' => 'http',
            'url' => $mcpUrl,
            'headers' => [
                'Authorization' => 'Bearer ' . $mcpBearerKey,
                'X-CCRM-MCP-KEY' => $mcpBearerKey,
            ],
        ];
        $realHome = @realpath($workerHome) ?: $workerHome;
        $trustedProject = [
            'mcpServers' => [
                'ccrm' => $mcpServerDef,
            ],
            'hasTrustDialogAccepted' => true,
            'hasCompletedProjectOnboarding' => true,
            'projectOnboardingSeenCount' => 1,
        ];
        $projects = [
            $workerHome => $trustedProject,
        ];
        if ($realHome !== $workerHome) {
            $projects[$realHome] = $trustedProject;
        }
        return [
            'hasCompletedOnboarding' => true,
            'fullscreenUpsellSeenCount' => 99,
            'mcpServers' => new stdClass(),
            'projects' => $projects,
        ];
    }
}

if (!function_exists('ccrm_marveen_snapshot_agy_home')) {
    /**
     * Collects file-backed Antigravity CLI credential files under `.gemini/` and `.config/`
     * into a portable `agy-oauth:<base64>` archive suitable for AES-encrypted DB storage.
     */
    function ccrm_marveen_snapshot_agy_home(string $homeDir): ?string {
        $homeDir = rtrim($homeDir, '/');
        if ($homeDir === '' || !is_dir($homeDir)) {
            return null;
        }
        $files = [];
        $totalBytes = 0;
        $skipFragments = [
            '/.gemini/antigravity-cli/brain/',
            '/.gemini/antigravity-cli/updater/',
            '/.gemini/antigravity-cli/mcp/',
            '/.gemini/antigravity/brain/',
            '/.gemini/tmp/',
        ];
        $skipBasenames = [
            'settings.json',
            'mcp_config.json',
            'hooks.json',
            'keybindings.json',
            'last_check.timestamp',
            'update.lock',
        ];
        foreach (['.gemini', '.config'] as $rootSub) {
            $base = $homeDir . '/' . $rootSub;
            if (!is_dir($base)) {
                continue;
            }
            $it = new RecursiveIteratorIterator(
                new RecursiveDirectoryIterator($base, FilesystemIterator::SKIP_DOTS),
                RecursiveIteratorIterator::LEAVES_ONLY
            );
            foreach ($it as $fileInfo) {
                /** @var SplFileInfo $fileInfo */
                if (!$fileInfo->isFile() || $fileInfo->isLink()) {
                    continue;
                }
                $abs = str_replace('\\', '/', $fileInfo->getPathname());
                $rel = ltrim(substr($abs, strlen($homeDir)), '/');
                if ($rel === '' || str_contains($rel, '..')) {
                    continue;
                }
                $relSlash = '/' . $rel;
                $skip = false;
                foreach ($skipFragments as $frag) {
                    if (str_contains($relSlash, $frag)) {
                        $skip = true;
                        break;
                    }
                }
                if ($skip) {
                    continue;
                }
                $baseName = basename($rel);
                if (in_array($baseName, $skipBasenames, true)) {
                    continue;
                }
                if (preg_match('/\.(?:log|lock|jsonl|tmp)$/i', $baseName)) {
                    continue;
                }
                $size = $fileInfo->getSize();
                if ($size < 0 || $size > 262144 || ($totalBytes + $size) > 524288) {
                    continue;
                }
                $raw = @file_get_contents($abs);
                if (!is_string($raw)) {
                    continue;
                }
                $files[$rel] = base64_encode($raw);
                $totalBytes += $size;
            }
        }
        if (empty($files)) {
            return null;
        }
        $json = json_encode(['v' => 1, 'files' => $files], JSON_UNESCAPED_SLASHES);
        if (!is_string($json) || $json === '') {
            return null;
        }
        return 'agy-oauth:' . base64_encode($json);
    }
}

if (!function_exists('ccrm_marveen_hydrate_agy_home')) {
    /**
     * Restores an `agy-oauth:<base64>` bundle into `$workerHome` (`.gemini/` & `.config/`)
     * without overwriting newer refreshed credentials on disk unless `$forceOverwrite` is true.
     * Purges any stale `.gemini_api_key` so free-tier API keys never shadow the subscription.
     */
    function ccrm_marveen_hydrate_agy_home(string $workerHome, string $subscriptionToken, bool $forceOverwrite = false): bool {
        if (!str_starts_with($subscriptionToken, 'agy-oauth:')) {
            return false;
        }
        $payloadRaw = base64_decode(substr($subscriptionToken, strlen('agy-oauth:')), true);
        $decoded = is_string($payloadRaw) ? json_decode($payloadRaw, true) : null;
        $files = is_array($decoded['files'] ?? null) ? $decoded['files'] : [];
        if (empty($files)) {
            return false;
        }

        if (!is_dir($workerHome)) {
            @mkdir($workerHome, 0700, true);
        }
        foreach ([
            $workerHome . '/.gemini',
            $workerHome . '/.gemini/config',
            $workerHome . '/.config',
            $workerHome . '/.local/share',
            $workerHome . '/.cache',
        ] as $d) {
            if (!is_dir($d)) {
                @mkdir($d, 0700, true);
            }
        }

        $wroteAny = false;
        foreach ($files as $rel => $b64) {
            if (!is_string($rel) || !is_string($b64)) {
                continue;
            }
            $rel = ltrim(str_replace('\\', '/', $rel), '/');
            if ($rel === '' || str_contains($rel, '..') || str_contains($rel, "\0")) {
                continue;
            }
            if (!str_starts_with($rel, '.gemini/') && !str_starts_with($rel, '.config/')) {
                continue;
            }
            $content = base64_decode($b64, true);
            if (!is_string($content)) {
                continue;
            }
            $dest = $workerHome . '/' . $rel;
            $parent = dirname($dest);
            if (!is_dir($parent)) {
                @mkdir($parent, 0700, true);
            }
            if ($forceOverwrite || !is_file($dest) || ($content !== '' && (int)@filesize($dest) === 0)) {
                @file_put_contents($dest, $content);
                @chmod($dest, 0600);
                $wroteAny = true;
            }
        }

        // Purge any stale free-tier AI Studio key & legacy global MCP configs
        @unlink($workerHome . '/.gemini_api_key');
        @unlink($workerHome . '/.gemini/config/mcp_config.json');

        return $wroteAny || !empty($files);
    }
}

if (!function_exists('ccrm_marveen_ensure_worker_dir')) {
    function ccrm_marveen_ensure_worker_dir(
        string $connectorId,
        string $provider,
        string $subscriptionToken,
        string $mcpUrl,
        string $mcpBearerKey
    ): array {
        $safeId = preg_replace('/[^a-zA-Z0-9_-]/', '_', $connectorId ?: 'default');
        $workerHome = ccrm_marveen_storage_root() . '/connectors/' . $safeId;
        $configDir = $workerHome . '/.claude-config';
        $scratchDir = $workerHome . '/scratch';

        foreach ([$workerHome, $configDir, $scratchDir] as $dir) {
            if (!is_dir($dir)) {
                @mkdir($dir, 0700, true);
            }
        }

        // 1. 0600 OAuth token file (Szotasz/marveen src/web/agent-oauth-token-file.ts pattern)
        $tokenFile = $workerHome . '/.oauth-token';
        if ($subscriptionToken !== '') {
            @file_put_contents($tokenFile, trim($subscriptionToken) . "\n");
            @chmod($tokenFile, 0600);
        }

        // 1b. Google Antigravity (`antigravity`): hydrate `agy-oauth:` bundle or legacy `gemini-oauth:`/`AIza`
        if ($provider === 'antigravity') {
            $geminiDir = $workerHome . '/.gemini';
            if (!is_dir($geminiDir)) {
                @mkdir($geminiDir, 0700, true);
            }
            if (str_starts_with($subscriptionToken, 'agy-oauth:')) {
                ccrm_marveen_hydrate_agy_home($workerHome, $subscriptionToken, false);
            } elseif (str_starts_with($subscriptionToken, 'gemini-oauth:') || str_starts_with($subscriptionToken, 'AIza')) {
                if (str_starts_with($subscriptionToken, 'gemini-oauth:')) {
                    $decoded = base64_decode(substr($subscriptionToken, strlen('gemini-oauth:')), true);
                    if (is_string($decoded) && $decoded !== '') {
                        @file_put_contents($geminiDir . '/oauth_creds.json', $decoded . "\n");
                        @chmod($geminiDir . '/oauth_creds.json', 0600);
                    }
                }
                $hasApiKey = is_file($workerHome . '/.gemini_api_key') || str_starts_with($subscriptionToken, 'AIza');
                $authType = $hasApiKey ? 'gemini-api-key' : 'oauth-personal';
                $geminiSettings = [
                    'selectedAuthType' => $authType,
                    'security' => [
                        'auth' => [
                            'selectedType' => $authType,
                        ],
                    ],
                    'mcpServers' => [
                        'ccrm' => [
                            'httpUrl' => $mcpUrl,
                            'headers' => [
                                'Authorization' => 'Bearer ' . $mcpBearerKey,
                                'X-CCRM-MCP-KEY' => $mcpBearerKey,
                            ],
                        ],
                    ],
                ];
                @file_put_contents($geminiDir . '/settings.json', json_encode($geminiSettings, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n");
                @chmod($geminiDir . '/settings.json', 0600);
            } else {
                // Keep global agy MCP config empty so workspace `.agents/mcp_config.json` controls isolation
                @unlink($workerHome . '/.gemini/config/mcp_config.json');
            }
        }

        // 2. Project .mcp.json pointing at CCRM's MCP endpoint with the assigned user's Bearer key
        $mcpConfig = [
            'mcpServers' => [
                'ccrm' => [
                    'type' => 'http',
                    'url' => $mcpUrl,
                    'headers' => [
                        'Authorization' => 'Bearer ' . $mcpBearerKey,
                        'X-CCRM-MCP-KEY' => $mcpBearerKey,
                    ],
                ],
            ],
        ];
        $mcpPath = $workerHome . '/.mcp.json';
        @file_put_contents($mcpPath, json_encode($mcpConfig, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n");
        @chmod($mcpPath, 0600);

        // 3. Isolated settings.json with skipDangerousModePermissionPrompt: true and channel plugins disabled
        $settings = [
            'skipDangerousModePermissionPrompt' => true,
            'enabledPlugins' => [
                'telegram' => false,
                'slack-channel' => false,
            ],
        ];
        @file_put_contents($configDir . '/settings.json', json_encode($settings, JSON_PRETTY_PRINT) . "\n");
        @chmod($configDir . '/settings.json', 0600);

        // 4. Pre-stamped .claude.json so headless runs never park on a first-run modal
        $claudeJson = ccrm_marveen_build_worker_claude_json($workerHome, $mcpUrl, $mcpBearerKey);
        @file_put_contents($configDir . '/.claude.json', json_encode($claudeJson, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n");
        @chmod($configDir . '/.claude.json', 0600);

        // 5. Ensure persistent memory.md exists right away on attach and mirror to CLAUDE.md / GEMINI.md / AGENTS.md
        $memFile = $workerHome . '/memory.md';
        if (!is_file($memFile) || trim((string)@file_get_contents($memFile)) === '') {
            $defaultMem = ccrm_marveen_default_memory_md($connectorId, $provider);
            ccrm_marveen_sync_memory_files($workerHome, $defaultMem);
        } else {
            ccrm_marveen_sync_memory_files($workerHome, (string)@file_get_contents($memFile));
        }

        return [
            'workerHome' => $workerHome,
            'configDir' => $configDir,
            'scratchDir' => $scratchDir,
            'tokenFile' => $tokenFile,
            'mcpPath' => $mcpPath,
            'memoryPath' => $memFile,
        ];
    }
}
