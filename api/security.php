<?php
/**
 * Security Resilience Center API.
 *
 * GET endpoints:
 *   ?action=public_state      Signed-in: lockdown banner state + isAdmin
 *   ?action=status            Admin: policies, sudo state, admin MFA coverage, audit chain, FIM, canary, recent exports
 *
 * POST endpoints (CSRF-checked):
 *   ?action=log_export        Signed-in: record export event ({ surface, itemCount })
 *   ?action=save_policies     Admin + Sudo: save security policies (anti-lockout check for requireAdminMfa)
 *   ?action=set_lockdown      Admin + Sudo: toggle emergency read-only lockdown ({ active, reason? })
 *   ?action=verify_audit_chain Admin: verify audit_log HMAC chain
 *   ?action=scan_files        Admin: run File-Integrity Monitoring scan
 *   ?action=seal_files        Admin + Sudo: re-seal FIM baseline
 *   ?action=run_canary        Admin: run backup canary self-test
 *
 * Never calls ccrm_bump_data_version().
 */

require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/audit_chain_lib.php';
require_once __DIR__ . '/file_integrity_lib.php';
require_once __DIR__ . '/exfiltration_alarm.php';

if (is_file(__DIR__ . '/sudo_lib.php')) {
    require_once __DIR__ . '/sudo_lib.php';
}
if (is_file(__DIR__ . '/lockdown_lib.php')) {
    require_once __DIR__ . '/lockdown_lib.php';
}
if (is_file(__DIR__ . '/totp_lib.php')) {
    require_once __DIR__ . '/totp_lib.php';
}
if (is_file(__DIR__ . '/security_schema.php')) {
    require_once __DIR__ . '/security_schema.php';
}

ccrm_send_cors('GET, POST, OPTIONS');
header('Cache-Control: no-store');

function ccrm_security_json(array $payload, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json');
    echo json_encode($payload);
    exit;
}

function ccrm_security_read_policies(\PDO $pdo): array {
    if (function_exists('ccrm_security_get_policies')) {
        $p = ccrm_security_get_policies($pdo);
        return [
            'requireAdminMfa'      => !empty($p['requireAdminMfa'] ?? $p['require_admin_mfa'] ?? false),
            'lockdownActive'       => !empty($p['lockdownActive'] ?? $p['lockdown_active'] ?? false),
            'lockdownReason'       => (string)($p['lockdownReason'] ?? $p['lockdown_reason'] ?? ''),
            'lockdownByEmail'      => (string)($p['lockdownByEmail'] ?? $p['lockdown_by_email'] ?? ''),
            'lockdownAt'           => $p['lockdownAt'] ?? $p['lockdown_at'] ?? null,
            'ssrfBlockPrivate'     => array_key_exists('ssrfBlockPrivate', $p) ? !empty($p['ssrfBlockPrivate']) : (array_key_exists('ssrf_block_private', $p) ? !empty($p['ssrf_block_private']) : true),
            'exportAlarmEnabled'   => array_key_exists('exportAlarmEnabled', $p) ? !empty($p['exportAlarmEnabled']) : (array_key_exists('export_alarm_enabled', $p) ? !empty($p['export_alarm_enabled']) : true),
            'exportAlarmThreshold' => (int)($p['exportAlarmThreshold'] ?? $p['export_alarm_threshold'] ?? 500),
            'fileWatchdogEnabled'  => array_key_exists('fileWatchdogEnabled', $p) ? !empty($p['fileWatchdogEnabled']) : (array_key_exists('file_watchdog_enabled', $p) ? !empty($p['file_watchdog_enabled']) : true),
        ];
    }

    $defaults = [
        'requireAdminMfa'      => false,
        'lockdownActive'       => false,
        'lockdownReason'       => '',
        'lockdownByEmail'      => '',
        'lockdownAt'           => null,
        'ssrfBlockPrivate'     => true,
        'exportAlarmEnabled'   => true,
        'exportAlarmThreshold' => 500,
        'fileWatchdogEnabled'  => true,
    ];
    try {
        $stmt = $pdo->query("SELECT * FROM `security_policies` WHERE `id` = 1 LIMIT 1");
        $row = $stmt ? $stmt->fetch(\PDO::FETCH_ASSOC) : false;
        if (is_array($row)) {
            $defaults['requireAdminMfa'] = !empty($row['require_admin_mfa']);
            $defaults['lockdownActive'] = !empty($row['lockdown_active']);
            $defaults['lockdownReason'] = (string)($row['lockdown_reason'] ?? '');
            $defaults['lockdownByEmail'] = (string)($row['lockdown_by_email'] ?? '');
            $defaults['lockdownAt'] = $row['lockdown_at'] !== null ? (string)$row['lockdown_at'] : null;
            $defaults['ssrfBlockPrivate'] = !isset($row['ssrf_block_private']) || !empty($row['ssrf_block_private']);
            $defaults['exportAlarmEnabled'] = !isset($row['export_alarm_enabled']) || !empty($row['export_alarm_enabled']);
            $defaults['exportAlarmThreshold'] = max(1, (int)($row['export_alarm_threshold'] ?? 500));
            $defaults['fileWatchdogEnabled'] = !isset($row['file_watchdog_enabled']) || !empty($row['file_watchdog_enabled']);
        }
    } catch (\Throwable $e) {
    }
    return $defaults;
}

