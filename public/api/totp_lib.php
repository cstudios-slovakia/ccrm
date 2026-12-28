<?php
/**
 * Pure-PHP RFC 6238 TOTP (HMAC-SHA1, 6-digit, 30s step) and SHA-256 recovery codes.
 * No external dependencies required.
 */

if (!defined('CCRM_TOTP_PERIOD')) {
    define('CCRM_TOTP_PERIOD', 30);
}
if (!defined('CCRM_TOTP_DIGITS')) {
    define('CCRM_TOTP_DIGITS', 6);
}
if (!defined('CCRM_TOTP_ALPHABET')) {
    define('CCRM_TOTP_ALPHABET', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');
}

if (!function_exists('ccrm_totp_base32_encode')) {
    /** Encode raw bytes to unpadded uppercase RFC 4648 Base32. */
    function ccrm_totp_base32_encode(string $raw): string {
        if ($raw === '') {
            return '';
        }
        $alphabet = CCRM_TOTP_ALPHABET;
        $bits = '';
        $len = strlen($raw);
        for ($i = 0; $i < $len; $i++) {
            $bits .= str_pad(decbin(ord($raw[$i])), 8, '0', STR_PAD_LEFT);
        }
        $out = '';
        $bitLen = strlen($bits);
        for ($i = 0; $i < $bitLen; $i += 5) {
            $chunk = substr($bits, $i, 5);
            if (strlen($chunk) < 5) {
                $chunk = str_pad($chunk, 5, '0', STR_PAD_RIGHT);
            }
            $out .= $alphabet[bindec($chunk)];
        }
        return $out;
    }
}

if (!function_exists('ccrm_totp_base32_decode')) {
    /** Decode RFC 4648 Base32 string (case-insensitive, ignores spaces/padding) to raw bytes. */
    function ccrm_totp_base32_decode(string $base32): string {
        $clean = strtoupper((string)preg_replace('/[\s=-]+/', '', $base32));
        if ($clean === '') {
            return '';
        }
        $alphabet = CCRM_TOTP_ALPHABET;
        $bits = '';
        $len = strlen($clean);
        for ($i = 0; $i < $len; $i++) {
            $pos = strpos($alphabet, $clean[$i]);
            if ($pos === false) {
                return '';
            }
            $bits .= str_pad(decbin($pos), 5, '0', STR_PAD_LEFT);
        }
        $out = '';
        $bitLen = strlen($bits);
        for ($i = 0; $i + 8 <= $bitLen; $i += 8) {
            $out .= chr((int)bindec(substr($bits, $i, 8)));
        }
        return $out;
    }
}

if (!function_exists('ccrm_totp_generate_secret')) {
    /** Generate a cryptographically random RFC 4648 Base32 TOTP secret. */
    function ccrm_totp_generate_secret(int $bytes = 20): string {
        if ($bytes < 10) {
            $bytes = 20;
        }
        return ccrm_totp_base32_encode(random_bytes($bytes));
    }
}

if (!function_exists('ccrm_totp_code')) {
    /** Compute a 6-digit RFC 6238 / RFC 4226 HMAC-SHA1 TOTP code for a given time step. */
    function ccrm_totp_code(string $base32Secret, int $step): string {
        $key = ccrm_totp_base32_decode($base32Secret);
        if ($key === '') {
            return '';
        }
        // Pack 64-bit big-endian counter (compatible with 64-bit PHP)
        $counter = pack('N2', ($step >> 32) & 0xFFFFFFFF, $step & 0xFFFFFFFF);
        $hash = hash_hmac('sha1', $counter, $key, true);
        $offset = ord($hash[19]) & 0x0F;
        $binary = (
            ((ord($hash[$offset]) & 0x7F) << 24) |
            ((ord($hash[$offset + 1]) & 0xFF) << 16) |
            ((ord($hash[$offset + 2]) & 0xFF) << 8) |
            (ord($hash[$offset + 3]) & 0xFF)
        );
        $mod = 10 ** CCRM_TOTP_DIGITS;
        return str_pad((string)($binary % $mod), CCRM_TOTP_DIGITS, '0', STR_PAD_LEFT);
    }
}

if (!function_exists('ccrm_totp_verify_secret_code')) {
    /**
     * Verify a 6-digit TOTP code against a Base32 secret with +/-1 step tolerance.
     * Returns the matched integer step on success, or null on failure.
     */
    function ccrm_totp_verify_secret_code(string $base32Secret, string $code, ?int $nowTs = null): ?int {
        $normalized = (string)preg_replace('/[\s-]+/', '', $code);
        if (!preg_match('/^\d{6}$/', $normalized)) {
            return null;
        }
        $ts = $nowTs ?? time();
        $currentStep = intdiv($ts, CCRM_TOTP_PERIOD);
        foreach ([0, -1, 1] as $delta) {
            $candidateStep = $currentStep + $delta;
            $expected = ccrm_totp_code($base32Secret, $candidateStep);
            if ($expected !== '' && hash_equals($expected, $normalized)) {
                return $candidateStep;
            }
        }
        return null;
    }
}

if (!function_exists('ccrm_totp_verify_and_consume')) {
    /**
     * Verify a TOTP code for an enabled user and atomically consume the matched step
     * to prevent replay attacks within the +/-1 step window.
     */
    function ccrm_totp_verify_and_consume(PDO $pdo, string $userId, string $code, ?int $nowTs = null): bool {
        try {
            $stmt = $pdo->prepare(
                "SELECT `secret_enc`, `last_used_step` FROM `user_totp` WHERE `user_id` = ? AND `is_enabled` = 1 LIMIT 1"
            );
            $stmt->execute([$userId]);
            $row = $stmt->fetch(\PDO::FETCH_ASSOC);
            if (!$row) {
                return false;
            }
            $enc = (string)($row['secret_enc'] ?? '');
            $secret = function_exists('ccrm_decrypt_secret') ? ccrm_decrypt_secret($enc) : $enc;
            if ($secret === '') {
                return false;
            }

            $matchedStep = ccrm_totp_verify_secret_code($secret, $code, $nowTs);
            if ($matchedStep === null) {
                return false;
            }

            // Reject replayed step (or an older step than one already accepted).
            if ($row['last_used_step'] !== null && $matchedStep <= (int)$row['last_used_step']) {
                return false;
            }

            // Compare-and-swap prevents two concurrent requests from consuming the same step.
            $upd = $pdo->prepare(
                "UPDATE `user_totp`
                    SET `last_used_step` = ?, `updated_at` = NOW()
                  WHERE `user_id` = ? AND `is_enabled` = 1
                    AND (`last_used_step` IS NULL OR `last_used_step` < ?)"
            );
            $upd->execute([$matchedStep, $userId, $matchedStep]);
            return $upd->rowCount() === 1;
        } catch (\Throwable $e) {
            error_log('[ccrm totp] verify_and_consume failed: ' . $e->getMessage());
            return false;
        }
    }
}

if (!function_exists('ccrm_totp_otpauth_uri')) {
    /** Build standard otpauth:// URI for authenticator apps / QR generation. */
    function ccrm_totp_otpauth_uri(string $secret, string $accountEmail, string $issuer = 'Koperniq'): string {
        $label = rawurlencode($issuer . ':' . $accountEmail);
        return 'otpauth://totp/' . $label
            . '?secret=' . rawurlencode($secret)
            . '&issuer=' . rawurlencode($issuer)
            . '&algorithm=SHA1&digits=' . CCRM_TOTP_DIGITS
            . '&period=' . CCRM_TOTP_PERIOD;
    }
}

if (!function_exists('ccrm_recovery_normalize')) {
    function ccrm_recovery_normalize(string $code): string {
        return strtoupper((string)preg_replace('/[^A-Za-z0-9]/', '', $code));
    }
}

if (!function_exists('ccrm_recovery_generate_codes')) {
    /**
     * Generate fresh single-use recovery codes (XXXX-XXXX), store only SHA-256 hashes
     * in user_recovery_codes (replacing any prior codes for this user), and return plaintext once.
     *
     * @return string[]
     */
    function ccrm_recovery_generate_codes(PDO $pdo, string $userId, int $count = 8): array {
        $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        $alphaMax = strlen($alphabet) - 1;
        $codes = [];
        for ($i = 0; $i < $count; $i++) {
            $raw = '';
            for ($j = 0; $j < 8; $j++) {
                $raw .= $alphabet[random_int(0, $alphaMax)];
            }
            $codes[] = substr($raw, 0, 4) . '-' . substr($raw, 4, 4);
        }

        $startedTx = false;
        if (!$pdo->inTransaction()) {
            $pdo->beginTransaction();
            $startedTx = true;
        }
        try {
            $pdo->prepare("DELETE FROM `user_recovery_codes` WHERE `user_id` = ?")->execute([$userId]);
            $ins = $pdo->prepare("INSERT INTO `user_recovery_codes` (`user_id`, `code_hash`) VALUES (?, ?)");
            foreach ($codes as $plain) {
                $ins->execute([$userId, hash('sha256', ccrm_recovery_normalize($plain))]);
            }
            if ($startedTx) {
                $pdo->commit();
            }
        } catch (\Throwable $e) {
            if ($startedTx && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
        return $codes;
    }
}

if (!function_exists('ccrm_recovery_consume_code')) {
    /**
     * Constant-time verification and single-use consumption of a recovery code.
     */
    function ccrm_recovery_consume_code(PDO $pdo, string $userId, string $code): bool {
        $norm = ccrm_recovery_normalize($code);
        if (strlen($norm) < 6) {
            return false;
        }
        $candidateHash = hash('sha256', $norm);
        try {
            $stmt = $pdo->prepare(
                "SELECT `id`, `code_hash` FROM `user_recovery_codes` WHERE `user_id` = ? AND `used_at` IS NULL"
            );
            $stmt->execute([$userId]);
            $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC) ?: [];
            $matchedId = null;
            foreach ($rows as $row) {
                if (hash_equals((string)$row['code_hash'], $candidateHash)) {
                    $matchedId = $row['id'];
                }
            }
            if ($matchedId === null) {
                return false;
            }
            $upd = $pdo->prepare(
                "UPDATE `user_recovery_codes` SET `used_at` = NOW() WHERE `id` = ? AND `used_at` IS NULL"
            );
            $upd->execute([$matchedId]);
            return $upd->rowCount() === 1;
        } catch (\Throwable $e) {
            error_log('[ccrm totp] recovery_consume failed: ' . $e->getMessage());
            return false;
        }
    }
}

if (!function_exists('ccrm_user_has_mfa')) {
    /**
     * Summarize a user's MFA enrollment status. Fail-soft if tables are absent.
     *
     * @return array{totp: bool, passkey: bool, any: bool, recoveryRemaining: int}
     */
    function ccrm_user_has_mfa(PDO $pdo, string $userId): array {
        $totp = false;
        $passkey = false;
        $recoveryRemaining = 0;

        try {
            $stmt = $pdo->prepare("SELECT `is_enabled` FROM `user_totp` WHERE `user_id` = ? LIMIT 1");
            $stmt->execute([$userId]);
            $totp = ((int)$stmt->fetchColumn()) === 1;
        } catch (\Throwable $e) { /* table may not exist yet */ }

        try {
            $stmt = $pdo->prepare("SELECT COUNT(*) FROM `user_passkeys` WHERE `user_id` = ?");
            $stmt->execute([$userId]);
            $passkey = ((int)$stmt->fetchColumn()) > 0;
        } catch (\Throwable $e) { /* table may not exist yet */ }

        try {
            $stmt = $pdo->prepare("SELECT COUNT(*) FROM `user_recovery_codes` WHERE `user_id` = ? AND `used_at` IS NULL");
            $stmt->execute([$userId]);
            $recoveryRemaining = (int)$stmt->fetchColumn();
        } catch (\Throwable $e) { /* table may not exist yet */ }

        return [
            'totp' => $totp,
            'passkey' => $passkey,
            'any' => $totp || $passkey,
            'recoveryRemaining' => $recoveryRemaining,
        ];
    }
}
