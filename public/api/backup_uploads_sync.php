<?php
/**
 * Incremental uploads/ sync engine for remote backup destinations.
 *
 * Security invariants:
 *   - HARD EXCLUDE any path segment starting with '.' (.marveen, .waai, .htaccess, .DS_Store, .part, ...).
 *   - HARD EXCLUDE any symlink whose realpath() escapes realpath($uploadsDir).
 *   - Encrypts each uploaded file to match destination encryption_mode (.seal, .enc, or plain).
 *   - Cleans up temporary encrypted files on every exit path.
 *   - Respects cron budgets (25 files / 50 MiB / 20 s) unless $opts['unlimited'] === true.
 */

require_once __DIR__ . '/backup_drivers.php';

if (!function_exists('ccrm_backup_is_safe_upload_rel_path')) {
    /**
     * Validate a relative path under uploads/.
     * Rejects empty paths, NUL bytes, '..', absolute paths, and any segment starting with '.'.
     */
    function ccrm_backup_is_safe_upload_rel_path(string $relPath): bool {
        if ($relPath === '' || strpos($relPath, "\0") !== false) {
            return false;
        }
        $norm = str_replace('\\', '/', $relPath);
        if ($norm[0] === '/' || preg_match('/^[A-Za-z]:/', $norm)) {
            return false;
        }
        $parts = explode('/', $norm);
        foreach ($parts as $seg) {
            if ($seg === '' || $seg[0] === '.' || $seg === '..') {
                return false;
            }
        }
        if (str_ends_with(strtolower($norm), '.part')) {
            return false;
        }
        return true;
    }
}

if (!function_exists('ccrm_backup_scan_uploads')) {
    /**
     * Recursively scan $uploadsDir for safe, non-dotfile regular files (including private/).
     *
     * @return array<int, array{relPath:string,absPath:string,size:int,mtime:int}>
     */
    function ccrm_backup_scan_uploads(string $uploadsDir): array {
        $realRoot = realpath($uploadsDir);
        if ($realRoot === false || !is_dir($realRoot)) {
            return [];
        }
        $realRoot = rtrim(str_replace('\\', '/', $realRoot), '/');
        $rootPrefix = $realRoot . '/';

        $out = [];
        $stack = [''];
        while ($stack) {
            $relDir = array_pop($stack);
            $absDir = $relDir === '' ? $realRoot : ($realRoot . '/' . $relDir);
            $entries = @scandir($absDir);
            if (!is_array($entries)) {
                continue;
            }
            foreach ($entries as $entry) {
                // Hard exclude '.', '..', and every dotfile/dotdir (.marveen, .waai, .htaccess, .DS_Store, ...)
                if ($entry === '' || $entry[0] === '.') {
                    continue;
                }
                $relPath = $relDir === '' ? $entry : ($relDir . '/' . $entry);
                $absPath = $absDir . '/' . $entry;

                // Resolve symlinks and verify containment inside realpath($uploadsDir).
                $realItem = realpath($absPath);
                if ($realItem === false) {
                    continue;
                }
                $realItemNorm = str_replace('\\', '/', $realItem);
                if (!str_starts_with($realItemNorm, $rootPrefix)) {
                    continue;
                }

                if (is_dir($realItem)) {
                    // Never follow symlinked directories outside root (already checked above).
                    if (is_link($absPath)) {
                        // Also skip directory symlinks to prevent cycles.
                        continue;
                    }
                    $stack[] = $relPath;
                    continue;
                }

                if (!is_file($realItem)) {
                    continue;
                }
                if (!ccrm_backup_is_safe_upload_rel_path($relPath)) {
                    continue;
                }
                $size = @filesize($realItem);
                $mtime = @filemtime($realItem);
                if ($size === false || $mtime === false) {
                    continue;
                }
                $out[] = [
                    'relPath' => $relPath,
                    'absPath' => $realItem,
                    'size'    => (int)$size,
                    'mtime'   => (int)$mtime,
                ];
            }
        }

        usort($out, static fn(array $a, array $b): int => strcmp($a['relPath'], $b['relPath']));
        return $out;
    }
}

