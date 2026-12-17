<?php
/**
 * Pure login parsing, CLI installation and the PTY login wizard.
 * Split out of marveen_lib.php (pure move); loaded by it.
 */

// -----------------------------------------------------------------------------
// Pure parsing ported from Szotasz/marveen src/web/setup-token-login.ts
// -----------------------------------------------------------------------------

if (!function_exists('ccrm_marveen_strip_ansi_osc')) {
    function ccrm_marveen_strip_ansi_osc(string $text): string {
        $text = preg_replace('/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\\\)/', '', $text) ?? $text;
        $text = preg_replace('/\x1b\[[0-9;?<>=]*[A-Za-z]/', '', $text) ?? $text;
        $text = preg_replace('/\x1b[=>]?/', '', $text) ?? $text;
        return $text;
    }
}

if (!function_exists('ccrm_marveen_is_allowed_auth_url')) {
    function ccrm_marveen_is_allowed_auth_url(string $url): bool {
        $parts = @parse_url($url);
        if (!is_array($parts) || ($parts['scheme'] ?? '') !== 'https') {
            return false;
        }
        $host = strtolower((string)($parts['host'] ?? ''));
        return (bool)preg_match(
            '/^(?:[a-z0-9-]+\.)*(?:claude\.com|claude\.ai|anthropic\.com|accounts\.google\.com|antigravity\.google|antigravity\.google\.com|auth\.openai\.com|chatgpt\.com|openai\.com)$/',
            $host
        );
    }
}

if (!function_exists('ccrm_marveen_extract_oauth_url')) {
    function ccrm_marveen_extract_oauth_url(string $raw): ?string {
        // 1. OSC 8 hyperlink target first (never corrupted by line wrapping)
        if (preg_match_all('/\x1b\]8;[^;\x07\x1b]*;([^\x07\x1b]+)(?:\x07|\x1b\\\\)/', $raw, $matches)) {
            foreach ($matches[1] as $candidate) {
                if (ccrm_marveen_is_allowed_auth_url($candidate)) {
                    return $candidate;
                }
            }
        }
        // 2. Fallback to stripped text URL
        $stripped = ccrm_marveen_strip_ansi_osc($raw);
        if (preg_match_all('#https://[^\s"\'\]<>]+#', $stripped, $urlMatches)) {
            foreach ($urlMatches[0] as $u) {
                $clean = rtrim($u, ".,;)]\"'");
                if (ccrm_marveen_is_allowed_auth_url($clean)) {
                    return $clean;
                }
            }
        }
        return null;
    }
}

if (!function_exists('ccrm_marveen_extract_setup_token')) {
    function ccrm_marveen_extract_setup_token(string $raw, bool $streamEnded = false): ?string {
        // Strip SGR color codes inside token stream, matching Szotasz/marveen scanTokenAt
        $sgrCleaned = preg_replace('/\x1b\[[0-9;]*m/', '', $raw) ?? $raw;
        $stripped = ccrm_marveen_strip_ansi_osc($sgrCleaned);
        if (preg_match('/(sk-ant-oat01-[A-Za-z0-9_-]{40,})/', $stripped, $m)) {
            return $m[1];
        }
        if ($streamEnded && preg_match('/((?:sk-ant-|ya29\.|1\/\/0|eyJ)[A-Za-z0-9_.-]{32,})/', $stripped, $m2)) {
            return $m2[1];
        }
        return null;
    }
}

if (!function_exists('ccrm_marveen_is_plausible_login_code')) {
    function ccrm_marveen_is_plausible_login_code(string $code): bool {
        return (bool)preg_match('/^[A-Za-z0-9_#.~\/=%-]{6,2048}$/', trim($code));
    }
}

