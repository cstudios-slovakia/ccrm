<?php
/**
 * Unified streaming backup drivers for Koperniq:
 *   webdav, sftp (sftp|ftps), s3, gdrive, onedrive, dropbox, local, pull_token
 *
 * Security & memory guarantees:
 *   - Uploads stream from disk via cURL CURLOPT_INFILE / chunked sessions (never buffering full files in RAM).
 *   - Secrets are encrypted at rest with ccrm_encrypt_secret() and masked with CCRM_SECRET_MASK on read.
 *   - ccrm_backup_driver_delete() hard-refuses any destination whose retention_mode is 'append_only'.
 *   - local driver hard-refuses paths inside the web docroot.
 *   - webdav / s3 refuse plain http:// unless localhost/127.0.0.1/::1 or allowInsecureHttp is explicitly true.
 *   - XML responses (WebDAV PROPFIND, S3 ListObjectsV2) are parsed with LIBXML_NONET.
 *
 * Pure library: no side effects on include.
 */

require_once __DIR__ . '/ssrf_guard.php';

if (!function_exists('ccrm_backup_scripts_dir')) {
    function ccrm_backup_scripts_dir(): string {
        $a = dirname(__DIR__) . '/scripts/backup';
        if (is_dir($a)) {
            return $a;
        }
        $b = dirname(__DIR__, 2) . '/scripts/backup';
        if (is_dir($b)) {
            return $b;
        }
        return $a;
    }
}

if (!function_exists('ccrm_backup_docroot_dir')) {
    function ccrm_backup_docroot_dir(): string {
        // When running from <repo>/api/*.php, dirname(__DIR__) is <repo>.
        // When running from <repo>/public/api/*.php, dirname(__DIR__, 2) is <repo>.
        if (basename(dirname(__DIR__)) === 'public' && is_dir(dirname(__DIR__, 2) . '/scripts/backup')) {
            return dirname(__DIR__, 2);
        }
        return dirname(__DIR__);
    }
}

if (!function_exists('ccrm_backup_uploads_dir')) {
    function ccrm_backup_uploads_dir(): string {
        $direct = dirname(__DIR__) . '/uploads';
        if (is_dir($direct)) {
            return $direct;
        }
        return ccrm_backup_docroot_dir() . '/uploads';
    }
}

if (!function_exists('ccrm_backup_secret_keys')) {
    /** Every config_json key that holds a secret credential. */
    function ccrm_backup_secret_keys(): array {
        return [
            'password',
            'sshPrivateKey',
            'sshKeyPassphrase',
            'secretAccessKey',
            'serviceAccountJson',
            'clientSecret',
            'appSecret',
            'refreshToken',
            'accessToken',
            'passphrase',
        ];
    }
}

if (!function_exists('ccrm_backup_driver_capabilities')) {
    /** Runtime extension / protocol capabilities reported to the UI. */
    function ccrm_backup_driver_capabilities(): array {
        $protocols = [];
        if (function_exists('curl_version')) {
            $info = curl_version();
            if (is_array($info) && isset($info['protocols']) && is_array($info['protocols'])) {
                $protocols = array_map('strtolower', $info['protocols']);
            }
        }
        $hasPdoSqlite = extension_loaded('pdo_sqlite')
            && class_exists('PDO')
            && in_array('sqlite', PDO::getAvailableDrivers(), true);

        return [
            'pdoSqlite' => $hasPdoSqlite,
            'zlib'      => extension_loaded('zlib') && function_exists('gzopen'),
            'openssl'   => extension_loaded('openssl') && function_exists('openssl_pkey_new'),
            'sodium'    => extension_loaded('sodium'),
            'sftp'      => in_array('sftp', $protocols, true),
            'ftps'      => in_array('ftps', $protocols, true),
        ];
    }
}

if (!function_exists('ccrm_backup_valid_drivers')) {
    function ccrm_backup_valid_drivers(): array {
        return ['webdav', 'sftp', 's3', 'pull_token', 'gdrive', 'onedrive', 'dropbox', 'local'];
    }
}

if (!function_exists('ccrm_backup_decrypt_config')) {
    function ccrm_backup_decrypt_config(array $config): array {
        if (function_exists('ccrm_decrypt_config_secrets')) {
            return ccrm_decrypt_config_secrets($config, ccrm_backup_secret_keys());
        }
        return $config;
    }
}

if (!function_exists('ccrm_backup_mask_config')) {
    /** Mask all secrets before sending destination config to the browser. */
    function ccrm_backup_mask_config(array $config): array {
        $mask = defined('CCRM_SECRET_MASK') ? CCRM_SECRET_MASK : '********';
        $out = $config;
        $secretKeys = ccrm_backup_secret_keys();
        $hasRefresh = !empty($out['refreshToken']);
        $hasPullToken = !empty($out['pullTokenHash']);

        foreach ($secretKeys as $k) {
            if (isset($out[$k]) && is_string($out[$k]) && $out[$k] !== '') {
                $out[$k] = $mask;
            }
        }
        unset($out['pullTokenHash'], $out['pullToken'], $out['accessToken'], $out['accessTokenExp']);
        if ($hasRefresh) {
            $out['oauthConnected'] = true;
            $out['refreshToken'] = $mask;
        } else {
            $out['oauthConnected'] = false;
        }
        if ($hasPullToken) {
            $out['hasPullToken'] = true;
        }
        return $out;
    }
}

if (!function_exists('ccrm_backup_merge_secrets')) {
    /**
     * Merge an incoming destination config from the UI with the stored config.
     * Blank or masked secret inputs preserve the stored encrypted secret.
     * Server-managed fields (pullTokenHash, OAuth tokens) are preserved unless cleared via dedicated endpoints.
     */
    function ccrm_backup_merge_secrets(array $incoming, array $existing): array {
        $mask = defined('CCRM_SECRET_MASK') ? CCRM_SECRET_MASK : '********';
        $merged = $incoming;

        // Server-owned fields never overwritten directly by save_destination.
        foreach (['pullTokenHash', 'pullTokenPrefix', 'oauthAccount', 'accessToken', 'accessTokenExp'] as $serverKey) {
            if (array_key_exists($serverKey, $existing)) {
                $merged[$serverKey] = $existing[$serverKey];
            } else {
                unset($merged[$serverKey]);
            }
        }
        unset($merged['pullToken'], $merged['oauthConnected'], $merged['hasPullToken']);

        foreach (ccrm_backup_secret_keys() as $k) {
            if ($k === 'accessToken') {
                continue;
            }
            $val = array_key_exists($k, $incoming) ? $incoming[$k] : null;
            $isBlankOrMasked = !is_string($val) || $val === '' || $val === $mask;
            if ($isBlankOrMasked) {
                if (isset($existing[$k]) && is_string($existing[$k]) && $existing[$k] !== '') {
                    $merged[$k] = $existing[$k];
                } else {
                    unset($merged[$k]);
                }
            } else {
                $merged[$k] = function_exists('ccrm_encrypt_secret')
                    ? ccrm_encrypt_secret($val)
                    : $val;
            }
        }
        return $merged;
    }
}

if (!function_exists('ccrm_backup_decode_dest_config')) {
    function ccrm_backup_decode_dest_config(array $dest, bool $decrypt = true): array {
        $raw = $dest['config'] ?? ($dest['config_json'] ?? []);
        if (is_string($raw)) {
            $decoded = json_decode($raw, true);
            $cfg = is_array($decoded) ? $decoded : [];
        } elseif (is_array($raw)) {
            $cfg = $raw;
        } else {
            $cfg = [];
        }
        return $decrypt ? ccrm_backup_decrypt_config($cfg) : $cfg;
    }
}

if (!function_exists('ccrm_backup_normalize_rel_path')) {
    /** Normalize a relative remote path; throws on traversal or NUL bytes. */
    function ccrm_backup_normalize_rel_path(string $path, bool $allowEmpty = true): string {
        if (strpos($path, "\0") !== false) {
            throw new \RuntimeException('Invalid path containing NUL byte.');
        }
        $clean = str_replace('\\', '/', trim($path));
        $clean = trim($clean, '/');
        if ($clean === '') {
            if ($allowEmpty) {
                return '';
            }
            throw new \RuntimeException('Remote path must not be empty.');
        }
        $parts = explode('/', $clean);
        $out = [];
        foreach ($parts as $seg) {
            if ($seg === '' || $seg === '.') {
                continue;
            }
            if ($seg === '..') {
                throw new \RuntimeException('Path traversal ("..") is not allowed in remote path.');
            }
            $out[] = $seg;
        }
        if (!$out && !$allowEmpty) {
            throw new \RuntimeException('Remote path must not be empty.');
        }
        return implode('/', $out);
    }
}

if (!function_exists('ccrm_backup_encode_path_segments')) {
    function ccrm_backup_encode_path_segments(string $path): string {
        $norm = ccrm_backup_normalize_rel_path($path, true);
        if ($norm === '') {
            return '';
        }
        return implode('/', array_map('rawurlencode', explode('/', $norm)));
    }
}

if (!function_exists('ccrm_backup_is_localhost')) {
    function ccrm_backup_is_localhost(string $host): bool {
        $h = strtolower(trim($host, "[] \t\r\n"));
        return $h === 'localhost' || $h === '127.0.0.1' || $h === '::1';
    }
}

if (!function_exists('ccrm_backup_allow_private_lan')) {
    function ccrm_backup_allow_private_lan(array $cfg): bool {
        if (!empty($cfg['allowPrivateLan'])) {
            return true;
        }
        if (array_key_exists('ssrf_block_private', $cfg) && empty($cfg['ssrf_block_private'])) {
            return true;
        }
        return false;
    }
}

if (!function_exists('ccrm_backup_validate_http_url')) {
    function ccrm_backup_validate_http_url(string $url, bool $allowInsecureHttp, string $label = 'URL', bool $allowPrivateLan = false): string {
        $url = trim($url);
        if ($url === '') {
            throw new \RuntimeException($label . ' is required.');
        }
        $parts = @parse_url($url);
        if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
            throw new \RuntimeException($label . ' is not a valid URL.');
        }
        $scheme = strtolower((string)$parts['scheme']);
        if ($scheme !== 'https' && $scheme !== 'http') {
            throw new \RuntimeException($label . ' must use https:// (or http:// only when allowed).');
        }
        $host = (string)$parts['host'];
        $allowLoopback = ccrm_backup_is_localhost($host);
        if ($scheme === 'http' && !$allowInsecureHttp && !$allowLoopback) {
            throw new \RuntimeException($label . ' must use HTTPS (plain HTTP is blocked unless targeting localhost or allowInsecureHttp is enabled).');
        }
        ccrm_ssrf_validate_url($url, [
            'allowedSchemes'  => ['https', 'http'],
            'allowPrivateLan' => $allowPrivateLan,
            'allowLoopback'   => $allowLoopback,
        ]);
        return rtrim($url, '/');
    }
}