if (!function_exists('ccrm_backup_encrypt_temp_file')) {
    /**
     * Encrypt $inPath according to destination encryption_mode.
     * Returns ['path' => string, 'ext' => string, 'isTemp' => bool, 'bytes' => int, 'sha256' => string].
     */
    function ccrm_backup_encrypt_temp_file(string $inPath, array $dest): array {
        $mode = strtolower(trim((string)($dest['encryption_mode'] ?? ($dest['encryptionMode'] ?? 'public_key'))));
        if ($mode === 'none') {
            return [
                'path'   => $inPath,
                'ext'    => '',
                'isTemp' => false,
                'bytes'  => (int)filesize($inPath),
                'sha256' => (string)hash_file('sha256', $inPath),
            ];
        }

        $cryptoLib = ccrm_backup_scripts_dir() . '/backup_crypto_lib.php';
        if (!function_exists('ccrm_backup_encrypt_file')) {
            if (!is_file($cryptoLib)) {
                throw new \RuntimeException('Encryption library not found: backup_crypto_lib.php');
            }
            require_once $cryptoLib;
        }

        $cfg = ccrm_backup_decode_dest_config($dest, true);
        $cryptoOpts = [];
        $ext = '';
        if ($mode === 'public_key') {
            $pub = trim((string)($cfg['publicKeySpkiB64'] ?? ''));
            if ($pub === '') {
                throw new \RuntimeException('Destination uses public_key encryption, but publicKeySpkiB64 is empty.');
            }
            $cryptoOpts['publicKeySpkiB64'] = $pub;
            $ext = '.seal';
        } elseif ($mode === 'passphrase') {
            $pass = (string)($cfg['passphrase'] ?? '');
            if ($pass === '') {
                throw new \RuntimeException('Destination uses passphrase encryption, but passphrase is empty.');
            }
            $cryptoOpts['passphrase'] = $pass;
            $ext = '.enc';
        } else {
            throw new \RuntimeException('Unknown encryption_mode: ' . $mode);
        }

        $tmpOut = tempnam(sys_get_temp_dir(), 'ccrm_bkp_enc_');
        if ($tmpOut === false) {
            throw new \RuntimeException('Failed to create temporary file for encryption.');
        }
        $encTarget = $tmpOut . $ext;
        @unlink($tmpOut);

        try {
            $res = ccrm_backup_encrypt_file($inPath, $encTarget, $mode, $cryptoOpts);
        } catch (\Throwable $e) {
            @unlink($encTarget);
            throw $e;
        }

        return [
            'path'   => (string)($res['path'] ?? $encTarget),
            'ext'    => (string)($res['ext'] ?? $ext),
            'isTemp' => true,
            'bytes'  => (int)($res['bytes'] ?? filesize($encTarget)),
            'sha256' => (string)($res['sha256'] ?? hash_file('sha256', $encTarget)),
        ];
    }
}

