<?php
/**
 * Mass-deletion alarm (docs/SYNC-SAFETY.md, phase 3).
 *
 * On 2026-12-15 one sync request deleted ~1,370 records and nobody knew until the next
 * morning; three refused mass deletes in the two days before were warnings in a PHP error log
 * nobody reads. This module tells the people who administer the install, by e-mail, within
 * seconds: who, when, which tables, how many, and whether it was carried out or refused.
 *
 * How it works
 *   - ccrm_delete_alarm_note()     called by ccrm_record_deleted() (deleted_records.php) and by the
 *                                  generic delete in sync_write_guards.php for tables without a
 *                                  tombstone. Counts deletions of THIS request, in memory only.
 *   - ccrm_delete_alarm_refused()  called by ccrm_filter_mass_delete() when the breaker refuses.
 *   - The first call registers ONE shutdown function. It runs after the response has gone out, on its
 *     OWN database connection. That does two things: it never queries inside the caller's open
 *     transaction, and it sees only COMMITTED data, so a request that rolled back is recognised (the
 *     "deleted" ids are still there) and reports nothing. What it does so the browser never waits for
 *     the mail server: it releases the session lock first (a mass delete must not freeze the user's
 *     other tabs for the length of an SMTP conversation); under FPM it ends the response with
 *     fastcgi_finish_request(); under mod_php, where flush() does not end a response, it sends
 *     `Content-Length` + `Connection: close` for what is still buffered so the browser can finish
 *     reading, and the mail then goes out under a wall-clock budget (CCRM_DELETE_ALARM_SEND_SECONDS):
 *     no new recipient is started after it, whatever the SMTP server does.
 *   - It decides: alarm switched on AND (deleted more than the threshold OR a refusal) -> at most
 *     one e-mail per 10 minutes per install (a compare-and-swap on system_settings
 *     DELETE_ALARM_LAST_SENT); a suppressed alarm is still written to the audit log and error log.
 *   - Recipients are chosen BY PERMISSION: exactly the people who may open Settings -> Deleted records
 *     (edit on `pm_managers`, the permission api/deleted_records_admin.php requires; the Admin role
 *     resolves to every permission), never by a role name, plus the optional extra addresses. The mail
 *     links to that screen, so nobody is mailed a link that answers 403.
 *     Each gets the text in their own language (en/sk/hu) and the date in that language's format.
 *
 * Settings (system_settings; read and written through api/delete_alarm_settings.php, Settings ->
 * Audit log): DELETE_ALARM_ENABLED ('0' = off, default on), DELETE_ALARM_THRESHOLD (default 20),
 * DELETE_ALARM_EMAILS (extra addresses). DELETE_ALARM_LAST_SENT is the rate-limit stamp.
 *
 * Fail-soft by construction: nothing here throws, changes the HTTP status or runs a query for a
 * request that deleted nothing. Test seams: $GLOBALS['ccrm_delete_alarm_sender'] (callable that
 * replaces ccrm_send_system_mail), ['ccrm_delete_alarm_pdo'] (callable returning the PDO to use),
 * ['ccrm_delete_alarm_now'] (int epoch).
 *
 * Every function is guarded: `php kprnq update` can load api/ and public/api/ in one process.
 */

if (!defined('CCRM_DELETE_ALARM_DEFAULT_THRESHOLD')) define('CCRM_DELETE_ALARM_DEFAULT_THRESHOLD', 20);
/** The lowest threshold the setting accepts; a request that deleted fewer never opens a connection. */
if (!defined('CCRM_DELETE_ALARM_MIN_THRESHOLD')) define('CCRM_DELETE_ALARM_MIN_THRESHOLD', 5);
if (!defined('CCRM_DELETE_ALARM_MAX_THRESHOLD')) define('CCRM_DELETE_ALARM_MAX_THRESHOLD', 100000);
/** Seconds between two alarm e-mails of one install. */
if (!defined('CCRM_DELETE_ALARM_INTERVAL')) define('CCRM_DELETE_ALARM_INTERVAL', 600);
/** Ids kept per table to prove the delete was committed. */
if (!defined('CCRM_DELETE_ALARM_VERIFY_IDS')) define('CCRM_DELETE_ALARM_VERIFY_IDS', 2000);
/** Seconds after which the alarm starts no further e-mail (one slow SMTP server must not hold a worker for minutes). */
if (!defined('CCRM_DELETE_ALARM_SEND_SECONDS')) define('CCRM_DELETE_ALARM_SEND_SECONDS', 20);
/** A refusal of fewer rows than this is the breaker doing its everyday work (a last row, one of two users). */
if (!defined('CCRM_DELETE_ALARM_REFUSAL_MIN_ROWS')) define('CCRM_DELETE_ALARM_REFUSAL_MIN_ROWS', 2);
if (!defined('CCRM_DELETE_ALARM_MAX_EXTRA_EMAILS')) define('CCRM_DELETE_ALARM_MAX_EXTRA_EMAILS', 10);