if (!function_exists('ccrm_backup_curl_exec_request')) {
    /**
     * Low-level cURL helper. Streams file bodies from $opts['inFile'] via CURLOPT_INFILE.
     *
     * @return array{status:int,headers:array<string,string>,body:string,error:string,errno:int}
     */
    function ccrm_backup_curl_exec_request(string $method, string $url, array $headers = [], ?string $body = null, array $opts = []): array {
        if (!function_exists('curl_init')) {
            throw new \RuntimeException('PHP cURL extension is required for remote backup drivers.');
        }
        $parts = @parse_url($url);
        $host = is_array($parts) ? (string)($parts['host'] ?? '') : '';
        $allowLoopback = ccrm_backup_is_localhost($host);
        $allowPrivateLan = !empty($opts['allowPrivateLan']);
        $ssrf = ccrm_ssrf_validate_url($url, [
            'allowedSchemes'  => ['https', 'http'],
            'allowPrivateLan' => $allowPrivateLan,
            'allowLoopback'   => $allowLoopback,
        ]);

        $responseHeaders = [];
        $verifySsl = ($opts['verifySsl'] ?? true) !== false;
        $connectTimeout = (int)($opts['connectTimeout'] ?? 15);
        $timeout = (int)($opts['timeout'] ?? 300);

        $ch = curl_init($url);
        $curlOpts = [
            CURLOPT_CUSTOMREQUEST  => strtoupper($method),
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => !empty($opts['followLocation']),
            CURLOPT_CONNECTTIMEOUT => $connectTimeout,
            CURLOPT_TIMEOUT        => $timeout,
            CURLOPT_SSL_VERIFYPEER => $verifySsl,
            CURLOPT_SSL_VERIFYHOST => $verifySsl ? 2 : 0,
            CURLOPT_HTTPHEADER     => $headers,
            CURLOPT_HEADERFUNCTION => function ($ch, string $line) use (&$responseHeaders): int {
                $parts = explode(':', $line, 2);
                if (count($parts) === 2) {
                    $responseHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
                }
                return strlen($line);
            },
        ];
        if (!empty($ssrf['curlResolve']) && (!$allowLoopback || filter_var(trim($host, '[]'), FILTER_VALIDATE_IP))) {
            $curlOpts[CURLOPT_RESOLVE] = $ssrf['curlResolve'];
        }

        if (!empty($opts['userpwd'])) {
            $curlOpts[CURLOPT_USERPWD] = (string)$opts['userpwd'];
            $curlOpts[CURLOPT_HTTPAUTH] = CURLAUTH_BASIC;
        }

        $fp = null;
        if (!empty($opts['inFile'])) {
            $inPath = (string)$opts['inFile'];
            $size = isset($opts['inSize']) ? (int)$opts['inSize'] : (int)filesize($inPath);
            $offset = isset($opts['inOffset']) ? (int)$opts['inOffset'] : 0;
            $fp = @fopen($inPath, 'rb');
            if ($fp === false) {
                if (PHP_VERSION_ID < 80000) { curl_close($ch); }
                throw new \RuntimeException('Cannot open local file for streaming upload: ' . basename($inPath));
            }
            if ($offset > 0) {
                fseek($fp, $offset);
            }
            $curlOpts[CURLOPT_UPLOAD] = true;
            $curlOpts[CURLOPT_INFILE] = $fp;
            $curlOpts[CURLOPT_INFILESIZE_LARGE] = $size;
            if (strtoupper($method) === 'PUT') {
                unset($curlOpts[CURLOPT_CUSTOMREQUEST]);
                $curlOpts[CURLOPT_PUT] = true;
            }
        } elseif ($body !== null) {
            $curlOpts[CURLOPT_POSTFIELDS] = $body;
        }

        curl_setopt_array($ch, $curlOpts);
        try {
            $res = curl_exec($ch);
            $errno = curl_errno($ch);
            $error = curl_error($ch);
            $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        } finally {
            if (is_resource($fp)) {
                fclose($fp);
            }
            if (PHP_VERSION_ID < 80000) { curl_close($ch); }
        }

        return [
            'status'  => $res === false ? 0 : $status,
            'headers' => $responseHeaders,
            'body'    => $res === false ? '' : (string)$res,
            'error'   => $error,
            'errno'   => $errno,
        ];
    }
}

if (!function_exists('ccrm_backup_parse_xml_safe')) {
    function ccrm_backup_parse_xml_safe(string $xml): ?\SimpleXMLElement {
        if (trim($xml) === '') {
            return null;
        }
        $prev = libxml_use_internal_errors(true);
        try {
            $el = simplexml_load_string($xml, 'SimpleXMLElement', LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING);
            return $el instanceof \SimpleXMLElement ? $el : null;
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($prev);
        }
    }
}

// ── 1. WebDAV Driver (Synology NAS / Nextcloud / Hetzner Storage Box) ────────

if (!function_exists('ccrm_backup_webdav_base')) {
    function ccrm_backup_webdav_base(array $cfg): array {
        $allowHttp = !empty($cfg['allowInsecureHttp']);
        $allowPrivateLan = ccrm_backup_allow_private_lan($cfg);
        $url = ccrm_backup_validate_http_url((string)($cfg['url'] ?? ''), $allowHttp, 'WebDAV URL', $allowPrivateLan);
        $verifySsl = ($cfg['verifySsl'] ?? true) !== false;
        $user = (string)($cfg['username'] ?? '');
        $pass = (string)($cfg['password'] ?? '');
        $remotePath = ccrm_backup_normalize_rel_path((string)($cfg['remotePath'] ?? ''), true);
        return [
            'url'             => $url,
            'remotePath'      => $remotePath,
            'verifySsl'       => $verifySsl,
            'allowPrivateLan' => $allowPrivateLan,
            'userpwd'         => ($user !== '' || $pass !== '') ? ($user . ':' . $pass) : '',
        ];
    }
}

if (!function_exists('ccrm_backup_webdav_mkcol_chain')) {
    function ccrm_backup_webdav_mkcol_chain(array $conn, string $dirPath): void {
        $dirPath = ccrm_backup_normalize_rel_path($dirPath, true);
        if ($dirPath === '') {
            return;
        }
        $acc = '';
        foreach (explode('/', $dirPath) as $seg) {
            if ($seg === '') {
                continue;
            }
            $acc = $acc === '' ? $seg : ($acc . '/' . $seg);
            $url = $conn['url'] . '/' . ccrm_backup_encode_path_segments($acc) . '/';
            $res = ccrm_backup_curl_exec_request('MKCOL', $url, [], null, [
                'verifySsl'       => $conn['verifySsl'],
                'allowPrivateLan' => $conn['allowPrivateLan'],
                'userpwd'         => $conn['userpwd'],
                'timeout'         => 30,
            ]);
            // 201 Created, 301 Moved, 405 Method Not Allowed (already exists), 409 Conflict (Wait: treat 409 on leaf as error only if parent failed)
            if ($res['status'] === 0) {
                throw new \RuntimeException('WebDAV MKCOL connection failed: ' . $res['error']);
            }
            if ($res['status'] === 401 || $res['status'] === 403) {
                throw new \RuntimeException('WebDAV authentication failed (HTTP ' . $res['status'] . ').');
            }
            if ($res['status'] >= 400 && $res['status'] !== 405 && $res['status'] !== 409) {
                throw new \RuntimeException('WebDAV MKCOL failed for ' . $acc . ' (HTTP ' . $res['status'] . ').');
            }
        }
    }
}

if (!function_exists('ccrm_backup_driver_webdav_test')) {
    function ccrm_backup_driver_webdav_test(array $cfg): array {
        $t0 = microtime(true);
        $conn = ccrm_backup_webdav_base($cfg);
        if ($conn['remotePath'] !== '') {
            ccrm_backup_webdav_mkcol_chain($conn, $conn['remotePath']);
        }
        $target = $conn['url'] . ($conn['remotePath'] !== '' ? '/' . ccrm_backup_encode_path_segments($conn['remotePath']) : '') . '/';
        $res = ccrm_backup_curl_exec_request('PROPFIND', $target, ['Depth: 0'], null, [
            'verifySsl'       => $conn['verifySsl'],
            'allowPrivateLan' => $conn['allowPrivateLan'],
            'userpwd'         => $conn['userpwd'],
            'timeout'         => 20,
        ]);
        if ($res['status'] === 0) {
            throw new \RuntimeException('WebDAV connection failed: ' . $res['error']);
        }
        if ($res['status'] === 401 || $res['status'] === 403) {
            throw new \RuntimeException('WebDAV authentication failed (HTTP ' . $res['status'] . ').');
        }
        if ($res['status'] >= 400 && $res['status'] !== 405) {
            throw new \RuntimeException('WebDAV server responded HTTP ' . $res['status'] . '.');
        }
        return [
            'ok'        => true,
            'latencyMs' => (int)round((microtime(true) - $t0) * 1000),
            'message'   => 'WebDAV connection succeeded (HTTP ' . $res['status'] . ').',
        ];
    }
}

if (!function_exists('ccrm_backup_driver_webdav_upload')) {
    function ccrm_backup_driver_webdav_upload(array $cfg, string $localPath, string $remoteName): array {
        if (!is_file($localPath)) {
            throw new \RuntimeException('Local file does not exist: ' . $localPath);
        }
        $conn = ccrm_backup_webdav_base($cfg);
        $rel = ccrm_backup_normalize_rel_path($remoteName, false);
        $fullRel = $conn['remotePath'] !== '' ? ($conn['remotePath'] . '/' . $rel) : $rel;
        $dirPart = dirname($fullRel);
        if ($dirPart !== '.' && $dirPart !== '') {
            ccrm_backup_webdav_mkcol_chain($conn, $dirPart);
        }
        $url = $conn['url'] . '/' . ccrm_backup_encode_path_segments($fullRel);
        $size = (int)filesize($localPath);
        $res = ccrm_backup_curl_exec_request('PUT', $url, ['Content-Type: application/octet-stream'], null, [
            'verifySsl'       => $conn['verifySsl'],
            'allowPrivateLan' => $conn['allowPrivateLan'],
            'userpwd'         => $conn['userpwd'],
            'inFile'          => $localPath,
            'inSize'          => $size,
            'timeout'         => 600,
        ]);
        if ($res['status'] === 0) {
            throw new \RuntimeException('WebDAV PUT failed: ' . $res['error']);
        }
        if ($res['status'] < 200 || $res['status'] >= 300) {
            throw new \RuntimeException('WebDAV PUT failed (HTTP ' . $res['status'] . ').');
        }
        return ['ok' => true, 'remoteRef' => $url, 'bytes' => $size];
    }
}

if (!function_exists('ccrm_backup_driver_webdav_list')) {
    function ccrm_backup_driver_webdav_list(array $cfg, string $prefix = ''): array {
        $conn = ccrm_backup_webdav_base($cfg);
        $sub = ccrm_backup_normalize_rel_path($prefix, true);
        $dir = trim($conn['remotePath'] . ($sub !== '' ? '/' . $sub : ''), '/');
        $url = $conn['url'] . ($dir !== '' ? '/' . ccrm_backup_encode_path_segments($dir) : '') . '/';
        $res = ccrm_backup_curl_exec_request('PROPFIND', $url, ['Depth: 1', 'Content-Type: application/xml'], null, [
            'verifySsl'       => $conn['verifySsl'],
            'allowPrivateLan' => $conn['allowPrivateLan'],
            'userpwd'         => $conn['userpwd'],
            'timeout'         => 60,
        ]);
        if ($res['status'] !== 207 && ($res['status'] < 200 || $res['status'] >= 300)) {
            if ($res['status'] === 404) {
                return [];
            }
            throw new \RuntimeException('WebDAV PROPFIND failed (HTTP ' . $res['status'] . ').');
        }
        $xml = ccrm_backup_parse_xml_safe($res['body']);
        if ($xml === null) {
            return [];
        }
        $hrefs = $xml->xpath('//*[local-name()="response"]/*[local-name()="href"]');
        if (!is_array($hrefs)) {
            return [];
        }
        $out = [];
        $dirBasePath = rtrim((string)(parse_url($url, PHP_URL_PATH) ?: '/'), '/') . '/';
        foreach ($hrefs as $h) {
            $rawHref = (string)$h;
            $hrefPath = (string)(parse_url($rawHref, PHP_URL_PATH) ?: $rawHref);
            $decoded = rawurldecode($hrefPath);
            if (str_ends_with($decoded, '/')) {
                continue; // skip directories
            }
            if (str_starts_with($decoded, rawurldecode($dirBasePath))) {
                $rel = ltrim(substr($decoded, strlen(rawurldecode($dirBasePath))), '/');
            } else {
                $rel = basename($decoded);
            }
            if ($rel !== '' && $rel !== '.' && $rel !== '..') {
                $out[] = $rel;
            }
        }
        return array_values(array_unique($out));
    }
}

