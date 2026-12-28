<?php
/**
 * Streaming envelope encryption/decryption for Koperniq backups.
 * No side effects on include: functions only.
 *
 * Binary formats (must match WebCrypto JS in backup_decryptor_html.php byte-for-byte):
 *
 * 1) KPRNQSEAL1 (public_key, .seal):
 *    "KPRNQSEAL1" (10B) + chunkSize (uint32_be) + ephSpkiLen (uint16_be)
 *    + ephSpkiDer (ephSpkiLen B) + hkdfSalt (16B)
 *    ECDH Z = derive(peerPub, ephPriv, 32) left-padded to 32B
 *    Key = HKDF-SHA256(ikm=Z, length=32, info="koperniq-backup-seal-v1", salt=hkdfSalt)
 *
 * 2) KPRNQENC1\x00 (passphrase, .enc):
 *    "KPRNQENC1\x00" (10B) + chunkSize (uint32_be) + iterations (uint32_be) + salt (16B)
 *    Key = PBKDF2-HMAC-SHA256(passphrase, salt, iterations, 32, raw=true)
 *
 * Chunk layout (i = 0, 1, ...; at least 1 chunk even for 0-byte input):
 *    iv (12B) + isFinal (1B: 0|1) + ptLen (uint32_be) + ct (ptLen B) + tag (16B)
 *    AAD = magic (10B) + uint32_be(i) + uint8(isFinal)  (15B total)
 *    Cipher = AES-256-GCM
 */

if (!defined('CCRM_BACKUP_SEAL_MAGIC')) {
    define('CCRM_BACKUP_SEAL_MAGIC', 'KPRNQSEAL1');
    define('CCRM_BACKUP_ENC_MAGIC', "KPRNQENC1\x00");
    define('CCRM_BACKUP_CHUNK_SIZE', 1048576);
    define('CCRM_BACKUP_PBKDF2_ITER', 210000);
    define('CCRM_BACKUP_HKDF_INFO', 'koperniq-backup-seal-v1');
    define('CCRM_BACKUP_MAX_CHUNK_SIZE', 16777216);
}

if (!function_exists('ccrm_backup_der_to_spki_pem')) {
    function ccrm_backup_der_to_spki_pem(string $der): string
    {
        return "-----BEGIN PUBLIC KEY-----\n"
            . chunk_split(base64_encode($der), 64, "\n")
            . "-----END PUBLIC KEY-----\n";
    }
}

if (!function_exists('ccrm_backup_spki_pem_to_der')) {
    function ccrm_backup_spki_pem_to_der(string $pem): string
    {
        $clean = preg_replace('/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s+/', '', $pem);
        $der = base64_decode((string)$clean, true);
        if ($der === false || $der === '') {
            throw new RuntimeException('Invalid SPKI public key PEM.');
        }
        return $der;
    }
}

if (!function_exists('ccrm_backup_read_exact')) {
    function ccrm_backup_read_exact($fp, int $len, string $label): string
    {
        if ($len === 0) {
            return '';
        }
        $buf = '';
        while (strlen($buf) < $len) {
            $chunk = fread($fp, $len - strlen($buf));
            if ($chunk === false || $chunk === '') {
                throw new RuntimeException("Unexpected EOF while reading {$label} (wanted {$len} bytes, got " . strlen($buf) . ").");
            }
            $buf .= $chunk;
        }
        return $buf;
    }
}

