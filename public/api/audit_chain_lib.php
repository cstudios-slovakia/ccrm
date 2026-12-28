<?php
/**
 * Tamper-evident HMAC-SHA256 hash chain for `audit_log`.
 *
 * Each newly appended row stores:
 *   - `prev_hash`: previous chained row's `entry_hash` (or 'GENESIS' for the first chained row)
 *   - `entry_hash`: HMAC-SHA256(canonical row payload, ccrm_secret_key())
 *
 * Legacy rows created before chaining (both `prev_hash` and `entry_hash` NULL) are counted
 * separately and do not fail verification as long as they precede the first chained row.
 */

if (!function_exists('ccrm_audit_encode_field')) {
    function ccrm_audit_encode_field(?string $value): string {
        if ($value === null) {
            return 'N';
        }
        return 'S' . strlen($value) . ':' . $value;
    }
}

if (!function_exists('ccrm_audit_row_hmac')) {
    /**
     * Compute the canonical HMAC-SHA256 tag for a single audit_log row.
     */
    function ccrm_audit_row_hmac(
        string $prevHash,
        ?string $actorId,
        ?string $actorEmail,
        string $action,
        ?string $detail,
        ?string $ip
    ): string {
        if (!function_exists('ccrm_secret_key')) {
            require_once __DIR__ . '/auth.php';
        }
        $payload = implode('|', [
            'v1',
            ccrm_audit_encode_field($prevHash),
            ccrm_audit_encode_field($actorId),
            ccrm_audit_encode_field($actorEmail),
            ccrm_audit_encode_field($action),
            ccrm_audit_encode_field($detail),
            ccrm_audit_encode_field($ip),
        ]);
        return hash_hmac('sha256', $payload, ccrm_secret_key());
    }
}

if (!function_exists('ccrm_audit_insert_chained')) {
    /**
     * Append a hash-chained row to `audit_log`.
     * Acquires a short MySQL advisory lock when not already inside a transaction
     * so concurrent requests produce a single linear chain.
     */
    function ccrm_audit_insert_chained(
        \PDO $pdo,
        ?array $actor,
        string $action,
        ?string $detail,
        ?string $ip
    ): void {
        $driver = '';
        try {
            $driver = strtolower((string)$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME));
        } catch (\Throwable $e) {
            $driver = '';
        }

        $lockAcquired = false;
        if ($driver === 'mysql' && !$pdo->inTransaction()) {
            try {
                $lk = $pdo->query("SELECT GET_LOCK('ccrm_audit_chain', 2)");
                $lockAcquired = $lk && (int)$lk->fetchColumn() === 1;
            } catch (\Throwable $e) {
                $lockAcquired = false;
            }
        }

        try {
            $prevHash = 'GENESIS';
            $stmt = $pdo->query(
                "SELECT `entry_hash` FROM `audit_log` WHERE `entry_hash` IS NOT NULL ORDER BY `id` DESC LIMIT 1"
            );
            if ($stmt) {
                $latest = $stmt->fetchColumn();
                if (is_string($latest) && $latest !== '') {
                    $prevHash = $latest;
                }
            }

            $actorId = isset($actor['id']) && $actor['id'] !== null ? (string)$actor['id'] : null;
            $actorEmail = isset($actor['email']) && $actor['email'] !== null ? (string)$actor['email'] : null;
            $entryHash = ccrm_audit_row_hmac($prevHash, $actorId, $actorEmail, $action, $detail, $ip);

            $ins = $pdo->prepare(
                "INSERT INTO `audit_log` (`actor_id`, `actor_email`, `action`, `detail`, `ip`, `prev_hash`, `entry_hash`)
                 VALUES (?, ?, ?, ?, ?, ?, ?)"
            );
            $ins->execute([$actorId, $actorEmail, $action, $detail, $ip, $prevHash, $entryHash]);
        } finally {
            if ($lockAcquired) {
                try {
                    $pdo->query("SELECT RELEASE_LOCK('ccrm_audit_chain')");
                } catch (\Throwable $e) {
                    // ignore unlock errors
                }
            }
        }
    }
}