function ccrm_security_user_mfa_flags(\PDO $pdo, string $userId): array {
    if (function_exists('ccrm_user_has_mfa')) {
        $m = ccrm_user_has_mfa($pdo, $userId);
        return [
            'hasTotp'    => !empty($m['totp']),
            'hasPasskey' => !empty($m['passkey']),
            'ready'      => !empty($m['any']),
        ];
    }
    $hasTotp = false;
    $hasPasskey = false;
    try {
        $st = $pdo->prepare("SELECT `is_enabled` FROM `user_totp` WHERE `user_id` = ? LIMIT 1");
        $st->execute([$userId]);
        $hasTotp = !empty($st->fetchColumn());
    } catch (\Throwable $e) {
    }
    try {
        $st = $pdo->prepare("SELECT COUNT(*) FROM `user_passkeys` WHERE `user_id` = ?");
        $st->execute([$userId]);
        $hasPasskey = (int)$st->fetchColumn() > 0;
    } catch (\Throwable $e) {
    }
    return [
        'hasTotp'    => $hasTotp,
        'hasPasskey' => $hasPasskey,
        'ready'      => $hasTotp || $hasPasskey,
    ];
}

function ccrm_security_canary_script(): string {
    $a = dirname(__DIR__) . '/scripts/backup/backup_canary.php';
    if (is_file($a)) {
        return $a;
    }
    return dirname(__DIR__, 2) . '/scripts/backup/backup_canary.php';
}

function ccrm_security_require_sudo_or_403(\PDO $pdo, array $user): void {
    if (function_exists('ccrm_require_sudo')) {
        ccrm_require_sudo($pdo, $user);
        return;
    }
    // Fail-closed if sudo_lib.php is not yet deployed.
    ccrm_security_json([
        'success' => false,
        'code'    => 'SUDO_REQUIRED',
        'error'   => 'Step-up authentication required.',
        'methods' => ['totp', 'password'],
    ], 403);
}

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    ccrm_security_json(['success' => false, 'error' => (KOPERNIQ_PRODUCT_NAME . ' is not installed yet.')], 503);
}
require_once $configFile;

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = (string)($_GET['action'] ?? 'status');

$user = ccrm_current_user();
if ($user === null) {
    ccrm_require_auth();
}
$isAdmin = ccrm_is_admin($user);

if ($method === 'POST' && ccrm_is_cross_site_mutation()) {
    ccrm_security_json(['success' => false, 'error' => 'Cross-origin request blocked.'], 403);
}

try {
    $pdo = get_db_connection();
    if (function_exists('ccrm_security_ensure_tables')) {
        ccrm_security_ensure_tables($pdo);
    }
} catch (\Throwable $e) {
    if (function_exists('ccrm_log_exception')) {
        ccrm_log_exception($e);
    }
    ccrm_security_json(['success' => false, 'error' => 'Database initialization failed.'], 500);
}

// ── Signed-in endpoints ──────────────────────────────────────────────────────
if ($method === 'GET' && $action === 'public_state') {
    $policies = ccrm_security_read_policies($pdo);
    ccrm_security_json([
        'success'  => true,
        'lockdown' => [
            'active'  => $policies['lockdownActive'],
            'reason'  => $policies['lockdownReason'],
            'byEmail' => $policies['lockdownByEmail'],
            'at'      => $policies['lockdownAt'],
        ],
        'isAdmin'  => $isAdmin,
    ]);
}

if ($method === 'POST' && $action === 'log_export') {
    $input = json_decode((string)file_get_contents('php://input'), true);
    if (!is_array($input)) {
        $input = [];
    }
    $surface = (string)($input['surface'] ?? 'unknown');
    $itemCount = max(1, (int)($input['itemCount'] ?? 1));
    $res = ccrm_record_export_event($pdo, $user, $surface, $itemCount);
    ccrm_security_json(['success' => true] + $res);
}

