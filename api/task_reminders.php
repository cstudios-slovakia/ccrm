<?php
/**
 * "Remind me" reminders for tasks.
 *
 * A task carries `email_reminders_json` — `{"<users.id>": <specs>}` (older rows are keyed by user name; both are read,
 * see ccrm_task_reminder_key_user()) — set from
 * the task drawers. A user's value is a list of specs
 * (`{"kind":"morning"|"1h"|"1d","anchor":"start"|"deadline"}` or a custom
 * `{"kind":"custom","anchor","amount","unit","direction","time"?}`, see
 * docs/TASK-NOTIFICATIONS.md C7); a legacy single string "morning"|"1h"|"1d"
 * still reads as one deadline-anchored preset. src/utils/taskReminders.ts
 * mirrors the schedule; keep the two in step.
 *
 * This file works out when each reminder is due and delivers it through
 * ccrm_task_notify_user() (api/task_notify.php: in-app, push and e-mail as the
 * user's notification settings allow) when that exists, else straight through
 * the SYSTEM outbound profile (Settings → Integrations).
 *
 * It runs from two places:
 *   - api/cron.php, when the host has a real cron calling it;
 *   - sync.php, opportunistically after a GET has been answered, throttled to
 *     one run a minute across every open browser — so reminders still go out on
 *     an install nobody set a cron up for, as long as someone has the CRM open.
 *
 * `task_reminder_log` makes delivery idempotent: a reminder is claimed with an
 * INSERT IGNORE before it is sent, so two overlapping runs cannot both send it,
 * and moving the task to another date or time earns a fresh reminder. The key
 * is (task, user, send time): two of one user's specs that land on the same
 * minute send one message, not two.
 */
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/task_done.php';
require_once __DIR__ . '/task_people.php';
require_once __DIR__ . '/mail_broker.php';
require_once __DIR__ . '/notifications_lib.php';
if (is_file(__DIR__ . '/task_notify.php')) {
    require_once __DIR__ . '/task_notify.php';
}

if (!defined('CCRM_TASK_REMINDER_MORNING')) {
    /** Local time a "morning" reminder goes out, and what a timeless anchor counts from. */
    define('CCRM_TASK_REMINDER_MORNING', '08:00');
    /** Seconds between two opportunistic runs triggered from sync.php. */
    define('CCRM_TASK_REMINDER_THROTTLE', 60);
    /** Largest amount a custom reminder may carry (any unit). */
    define('CCRM_TASK_REMINDER_AMOUNT_MAX', 99);
    /** Seconds an "after" reminder may run late before it is skipped. */
    define('CCRM_TASK_REMINDER_AFTER_GRACE', 86400);
}

/** The preset reminder choices, in the order the UI offers them. */
function ccrm_task_reminder_options(): array {
    return ['morning', '1h', '1d'];
}

/** One raw spec cleaned (legacy string or array), or null when it is not a valid reminder. */
function ccrm_task_reminder_normalize_spec($raw): ?array {
    if (is_string($raw)) {
        return in_array($raw, ccrm_task_reminder_options(), true) ? ['kind' => $raw, 'anchor' => 'deadline'] : null;
    }
    if (!is_array($raw)) return null;
    $kind = $raw['kind'] ?? null;
    $anchor = (($raw['anchor'] ?? null) === 'start') ? 'start' : 'deadline';
    if (is_string($kind) && in_array($kind, ccrm_task_reminder_options(), true)) {
        return ['kind' => $kind, 'anchor' => $anchor];
    }
    if ($kind !== 'custom') return null;
    $amount = $raw['amount'] ?? null;
    if (is_string($amount) && ctype_digit($amount)) $amount = (int)$amount;
    if (is_float($amount) && floor($amount) === $amount) $amount = (int)$amount;
    if (!is_int($amount) || $amount < 1 || $amount > CCRM_TASK_REMINDER_AMOUNT_MAX) return null;
    $unit = $raw['unit'] ?? null;
    if (!in_array($unit, ['minutes', 'hours', 'days', 'weeks'], true)) return null;
    $spec = [
        'kind' => 'custom',
        'anchor' => $anchor,
        'amount' => $amount,
        'unit' => $unit,
        'direction' => (($raw['direction'] ?? null) === 'after') ? 'after' : 'before',
    ];
    $time = $raw['time'] ?? null;
    if (($unit === 'days' || $unit === 'weeks') && is_string($time) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $time)) {
        $spec['time'] = $time;
    }
    return $spec;
}