if (!function_exists('ccrm_backup_driver_webdav_delete')) {
    function ccrm_backup_driver_webdav_delete(array $cfg, string $remoteName): array {
        $conn = ccrm_backup_webdav_base($cfg);
        $rel = ccrm_backup_normalize_rel_path($remoteName, false);
        $fullRel = $conn['remotePath'] !== '' ? ($conn['remotePath'] . '/' . $rel) : $rel;
        $url = $conn['url'] . '/' . ccrm_backup_encode_path_segments($fullRel);
        $res = ccrm_backup_curl_exec_request('DELETE', $url, [], null, [
            'verifySsl'       => $conn['verifySsl'],
            'allowPrivateLan' => $conn['allowPrivateLan'],
            'userpwd'         => $conn['userpwd'],
            'timeout'         => 60,
        ]);
        if ($res['status'] === 0) {
            throw new \RuntimeException('WebDAV DELETE failed: ' . $res['error']);
        }
        if ($res['status'] >= 400 && $res['status'] !== 404) {
            throw new \RuntimeException('WebDAV DELETE failed (HTTP ' . $res['status'] . ').');
        }
        return ['ok' => true];
    }
}

// ── 2. SFTP / FTPS Driver (libcurl) ──────────────────────────────────────────

if (!function_exists('ccrm_backup_sftp_prepare')) {
    /**
     * @return array{protocol:string,baseUrl:string,remotePath:string,curlOpts:array,cleanupFile:?string}
     */
    function ccrm_backup_sftp_prepare(array $cfg): array {
        $protocol = strtolower(trim((string)($cfg['protocol'] ?? 'sftp')));
        if ($protocol !== 'sftp' && $protocol !== 'ftps') {
            throw new \RuntimeException('Protocol must be "sftp" or "ftps".');
        }
        $caps = ccrm_backup_driver_capabilities();
        if (empty($caps[$protocol])) {
            throw new \RuntimeException('This server\'s PHP cURL build does not support the ' . strtoupper($protocol) . ' protocol.');
        }
        $host = trim((string)($cfg['host'] ?? ''));
        if ($host === '' || preg_match('/[\s\/\\\\@]/', $host)) {
            throw new \RuntimeException('A valid SFTP/FTPS hostname is required.');
        }
        $defaultPort = $protocol === 'ftps' ? 990 : 22;
        $port = (int)($cfg['port'] ?? $defaultPort);
        if ($port <= 0 || $port > 65535) {
            $port = $defaultPort;
        }
        $remotePath = ccrm_backup_normalize_rel_path((string)($cfg['remotePath'] ?? ''), true);
        $user = (string)($cfg['username'] ?? '');
        $authType = strtolower((string)($cfg['authType'] ?? 'password'));
        $verifySsl = ($cfg['verifySsl'] ?? true) !== false;

        $curlOpts = [
            CURLOPT_CONNECTTIMEOUT => 15,
            CURLOPT_TIMEOUT        => 600,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FTP_CREATE_MISSING_DIRS => defined('CURLFTP_CREATE_MISSING_DIRS') ? CURLFTP_CREATE_MISSING_DIRS : 1,
        ];
        if ($user !== '') {
            $curlOpts[CURLOPT_USERNAME] = $user;
        }
        $cleanupFile = null;

        if ($protocol === 'sftp') {
            if ($authType === 'ssh_key') {
                $keyPem = (string)($cfg['sshPrivateKey'] ?? '');
                if (trim($keyPem) === '') {
                    throw new \RuntimeException('SSH private key is required when authType is ssh_key.');
                }
                $tmpKey = tempnam(sys_get_temp_dir(), 'ccrm_ssh_');
                if ($tmpKey === false) {
                    throw new \RuntimeException('Failed to create temporary SSH key file.');
                }
                @chmod($tmpKey, 0600);
                file_put_contents($tmpKey, $keyPem);
                $cleanupFile = $tmpKey;
                $curlOpts[CURLOPT_SSH_PRIVATE_KEYFILE] = $tmpKey;
                $curlOpts[CURLOPT_SSH_AUTH_TYPES] = CURLSSH_AUTH_PUBLICKEY;
                if (!empty($cfg['sshKeyPassphrase'])) {
                    $curlOpts[CURLOPT_KEYPASSWD] = (string)$cfg['sshKeyPassphrase'];
                }
            } else {
                $curlOpts[CURLOPT_PASSWORD] = (string)($cfg['password'] ?? '');
                $curlOpts[CURLOPT_SSH_AUTH_TYPES] = CURLSSH_AUTH_PASSWORD | CURLSSH_AUTH_KEYBOARD;
            }
            $fp = trim((string)($cfg['hostFingerprint'] ?? ''));
            if ($fp !== '') {
                $cleanFp = str_replace(':', '', $fp);
                if (stripos($cleanFp, 'SHA256') === 0 && defined('CURLOPT_SSH_HOST_PUBLIC_KEY_SHA256')) {
                    $curlOpts[CURLOPT_SSH_HOST_PUBLIC_KEY_SHA256] = trim(substr($fp, 7));
                } elseif (preg_match('/^[0-9a-fA-F]{32}$/', $cleanFp) && defined('CURLOPT_SSH_HOST_PUBLIC_KEY_MD5')) {
                    $curlOpts[CURLOPT_SSH_HOST_PUBLIC_KEY_MD5] = strtolower($cleanFp);
                }
            }
        } else {
            // FTPS
            $curlOpts[CURLOPT_PASSWORD] = (string)($cfg['password'] ?? '');
            $curlOpts[CURLOPT_USE_SSL] = CURLUSESSL_ALL;
            $curlOpts[CURLOPT_SSL_VERIFYPEER] = $verifySsl;
            $curlOpts[CURLOPT_SSL_VERIFYHOST] = $verifySsl ? 2 : 0;
        }

        $baseUrl = $protocol . '://' . $host . ':' . $port;
        ccrm_ssrf_validate_url($baseUrl, [
            'allowedSchemes'  => ['sftp', 'ftps'],
            'allowPrivateLan' => ccrm_backup_allow_private_lan($cfg),
            'allowLoopback'   => ccrm_backup_is_localhost($host),
        ]);
        return [
            'protocol'    => $protocol,
            'baseUrl'     => $baseUrl,
            'remotePath'  => $remotePath,
            'curlOpts'    => $curlOpts,
            'cleanupFile' => $cleanupFile,
        ];
    }
}

if (!function_exists('ccrm_backup_driver_sftp_test')) {
    function ccrm_backup_driver_sftp_test(array $cfg): array {
        $t0 = microtime(true);
        $prep = ccrm_backup_sftp_prepare($cfg);
        $ch = curl_init();
        try {
            $url = $prep['baseUrl'] . ($prep['remotePath'] !== '' ? '/' . ccrm_backup_encode_path_segments($prep['remotePath']) : '') . '/';
            $opts = $prep['curlOpts'];
            $opts[CURLOPT_URL] = $url;
            $opts[CURLOPT_DIRLISTONLY] = true;
            $opts[CURLOPT_TIMEOUT] = 25;
            curl_setopt_array($ch, $opts);
            $res = curl_exec($ch);
            if ($res === false) {
                throw new \RuntimeException(strtoupper($prep['protocol']) . ' connection failed: ' . curl_error($ch));
            }
            return [
                'ok'        => true,
                'latencyMs' => (int)round((microtime(true) - $t0) * 1000),
                'message'   => strtoupper($prep['protocol']) . ' connection succeeded.',
            ];
        } finally {
            if (PHP_VERSION_ID < 80000) { curl_close($ch); }
            if ($prep['cleanupFile'] && is_file($prep['cleanupFile'])) {
                @unlink($prep['cleanupFile']);
            }
        }
    }
}

if (!function_exists('ccrm_backup_driver_sftp_upload')) {
    function ccrm_backup_driver_sftp_upload(array $cfg, string $localPath, string $remoteName): array {
        if (!is_file($localPath)) {
            throw new \RuntimeException('Local file does not exist: ' . $localPath);
        }
        $prep = ccrm_backup_sftp_prepare($cfg);
        $rel = ccrm_backup_normalize_rel_path($remoteName, false);
        $fullRel = $prep['remotePath'] !== '' ? ($prep['remotePath'] . '/' . $rel) : $rel;
        $url = $prep['baseUrl'] . '/' . ccrm_backup_encode_path_segments($fullRel);
        $size = (int)filesize($localPath);

        $fp = @fopen($localPath, 'rb');
        if ($fp === false) {
            if ($prep['cleanupFile'] && is_file($prep['cleanupFile'])) {
                @unlink($prep['cleanupFile']);
            }
            throw new \RuntimeException('Cannot open local file for SFTP/FTPS upload.');
        }
        $ch = curl_init();
        try {
            $opts = $prep['curlOpts'];
            $opts[CURLOPT_URL] = $url;
            $opts[CURLOPT_UPLOAD] = true;
            $opts[CURLOPT_INFILE] = $fp;
            $opts[CURLOPT_INFILESIZE_LARGE] = $size;
            curl_setopt_array($ch, $opts);
            $res = curl_exec($ch);
            if ($res === false) {
                throw new \RuntimeException(strtoupper($prep['protocol']) . ' upload failed: ' . curl_error($ch));
            }
            return ['ok' => true, 'remoteRef' => $url, 'bytes' => $size];
        } finally {
            fclose($fp);
            if (PHP_VERSION_ID < 80000) { curl_close($ch); }
            if ($prep['cleanupFile'] && is_file($prep['cleanupFile'])) {
                @unlink($prep['cleanupFile']);
            }
        }
    }
}

if (!function_exists('ccrm_backup_driver_sftp_list')) {
    function ccrm_backup_driver_sftp_list(array $cfg, string $prefix = ''): array {
        $prep = ccrm_backup_sftp_prepare($cfg);
        $sub = ccrm_backup_normalize_rel_path($prefix, true);
        $dir = trim($prep['remotePath'] . ($sub !== '' ? '/' . $sub : ''), '/');
        $url = $prep['baseUrl'] . ($dir !== '' ? '/' . ccrm_backup_encode_path_segments($dir) : '') . '/';
        $ch = curl_init();
        try {
            $opts = $prep['curlOpts'];
            $opts[CURLOPT_URL] = $url;
            $opts[CURLOPT_DIRLISTONLY] = true;
            $opts[CURLOPT_TIMEOUT] = 60;
            curl_setopt_array($ch, $opts);
            $res = curl_exec($ch);
            if ($res === false) {
                throw new \RuntimeException(strtoupper($prep['protocol']) . ' list failed: ' . curl_error($ch));
            }
            $lines = preg_split('/\r?\n/', (string)$res) ?: [];
            $out = [];
            foreach ($lines as $line) {
                $name = trim($line);
                if ($name === '' || $name === '.' || $name === '..') {
                    continue;
                }
                $out[] = $name;
            }
            return $out;
        } finally {
            if (PHP_VERSION_ID < 80000) { curl_close($ch); }
            if ($prep['cleanupFile'] && is_file($prep['cleanupFile'])) {
                @unlink($prep['cleanupFile']);
            }
        }
    }
}