// All remaining endpoints require admin privileges.
if (!$isAdmin) {
    ccrm_security_json(['success' => false, 'error' => 'Administrator privileges required.'], 403);
}

// ── GET admin status ─────────────────────────────────────────────────────────
if ($method === 'GET') {
    if ($action === 'status') {
        $policies = ccrm_security_read_policies($pdo);
        $sudoActive = function_exists('ccrm_sudo_is_active') && ccrm_sudo_is_active();
        $sudoUntil = ($sudoActive && !empty($_SESSION['ccrm_sudo_until'])) ? gmdate('Y-m-d\TH:i:s\Z', (int)$_SESSION['ccrm_sudo_until']) : null;

        // Admin MFA coverage
        $adminMfaCoverage = [];
        $currentAdminHasMfa = false;
        try {
            $uStmt = $pdo->query("SELECT `id`, `name`, `email`, `role` FROM `users` WHERE LOWER(`role`) = 'admin' ORDER BY `email` ASC");
            $adminRows = $uStmt ? $uStmt->fetchAll(\PDO::FETCH_ASSOC) : [];
            foreach ($adminRows as $ar) {
                $aid = (string)$ar['id'];
                $flags = ccrm_security_user_mfa_flags($pdo, $aid);
                $adminMfaCoverage[] = [
                    'id'         => $aid,
                    'name'       => (string)($ar['name'] ?? ''),
                    'email'      => (string)($ar['email'] ?? ''),
                    'hasTotp'    => $flags['hasTotp'],
                    'hasPasskey' => $flags['hasPasskey'],
                    'ready'      => $flags['ready'],
                ];
                if ($aid === (string)($user['id'] ?? '')) {
                    $currentAdminHasMfa = $flags['ready'];
                }
            }
        } catch (\Throwable $e) {
        }

        // Audit chain verification summary
        $auditChain = ccrm_audit_verify_chain($pdo);

        // Latest file integrity scan snapshot (do NOT run heavy full scan on GET if stored)
        $fileIntegrity = [
            'ok'             => true,
            'status'         => 'unsealed',
            'checkedCount'   => 0,
            'modified'       => [],
            'added'          => [],
            'missing'        => [],
            'uploadsSuspect' => [],
            'scannedAt'      => null,
        ];
        try {
            $fStmt = $pdo->query("SELECT `last_file_scan_at`, `last_file_scan_status`, `last_file_scan_detail` FROM `security_policies` WHERE `id` = 1 LIMIT 1");
            $fRow = $fStmt ? $fStmt->fetch(\PDO::FETCH_ASSOC) : false;
            if (is_array($fRow) && !empty($fRow['last_file_scan_at'])) {
                $det = json_decode((string)($fRow['last_file_scan_detail'] ?? '{}'), true);
                if (!is_array($det)) {
                    $det = [];
                }
                $st = (string)($fRow['last_file_scan_status'] ?? 'ok');
                $fileIntegrity = [
                    'ok'             => $st === 'ok',
                    'status'         => $st,
                    'checkedCount'   => (int)($det['checkedCount'] ?? 0),
                    'modified'       => array_values((array)($det['modified'] ?? [])),
                    'added'          => array_values((array)($det['added'] ?? [])),
                    'missing'        => array_values((array)($det['missing'] ?? [])),
                    'uploadsSuspect' => array_values((array)($det['uploadsSuspect'] ?? [])),
                    'scannedAt'      => (string)$fRow['last_file_scan_at'],
                ];
            }
        } catch (\Throwable $e) {
        }

        // Latest backup canary run
        $latestCanary = null;
        try {
            $cStmt = $pdo->query(
                "SELECT `status`, `table_count`, `row_count`, `detail`, `duration_ms`, `checked_at`
                   FROM `backup_canary_runs` ORDER BY `id` DESC LIMIT 1"
            );
            $cRow = $cStmt ? $cStmt->fetch(\PDO::FETCH_ASSOC) : false;
            if (is_array($cRow)) {
                $latestCanary = [
                    'ok'         => (string)$cRow['status'] === 'ok',
                    'status'     => (string)$cRow['status'],
                    'tableCount' => (int)($cRow['table_count'] ?? 0),
                    'rowCount'   => (int)($cRow['row_count'] ?? 0),
                    'detail'     => (string)($cRow['detail'] ?? ''),
                    'durationMs' => (int)($cRow['duration_ms'] ?? 0),
                    'checkedAt'  => (string)($cRow['checked_at'] ?? ''),
                ];
            }
        } catch (\Throwable $e) {
        }

        // Recent export events
        $recentExports = [];
        try {
            $eStmt = $pdo->query(
                "SELECT `id`, `user_email`, `surface`, `item_count`, `ip`, `created_at`
                   FROM `export_events` ORDER BY `id` DESC LIMIT 20"
            );
            if ($eStmt) {
                foreach ($eStmt->fetchAll(\PDO::FETCH_ASSOC) as $er) {
                    $recentExports[] = [
                        'id'        => (int)$er['id'],
                        'userEmail' => (string)($er['user_email'] ?? ''),
                        'surface'   => (string)($er['surface'] ?? ''),
                        'itemCount' => (int)($er['item_count'] ?? 0),
                        'ip'        => (string)($er['ip'] ?? ''),
                        'createdAt' => (string)($er['created_at'] ?? ''),
                    ];
                }
            }
        } catch (\Throwable $e) {
        }

        ccrm_security_json([
            'success'            => true,
            'sudoActive'         => $sudoActive,
            'sudoUntil'          => $sudoUntil,
            'policies'           => $policies,
            'adminMfaCoverage'   => $adminMfaCoverage,
            'currentAdminHasMfa' => $currentAdminHasMfa,
            'auditChain'         => $auditChain,
            'fileIntegrity'      => $fileIntegrity,
            'latestCanary'       => $latestCanary,
            'recentExports'      => $recentExports,
        ]);
    }

    ccrm_security_json(['success' => false, 'error' => 'Unknown GET action.'], 400);
}