/** Stable identity of a spec; matches taskReminderSpecKey() in the client. */
function ccrm_task_reminder_spec_key(array $spec): string {
    if (($spec['kind'] ?? '') !== 'custom') return $spec['kind'] . '@' . $spec['anchor'];
    return 'custom:' . $spec['amount'] . substr($spec['unit'], 0, 1) . ':' . $spec['direction'] . '@' . $spec['anchor']
        . (isset($spec['time']) ? '@' . $spec['time'] : '');
}

/**
 * A user's stored value (legacy string, or a list of specs) as a clean list,
 * duplicates dropped.
 */
function ccrm_task_reminder_specs($value): array {
    if ($value === null || $value === '') return [];
    $isList = is_array($value) && ($value === [] || array_keys($value) === range(0, count($value) - 1));
    $items = $isList ? $value : [$value];
    $out = [];
    foreach ($items as $item) {
        $spec = ccrm_task_reminder_normalize_spec($item);
        if (!$spec) continue;
        $out[ccrm_task_reminder_spec_key($spec)] = $spec;
    }
    return array_values($out);
}

/**
 * Clean an incoming `emailReminders` map: user name → legacy preset string or
 * a list of valid specs. Anything else is dropped. Returns the JSON to store,
 * or null when nothing is left. Used by every writer (sync, MCP, integrations)
 * so both shapes keep working.
 */
function ccrm_encode_task_reminders($raw): ?string {
    if (is_object($raw)) $raw = (array)$raw;
    if (!is_array($raw)) return null;
    $clean = [];
    foreach ($raw as $user => $value) {
        $user = trim((string)$user);
        if ($user === '' || mb_strlen($user) > 100) continue;
        if (is_string($value)) {
            // A legacy single preset stays a string, exactly as written.
            if (in_array($value, ccrm_task_reminder_options(), true)) $clean[$user] = $value;
            continue;
        }
        $specs = ccrm_task_reminder_specs(is_array($value) ? $value : null);
        if ($specs) $clean[$user] = $specs;
    }
    return $clean ? json_encode($clean, JSON_UNESCAPED_UNICODE) : null;
}

/** The stored map as the client expects it: an object, or null when empty. */
function ccrm_decode_task_reminders($stored) {
    if ($stored === null || $stored === '') return null;
    $map = json_decode((string)$stored, true);
    if (!is_array($map) || !$map) return null;
    return (object)$map;
}

/**
 * When one spec fires on a task, as local "YYYY-MM-DD HH:MM" strings:
 *   at    — when it goes out;
 *   until — after this it is no longer sent: the anchor for "before"
 *           reminders, 24 h late for "after" ones;
 *   anchor, anchorDate, hasTime — what it counts from, for the message.
 * Null when the anchor date is missing.
 *
 * A deadline is due at its time, or 23:59 when it has none. A start date has
 * no time: it counts from 08:00 and is over at the end of its day, like a
 * timeless deadline. Presets keep the old rules relative to the anchor ("1 hour
 * before" a timeless anchor goes out in the morning; "1 day before" goes out
 * the previous day at the anchor's time or in the morning; "in the morning" of
 * an anchor timed before 08:00 goes out an hour before it). Custom
 * minutes/hours count from the anchor's time, or 08:00 on a timeless anchor;
 * custom days/weeks go out at `time`, else the anchor's time, else 08:00.
 * Mirrors taskReminderSpecSchedule() in src/utils/taskReminders.ts.
 */
