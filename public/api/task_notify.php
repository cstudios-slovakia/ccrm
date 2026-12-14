<?php
/**
 * Task notifications: one dispatcher for every task event (docs/TASK-NOTIFICATIONS.md, Part C).
 *
 *  - Catalog, presets and per-user preferences (`notification_prefs`): which event reaches a user
 *    on which channel (in-app sidebar, browser push, e-mail).
 *  - ccrm_task_notify_user() / ccrm_task_notify_users(): deliver one event through the channels the
 *    recipient's preferences allow. E-mail goes through `notification_email_queue` so a save never
 *    waits on SMTP, "smart e-mail" can drop a mail whose in-app twin was read, and several pending
 *    mails for one user leave as one message.
 *  - ccrm_task_notify_after_save(): the task save path's diff (assigned, unassigned, status,
 *    completed, priority, dates, tags, mentions), called once from sync.php.
 *  - ccrm_task_notify_daily(): due-today and overdue notices and the daily digest, once each via
 *    `notification_event_log`.
 *  - ccrm_task_notify_maybe_run(): the queue + daily job, from cron.php and opportunistically from
 *    sync.php (throttled like the reminder runner).
 *
 * Every function is guarded with function_exists(): `php kprnq update` can load both api/ and
 * public/api/ in one process. No migration code lives here (the tables are in schema.php).
 */
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/notifications_lib.php';
require_once __DIR__ . '/task_people.php';

if (!defined('CCRM_TASK_NOTIFY_THROTTLE')) {
    /** Seconds between two opportunistic queue/daily runs triggered from sync.php. */
    define('CCRM_TASK_NOTIFY_THROTTLE', 60);
    /** Seconds a "smart" event e-mail waits for the in-app notification to be read. */
    define('CCRM_TASK_NOTIFY_SMART_DELAY', 600);
    define('CCRM_TASK_NOTIFY_MAX_ATTEMPTS', 3);
    define('CCRM_TASK_NOTIFY_HISTORY_DAYS', 30);
    /** Hours after digestTime during which a missed digest is still sent (cron down, nobody online). */
    define('CCRM_TASK_NOTIFY_DIGEST_WINDOW_HOURS', 4);
}

/* ------------------------------------------------------------------ catalog & preferences */

if (!function_exists('ccrm_task_notify_catalog')) {
    /**
     * Event id => [group, supported channels, recommended defaults inapp/push/email]. C1.
     *
     * @return array<string, array{0:string,1:string[],2:array{0:bool,1:bool,2:bool}}>
     */
    function ccrm_task_notify_catalog(): array {
        $all = ['inapp', 'push', 'email'];
        $rp = ['inapp', 'push'];
        return [
            'task_assigned' => ['me', $all, [true, true, true]],
            'task_unassigned' => ['me', $all, [true, false, false]],
            'mention' => ['me', $all, [true, true, true]],
            'task_comment' => ['watching', $all, [true, true, false]],
            'task_status' => ['watching', $all, [true, false, false]],
            'task_completed' => ['watching', $all, [true, true, true]],
            'task_priority' => ['watching', $all, [true, false, false]],
            'task_dates' => ['watching', $all, [true, false, false]],
            'task_tags' => ['watching', $all, [true, false, false]],
            'task_due_today' => ['deadlines', $all, [true, true, false]],
            'task_overdue' => ['deadlines', $all, [true, false, false]],
            'task_reminder' => ['deadlines', $all, [true, true, true]],
            'daily_digest' => ['digest', ['email'], [false, false, true]],
            // Meeting rooms (api/rooms_lib.php): in-app and push only, no e-mail.
            'room_reminder' => ['rooms', $rp, [true, true, false]],
            'room_cancelled' => ['rooms', $rp, [true, true, false]],
            'room_attendee' => ['rooms', $rp, [true, true, false]],
            'room_disabled' => ['rooms', $rp, [true, true, false]],
        ];
    }
}

if (!function_exists('ccrm_task_notify_channels')) {
    function ccrm_task_notify_channels(): array {
        return ['inapp', 'push', 'email'];
    }
}

if (!function_exists('ccrm_task_notify_events')) {
    /** The catalog as the API returns it (C5): [{id, group, channels}]. */
    function ccrm_task_notify_events(): array {
        $out = [];
        foreach (ccrm_task_notify_catalog() as $id => [$group, $channels]) {
            $out[] = ['id' => $id, 'group' => $group, 'channels' => $channels];
        }
        return $out;
    }
}

if (!function_exists('ccrm_task_notify_default_options')) {
    /** C3. */
    function ccrm_task_notify_default_options(): array {
        return [
            'emailLowPriorityAssigned' => false,
            'smartEmail' => true,
            'digestTime' => '08:00',
            'digestWeekdaysOnly' => true,
            'autoFollowCreated' => true,
            'autoFollowCommented' => true,
        ];
    }
}

if (!function_exists('ccrm_task_notify_presets')) {
    /**
     * Events map per preset (C2). Channels an event does not support are always false.
     *
     * @return array<string, array<string, array{inapp:bool,push:bool,email:bool}>>
     */
    function ccrm_task_notify_presets(): array {
        $catalog = ccrm_task_notify_catalog();
        $keepInFocused = ['task_assigned', 'mention', 'task_due_today', 'task_reminder', 'daily_digest', 'room_reminder'];
        $presets = ['recommended' => [], 'focused' => [], 'all' => [], 'minimal' => []];
        foreach ($catalog as $id => [$group, $channels, $def]) {
            $has = static fn(string $ch): bool => in_array($ch, $channels, true);
            $recommended = [
                'inapp' => $has('inapp') && $def[0],
                'push' => $has('push') && $def[1],
                'email' => $has('email') && $def[2],
            ];
            $inappOnly = ['inapp' => $has('inapp'), 'push' => false, 'email' => false];
            $presets['recommended'][$id] = $recommended;
            $presets['focused'][$id] = in_array($id, $keepInFocused, true) ? $recommended : $inappOnly;
            $presets['all'][$id] = ['inapp' => $has('inapp'), 'push' => $has('push'), 'email' => $has('email')];
            $minimal = $inappOnly;
            if ($id === 'task_reminder') {
                $minimal['email'] = true;
            }
            $presets['minimal'][$id] = $minimal;
        }
        return $presets;
    }
}

if (!function_exists('ccrm_task_notify_default_prefs')) {
    function ccrm_task_notify_default_prefs(): array {
        return [
            'version' => 1,
            'preset' => 'recommended',
            'events' => ccrm_task_notify_presets()['recommended'],
            'options' => ccrm_task_notify_default_options(),
        ];
    }
}

if (!function_exists('ccrm_task_notify_merge_prefs')) {
    /**
     * Stored (possibly partial or older) prefs merged over the defaults: a named preset starts from
     * that preset's map, `custom` from recommended, so an event added later gets its default.
     * Unknown events/channels are dropped, unsupported channels forced off. Never throws.
     */
    function ccrm_task_notify_merge_prefs(?array $stored): array {
        $presets = ccrm_task_notify_presets();
        $catalog = ccrm_task_notify_catalog();
        $stored = is_array($stored) ? $stored : [];
        $preset = is_string($stored['preset'] ?? null) ? (string)$stored['preset'] : 'recommended';
        if ($preset !== 'custom' && !isset($presets[$preset])) {
            $preset = 'custom';
        }
        $events = $presets[$preset] ?? $presets['recommended'];
        $storedEvents = is_array($stored['events'] ?? null) ? $stored['events'] : [];
        foreach ($storedEvents as $id => $chans) {
            if (!isset($catalog[$id]) || !is_array($chans)) continue;
            foreach (ccrm_task_notify_channels() as $ch) {
                if (!array_key_exists($ch, $chans)) continue;
                $events[$id][$ch] = in_array($ch, $catalog[$id][1], true) && (bool)$chans[$ch];
            }
        }
        $options = ccrm_task_notify_default_options();
        $storedOptions = is_array($stored['options'] ?? null) ? $stored['options'] : [];
        foreach ($options as $key => $default) {
            if (!array_key_exists($key, $storedOptions)) continue;
            $val = $storedOptions[$key];
            if (is_bool($default)) {
                $options[$key] = (bool)$val;
            } elseif ($key === 'digestTime' && is_string($val) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $val)) {
                $options[$key] = $val;
            }
        }
        return ['version' => 1, 'preset' => $preset, 'events' => $events, 'options' => $options];
    }
}

if (!function_exists('ccrm_task_notify_validate_prefs')) {
    /**
     * Validate prefs posted by the settings UI and return them normalised (full shape).
     * Throws InvalidArgumentException on a malformed payload or digestTime.
     */
    function ccrm_task_notify_validate_prefs($input): array {
        if (!is_array($input)) {
            throw new \InvalidArgumentException('prefs must be an object.');
        }
        if (isset($input['events']) && !is_array($input['events'])) {
            throw new \InvalidArgumentException('prefs.events must be an object.');
        }
        if (isset($input['options']) && !is_array($input['options'])) {
            throw new \InvalidArgumentException('prefs.options must be an object.');
        }
        $digest = $input['options']['digestTime'] ?? null;
        if ($digest !== null && (!is_string($digest) || !preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $digest))) {
            throw new \InvalidArgumentException('digestTime must be HH:MM.');
        }
        return ccrm_task_notify_merge_prefs($input);
    }
}