if (!function_exists('ccrm_backup_driver_sftp_delete')) {
    function ccrm_backup_driver_sftp_delete(array $cfg, string $remoteName): array {
        $prep = ccrm_backup_sftp_prepare($cfg);
        $rel = ccrm_backup_normalize_rel_path($remoteName, false);
        $fullRel = '/' . ($prep['remotePath'] !== '' ? ($prep['remotePath'] . '/' . $rel) : $rel);
        $cmd = $prep['protocol'] === 'sftp' ? ('rm ' . $fullRel) : ('DELE ' . $fullRel);
        $ch = curl_init();
        try {
            $opts = $prep['curlOpts'];
            $opts[CURLOPT_URL] = $prep['baseUrl'] . '/';
            $opts[CURLOPT_NOBODY] = true;
            $opts[CURLOPT_QUOTE] = [$cmd];
            $opts[CURLOPT_TIMEOUT] = 60;
            curl_setopt_array($ch, $opts);
            $res = curl_exec($ch);
            if ($res === false) {
                throw new \RuntimeException(strtoupper($prep['protocol']) . ' delete failed: ' . curl_error($ch));
            }
            return ['ok' => true];
        } finally {
            if (PHP_VERSION_ID < 80000) { curl_close($ch); }
            if ($prep['cleanupFile'] && is_file($prep['cleanupFile'])) {
                @unlink($prep['cleanupFile']);
            }
        }
    }
}

// ── 3. S3-Compatible Driver (AWS SigV4: S3 / C2 / MinIO / R2 / B2) ───────────

if (!function_exists('ccrm_backup_s3_config')) {
    function ccrm_backup_s3_config(array $cfg): array {
        $bucket = trim((string)($cfg['bucket'] ?? ''));
        if ($bucket === '') {
            throw new \RuntimeException('S3 bucket name is required.');
        }
        $region = trim((string)($cfg['region'] ?? 'us-east-1'));
        if ($region === '') {
            $region = 'us-east-1';
        }
        $accessKey = trim((string)($cfg['accessKeyId'] ?? ''));
        $secretKey = (string)($cfg['secretAccessKey'] ?? '');
        if ($accessKey === '' || $secretKey === '') {
            throw new \RuntimeException('S3 accessKeyId and secretAccessKey are required.');
        }
        $endpointRaw = trim((string)($cfg['endpoint'] ?? ''));
        if ($endpointRaw === '') {
            $endpointRaw = 'https://s3.' . $region . '.amazonaws.com';
        }
        $allowPrivateLan = ccrm_backup_allow_private_lan($cfg);
        $endpoint = ccrm_backup_validate_http_url($endpointRaw, !empty($cfg['allowInsecureHttp']), 'S3 endpoint', $allowPrivateLan);
        $prefix = ccrm_backup_normalize_rel_path((string)($cfg['prefix'] ?? ''), true);
        $urlStyle = strtolower((string)($cfg['urlStyle'] ?? 'path')) === 'virtual' ? 'virtual' : 'path';
        $verifySsl = ($cfg['verifySsl'] ?? true) !== false;
        return compact('bucket', 'region', 'accessKey', 'secretKey', 'endpoint', 'prefix', 'urlStyle', 'verifySsl', 'allowPrivateLan');
    }
}

if (!function_exists('ccrm_backup_s3_build_url_and_host')) {
    /** @return array{url:string,host:string,canonicalUri:string} */
    function ccrm_backup_s3_build_url_and_host(array $s3, string $objectKey = '', array $query = []): array {
        $parts = parse_url($s3['endpoint']);
        $scheme = strtolower((string)($parts['scheme'] ?? 'https'));
        $baseHost = (string)($parts['host'] ?? '');
        $port = isset($parts['port']) ? (':' . $parts['port']) : '';
        $basePath = trim((string)($parts['path'] ?? ''), '/');

        $encodedKey = $objectKey !== '' ? ccrm_backup_encode_path_segments($objectKey) : '';
        $encodedBase = $basePath !== '' ? ccrm_backup_encode_path_segments($basePath) : '';

        if ($s3['urlStyle'] === 'virtual') {
            $host = $s3['bucket'] . '.' . $baseHost . $port;
            $uriParts = array_filter([$encodedBase, $encodedKey], fn($s) => $s !== '');
        } else {
            $host = $baseHost . $port;
            $uriParts = array_filter([$encodedBase, rawurlencode($s3['bucket']), $encodedKey], fn($s) => $s !== '');
        }
        $canonicalUri = '/' . implode('/', $uriParts);
        $url = $scheme . '://' . $host . $canonicalUri;
        if ($query) {
            ksort($query, SORT_STRING);
            $qs = http_build_query($query, '', '&', PHP_QUERY_RFC3986);
            $url .= '?' . $qs;
        }
        return ['url' => $url, 'host' => $host, 'canonicalUri' => $canonicalUri];
    }
}

if (!function_exists('ccrm_backup_s3_sign_headers')) {
    /** Compute AWS Signature V4 headers for an S3 request. */
    function ccrm_backup_s3_sign_headers(
        array $s3,
        string $method,
        string $canonicalUri,
        string $host,
        array $query,
        string $payloadSha256,
        array $extraHeaders = [],
        ?int $nowTs = null
    ): array {
        $now = $nowTs ?? time();
        $amzDate = gmdate('Ymd\THis\Z', $now);
        $dateStamp = gmdate('Ymd', $now);

        ksort($query, SORT_STRING);
        $canonicalQueryParts = [];
        foreach ($query as $k => $v) {
            $canonicalQueryParts[] = rawurlencode((string)$k) . '=' . rawurlencode((string)$v);
        }
        $canonicalQuery = implode('&', $canonicalQueryParts);

        $headers = [
            'host'                 => $host,
            'x-amz-content-sha256' => $payloadSha256,
            'x-amz-date'           => $amzDate,
        ];
        foreach ($extraHeaders as $k => $v) {
            $headers[strtolower(trim($k))] = trim(preg_replace('/\s+/', ' ', (string)$v));
        }
        ksort($headers, SORT_STRING);

        $canonicalHeaders = '';
        foreach ($headers as $k => $v) {
            $canonicalHeaders .= $k . ':' . $v . "\n";
        }
        $signedHeaders = implode(';', array_keys($headers));

        $canonicalRequest = implode("\n", [
            strtoupper($method),
            $canonicalUri,
            $canonicalQuery,
            $canonicalHeaders,
            $signedHeaders,
            $payloadSha256,
        ]);

        $scope = $dateStamp . '/' . $s3['region'] . '/s3/aws4_request';
        $stringToSign = implode("\n", [
            'AWS4-HMAC-SHA256',
            $amzDate,
            $scope,
            hash('sha256', $canonicalRequest),
        ]);

        $kDate = hash_hmac('sha256', $dateStamp, 'AWS4' . $s3['secretKey'], true);
        $kRegion = hash_hmac('sha256', $s3['region'], $kDate, true);
        $kService = hash_hmac('sha256', 's3', $kRegion, true);
        $kSigning = hash_hmac('sha256', 'aws4_request', $kService, true);
        $signature = hash_hmac('sha256', $stringToSign, $kSigning);

        $authorization = 'AWS4-HMAC-SHA256 Credential=' . $s3['accessKey'] . '/' . $scope
            . ', SignedHeaders=' . $signedHeaders
            . ', Signature=' . $signature;

        $out = [];
        foreach ($headers as $k => $v) {
            if ($k === 'host') {
                continue; // let cURL set Host header naturally
            }
            $out[] = $k . ': ' . $v;
        }
        $out[] = 'Authorization: ' . $authorization;
        return $out;
    }
}

if (!function_exists('ccrm_backup_driver_s3_test')) {
    function ccrm_backup_driver_s3_test(array $cfg): array {
        $t0 = microtime(true);
        $s3 = ccrm_backup_s3_config($cfg);
        $query = ['list-type' => '2', 'max-keys' => '1'];
        if ($s3['prefix'] !== '') {
            $query['prefix'] = $s3['prefix'] . '/';
        }
        $target = ccrm_backup_s3_build_url_and_host($s3, '', $query);
        $headers = ccrm_backup_s3_sign_headers($s3, 'GET', $target['canonicalUri'], $target['host'], $query, hash('sha256', ''));
        $res = ccrm_backup_curl_exec_request('GET', $target['url'], $headers, null, [
            'verifySsl'       => $s3['verifySsl'],
            'allowPrivateLan' => $s3['allowPrivateLan'],
            'timeout'         => 25,
        ]);
        if ($res['status'] === 0) {
            throw new \RuntimeException('S3 connection failed: ' . $res['error']);
        }
        if ($res['status'] < 200 || $res['status'] >= 300) {
            throw new \RuntimeException('S3 test failed (HTTP ' . $res['status'] . '): ' . mb_substr($res['body'], 0, 200));
        }
        return [
            'ok'        => true,
            'latencyMs' => (int)round((microtime(true) - $t0) * 1000),
            'message'   => 'S3 bucket "' . $s3['bucket'] . '" is reachable.',
        ];
    }
}

if (!function_exists('ccrm_backup_driver_s3_upload')) {
    function ccrm_backup_driver_s3_upload(array $cfg, string $localPath, string $remoteName): array {
        if (!is_file($localPath)) {
            throw new \RuntimeException('Local file does not exist: ' . $localPath);
        }
        $s3 = ccrm_backup_s3_config($cfg);
        $rel = ccrm_backup_normalize_rel_path($remoteName, false);
        $key = $s3['prefix'] !== '' ? ($s3['prefix'] . '/' . $rel) : $rel;
        $size = (int)filesize($localPath);
        // Precompute streaming SHA-256 (O(1) RAM) for SigV4 x-amz-content-sha256.
        $payloadHash = hash_file('sha256', $localPath);
        if ($payloadHash === false) {
            throw new \RuntimeException('Failed to compute SHA-256 of upload file.');
        }
        $target = ccrm_backup_s3_build_url_and_host($s3, $key, []);
        $headers = ccrm_backup_s3_sign_headers(
            $s3,
            'PUT',
            $target['canonicalUri'],
            $target['host'],
            [],
            $payloadHash,
            ['content-type' => 'application/octet-stream']
        );
        $res = ccrm_backup_curl_exec_request('PUT', $target['url'], $headers, null, [
            'verifySsl'       => $s3['verifySsl'],
            'allowPrivateLan' => $s3['allowPrivateLan'],
            'inFile'          => $localPath,
            'inSize'          => $size,
            'timeout'         => 600,
        ]);
        if ($res['status'] === 0) {
            throw new \RuntimeException('S3 PUT failed: ' . $res['error']);
        }
        if ($res['status'] < 200 || $res['status'] >= 300) {
            throw new \RuntimeException('S3 PUT failed (HTTP ' . $res['status'] . '): ' . mb_substr($res['body'], 0, 200));
        }
        return ['ok' => true, 'remoteRef' => 's3://' . $s3['bucket'] . '/' . $key, 'bytes' => $size];
    }
}