if (!function_exists('ccrm_backup_keygen_p256')) {
    /**
     * Generate a P-256 (prime256v1) keypair for KPRNQSEAL1 backups.
     *
     * @return array{publicKeySpkiB64:string,privateKeyPem:string,fingerprint:string}
     */
    function ccrm_backup_keygen_p256(): array
    {
        if (!function_exists('openssl_pkey_new')) {
            throw new RuntimeException('PHP OpenSSL extension is required for key generation.');
        }
        $key = openssl_pkey_new([
            'curve_name' => 'prime256v1',
            'private_key_type' => OPENSSL_KEYTYPE_EC,
        ]);
        if ($key === false) {
            throw new RuntimeException('Failed to generate P-256 keypair: ' . openssl_error_string());
        }
        $privateKeyPem = '';
        if (!openssl_pkey_export($key, $privateKeyPem)) {
            throw new RuntimeException('Failed to export P-256 private key: ' . openssl_error_string());
        }
        $details = openssl_pkey_get_details($key);
        if (!is_array($details) || empty($details['key'])) {
            throw new RuntimeException('Failed to read P-256 public key details.');
        }
        $spkiDer = ccrm_backup_spki_pem_to_der($details['key']);
        return [
            'publicKeySpkiB64' => base64_encode($spkiDer),
            'privateKeyPem' => $privateKeyPem,
            'fingerprint' => hash('sha256', $spkiDer),
        ];
    }
}

if (!function_exists('ccrm_backup_derive_seal_key')) {
    function ccrm_backup_derive_seal_key($peerKey, $ownKey, string $hkdfSalt): string
    {
        $shared = openssl_pkey_derive($peerKey, $ownKey);
        if ($shared === false || $shared === '') {
            throw new RuntimeException('ECDH key derivation failed: ' . openssl_error_string());
        }
        if (strlen($shared) < 32) {
            $shared = str_pad($shared, 32, "\x00", STR_PAD_LEFT);
        } elseif (strlen($shared) > 32) {
            $shared = substr($shared, -32);
        }
        return hash_hkdf('sha256', $shared, 32, CCRM_BACKUP_HKDF_INFO, $hkdfSalt);
    }
}