if (!function_exists('ccrm_task_notify_prefs_cache')) {
    /** Per-request cache of merged prefs by user id, returned by reference. */
    function &ccrm_task_notify_prefs_cache(): array {
        static $cache = [];
        return $cache;
    }
}

if (!function_exists('ccrm_task_notify_load_prefs')) {
    /** Merged prefs of one user; a missing row (or table) means recommended defaults. */
    function ccrm_task_notify_load_prefs(PDO $pdo, string $userId): array {
        $cache = &ccrm_task_notify_prefs_cache();
        if (isset($cache[$userId])) return $cache[$userId];
        $stored = null;
        try {
            $stmt = $pdo->prepare("SELECT `prefs_json` FROM `notification_prefs` WHERE `user_id` = ? LIMIT 1");
            $stmt->execute([$userId]);
            $raw = $stmt->fetchColumn();
            if (is_string($raw) && $raw !== '') {
                $stored = json_decode($raw, true);
            }
        } catch (\Throwable $e) {}
        return $cache[$userId] = ccrm_task_notify_merge_prefs(is_array($stored) ? $stored : null);
    }
}

if (!function_exists('ccrm_task_notify_preload_prefs')) {
    /** Fill the cache for every user with stored prefs in one query (daily job). */
    function ccrm_task_notify_preload_prefs(PDO $pdo): void {
        $cache = &ccrm_task_notify_prefs_cache();
        try {
            foreach ($pdo->query("SELECT `user_id`, `prefs_json` FROM `notification_prefs`")->fetchAll(PDO::FETCH_ASSOC) ?: [] as $r) {
                $decoded = json_decode((string)$r['prefs_json'], true);
                $cache[(string)$r['user_id']] = ccrm_task_notify_merge_prefs(is_array($decoded) ? $decoded : null);
            }
        } catch (\Throwable $e) {}
    }
}

if (!function_exists('ccrm_task_notify_save_prefs')) {
    /** Validate and store one user's prefs; returns the stored (merged) prefs. */
    function ccrm_task_notify_save_prefs(PDO $pdo, string $userId, $input): array {
        $prefs = ccrm_task_notify_validate_prefs($input);
        $pdo->prepare(
            "INSERT INTO `notification_prefs` (`user_id`, `prefs_json`) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE `prefs_json` = VALUES(`prefs_json`)"
        )->execute([$userId, json_encode($prefs, JSON_UNESCAPED_UNICODE)]);
        $cache = &ccrm_task_notify_prefs_cache();
        $cache[$userId] = $prefs;
        return $prefs;
    }
}

if (!function_exists('ccrm_task_notify_wants')) {
    function ccrm_task_notify_wants(array $prefs, string $kind, string $channel): bool {
        return !empty($prefs['events'][$kind][$channel]);
    }
}

/* ------------------------------------------------------------------ helpers */

if (!function_exists('ccrm_task_notify_directory')) {
    /** ccrm_notif_load_users(), loaded once per request. */
    function ccrm_task_notify_directory(PDO $pdo): array {
        static $dir = null;
        if ($dir === null) {
            $dir = ccrm_notif_load_users($pdo);
        }
        return $dir;
    }
}

if (!function_exists('ccrm_task_notify_t')) {
    function ccrm_task_notify_t(string $lang, string $en, string $sk, string $hu): string {
        return $lang === 'sk' ? $sk : ($lang === 'hu' ? $hu : $en);
    }
}

if (!function_exists('ccrm_task_notify_mail_config')) {
    /** Integrations config when the system outbound mail is configured, else null. Cached per request. */
    function ccrm_task_notify_mail_config(PDO $pdo): ?array {
        static $loaded = false;
        static $config = null;
        if ($loaded) return $config;
        $loaded = true;
        try {
            require_once __DIR__ . '/auth.php';
            require_once __DIR__ . '/mail_broker.php';
            $cfg = ccrm_load_integrations_config($pdo);
            $config = ccrm_system_mail_configured($cfg) ? $cfg : null;
        } catch (\Throwable $e) {
            $config = null;
        }
        return $config;
    }
}

if (!function_exists('ccrm_task_notify_app_url')) {
    function ccrm_task_notify_app_url(PDO $pdo): string {
        static $url = null;
        if ($url === null) {
            try {
                require_once __DIR__ . '/auth.php';
                $url = (string)ccrm_app_base_url($pdo);
            } catch (\Throwable $e) {
                $url = '';
            }
        }
        return $url;
    }
}

if (!function_exists('ccrm_task_notify_is_done_fn')) {
    /** "Is this status done?" against the configured TASK_STATES (api/task_done.php). */
    function ccrm_task_notify_is_done_fn(PDO $pdo): callable {
        require_once __DIR__ . '/task_done.php';
        $states = ccrm_task_states_setting($pdo);
        return static fn($status): bool => ccrm_task_status_is_done((string)$status, $states);
    }
}

if (!function_exists('ccrm_task_notify_kind_label')) {
    /** Headline of a kind in one language (e-mail label and subject). */
    function ccrm_task_notify_kind_label(string $kind, string $lang): string {
        $l = static fn(string $en, string $sk, string $hu): string => ccrm_task_notify_t($lang, $en, $sk, $hu);
        return match ($kind) {
            'task_assigned' => $l('New task assigned', 'Priradená nová úloha', 'Új feladat kijelölve'),
            'task_unassigned' => $l('Removed from a task', 'Odobratí z úlohy', 'Eltávolítva a feladatról'),
            'mention' => $l('You were mentioned', 'Spomenuli vás', 'Megemlítették Önt'),
            'task_comment' => $l('New comment', 'Nový komentár', 'Új hozzászólás'),
            'task_status' => $l('Status changed', 'Zmenený stav', 'Állapot módosult'),
            'task_completed' => $l('Task completed', 'Úloha dokončená', 'Feladat befejezve'),
            'task_priority' => $l('Priority changed', 'Zmenená priorita', 'Prioritás módosult'),
            'task_dates' => $l('Dates changed', 'Zmenené termíny', 'Dátumok módosultak'),
            'task_tags' => $l('Tags changed', 'Zmenené štítky', 'Címkék módosultak'),
            'task_due_today' => $l('Due today', 'Termín dnes', 'Ma esedékes'),
            'task_overdue' => $l('Overdue', 'Po termíne', 'Lejárt határidő'),
            'task_reminder' => $l('Task reminder', 'Pripomienka úlohy', 'Feladat emlékeztető'),
            'daily_digest' => $l('Your tasks today', 'Vaše úlohy na dnes', 'Mai feladatai'),
            default => $l('Task update', 'Zmena úlohy', 'Feladat frissítés'),
        };
    }
}

if (!function_exists('ccrm_task_notify_priority_label')) {
    function ccrm_task_notify_priority_label(?string $priority, string $lang): string {
        $p = strtolower(trim((string)$priority));
        return match ($p) {
            'high' => ccrm_task_notify_t($lang, 'High', 'Vysoká', 'Magas'),
            'medium' => ccrm_task_notify_t($lang, 'Medium', 'Stredná', 'Közepes'),
            'low' => ccrm_task_notify_t($lang, 'Low', 'Nízka', 'Alacsony'),
            default => (string)$priority,
        };
    }
}

/* ------------------------------------------------------------------ e-mail rendering */