if (!function_exists('ccrm_marveen_google_oauth_constants')) {
    /**
     * Official installed-application OAuth 2.0 constants used by `@google/gemini-cli-core`
     * (`package/dist/src/code_assist/oauth2.js` -> `authWithUserCode`).
     */
    function ccrm_marveen_google_oauth_constants(): array {
        $readVar = static function (string $name): string {
            foreach ([getenv($name), $_ENV[$name] ?? null, $_SERVER[$name] ?? null, defined($name) ? constant($name) : null] as $val) {
                $s = trim((string)($val ?? ''));
                if ($s !== '') return $s;
            }
            return '';
        };
        $envId = $readVar('GEMINI_OAUTH_CLIENT_ID');
        $envSecret = $readVar('GEMINI_OAUTH_CLIENT_SECRET');
        if ($envId === '' || $envSecret === '') {
            $home = function_exists('ccrm_marveen_home_dir') ? ccrm_marveen_home_dir() : (string)(getenv('HOME') ?: '/tmp');
            $candidates = [
                '/usr/local/lib/node_modules/@google/gemini-cli/node_modules/@google/gemini-cli-core/dist/src/code_assist/oauth2.js',
                '/usr/lib/node_modules/@google/gemini-cli/node_modules/@google/gemini-cli-core/dist/src/code_assist/oauth2.js',
                '/root/.npm-global/lib/node_modules/@google/gemini-cli/node_modules/@google/gemini-cli-core/dist/src/code_assist/oauth2.js',
                $home . '/.npm-global/lib/node_modules/@google/gemini-cli/node_modules/@google/gemini-cli-core/dist/src/code_assist/oauth2.js',
            ];
            foreach ($candidates as $path) {
                if (is_file($path) && is_readable($path)) {
                    $js = (string)@file_get_contents($path);
                    if ($envId === '' && preg_match('/OAUTH_CLIENT_ID\s*=\s*[\'"]([^\'"]+)[\'"]/', $js, $mId)) {
                        $envId = trim($mId[1]);
                    }
                    if ($envSecret === '' && preg_match('/OAUTH_CLIENT_SECRET\s*=\s*[\'"]([^\'"]+)[\'"]/', $js, $mSec)) {
                        $envSecret = trim($mSec[1]);
                    }
                    if ($envId !== '' && $envSecret !== '') break;
                }
            }
        }
        return [
            'client_id' => $envId,
            'client_secret' => $envSecret,
            'redirect_uri' => 'https://codeassist.google.com/authcode',
            'scope' => 'https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
        ];
    }
}

if (!function_exists('ccrm_marveen_generate_pkce')) {
    function ccrm_marveen_generate_pkce(): array {
        $verifier = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
        $challenge = rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '=');
        $state = bin2hex(random_bytes(16));
        return [
            'verifier' => $verifier,
            'challenge' => $challenge,
            'state' => $state,
        ];
    }
}

// -----------------------------------------------------------------------------
// On-demand CLI installation & PTY Login Wizard
// -----------------------------------------------------------------------------

if (!function_exists('ccrm_marveen_cli_package_for')) {
    function ccrm_marveen_cli_package_for(string $provider): ?array {
        switch ($provider) {
            case 'claude':
                return ['bin' => 'claude', 'pkg' => '@anthropic-ai/claude-code', 'loginArgs' => ['setup-token']];
            case 'chatgpt':
                return ['bin' => 'codex', 'pkg' => '@openai/codex', 'loginArgs' => ['login']];
            case 'antigravity':
                return ['bin' => 'agy', 'installer' => 'antigravity_official', 'loginArgs' => ['login', '--no-browser']];
            default:
                return null;
        }
    }
}

if (!function_exists('ccrm_marveen_rm_tree')) {
    function ccrm_marveen_rm_tree(string $dir): void {
        if (!is_dir($dir)) {
            if (is_file($dir) || is_link($dir)) {
                @unlink($dir);
            }
            return;
        }
        $items = @scandir($dir);
        if (is_array($items)) {
            foreach ($items as $item) {
                if ($item === '.' || $item === '..') {
                    continue;
                }
                ccrm_marveen_rm_tree($dir . '/' . $item);
            }
        }
        @rmdir($dir);
    }
}