function ccrm_task_reminder_spec_schedule(array $task, array $spec): ?array {
    $isTime = function ($v) { return is_string($v) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $v); };
    $anchor = ($spec['anchor'] ?? 'deadline') === 'start' ? 'start' : 'deadline';
    $date = (string)($anchor === 'start' ? ($task['start_date'] ?? '') : ($task['deadline'] ?? ''));
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) return null;
    $time = ($anchor === 'deadline' && $isTime($task['deadline_time'] ?? null)) ? $task['deadline_time'] : null;
    $at = function (string $hm) use ($date) { return DateTimeImmutable::createFromFormat('Y-m-d H:i', $date . ' ' . $hm); };
    $end = $at($time ?? '23:59');
    $morning = $at(CCRM_TASK_REMINDER_MORNING);
    if (!$end || !$morning) return null;
    $base = $time !== null ? $end : $morning;
    $until = $end;

    switch ($spec['kind'] ?? '') {
        case '1h':
            $send = $time !== null ? $end->modify('-1 hour') : $morning;
            break;
        case '1d':
            $send = $base->modify('-1 day');
            break;
        case 'morning':
            // An anchor timed before the morning reminder would be late for it.
            $send = ($end <= $morning) ? $end->modify('-1 hour') : $morning;
            break;
        case 'custom':
            $sign = ($spec['direction'] ?? 'before') === 'after' ? '+' : '-';
            $amount = (int)($spec['amount'] ?? 0);
            if ($amount < 1) return null;
            $unit = $spec['unit'] ?? '';
            if ($unit === 'minutes' || $unit === 'hours') {
                $send = $base->modify($sign . ($amount * ($unit === 'hours' ? 60 : 1)) . ' minutes');
            } elseif ($unit === 'days' || $unit === 'weeks') {
                $day = $at($isTime($spec['time'] ?? null) ? $spec['time'] : ($time ?? CCRM_TASK_REMINDER_MORNING));
                if (!$day) return null;
                $send = $day->modify($sign . ($amount * ($unit === 'weeks' ? 7 : 1)) . ' days');
            } else {
                return null;
            }
            if ($sign === '+') $until = $send->modify('+' . CCRM_TASK_REMINDER_AFTER_GRACE . ' seconds');
            break;
        default:
            return null;
    }
    return [
        'at' => $send->format('Y-m-d H:i'),
        'until' => $until->format('Y-m-d H:i'),
        'anchor' => $anchor,
        'anchorDate' => $date,
        'hasTime' => $time !== null,
    ];
}

/**
 * Legacy single-preset schedule against the deadline (what a stored string
 * means). `due` is the deadline moment.
 */
function ccrm_task_reminder_schedule(string $deadline, ?string $time, string $when): ?array {
    $s = ccrm_task_reminder_spec_schedule(['deadline' => $deadline, 'deadline_time' => $time], ['kind' => $when, 'anchor' => 'deadline']);
    if (!$s) return null;
    return ['at' => $s['at'], 'due' => $s['until'], 'hasTime' => $s['hasTime']];
}