if (!function_exists('ccrm_task_notify_email_content')) {
    /**
     * Subject and inner HTML of one event e-mail for one recipient (the footer is added by
     * ccrm_task_notify_email_layout()). A task_assigned mail starts with a priority marker
     * comment the queue turns into importance headers.
     *
     * @return array{0:string,1:string}
     */
    function ccrm_task_notify_email_content(PDO $pdo, array $userRow, array $event): array {
        $lang = (string)($userRow['lang'] ?? ccrm_notif_system_language($pdo));
        $kind = (string)($event['kind'] ?? '');
        $esc = static fn($s): string => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
        $title = trim((string)($event['title'] ?? '')) !== '' ? (string)$event['title'] : ccrm_task_notify_t($lang, 'Task', 'Úloha', 'Feladat');
        $label = ccrm_task_notify_kind_label($kind, $lang);
        $subject = trim((string)($event['emailSubject'] ?? '')) !== '' ? (string)$event['emailSubject'] : ($label . ': ' . $title);
        if (isset($event['emailHtml']) && trim((string)$event['emailHtml']) !== '') {
            return [$subject, (string)$event['emailHtml']];
        }
        $accent = $kind === 'task_completed' ? '#10b981' : (($kind === 'task_overdue') ? '#e11d48' : '#4f46e5');
        $actor = trim((string)($event['actorName'] ?? ''));
        $priorityKey = strtolower(trim((string)($event['priority'] ?? '')));

        $html = '';
        if ($kind === 'task_assigned' && $priorityKey !== '') {
            $html .= '<!--ccrm-priority:' . $esc($priorityKey) . '-->';
        }
        $html .= '<p style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:' . $accent . ';font-weight:bold;margin:0 0 8px">' . $esc($label) . '</p>'
            . '<h2 style="font-size:20px;margin:0 0 12px;color:#0f172a">' . $esc($title) . '</h2>';
        if ($actor !== '') {
            $html .= '<p style="font-size:14px;color:#475569;margin:0 0 12px">' . $esc(ccrm_task_notify_t($lang, 'By', 'Od', 'Küldte')) . ' <strong>' . $esc($actor) . '</strong></p>';
        }
        $rows = [];
        if (in_array($kind, ['task_assigned', 'task_due_today', 'task_overdue', 'task_dates'], true) && !empty($event['deadline'])) {
            $rows[] = [ccrm_task_notify_t($lang, 'Deadline', 'Termín', 'Határidő'), $esc(trim(ccrm_format_date((string)$event['deadline'], $lang) . ' ' . (string)($event['deadlineTime'] ?? '')))];
        }
        if (in_array($kind, ['task_assigned', 'task_priority'], true) && $priorityKey !== '') {
            $badgeStyle = [
                'high' => 'background:#ffe4e6;color:#be123c;border:1px solid #fecdd3',
                'medium' => 'background:#fef3c7;color:#b45309;border:1px solid #fde68a',
            ][$priorityKey] ?? 'background:#f1f5f9;color:#475569;border:1px solid #e2e8f0';
            $rows[] = [ccrm_task_notify_t($lang, 'Priority', 'Priorita', 'Prioritás'), '<span style="display:inline-block;padding:2px 10px;border-radius:999px;font-size:13px;font-weight:bold;' . $badgeStyle . '">' . $esc(ccrm_task_notify_priority_label($priorityKey, $lang)) . '</span>'];
        }
        if (!empty($event['leadName'])) {
            $rows[] = [ccrm_task_notify_t($lang, 'Client / Lead', 'Klient / Lead', 'Ügyfél / Lead'), $esc($event['leadName'])];
        }
        if ($rows) {
            $html .= '<table style="font-size:14px;border-collapse:collapse;margin:0 0 12px">';
            foreach ($rows as [$k, $v]) {
                $html .= '<tr><td style="padding:4px 16px 4px 0;color:#64748b">' . $esc($k) . '</td><td style="padding:4px 0;font-weight:bold">' . $v . '</td></tr>';
            }
            $html .= '</table>';
        }
        $body = trim(ccrm_notif_localize_text((string)($event['body'] ?? ''), $lang));
        if ($body !== '' && $body !== $title) {
            $html .= '<div style="background:#f8fafc;padding:12px;border-radius:8px;border:1px solid #f1f5f9;margin:0 0 16px;font-size:13px;line-height:1.5">' . nl2br($esc($body)) . '</div>';
        }
        $appUrl = ccrm_task_notify_app_url($pdo);
        if ($appUrl !== '') {
            $taskId = (string)($event['taskId'] ?? '');
            $href = $appUrl . ($taskId !== '' ? '#task-' . rawurlencode($taskId) : '#tasks');
            $html .= '<p style="margin:0"><a href="' . $esc($href) . '" style="display:inline-block;background:' . $accent . ';color:#fff;text-decoration:none;padding:9px 16px;border-radius:8px;font-size:14px;font-weight:bold">'
                . $esc(ccrm_task_notify_t($lang, 'Open in ' . KOPERNIQ_PRODUCT_NAME, 'Otvoriť v ' . KOPERNIQ_PRODUCT_NAME, 'Megnyitás: ' . KOPERNIQ_PRODUCT_NAME)) . '</a></p>';
        }
        return [$subject, $html];
    }
}

if (!function_exists('ccrm_task_notify_email_layout')) {
    /** Wrap one or more inner fragments in the mail frame with the settings footer. */
    function ccrm_task_notify_email_layout(array $fragments, string $lang, string $appUrl): string {
        $esc = static fn($s): string => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
        $sep = '<hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0">';
        $settingsLabel = ccrm_task_notify_t($lang, 'Personal settings → Notifications', 'Osobné nastavenia → Upozornenia', 'Személyes beállítások → Értesítések');
        $link = $appUrl !== ''
            ? '<a href="' . $esc($appUrl . '#personal-settings/notifications') . '" style="color:#4f46e5">' . $esc($settingsLabel) . '</a>'
            : $esc($settingsLabel);
        return '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1e293b">'
            . implode($sep, $fragments)
            . '<p style="font-size:12px;color:#94a3b8;margin:24px 0 0;border-top:1px solid #e2e8f0;padding-top:12px">'
            . $esc(ccrm_task_notify_t($lang, 'Change what you get by e-mail:', 'Čo vám chodí e-mailom, zmeníte tu:', 'Az e-mailben kapott értesítéseket itt módosíthatja:')) . ' ' . $link
            . '</p></div>';
    }
}

if (!function_exists('ccrm_task_notify_mail_headers')) {
    /** Importance headers for a single assigned mail carrying the priority marker. */
    function ccrm_task_notify_mail_headers(string $html): array {
        if (!preg_match('/^<!--ccrm-priority:(\w+)-->/', $html, $m)) return [];
        $p = $m[1];
        if ($p === 'high') return ['X-Priority' => '1 (Highest)', 'X-MSMail-Priority' => 'High', 'Importance' => 'High'];
        if ($p === 'low') return ['X-Priority' => '5 (Lowest)', 'X-MSMail-Priority' => 'Low', 'Importance' => 'Low'];
        return [];
    }
}

/* ------------------------------------------------------------------ delivery */

