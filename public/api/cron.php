<?php
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/workflows_engine.php';
require_once __DIR__ . '/task_reminders.php';
require_once __DIR__ . '/recurring_tasks.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    http_response_code(503);
    echo json_encode(['success' => false, 'message' => (KOPERNIQ_PRODUCT_NAME . ' is not installed.')]);
    exit;
}
require_once $configFile;

try {
    $pdo = get_db_connection();
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Database connection failed.']);
    exit;
}

// Run as a PHP file (a host's "run a PHP script" cron, or `php api/cron.php`): there is
// no HTTP request, so only someone already on the server can start it and no token is
// asked for. A web request always sets REQUEST_METHOD, so this can't be reached over HTTP.
$ccrmCronFromCli = !isset($_SERVER['REQUEST_METHOD'])
    && (PHP_SAPI === 'cli' || PHP_SAPI === 'phpdbg' || strncmp(PHP_SAPI, 'cgi', 3) === 0);
$isCli = $ccrmCronFromCli;
if ($ccrmCronFromCli) {
    // Code below reads the host from the request (SMTP greeting name, links); give it the
    // app's stored address so a CLI run behaves like the URL call.
    require_once __DIR__ . '/auth.php';
    $appBase = function_exists('ccrm_app_base_url') ? ccrm_app_base_url($pdo, false) : '';
    $appHost = $appBase !== '' ? (string)parse_url($appBase, PHP_URL_HOST) : '';
    if ($appHost !== '') {
        $_SERVER['HTTP_HOST'] = $_SERVER['SERVER_NAME'] = $appHost;
        if (parse_url($appBase, PHP_URL_SCHEME) === 'https') {
            $_SERVER['HTTPS'] = 'on';
        }
    }
}

// `php api/cron.php --trigger-wa=<account>`: run only the reactive WhatsApp triggers.
if ($ccrmCronFromCli && !empty($argv) && is_array($argv)) {
    foreach ($argv as $arg) {
        if (str_starts_with((string)$arg, '--trigger-wa=')) {
            $waAcc = trim(substr((string)$arg, strlen('--trigger-wa=')));
            try {
                require_once __DIR__ . '/marveen/marveen_lib.php';
                $res = ccrm_marveen_process_event_triggers($pdo, $waAcc !== '' ? $waAcc : null);
                echo json_encode(array_merge(['success' => true, 'mode' => 'wa_reactive_trigger'], $res));
            } catch (Throwable $e) {
                if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
                echo json_encode(['success' => false, 'error' => $e->getMessage()]);
            }
            exit;
        }
    }
}

// The token may arrive in a header (preferred: `curl -H "X-Cron-Token: ..."`, or
// Authorization: Bearer) or as ?token= for hosts whose cron can only visit a URL
// (VULN-07: URLs end up in access logs, so use a header where the host allows it).
$token = trim((string)($_SERVER['HTTP_X_CRON_TOKEN'] ?? ''));
if ($token === '') {
    $authHeader = trim((string)($_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '')));
    if ($authHeader !== '' && preg_match('/^Bearer\s+(.+)$/i', $authHeader, $m)) {
        $token = trim($m[1]);
    }
}
if ($token === '') {
    $token = (string)($_GET['token'] ?? '');
}
$autoConfig = ccrm_load_automation_config($pdo);
$configuredToken = (string)($autoConfig['cronToken'] ?? '');