if (!function_exists('ccrm_backup_driver_s3_list')) {
    function ccrm_backup_driver_s3_list(array $cfg, string $prefix = ''): array {
        $s3 = ccrm_backup_s3_config($cfg);
        $sub = ccrm_backup_normalize_rel_path($prefix, true);
        $fullPrefix = trim($s3['prefix'] . ($sub !== '' ? '/' . $sub : ''), '/');
        $stripPrefix = $s3['prefix'] !== '' ? ($s3['prefix'] . '/') : '';

        $out = [];
        $token = '';
        for ($page = 0; $page < 50; $page++) {
            $query = ['list-type' => '2'];
            if ($fullPrefix !== '') {
                $query['prefix'] = $fullPrefix . '/';
            }
            if ($token !== '') {
                $query['continuation-token'] = $token;
            }
            $target = ccrm_backup_s3_build_url_and_host($s3, '', $query);
            $headers = ccrm_backup_s3_sign_headers($s3, 'GET', $target['canonicalUri'], $target['host'], $query, hash('sha256', ''));
            $res = ccrm_backup_curl_exec_request('GET', $target['url'], $headers, null, [
                'verifySsl'       => $s3['verifySsl'],
                'allowPrivateLan' => $s3['allowPrivateLan'],
                'timeout'         => 60,
            ]);
            if ($res['status'] < 200 || $res['status'] >= 300) {
                throw new \RuntimeException('S3 ListObjectsV2 failed (HTTP ' . $res['status'] . ').');
            }
            $xml = ccrm_backup_parse_xml_safe($res['body']);
            if ($xml === null) {
                break;
            }
            $keys = $xml->xpath('//*[local-name()="Contents"]/*[local-name()="Key"]');
            if (is_array($keys)) {
                foreach ($keys as $k) {
                    $key = (string)$k;
                    if ($stripPrefix !== '' && str_starts_with($key, $stripPrefix)) {
                        $key = substr($key, strlen($stripPrefix));
                    }
                    if ($key !== '') {
                        $out[] = $key;
                    }
                }
            }
            $isTrunc = $xml->xpath('//*[local-name()="IsTruncated"]');
            $next = $xml->xpath('//*[local-name()="NextContinuationToken"]');
            if (is_array($isTrunc) && strtolower((string)($isTrunc[0] ?? '')) === 'true' && is_array($next) && !empty($next[0])) {
                $token = (string)$next[0];
            } else {
                break;
            }
        }
        return $out;
    }
}

if (!function_exists('ccrm_backup_driver_s3_delete')) {
    function ccrm_backup_driver_s3_delete(array $cfg, string $remoteName): array {
        $s3 = ccrm_backup_s3_config($cfg);
        $rel = ccrm_backup_normalize_rel_path($remoteName, false);
        $key = $s3['prefix'] !== '' ? ($s3['prefix'] . '/' . $rel) : $rel;
        $target = ccrm_backup_s3_build_url_and_host($s3, $key, []);
        $headers = ccrm_backup_s3_sign_headers($s3, 'DELETE', $target['canonicalUri'], $target['host'], [], hash('sha256', ''));
        $res = ccrm_backup_curl_exec_request('DELETE', $target['url'], $headers, null, [
            'verifySsl'       => $s3['verifySsl'],
            'allowPrivateLan' => $s3['allowPrivateLan'],
            'timeout'         => 60,
        ]);
        if ($res['status'] === 0) {
            throw new \RuntimeException('S3 DELETE failed: ' . $res['error']);
        }
        if ($res['status'] >= 400 && $res['status'] !== 404) {
            throw new \RuntimeException('S3 DELETE failed (HTTP ' . $res['status'] . ').');
        }
        return ['ok' => true];
    }
}

// ── 4. Google Drive v3 Driver (Service Account JWT + OAuth) ──────────────────

if (!function_exists('ccrm_backup_b64url')) {
    function ccrm_backup_b64url(string $bin): string {
        return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
    }
}

if (!function_exists('ccrm_backup_gdrive_endpoints')) {
    function ccrm_backup_gdrive_endpoints(): array {
        $override = $GLOBALS['ccrm_backup_test_endpoints']['gdrive'] ?? [];
        return [
            'token'  => (string)($override['token'] ?? 'https://oauth2.googleapis.com/token'),
            'api'    => rtrim((string)($override['api'] ?? 'https://www.googleapis.com'), '/'),
            'upload' => rtrim((string)($override['upload'] ?? 'https://www.googleapis.com'), '/'),
        ];
    }
}

if (!function_exists('ccrm_backup_gdrive_access_token')) {
    function ccrm_backup_gdrive_access_token(array $cfg): string {
        $ep = ccrm_backup_gdrive_endpoints();
        $authMode = (string)($cfg['authMode'] ?? (!empty($cfg['serviceAccountJson']) ? 'service_account' : 'oauth'));

        if ($authMode === 'service_account') {
            $saRaw = (string)($cfg['serviceAccountJson'] ?? '');
            $sa = json_decode($saRaw, true);
            if (!is_array($sa) || empty($sa['client_email']) || empty($sa['private_key'])) {
                throw new \RuntimeException('Valid Google Service Account JSON (client_email + private_key) is required.');
            }
            $tokenUri = (string)($GLOBALS['ccrm_backup_test_endpoints']['gdrive']['token'] ?? ($sa['token_uri'] ?? $ep['token']));
            $now = time();
            $header = ccrm_backup_b64url((string)json_encode(['alg' => 'RS256', 'typ' => 'JWT']));
            $claims = ccrm_backup_b64url((string)json_encode([
                'iss'   => $sa['client_email'],
                'scope' => 'https://www.googleapis.com/auth/drive',
                'aud'   => $tokenUri,
                'iat'   => $now,
                'exp'   => $now + 3600,
            ]));
            $signingInput = $header . '.' . $claims;
            $signature = '';
            $ok = openssl_sign($signingInput, $signature, (string)$sa['private_key'], OPENSSL_ALGO_SHA256);
            if (!$ok) {
                throw new \RuntimeException('Failed to sign Google Service Account JWT with private_key.');
            }
            $jwt = $signingInput . '.' . ccrm_backup_b64url($signature);
            $body = http_build_query([
                'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                'assertion'  => $jwt,
            ], '', '&', PHP_QUERY_RFC3986);
            $res = ccrm_backup_curl_exec_request('POST', $tokenUri, [
                'Content-Type: application/x-www-form-urlencoded',
                'Accept: application/json',
            ], $body, ['timeout' => 30]);
            $data = json_decode($res['body'], true);
            if ($res['status'] !== 200 || !is_array($data) || empty($data['access_token'])) {
                throw new \RuntimeException('Google Service Account token exchange failed (HTTP ' . $res['status'] . ').');
            }
            return (string)$data['access_token'];
        }

        // OAuth refresh_token mode
        $clientId = trim((string)($cfg['clientId'] ?? ''));
        $clientSecret = (string)($cfg['clientSecret'] ?? '');
        $refreshToken = (string)($cfg['refreshToken'] ?? '');
        if ($clientId === '' || $clientSecret === '' || $refreshToken === '') {
            throw new \RuntimeException('Google Drive OAuth requires clientId, clientSecret, and a connected refreshToken.');
        }
        $body = http_build_query([
            'grant_type'    => 'refresh_token',
            'client_id'     => $clientId,
            'client_secret' => $clientSecret,
            'refresh_token' => $refreshToken,
        ], '', '&', PHP_QUERY_RFC3986);
        $res = ccrm_backup_curl_exec_request('POST', $ep['token'], [
            'Content-Type: application/x-www-form-urlencoded',
            'Accept: application/json',
        ], $body, ['timeout' => 30]);
        $data = json_decode($res['body'], true);
        if ($res['status'] !== 200 || !is_array($data) || empty($data['access_token'])) {
            throw new \RuntimeException('Google Drive OAuth token refresh failed (HTTP ' . $res['status'] . '). Reconnect the account.');
        }
        return (string)$data['access_token'];
    }
}

if (!function_exists('ccrm_backup_gdrive_find_file')) {
    function ccrm_backup_gdrive_find_file(array $ep, string $token, string $name, string $folderId = ''): ?string {
        $escaped = str_replace(["\\", "'"], ["\\\\", "\\'"], $name);
        $q = "name = '" . $escaped . "' and trashed = false";
        if ($folderId !== '') {
            $q .= " and '" . str_replace("'", "\\'", $folderId) . "' in parents";
        }
        $url = $ep['api'] . '/drive/v3/files?' . http_build_query([
            'q'                         => $q,
            'supportsAllDrives'         => 'true',
            'includeItemsFromAllDrives' => 'true',
            'pageSize'                  => 5,
            'fields'                    => 'files(id,name)',
        ], '', '&', PHP_QUERY_RFC3986);
        $res = ccrm_backup_curl_exec_request('GET', $url, ['Authorization: Bearer ' . $token], null, ['timeout' => 30]);
        if ($res['status'] !== 200) {
            return null;
        }
        $data = json_decode($res['body'], true);
        $id = $data['files'][0]['id'] ?? null;
        return is_string($id) && $id !== '' ? $id : null;
    }
}

if (!function_exists('ccrm_backup_driver_gdrive_test')) {
    function ccrm_backup_driver_gdrive_test(array $cfg): array {
        $t0 = microtime(true);
        $ep = ccrm_backup_gdrive_endpoints();
        $token = ccrm_backup_gdrive_access_token($cfg);
        $folderId = trim((string)($cfg['folderId'] ?? ''));
        $url = $folderId !== ''
            ? $ep['api'] . '/drive/v3/files/' . rawurlencode($folderId) . '?supportsAllDrives=true&fields=id,name,mimeType'
            : $ep['api'] . '/drive/v3/about?fields=user(emailAddress,displayName)';
        $res = ccrm_backup_curl_exec_request('GET', $url, ['Authorization: Bearer ' . $token], null, ['timeout' => 25]);
        if ($res['status'] !== 200) {
            throw new \RuntimeException('Google Drive test failed (HTTP ' . $res['status'] . '): ' . mb_substr($res['body'], 0, 200));
        }
        $data = json_decode($res['body'], true);
        $label = $folderId !== '' ? ('folder "' . ($data['name'] ?? $folderId) . '"') : ($data['user']['emailAddress'] ?? 'account');
        return [
            'ok'        => true,
            'latencyMs' => (int)round((microtime(true) - $t0) * 1000),
            'message'   => 'Google Drive connected (' . $label . ').',
        ];
    }
}

if (!function_exists('ccrm_backup_driver_gdrive_upload')) {
    function ccrm_backup_driver_gdrive_upload(array $cfg, string $localPath, string $remoteName): array {
        if (!is_file($localPath)) {
            throw new \RuntimeException('Local file does not exist: ' . $localPath);
        }
        $ep = ccrm_backup_gdrive_endpoints();
        $token = ccrm_backup_gdrive_access_token($cfg);
        $rel = ccrm_backup_normalize_rel_path($remoteName, false);
        // Flatten subfolder prefix into readable name if needed, or preserve basename in target folder.
        $fileName = str_replace('/', '__', $rel);
        $folderId = trim((string)($cfg['folderId'] ?? ''));
        $size = (int)filesize($localPath);

        $metadata = ['name' => $fileName];
        if ($folderId !== '') {
            $metadata['parents'] = [$folderId];
        }
        $initUrl = $ep['upload'] . '/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true';
        $initRes = ccrm_backup_curl_exec_request('POST', $initUrl, [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/json; charset=UTF-8',
            'X-Upload-Content-Type: application/octet-stream',
            'X-Upload-Content-Length: ' . $size,
        ], (string)json_encode($metadata), ['timeout' => 30]);
        if ($initRes['status'] < 200 || $initRes['status'] >= 300 || empty($initRes['headers']['location'])) {
            throw new \RuntimeException('Google Drive resumable upload init failed (HTTP ' . $initRes['status'] . ').');
        }
        $sessionUrl = $initRes['headers']['location'];
        $putHeaders = ['Content-Type: application/octet-stream'];
        if ($size > 0) {
            $putHeaders[] = 'Content-Range: bytes 0-' . ($size - 1) . '/' . $size;
        }
        $putRes = ccrm_backup_curl_exec_request('PUT', $sessionUrl, $putHeaders, null, [
            'inFile'  => $localPath,
            'inSize'  => $size,
            'timeout' => 600,
        ]);
        if ($putRes['status'] < 200 || $putRes['status'] >= 300) {
            throw new \RuntimeException('Google Drive resumable upload failed (HTTP ' . $putRes['status'] . ').');
        }
        $data = json_decode($putRes['body'], true);
        $fileId = (string)($data['id'] ?? $fileName);
        return ['ok' => true, 'remoteRef' => 'gdrive://' . $fileId, 'bytes' => $size];
    }
}