if (!function_exists('ccrm_audit_verify_chain')) {
    /**
     * Verify the integrity of the `audit_log` HMAC hash chain.
     *
     * Detects:
     *  - Modified row fields (actor_id, actor_email, action, detail, ip)
     *  - Forged rows inserted with bad/missing prev_hash or entry_hash
     *  - Deleted middle rows (prev_hash continuity break)
     *  - Unchained rows inserted after chaining began
     *
     * @return array{ok:bool,checkedCount:int,legacyUnchainedCount:int,firstBrokenId:?int,reason:?string}
     */
    function ccrm_audit_verify_chain(\PDO $pdo, int $limit = 10000): array {
        $limit = max(1, min(100000, $limit));

        try {
            $driver = strtolower((string)$pdo->getAttribute(\PDO::ATTR_DRIVER_NAME));
            $hasChainCols = true;
            if ($driver === 'mysql') {
                $colCheck = $pdo->query("SHOW COLUMNS FROM `audit_log` LIKE 'entry_hash'");
                $hasChainCols = (bool)($colCheck && $colCheck->fetch(\PDO::FETCH_ASSOC));
            } elseif ($driver === 'sqlite') {
                $colCheck = $pdo->query('PRAGMA table_info("audit_log")');
                $cols = $colCheck ? array_column($colCheck->fetchAll(\PDO::FETCH_ASSOC), 'name') : [];
                $hasChainCols = in_array('entry_hash', $cols, true) && in_array('prev_hash', $cols, true);
            }

            if (!$hasChainCols) {
                return [
                    'ok' => true,
                    'checkedCount' => 0,
                    'legacyUnchainedCount' => 0,
                    'firstBrokenId' => null,
                    'reason' => null,
                ];
            }

            $totalChained = (int)$pdo->query(
                "SELECT COUNT(*) FROM `audit_log` WHERE `entry_hash` IS NOT NULL OR `prev_hash` IS NOT NULL"
            )->fetchColumn();

            $legacyCount = (int)$pdo->query(
                "SELECT COUNT(*) FROM `audit_log` WHERE `entry_hash` IS NULL AND `prev_hash` IS NULL"
            )->fetchColumn();

            $truncatedTail = $totalChained > $limit;
            if ($truncatedTail) {
                // Verify the most recent $limit rows in chronological order.
                $stmt = $pdo->prepare(
                    "SELECT `id`, `actor_id`, `actor_email`, `action`, `detail`, `ip`, `prev_hash`, `entry_hash`
                       FROM `audit_log`
                      ORDER BY `id` DESC
                      LIMIT {$limit}"
                );
                $stmt->execute();
                $rows = array_reverse($stmt->fetchAll(\PDO::FETCH_ASSOC));
            } else {
                $stmt = $pdo->query(
                    "SELECT `id`, `actor_id`, `actor_email`, `action`, `detail`, `ip`, `prev_hash`, `entry_hash`
                       FROM `audit_log`
                      ORDER BY `id` ASC"
                );
                $rows = $stmt ? $stmt->fetchAll(\PDO::FETCH_ASSOC) : [];
            }

            $checkedCount = 0;
            $chainStarted = $truncatedTail;
            $expectedPrev = null;

            foreach ($rows as $row) {
                $id = (int)$row['id'];
                $prevHash = $row['prev_hash'] !== null ? (string)$row['prev_hash'] : null;
                $entryHash = $row['entry_hash'] !== null ? (string)$row['entry_hash'] : null;

                if ($prevHash === null && $entryHash === null) {
                    if ($chainStarted) {
                        return [
                            'ok' => false,
                            'checkedCount' => $checkedCount,
                            'legacyUnchainedCount' => $legacyCount,
                            'firstBrokenId' => $id,
                            'reason' => 'Unchained row detected after hash chain started.',
                        ];
                    }
                    continue;
                }

                if ($prevHash === null || $entryHash === null || $prevHash === '' || $entryHash === '') {
                    return [
                        'ok' => false,
                        'checkedCount' => $checkedCount,
                        'legacyUnchainedCount' => $legacyCount,
                        'firstBrokenId' => $id,
                        'reason' => 'Incomplete hash chain metadata on row.',
                    ];
                }

                if (!$chainStarted) {
                    $chainStarted = true;
                    if (!hash_equals('GENESIS', $prevHash)) {
                        return [
                            'ok' => false,
                            'checkedCount' => $checkedCount,
                            'legacyUnchainedCount' => $legacyCount,
                            'firstBrokenId' => $id,
                            'reason' => 'First chained row does not link to GENESIS (head rows may have been deleted).',
                        ];
                    }
                } elseif ($expectedPrev !== null && !hash_equals($expectedPrev, $prevHash)) {
                    return [
                        'ok' => false,
                        'checkedCount' => $checkedCount,
                        'legacyUnchainedCount' => $legacyCount,
                        'firstBrokenId' => $id,
                        'reason' => 'Chain link broken (previous row deleted, inserted, or modified).',
                    ];
                }

                $actorId = $row['actor_id'] !== null ? (string)$row['actor_id'] : null;
                $actorEmail = $row['actor_email'] !== null ? (string)$row['actor_email'] : null;
                $detail = $row['detail'] !== null ? (string)$row['detail'] : null;
                $ip = $row['ip'] !== null ? (string)$row['ip'] : null;
                $recomputed = ccrm_audit_row_hmac(
                    $prevHash,
                    $actorId,
                    $actorEmail,
                    (string)$row['action'],
                    $detail,
                    $ip
                );

                if (!hash_equals($recomputed, $entryHash)) {
                    return [
                        'ok' => false,
                        'checkedCount' => $checkedCount,
                        'legacyUnchainedCount' => $legacyCount,
                        'firstBrokenId' => $id,
                        'reason' => 'Entry HMAC mismatch (row content was modified or forged).',
                    ];
                }

                $expectedPrev = $entryHash;
                $checkedCount++;
            }

            return [
                'ok' => true,
                'checkedCount' => $checkedCount,
                'legacyUnchainedCount' => $legacyCount,
                'firstBrokenId' => null,
                'reason' => null,
            ];
        } catch (\Throwable $e) {
            return [
                'ok' => false,
                'checkedCount' => 0,
                'legacyUnchainedCount' => 0,
                'firstBrokenId' => null,
                'reason' => 'Audit chain verification failed: ' . $e->getMessage(),
            ];
        }
    }
}