/** Subject and HTML body of one reminder, in the recipient's language. */
function ccrm_task_reminder_message(array $task, array $schedule, string $lang, ?string $leadName, string $appUrl, string $today): array {
    $t = function (string $en, string $sk, string $hu) use ($lang) {
        return $lang === 'sk' ? $sk : ($lang === 'hu' ? $hu : $en);
    };
    $esc = function ($s) { return htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8'); };

    // What the reminder counts from: the deadline, or the start date.
    $isStart = ($schedule['anchor'] ?? 'deadline') === 'start';
    $anchorDate = (string)($schedule['anchorDate'] ?? $task['deadline']);
    $dueDate = DateTimeImmutable::createFromFormat('Y-m-d', $anchorDate);
    $dateLabel = $dueDate ? ccrm_format_date($anchorDate, $lang) : $anchorDate;
    $tomorrow = date('Y-m-d', strtotime($today . ' +1 day'));
    $yesterday = date('Y-m-d', strtotime($today . ' -1 day'));
    if ($anchorDate === $today) {
        $dayWord = $t('today', 'dnes', 'ma');
    } elseif ($anchorDate === $yesterday) {
        $dayWord = $t('yesterday', 'včera', 'tegnap');
    } elseif ($anchorDate === $tomorrow) {
        $dayWord = $t('tomorrow', 'zajtra', 'holnap');
    } else {
        $dayWord = $dateLabel;
    }
    $when = $schedule['hasTime']
        ? $dayWord . ' ' . $t('at', 'o', '') . ' ' . $task['deadline_time']
        : $dayWord;
    $when = preg_replace('/\s+/', ' ', trim($when));
    if ($isStart) {
        $when = $t('starts', 'začína', 'kezdés:') . ' ' . $when;
    }

    $subject = $t('Reminder', 'Pripomienka', 'Emlékeztető') . ': ' . $task['title'] . ' — ' . $when;

    $priority = [
        'high' => $t('High', 'Vysoká', 'Magas'),
        'medium' => $t('Medium', 'Stredná', 'Közepes'),
        'low' => $t('Low', 'Nízka', 'Alacsony'),
    ][$task['priority']] ?? $task['priority'];

    $deadlineDate = DateTimeImmutable::createFromFormat('Y-m-d', (string)$task['deadline']);
    $rows = [];
    if ($isStart) {
        $rows[] = [$t('Starts', 'Začiatok', 'Kezdés'), $dateLabel];
    }
    $rows = array_merge($rows, [
        [$t('Due', 'Termín', 'Határidő'), ($deadlineDate ? $deadlineDate->format('j. n. Y') : (string)$task['deadline'])
            . (!empty($task['deadline_time']) ? ' ' . $task['deadline_time'] : '')],
        [$t('Priority', 'Priorita', 'Prioritás'), $priority],
        [$t('Status', 'Stav', 'Állapot'), $task['status']],
    ]);
    if ($leadName) {
        $rows[] = [$t('Client', 'Klient', 'Ügyfél'), $leadName];
    }

    $html = '<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#1e293b">'
        . '<p style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#64748b;margin:0 0 8px">'
        . $esc($t('Task reminder', 'Pripomienka úlohy', 'Feladat emlékeztető')) . '</p>'
        . '<h2 style="font-size:20px;margin:0 0 4px">' . $esc($task['title']) . '</h2>'
        . '<p style="font-size:14px;margin:0 0 16px;color:#4f46e5;font-weight:bold">' . $esc(mb_strtoupper(mb_substr($when, 0, 1)) . mb_substr($when, 1)) . '</p>'
        . '<table style="font-size:14px;border-collapse:collapse;margin:0 0 16px">';
    foreach ($rows as [$label, $value]) {
        $html .= '<tr><td style="padding:4px 16px 4px 0;color:#64748b">' . $esc($label) . '</td>'
            . '<td style="padding:4px 0;font-weight:bold">' . $esc($value) . '</td></tr>';
    }
    $html .= '</table>';
    if (trim((string)($task['description'] ?? '')) !== '') {
        $html .= '<p style="font-size:14px;line-height:1.5;margin:0 0 16px">' . nl2br($esc($task['description'])) . '</p>';
    }
    if ($appUrl !== '') {
        $taskHref = $esc($appUrl) . (!empty($task['id']) ? '#task-' . rawurlencode((string)$task['id']) : '#tasks');
        $html .= '<p style="margin:0 0 16px"><a href="' . $taskHref . '" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:14px;font-weight:bold">'
            . $esc($t(('Open ' . KOPERNIQ_PRODUCT_NAME), ('Otvoriť ' . KOPERNIQ_PRODUCT_NAME), (KOPERNIQ_PRODUCT_NAME . ' megnyitása'))) . '</a></p>';
    }
    $html .= '<p style="font-size:12px;color:#94a3b8;margin:0">'
        . $esc($t(
            'You receive this because you set a reminder on this task.',
            'Tento e-mail dostávate, pretože ste si pri úlohe nastavili pripomienku.',
            'Azért kapja ezt, mert emlékeztetőt állított be ehhez a feladathoz.'
        ))
        . '</p></div>';

    return [$subject, $html];
}

/**
 * Send every reminder that is due now. Returns a summary for cron output and
 * tests. `$now` is a local "YYYY-MM-DD HH:MM" override for tests.
 */
function ccrm_process_task_reminders(PDO $pdo, ?string $now = null): array {
    $summary = ['sent' => 0, 'failed' => 0, 'skipped' => null];
    $now = $now ?? date('Y-m-d H:i');
    $today = substr($now, 0, 10);

    // With the notification dispatcher (api/task_notify.php) a reminder still
    // reaches the sidebar and push without a mail server; without it, mail is
    // the only channel.
    $dispatch = function_exists('ccrm_task_notify_user');
    $config = ccrm_load_integrations_config($pdo);
    $mailConfigured = ccrm_system_mail_configured($config);
    if (!$dispatch && !$mailConfigured) {
        $summary['skipped'] = 'Outgoing mail server is not configured.';
        return $summary;
    }

    $settings = [];
    foreach ($pdo->query("SELECT `key`, `value` FROM `system_settings` WHERE `key` IN ('TASK_STATES', 'SYSTEM_LANGUAGE')") as $row) {
        $settings[$row['key']] = $row['value'];
    }
    $taskStates = json_decode($settings['TASK_STATES'] ?? '[]', true) ?: [];
    $taskStates = is_array($taskStates) ? array_values($taskStates) : [];
    $systemLang = $settings['SYSTEM_LANGUAGE'] ?? 'sk';

    // A custom reminder can sit up to 99 weeks (+ a day of grace) before or
    // after its anchor, so only tasks with a start date or deadline that close
    // to today can have one due.
    $reach = CCRM_TASK_REMINDER_AMOUNT_MAX * 7 + 2;
    $from = date('Y-m-d', strtotime($today . ' -' . $reach . ' days'));
    $to = date('Y-m-d', strtotime($today . ' +' . $reach . ' days'));
    $stmt = $pdo->prepare(
        "SELECT t.`id`, t.`title`, t.`description`, t.`priority`, t.`status`, t.`start_date`, t.`deadline`, t.`deadline_time`,
                t.`email_reminders_json`, l.`name` AS lead_name
           FROM `tasks` t
           LEFT JOIN `leads` l ON l.`id` = t.`related_lead_id`
          WHERE t.`archived` = 0
            AND " . ccrm_sql_real_tasks('t') . "
            AND IFNULL(t.`external_source`, '') <> 'clickup'
            AND t.`email_reminders_json` IS NOT NULL AND t.`email_reminders_json` <> ''
            AND (t.`deadline` BETWEEN ? AND ? OR t.`start_date` BETWEEN ? AND ?)"
    );
    $stmt->execute([$from, $to, $from, $to]);
    $tasks = $stmt->fetchAll(PDO::FETCH_ASSOC);
    if (!$tasks) return $summary;

    // Same shape as ccrm_notif_load_users() rows, which ccrm_task_notify_user() takes.
    // Keyed by users.id: a stored reminder key is an id (or a legacy name that resolves to one).
    $users = [];
    foreach ($pdo->query("SELECT `id`, `name`, `email`, `metadata_json` FROM `users`") as $u) {
        $meta = json_decode((string)($u['metadata_json'] ?? ''), true);
        $lang = is_array($meta) ? ($meta['language'] ?? null) : null;
        $users[(string)$u['id']] = [
            'id' => (string)$u['id'],
            'name' => (string)$u['name'],
            'email' => trim((string)$u['email']),
            'lang' => in_array($lang, ['en', 'sk', 'hu'], true) ? $lang : $systemLang,
        ];
    }

    // Run from cron there is no request to read a host from; ccrm_app_base_url()
    // remembers the address users sign in through.
    $appUrl = ccrm_app_base_url($pdo);
    // The log row carries the recipient's id beside the name (the label) when the column exists.
    $logHasUserId = false;
    try { $logHasUserId = (bool)$pdo->query("SHOW COLUMNS FROM `task_reminder_log` LIKE 'user_id'")->fetch(); } catch (\Throwable $e) {}
    $claim = $logHasUserId
        ? $pdo->prepare("INSERT IGNORE INTO `task_reminder_log` (`task_id`, `user_name`, `user_id`, `scheduled_for`, `status`) VALUES (?, ?, ?, ?, 'sending')")
        : $pdo->prepare("INSERT IGNORE INTO `task_reminder_log` (`task_id`, `user_name`, `scheduled_for`, `status`) VALUES (?, ?, ?, 'sending')");
    // Already logged for this person (a rename between two runs changes the name, not the id).
    $seen = $logHasUserId
        ? $pdo->prepare("SELECT 1 FROM `task_reminder_log` WHERE `task_id` = ? AND `scheduled_for` = ? AND (`user_id` = ? OR (`user_id` IS NULL AND `user_name` = ?)) LIMIT 1")
        : null;
    $finish = $logHasUserId
        ? $pdo->prepare("UPDATE `task_reminder_log` SET `status` = ?, `error` = ? WHERE `task_id` = ? AND `user_id` = ? AND `scheduled_for` = ?")
        : $pdo->prepare("UPDATE `task_reminder_log` SET `status` = ?, `error` = ? WHERE `task_id` = ? AND `user_name` = ? AND `scheduled_for` = ?");

    foreach ($tasks as $task) {
        $status = (string)$task['status'];
        if (ccrm_task_status_is_done($status, $taskStates)) continue;
        $map = json_decode((string)$task['email_reminders_json'], true);
        if (!is_array($map)) continue;

        $handled = [];
        foreach ($map as $reminderKey => $value) {
            // An id key, or a legacy name key that resolves to exactly one user; anything
            // else (a deleted user, an ambiguous name) is skipped, never guessed.
            $recipientId = ccrm_task_reminder_key_user($pdo, (string)$reminderKey);
            $recipient = $recipientId !== null ? ($users[$recipientId] ?? null) : null;
            if (!$recipient || isset($handled[$recipientId])) continue;
            $handled[$recipientId] = true;
            $userName = $recipient['name'];
            $logWho = $logHasUserId ? $recipientId : $userName;
            $hasEmail = (bool)filter_var($recipient['email'], FILTER_VALIDATE_EMAIL);
            // Without the dispatcher, e-mail is the only way to reach the user.
            if (!$dispatch && !$hasEmail) continue;

            foreach (ccrm_task_reminder_specs($value) as $spec) {
                $schedule = ccrm_task_reminder_spec_schedule($task, $spec);
                // Due, and not past its window: a "before" reminder for an
                // anchor already over, or an "after" one more than a day late
                // (cron down, say), is noise, not help.
                if (!$schedule || $now < $schedule['at'] || $now >= $schedule['until']) continue;

                if ($seen) {
                    $seen->execute([$task['id'], $schedule['at'], $recipientId, $userName]);
                    if ($seen->fetchColumn()) continue;
                }
                $claim->execute($logHasUserId ? [$task['id'], $userName, $recipientId, $schedule['at']] : [$task['id'], $userName, $schedule['at']]);
                if ($claim->rowCount() === 0 && $logHasUserId) {
                    // Nothing is logged for this person (checked above), so the key (task, name, time) is held by
                    // someone whose name the collation calls equal ("David" / "Dávid"): claim under a distinct label.
                    $claim->execute([$task['id'], mb_substr($userName . ' #' . $recipientId, 0, 100), $recipientId, $schedule['at']]);
                }
                if ($claim->rowCount() === 0) continue; // already sent, or another run has it

                try {
                    [$subject, $html] = ccrm_task_reminder_message($task, $schedule, $recipient['lang'], $task['lead_name'] ?? null, $appUrl, $today);
                    $logStatus = 'sent';
                    if ($dispatch) {
                        $result = ccrm_task_notify_user($pdo, $recipient, [
                            'kind' => 'task_reminder',
                            'taskId' => (string)$task['id'],
                            'title' => (string)$task['title'],
                            'body' => $subject,
                            'url' => '#task-' . rawurlencode((string)$task['id']),
                            'actorName' => '',
                            'priority' => $task['priority'] ?? null,
                            'emailSubject' => $subject,
                            'emailHtml' => $html,
                            'immediateEmail' => true,
                        ]);
                        // Every channel turned off in the user's settings.
                        if (is_array($result) && !in_array(true, $result, true)) $logStatus = 'skipped';
                    } else {
                        ccrm_send_system_mail($config, $recipient['email'], $subject, $html);
                    }
                    $finish->execute([$logStatus, null, $task['id'], $logWho, $schedule['at']]);
                    if ($logStatus === 'sent') $summary['sent']++;
                } catch (\Throwable $e) {
                    // Kept as failed rather than retried every minute until the
                    // window closes, which would hammer a misconfigured server.
                    $finish->execute(['failed', mb_substr($e->getMessage(), 0, 500), $task['id'], $logWho, $schedule['at']]);
                    $summary['failed']++;
                    error_log('[ccrm task reminders] ' . $task['id'] . ' → ' . $userName . ': ' . $e->getMessage());
                }
            }
        }
    }
    return $summary;
}

/**
 * Run the reminders at most once per CCRM_TASK_REMINDER_THROTTLE seconds across
 * all requests. The stamp lives in a lock file rather than `system_settings`:
 * that table is part of sync.php's data-version checksum, so touching it every
 * minute would make every open browser refetch the whole dataset. Never throws.
 */
function ccrm_maybe_process_task_reminders(PDO $pdo): void {
    $fh = null;
    try {
        $file = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'ccrm-task-reminders-' . md5(__DIR__) . '.stamp';
        $fh = @fopen($file, 'c+');
        if (!$fh || !flock($fh, LOCK_EX | LOCK_NB)) return; // another request is on it
        $last = (int)stream_get_contents($fh);
        if (time() - $last < CCRM_TASK_REMINDER_THROTTLE) return;
        ftruncate($fh, 0);
        rewind($fh);
        fwrite($fh, (string)time());
        fflush($fh);
        ccrm_process_task_reminders($pdo);
    } catch (\Throwable $e) {
        error_log('[ccrm task reminders] ' . $e->getMessage());
    } finally {
        if ($fh) {
            flock($fh, LOCK_UN);
            fclose($fh);
        }
    }
}

/**
 * Mail headers that set the message's own importance. Outlook, Apple Mail and
 * Thunderbird read them (Outlook shows a red "!" for high, a blue down arrow
 * for low); Gmail ignores them, so the body also shows the priority as a badge.
 *
 * Mail has high / normal / low, which maps one to one onto the task levels.
 * Medium is "normal", which is what a message without these headers already
 * is, so it sends none.
 */
function ccrm_task_priority_mail_headers(?string $priority): array {
    if ($priority === 'high') {
        return [
            'X-Priority' => '1 (Highest)',
            'X-MSMail-Priority' => 'High',
            'Importance' => 'High',
        ];
    }
    if ($priority === 'low') {
        return [
            'X-Priority' => '5 (Lowest)',
            'X-MSMail-Priority' => 'Low',
            'Importance' => 'Low',
        ];
    }
    return [];
}

/*
 * Task assigned / completed notifications (e-mail, push, sidebar) are delivered by the
 * dispatcher in api/task_notify.php, which follows each user's notification preferences
 * (docs/TASK-NOTIFICATIONS.md). The old direct senders that lived here are gone.
 */
require_once __DIR__ . '/task_notify.php';

/**
 * Tell the owner and assignees of a task that was just created, whatever created
 * it: a workflow, the voice assistant, an MCP client or the integration API. Those
 * creators write straight to the tables and call this with the new id, so the
 * task is read back in the shape ccrm_task_notify_task_created() expects (sync.php
 * and recurring_tasks.php call that directly). A task created as already finished
 * notifies nobody. Never throws: a failed notification must not fail the write.
 */
function ccrm_notify_new_task_assignees(PDO $pdo, string $taskId, ?string $actorName = null): void {
    try {
        // `task_kind IS NULL` is ccrm_sql_real_tasks(), written out because not
        // every caller has recurring_tasks.php or schema.php loaded.
        $stmt = $pdo->prepare(
            "SELECT *
               FROM `tasks` WHERE `id` = ? AND `task_kind` IS NULL LIMIT 1" /* recurring-template: notify reads one just-created real task */
        );
        $stmt->execute([$taskId]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$row || !empty($row['completed_at'])) return;

        $people = ccrm_task_people_item($pdo, $row, ccrm_task_assignee_rows($pdo, [$taskId])[$taskId] ?? []);

        ccrm_task_notify_task_created($pdo, [
            'id' => $row['id'],
            'title' => $row['title'],
            'description' => $row['description'],
            'priority' => $row['priority'],
            'deadline' => $row['deadline'],
            'deadlineTime' => $row['deadline_time'],
            'owner' => $people['owner'],
            'ownerId' => $people['ownerId'],
            'createdBy' => $people['createdBy'],
            'createdById' => $people['createdById'],
            'relatedLeadId' => $row['related_lead_id'],
            'assignedUsers' => $people['assignedUsers'],
            'assigneeIds' => $people['assigneeIds'],
        ], $actorName ?? $people['createdBy']);
    } catch (\Throwable $e) {
        error_log('[ccrm new task notification] ' . $taskId . ': ' . $e->getMessage());
    }
}