if (!function_exists('ccrm_backup_driver_gdrive_list')) {
    function ccrm_backup_driver_gdrive_list(array $cfg, string $prefix = ''): array {
        $ep = ccrm_backup_gdrive_endpoints();
        $token = ccrm_backup_gdrive_access_token($cfg);
        $folderId = trim((string)($cfg['folderId'] ?? ''));
        $q = 'trashed = false';
        if ($folderId !== '') {
            $q .= " and '" . str_replace("'", "\\'", $folderId) . "' in parents";
        }
        $out = [];
        $pageToken = '';
        for ($i = 0; $i < 20; $i++) {
            $params = [
                'q'                         => $q,
                'supportsAllDrives'         => 'true',
                'includeItemsFromAllDrives' => 'true',
                'pageSize'                  => 1000,
                'fields'                    => 'nextPageToken,files(id,name)',
            ];
            if ($pageToken !== '') {
                $params['pageToken'] = $pageToken;
            }
            $url = $ep['api'] . '/drive/v3/files?' . http_build_query($params, '', '&', PHP_QUERY_RFC3986);
            $res = ccrm_backup_curl_exec_request('GET', $url, ['Authorization: Bearer ' . $token], null, ['timeout' => 60]);
            if ($res['status'] !== 200) {
                throw new \RuntimeException('Google Drive list failed (HTTP ' . $res['status'] . ').');
            }
            $data = json_decode($res['body'], true);
            foreach (($data['files'] ?? []) as $f) {
                if (!empty($f['name'])) {
                    $out[] = (string)$f['name'];
                }
            }
            $pageToken = (string)($data['nextPageToken'] ?? '');
            if ($pageToken === '') {
                break;
            }
        }
        return $out;
    }
}

if (!function_exists('ccrm_backup_driver_gdrive_delete')) {
    function ccrm_backup_driver_gdrive_delete(array $cfg, string $remoteName): array {
        $ep = ccrm_backup_gdrive_endpoints();
        $token = ccrm_backup_gdrive_access_token($cfg);
        $folderId = trim((string)($cfg['folderId'] ?? ''));
        $rel = ccrm_backup_normalize_rel_path($remoteName, false);
        $fileId = ccrm_backup_gdrive_find_file($ep, $token, $rel, $folderId);
        if ($fileId === null) {
            return ['ok' => true];
        }
        $url = $ep['api'] . '/drive/v3/files/' . rawurlencode($fileId) . '?supportsAllDrives=true';
        $res = ccrm_backup_curl_exec_request('DELETE', $url, ['Authorization: Bearer ' . $token], null, ['timeout' => 60]);
        if ($res['status'] >= 400 && $res['status'] !== 404) {
            throw new \RuntimeException('Google Drive delete failed (HTTP ' . $res['status'] . ').');
        }
        return ['ok' => true];
    }
}

// ── 5. OneDrive Driver (Microsoft Graph) ─────────────────────────────────────

if (!function_exists('ccrm_backup_onedrive_endpoints')) {
    function ccrm_backup_onedrive_endpoints(): array {
        $override = $GLOBALS['ccrm_backup_test_endpoints']['onedrive'] ?? [];
        return [
            'login' => rtrim((string)($override['login'] ?? 'https://login.microsoftonline.com'), '/'),
            'graph' => rtrim((string)($override['graph'] ?? 'https://graph.microsoft.com/v1.0'), '/'),
        ];
    }
}

if (!function_exists('ccrm_backup_onedrive_app')) {
    function ccrm_backup_onedrive_app(array $cfg, ?\PDO $pdo = null): array {
        if (!empty($cfg['useM365EmailApp']) && $pdo !== null) {
            $gc = __DIR__ . '/graph_client.php';
            if (is_file($gc)) {
                require_once $gc;
                if (function_exists('ccrm_graph_app_config')) {
                    $app = ccrm_graph_app_config($pdo);
                    if ($app && !empty($app['clientId']) && !empty($app['clientSecret'])) {
                        return [
                            'clientId'     => (string)$app['clientId'],
                            'tenantId'     => (string)($app['tenant'] ?? 'common'),
                            'clientSecret' => (string)$app['clientSecret'],
                        ];
                    }
                }
            }
        }
        $clientId = trim((string)($cfg['clientId'] ?? ''));
        $tenantId = trim((string)($cfg['tenantId'] ?? 'common'));
        if ($tenantId === '') {
            $tenantId = 'common';
        }
        $clientSecret = (string)($cfg['clientSecret'] ?? '');
        if ($clientId === '' || $clientSecret === '') {
            throw new \RuntimeException('OneDrive app credentials (clientId + clientSecret) are missing.');
        }
        return ['clientId' => $clientId, 'tenantId' => $tenantId, 'clientSecret' => $clientSecret];
    }
}

if (!function_exists('ccrm_backup_onedrive_access_token')) {
    function ccrm_backup_onedrive_access_token(array $cfg, ?\PDO $pdo = null): string {
        $app = ccrm_backup_onedrive_app($cfg, $pdo);
        $refreshToken = (string)($cfg['refreshToken'] ?? '');
        if ($refreshToken === '') {
            throw new \RuntimeException('OneDrive is not connected. Sign in with Microsoft first.');
        }
        $ep = ccrm_backup_onedrive_endpoints();
        $tokenUrl = $ep['login'] . '/' . rawurlencode($app['tenantId']) . '/oauth2/v2.0/token';
        $body = http_build_query([
            'grant_type'    => 'refresh_token',
            'client_id'     => $app['clientId'],
            'client_secret' => $app['clientSecret'],
            'refresh_token' => $refreshToken,
            'scope'         => 'offline_access Files.ReadWrite.AppFolder User.Read',
        ], '', '&', PHP_QUERY_RFC3986);
        $res = ccrm_backup_curl_exec_request('POST', $tokenUrl, [
            'Content-Type: application/x-www-form-urlencoded',
            'Accept: application/json',
        ], $body, ['timeout' => 30]);
        $data = json_decode($res['body'], true);
        if ($res['status'] !== 200 || !is_array($data) || empty($data['access_token'])) {
            throw new \RuntimeException('OneDrive token refresh failed (HTTP ' . $res['status'] . '). Reconnect OneDrive.');
        }
        return (string)$data['access_token'];
    }
}

if (!function_exists('ccrm_backup_driver_onedrive_test')) {
    function ccrm_backup_driver_onedrive_test(array $cfg, ?\PDO $pdo = null): array {
        $t0 = microtime(true);
        $ep = ccrm_backup_onedrive_endpoints();
        $token = ccrm_backup_onedrive_access_token($cfg, $pdo);
        $res = ccrm_backup_curl_exec_request('GET', $ep['graph'] . '/me/drive/special/approot', [
            'Authorization: Bearer ' . $token,
            'Accept: application/json',
        ], null, ['timeout' => 25]);
        if ($res['status'] !== 200) {
            throw new \RuntimeException('OneDrive approot check failed (HTTP ' . $res['status'] . ').');
        }
        return [
            'ok'        => true,
            'latencyMs' => (int)round((microtime(true) - $t0) * 1000),
            'message'   => 'OneDrive AppFolder is reachable.',
        ];
    }
}

if (!function_exists('ccrm_backup_driver_onedrive_upload')) {
    function ccrm_backup_driver_onedrive_upload(array $cfg, string $localPath, string $remoteName, ?\PDO $pdo = null): array {
        if (!is_file($localPath)) {
            throw new \RuntimeException('Local file does not exist: ' . $localPath);
        }
        $ep = ccrm_backup_onedrive_endpoints();
        $token = ccrm_backup_onedrive_access_token($cfg, $pdo);
        $rel = ccrm_backup_normalize_rel_path($remoteName, false);
        $encoded = ccrm_backup_encode_path_segments($rel);
        $size = (int)filesize($localPath);

        if ($size === 0) {
            $url = $ep['graph'] . '/me/drive/special/approot:/' . $encoded . ':/content';
            $res = ccrm_backup_curl_exec_request('PUT', $url, [
                'Authorization: Bearer ' . $token,
                'Content-Type: application/octet-stream',
            ], '', ['timeout' => 60]);
            if ($res['status'] < 200 || $res['status'] >= 300) {
                throw new \RuntimeException('OneDrive empty upload failed (HTTP ' . $res['status'] . ').');
            }
            return ['ok' => true, 'remoteRef' => 'onedrive://approot/' . $rel, 'bytes' => 0];
        }

        $sessionUrl = $ep['graph'] . '/me/drive/special/approot:/' . $encoded . ':/createUploadSession';
        $initRes = ccrm_backup_curl_exec_request('POST', $sessionUrl, [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/json',
            'Accept: application/json',
        ], (string)json_encode(['item' => ['@microsoft.graph.conflictBehavior' => 'replace']]), ['timeout' => 30]);
        $initData = json_decode($initRes['body'], true);
        if ($initRes['status'] < 200 || $initRes['status'] >= 300 || empty($initData['uploadUrl'])) {
            throw new \RuntimeException('OneDrive createUploadSession failed (HTTP ' . $initRes['status'] . ').');
        }
        $uploadUrl = (string)$initData['uploadUrl'];
        $chunkSize = 5 * 1024 * 1024; // 5 MiB (multiple of 320 KiB)
        $offset = 0;
        while ($offset < $size) {
            $len = min($chunkSize, $size - $offset);
            $end = $offset + $len - 1;
            $putRes = ccrm_backup_curl_exec_request('PUT', $uploadUrl, [
                'Content-Type: application/octet-stream',
                'Content-Range: bytes ' . $offset . '-' . $end . '/' . $size,
            ], null, [
                'inFile'   => $localPath,
                'inOffset' => $offset,
                'inSize'   => $len,
                'timeout'  => 300,
            ]);
            if ($putRes['status'] < 200 || $putRes['status'] >= 300) {
                throw new \RuntimeException('OneDrive chunk upload failed at byte ' . $offset . ' (HTTP ' . $putRes['status'] . ').');
            }
            $offset += $len;
        }
        return ['ok' => true, 'remoteRef' => 'onedrive://approot/' . $rel, 'bytes' => $size];
    }
}

if (!function_exists('ccrm_backup_driver_onedrive_list')) {
    function ccrm_backup_driver_onedrive_list(array $cfg, string $prefix = '', ?\PDO $pdo = null): array {
        $ep = ccrm_backup_onedrive_endpoints();
        $token = ccrm_backup_onedrive_access_token($cfg, $pdo);
        $sub = ccrm_backup_normalize_rel_path($prefix, true);
        $url = $sub !== ''
            ? $ep['graph'] . '/me/drive/special/approot:/' . ccrm_backup_encode_path_segments($sub) . ':/children?$select=name,file'
            : $ep['graph'] . '/me/drive/special/approot/children?$select=name,file';
        $out = [];
        for ($i = 0; $i < 20 && $url !== ''; $i++) {
            $res = ccrm_backup_curl_exec_request('GET', $url, ['Authorization: Bearer ' . $token, 'Accept: application/json'], null, ['timeout' => 60]);
            if ($res['status'] === 404) {
                return [];
            }
            if ($res['status'] !== 200) {
                throw new \RuntimeException('OneDrive list failed (HTTP ' . $res['status'] . ').');
            }
            $data = json_decode($res['body'], true);
            foreach (($data['value'] ?? []) as $item) {
                if (isset($item['file']) && !empty($item['name'])) {
                    $out[] = (string)$item['name'];
                }
            }
            $url = (string)($data['@odata.nextLink'] ?? '');
        }
        return $out;
    }
}