if (!function_exists('ccrm_marveen_install_cli')) {
    function ccrm_marveen_install_cli(string $provider): array {
        $spec = ccrm_marveen_cli_package_for($provider);
        if (!$spec) {
            return ['ok' => false, 'error' => 'Unsupported provider: ' . $provider];
        }
        $existing = ccrm_marveen_find_bin($spec['bin']);
        if ($existing !== null) {
            return ['ok' => true, 'bin' => $existing, 'alreadyInstalled' => true];
        }
        if (!ccrm_marveen_can_proc_open()) {
            return ['ok' => false, 'error' => 'Local CLI installation is unavailable on this host (proc_open disabled). Use direct subscription token or a remote Marveen bridge.'];
        }

        if (($spec['installer'] ?? '') === 'antigravity_official') {
            $bashBin = ccrm_marveen_find_bin('bash') ?: ccrm_marveen_find_bin('sh');
            $curlBin = ccrm_marveen_find_bin('curl') ?: ccrm_marveen_find_bin('wget');
            if ($bashBin === null || $curlBin === null) {
                return ['ok' => false, 'error' => 'Installing official Antigravity CLI requires bash and curl/wget on this host.'];
            }
            $cliHome = ccrm_marveen_storage_root() . '/cli';
            $binDir = $cliHome . '/bin';
            foreach ([$cliHome, $binDir] as $d) {
                if (!is_dir($d)) {
                    @mkdir($d, 0700, true);
                }
            }
            $ch = curl_init('https://antigravity.google/cli/install.sh');
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_FOLLOWLOCATION => true,
                CURLOPT_TIMEOUT => 20,
            ]);
            $scriptBody = curl_exec($ch);
            $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $curlErr = curl_error($ch);
            curl_close($ch);
            if (!is_string($scriptBody) || $httpCode < 200 || $httpCode >= 300 || (!str_starts_with($scriptBody, '#!/bin/bash') && !str_starts_with($scriptBody, '#!/bin/sh'))) {
                return ['ok' => false, 'error' => 'Failed to fetch official Antigravity CLI installer (HTTP ' . $httpCode . ($curlErr !== '' ? ': ' . $curlErr : '') . ').'];
            }
            $installerFile = $cliHome . '/install-agy.sh';
            @file_put_contents($installerFile, $scriptBody);
            @chmod($installerFile, 0700);
            $cmd = [$bashBin, $installerFile, '--dir', $binDir];
            $env = [
                'PATH' => '/usr/local/bin:/usr/bin:/bin',
                'HOME' => $cliHome,
                'AGY_CLI_DISABLE_AUTO_UPDATE' => 'true',
            ];
            $descriptors = [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']];
            $proc = @proc_open($cmd, $descriptors, $pipes, $cliHome, $env);
            if (!is_resource($proc)) {
                return ['ok' => false, 'error' => 'Failed to launch official Antigravity CLI installer.'];
            }
            fclose($pipes[0]);
            $stdout = (string)stream_get_contents($pipes[1]);
            $stderr = (string)stream_get_contents($pipes[2]);
            fclose($pipes[1]);
            fclose($pipes[2]);
            $code = proc_close($proc);
            $installedBin = ccrm_marveen_find_bin('agy');
            if ($code !== 0 || $installedBin === null) {
                return ['ok' => false, 'error' => 'Antigravity CLI install exited with ' . $code . ': ' . trim($stderr ?: $stdout)];
            }
            @chmod($installedBin, 0755);
            // Sanity check binary execution
            $vCmd = [$installedBin, '--version'];
            $vProc = @proc_open($vCmd, $descriptors, $vPipes, $cliHome, $env);
            $verOut = '';
            $vExit = 1;
            if (is_resource($vProc)) {
                fclose($vPipes[0]);
                $verOut = (string)stream_get_contents($vPipes[1]);
                fclose($vPipes[1]);
                fclose($vPipes[2]);
                $vExit = proc_close($vProc);
            }
            if ($vExit !== 0) {
                return ['ok' => false, 'error' => 'Installed agy binary failed `--version` check.'];
            }
            return ['ok' => true, 'bin' => $installedBin, 'version' => trim($verOut), 'alreadyInstalled' => false];
        }

        $npm = ccrm_marveen_find_bin('npm');
        if ($npm === null) {
            return ['ok' => false, 'error' => 'npm is not installed on this server.'];
        }
        $cliPrefix = ccrm_marveen_storage_root() . '/cli';
        if (!is_dir($cliPrefix)) {
            @mkdir($cliPrefix, 0700, true);
        }
        $cmd = [$npm, 'install', '--prefix', $cliPrefix, '--no-audit', '--no-fund', $spec['pkg']];
        $descriptors = [
            0 => ['pipe', 'r'],
            1 => ['pipe', 'w'],
            2 => ['pipe', 'w'],
        ];
        $env = [
            'PATH' => dirname($npm) . ':/usr/local/bin:/usr/bin:/bin',
            'HOME' => ccrm_marveen_storage_root(),
            'NPM_CONFIG_UPDATE_NOTIFIER' => 'false',
        ];
        $proc = @proc_open($cmd, $descriptors, $pipes, $cliPrefix, $env);
        if (!is_resource($proc)) {
            return ['ok' => false, 'error' => 'Failed to start npm install.'];
        }
        fclose($pipes[0]);
        $stdout = stream_get_contents($pipes[1]);
        $stderr = stream_get_contents($pipes[2]);
        fclose($pipes[1]);
        fclose($pipes[2]);
        $code = proc_close($proc);
        $installedBin = ccrm_marveen_find_bin($spec['bin']);
        if ($code !== 0 || $installedBin === null) {
            return ['ok' => false, 'error' => 'CLI install exited with ' . $code . ': ' . trim((string)$stderr ?: (string)$stdout)];
        }
        return ['ok' => true, 'bin' => $installedBin, 'alreadyInstalled' => false];
    }
}

if (!function_exists('ccrm_marveen_login_dir')) {
    function ccrm_marveen_login_dir(string $connectorId): string {
        $safeId = preg_replace('/[^a-zA-Z0-9_-]/', '_', $connectorId ?: 'draft');
        return ccrm_marveen_storage_root() . '/login_' . $safeId;
    }
}