if (!function_exists('ccrm_backup_encrypt_file')) {
    /**
     * Encrypt a file in streaming AES-256-GCM chunks (or copy verbatim for mode='none').
     *
     * @param array{publicKeySpkiB64?:string,passphrase?:string,chunkSize?:int,iterations?:int} $cryptoOpts
     * @return array{path:string,bytes:int,sha256:string,ext:string}
     */
    function ccrm_backup_encrypt_file(string $inPath, string $outPath, string $mode, array $cryptoOpts = []): array
    {
        if (!is_file($inPath) || !is_readable($inPath)) {
            throw new RuntimeException("Input file not readable: {$inPath}");
        }
        $dir = dirname($outPath);
        if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw new RuntimeException("Cannot create output directory: {$dir}");
        }

        $partPath = $dir . '/.' . basename($outPath) . '.part.' . bin2hex(random_bytes(4));
        if ($mode === 'none') {
            if (!copy($inPath, $partPath)) {
                @unlink($partPath);
                throw new RuntimeException("Failed to copy backup file to {$partPath}");
            }
            if (!rename($partPath, $outPath)) {
                @unlink($partPath);
                throw new RuntimeException("Failed to finalize {$outPath}");
            }
            clearstatcache(true, $outPath);
            return [
                'path' => $outPath,
                'bytes' => (int)filesize($outPath),
                'sha256' => (string)hash_file('sha256', $outPath),
                'ext' => '',
            ];
        }

        if (!in_array($mode, ['public_key', 'passphrase'], true)) {
            throw new RuntimeException("Unsupported encryption mode: {$mode}");
        }

        $chunkSize = (int)($cryptoOpts['chunkSize'] ?? CCRM_BACKUP_CHUNK_SIZE);
        if ($chunkSize < 1 || $chunkSize > CCRM_BACKUP_MAX_CHUNK_SIZE) {
            throw new RuntimeException("Invalid chunk size: {$chunkSize}");
        }

        if ($mode === 'public_key') {
            $magic = CCRM_BACKUP_SEAL_MAGIC;
            $ext = '.seal';
            $pubB64 = trim((string)($cryptoOpts['publicKeySpkiB64'] ?? ''));
            if ($pubB64 === '') {
                throw new RuntimeException('Missing publicKeySpkiB64 for public_key encryption.');
            }
            // Also tolerate a full PEM pasted into publicKeySpkiB64.
            if (str_contains($pubB64, 'BEGIN PUBLIC KEY')) {
                $peerDer = ccrm_backup_spki_pem_to_der($pubB64);
            } else {
                $peerDer = base64_decode($pubB64, true);
                if ($peerDer === false || $peerDer === '') {
                    throw new RuntimeException('Invalid base64 publicKeySpkiB64.');
                }
            }
            $peerPub = openssl_pkey_get_public(ccrm_backup_der_to_spki_pem($peerDer));
            if ($peerPub === false) {
                throw new RuntimeException('Invalid P-256 public key: ' . openssl_error_string());
            }
            $peerDetails = openssl_pkey_get_details($peerPub);
            if (!is_array($peerDetails) || ($peerDetails['type'] ?? -1) !== OPENSSL_KEYTYPE_EC || ($peerDetails['ec']['curve_name'] ?? '') !== 'prime256v1') {
                throw new RuntimeException('Public key must be an EC prime256v1 (P-256) key.');
            }
            $ephKey = openssl_pkey_new([
                'curve_name' => 'prime256v1',
                'private_key_type' => OPENSSL_KEYTYPE_EC,
            ]);
            if ($ephKey === false) {
                throw new RuntimeException('Failed to generate ephemeral P-256 key: ' . openssl_error_string());
            }
            $ephDetails = openssl_pkey_get_details($ephKey);
            $ephSpkiDer = ccrm_backup_spki_pem_to_der($ephDetails['key']);
            if (strlen($ephSpkiDer) > 65535) {
                throw new RuntimeException('Ephemeral SPKI exceeds uint16 length.');
            }
            $hkdfSalt = random_bytes(16);
            $key = ccrm_backup_derive_seal_key($peerPub, $ephKey, $hkdfSalt);
            $header = $magic
                . pack('N', $chunkSize)
                . pack('n', strlen($ephSpkiDer))
                . $ephSpkiDer
                . $hkdfSalt;
        } else {
            $magic = CCRM_BACKUP_ENC_MAGIC;
            $ext = '.enc';
            $passphrase = (string)($cryptoOpts['passphrase'] ?? '');
            if ($passphrase === '') {
                throw new RuntimeException('Missing passphrase for passphrase encryption.');
            }
            $iterations = (int)($cryptoOpts['iterations'] ?? CCRM_BACKUP_PBKDF2_ITER);
            if ($iterations < 10000 || $iterations > 10000000) {
                throw new RuntimeException("Invalid PBKDF2 iteration count: {$iterations}");
            }
            $salt = random_bytes(16);
            $key = hash_pbkdf2('sha256', $passphrase, $salt, $iterations, 32, true);
            $header = $magic
                . pack('N', $chunkSize)
                . pack('N', $iterations)
                . $salt;
        }

        $in = @fopen($inPath, 'rb');
        if ($in === false) {
            throw new RuntimeException("Cannot open input file for reading: {$inPath}");
        }
        $out = @fopen($partPath, 'wb');
        if ($out === false) {
            fclose($in);
            throw new RuntimeException("Cannot open temp output file for writing: {$partPath}");
        }

        try {
            if (fwrite($out, $header) !== strlen($header)) {
                throw new RuntimeException('Failed to write encryption header.');
            }

            $fileSize = (int)filesize($inPath);
            $remaining = $fileSize;
            $chunkIndex = 0;

            do {
                $toRead = min($chunkSize, $remaining);
                $pt = $toRead > 0 ? ccrm_backup_read_exact($in, $toRead, 'plaintext chunk') : '';
                $remaining -= strlen($pt);
                $isFinal = ($remaining === 0) ? 1 : 0;

                $iv = random_bytes(12);
                $aad = $magic . pack('NC', $chunkIndex, $isFinal);
                $tag = '';
                $ct = openssl_encrypt($pt, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag, $aad, 16);
                if ($ct === false || strlen($tag) !== 16) {
                    throw new RuntimeException("AES-256-GCM encryption failed on chunk {$chunkIndex}.");
                }
                $frame = $iv . pack('CN', $isFinal, strlen($pt)) . $ct . $tag;
                if (fwrite($out, $frame) !== strlen($frame)) {
                    throw new RuntimeException("Failed to write encrypted chunk {$chunkIndex}.");
                }
                $chunkIndex++;
            } while ($isFinal === 0);

            fclose($out);
            $out = null;
            fclose($in);
            $in = null;

            if (!rename($partPath, $outPath)) {
                throw new RuntimeException("Failed to rename {$partPath} to {$outPath}");
            }
            clearstatcache(true, $outPath);
            return [
                'path' => $outPath,
                'bytes' => (int)filesize($outPath),
                'sha256' => (string)hash_file('sha256', $outPath),
                'ext' => $ext,
            ];
        } catch (\Throwable $e) {
            if (is_resource($out)) fclose($out);
            if (is_resource($in)) fclose($in);
            @unlink($partPath);
            throw $e;
        }
    }
}