// Token verification (constant-time, and an unset token never matches).
if (!$ccrmCronFromCli && ($configuredToken === '' || $token === '' || !hash_equals($configuredToken, $token))) {
    // Not the cron token: fall back to a signed-in ADMIN session. That path runs the
    // whole automation pipeline, so it is not open to every user, and it must be a
    // POST so a cross-site link or image cannot trigger it with the session cookie.
    require_once __DIR__ . '/auth.php';
    $sessionUser = ccrm_current_user();
    if (!$sessionUser) {
        http_response_code(401);
        echo json_encode(['success' => false, 'message' => 'Unauthorized. Invalid token.']);
        exit;
    }
    if (!ccrm_is_admin($sessionUser) || ($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') {
        http_response_code(403);
        echo json_encode(['success' => false, 'message' => 'Forbidden.']);
        exit;
    }
}

// 1. Process Timer Triggers
//
// "When did this timer last fire" is the last timer row it put on the queue, not
// its last execution log: the log is written at the end of a run, so a run that
// threw before logging, or one still waiting behind a backlog, made every cron
// tick think the timer had never fired and enqueue it again. Queue rows are kept
// (marked completed/failed), so they are the stored record of each fire. The log
// still counts, so a manual run keeps resetting the clock as it did before.
// A named lock keeps two overlapping cron calls from both enqueuing the same fire.
$timerLock = false;
try {
    $timerLock = (int)$pdo->query("SELECT GET_LOCK('ccrm_workflow_timers', 0)")->fetchColumn() === 1;
} catch (Throwable $e) {
    $timerLock = true; // no named locks on this server: run unguarded, as before
}
if ($timerLock) try {
    $stmt = $pdo->prepare("SELECT * FROM `workflows` WHERE `trigger_type` = 'timer' AND `is_active` = 1");
    $stmt->execute();
    $timerWorkflows = $stmt->fetchAll(PDO::FETCH_ASSOC);

    $lastFireStmt = $pdo->prepare(
        "SELECT (SELECT MAX(`created_at`) FROM `workflow_queue` WHERE `workflow_id` = ? AND `trigger_event_type` = 'timer') AS `last_queued`,
                (SELECT MAX(`created_at`) FROM `workflow_logs` WHERE `workflow_id` = ?) AS `last_logged`,
                NOW() AS `db_now`"
    );

    foreach ($timerWorkflows as $wf) {
        $config = json_decode($wf['trigger_config_json'] ?? '{}', true) ?: [];
        $intervalMinutes = (int)($config['interval_minutes'] ?? 60);
        if ($intervalMinutes <= 0) $intervalMinutes = 60;

        // All three timestamps come from MySQL, so PHP's time zone cannot skew them.
        $lastFireStmt->execute([$wf['id'], $wf['id']]);
        $fire = $lastFireStmt->fetch(PDO::FETCH_ASSOC) ?: [];
        $shouldTrigger = ccrm_timer_workflow_due(
            $fire['last_queued'] ?? null,
            $fire['last_logged'] ?? null,
            (string)($fire['db_now'] ?? date('Y-m-d H:i:s')),
            $intervalMinutes
        );

        if ($shouldTrigger) {
            $payload = [
                'triggered_at' => date('Y-m-d H:i:s'),
                'interval_minutes' => $intervalMinutes
            ];
            $ins = $pdo->prepare("
                INSERT INTO `workflow_queue` (`workflow_id`, `trigger_event_type`, `payload_json`, `status`)
                VALUES (?, 'timer', ?, 'pending')
            ");
            $ins->execute([$wf['id'], json_encode($payload)]);
        }
    }
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
} finally {
    try { $pdo->query("SELECT RELEASE_LOCK('ccrm_workflow_timers')"); } catch (Throwable $e) {}
}

// 2. Task e-mail reminders ("Notify me by e-mail" in the task drawer)
$taskReminders = null;
try {
    $taskReminders = ccrm_process_task_reminders($pdo);
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// 2. Meeting-room reminders, 15 minutes before a booking
$roomReminders = null;
try {
    require_once __DIR__ . '/rooms_lib.php';
    $roomReminders = ccrm_rooms_process_reminders($pdo);
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// 2. Task notifications: due-today / overdue notices, daily digest, then the e-mail queue
$taskNotifications = null;
try {
    require_once __DIR__ . '/task_notify.php';
    $taskNotifications = ccrm_task_notify_run($pdo);
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// 2. Recurring task generation
$recurringTasks = null;
try {
    $recurringTasks = ccrm_process_recurring_tasks($pdo);
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// 2b. Support Ticket IMAP Polling
$ticketPollResult = null;
try {
    require_once __DIR__ . '/tickets.php';
    $ticketPollResult = ccrm_poll_ticket_imap($pdo, false);
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// 2c. Background mail filing: read every company mailbox and every user's mailbox and
// file mail from or to a known customer onto that customer's timeline (api/mail_filing.php).
// Bounded by time and message count; a broken mailbox is recorded, never fatal.
$mailFiling = null;
try {
    require_once __DIR__ . '/mail_filing.php';
    $mailFiling = ccrm_run_mail_filing($pdo);
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// 2d. Public holidays for time tracking: refresh this year and next (SK, HU) from
// Nager.Date, at most once a month (api/holidays_lib.php). A dead API is not fatal.
$holidayRefresh = null;
try {
    require_once __DIR__ . '/holidays_lib.php';
    $holidayRefresh = ccrm_holidays_refresh_cron($pdo);
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// PHASE5-PURGE: drop time_activity rows older than the retention. Cron only — never ?probe=1.
$activityPurge = null;
try {
    require_once __DIR__ . '/schema.php';
    if (function_exists('ccrm_apply_schema')) {
        ccrm_apply_schema($pdo);
    }
    require_once __DIR__ . '/time_tracker_lib.php';
    $activityPurge = ccrm_tta_purge($pdo);
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// Recycle bin (docs/SYNC-SAFETY.md phase 2): snapshots of deleted records older than 30 days are dropped
// (the tombstone stays). Cron only, never the poll, never a migration. It runs in the first ten minutes
// of every sixth hour (the cron fires every minute, the prune is idempotent) and keeps NO stamp: a stamp
// in system_settings would change the data version and make every open tab refetch everything.
try {
    if ((int)date('G') % 6 === 0 && (int)date('i') < 10) {
        require_once __DIR__ . '/deleted_records_restore.php';
        ccrm_prune_deleted_records($pdo);
    }
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// 2d2. Time tracking rate card (docs/TIME-TRACKING-V2.md D4.3): once a day, recompute the monthly
// rate of the current and previous month for every monthly employee, which re-prices a month whose
// leave, salary or holidays changed since its last entry. Equal inputs write nothing.
$rateCard = null;
try {
    require_once __DIR__ . '/time_rate_card.php';
    $rateCard = ccrm_tt_rate_card_cron($pdo);
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// 2d3. Time tracking presence (docs/TIME-TRACKING-V2.md D7.3, D7.5, A4.2): every run (every minute),
// settle every user with a timer item (automatic pause, expiry, autoStopAt) and send the presence
// pushes; stamps TT_CRON_LAST_RUN for the "cron not running" warning in Settings.
$presencePass = null;
try {
    require_once __DIR__ . '/time_presence_cron.php';
    $presencePass = ccrm_tt_presence_cron_pass($pdo);
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// 2e. Autonomous AI Agent Connectors heartbeat (Marveen + CCRM MCP)
$agentTicks = null;
try {
    require_once __DIR__ . '/marveen/marveen_lib.php';
    if (function_exists('ccrm_marveen_run_autonomous_ticks')) {
        $agentTicks = ccrm_marveen_run_autonomous_ticks($pdo);
    }
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// 2f. ClickUp linked-project task mirror (throttled fallback beside webhooks; api/clickup_lib.php)
$clickupSync = null;
try {
    require_once __DIR__ . '/clickup_lib.php';
    $clickupSync = ccrm_clickup_cron_tick($pdo);
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// 3. Process Workflow Queue
try {
    ccrm_process_workflow_queue($pdo);

    // 4. Newsletter queue: one batch (20 s budget) after the other jobs. A newsletter error must
    // never break the cron run; the worker pauses its own campaign when SMTP fails (api/newsletter_send.php).
    $newsletter = null;
    try {
        require_once __DIR__ . '/newsletter_send.php';
        $newsletter = ccrm_newsletter_tick($pdo);
    } catch (Throwable $e) {
        if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
    }

    echo json_encode([
        'success' => true,
        'message' => 'Queue processed successfully.',
        'taskReminders' => $taskReminders,
        'roomReminders' => $roomReminders,
        'taskNotifications' => $taskNotifications,
        'ticketPoll' => $ticketPollResult,
        'holidayRefresh' => $holidayRefresh,
        'activityPurge' => $activityPurge,
        'rateCard' => $rateCard,
        'presence' => $presencePass,
        'clickupSync' => $clickupSync,
        'newsletter' => $newsletter,
        'agentTicks' => $agentTicks,
        'mailFiling' => $mailFiling === null ? null : [
            'ran' => $mailFiling['ran'] ?? false,
            'seen' => $mailFiling['seen'] ?? 0,
            'filed' => $mailFiling['filed'] ?? 0,
            'errors' => $mailFiling['errors'] ?? 0,
        ],
    ]);
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Queue processing failed.']);
}

// 5. Post-response automated backup scheduler (runs AFTER JSON is flushed; fail-soft).
if (function_exists('fastcgi_finish_request')) {
    @fastcgi_finish_request();
}
try {
    $bkpScript = is_dir(dirname(__DIR__) . '/scripts/backup')
        ? dirname(__DIR__) . '/scripts/backup/auto_backup.php'
        : dirname(__DIR__, 2) . '/scripts/backup/auto_backup.php';
    if (is_file($bkpScript)) {
        require_once $bkpScript;
        if (function_exists('ccrm_backup_run_scheduler')) {
            ccrm_backup_run_scheduler($pdo, ['trigger' => 'cron']);
        }
    }
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}

// 6. Post-response security watchdogs (fail-soft, NEVER bumps DATA_VERSION):
//    - 15-minute File-Integrity Monitoring (FIM) scan
//    - 7-day Backup Canary self-test
try {
    $nowUtcTs = time();
    $parseUtc = static function (?string $dt): ?int {
        if ($dt === null || trim($dt) === '') return null;
        try {
            return (new DateTimeImmutable(trim($dt), new DateTimeZone('UTC')))->getTimestamp();
        } catch (Throwable $e) {
            return null;
        }
    };

    // 15-min FIM scan
    $fimEnabled = true;
    $lastFimTs = null;
    try {
        $fStmt = $pdo->query("SELECT `file_watchdog_enabled`, `last_file_scan_at` FROM `security_policies` WHERE `id` = 1 LIMIT 1");
        $fRow = $fStmt ? $fStmt->fetch(PDO::FETCH_ASSOC) : false;
        if (is_array($fRow)) {
            $fimEnabled = !isset($fRow['file_watchdog_enabled']) || !empty($fRow['file_watchdog_enabled']);
            $lastFimTs = $parseUtc($fRow['last_file_scan_at'] ?? null);
        }
    } catch (Throwable $e) {}

    if ($fimEnabled && ($lastFimTs === null || ($nowUtcTs - $lastFimTs) >= 900)) {
        $fimLib = __DIR__ . '/file_integrity_lib.php';
        if (is_file($fimLib)) {
            require_once $fimLib;
            if (function_exists('ccrm_fim_scan')) {
                ccrm_fim_scan($pdo, null, true);
            }
        }
    }

    // 7-day Backup Canary self-test
    $lastCanaryTs = null;
    try {
        $cStmt = $pdo->query("SELECT `checked_at` FROM `backup_canary_runs` ORDER BY `id` DESC LIMIT 1");
        $cVal = $cStmt ? $cStmt->fetchColumn() : false;
        if (is_string($cVal) && $cVal !== '') {
            $lastCanaryTs = $parseUtc($cVal);
        }
    } catch (Throwable $e) {}

    if ($lastCanaryTs === null || ($nowUtcTs - $lastCanaryTs) >= 604800) {
        $canaryScript = is_dir(dirname(__DIR__) . '/scripts/backup')
            ? dirname(__DIR__) . '/scripts/backup/backup_canary.php'
            : dirname(__DIR__, 2) . '/scripts/backup/backup_canary.php';
        if (is_file($canaryScript)) {
            require_once $canaryScript;
            if (function_exists('ccrm_backup_run_canary')) {
                ccrm_backup_run_canary($pdo);
            }
        }
    }
} catch (Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
}