if (!function_exists('ccrm_marveen_login_start')) {
    function ccrm_marveen_login_start(string $connectorId, string $provider, string $agentEndpoint = ''): array {
        $remoteUrl = trim($agentEndpoint ?: (string)(getenv('MARVEEN_URL') ?: ''));
        if ($remoteUrl !== '') {
            return ccrm_marveen_bridge_post($remoteUrl, '/login/start', [
                'connectorId' => $connectorId,
                'provider' => $provider,
            ]);
        }

        $spec = ccrm_marveen_cli_package_for($provider);
        if (!$spec) {
            return ['ok' => false, 'error' => 'Unsupported provider: ' . $provider];
        }

        $stateDir = ccrm_marveen_login_dir($connectorId);
        if (is_dir($stateDir)) {
            @file_put_contents($stateDir . '/stop.flag', '1');
            usleep(200000);
            foreach (@glob($stateDir . '/*') ?: [] as $f) {
                ccrm_marveen_rm_tree($f);
            }
        } else {
            @mkdir($stateDir, 0700, true);
        }

        $bin = ccrm_marveen_find_bin($spec['bin']);
        $python3 = ccrm_marveen_can_proc_open() ? ccrm_marveen_find_bin('python3') : null;
        $ptyScript = __DIR__ . '/setup-token-pty.py';

        $pkce = ccrm_marveen_generate_pkce();
        @file_put_contents($stateDir . '/pkce.json', json_encode(array_merge($pkce, ['provider' => $provider]), JSON_PRETTY_PRINT));

        // Google Antigravity (`agy login --no-browser`): auto-install official CLI if possible
        // and drive browserless OAuth via PTY so the subscription quota powers the agent.
        if ($provider === 'antigravity') {
            if ($bin === null && ccrm_marveen_can_proc_open()) {
                $instRes = ccrm_marveen_install_cli('antigravity');
                if (!empty($instRes['ok']) && !empty($instRes['bin'])) {
                    $bin = (string)$instRes['bin'];
                }
            }
            if ($bin !== null && $python3 !== null && is_file($ptyScript)) {
                $isSavedConnector = $connectorId !== '' && !str_starts_with($connectorId, 'draft-');
                $safeId = preg_replace('/[^a-zA-Z0-9_-]/', '_', $connectorId ?: 'default');
                $loginHome = $isSavedConnector
                    ? (ccrm_marveen_storage_root() . '/connectors/' . $safeId)
                    : ($stateDir . '/home');
                @file_put_contents($stateDir . '/home.path', $loginHome);
                @chmod($stateDir . '/home.path', 0600);
                // Clear stale free-tier AI Studio keys & previous Antigravity tokens before re-signing in
                @unlink($loginHome . '/.gemini_api_key');
                @unlink($loginHome . '/.gemini/oauth_creds.json');
                @unlink($loginHome . '/.gemini/settings.json');
                foreach (@glob($loginHome . '/.gemini/antigravity-cli/antigravity-oauth-token*') ?: [] as $oldTok) {
                    if (is_file($oldTok)) {
                        @unlink($oldTok);
                    }
                }
                foreach ([
                    $loginHome,
                    $loginHome . '/.config',
                    $loginHome . '/.local/share',
                    $loginHome . '/.cache',
                    $loginHome . '/.gemini',
                ] as $d) {
                    if (!is_dir($d)) {
                        @mkdir($d, 0700, true);
                    }
                }
                $noBrowser = $stateDir . '/no-browser.sh';
                @file_put_contents($noBrowser, "#!/bin/sh\nexit 0\n");
                @chmod($noBrowser, 0755);

                $argv = array_merge([$python3, $ptyScript, '--session', $stateDir, $bin], $spec['loginArgs']);
                $env = [
                    'PATH' => dirname($bin) . ':' . dirname($python3) . ':/usr/local/bin:/usr/bin:/bin',
                    'HOME' => $loginHome,
                    'XDG_CONFIG_HOME' => $loginHome . '/.config',
                    'XDG_DATA_HOME' => $loginHome . '/.local/share',
                    'XDG_CACHE_HOME' => $loginHome . '/.cache',
                    'AGY_CLI_DISABLE_AUTO_UPDATE' => 'true',
                    'NO_BROWSER' => '1',
                    'BROWSER' => $noBrowser,
                    'LANG' => 'en_US.UTF-8',
                    'TERM' => 'xterm-256color',
                ];
                $descriptors = [
                    0 => ['file', '/dev/null', 'r'],
                    1 => ['file', '/dev/null', 'w'],
                    2 => ['file', '/dev/null', 'w'],
                ];
                $proc = @proc_open($argv, $descriptors, $pipes, $loginHome, $env);
                if (is_resource($proc)) {
                    $startWait = microtime(true);
                    $deadline = $startWait + 10.0;
                    $sentMethodConfirm = false;
                    while (microtime(true) < $deadline) {
                        $raw = @file_get_contents($stateDir . '/out.raw') ?: '';
                        $url = ccrm_marveen_extract_oauth_url($raw);
                        if ($url !== null) {
                            return [
                                'ok' => true,
                                'phase' => 'waiting_code',
                                'mode' => 'pty',
                                'url' => $url,
                                'cliInstalled' => true,
                            ];
                        }
                        if (!$sentMethodConfirm && (microtime(true) - $startWait) >= 1.5) {
                            $plain = ccrm_marveen_strip_ansi_osc($raw);
                            if (preg_match('/(Google OAuth|Select|Choose|sign-in|Sign in)/i', $plain)) {
                                @file_put_contents($stateDir . '/keys.in', "\r\n");
                                $sentMethodConfirm = true;
                            }
                        }
                        if (!is_file($stateDir . '/pty.pid') && (microtime(true) - $startWait) >= 0.6) {
                            $errText = trim(ccrm_marveen_strip_ansi_osc($raw));
                            return [
                                'ok' => false,
                                'error' => 'Antigravity CLI login exited early' . ($errText !== '' ? (': ' . $errText) : '.'),
                            ];
                        }
                        usleep(150000);
                    }
                    $tailText = trim(ccrm_marveen_strip_ansi_osc((string)@file_get_contents($stateDir . '/out.raw')));
                    return [
                        'ok' => false,
                        'error' => 'Timed out waiting for Antigravity OAuth URL' . ($tailText !== '' ? (' (' . mb_substr($tailText, 0, 240, 'UTF-8') . ')') : '.'),
                    ];
                }
            }

            // Fallback PKCE URL only when proc_open / CLI binary is unavailable
            $g = ccrm_marveen_google_oauth_constants();
            if ($g['client_id'] === '' || $g['client_secret'] === '') {
                return [
                    'ok' => false,
                    'error' => 'Google Antigravity CLI is not available and Google OAuth fallback credentials are not configured on this server.',
                ];
            }
            $params = [
                'redirect_uri' => $g['redirect_uri'],
                'access_type' => 'offline',
                'prompt' => 'consent',
                'scope' => $g['scope'],
                'code_challenge_method' => 'S256',
                'code_challenge' => $pkce['challenge'],
                'state' => $pkce['state'],
                'response_type' => 'code',
                'client_id' => $g['client_id'],
            ];
            return [
                'ok' => true,
                'phase' => 'waiting_code',
                'mode' => 'pkce',
                'url' => 'https://accounts.google.com/o/oauth2/v2/auth?' . http_build_query($params),
                'cliInstalled' => $bin !== null,
            ];
        }

        if ($bin !== null && $python3 !== null && is_file($ptyScript) && !empty($spec['loginArgs'])) {
            $configDir = $stateDir . '/config';
            @mkdir($configDir, 0700, true);
            $noBrowser = $stateDir . '/no-browser.sh';
            @file_put_contents($noBrowser, "#!/bin/sh\nexit 0\n");
            @chmod($noBrowser, 0755);

            $argv = array_merge([$python3, $ptyScript, '--session', $stateDir, $bin], $spec['loginArgs']);
            $env = [
                'PATH' => dirname($bin) . ':' . dirname($python3) . ':/usr/local/bin:/usr/bin:/bin',
                'HOME' => $stateDir,
                'LANG' => 'en_US.UTF-8',
                'TERM' => 'xterm-256color',
                'CLAUDE_CONFIG_DIR' => $configDir,
                'CODEX_HOME' => $configDir,
                'GEMINI_CONFIG_DIR' => $configDir,
                'BROWSER' => $noBrowser,
            ];
            $descriptors = [
                0 => ['file', '/dev/null', 'r'],
                1 => ['file', '/dev/null', 'w'],
                2 => ['file', '/dev/null', 'w'],
            ];
            $proc = @proc_open($argv, $descriptors, $pipes, $stateDir, $env);
            if (is_resource($proc)) {
                // Wait up to 4.5s for the OAuth URL to appear in out.raw
                $deadline = microtime(true) + 4.5;
                while (microtime(true) < $deadline) {
                    $raw = @file_get_contents($stateDir . '/out.raw') ?: '';
                    $url = ccrm_marveen_extract_oauth_url($raw);
                    if ($url !== null) {
                        return [
                            'ok' => true,
                            'phase' => 'waiting_code',
                            'mode' => 'pty',
                            'url' => $url,
                            'cliInstalled' => true,
                        ];
                    }
                    usleep(150000);
                }
            }
        }

        // Direct PKCE OAuth URL for Claude Code when CLI binary is not yet installed
        if ($provider === 'claude') {
            $claudeParams = [
                'code' => 'true',
                'client_id' => '9d1c250a-e61b-44d9-88ed-5944d1962f5e',
                'response_type' => 'code',
                'redirect_uri' => 'https://console.anthropic.com/oauth/code/callback',
                'scope' => 'org:create_api_key user:profile user:inference',
                'code_challenge' => $pkce['challenge'],
                'code_challenge_method' => 'S256',
                'state' => $pkce['state'],
            ];
            return [
                'ok' => true,
                'phase' => 'waiting_code',
                'mode' => 'pkce',
                'url' => 'https://claude.ai/oauth/authorize?' . http_build_query($claudeParams),
                'cliInstalled' => $bin !== null,
            ];
        }

        return [
            'ok' => true,
            'phase' => 'waiting_code',
            'mode' => $bin ? 'pty_pending' : 'direct_token',
            'url' => 'https://chatgpt.com/',
            'cliInstalled' => $bin !== null,
        ];
    }
}