if (!function_exists('ccrm_delete_alarm_normalize_threshold')) {
    /** A whole number between the minimum and maximum; anything else is the default (20). */
    function ccrm_delete_alarm_normalize_threshold($raw): int {
        if ($raw === null || $raw === '' || !is_numeric($raw)) return CCRM_DELETE_ALARM_DEFAULT_THRESHOLD;
        return max(CCRM_DELETE_ALARM_MIN_THRESHOLD, min(CCRM_DELETE_ALARM_MAX_THRESHOLD, (int)$raw));
    }
}

if (!function_exists('ccrm_delete_alarm_parse_emails')) {
    /** "a@x.sk, b@y.sk; c@z.sk" -> valid, distinct, lowercase addresses (at most 10). */
    function ccrm_delete_alarm_parse_emails($raw): array {
        $parts = preg_split('/[\s,;]+/', is_string($raw) ? $raw : '', -1, PREG_SPLIT_NO_EMPTY) ?: [];
        $out = [];
        foreach ($parts as $p) {
            $p = strtolower(trim($p));
            if ($p !== '' && filter_var($p, FILTER_VALIDATE_EMAIL)) $out[$p] = $p;
        }
        return array_slice(array_values($out), 0, CCRM_DELETE_ALARM_MAX_EXTRA_EMAILS);
    }
}

if (!function_exists('ccrm_delete_alarm_settings')) {
    /** @return array{enabled:bool,threshold:int,emails:string[]} defaults when a row or the table is missing */
    function ccrm_delete_alarm_settings(PDO $pdo): array {
        $out = ['enabled' => true, 'threshold' => CCRM_DELETE_ALARM_DEFAULT_THRESHOLD, 'emails' => []];
        try {
            $rows = $pdo->query("SELECT `key`, `value` FROM `system_settings` WHERE `key` IN ('DELETE_ALARM_ENABLED', 'DELETE_ALARM_THRESHOLD', 'DELETE_ALARM_EMAILS')")
                ->fetchAll(PDO::FETCH_KEY_PAIR);
            if (isset($rows['DELETE_ALARM_ENABLED'])) $out['enabled'] = trim((string)$rows['DELETE_ALARM_ENABLED']) !== '0';
            if (isset($rows['DELETE_ALARM_THRESHOLD'])) $out['threshold'] = ccrm_delete_alarm_normalize_threshold($rows['DELETE_ALARM_THRESHOLD']);
            if (isset($rows['DELETE_ALARM_EMAILS'])) $out['emails'] = ccrm_delete_alarm_parse_emails($rows['DELETE_ALARM_EMAILS']);
        } catch (\Throwable $e) {
            error_log('[ccrm delete alarm] settings unreadable, using defaults: ' . $e->getMessage());
        }
        return $out;
    }
}

if (!function_exists('ccrm_delete_alarm_now')) {
    function ccrm_delete_alarm_now(): int {
        return isset($GLOBALS['ccrm_delete_alarm_now']) ? (int)$GLOBALS['ccrm_delete_alarm_now'] : time();
    }
}

/* ---------------------------------------------------------------- counting */

if (!function_exists('ccrm_delete_alarm_state')) {
    /** What this request has deleted / had refused so far. */
    function &ccrm_delete_alarm_state(): array {
        static $state = null;
        if ($state === null) {
            $state = ['registered' => false, 'ids' => [], 'extra' => [], 'refused' => [], 'actorId' => '', 'actorName' => '', 'ip' => ''];
        }
        return $state;
    }
}

if (!function_exists('ccrm_delete_alarm_reset')) {
    /** For tests: forget everything counted so far (the shutdown function stays registered). */
    function ccrm_delete_alarm_reset(): void {
        $s = &ccrm_delete_alarm_state();
        $registered = $s['registered'];
        $s = ['registered' => $registered, 'ids' => [], 'extra' => [], 'refused' => [], 'actorId' => '', 'actorName' => '', 'ip' => ''];
    }
}

if (!function_exists('ccrm_delete_alarm_register')) {
    /** First use of a request: remember who and from where, and register the one shutdown function. */
    function ccrm_delete_alarm_register(?string $byName = null, ?string $byId = null): void {
        $s = &ccrm_delete_alarm_state();
        if ($s['actorId'] === '') {
            // The id the caller resolved wins (an MCP or CLI delete has no session); then the session.
            $s['actorId'] = trim((string)$byId) !== '' ? trim((string)$byId) : (string)($_SESSION['ccrm_uid'] ?? ($GLOBALS['sessionUser']['id'] ?? ''));
        }
        if ($s['actorName'] === '') {
            $name = (string)($GLOBALS['sessionUserName'] ?? '');
            $s['actorName'] = $name !== '' ? $name : trim((string)$byName);
        }
        if ($s['ip'] === '') {
            $s['ip'] = (string)($_SERVER['REMOTE_ADDR'] ?? '');
        }
        if (!$s['registered']) {
            $s['registered'] = true;
            register_shutdown_function('ccrm_delete_alarm_shutdown');
        }
    }
}