// ── POST admin actions ───────────────────────────────────────────────────────
if ($method !== 'POST') {
    ccrm_security_json(['success' => false, 'error' => 'Method not allowed.'], 405);
}

$input = json_decode((string)file_get_contents('php://input'), true);
if (!is_array($input)) {
    $input = [];
}

try {
    if ($action === 'save_policies') {
        ccrm_security_require_sudo_or_403($pdo, $user);

        $current = ccrm_security_read_policies($pdo);
        $requireAdminMfa = array_key_exists('requireAdminMfa', $input) ? !empty($input['requireAdminMfa']) : $current['requireAdminMfa'];
        $ssrfBlockPrivate = array_key_exists('ssrfBlockPrivate', $input) ? !empty($input['ssrfBlockPrivate']) : $current['ssrfBlockPrivate'];
        $exportAlarmEnabled = array_key_exists('exportAlarmEnabled', $input) ? !empty($input['exportAlarmEnabled']) : $current['exportAlarmEnabled'];
        $exportAlarmThreshold = array_key_exists('exportAlarmThreshold', $input)
            ? max(10, min(100000, (int)$input['exportAlarmThreshold']))
            : $current['exportAlarmThreshold'];
        $fileWatchdogEnabled = array_key_exists('fileWatchdogEnabled', $input) ? !empty($input['fileWatchdogEnabled']) : $current['fileWatchdogEnabled'];

        // Anti-lockout guard: refuse enabling requireAdminMfa unless current admin has TOTP or Passkey.
        if ($requireAdminMfa) {
            $myMfa = ccrm_security_user_mfa_flags($pdo, (string)($user['id'] ?? ''));
            if (!$myMfa['ready']) {
                ccrm_security_json([
                    'success' => false,
                    'error'   => 'Enable TOTP or a Passkey on your account before requiring MFA for admins.',
                ], 422);
            }
        }

        $nowSql = gmdate('Y-m-d H:i:s');
        $pdo->prepare(
            "INSERT INTO `security_policies`
             (`id`, `require_admin_mfa`, `ssrf_block_private`, `export_alarm_enabled`, `export_alarm_threshold`, `file_watchdog_enabled`, `updated_at`)
             VALUES (1, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               `require_admin_mfa` = VALUES(`require_admin_mfa`),
               `ssrf_block_private` = VALUES(`ssrf_block_private`),
               `export_alarm_enabled` = VALUES(`export_alarm_enabled`),
               `export_alarm_threshold` = VALUES(`export_alarm_threshold`),
               `file_watchdog_enabled` = VALUES(`file_watchdog_enabled`),
               `updated_at` = VALUES(`updated_at`)"
        )->execute([
            $requireAdminMfa ? 1 : 0,
            $ssrfBlockPrivate ? 1 : 0,
            $exportAlarmEnabled ? 1 : 0,
            $exportAlarmThreshold,
            $fileWatchdogEnabled ? 1 : 0,
            $nowSql,
        ]);

        ccrm_audit_log(
            $pdo,
            $user,
            'security.policies_updated',
            'Updated security policies (mfa=' . ($requireAdminMfa ? '1' : '0') . ', ssrf=' . ($ssrfBlockPrivate ? '1' : '0') . ', exportAlarm=' . ($exportAlarmEnabled ? '1' : '0') . '/' . $exportAlarmThreshold . ', fim=' . ($fileWatchdogEnabled ? '1' : '0') . ')'
        );

        ccrm_security_json([
            'success'  => true,
            'policies' => ccrm_security_read_policies($pdo),
        ]);
    }

    if ($action === 'set_lockdown') {
        ccrm_security_require_sudo_or_403($pdo, $user);

        $active = !empty($input['active']);
        $reason = trim((string)($input['reason'] ?? ''));

        if (function_exists('ccrm_security_set_lockdown')) {
            $res = ccrm_security_set_lockdown($pdo, $active, $user, $reason);
            ccrm_security_json(['success' => true, 'lockdown' => $res, 'policies' => ccrm_security_read_policies($pdo)]);
        }

        // Fallback if lockdown_lib.php is not yet deployed.
        $nowSql = gmdate('Y-m-d H:i:s');
        $byEmail = (string)($user['email'] ?? '');
        $pdo->prepare(
            "INSERT INTO `security_policies` (`id`, `lockdown_active`, `lockdown_reason`, `lockdown_by_email`, `lockdown_at`, `updated_at`)
             VALUES (1, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               `lockdown_active` = VALUES(`lockdown_active`),
               `lockdown_reason` = VALUES(`lockdown_reason`),
               `lockdown_by_email` = VALUES(`lockdown_by_email`),
               `lockdown_at` = VALUES(`lockdown_at`),
               `updated_at` = VALUES(`updated_at`)"
        )->execute([
            $active ? 1 : 0,
            $active ? $reason : '',
            $active ? $byEmail : '',
            $active ? $nowSql : null,
            $nowSql,
        ]);
        ccrm_audit_log($pdo, $user, $active ? 'security.lockdown_on' : 'security.lockdown_off', $reason !== '' ? $reason : ($active ? 'Emergency lockdown activated' : 'Emergency lockdown lifted'));
        ccrm_security_json([
            'success'  => true,
            'lockdown' => [
                'active'  => $active,
                'reason'  => $active ? $reason : '',
                'byEmail' => $active ? $byEmail : '',
                'at'      => $active ? $nowSql : null,
            ],
            'policies' => ccrm_security_read_policies($pdo),
        ]);
    }

    if ($action === 'verify_audit_chain') {
        $res = ccrm_audit_verify_chain($pdo);
        $nowSql = gmdate('Y-m-d H:i:s');
        try {
            $pdo->prepare(
                "UPDATE `security_policies` SET `last_audit_verify_at` = ?, `last_audit_verify_status` = ? WHERE `id` = 1"
            )->execute([$nowSql, $res['ok'] ? 'ok' : 'broken']);
        } catch (\Throwable $e) {
        }
        if (!$res['ok']) {
            ccrm_audit_log($pdo, $user, 'security.audit_chain_broken', 'Broken at id=' . (string)($res['firstBrokenId'] ?? '?') . ': ' . (string)($res['reason'] ?? ''));
        }
        ccrm_security_json(['success' => true, 'auditChain' => $res]);
    }

    if ($action === 'scan_files') {
        $res = ccrm_fim_scan($pdo, null, true);
        ccrm_security_json(['success' => true, 'fileIntegrity' => $res]);
    }

    if ($action === 'seal_files') {
        ccrm_security_require_sudo_or_403($pdo, $user);

        $sealed = ccrm_fim_seal_baseline($pdo, null);
        ccrm_audit_log($pdo, $user, 'security.files_sealed', 'Re-sealed FIM baseline (' . $sealed['sealedCount'] . ' files)');
        $scan = ccrm_fim_scan($pdo, null, false);
        ccrm_security_json(['success' => true, 'sealed' => $sealed, 'fileIntegrity' => $scan]);
    }

    if ($action === 'run_canary') {
        $canaryScript = ccrm_security_canary_script();
        if (!is_file($canaryScript)) {
            ccrm_security_json(['success' => false, 'error' => 'Backup canary script not available.'], 500);
        }
        require_once $canaryScript;
        $res = ccrm_backup_run_canary($pdo);
        ccrm_security_json(['success' => true, 'latestCanary' => $res]);
    }

    ccrm_security_json(['success' => false, 'error' => 'Unknown POST action.'], 400);
} catch (\Throwable $e) {
    if (function_exists('ccrm_log_exception')) {
        ccrm_log_exception($e);
    }
    ccrm_security_json(['success' => false, 'error' => $e->getMessage()], 500);
}