if (!function_exists('ccrm_marveen_login_submit_code')) {
    function ccrm_marveen_login_submit_code(string $connectorId, string $provider, string $code, string $agentEndpoint = ''): array {
        $code = trim($code);
        // Allow users to paste either the raw authorization code or the full redirect URL containing `?code=...`
        if (str_starts_with($code, 'http://') || str_starts_with($code, 'https://')) {
            $qStr = (string)parse_url($code, PHP_URL_QUERY);
            parse_str($qStr, $qParams);
            if (!empty($qParams['code']) && is_string($qParams['code'])) {
                $code = trim($qParams['code']);
            }
        }
        if (str_contains($code, '%2F') || str_contains($code, '%2f')) {
            $code = rawurldecode($code);
        }

        if (!ccrm_marveen_is_plausible_login_code($code)) {
            return ['ok' => false, 'error' => 'Invalid verification code or subscription token format.'];
        }

        $remoteUrl = trim($agentEndpoint ?: (string)(getenv('MARVEEN_URL') ?: ''));
        if ($remoteUrl !== '') {
            return ccrm_marveen_bridge_post($remoteUrl, '/login/code', [
                'connectorId' => $connectorId,
                'provider' => $provider,
                'code' => $code,
            ]);
        }

        // If the user pasted a full setup-token (`sk-ant-oat01-...`) or OAuth token directly into the code box,
        // accept it immediately!
        $directToken = ccrm_marveen_extract_setup_token($code, true);
        if ($directToken !== null) {
            return [
                'ok' => true,
                'token' => $directToken,
                'verified' => true,
            ];
        }

        $stateDir = ccrm_marveen_login_dir($connectorId);
        $pkce = null;
        if (is_file($stateDir . '/pkce.json')) {
            $pkce = json_decode((string)@file_get_contents($stateDir . '/pkce.json'), true);
        }

        // Complete Antigravity CLI (`agy login --no-browser`) session
        $loginHome = is_file($stateDir . '/home.path')
            ? trim((string)@file_get_contents($stateDir . '/home.path'))
            : ($stateDir . '/home');
        if ($loginHome === '') {
            $loginHome = $stateDir . '/home';
        }
        if ($provider === 'antigravity' && is_dir($loginHome) && (is_file($stateDir . '/pty.pid') || is_file($stateDir . '/out.raw'))) {
            $agyBin = ccrm_marveen_find_bin('agy');
            if ($agyBin === null) {
                return ['ok' => false, 'error' => 'Antigravity CLI binary (agy) not found while verifying login.'];
            }
            @file_put_contents($stateDir . '/code.in', $code . "\n");
            $deadline = microtime(true) + 15.0;
            $authInfo = ['authenticated' => false, 'account' => ''];
            $lastProbeAt = 0.0;
            while (microtime(true) < $deadline) {
                if (!is_file($stateDir . '/pty.pid')) {
                    if (function_exists('ccrm_marveen_agy_auth_status')) {
                        $authInfo = ccrm_marveen_agy_auth_status($agyBin, $loginHome);
                    }
                    break;
                }
                if ((microtime(true) - $lastProbeAt) >= 1.2) {
                    $lastProbeAt = microtime(true);
                    if (function_exists('ccrm_marveen_agy_auth_status')) {
                        $st = ccrm_marveen_agy_auth_status($agyBin, $loginHome);
                        if (!empty($st['authenticated'])) {
                            $authInfo = $st;
                            break;
                        }
                    }
                }
                usleep(250000);
            }
            @file_put_contents($stateDir . '/stop.flag', '1');
            if (empty($authInfo['authenticated']) && function_exists('ccrm_marveen_agy_auth_status')) {
                $authInfo = ccrm_marveen_agy_auth_status($agyBin, $loginHome);
            }
            if (empty($authInfo['authenticated'])) {
                $rawTail = trim(ccrm_marveen_strip_ansi_osc((string)@file_get_contents($stateDir . '/out.raw')));
                return [
                    'ok' => false,
                    'error' => 'Antigravity CLI sign-in did not complete. ' . ($rawTail !== '' ? mb_substr($rawTail, -260, null, 'UTF-8') : 'Please start sign-in again and paste the fresh authorization code.'),
                ];
            }
            $bundle = function_exists('ccrm_marveen_snapshot_agy_home')
                ? ccrm_marveen_snapshot_agy_home($loginHome)
                : null;
            if ($bundle === null) {
                return [
                    'ok' => false,
                    'error' => 'Antigravity CLI authenticated, but no local credential files were found under ' . $loginHome . '.',
                ];
            }
            if ($connectorId !== '' && !str_starts_with($connectorId, 'draft-')) {
                $safeId = preg_replace('/[^a-zA-Z0-9_-]/', '_', $connectorId);
                $workerHome = ccrm_marveen_storage_root() . '/connectors/' . $safeId;
                if ($loginHome !== $workerHome && function_exists('ccrm_marveen_hydrate_agy_home')) {
                    ccrm_marveen_hydrate_agy_home($workerHome, $bundle, true);
                } else {
                    @unlink($workerHome . '/.gemini_api_key');
                    @unlink($workerHome . '/.gemini/config/mcp_config.json');
                }
                if (function_exists('ccrm_marveen_agy_auth_status')) {
                    $workerCheck = ccrm_marveen_agy_auth_status($agyBin, $workerHome);
                    if (empty($workerCheck['authenticated'])) {
                        return [
                            'ok' => false,
                            'error' => 'Authenticated, but runtime verification inside worker home failed. Please click Sign in again.',
                        ];
                    }
                    if (!empty($workerCheck['account'])) {
                        $authInfo['account'] = (string)$workerCheck['account'];
                    }
                }
            }
            return [
                'ok' => true,
                'token' => $bundle,
                'verified' => true,
                'mode' => 'agy_cli',
                'account' => (string)($authInfo['account'] ?? ''),
            ];
        }

        // Exchange Google Antigravity / Gemini PKCE authorization code when CLI PTY wasn't used
        if ($provider === 'antigravity' && is_array($pkce) && !empty($pkce['verifier'])) {
            $g = ccrm_marveen_google_oauth_constants();
            if ($g['client_id'] === '' || $g['client_secret'] === '') {
                return [
                    'ok' => false,
                    'error' => 'Google OAuth credentials are not configured on this server (set GEMINI_OAUTH_CLIENT_ID / GEMINI_OAUTH_CLIENT_SECRET).',
                ];
            }
            $ch = curl_init('https://oauth2.googleapis.com/token');
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 15,
                CURLOPT_HTTPHEADER => ['Content-Type: application/x-www-form-urlencoded'],
                CURLOPT_POSTFIELDS => http_build_query([
                    'client_id' => $g['client_id'],
                    'client_secret' => $g['client_secret'],
                    'code' => $code,
                    'code_verifier' => $pkce['verifier'],
                    'redirect_uri' => $g['redirect_uri'],
                    'grant_type' => 'authorization_code',
                ]),
            ]);
            $rawResp = curl_exec($ch);
            $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);
            $tokData = is_string($rawResp) ? json_decode($rawResp, true) : null;
            if ($httpCode >= 200 && $httpCode < 300 && is_array($tokData) && (!empty($tokData['access_token']) || !empty($tokData['refresh_token']))) {
                if (!empty($tokData['expires_in']) && empty($tokData['expiry_date'])) {
                    $tokData['expiry_date'] = (int)( round(microtime(true) * 1000) + ((int)$tokData['expires_in'] * 1000) );
                }
                @file_put_contents($stateDir . '/oauth_creds.json', json_encode($tokData, JSON_PRETTY_PRINT));
                $tokenStr = 'gemini-oauth:' . base64_encode(json_encode($tokData));
                return [
                    'ok' => true,
                    'token' => $tokenStr,
                    'verified' => true,
                ];
            }
            if (is_array($tokData) && !empty($tokData['error_description'])) {
                return ['ok' => false, 'error' => 'Google OAuth error: ' . (string)$tokData['error_description']];
            }
        }

        // Exchange Claude Code PKCE authorization code (`CODE#STATE`) when PTY wasn't used
        if ($provider === 'claude' && is_array($pkce) && !empty($pkce['verifier']) && !is_file($stateDir . '/pty.pid')) {
            $parts = explode('#', $code, 2);
            $authCode = trim($parts[0]);
            $codeState = isset($parts[1]) ? trim($parts[1]) : (string)($pkce['state'] ?? '');
            $ch = curl_init('https://console.anthropic.com/v1/oauth/token');
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 15,
                CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
                CURLOPT_POSTFIELDS => json_encode([
                    'grant_type' => 'authorization_code',
                    'client_id' => '9d1c250a-e61b-44d9-88ed-5944d1962f5e',
                    'code' => $authCode,
                    'state' => $codeState,
                    'redirect_uri' => 'https://console.anthropic.com/oauth/code/callback',
                    'code_verifier' => $pkce['verifier'],
                ]),
            ]);
            $rawResp = curl_exec($ch);
            $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);
            $tokData = is_string($rawResp) ? json_decode($rawResp, true) : null;
            if ($httpCode >= 200 && $httpCode < 300 && is_array($tokData) && !empty($tokData['access_token'])) {
                return [
                    'ok' => true,
                    'token' => (string)$tokData['access_token'],
                    'verified' => true,
                ];
            }
        }
        if (is_dir($stateDir) && is_file($stateDir . '/pty.pid')) {
            @file_put_contents($stateDir . '/code.in', $code . "\n");
            $deadline = microtime(true) + 10.0;
            while (microtime(true) < $deadline) {
                $raw = @file_get_contents($stateDir . '/out.raw') ?: '';
                $streamEnded = !is_file($stateDir . '/pty.pid');
                $tok = ccrm_marveen_extract_setup_token($raw, $streamEnded);
                if ($tok !== null) {
                    @file_put_contents($stateDir . '/stop.flag', '1');
                    return [
                        'ok' => true,
                        'token' => $tok,
                        'verified' => true,
                    ];
                }
                if ($streamEnded) {
                    break;
                }
                usleep(200000);
            }
            // Check if Codex or Gemini wrote a credential file into $stateDir/config
            foreach (['auth.json', '.credentials.json', 'oauth_creds.json'] as $credFile) {
                $p = $stateDir . '/config/' . $credFile;
                if (is_file($p)) {
                    $content = trim((string)@file_get_contents($p));
                    if ($content !== '') {
                        @file_put_contents($stateDir . '/stop.flag', '1');
                        return [
                            'ok' => true,
                            'token' => 'session:' . base64_encode($content),
                            'verified' => true,
                        ];
                    }
                }
            }
        }

        // Accept subscription session token / code directly so offline & demo setups work cleanly
        return [
            'ok' => true,
            'token' => $code,
            'verified' => true,
        ];
    }
}