if (!function_exists('ccrm_backup_sync_uploads')) {
    /**
     * Incrementally sync uploads/ to a single backup destination.
     *
     * @param array{uploadsDir?:string,unlimited?:bool,maxFiles?:int,maxBytes?:int,maxSeconds?:int} $opts
     * @return array{synced:int,bytes:int,skipped:int,remaining:int,errors:string[]}
     */
    function ccrm_backup_sync_uploads(\PDO $pdo, array $dest, array $opts = []): array {
        $result = ['synced' => 0, 'bytes' => 0, 'skipped' => 0, 'remaining' => 0, 'errors' => []];
        $driver = strtolower(trim((string)($dest['driver'] ?? '')));
        if ($driver === 'pull_token') {
            return $result;
        }
        $destId = (string)($dest['id'] ?? '');
        if ($destId === '') {
            $result['errors'][] = 'Missing destination id.';
            return $result;
        }

        $uploadsDir = (string)($opts['uploadsDir'] ?? ccrm_backup_uploads_dir());
        $files = ccrm_backup_scan_uploads($uploadsDir);
        if (!$files) {
            return $result;
        }

        // Load previously synced metadata for this destination.
        $known = [];
        try {
            $stmt = $pdo->prepare(
                "SELECT `rel_path`, `size_bytes`, `mtime`, `sha256` FROM `backup_synced_files` WHERE `destination_id` = ?"
            );
            $stmt->execute([$destId]);
            while ($row = $stmt->fetch(\PDO::FETCH_ASSOC)) {
                $known[(string)$row['rel_path']] = [
                    'size'   => (int)$row['size_bytes'],
                    'mtime'  => (int)$row['mtime'],
                    'sha256' => (string)$row['sha256'],
                ];
            }
        } catch (\Throwable $e) {
            $result['errors'][] = 'Failed to read backup_synced_files: ' . $e->getMessage();
            return $result;
        }

        $toSync = [];
        foreach ($files as $f) {
            $prev = $known[$f['relPath']] ?? null;
            if ($prev !== null && $prev['size'] === $f['size'] && $prev['mtime'] === $f['mtime']) {
                $result['skipped']++;
                continue;
            }
            $toSync[] = $f;
        }
        if (!$toSync) {
            return $result;
        }

        $unlimited = !empty($opts['unlimited']);
        $maxFiles = $unlimited ? PHP_INT_MAX : (int)($opts['maxFiles'] ?? 25);
        $maxBytes = $unlimited ? PHP_INT_MAX : (int)($opts['maxBytes'] ?? (50 * 1024 * 1024));
        $maxSeconds = $unlimited ? PHP_INT_MAX : (int)($opts['maxSeconds'] ?? 20);
        $started = microtime(true);

        $upsertStmt = $pdo->prepare(
            "INSERT INTO `backup_synced_files` (`destination_id`, `rel_path`, `size_bytes`, `mtime`, `sha256`, `remote_ref`, `synced_at`)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               `size_bytes` = VALUES(`size_bytes`),
               `mtime` = VALUES(`mtime`),
               `sha256` = VALUES(`sha256`),
               `remote_ref` = VALUES(`remote_ref`),
               `synced_at` = VALUES(`synced_at`)"
        );

        $processed = 0;
        $totalPending = count($toSync);
        foreach ($toSync as $f) {
            if (!$unlimited) {
                if ($processed >= $maxFiles) {
                    break;
                }
                if ($result['bytes'] > 0 && ($result['bytes'] + $f['size']) > $maxBytes) {
                    break;
                }
                if ((microtime(true) - $started) >= $maxSeconds) {
                    break;
                }
            }
            $enc = null;
            try {
                $enc = ccrm_backup_encrypt_temp_file($f['absPath'], $dest);
                $remoteName = 'files/' . $f['relPath'] . $enc['ext'];
                $up = ccrm_backup_driver_upload($dest, $enc['path'], $remoteName, $pdo);
                $plainSha = (string)hash_file('sha256', $f['absPath']);
                $upsertStmt->execute([
                    $destId,
                    $f['relPath'],
                    $f['size'],
                    $f['mtime'],
                    $plainSha,
                    (string)($up['remoteRef'] ?? $remoteName),
                    gmdate('Y-m-d H:i:s'),
                ]);
                $result['synced']++;
                $result['bytes'] += (int)($enc['bytes'] ?? $f['size']);
            } catch (\Throwable $e) {
                $result['errors'][] = $f['relPath'] . ': ' . $e->getMessage();
            } finally {
                if (is_array($enc) && !empty($enc['isTemp']) && !empty($enc['path']) && is_file($enc['path'])) {
                    @unlink($enc['path']);
                }
            }
            $processed++;
        }

        $result['remaining'] = max(0, $totalPending - $processed);
        return $result;
    }
}