if (!function_exists('ccrm_backup_driver_onedrive_delete')) {
    function ccrm_backup_driver_onedrive_delete(array $cfg, string $remoteName, ?\PDO $pdo = null): array {
        $ep = ccrm_backup_onedrive_endpoints();
        $token = ccrm_backup_onedrive_access_token($cfg, $pdo);
        $rel = ccrm_backup_normalize_rel_path($remoteName, false);
        $url = $ep['graph'] . '/me/drive/special/approot:/' . ccrm_backup_encode_path_segments($rel);
        $res = ccrm_backup_curl_exec_request('DELETE', $url, ['Authorization: Bearer ' . $token], null, ['timeout' => 60]);
        if ($res['status'] >= 400 && $res['status'] !== 404) {
            throw new \RuntimeException('OneDrive delete failed (HTTP ' . $res['status'] . ').');
        }
        return ['ok' => true];
    }
}

// ── 6. Dropbox API v2 Driver ─────────────────────────────────────────────────

if (!function_exists('ccrm_backup_dropbox_endpoints')) {
    function ccrm_backup_dropbox_endpoints(): array {
        $override = $GLOBALS['ccrm_backup_test_endpoints']['dropbox'] ?? [];
        return [
            'api'     => rtrim((string)($override['api'] ?? 'https://api.dropboxapi.com'), '/'),
            'content' => rtrim((string)($override['content'] ?? 'https://content.dropboxapi.com'), '/'),
        ];
    }
}

if (!function_exists('ccrm_backup_dropbox_access_token')) {
    function ccrm_backup_dropbox_access_token(array $cfg): string {
        $appKey = trim((string)($cfg['appKey'] ?? ($cfg['clientId'] ?? '')));
        $appSecret = (string)($cfg['appSecret'] ?? ($cfg['clientSecret'] ?? ''));
        $refreshToken = (string)($cfg['refreshToken'] ?? '');
        if ($appKey === '' || $appSecret === '' || $refreshToken === '') {
            throw new \RuntimeException('Dropbox requires appKey, appSecret, and a connected refreshToken.');
        }
        $ep = ccrm_backup_dropbox_endpoints();
        $body = http_build_query([
            'grant_type'    => 'refresh_token',
            'refresh_token' => $refreshToken,
            'client_id'     => $appKey,
            'client_secret' => $appSecret,
        ], '', '&', PHP_QUERY_RFC3986);
        $res = ccrm_backup_curl_exec_request('POST', $ep['api'] . '/oauth2/token', [
            'Content-Type: application/x-www-form-urlencoded',
            'Accept: application/json',
        ], $body, ['timeout' => 30]);
        $data = json_decode($res['body'], true);
        if ($res['status'] !== 200 || !is_array($data) || empty($data['access_token'])) {
            throw new \RuntimeException('Dropbox token refresh failed (HTTP ' . $res['status'] . '). Reconnect Dropbox.');
        }
        return (string)$data['access_token'];
    }
}

if (!function_exists('ccrm_backup_dropbox_path')) {
    function ccrm_backup_dropbox_path(array $cfg, string $remoteName = ''): string {
        $base = ccrm_backup_normalize_rel_path((string)($cfg['remotePath'] ?? 'Apps/Koperniq Backup'), true);
        if ($base === '') {
            $base = 'Apps/Koperniq Backup';
        }
        $rel = ccrm_backup_normalize_rel_path($remoteName, true);
        return '/' . trim($base . ($rel !== '' ? '/' . $rel : ''), '/');
    }
}

if (!function_exists('ccrm_backup_driver_dropbox_test')) {
    function ccrm_backup_driver_dropbox_test(array $cfg): array {
        $t0 = microtime(true);
        $ep = ccrm_backup_dropbox_endpoints();
        $token = ccrm_backup_dropbox_access_token($cfg);
        $res = ccrm_backup_curl_exec_request('POST', $ep['api'] . '/2/users/get_current_account', [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/json',
        ], 'null', ['timeout' => 25]);
        if ($res['status'] !== 200) {
            throw new \RuntimeException('Dropbox test failed (HTTP ' . $res['status'] . ').');
        }
        $data = json_decode($res['body'], true);
        return [
            'ok'        => true,
            'latencyMs' => (int)round((microtime(true) - $t0) * 1000),
            'message'   => 'Dropbox connected (' . ($data['email'] ?? 'account') . ').',
        ];
    }
}

if (!function_exists('ccrm_backup_driver_dropbox_upload')) {
    function ccrm_backup_driver_dropbox_upload(array $cfg, string $localPath, string $remoteName): array {
        if (!is_file($localPath)) {
            throw new \RuntimeException('Local file does not exist: ' . $localPath);
        }
        $ep = ccrm_backup_dropbox_endpoints();
        $token = ccrm_backup_dropbox_access_token($cfg);
        $dbxPath = ccrm_backup_dropbox_path($cfg, $remoteName);
        $size = (int)filesize($localPath);
        $chunkSize = 5 * 1024 * 1024;

        $firstLen = min($chunkSize, $size);
        $startRes = ccrm_backup_curl_exec_request('POST', $ep['content'] . '/2/files/upload_session/start', [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/octet-stream',
            'Dropbox-API-Arg: ' . json_encode(['close' => false]),
        ], $firstLen === 0 ? '' : null, $firstLen > 0 ? [
            'inFile'   => $localPath,
            'inOffset' => 0,
            'inSize'   => $firstLen,
            'timeout'  => 300,
        ] : ['timeout' => 60]);
        $startData = json_decode($startRes['body'], true);
        if ($startRes['status'] !== 200 || empty($startData['session_id'])) {
            throw new \RuntimeException('Dropbox upload_session/start failed (HTTP ' . $startRes['status'] . ').');
        }
        $sessionId = (string)$startData['session_id'];
        $offset = $firstLen;

        while ($offset < $size) {
            $len = min($chunkSize, $size - $offset);
            $appendRes = ccrm_backup_curl_exec_request('POST', $ep['content'] . '/2/files/upload_session/append_v2', [
                'Authorization: Bearer ' . $token,
                'Content-Type: application/octet-stream',
                'Dropbox-API-Arg: ' . json_encode([
                    'cursor' => ['session_id' => $sessionId, 'offset' => $offset],
                    'close'  => false,
                ]),
            ], null, [
                'inFile'   => $localPath,
                'inOffset' => $offset,
                'inSize'   => $len,
                'timeout'  => 300,
            ]);
            if ($appendRes['status'] !== 200) {
                throw new \RuntimeException('Dropbox upload_session/append_v2 failed (HTTP ' . $appendRes['status'] . ').');
            }
            $offset += $len;
        }

        $finishRes = ccrm_backup_curl_exec_request('POST', $ep['content'] . '/2/files/upload_session/finish', [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/octet-stream',
            'Dropbox-API-Arg: ' . json_encode([
                'cursor' => ['session_id' => $sessionId, 'offset' => $offset],
                'commit' => ['path' => $dbxPath, 'mode' => 'overwrite', 'autorename' => false, 'mute' => true],
            ]),
        ], '', ['timeout' => 60]);
        if ($finishRes['status'] !== 200) {
            throw new \RuntimeException('Dropbox upload_session/finish failed (HTTP ' . $finishRes['status'] . ').');
        }
        return ['ok' => true, 'remoteRef' => 'dropbox:' . $dbxPath, 'bytes' => $size];
    }
}

if (!function_exists('ccrm_backup_driver_dropbox_list')) {
    function ccrm_backup_driver_dropbox_list(array $cfg, string $prefix = ''): array {
        $ep = ccrm_backup_dropbox_endpoints();
        $token = ccrm_backup_dropbox_access_token($cfg);
        $folder = ccrm_backup_dropbox_path($cfg, $prefix);
        $out = [];
        $res = ccrm_backup_curl_exec_request('POST', $ep['api'] . '/2/files/list_folder', [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/json',
        ], (string)json_encode(['path' => $folder, 'recursive' => false]), ['timeout' => 60]);
        if ($res['status'] === 409) {
            return [];
        }
        if ($res['status'] !== 200) {
            throw new \RuntimeException('Dropbox list_folder failed (HTTP ' . $res['status'] . ').');
        }
        $data = json_decode($res['body'], true);
        for ($i = 0; $i < 20; $i++) {
            foreach (($data['entries'] ?? []) as $entry) {
                if (($entry['.tag'] ?? '') === 'file' && !empty($entry['name'])) {
                    $out[] = (string)$entry['name'];
                }
            }
            if (empty($data['has_more']) || empty($data['cursor'])) {
                break;
            }
            $contRes = ccrm_backup_curl_exec_request('POST', $ep['api'] . '/2/files/list_folder/continue', [
                'Authorization: Bearer ' . $token,
                'Content-Type: application/json',
            ], (string)json_encode(['cursor' => $data['cursor']]), ['timeout' => 60]);
            if ($contRes['status'] !== 200) {
                break;
            }
            $data = json_decode($contRes['body'], true);
        }
        return $out;
    }
}

if (!function_exists('ccrm_backup_driver_dropbox_delete')) {
    function ccrm_backup_driver_dropbox_delete(array $cfg, string $remoteName): array {
        $ep = ccrm_backup_dropbox_endpoints();
        $token = ccrm_backup_dropbox_access_token($cfg);
        $dbxPath = ccrm_backup_dropbox_path($cfg, $remoteName);
        $res = ccrm_backup_curl_exec_request('POST', $ep['api'] . '/2/files/delete_v2', [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/json',
        ], (string)json_encode(['path' => $dbxPath]), ['timeout' => 60]);
        if ($res['status'] >= 400 && $res['status'] !== 409) {
            throw new \RuntimeException('Dropbox delete_v2 failed (HTTP ' . $res['status'] . ').');
        }
        return ['ok' => true];
    }
}

// ── 7. Local Directory Driver (outside docroot, atomic rename) ───────────────

if (!function_exists('ccrm_backup_resolve_path_with_ancestor')) {
    /** Resolve symlinks along the deepest existing ancestor to validate non-existent target paths. */
    function ccrm_backup_resolve_path_with_ancestor(string $path): string {
        $real = realpath($path);
        if ($real !== false) {
            return rtrim(str_replace('\\', '/', $real), '/');
        }
        $norm = str_replace('\\', '/', $path);
        $suffix = [];
        $cur = rtrim($norm, '/');
        while ($cur !== '' && $cur !== '/' && !file_exists($cur)) {
            $base = basename($cur);
            if ($base === '..') {
                array_shift($suffix);
            } elseif ($base !== '.' && $base !== '') {
                array_unshift($suffix, $base);
            }
            $parent = dirname($cur);
            if ($parent === $cur) {
                break;
            }
            $cur = $parent;
        }
        $baseReal = $cur !== '' ? realpath($cur) : false;
        $resolved = $baseReal !== false ? rtrim(str_replace('\\', '/', $baseReal), '/') : rtrim($cur, '/');
        return $suffix ? ($resolved . '/' . implode('/', $suffix)) : $resolved;
    }
}

if (!function_exists('ccrm_backup_local_validate_dir')) {
    function ccrm_backup_local_validate_dir(array $cfg): string {
        $raw = trim((string)($cfg['localPath'] ?? ($cfg['path'] ?? '')));
        if ($raw === '') {
            $raw = (getenv('HOME') ?: sys_get_temp_dir()) . '/db_backups/sqlite';
        }
        if (strpos($raw, "\0") !== false) {
            throw new \RuntimeException('Local backup path contains invalid characters.');
        }
        $docroot = ccrm_backup_resolve_path_with_ancestor(ccrm_backup_docroot_dir());
        $target = ccrm_backup_resolve_path_with_ancestor($raw);
        if ($target === $docroot || str_starts_with($target . '/', $docroot . '/')) {
            throw new \RuntimeException('Refusing to store backups inside the web docroot (' . $docroot . '). Choose a directory outside the web root.');
        }
        return $target;
    }
}