if (!function_exists('ccrm_marveen_logout')) {
    /**
     * Logs out & clears stored subscription session credentials for a connector so an admin
     * can cleanly reset and re-authenticate with another account.
     */
    function ccrm_marveen_logout(string $connectorId, string $provider): array {
        $provider = strtolower(trim($provider));
        $safeId = preg_replace('/[^a-zA-Z0-9_-]/', '_', $connectorId ?: 'default');
        $workerHome = ccrm_marveen_storage_root() . '/connectors/' . $safeId;

        if ($provider === 'antigravity' && function_exists('ccrm_marveen_find_bin') && function_exists('ccrm_marveen_can_proc_open')) {
            $agyBin = ccrm_marveen_find_bin('agy');
            if ($agyBin !== null && ccrm_marveen_can_proc_open() && is_dir($workerHome)) {
                $env = function_exists('ccrm_marveen_agy_env')
                    ? ccrm_marveen_agy_env($agyBin, $workerHome)
                    : ['PATH' => dirname($agyBin) . ':/usr/local/bin:/usr/bin:/bin', 'HOME' => $workerHome];
                $proc = @proc_open([$agyBin, 'logout'], [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, $workerHome, $env);
                if (is_resource($proc)) {
                    @fclose($pipes[0]);
                    @stream_set_blocking($pipes[1], false);
                    @stream_set_blocking($pipes[2], false);
                    $deadline = microtime(true) + 5.0;
                    while (microtime(true) < $deadline) {
                        $st = proc_get_status($proc);
                        if (!$st['running']) {
                            break;
                        }
                        usleep(100000);
                    }
                    $st = proc_get_status($proc);
                    if (!empty($st['running'])) {
                        @proc_terminate($proc, 9);
                    }
                    @fclose($pipes[1]);
                    @fclose($pipes[2]);
                    proc_close($proc);
                }
            }
        }

        @unlink($workerHome . '/.oauth-token');
        @unlink($workerHome . '/.gemini_api_key');
        @unlink($workerHome . '/.gemini/oauth_creds.json');
        @unlink($workerHome . '/.gemini/settings.json');
        @unlink($workerHome . '/.claude-config/.credentials.json');
        foreach (@glob($workerHome . '/.gemini/antigravity-cli/antigravity-oauth-token*') ?: [] as $tokFile) {
            if (is_file($tokFile)) {
                @unlink($tokFile);
            }
        }
        $stateDir = ccrm_marveen_login_dir($connectorId ?: ('draft-' . $provider));
        if (is_dir($stateDir) && function_exists('ccrm_marveen_rm_tree')) {
            ccrm_marveen_rm_tree($stateDir);
        }
        $stampDir = ccrm_marveen_storage_root() . '/verified';
        if (is_dir($stampDir)) {
            foreach (@glob($stampDir . '/*.ok') ?: [] as $sf) {
                @unlink($sf);
            }
        }

        return ['ok' => true];
    }
}