if (!function_exists('ccrm_task_notify_send_push_now')) {
    function ccrm_task_notify_send_push_now(PDO $pdo, array $job): void {
        try {
            require_once __DIR__ . '/webpush.php';
            $res = ccrm_send_push_notification($pdo, $job['uid'], $job['title'], $job['body'], $job['url'], $job['extra']);
            if (($res['total'] ?? 0) === 0 && $job['name'] !== '') {
                ccrm_send_push_notification($pdo, $job['name'], $job['title'], $job['body'], $job['url'], $job['extra']);
            }
        } catch (\Throwable $e) {
            error_log('[ccrm task notify] push failed for ' . $job['uid'] . ': ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_task_notify_mark_committed')) {
    /**
     * Called by sync.php right after its transaction commits: the push jobs deferred so far
     * belong to committed data and may go out at shutdown.
     */
    function ccrm_task_notify_mark_committed(): void {
        $GLOBALS['ccrm_task_notify_push_ready'] = array_merge($GLOBALS['ccrm_task_notify_push_ready'] ?? [], $GLOBALS['ccrm_task_notify_push_jobs'] ?? []);
        $GLOBALS['ccrm_task_notify_push_jobs'] = [];
    }
}

if (!function_exists('ccrm_task_notify_flush_push')) {
    /**
     * Push jobs collected while a transaction was open (the sync save path) go out at shutdown,
     * after the response. Jobs marked committed (ccrm_task_notify_mark_committed()) are sent.
     * An unmarked job is sent only when its notification row exists (another writer committed);
     * one without a row (rolled back, or in-app off so there never was one) is dropped, and so is
     * everything while a transaction is still open.
     */
    function ccrm_task_notify_flush_push(PDO $pdo): void {
        $ready = $GLOBALS['ccrm_task_notify_push_ready'] ?? [];
        $jobs = $GLOBALS['ccrm_task_notify_push_jobs'] ?? [];
        $GLOBALS['ccrm_task_notify_push_ready'] = [];
        $GLOBALS['ccrm_task_notify_push_jobs'] = [];
        if (!$ready && !$jobs) return;
        try {
            if ($pdo->inTransaction()) return;
            foreach ($ready as $job) {
                ccrm_task_notify_send_push_now($pdo, $job);
            }
            $exists = $pdo->prepare("SELECT 1 FROM `notifications` WHERE `id` = ? LIMIT 1");
            foreach ($jobs as $job) {
                $nid = (int)($job['extra']['notificationId'] ?? 0);
                if ($nid <= 0) continue;
                $exists->execute([$nid]);
                if (!$exists->fetchColumn()) continue;
                ccrm_task_notify_send_push_now($pdo, $job);
            }
        } catch (\Throwable $e) {
            error_log('[ccrm task notify] push flush failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_task_notify_push')) {
    function ccrm_task_notify_push(PDO $pdo, array $job): void {
        if (!$pdo->inTransaction()) {
            ccrm_task_notify_send_push_now($pdo, $job);
            return;
        }
        if (empty($GLOBALS['ccrm_task_notify_push_registered'])) {
            $GLOBALS['ccrm_task_notify_push_registered'] = true;
            register_shutdown_function(static function () use ($pdo): void {
                ccrm_task_notify_flush_push($pdo);
            });
        }
        $GLOBALS['ccrm_task_notify_push_jobs'][] = $job;
    }
}

if (!function_exists('ccrm_task_notify_enqueue_email')) {
    /**
     * Queue (or, when $immediate, send now) one event e-mail. An immediate mail that fails is
     * left pending with one attempt so the queue retries it. Returns true when sent or queued.
     */
    function ccrm_task_notify_enqueue_email(PDO $pdo, array $userRow, string $kind, string $entityId, ?int $notificationId, string $subject, string $innerHtml, bool $immediate, bool $smart): bool {
        $email = trim((string)($userRow['email'] ?? ''));
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) return false;
        $config = ccrm_task_notify_mail_config($pdo);
        if ($config === null) return false;
        $subject = mb_substr($subject, 0, 255, 'UTF-8');
        $now = time();
        $status = 'pending';
        $attempts = 0;
        $sentAt = null;
        $sendAfter = date('Y-m-d H:i:s', $immediate || !$smart ? $now : $now + CCRM_TASK_NOTIFY_SMART_DELAY);
        if ($immediate) {
            try {
                $lang = (string)($userRow['lang'] ?? ccrm_notif_system_language($pdo));
                $html = ccrm_task_notify_email_layout([$innerHtml], $lang, ccrm_task_notify_app_url($pdo));
                ccrm_send_system_mail($config, $email, $subject, $html, ccrm_task_notify_mail_headers($innerHtml));
                $status = 'sent';
                $sentAt = date('Y-m-d H:i:s', $now);
            } catch (\Throwable $e) {
                $attempts = 1;
                $sendAfter = date('Y-m-d H:i:s', $now + 300);
                error_log('[ccrm task notify] immediate mail to ' . $email . ' failed: ' . $e->getMessage());
            }
        }
        try {
            $pdo->prepare(
                "INSERT INTO `notification_email_queue`
                   (`user_id`, `email`, `kind`, `entity_id`, `notification_id`, `subject`, `body_html`, `send_after`, `status`, `attempts`, `sent_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            )->execute([
                (string)$userRow['id'], $email, substr($kind, 0, 24), substr($entityId, 0, 80),
                $notificationId, $subject, $innerHtml, $sendAfter, $status, $attempts, $sentAt,
            ]);
        } catch (\Throwable $e) {
            error_log('[ccrm task notify] enqueue failed: ' . $e->getMessage());
            return $status === 'sent';
        }
        return true;
    }
}

if (!function_exists('ccrm_task_notify_user')) {
    /**
     * C6. Delivers one task event to one user through every channel their prefs allow.
     * $event: ['kind','taskId','title','body','url','actorName','priority'?,'emailSubject'?,
     *          'emailHtml'? (inner HTML; the footer is added), 'immediateEmail'?=>bool,
     *          'deadline'?,'deadlineTime'?,'leadName'?]
     * Returns ['inapp'=>bool,'push'=>bool,'email'=>bool] for what was sent/queued. Never throws.
     */
    function ccrm_task_notify_user(PDO $pdo, array $userRow, array $event): array {
        $out = ['inapp' => false, 'push' => false, 'email' => false];
        try {
            $uid = trim((string)($userRow['id'] ?? ''));
            $kind = substr(trim((string)($event['kind'] ?? '')), 0, 24);
            if ($uid === '' || $kind === '') return $out;
            $catalog = ccrm_task_notify_catalog();
            $prefs = ccrm_task_notify_load_prefs($pdo, $uid);
            $want = static fn(string $ch): bool => isset($catalog[$kind]) ? ccrm_task_notify_wants($prefs, $kind, $ch) : $ch !== 'email';

            $taskId = substr(trim((string)($event['taskId'] ?? '')), 0, 80);
            $title = mb_substr(trim((string)($event['title'] ?? '')) !== '' ? trim((string)$event['title']) : 'Task', 0, 255, 'UTF-8');
            $recipientLang = (string)($userRow['lang'] ?? 'sk');
            $body = ccrm_notif_excerpt(ccrm_notif_localize_text((string)($event['body'] ?? ''), $recipientLang), 300);
            $url = substr(trim((string)($event['url'] ?? '')) !== '' ? trim((string)$event['url']) : ($taskId !== '' ? '/#task-' . rawurlencode($taskId) : '/#tasks'), 0, 255);
            $actorName = mb_substr(trim((string)($event['actorName'] ?? '')), 0, 100, 'UTF-8');

            $notifId = null;
            if ($want('inapp')) {
                $pdo->prepare(
                    "INSERT INTO `notifications` (`user_id`, `actor_name`, `kind`, `entity_type`, `entity_id`, `title`, `body`, `url`)
                     VALUES (?, ?, ?, 'task', ?, ?, ?, ?)"
                )->execute([$uid, $actorName, $kind, $taskId, $title, $body, $url]);
                $notifId = (int)$pdo->lastInsertId();
                $out['inapp'] = true;
            }
            if ($want('push')) {
                $lang = (string)($userRow['lang'] ?? 'sk');
                ccrm_task_notify_push($pdo, [
                    'uid' => $uid,
                    'name' => trim((string)($userRow['name'] ?? '')),
                    'title' => ccrm_notif_push_title($kind, $title, $lang),
                    'body' => ($actorName !== '' ? $actorName . ': ' : '') . ($body !== '' ? $body : $title),
                    'url' => $url,
                    'extra' => ['notificationId' => $notifId ?? 0, 'entityType' => 'task', 'entityId' => $taskId, 'kind' => $kind, 'url' => $url],
                ]);
                $out['push'] = true;
            }
            if ($want('email')) {
                $lowGate = $kind === 'task_assigned'
                    && strtolower(trim((string)($event['priority'] ?? ''))) === 'low'
                    && empty($prefs['options']['emailLowPriorityAssigned']);
                if (!$lowGate) {
                    [$subject, $inner] = ccrm_task_notify_email_content($pdo, $userRow, $event);
                    // Reminders send at once; a digest is queued due now (no smart delay; the queue
                    // sender runs right after the daily job) so the request does no SMTP work.
                    $immediate = !empty($event['immediateEmail']) || $kind === 'task_reminder';
                    $smart = !empty($prefs['options']['smartEmail']) && $kind !== 'daily_digest';
                    $out['email'] = ccrm_task_notify_enqueue_email($pdo, $userRow, $kind, $taskId, $notifId, $subject, $inner, $immediate, $smart);
                }
            }
        } catch (\Throwable $e) {
            error_log('[ccrm task notify] notify_user failed: ' . $e->getMessage());
        }
        return $out;
    }
}

if (!function_exists('ccrm_task_notify_users')) {
    /**
     * C6 fan-out: resolves names/ids (or user rows), drops the actor and duplicates, calls
     * ccrm_task_notify_user() per user. Returns how many users got at least one channel.
     */
    function ccrm_task_notify_users(PDO $pdo, array $userNamesOrIds, array $event): int {
        if (!$userNamesOrIds) return 0;
        $dir = ccrm_task_notify_directory($pdo);
        $actorRaw = trim((string)($event['actorName'] ?? ''));
        $actor = $actorRaw !== '' ? ccrm_notif_resolve_user($dir, $actorRaw) : null;
        if ($actor) {
            $event['actorName'] = (string)$actor['name'];
        }
        $actorLower = mb_strtolower($actorRaw, 'UTF-8');
        $seen = [];
        $count = 0;
        foreach ($userNamesOrIds as $needle) {
            $u = is_array($needle)
                ? (isset($needle['id']) ? ($dir['byId'][(string)$needle['id']] ?? $needle) : null)
                : ccrm_notif_resolve_user($dir, (string)$needle);
            if (!$u || empty($u['id'])) continue;
            $uid = (string)$u['id'];
            if (isset($seen[$uid])) continue;
            $seen[$uid] = true;
            if ($actor && (string)$actor['id'] === $uid) continue;
            if ($actorLower !== '' && in_array($actorLower, [mb_strtolower($uid, 'UTF-8'), mb_strtolower((string)($u['name'] ?? ''), 'UTF-8'), mb_strtolower((string)($u['email'] ?? ''), 'UTF-8')], true)) continue;
            $res = ccrm_task_notify_user($pdo, $u, $event);
            if ($res['inapp'] || $res['push'] || $res['email']) $count++;
        }
        return $count;
    }
}

/* ------------------------------------------------------------------ task events */

if (!function_exists('ccrm_task_notify_mentions')) {
    /** Users @mentioned in $after but not in $before get a `mention` (task description, comment edit, ...). */
    function ccrm_task_notify_mentions(PDO $pdo, string $taskId, string $taskTitle, ?string $before, ?string $after, ?string $actorName, array $excludeIds = []): int {
        try {
            if (strpos((string)$after, '@') === false) return 0;
            $mentioned = ccrm_extract_new_mentions($before, $after, ccrm_task_notify_directory($pdo)['list'], $actorName);
            if ($excludeIds) {
                // Users getting task_assigned in the same save need no separate mention.
                $mentioned = array_diff_key($mentioned, $excludeIds);
            }
            if (!$mentioned) return 0;
            return ccrm_task_notify_users($pdo, array_values($mentioned), [
                'kind' => 'mention',
                'taskId' => $taskId,
                'title' => $taskTitle !== '' ? $taskTitle : 'Task',
                'body' => (string)$after,
                'actorName' => (string)($actorName ?? ''),
            ]);
        } catch (\Throwable $e) {
            error_log('[ccrm task notify] mentions failed: ' . $e->getMessage());
            return 0;
        }
    }
}

if (!function_exists('ccrm_task_notify_auto_follow')) {
    /** Auto-follow honouring the user's autoFollow* option (`autoFollowCommented`, ...). */
    function ccrm_task_notify_auto_follow(PDO $pdo, string $taskId, ?array $user, string $option): void {
        if (!$user || empty($user['id']) || $taskId === '') return;
        $prefs = ccrm_task_notify_load_prefs($pdo, (string)$user['id']);
        if (empty($prefs['options'][$option])) return;
        ccrm_task_auto_follow($pdo, $taskId, (string)$user['id']);
    }
}

if (!function_exists('ccrm_task_notify_assigned')) {
    /**
     * task_assigned to the given people (names/ids) of $task (sync payload shape: id, title,
     * description, priority, deadline, deadlineTime, relatedLeadId). Assignees auto-follow.
     */
    function ccrm_task_notify_assigned(PDO $pdo, array $task, array $people, ?string $actorName): void {
        $taskId = trim((string)($task['id'] ?? ''));
        $dir = ccrm_task_notify_directory($pdo);
        $recipients = [];
        foreach ($people as $p) {
            $u = is_array($p) ? $p : ccrm_notif_resolve_user($dir, (string)$p);
            if (!$u) continue;
            ccrm_task_auto_follow($pdo, $taskId, (string)$u['id']);
            $recipients[(string)$u['id']] = $u;
        }
        if (!$recipients) return;
        $leadName = null;
        if (!empty($task['relatedLeadId'])) {
            try {
                $l = $pdo->prepare("SELECT `name` FROM `leads` WHERE `id` = ? LIMIT 1");
                $l->execute([(string)$task['relatedLeadId']]);
                $leadName = $l->fetchColumn() ?: null;
            } catch (\Throwable $e) {}
        }
        $title = (string)($task['title'] ?? 'Task');
        $deadline = !empty($task['deadline']) ? (string)$task['deadline'] : '';
        $body = ccrm_notif_excerpt((string)($task['description'] ?? ''), 180);
        $body = trim(($body !== '' ? $body : $title) . ($deadline !== '' ? ' · ' . ccrm_notif_date_token($deadline) : ''));
        ccrm_task_notify_users($pdo, array_values($recipients), [
            'kind' => 'task_assigned',
            'taskId' => $taskId,
            'title' => $title,
            'body' => $body,
            'actorName' => (string)($actorName ?? ''),
            'priority' => (string)($task['priority'] ?? 'medium'),
            'deadline' => $deadline,
            'deadlineTime' => (string)($task['deadlineTime'] ?? ''),
            'leadName' => $leadName,
        ]);
    }
}

if (!function_exists('ccrm_task_notify_task_created')) {
    /**
     * A task was just created: the creator follows it per autoFollowCreated, owner + assignees get
     * task_assigned. Shared by sync.php, ccrm_notify_new_task_assignees() and recurring tasks.
     */
    function ccrm_task_notify_task_created(PDO $pdo, array $task, ?string $actorName = null): void {
        try {
            $taskId = trim((string)($task['id'] ?? ''));
            if ($taskId === '') return;
            $dir = ccrm_task_notify_directory($pdo);
            $actor = trim((string)($actorName ?: ($task['createdBy'] ?? '')));
            $assignedNames = is_array($task['assignedUsers'] ?? null) ? array_values($task['assignedUsers']) : [];
            // Owner + assignees as users (by id where the task carries them), keyed by user id.
            $peopleUsers = ccrm_task_notify_people_ids($pdo, (string)($task['owner'] ?? ''), $assignedNames, is_string($task['ownerId'] ?? null) ? $task['ownerId'] : null, is_array($task['assigneeIds'] ?? null) ? array_values($task['assigneeIds']) : []);
            $people = array_keys($peopleUsers);
            $creatorId = is_string($task['createdById'] ?? null) && $task['createdById'] !== '' ? $task['createdById'] : null;
            $creator = $actor !== '' || $creatorId !== null ? ccrm_notif_resolve_ref($pdo, $dir, $creatorId, $actor) : null;
            if ($creator) {
                $prefs = ccrm_task_notify_load_prefs($pdo, (string)$creator['id']);
                if (!empty($prefs['options']['autoFollowCreated'])) {
                    ccrm_task_auto_follow($pdo, $taskId, (string)$creator['id']);
                } else {
                    $isAssignee = false;
                    $isAssignee = in_array((string)$creator['id'], array_map('strval', $people), true);
                    if (!$isAssignee) {
                        // created_by makes the creator an implicit follower; an explicit 0 opts out.
                        $pdo->prepare("INSERT IGNORE INTO `task_followers` (`task_id`, `user_id`, `following`) VALUES (?, ?, 0)")->execute([$taskId, (string)$creator['id']]);
                    }
                }
            }
            ccrm_task_notify_assigned($pdo, $task, array_values(array_unique($people)), $actor);
        } catch (\Throwable $e) {
            error_log('[ccrm task notify] task_created failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_task_notify_people_ids')) {
    /**
     * Resolve owner + assignees to users (unknown or ambiguous dropped), keyed by user id. Pass the
     * ids beside the names ($assigneeIds is index-aligned with $assignees) where they are known: a
     * name is only a label, and a renamed user's old spelling must not read as a different person.
     */
    function ccrm_task_notify_people_ids(PDO $pdo, ?string $owner, array $assignees, ?string $ownerId = null, array $assigneeIds = []): array {
        $dir = ccrm_task_notify_directory($pdo);
        $ids = [];
        $pairs = [[$ownerId, (string)$owner]];
        $useIds = count($assigneeIds) === count($assignees);
        foreach (array_values($assignees) as $i => $n) $pairs[] = [$useIds ? ($assigneeIds[$i] ?? null) : null, (string)$n];
        foreach ($pairs as [$id, $n]) {
            $u = ccrm_notif_resolve_ref($pdo, $dir, is_string($id) ? $id : null, $n);
            if ($u) $ids[(string)$u['id']] = $u;
        }
        return $ids;
    }
}

if (!function_exists('ccrm_task_notify_conclusion_via_ai')) {
    /** Whether the task's saved conclusion is marked as stored through an AI assistant (tasks.conclusion_source = 'ai'). */
    function ccrm_task_notify_conclusion_via_ai(PDO $pdo, string $taskId): bool {
        try {
            require_once __DIR__ . '/task_conclusion.php';
            if (!ccrm_tasks_have_conclusion_source($pdo)) return false;
            $q = $pdo->prepare("SELECT `conclusion_source` FROM `tasks` WHERE `id` = ? LIMIT 1"); /* recurring-template: by-id read of one saved task */
            $q->execute([$taskId]);
            return $q->fetchColumn() === 'ai';
        } catch (\Throwable $e) {
            return false;
        }
    }
}

if (!function_exists('ccrm_task_notify_after_save')) {
    /**
     * The task save path's notifications, called ONCE per saved task from sync.php after its
     * assignees and tags were written (inside the sync transaction: in-app rows and queue rows
     * only, push is deferred to shutdown). Events: mention (new @mentions in title, description,
     * conclusion), task_assigned (new task, or people added), task_unassigned, task_completed,
     * task_status, task_priority, task_dates, task_tags. Workflow triggers stay in sync.php.
     *
     * $oldRow: the stored row before the save (status, owner, priority, deadline, deadline_time,
     * start_date, completed_at, title, description, conclusion), null for a new task.
     */
    function ccrm_task_notify_after_save(PDO $pdo, array $t, bool $isNew, $oldRow, array $oldAssignees, array $oldTags, array $newTags, string $incomingConclusion, ?string $actorName): void {
        try {
            $taskId = trim((string)($t['id'] ?? ''));
            if ($taskId === '') return;
            $oldRow = is_array($oldRow) ? $oldRow : null;
            $isDone = ccrm_task_notify_is_done_fn($pdo);
            $closedNow = $isDone($t['status'] ?? '') || !empty($t['completedAt']);
            $newAssignees = is_array($t['assignedUsers'] ?? null) ? $t['assignedUsers'] : [];
            $after = ccrm_task_notify_people_ids($pdo, $t['owner'] ?? null, $newAssignees, is_string($t['ownerId'] ?? null) ? $t['ownerId'] : null, is_array($t['assigneeIds'] ?? null) ? array_values($t['assigneeIds']) : []);
            if ($isNew || $oldRow === null) {
                // Owner + assignees of a new task get task_assigned instead of a mention.
                ccrm_notif_sync_task_mentions($pdo, $taskId, $t, $oldRow, $incomingConclusion, $isNew, $actorName, $isNew && !$closedNow ? $after : []);
                if ($isNew && !$closedNow) {
                    ccrm_task_notify_task_created($pdo, $t, $actorName);
                }
                return;
            }

            $before = ccrm_task_notify_people_ids($pdo, $oldRow['owner'] ?? null, $oldAssignees, is_string($oldRow['owner_id'] ?? null) ? $oldRow['owner_id'] : null);
            $added = array_diff_key($after, $before);
            $removed = array_diff_key($before, $after);
            ccrm_notif_sync_task_mentions($pdo, $taskId, $t, $oldRow, $incomingConclusion, $isNew, $actorName, $added);
            if ($added) {
                ccrm_task_notify_assigned($pdo, $t, array_values($added), $actorName);
            }
            $title = (string)($t['title'] ?? 'Task');
            $base = ['taskId' => $taskId, 'title' => $title, 'actorName' => (string)($actorName ?? '')];
            if ($removed) {
                ccrm_task_notify_users($pdo, array_values($removed), $base + ['kind' => 'task_unassigned', 'body' => $title]);
            }

            $lang = ccrm_notif_system_language($pdo);
            $events = [];
            $wasClosed = $isDone($oldRow['status'] ?? '') || !empty($oldRow['completed_at']);
            $oldStatus = (string)($oldRow['status'] ?? '');
            $newStatus = (string)($t['status'] ?? '');
            if ($closedNow && !$wasClosed) {
                $completedBody = trim($incomingConclusion) !== '' ? $incomingConclusion : $title;
                // A conclusion stored through an AI assistant says so here too (in-app, push and e-mail share this
                // body). Read from the saved row, never from the client: api/task_conclusion.php.
                if (trim($incomingConclusion) !== '' && ccrm_task_notify_conclusion_via_ai($pdo, $taskId)) {
                    $completedBody = ccrm_task_notify_t($lang, 'Via AI assistant', 'Cez AI asistenta', 'MI asszisztensen keresztül') . ': ' . $completedBody;
                }
                $events[] = ['kind' => 'task_completed', 'body' => $completedBody];
            } elseif ($oldStatus !== $newStatus && $newStatus !== '') {
                $events[] = ['kind' => 'task_status', 'body' => ccrm_task_notify_t($lang, 'Status', 'Stav', 'Állapot') . ': ' . $oldStatus . ' → ' . $newStatus];
            }
            $oldPriority = (string)($oldRow['priority'] ?? '');
            $newPriority = (string)($t['priority'] ?? '');
            if ($newPriority !== '' && $oldPriority !== $newPriority) {
                $events[] = ['kind' => 'task_priority', 'priority' => $newPriority, 'body' => ccrm_task_notify_t($lang, 'Priority', 'Priorita', 'Prioritás') . ': '
                    . ccrm_task_notify_priority_label($oldPriority, $lang) . ' → ' . ccrm_task_notify_priority_label($newPriority, $lang)];
            }
            $norm = static fn($v, int $len): string => substr(trim((string)$v), 0, $len);
            $dateParts = [];
            if ($norm($oldRow['start_date'] ?? '', 10) !== $norm($t['startDate'] ?? '', 10)) {
                $dateParts[] = ccrm_task_notify_t($lang, 'Start', 'Začiatok', 'Kezdés') . ': ' . (ccrm_notif_date_token($norm($t['startDate'] ?? '', 10)) ?: '—');
            }
            if ($norm($oldRow['deadline'] ?? '', 10) !== $norm($t['deadline'] ?? '', 10) || $norm($oldRow['deadline_time'] ?? '', 5) !== $norm($t['deadlineTime'] ?? '', 5)) {
                $dateParts[] = ccrm_task_notify_t($lang, 'Deadline', 'Termín', 'Határidő') . ': ' . trim(ccrm_notif_date_token($norm($t['deadline'] ?? '', 10)) . ' ' . $norm($t['deadlineTime'] ?? '', 5));
            }
            if ($dateParts) {
                $events[] = ['kind' => 'task_dates', 'body' => implode(' · ', $dateParts), 'deadline' => $norm($t['deadline'] ?? '', 10), 'deadlineTime' => $norm($t['deadlineTime'] ?? '', 5)];
            }
            $lowerSet = static function (array $tags): array {
                $out = [];
                foreach ($tags as $tg) {
                    $c = ltrim(trim((string)$tg), '#');
                    if ($c !== '') $out[mb_strtolower($c, 'UTF-8')] = $c;
                }
                return $out;
            };
            $oldSet = $lowerSet($oldTags);
            $newSet = $lowerSet($newTags);
            $tagsAdded = array_diff_key($newSet, $oldSet);
            $tagsRemoved = array_diff_key($oldSet, $newSet);
            if ($tagsAdded || $tagsRemoved) {
                $parts = array_merge(array_map(static fn($x) => '+' . $x, array_values($tagsAdded)), array_map(static fn($x) => '−' . $x, array_values($tagsRemoved)));
                $events[] = ['kind' => 'task_tags', 'body' => implode(', ', $parts)];
            }
            if (!$events) return;

            // People just added or removed got their own notice; the rest of the followers get the changes.
            $followers = array_diff(ccrm_task_resolve_follower_ids($pdo, $taskId, ccrm_task_notify_directory($pdo)), array_keys($added), array_keys($removed));
            if (!$followers) return;
            foreach ($events as $ev) {
                ccrm_task_notify_users($pdo, array_values($followers), $base + $ev);
            }
        } catch (\Throwable $e) {
            error_log('[ccrm task notify] after_save failed for ' . ($t['id'] ?? '?') . ': ' . $e->getMessage());
        }
    }
}

/* ------------------------------------------------------------------ e-mail queue */

if (!function_exists('ccrm_task_notify_process_queue')) {
    /**
     * Send due queue rows, one mail per user ("N task updates" when several). Rows whose in-app
     * notification was read are skipped when the user has smartEmail on (reminders and digests
     * excepted). A failed send is retried up to CCRM_TASK_NOTIFY_MAX_ATTEMPTS times. Sent/skipped/
     * failed rows are kept CCRM_TASK_NOTIFY_HISTORY_DAYS days. Returns a summary.
     */
    function ccrm_task_notify_process_queue(PDO $pdo, ?int $nowTs = null): array {
        $summary = ['sent' => 0, 'skipped' => 0, 'failed' => 0, 'mails' => 0];
        $nowTs = $nowTs ?? time();
        $locked = false;
        try {
            $locked = (int)$pdo->query("SELECT GET_LOCK('ccrm_task_notify_queue', 0)")->fetchColumn() === 1;
            if (!$locked) return $summary;
            $stmt = $pdo->prepare(
                "SELECT `id`, `user_id`, `email`, `kind`, `notification_id`, `subject`, `body_html`, `attempts`
                   FROM `notification_email_queue`
                  WHERE `status` = 'pending' AND `send_after` <= ?
                  ORDER BY `user_id`, `id` LIMIT 300"
            );
            $stmt->execute([date('Y-m-d H:i:s', $nowTs)]);
            $rows = $stmt->fetchAll(PDO::FETCH_ASSOC) ?: [];
            if ($rows) {
                $config = ccrm_task_notify_mail_config($pdo);
                $byUser = [];
                foreach ($rows as $r) $byUser[(string)$r['user_id']][] = $r;
                $mark = static function (array $ids, string $status) use ($pdo): void {
                    if (!$ids) return;
                    $ph = implode(',', array_fill(0, count($ids), '?'));
                    $sentAt = $status === 'sent' ? ', `sent_at` = NOW()' : '';
                    $pdo->prepare("UPDATE `notification_email_queue` SET `status` = ?{$sentAt} WHERE `id` IN ({$ph})")->execute(array_merge([$status], $ids));
                };
                $readStmt = $pdo->prepare("SELECT `is_read` FROM `notifications` WHERE `id` = ? LIMIT 1");
                $dir = ccrm_task_notify_directory($pdo);
                $appUrl = ccrm_task_notify_app_url($pdo);
                foreach ($byUser as $uid => $list) {
                    $prefs = ccrm_task_notify_load_prefs($pdo, (string)$uid);
                    $send = [];
                    $skip = [];
                    foreach ($list as $r) {
                        $immediateKind = in_array((string)$r['kind'], ['task_reminder', 'daily_digest'], true);
                        $wanted = !isset(ccrm_task_notify_catalog()[(string)$r['kind']]) || ccrm_task_notify_wants($prefs, (string)$r['kind'], 'email');
                        $read = false;
                        if (!$immediateKind && !empty($prefs['options']['smartEmail']) && !empty($r['notification_id'])) {
                            $readStmt->execute([(int)$r['notification_id']]);
                            $read = (int)$readStmt->fetchColumn() === 1;
                        }
                        if (!$wanted || $read) $skip[] = (int)$r['id']; else $send[] = $r;
                    }
                    $mark($skip, 'skipped');
                    $summary['skipped'] += count($skip);
                    if (!$send) continue;
                    $ids = array_map(static fn($r) => (int)$r['id'], $send);
                    if ($config === null) {
                        $mark($ids, 'skipped');
                        $summary['skipped'] += count($ids);
                        continue;
                    }
                    $lang = (string)($dir['byId'][(string)$uid]['lang'] ?? ccrm_notif_system_language($pdo));
                    $email = (string)end($send)['email'];
                    if (count($send) === 1) {
                        $subject = (string)$send[0]['subject'];
                        $headers = ccrm_task_notify_mail_headers((string)$send[0]['body_html']);
                    } else {
                        $n = count($send);
                        $subject = ccrm_task_notify_t($lang, $n . ' task updates', 'Aktualizácie úloh: ' . $n, $n . ' feladatfrissítés');
                        $headers = [];
                    }
                    $html = ccrm_task_notify_email_layout(array_map(static fn($r) => (string)$r['body_html'], $send), $lang, $appUrl);
                    try {
                        ccrm_send_system_mail($config, $email, $subject, $html, $headers);
                        $mark($ids, 'sent');
                        $summary['sent'] += count($ids);
                        $summary['mails']++;
                    } catch (\Throwable $e) {
                        error_log('[ccrm task notify] queue mail to ' . $email . ' failed: ' . $e->getMessage());
                        $retry = $pdo->prepare(
                            "UPDATE `notification_email_queue`
                                SET `attempts` = `attempts` + 1,
                                    `status` = IF(`attempts` >= ?, 'failed', 'pending'),
                                    `send_after` = ?
                              WHERE `id` = ?"
                        );
                        foreach ($send as $r) {
                            $retry->execute([CCRM_TASK_NOTIFY_MAX_ATTEMPTS, date('Y-m-d H:i:s', $nowTs + 300 * ((int)$r['attempts'] + 1)), (int)$r['id']]);
                        }
                        $summary['failed'] += count($ids);
                    }
                }
            }
            $pdo->exec("DELETE FROM `notification_email_queue` WHERE `status` <> 'pending' AND `created_at` < NOW() - INTERVAL " . (int)CCRM_TASK_NOTIFY_HISTORY_DAYS . " DAY");
        } catch (\Throwable $e) {
            error_log('[ccrm task notify] queue failed: ' . $e->getMessage());
        } finally {
            if ($locked) {
                try { $pdo->query("SELECT RELEASE_LOCK('ccrm_task_notify_queue')"); } catch (\Throwable $e) {}
            }
        }
        return $summary;
    }
}

/* ------------------------------------------------------------------ daily job */

if (!function_exists('ccrm_task_notify_once')) {
    /** Claim a once-only key in notification_event_log. True when this call claimed it. */
    function ccrm_task_notify_once(PDO $pdo, string $key): bool {
        try {
            $s = $pdo->prepare("INSERT IGNORE INTO `notification_event_log` (`dedupe_key`) VALUES (?)");
            $s->execute([substr($key, 0, 191)]);
            return $s->rowCount() === 1;
        } catch (\Throwable $e) {
            return false;
        }
    }
}

if (!function_exists('ccrm_task_notify_digest_html')) {
    /** Inner HTML of a daily digest: overdue and due-today task lists. */
    function ccrm_task_notify_digest_html(array $overdue, array $dueToday, string $lang, string $appUrl, int $quietLeads = 0, int $quietUnowned = 0): string {
        $esc = static fn($s): string => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
        $html = '<p style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#4f46e5;font-weight:bold;margin:0 0 12px">'
            . $esc(ccrm_task_notify_kind_label('daily_digest', $lang)) . '</p>';
        $section = static function (string $heading, array $tasks, string $color) use ($esc, $appUrl, $lang): string {
            if (!$tasks) return '';
            $out = '<h3 style="font-size:15px;margin:16px 0 8px;color:' . $color . '">' . $esc($heading) . ' (' . count($tasks) . ')</h3><ul style="margin:0;padding-left:18px;font-size:14px;line-height:1.6">';
            // Every task is listed: old overdue work must stay visible, not hide behind "…and N more".
            foreach ($tasks as $tk) {
                $label = $esc($tk['title']);
                $when = $esc(trim(ccrm_format_date((string)$tk['deadline'], $lang) . ' ' . substr((string)($tk['deadline_time'] ?? ''), 0, 5)));
                $out .= '<li>' . ($appUrl !== '' ? '<a href="' . $esc($appUrl . '#task-' . rawurlencode((string)$tk['id'])) . '" style="color:#0f172a">' . $label . '</a>' : $label)
                    . ' <span style="color:#64748b">· ' . $when . '</span></li>';
            }
            return $out . '</ul>';
        };
        $html .= $section(ccrm_task_notify_t($lang, 'Overdue', 'Po termíne', 'Lejárt'), $overdue, '#e11d48');
        $html .= $section(ccrm_task_notify_t($lang, 'Due today', 'Termín dnes', 'Ma esedékes'), $dueToday, '#4f46e5');
        if ($quietLeads > 0 || $quietUnowned > 0) {
            // Leads without movement (api/lead_quiet_lib.php): one line, linking to My Tasks where the list is.
            $line = $esc(ccrm_task_notify_quiet_leads_text($quietLeads, $lang, $quietUnowned));
            $html .= '<p style="font-size:14px;margin:16px 0 0">' . ($appUrl !== '' ? '<a href="' . $esc($appUrl . '#tasks') . '" style="color:#0f172a">' . $line . '</a>' : $line) . '</p>';
        }
        return $html;
    }
}

if (!function_exists('ccrm_task_notify_digest_counts')) {
    /** "7 overdue, 2 due today" for the digest subject; a list with nothing in it is left out. */
    function ccrm_task_notify_digest_counts(int $overdue, int $due, string $lang, int $quietLeads = 0, int $quietUnowned = 0): string {
        $parts = [];
        if ($overdue > 0) $parts[] = ccrm_task_notify_t($lang, $overdue . ' overdue', 'po termíne ' . $overdue, $overdue . ' lejárt');
        if ($due > 0) $parts[] = ccrm_task_notify_t($lang, $due . ' due today', 'dnes ' . $due, $due . ' ma esedékes');
        if ($quietLeads > 0 || $quietUnowned > 0) $parts[] = ccrm_task_notify_quiet_leads_text($quietLeads, $lang, $quietUnowned);
        return implode(', ', $parts);
    }
}

if (!function_exists('ccrm_task_notify_quiet_leads_text')) {
    /**
     * The digest line (api/lead_quiet_lib.php): "3 leads without movement" for the reader's own
     * leads, then the leads nobody is on: "3 leads without movement, 2 with no owner", or
     * "2 leads without movement with no owner" when the reader has none of their own.
     */
    function ccrm_task_notify_quiet_leads_text(int $n, string $lang, int $unowned = 0): string {
        $count = static function (int $k) use ($lang): string {
            $sk = $k === 1 ? 'lead bez pohybu' : ($k >= 2 && $k <= 4 ? 'leady bez pohybu' : 'leadov bez pohybu');
            return ccrm_task_notify_t($lang, $k . ($k === 1 ? ' lead' : ' leads') . ' without movement', $k . ' ' . $sk, $k . ' mozgás nélküli lead');
        };
        if ($unowned <= 0) return $count($n);
        $noOwner = ccrm_task_notify_t($lang, 'with no owner', 'bez vlastníka', 'felelős nélkül');
        if ($n <= 0) return $count($unowned) . ' ' . $noOwner;
        return $count($n) . ', ' . $unowned . ' ' . $noOwner;
    }
}

if (!function_exists('ccrm_task_notify_daily')) {
    /**
     * task_due_today (owner + assignees, once, from each user's digestTime on the deadline day),
     * task_overdue (once when the deadline passes; only deadlines from yesterday on, so a first run
     * does not flood users with years of old tasks) and daily_digest (e-mail, once a day at
     * digestTime, weekdays only when asked, within CCRM_TASK_NOTIFY_DIGEST_WINDOW_HOURS).
     * `$now` is a local "YYYY-MM-DD HH:MM" override for tests. Never throws.
     */
    function ccrm_task_notify_daily(PDO $pdo, ?string $now = null): array {
        $summary = ['dueToday' => 0, 'overdue' => 0, 'digests' => 0];
        try {
            $now = $now ?? date('Y-m-d H:i');
            $today = substr($now, 0, 10);
            $hm = substr($now, 11, 5);
            $yesterday = date('Y-m-d', strtotime($today . ' -1 day'));
            $dir = ccrm_task_notify_directory($pdo);
            ccrm_task_notify_preload_prefs($pdo);
            $isDone = ccrm_task_notify_is_done_fn($pdo);
            $base = "t.`archived` = 0 AND t.`task_kind` IS NULL AND IFNULL(t.`external_source`, '') <> 'clickup'"; /* recurring-template: real tasks only */

            $stmt = $pdo->prepare("SELECT t.`id`, t.`title`, t.`status`, t.`priority`, t.`deadline`, t.`deadline_time`, t.`owner`" . (ccrm_task_people_ready($pdo) ? ', t.`owner_id`' : '') . " FROM `tasks` t WHERE {$base} AND t.`deadline` BETWEEN ? AND ?"); /* recurring-template: due/overdue scan of real tasks */
            $stmt->execute([$yesterday, $today]);
            $tasks = array_values(array_filter($stmt->fetchAll(PDO::FETCH_ASSOC) ?: [], static fn($r) => !$isDone($r['status'])));
            $assignees = [];
            if ($tasks) {
                $ids = array_column($tasks, 'id');
                $assignees = ccrm_task_assignee_rows($pdo, $ids); // task_id => [['id', 'name']]
            }
            // Once-keys already claimed, loaded in one SELECT so a run that has nothing new to send
            // does no INSERT IGNORE per task and person.
            $plan = [];
            foreach ($tasks as $tk) {
                $tid = (string)$tk['id'];
                $time = substr((string)($tk['deadline_time'] ?? ''), 0, 5);
                $passed = $tk['deadline'] < $today || ($tk['deadline'] === $today && $time !== '' && $hm >= $time);
                foreach (ccrm_task_notify_people_ids($pdo, $tk['owner'] ?? null, array_column($assignees[$tid] ?? [], 'name'), $tk['owner_id'] ?? null, array_column($assignees[$tid] ?? [], 'id')) as $uid => $u) {
                    $key = $passed ? 'overdue:' . $tid . ':' . $uid . ':' . $tk['deadline'] . ' ' . $time : 'due:' . $tid . ':' . $uid . ':' . $today;
                    $plan[$tid][$uid] = substr($key, 0, 191);
                }
            }
            $claimed = [];
            $allKeys = array_values(array_merge([], ...array_values(array_map('array_values', $plan))));
            foreach (array_chunk($allKeys, 500) as $chunk) {
                $c = $pdo->prepare("SELECT `dedupe_key` FROM `notification_event_log` WHERE `dedupe_key` IN (" . implode(',', array_fill(0, count($chunk), '?')) . ")");
                $c->execute($chunk);
                foreach ($c->fetchAll(PDO::FETCH_COLUMN) ?: [] as $k) $claimed[(string)$k] = true;
            }
            foreach ($tasks as $tk) {
                $tid = (string)$tk['id'];
                $time = substr((string)($tk['deadline_time'] ?? ''), 0, 5);
                $people = ccrm_task_notify_people_ids($pdo, $tk['owner'] ?? null, array_column($assignees[$tid] ?? [], 'name'), $tk['owner_id'] ?? null, array_column($assignees[$tid] ?? [], 'id'));
                $passed = $tk['deadline'] < $today || ($tk['deadline'] === $today && $time !== '' && $hm >= $time);
                $ev = ['taskId' => $tid, 'title' => (string)$tk['title'], 'priority' => (string)$tk['priority'], 'deadline' => (string)$tk['deadline'], 'deadlineTime' => $time];
                foreach ($people as $uid => $u) {
                    if (isset($claimed[$plan[$tid][$uid] ?? ''])) continue;
                    if ($passed) {
                        if (ccrm_task_notify_once($pdo, 'overdue:' . $tid . ':' . $uid . ':' . $tk['deadline'] . ' ' . $time)) {
                            $lang = (string)($u['lang'] ?? 'sk');
                            ccrm_task_notify_user($pdo, $u, $ev + ['kind' => 'task_overdue', 'body' => ccrm_task_notify_t($lang, 'Deadline passed', 'Termín uplynul', 'A határidő lejárt') . ': ' . trim(ccrm_notif_date_token($tk['deadline']) . ' ' . $time)]);
                            $summary['overdue']++;
                        }
                    } elseif ($tk['deadline'] === $today) {
                        $prefs = ccrm_task_notify_load_prefs($pdo, $uid);
                        if ($hm < (string)$prefs['options']['digestTime']) continue;
                        if (ccrm_task_notify_once($pdo, 'due:' . $tid . ':' . $uid . ':' . $today)) {
                            $lang = (string)($u['lang'] ?? 'sk');
                            ccrm_task_notify_user($pdo, $u, $ev + ['kind' => 'task_due_today', 'body' => ccrm_task_notify_t($lang, 'Due today', 'Termín dnes', 'Ma esedékes') . ($time !== '' ? ' ' . $time : '')]);
                            $summary['dueToday']++;
                        }
                    }
                }
            }

            // Daily digest.
            $weekend = (int)date('N', strtotime($today)) >= 6;
            $config = ccrm_task_notify_mail_config($pdo);
            if ($config !== null) {
                $appUrl = ccrm_task_notify_app_url($pdo);
                $claimedDigests = [];
                $quietCounts = null; // leads without movement (per person, and with no owner), loaded the first time a digest is due
                $seesLeads = [];     // who is told about the ones with no owner: everyone who may see leads
                $dk = $pdo->prepare("SELECT `dedupe_key` FROM `notification_event_log` WHERE `dedupe_key` LIKE ?");
                $dk->execute(['digest:%:' . $today]);
                foreach ($dk->fetchAll(PDO::FETCH_COLUMN) ?: [] as $k) $claimedDigests[(string)$k] = true;
                foreach ($dir['list'] as $u) {
                    $uid = (string)$u['id'];
                    if (!filter_var((string)$u['email'], FILTER_VALIDATE_EMAIL)) continue;
                    $prefs = ccrm_task_notify_load_prefs($pdo, $uid);
                    if (!ccrm_task_notify_wants($prefs, 'daily_digest', 'email')) continue;
                    if ($weekend && !empty($prefs['options']['digestWeekdaysOnly'])) continue;
                    $at = (string)$prefs['options']['digestTime'];
                    $windowEnd = date('H:i', strtotime($today . ' ' . $at . ' +' . CCRM_TASK_NOTIFY_DIGEST_WINDOW_HOURS . ' hours'));
                    if ($hm < $at || ($windowEnd > $at && $hm > $windowEnd)) continue;
                    $digestKey = 'digest:' . $uid . ':' . $today;
                    if (isset($claimedDigests[$digestKey])) continue;
                    // The reader's tasks as owner or assignee, by user id (a name only for a row whose id is still NULL).
                    [$mineSql, $mineParams] = ccrm_task_involves_sql($pdo, 't', $uid, (string)$u['name'], false);
                    $q = $pdo->prepare(
                        "SELECT DISTINCT t.`id`, t.`title`, t.`status`, t.`deadline`, t.`deadline_time`
                           FROM `tasks` t /* recurring-template: digest of real tasks */
                          WHERE {$base} AND t.`deadline` <= ? AND {$mineSql}
                          ORDER BY t.`deadline`, t.`deadline_time`"
                    );
                    $q->execute(array_merge([$today], $mineParams));
                    $overdue = [];
                    $due = [];
                    foreach ($q->fetchAll(PDO::FETCH_ASSOC) ?: [] as $r) {
                        if ($isDone($r['status'])) continue;
                        if ($r['deadline'] < $today) $overdue[] = $r; else $due[] = $r;
                    }
                    // Nothing to report: leave the key unclaimed, so a task assigned later this
                    // morning still makes it into a digest within the window.
                    require_once __DIR__ . '/lead_quiet_lib.php';
                    if ($quietCounts === null) {
                        $quietCounts = ccrm_lead_quiet_counts_by_user($pdo, $today); // empty when the setting is off
                        if ($quietCounts['unowned'] > 0) $seesLeads = ccrm_lead_quiet_sees_leads($pdo);
                    }
                    $quiet = (int)($quietCounts['mine'][$uid] ?? 0);
                    $quietUnowned = isset($seesLeads[$uid]) ? (int)$quietCounts['unowned'] : 0;
                    if (!$overdue && !$due && !$quiet && !$quietUnowned) continue;
                    if (!ccrm_task_notify_once($pdo, $digestKey)) continue;
                    $lang = (string)($u['lang'] ?? 'sk');
                    $subject = ccrm_task_notify_kind_label('daily_digest', $lang) . ': '
                        . ccrm_task_notify_digest_counts(count($overdue), count($due), $lang, $quiet, $quietUnowned);
                    $res = ccrm_task_notify_user($pdo, $u, [
                        'kind' => 'daily_digest',
                        'title' => $subject,
                        'emailSubject' => $subject,
                        'emailHtml' => ccrm_task_notify_digest_html($overdue, $due, $lang, $appUrl, $quiet, $quietUnowned),
                        'url' => '/#tasks',
                    ]);
                    if ($res['email']) $summary['digests']++;
                }
            }
            if (random_int(1, 50) === 1) {
                $pdo->exec("DELETE FROM `notification_event_log` WHERE `created_at` < NOW() - INTERVAL 60 DAY");
            }
        } catch (\Throwable $e) {
            error_log('[ccrm task notify] daily job failed: ' . $e->getMessage());
        }
        return $summary;
    }
}

if (!function_exists('ccrm_task_notify_run')) {
    /** Daily job, then the e-mail queue (so a digest or notice queued now goes out at once). */
    function ccrm_task_notify_run(PDO $pdo): array {
        $daily = ccrm_task_notify_daily($pdo);
        require_once __DIR__ . '/lead_quiet_lib.php';
        $quietLeads = ccrm_lead_quiet_run($pdo); // bell for leads that just went quiet (off unless the setting is on)
        $queue = ccrm_task_notify_process_queue($pdo);
        return ['daily' => $daily, 'queue' => $queue, 'quietLeads' => $quietLeads];
    }
}

if (!function_exists('ccrm_task_notify_maybe_run')) {
    /**
     * ccrm_task_notify_run() at most once per CCRM_TASK_NOTIFY_THROTTLE seconds across requests
     * (lock-file stamp, not system_settings, for the same reason as the reminder runner). Also
     * flushes push jobs deferred by this request. Never throws.
     */
    function ccrm_task_notify_maybe_run(PDO $pdo): void {
        ccrm_task_notify_flush_push($pdo);
        $fh = null;
        try {
            $file = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'ccrm-task-notify-' . md5(__DIR__) . '.stamp';
            $fh = @fopen($file, 'c+');
            if (!$fh || !flock($fh, LOCK_EX | LOCK_NB)) return;
            $last = (int)stream_get_contents($fh);
            if (time() - $last < CCRM_TASK_NOTIFY_THROTTLE) return;
            ftruncate($fh, 0);
            rewind($fh);
            fwrite($fh, (string)time());
            fflush($fh);
            ccrm_task_notify_run($pdo);
        } catch (\Throwable $e) {
            error_log('[ccrm task notify] ' . $e->getMessage());
        } finally {
            if ($fh) {
                flock($fh, LOCK_UN);
                fclose($fh);
            }
        }
    }
}