if (!function_exists('ccrm_delete_alarm_note')) {
    /**
     * One record of $table was deleted by this request. In-memory only: nothing is read or written
     * here, and the caller's transaction is untouched. $by is a name to show when the request has no
     * signed-in user (cron, MCP key), $byId the acting user's id when the caller knows it.
     */
    function ccrm_delete_alarm_note(string $table, string $id, ?string $by = null, ?string $byId = null): void {
        try {
            $s = &ccrm_delete_alarm_state();
            ccrm_delete_alarm_register($by, $byId);
            if (isset($s['ids'][$table][$id])) return;
            if (count($s['ids'][$table] ?? []) < CCRM_DELETE_ALARM_VERIFY_IDS) {
                $s['ids'][$table][$id] = true;
            } else {
                $s['extra'][$table] = ($s['extra'][$table] ?? 0) + 1;
            }
        } catch (\Throwable $e) { /* never fail a delete over an alarm */ }
    }
}

if (!function_exists('ccrm_delete_alarm_refused')) {
    /** The mass-delete breaker refused to delete $requested of $total rows of $table. */
    function ccrm_delete_alarm_refused(string $table, int $requested, int $total): void {
        try {
            if ($requested < CCRM_DELETE_ALARM_REFUSAL_MIN_ROWS) return;
            $s = &ccrm_delete_alarm_state();
            ccrm_delete_alarm_register();
            $s['refused'][$table] = ['requested' => $requested, 'total' => $total];
        } catch (\Throwable $e) { /* never fail a request over an alarm */ }
    }
}

/* ------------------------------------------------------------ after the response */