if (!function_exists('ccrm_backup_driver_local_test')) {
    function ccrm_backup_driver_local_test(array $cfg): array {
        $t0 = microtime(true);
        $dir = ccrm_backup_local_validate_dir($cfg);
        if (!is_dir($dir) && !@mkdir($dir, 0750, true) && !is_dir($dir)) {
            throw new \RuntimeException('Cannot create local backup directory: ' . $dir);
        }
        $probe = $dir . '/.ccrm_probe_' . bin2hex(random_bytes(4));
        if (@file_put_contents($probe, 'ok') === false) {
            throw new \RuntimeException('Local backup directory is not writable: ' . $dir);
        }
        @unlink($probe);
        return [
            'ok'        => true,
            'latencyMs' => (int)round((microtime(true) - $t0) * 1000),
            'message'   => 'Local directory is writable and outside the web docroot.',
        ];
    }
}

if (!function_exists('ccrm_backup_driver_local_upload')) {
    function ccrm_backup_driver_local_upload(array $cfg, string $localPath, string $remoteName): array {
        if (!is_file($localPath)) {
            throw new \RuntimeException('Local source file does not exist: ' . $localPath);
        }
        $baseDir = ccrm_backup_local_validate_dir($cfg);
        $rel = ccrm_backup_normalize_rel_path($remoteName, false);
        $destPath = $baseDir . '/' . $rel;
        $destDir = dirname($destPath);
        if (!is_dir($destDir) && !@mkdir($destDir, 0750, true) && !is_dir($destDir)) {
            throw new \RuntimeException('Failed to create local backup subdirectory.');
        }
        $resolvedDestDir = realpath($destDir);
        if ($resolvedDestDir === false || (!str_starts_with(rtrim($resolvedDestDir, '/') . '/', rtrim($baseDir, '/') . '/'))) {
            throw new \RuntimeException('Resolved destination escapes configured local backup directory.');
        }
        $tmpPart = $destPath . '.part.' . bin2hex(random_bytes(4));
        $in = @fopen($localPath, 'rb');
        $out = @fopen($tmpPart, 'wb');
        if ($in === false || $out === false) {
            if (is_resource($in)) fclose($in);
            if (is_resource($out)) fclose($out);
            @unlink($tmpPart);
            throw new \RuntimeException('Failed to open local backup file handles.');
        }
        try {
            $bytes = stream_copy_to_stream($in, $out);
            if ($bytes === false) {
                throw new \RuntimeException('Failed to copy backup file.');
            }
            fflush($out);
        } catch (\Throwable $e) {
            fclose($in);
            fclose($out);
            @unlink($tmpPart);
            throw $e;
        }
        fclose($in);
        fclose($out);
        @chmod($tmpPart, 0640);
        if (!@rename($tmpPart, $destPath)) {
            @unlink($tmpPart);
            throw new \RuntimeException('Atomic rename failed for local backup.');
        }
        return ['ok' => true, 'remoteRef' => $destPath, 'bytes' => (int)$bytes];
    }
}

if (!function_exists('ccrm_backup_driver_local_list')) {
    function ccrm_backup_driver_local_list(array $cfg, string $prefix = ''): array {
        $baseDir = ccrm_backup_local_validate_dir($cfg);
        $sub = ccrm_backup_normalize_rel_path($prefix, true);
        $dir = $sub !== '' ? ($baseDir . '/' . $sub) : $baseDir;
        if (!is_dir($dir)) {
            return [];
        }
        $out = [];
        foreach (scandir($dir) ?: [] as $entry) {
            if ($entry === '.' || $entry === '..' || str_ends_with($entry, '.part')) {
                continue;
            }
            $full = $dir . '/' . $entry;
            if (is_file($full) && !is_link($full)) {
                $out[] = $entry;
            }
        }
        return $out;
    }
}

if (!function_exists('ccrm_backup_driver_local_delete')) {
    function ccrm_backup_driver_local_delete(array $cfg, string $remoteName): array {
        $baseDir = ccrm_backup_local_validate_dir($cfg);
        $rel = ccrm_backup_normalize_rel_path($remoteName, false);
        $full = $baseDir . '/' . $rel;
        if (!file_exists($full) && !is_link($full)) {
            return ['ok' => true];
        }
        $real = realpath($full);
        if ($real === false || !str_starts_with(rtrim($real, '/') . '/', rtrim($baseDir, '/') . '/')) {
            throw new \RuntimeException('Refusing to delete path outside local backup directory.');
        }
        @unlink($real);
        return ['ok' => true];
    }
}

// ── 8. Passive Pull-Token Driver ─────────────────────────────────────────────

if (!function_exists('ccrm_backup_driver_pull_token_test')) {
    function ccrm_backup_driver_pull_token_test(array $cfg): array {
        $t0 = microtime(true);
        if (empty($cfg['pullTokenHash'])) {
            return [
                'ok'        => false,
                'latencyMs' => (int)round((microtime(true) - $t0) * 1000),
                'message'   => 'No pull token has been generated yet. Save or rotate the token first.',
            ];
        }
        $allowed = trim((string)($cfg['allowedIps'] ?? ''));
        if ($allowed !== '') {
            $intLib = __DIR__ . '/integration_lib.php';
            if (is_file($intLib)) {
                require_once $intLib;
            }
            foreach (preg_split('/[\s,;]+/', $allowed) ?: [] as $entry) {
                $entry = trim($entry);
                if ($entry === '') {
                    continue;
                }
                if (function_exists('ccrm_int_valid_ip_range') && !ccrm_int_valid_ip_range($entry)) {
                    throw new \RuntimeException('Invalid IP/CIDR entry in allowedIps: ' . $entry);
                }
            }
        }
        return [
            'ok'        => true,
            'latencyMs' => (int)round((microtime(true) - $t0) * 1000),
            'message'   => 'Pull token is active and ready for external polling.',
        ];
    }
}

// ── Unified Dispatchers ──────────────────────────────────────────────────────

if (!function_exists('ccrm_backup_inject_ssrf_policy')) {
    function ccrm_backup_inject_ssrf_policy(array $cfg, ?\PDO $pdo): array {
        if ($pdo !== null && !array_key_exists('ssrf_block_private', $cfg)) {
            $cfg['ssrf_block_private'] = ccrm_ssrf_should_block_private($pdo) ? 1 : 0;
        }
        return $cfg;
    }
}

if (!function_exists('ccrm_backup_driver_test')) {
    function ccrm_backup_driver_test(array $dest, ?\PDO $pdo = null): array {
        $driver = strtolower(trim((string)($dest['driver'] ?? '')));
        $cfg = ccrm_backup_inject_ssrf_policy(ccrm_backup_decode_dest_config($dest, true), $pdo);
        switch ($driver) {
            case 'webdav':     return ccrm_backup_driver_webdav_test($cfg);
            case 'sftp':       return ccrm_backup_driver_sftp_test($cfg);
            case 's3':         return ccrm_backup_driver_s3_test($cfg);
            case 'gdrive':     return ccrm_backup_driver_gdrive_test($cfg);
            case 'onedrive':   return ccrm_backup_driver_onedrive_test($cfg, $pdo);
            case 'dropbox':    return ccrm_backup_driver_dropbox_test($cfg);
            case 'local':      return ccrm_backup_driver_local_test($cfg);
            case 'pull_token': return ccrm_backup_driver_pull_token_test($cfg);
            default:
                throw new \RuntimeException('Unsupported backup driver: ' . $driver);
        }
    }
}

if (!function_exists('ccrm_backup_driver_upload')) {
    function ccrm_backup_driver_upload(array $dest, string $localPath, string $remoteName, ?\PDO $pdo = null): array {
        $driver = strtolower(trim((string)($dest['driver'] ?? '')));
        $cfg = ccrm_backup_inject_ssrf_policy(ccrm_backup_decode_dest_config($dest, true), $pdo);
        switch ($driver) {
            case 'webdav':     return ccrm_backup_driver_webdav_upload($cfg, $localPath, $remoteName);
            case 'sftp':       return ccrm_backup_driver_sftp_upload($cfg, $localPath, $remoteName);
            case 's3':         return ccrm_backup_driver_s3_upload($cfg, $localPath, $remoteName);
            case 'gdrive':     return ccrm_backup_driver_gdrive_upload($cfg, $localPath, $remoteName);
            case 'onedrive':   return ccrm_backup_driver_onedrive_upload($cfg, $localPath, $remoteName, $pdo);
            case 'dropbox':    return ccrm_backup_driver_dropbox_upload($cfg, $localPath, $remoteName);
            case 'local':      return ccrm_backup_driver_local_upload($cfg, $localPath, $remoteName);
            case 'pull_token': return ['ok' => true, 'remoteRef' => 'pull_token', 'bytes' => 0, 'skipped' => true];
            default:
                throw new \RuntimeException('Unsupported backup driver: ' . $driver);
        }
    }
}

if (!function_exists('ccrm_backup_driver_list')) {
    function ccrm_backup_driver_list(array $dest, string $prefix = '', ?\PDO $pdo = null): array {
        $driver = strtolower(trim((string)($dest['driver'] ?? '')));
        $cfg = ccrm_backup_inject_ssrf_policy(ccrm_backup_decode_dest_config($dest, true), $pdo);
        switch ($driver) {
            case 'webdav':     return ccrm_backup_driver_webdav_list($cfg, $prefix);
            case 'sftp':       return ccrm_backup_driver_sftp_list($cfg, $prefix);
            case 's3':         return ccrm_backup_driver_s3_list($cfg, $prefix);
            case 'gdrive':     return ccrm_backup_driver_gdrive_list($cfg, $prefix);
            case 'onedrive':   return ccrm_backup_driver_onedrive_list($cfg, $prefix, $pdo);
            case 'dropbox':    return ccrm_backup_driver_dropbox_list($cfg, $prefix);
            case 'local':      return ccrm_backup_driver_local_list($cfg, $prefix);
            case 'pull_token': return [];
            default:
                throw new \RuntimeException('Unsupported backup driver: ' . $driver);
        }
    }
}

if (!function_exists('ccrm_backup_driver_delete')) {
    /**
     * HARD SECURITY RULE: refuses unconditionally if retention_mode is 'append_only'.
     */
    function ccrm_backup_driver_delete(array $dest, string $remoteName, ?\PDO $pdo = null): array {
        $retentionMode = strtolower(trim((string)($dest['retention_mode'] ?? ($dest['retentionMode'] ?? 'append_only'))));
        if (!in_array($retentionMode, ['gfs', 'days'], true)) {
            throw new \RuntimeException('Refusing to delete remote backup: retention_mode is append_only (or unrecognized).');
        }
        $rel = ccrm_backup_normalize_rel_path($remoteName, false);
        if (str_starts_with(strtolower($rel), 'files/')) {
            throw new \RuntimeException('Refusing to delete attachment under files/ during snapshot retention.');
        }
        $driver = strtolower(trim((string)($dest['driver'] ?? '')));
        $cfg = ccrm_backup_inject_ssrf_policy(ccrm_backup_decode_dest_config($dest, true), $pdo);
        switch ($driver) {
            case 'webdav':     return ccrm_backup_driver_webdav_delete($cfg, $rel);
            case 'sftp':       return ccrm_backup_driver_sftp_delete($cfg, $rel);
            case 's3':         return ccrm_backup_driver_s3_delete($cfg, $rel);
            case 'gdrive':     return ccrm_backup_driver_gdrive_delete($cfg, $rel);
            case 'onedrive':   return ccrm_backup_driver_onedrive_delete($cfg, $rel, $pdo);
            case 'dropbox':    return ccrm_backup_driver_dropbox_delete($cfg, $rel);
            case 'local':      return ccrm_backup_driver_local_delete($cfg, $rel);
            case 'pull_token':
                throw new \RuntimeException('pull_token targets do not support remote deletion.');
            default:
                throw new \RuntimeException('Unsupported backup driver: ' . $driver);
        }
    }
}