if (!function_exists('ccrm_backup_decrypt_file')) {
    /**
     * Decrypt a KPRNQSEAL1 (.seal) or KPRNQENC1\0 (.enc) file.
     *
     * @param array{privateKeyPem?:string,passphrase?:string} $cryptoOpts
     * @return array{path:string,bytes:int,mode:string}
     */
    function ccrm_backup_decrypt_file(string $inPath, string $outPath, array $cryptoOpts = []): array
    {
        if (!is_file($inPath) || !is_readable($inPath)) {
            throw new RuntimeException("Encrypted file not readable: {$inPath}");
        }
        $dir = dirname($outPath);
        if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw new RuntimeException("Cannot create output directory: {$dir}");
        }

        $in = @fopen($inPath, 'rb');
        if ($in === false) {
            throw new RuntimeException("Cannot open encrypted file: {$inPath}");
        }

        $partPath = $dir . '/.' . basename($outPath) . '.part.' . bin2hex(random_bytes(4));
        $out = null;

        try {
            $magic = ccrm_backup_read_exact($in, 10, 'magic header');
            if ($magic === CCRM_BACKUP_SEAL_MAGIC) {
                $mode = 'public_key';
                $privateKeyPem = (string)($cryptoOpts['privateKeyPem'] ?? '');
                if (trim($privateKeyPem) === '') {
                    throw new RuntimeException('Missing privateKeyPem for KPRNQSEAL1 decryption.');
                }
                $hdr = ccrm_backup_read_exact($in, 6, 'seal header');
                $u = unpack('NchunkSize/nephSpkiLen', $hdr);
                $chunkSize = (int)$u['chunkSize'];
                $ephSpkiLen = (int)$u['ephSpkiLen'];
                if ($chunkSize < 1 || $chunkSize > CCRM_BACKUP_MAX_CHUNK_SIZE) {
                    throw new RuntimeException("Invalid chunk size in header: {$chunkSize}");
                }
                if ($ephSpkiLen < 1 || $ephSpkiLen > 1024) {
                    throw new RuntimeException("Invalid ephemeral SPKI length: {$ephSpkiLen}");
                }
                $ephSpkiDer = ccrm_backup_read_exact($in, $ephSpkiLen, 'ephemeral SPKI');
                $hkdfSalt = ccrm_backup_read_exact($in, 16, 'HKDF salt');

                $privKey = openssl_pkey_get_private($privateKeyPem);
                if ($privKey === false) {
                    throw new RuntimeException('Invalid private key PEM: ' . openssl_error_string());
                }
                $ephPub = openssl_pkey_get_public(ccrm_backup_der_to_spki_pem($ephSpkiDer));
                if ($ephPub === false) {
                    throw new RuntimeException('Invalid ephemeral public key in header.');
                }
                $key = ccrm_backup_derive_seal_key($ephPub, $privKey, $hkdfSalt);
            } elseif ($magic === CCRM_BACKUP_ENC_MAGIC) {
                $mode = 'passphrase';
                $passphrase = (string)($cryptoOpts['passphrase'] ?? '');
                if ($passphrase === '') {
                    throw new RuntimeException('Missing passphrase for KPRNQENC1 decryption.');
                }
                $hdr = ccrm_backup_read_exact($in, 24, 'passphrase header');
                $u = unpack('NchunkSize/Niterations', substr($hdr, 0, 8));
                $chunkSize = (int)$u['chunkSize'];
                $iterations = (int)$u['iterations'];
                $salt = substr($hdr, 8, 16);
                if ($chunkSize < 1 || $chunkSize > CCRM_BACKUP_MAX_CHUNK_SIZE) {
                    throw new RuntimeException("Invalid chunk size in header: {$chunkSize}");
                }
                if ($iterations < 1 || $iterations > 10000000) {
                    throw new RuntimeException("Invalid PBKDF2 iteration count: {$iterations}");
                }
                $key = hash_pbkdf2('sha256', $passphrase, $salt, $iterations, 32, true);
            } else {
                throw new RuntimeException('Unrecognized backup encryption header (expected KPRNQSEAL1 or KPRNQENC1).');
            }

            $out = @fopen($partPath, 'wb');
            if ($out === false) {
                throw new RuntimeException("Cannot open temp output file for writing: {$partPath}");
            }

            $chunkIndex = 0;
            $totalBytes = 0;
            $sawFinal = false;

            while (true) {
                $iv = ccrm_backup_read_exact($in, 12, "chunk {$chunkIndex} IV");
                $meta = ccrm_backup_read_exact($in, 5, "chunk {$chunkIndex} metadata");
                $m = unpack('CisFinal/NptLen', $meta);
                $isFinal = (int)$m['isFinal'];
                $ptLen = (int)$m['ptLen'];
                if ($isFinal !== 0 && $isFinal !== 1) {
                    throw new RuntimeException("Invalid isFinal flag ({$isFinal}) on chunk {$chunkIndex}.");
                }
                if ($ptLen > $chunkSize) {
                    throw new RuntimeException("Chunk {$chunkIndex} length ({$ptLen}) exceeds header chunkSize ({$chunkSize}).");
                }
                $ct = $ptLen > 0 ? ccrm_backup_read_exact($in, $ptLen, "chunk {$chunkIndex} ciphertext") : '';
                $tag = ccrm_backup_read_exact($in, 16, "chunk {$chunkIndex} auth tag");

                $aad = $magic . pack('NC', $chunkIndex, $isFinal);
                $pt = openssl_decrypt($ct, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag, $aad);
                if ($pt === false) {
                    throw new RuntimeException("Authentication failed on chunk {$chunkIndex} (wrong key/passphrase or corrupted file).");
                }
                if ($pt !== '' && fwrite($out, $pt) !== strlen($pt)) {
                    throw new RuntimeException("Failed to write decrypted chunk {$chunkIndex}.");
                }
                $totalBytes += strlen($pt);
                $chunkIndex++;

                if ($isFinal === 1) {
                    $sawFinal = true;
                    break;
                }
            }

            if (!$sawFinal) {
                throw new RuntimeException('Encrypted backup is truncated (missing final chunk marker).');
            }
            $trailing = fread($in, 1);
            if ($trailing !== false && $trailing !== '') {
                throw new RuntimeException('Encrypted backup contains unexpected trailing data after final chunk.');
            }

            fclose($out);
            $out = null;
            fclose($in);
            $in = null;

            if (!rename($partPath, $outPath)) {
                throw new RuntimeException("Failed to finalize decrypted file: {$outPath}");
            }
            return [
                'path' => $outPath,
                'bytes' => $totalBytes,
                'mode' => $mode,
            ];
        } catch (\Throwable $e) {
            if (is_resource($out)) fclose($out);
            if (is_resource($in)) fclose($in);
            @unlink($partPath);
            throw $e;
        }
    }
}