if (!function_exists('ccrm_delete_alarm_shutdown')) {
    /** The registered shutdown function: let the response go, then decide and send. */
    function ccrm_delete_alarm_shutdown(): void {
        try {
            $s = ccrm_delete_alarm_state();
            if (!$s['ids'] && !$s['refused']) return;
            @ignore_user_abort(true);
            // The session lock first: PHP holds it until the script ends, and the mail below can take a
            // while. Another tab of the same user would hang on it.
            if (function_exists('session_status') && session_status() === PHP_SESSION_ACTIVE) @session_write_close();
            ccrm_delete_alarm_end_response();
            @set_time_limit(90);
            ccrm_delete_alarm_run();
        } catch (\Throwable $e) {
            error_log('[ccrm delete alarm] ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_delete_alarm_end_response')) {
    /**
     * Let the browser have its answer now. FPM: fastcgi_finish_request(). Otherwise (mod_php, CLI) flush()
     * does not end the response, so when nothing has been sent yet and the output is still buffered,
     * announce its exact length and `Connection: close`: the browser then stops reading at that length
     * and does not wait for the script to end. Best effort: a response already streamed out, or an output
     * filter that rewrites the body (mod_deflate), leaves only the wall-clock budget of the send loop.
     */
    function ccrm_delete_alarm_end_response(): void {
        if (function_exists('fastcgi_finish_request')) {
            @fastcgi_finish_request();
            return;
        }
        // Only for plain PHP buffering (a handler such as ob_gzhandler or zlib.output_compression changes the
        // length that goes on the wire) and when the application has not set a length of its own.
        if (PHP_SAPI !== 'cli' && !headers_sent() && ob_get_level() === 1 && !filter_var(ini_get('zlib.output_compression'), FILTER_VALIDATE_BOOLEAN)) {
            $lvl = ob_get_status(false);
            $len = (int)($lvl['buffer_used'] ?? 0);
            $own = false;
            foreach (headers_list() as $h) {
                if (stripos($h, 'Content-Length:') === 0 || stripos($h, 'Content-Encoding:') === 0 || stripos($h, 'Transfer-Encoding:') === 0) $own = true;
            }
            if ($len > 0 && !$own && ($lvl['name'] ?? '') === 'default output handler') {
                @header('Content-Length: ' . $len);
                @header('Connection: close');
            }
        }
        while (ob_get_level() > 0) @ob_end_flush();
        @flush();
    }
}

if (!function_exists('ccrm_delete_alarm_connect')) {
    /**
     * A database connection of its own. The shared one may still hold the caller's open transaction
     * (or be mid-rollback); this one reads committed data only.
     */
    function ccrm_delete_alarm_connect(): ?PDO {
        if (isset($GLOBALS['ccrm_delete_alarm_pdo']) && is_callable($GLOBALS['ccrm_delete_alarm_pdo'])) {
            $p = call_user_func($GLOBALS['ccrm_delete_alarm_pdo']);
            return $p instanceof PDO ? $p : null;
        }
        if (!defined('DB_HOST') || !defined('DB_NAME') || !defined('DB_USER')) return null;
        try {
            return new PDO(
                'mysql:host=' . DB_HOST . ';port=' . (defined('DB_PORT') ? DB_PORT : '3306') . ';dbname=' . DB_NAME . ';charset=utf8mb4',
                DB_USER,
                defined('DB_PASS') ? DB_PASS : '',
                [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_TIMEOUT => 5]
            );
        } catch (\Throwable $e) {
            error_log('[ccrm delete alarm] no database connection: ' . $e->getMessage());
            return null;
        }
    }
}

if (!function_exists('ccrm_delete_alarm_verify')) {
    /**
     * Per table, how many of the noted deletions are really gone. A request that rolled back leaves
     * every noted id in place -> 0. Where a table cannot be checked the noted number stands (a false
     * alarm is better than a missed one).
     *
     * @return array<string,int>
     */
    function ccrm_delete_alarm_verify(PDO $pdo, array $state): array {
        $out = [];
        foreach ($state['ids'] as $table => $idSet) {
            $extra = (int)($state['extra'][$table] ?? 0);
            $ids = array_map('strval', array_keys($idSet));
            $present = 0;
            try {
                if (!preg_match('/^[A-Za-z0-9_]+$/', (string)$table)) throw new \RuntimeException('odd table name');
                foreach (array_chunk($ids, 500) as $chunk) {
                    $q = $pdo->prepare('SELECT COUNT(*) FROM `' . $table . '` WHERE `id` IN (' . implode(',', array_fill(0, count($chunk), '?')) . ')');
                    $q->execute($chunk);
                    $present += (int)$q->fetchColumn();
                }
            } catch (\Throwable $e) {
                error_log('[ccrm delete alarm] could not verify `' . $table . '`: ' . $e->getMessage());
                $present = 0;
            }
            // Only the first CCRM_DELETE_ALARM_VERIFY_IDS ids are checked; $extra more were noted beyond them. One
            // request commits or rolls back as a whole, so when the checked ids went the others went with them, and
            // when every checked id is still there (a rolled-back request) the unchecked ones are there too.
            $gone = count($ids) - $present;
            $deleted = $gone > 0 ? $gone + $extra : 0;
            if ($deleted > 0) $out[(string)$table] = $deleted;
        }
        return $out;
    }
}

if (!function_exists('ccrm_delete_alarm_recipients')) {
    /**
     * The people to tell: users who may open Settings -> Deleted records, by permission (edit on
     * `pm_managers`, the same check as api/deleted_records_admin.php; roles are custom per install, a role
     * name is never compared), plus the extra addresses.
     *
     * @return array<int,array{email:string,lang:string}>
     */
    function ccrm_delete_alarm_recipients(PDO $pdo, array $extraEmails, string $sysLang): array {
        require_once __DIR__ . '/permissions.php';
        $out = [];
        $rows = $pdo->query("SELECT `id`, `email`, `role`, `metadata_json` FROM `users` WHERE `email` <> ''")->fetchAll(PDO::FETCH_ASSOC);
        foreach ($rows as $r) {
            $email = strtolower(trim((string)$r['email']));
            if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) continue;
            $perms = ccrm_user_permissions($pdo, ['id' => $r['id'], 'role' => $r['role']]);
            if (!ccrm_perm_can_edit($perms, 'pm_managers')) continue;
            $meta = json_decode((string)($r['metadata_json'] ?? ''), true);
            $lang = (is_array($meta) && in_array($meta['language'] ?? '', ['en', 'sk', 'hu'], true)) ? $meta['language'] : $sysLang;
            $out[$email] = ['email' => $email, 'lang' => $lang];
        }
        foreach ($extraEmails as $email) {
            if (!isset($out[$email])) $out[$email] = ['email' => $email, 'lang' => $sysLang];
        }
        return array_values($out);
    }
}

if (!function_exists('ccrm_delete_alarm_claim')) {
    /**
     * Take the one e-mail slot of this 10-minute window. Compare-and-swap on the stored stamp, so two
     * workers can never both win. $previous receives the old stamp (for ccrm_delete_alarm_release).
     */
    function ccrm_delete_alarm_claim(PDO $pdo, int $now, ?string &$previous): bool {
        $q = $pdo->prepare("SELECT `value` FROM `system_settings` WHERE `key` = 'DELETE_ALARM_LAST_SENT'");
        $q->execute();
        $stored = $q->fetchColumn();
        $previous = $stored === false ? null : (string)$stored;
        if ($stored !== false && $now - (int)$stored < CCRM_DELETE_ALARM_INTERVAL) return false;
        if ($stored === false) {
            $ins = $pdo->prepare("INSERT IGNORE INTO `system_settings` (`key`, `value`) VALUES ('DELETE_ALARM_LAST_SENT', ?)");
            $ins->execute([(string)$now]);
            return $ins->rowCount() === 1;
        }
        $upd = $pdo->prepare("UPDATE `system_settings` SET `value` = ? WHERE `key` = 'DELETE_ALARM_LAST_SENT' AND `value` = ?");
        $upd->execute([(string)$now, (string)$stored]);
        return $upd->rowCount() === 1;
    }
}

if (!function_exists('ccrm_delete_alarm_release')) {
    /** Nothing could be sent: give the slot back so the next alarm is not suppressed for nothing. */
    function ccrm_delete_alarm_release(PDO $pdo, int $now, ?string $previous): void {
        try {
            if ($previous === null) {
                $pdo->prepare("DELETE FROM `system_settings` WHERE `key` = 'DELETE_ALARM_LAST_SENT' AND `value` = ?")->execute([(string)$now]);
            } else {
                $pdo->prepare("UPDATE `system_settings` SET `value` = ? WHERE `key` = 'DELETE_ALARM_LAST_SENT' AND `value` = ?")->execute([$previous, (string)$now]);
            }
        } catch (\Throwable $e) { /* the stamp only delays the next alarm */ }
    }
}

if (!function_exists('ccrm_delete_alarm_audit')) {
    function ccrm_delete_alarm_audit(PDO $pdo, array $state, string $action, string $detail): void {
        try {
            require_once __DIR__ . '/auth.php';
            ccrm_audit_log($pdo, $state['actorId'] !== '' ? ['id' => $state['actorId'], 'email' => null] : null, $action, mb_substr($detail, 0, 2000));
        } catch (\Throwable $e) {
            error_log('[ccrm delete alarm] audit entry not written: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_delete_alarm_run')) {
    /**
     * Decide and, when it is warranted, send. Runs after the response (see the file header); tests
     * call it directly. Never throws.
     *
     * @return array{outcome:string,sent:int,total:int} outcome: none | disabled | no_smtp |
     *         no_recipients | suppressed | send_failed | sent
     */
    function ccrm_delete_alarm_run(?PDO $pdo = null): array {
        $res = ['outcome' => 'none', 'sent' => 0, 'total' => 0];
        $state = ccrm_delete_alarm_state();
        try {
            $noted = 0;
            foreach ($state['ids'] as $table => $set) $noted += count($set) + (int)($state['extra'][$table] ?? 0);
            // The overwhelming majority of requests: a handful of deletions, nothing refused.
            if (!$state['refused'] && $noted <= CCRM_DELETE_ALARM_MIN_THRESHOLD) return $res;

            $pdo = $pdo ?? ccrm_delete_alarm_connect();
            if (!$pdo) return $res;

            $settings = ccrm_delete_alarm_settings($pdo);
            $refused = $state['refused'];
            $deleted = [];
            if ($noted > $settings['threshold']) {
                $deleted = ccrm_delete_alarm_verify($pdo, $state);
            }
            $total = array_sum($deleted);
            $res['total'] = $total;
            $overThreshold = $total > $settings['threshold'];
            if (!$overThreshold && !$refused) return $res;
            if (!$overThreshold) $deleted = [];

            $summary = ccrm_delete_alarm_summary($deleted, $refused);
            if (!$settings['enabled']) {
                error_log('[ccrm delete alarm] switched off in Settings; not e-mailing: ' . $summary);
                $res['outcome'] = 'disabled';
                return $res;
            }

            require_once __DIR__ . '/brand.php';
            require_once __DIR__ . '/auth.php';
            require_once __DIR__ . '/mail_broker.php';
            require_once __DIR__ . '/notifications_lib.php';
            $config = ccrm_load_integrations_config($pdo);
            $custom = isset($GLOBALS['ccrm_delete_alarm_sender']) && is_callable($GLOBALS['ccrm_delete_alarm_sender']);
            if (!$custom && !ccrm_system_mail_configured($config)) {
                error_log('[ccrm delete alarm] no outgoing mail server is set up, cannot e-mail: ' . $summary);
                $res['outcome'] = 'no_smtp';
                return $res;
            }
            $sysLang = ccrm_notif_system_language($pdo);
            $recipients = ccrm_delete_alarm_recipients($pdo, $settings['emails'], $sysLang);
            if (!$recipients) {
                error_log('[ccrm delete alarm] nobody to tell (no user may manage users, no extra address): ' . $summary);
                $res['outcome'] = 'no_recipients';
                return $res;
            }

            $now = ccrm_delete_alarm_now();
            $previous = null;
            if (!ccrm_delete_alarm_claim($pdo, $now, $previous)) {
                error_log('[ccrm delete alarm] suppressed (one e-mail per ' . (CCRM_DELETE_ALARM_INTERVAL / 60) . ' minutes): ' . $summary);
                ccrm_delete_alarm_audit($pdo, $state, 'mass_delete.alarm_suppressed', $summary);
                $res['outcome'] = 'suppressed';
                return $res;
            }

            $facts = [
                'who' => ccrm_delete_alarm_actor_name($pdo, $state),
                'ts' => $now,
                'ip' => $state['ip'],
                'deleted' => $deleted,
                'refused' => $refused,
                'appUrl' => (string)ccrm_app_base_url($pdo, false),
                'title' => kprnq_system_title_override($pdo),
            ];
            $send = $custom ? $GLOBALS['ccrm_delete_alarm_sender'] : 'ccrm_send_system_mail';
            $started = microtime(true);
            $budget = (float)($GLOBALS['ccrm_delete_alarm_send_seconds'] ?? CCRM_DELETE_ALARM_SEND_SECONDS); // test seam
            foreach ($recipients as $r) {
                if (microtime(true) - $started > $budget) {
                    error_log('[ccrm delete alarm] send budget of ' . $budget . ' s used up, e-mail to ' . $r['email'] . ' and the rest not sent');
                    break;
                }
                try {
                    [$subject, $html] = ccrm_delete_alarm_compose($facts, $r['lang']);
                    call_user_func($send, $config, $r['email'], $subject, $html);
                    $res['sent']++;
                } catch (\Throwable $e) {
                    error_log('[ccrm delete alarm] e-mail to ' . $r['email'] . ' failed: ' . $e->getMessage());
                }
            }
            if ($res['sent'] === 0) {
                ccrm_delete_alarm_release($pdo, $now, $previous);
                $res['outcome'] = 'send_failed';
                return $res;
            }
            ccrm_delete_alarm_audit($pdo, $state, 'mass_delete.alarm_sent', $summary . ' | e-mailed ' . $res['sent']);
            $res['outcome'] = 'sent';
        } catch (\Throwable $e) {
            error_log('[ccrm delete alarm] ' . $e->getMessage());
        }
        return $res;
    }
}

/* ------------------------------------------------------------------- the text */

if (!function_exists('ccrm_delete_alarm_summary')) {
    /** One plain line for the logs: "leads 1370; refused tasks 30 of 30". No record contents. */
    function ccrm_delete_alarm_summary(array $deleted, array $refused): string {
        $parts = [];
        foreach ($deleted as $table => $n) $parts[] = $table . ' ' . $n;
        $line = $parts ? 'deleted ' . implode(', ', $parts) : '';
        $r = [];
        foreach ($refused as $table => $info) $r[] = $table . ' ' . $info['requested'] . ' of ' . $info['total'];
        if ($r) $line .= ($line !== '' ? '; ' : '') . 'refused ' . implode(', ', $r);
        return $line;
    }
}

if (!function_exists('ccrm_delete_alarm_actor_name')) {
    /** The acting user's name, looked up by id; a name the request carried, else "unknown". */
    function ccrm_delete_alarm_actor_name(PDO $pdo, array $state): string {
        if ($state['actorId'] !== '') {
            try {
                $q = $pdo->prepare('SELECT `name` FROM `users` WHERE `id` = ? LIMIT 1');
                $q->execute([$state['actorId']]);
                $name = $q->fetchColumn();
                if (is_string($name) && trim($name) !== '') return trim($name);
            } catch (\Throwable $e) { /* fall through */ }
        }
        return trim((string)$state['actorName']);
    }
}

if (!function_exists('ccrm_delete_alarm_entity_label')) {
    /** The human name of a table in one language ("leads" -> "Leads and clients"). */
    function ccrm_delete_alarm_entity_label(string $table, string $lang): string {
        static $names = [
            'leads' => ['Leads and clients', 'Leady a klienti', 'Leadek és ügyfelek'],
            'tasks' => ['Tasks', 'Úlohy', 'Feladatok'],
            'meeting_notes' => ['Meetings', 'Stretnutia', 'Megbeszélések'],
            'projects' => ['Projects', 'Projekty', 'Projektek'],
            'invoices_offers' => ['Invoices and price offers', 'Faktúry a cenové ponuky', 'Számlák és árajánlatok'],
            'financial_records' => ['Financial records', 'Finančné záznamy', 'Pénzügyi tételek'],
            'employees' => ['Employees', 'Zamestnanci', 'Munkatársak'],
            'employee_salaries' => ['Salaries', 'Mzdy', 'Bérek'],
            'employee_vacations' => ['Vacations', 'Dovolenky', 'Szabadságok'],
            'warehouse_items' => ['Warehouse items', 'Skladové položky', 'Raktári tételek'],
            'warehouse_batches' => ['Warehouse batches', 'Skladové šarže', 'Raktári tételek (sarzs)'],
            'warehouse_movements' => ['Warehouse movements', 'Skladové pohyby', 'Raktármozgások'],
            'suppliers' => ['Suppliers', 'Dodávatelia', 'Beszállítók'],
            'warehouses' => ['Warehouses', 'Sklady', 'Raktárak'],
            'orders' => ['Orders', 'Objednávky', 'Rendelések'],
            'weekly_plan_cards' => ['Weekly plan cards', 'Karty týždenného plánu', 'Heti terv kártyák'],
            'agency_workers' => ['Agency workers', 'Agentúrni pracovníci', 'Ügynökségi munkavállalók'],
            'rooms' => ['Meeting rooms', 'Zasadačky', 'Tárgyalók'],
            'room_reservations' => ['Room reservations', 'Rezervácie zasadačiek', 'Tárgyalófoglalások'],
            'tickets' => ['Tickets', 'Tikety', 'Jegyek'],
            'support_contracts' => ['Support contracts', 'Zmluvy o podpore', 'Támogatási szerződések'],
            'client_contacts' => ['Contacts', 'Kontakty', 'Kapcsolattartók'],
            'financial_categories' => ['Financial categories', 'Finančné kategórie', 'Pénzügyi kategóriák'],
            'client_categories' => ['Client categories', 'Kategórie klientov', 'Ügyfélkategóriák'],
            'offer_categories' => ['Offer categories', 'Kategórie ponúk', 'Ajánlatkategóriák'],
            'custom_dashboards' => ['Dashboards', 'Dashboardy', 'Irányítópultok'],
            'ai_custom_templates' => ['Templates', 'Šablóny', 'Sablonok'],
            'users' => ['User accounts', 'Používateľské účty', 'Felhasználói fiókok'],
            'project_types' => ['Project types', 'Typy projektov', 'Projekttípusok'],
            'tags' => ['Tags', 'Štítky', 'Címkék'],
            'custom_calendars' => ['Calendars', 'Kalendáre', 'Naptárak'],
            'custom_calendar_events' => ['Calendar events', 'Udalosti kalendára', 'Naptáresemények'],
        ];
        $i = $lang === 'sk' ? 1 : ($lang === 'hu' ? 2 : 0);
        if (isset($names[$table])) return $names[$table][$i];
        return ucfirst(str_replace('_', ' ', $table));
    }
}

if (!function_exists('ccrm_delete_alarm_compose')) {
    /**
     * Subject and HTML body for one recipient. Carries counts and table names only: no record
     * contents, no ids, no secrets. The product name is the constant; the company's own title is
     * shown only when the install has set one.
     *
     * @param array{who:string,ts:int,ip:string,deleted:array<string,int>,refused:array<string,array{requested:int,total:int}>,appUrl:string,title:string} $f
     * @return array{0:string,1:string} [subject, html]
     */
    function ccrm_delete_alarm_compose(array $f, string $lang): array {
        $t = static fn(string $en, string $sk, string $hu): string => $lang === 'sk' ? $sk : ($lang === 'hu' ? $hu : $en);
        $esc = static fn($s): string => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
        $num = static fn(int $n): string => number_format($n, 0, '', "\u{00A0}");
        $product = defined('KOPERNIQ_PRODUCT_NAME') ? KOPERNIQ_PRODUCT_NAME : '';

        $total = array_sum($f['deleted']);
        $hasDeleted = $total > 0;
        $hasRefused = !empty($f['refused']);

        if ($hasDeleted) {
            $headline = $t('Many records were deleted at once', 'Naraz sa zmazalo veľa záznamov', 'Egyszerre sok rekordot töröltek');
            $subjectTail = $t($num($total) . ' records deleted', 'zmazaných záznamov: ' . $num($total), $num($total) . ' rekord törölve');
        } else {
            $headline = $t('A mass delete was refused', 'Hromadné mazanie bolo zamietnuté', 'Egy tömeges törlést elutasítottak');
            $subjectTail = $t('mass delete refused', 'hromadné mazanie zamietnuté', 'tömeges törlés elutasítva');
        }
        $subject = $product . ': ' . $subjectTail;

        $when = ccrm_format_date(date('Y-m-d H:i', $f['ts']), $lang) . ' ' . date('T', $f['ts']);
        $who = $f['who'] !== '' ? $f['who'] : $t('unknown (no signed-in user)', 'neznámy (bez prihláseného používateľa)', 'ismeretlen (nincs bejelentkezett felhasználó)');
        $ip = $f['ip'] !== '' ? $f['ip'] : '-';

        $row = static function (string $label, string $valueHtml) use ($esc): string {
            return '<tr><td style="padding:6px 16px 6px 0;color:#64748b;vertical-align:top;white-space:nowrap">' . $esc($label)
                . '</td><td style="padding:6px 0;font-weight:bold">' . $valueHtml . '</td></tr>';
        };
        $rows = '';
        if ($f['title'] !== '') $rows .= $row($t('Installation', 'Inštalácia', 'Telepítés'), $esc($f['title']));
        $rows .= $row($t('Who', 'Kto', 'Ki'), $esc($who));
        $rows .= $row($t('When', 'Kedy', 'Mikor'), $esc($when));
        $rows .= $row($t('IP address', 'IP adresa', 'IP-cím'), $esc($ip));
        $rows .= $row($t('Result', 'Výsledok', 'Eredmény'),
            $esc($hasDeleted
                ? $t('Carried out: the records were deleted.', 'Vykonané: záznamy boli zmazané.', 'Végrehajtva: a rekordok törlődtek.')
                : $t('Refused: nothing was deleted.', 'Zamietnuté: nič sa nezmazalo.', 'Elutasítva: semmi sem törlődött.'))
            . ($hasDeleted && $hasRefused ? '<br>' . $esc($t('Part of the request was refused too.', 'Časť požiadavky bola aj zamietnutá.', 'A kérés egy részét is elutasították.')) : ''));

        $lists = '';
        if ($hasDeleted) {
            $lists .= '<p style="font-size:14px;color:#475569;margin:16px 0 4px">' . $esc($t('Deleted', 'Zmazané', 'Törölt')) . '</p><ul style="margin:0;padding-left:20px">';
            arsort($f['deleted']);
            foreach ($f['deleted'] as $table => $n) {
                $lists .= '<li style="margin:2px 0">' . $esc(ccrm_delete_alarm_entity_label((string)$table, $lang)) . ': <strong>' . $esc($num((int)$n)) . '</strong></li>';
            }
            $lists .= '</ul>';
        }
        if ($hasRefused) {
            $lists .= '<p style="font-size:14px;color:#475569;margin:16px 0 4px">' . $esc($t('Refused (kept safe)', 'Zamietnuté (ostalo zachované)', 'Elutasítva (megmaradt)')) . '</p><ul style="margin:0;padding-left:20px">';
            foreach ($f['refused'] as $table => $info) {
                $lists .= '<li style="margin:2px 0">' . $esc(ccrm_delete_alarm_entity_label((string)$table, $lang)) . ': <strong>'
                    . $esc($num((int)$info['requested'])) . '</strong> ' . $esc($t('of', 'z', '/')) . ' ' . $esc($num((int)$info['total'])) . '</li>';
            }
            $lists .= '</ul>';
        }

        $where = $t('Settings → Deleted records', 'Nastavenia → Zmazané záznamy', 'Beállítások → Törölt rekordok');
        $link = $f['appUrl'] !== ''
            ? '<a href="' . $esc($f['appUrl'] . '#settings/access/deleted') . '" style="color:#4f46e5">' . $esc($where) . '</a>'
            : $esc($where);
        $look = $hasDeleted
            ? $esc($t('To check what went and to restore it, open', 'Čo sa zmazalo a ako to obnoviť, nájdete v', 'Hogy mi törlődött, és hogyan állítható vissza, itt látja:')) . ' ' . $link . '.'
            : $esc($t('Nothing needs restoring. If this was not you or a colleague, look at', 'Nič netreba obnovovať. Ak to nebol niekto z vás, pozrite si', 'Semmit sem kell visszaállítani. Ha ez nem Ön vagy egy kolléga volt, nézze meg:')) . ' ' . $link . '.';

        $html = '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1e293b">'
            . '<h2 style="font-size:18px;margin:0 0 16px;color:#b91c1c">' . $esc($headline) . '</h2>'
            . '<table style="border-collapse:collapse;font-size:14px">' . $rows . '</table>'
            . $lists
            . '<p style="font-size:14px;margin:20px 0 0">' . $look . '</p>'
            . '<p style="font-size:12px;color:#94a3b8;margin:24px 0 0;border-top:1px solid #e2e8f0;padding-top:12px">'
            . $esc($t('You get this because you may manage users or settings. At most one such e-mail is sent per 10 minutes.',
                'Dostávate to, lebo môžete spravovať používateľov alebo nastavenia. Najviac jeden takýto e-mail za 10 minút.',
                'Azért kapja, mert kezelheti a felhasználókat vagy a beállításokat. Legfeljebb 10 percenként egy ilyen e-mail megy ki.'))
            . ' ' . $esc($product) . '</p></div>';

        return [$subject, $html];
    }
}
