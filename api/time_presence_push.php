<?php
/**
 * Presence pushes of the time tracking module (TT2 D7.5, D8.4, C9): the question, "paused", "stopped" and a
 * silent "cleared". Payload builders are separate from the senders so they can be tested without sending.
 * The question and the "paused" notice carry action buttons (Yes / No, Resume / Stop). No token: the service worker
 * answers with the signed-in session through the same endpoint as the app, so a signed-out browser falls back to
 * opening the app (D8.4, C9 as changed on 2026-12-09). The service worker maps `action` ids to calls: tt-confirm,
 * tt-resume, tt-stop. `data.feedback` is the localized line it shows once the answer went through.
 */
require_once __DIR__ . '/webpush.php';
require_once __DIR__ . '/time_entries_lib.php';

if (!function_exists('ccrm_tt_push_language')) {
    /** The install language (en, sk, hu), Slovak when unset, like other server-side texts. */
    function ccrm_tt_push_language(?\PDO $pdo): string {
        try {
            if ($pdo) {
                $v = strtolower(trim((string)$pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'SYSTEM_LANGUAGE'")->fetchColumn()));
                if (in_array($v, ['en', 'sk', 'hu'], true)) {
                    return $v;
                }
            }
        } catch (\Throwable $e) {
        }
        return 'sk';
    }
}

if (!function_exists('ccrm_tt_push_text')) {
    function ccrm_tt_push_text(string $key, string $lang, string $time = ''): string {
        $texts = [
            'question' => ['en' => 'Still working?', 'sk' => 'Stále pracuješ?', 'hu' => 'Még dolgozol?'],
            'pause_at' => ['en' => 'Timers pause at {t}', 'sk' => 'Časovače sa pozastavia o {t}', 'hu' => 'Az időzítők {t}-kor szünetelnek'],
            'paused' => ['en' => 'Paused at {t}', 'sk' => 'Pozastavené o {t}', 'hu' => 'Szüneteltetve: {t}'],
            'stopped' => ['en' => 'Timers stopped at {t}', 'sk' => 'Časovače zastavené o {t}', 'hu' => 'Időzítők leállítva: {t}'],
            'btn_yes' => ['en' => 'Yes', 'sk' => 'Áno', 'hu' => 'Igen'],
            'btn_no' => ['en' => 'No, stop timers', 'sk' => 'Nie, zastaviť', 'hu' => 'Nem, leállítás'],
            'btn_resume' => ['en' => 'Resume', 'sk' => 'Pokračovať', 'hu' => 'Folytatás'],
            'btn_stop' => ['en' => 'Stop', 'sk' => 'Zastaviť', 'hu' => 'Leállítás'],
            'done_confirm' => ['en' => 'Check-in confirmed', 'sk' => 'Prítomnosť potvrdená', 'hu' => 'Munka megerősítve'],
            'done_stop' => ['en' => 'Timers stopped', 'sk' => 'Časovače zastavené', 'hu' => 'Időzítők leállítva'],
            'done_resume' => ['en' => 'Timers resumed', 'sk' => 'Časovače obnovené', 'hu' => 'Időzítők folytatva'],
            'long' => ['en' => 'Timer running for {t} h', 'sk' => 'Časovač beží už {t} h', 'hu' => 'Az időzítő már {t} órája fut'],
            'long_body' => ['en' => 'Still on it? If not, stop it.', 'sk' => 'Stále na tom pracuješ? Ak nie, zastav ho.', 'hu' => 'Még dolgozol rajta? Ha nem, állítsd le.'],
        ];
        $row = $texts[$key] ?? null;
        if ($row === null) {
            return '';
        }
        return str_replace('{t}', $time, $row[$lang] ?? $row['sk']);
    }
}

if (!function_exists('ccrm_tt_push_clock')) {
    /** "HH:MM" of a UTC "Y-m-d H:i:s" in the company time zone. */
    function ccrm_tt_push_clock(string $utc): string {
        try {
            return (new \DateTimeImmutable($utc, new \DateTimeZone('UTC')))->setTimezone(ccrm_tt_company_tz())->format('H:i');
        } catch (\Throwable $e) {
            return '';
        }
    }
}

if (!function_exists('ccrm_tt_push_build_question')) {
    function ccrm_tt_push_build_question(string $lang, string $deadlineUtc, array $runningTitles): array {
        $titles = array_values(array_filter(array_map(fn($t) => trim((string)$t), $runningTitles), fn($t) => $t !== ''));
        $names = $titles ? $titles[0] . (count($titles) > 1 ? ' +' . (count($titles) - 1) : '') : '';
        $line = ccrm_tt_push_text('pause_at', $lang, ccrm_tt_push_clock($deadlineUtc));
        return [
            'title' => ccrm_tt_push_text('question', $lang),
            'body' => $names !== '' ? $names . "\n" . $line : $line,
            'tag' => 'tt-presence',
            'renotify' => true,
            'requireInteraction' => true,
            'url' => '/#time-tracking',
            // Yes = still working (the app's "Still working"), No = stop every timer (the app's "Stop all").
            'actions' => [
                ['action' => 'tt-confirm', 'title' => ccrm_tt_push_text('btn_yes', $lang)],
                ['action' => 'tt-stop', 'title' => ccrm_tt_push_text('btn_no', $lang)],
            ],
            'data' => [
                'url' => '/#time-tracking',
                'kind' => 'tt-presence',
                'phase' => 'question',
                'feedback' => ['tt-confirm' => ccrm_tt_push_text('done_confirm', $lang), 'tt-stop' => ccrm_tt_push_text('done_stop', $lang)],
            ],
        ];
    }
}

if (!function_exists('ccrm_tt_push_build_notice')) {
    /** $key is 'paused' or 'stopped'. */
    function ccrm_tt_push_build_notice(string $key, string $lang, string $atUtc): array {
        $notice = [
            'title' => ccrm_tt_push_text($key, $lang, ccrm_tt_push_clock($atUtc)),
            'body' => '',
            'tag' => 'tt-presence',
            'renotify' => true,
            'url' => '/#time-tracking',
            'data' => ['url' => '/#time-tracking', 'kind' => 'tt-presence', 'phase' => $key],
        ];
        if ($key === 'paused') {
            // The app's "Resume" / "Stop" after the automatic pause. "Timers stopped" has nothing left to answer.
            $notice['actions'] = [
                ['action' => 'tt-resume', 'title' => ccrm_tt_push_text('btn_resume', $lang)],
                ['action' => 'tt-stop', 'title' => ccrm_tt_push_text('btn_stop', $lang)],
            ];
            $notice['data']['feedback'] = ['tt-resume' => ccrm_tt_push_text('done_resume', $lang), 'tt-stop' => ccrm_tt_push_text('done_stop', $lang)];
        }
        return $notice;
    }
}

if (!function_exists('ccrm_tt_push_build_long')) {
    /**
     * "Timer running for N h" (like Toggl's long-running reminder): sent when a running item crosses
     * longEntryWarnHours and every multiple of it. Its own tag per item and step, so it never replaces the
     * presence question; renotify off, so a repeated push of the same step stays quiet. The one button stops
     * every timer (the same answer as "No, stop timers"); a click on the body opens the app.
     */
    function ccrm_tt_push_build_long(string $lang, string $entryId, int $hours, string $title): array {
        $title = trim($title);
        $line = ccrm_tt_push_text('long_body', $lang);
        return [
            'title' => ccrm_tt_push_text('long', $lang, (string)$hours),
            'body' => $title !== '' ? $title . "\n" . $line : $line,
            'tag' => 'tt-long-' . $entryId . '-' . $hours,
            'renotify' => false,
            'requireInteraction' => true,
            'url' => '/#time-tracking',
            'actions' => [
                ['action' => 'tt-stop', 'title' => ccrm_tt_push_text('btn_no', $lang)],
            ],
            'data' => [
                'url' => '/#time-tracking',
                'kind' => 'tt-presence',
                'phase' => 'long',
                'feedback' => ['tt-stop' => ccrm_tt_push_text('done_stop', $lang)],
            ],
        ];
    }
}

if (!function_exists('ccrm_tt_push_long')) {
    function ccrm_tt_push_long(\PDO $pdo, string $userId, string $entryId, int $hours, string $title): int {
        return ccrm_send_push_to_user_id($pdo, $userId, ccrm_tt_push_build_long(ccrm_tt_push_language($pdo), $entryId, $hours, $title));
    }
}

if (!function_exists('ccrm_tt_push_build_cleared')) {
    function ccrm_tt_push_build_cleared(): array {
        return ['data' => ['kind' => 'tt-presence-cleared'], 'silent' => true, 'tag' => 'tt-presence'];
    }
}

if (!function_exists('ccrm_tt_push_question')) {
    function ccrm_tt_push_question(\PDO $pdo, string $userId, string $deadlineUtc, array $runningTitles): int {
        return ccrm_send_push_to_user_id($pdo, $userId, ccrm_tt_push_build_question(ccrm_tt_push_language($pdo), $deadlineUtc, $runningTitles));
    }
}

if (!function_exists('ccrm_tt_push_paused')) {
    function ccrm_tt_push_paused(\PDO $pdo, string $userId, string $pausedAtUtc): int {
        return ccrm_send_push_to_user_id($pdo, $userId, ccrm_tt_push_build_notice('paused', ccrm_tt_push_language($pdo), $pausedAtUtc));
    }
}

if (!function_exists('ccrm_tt_push_stopped')) {
    function ccrm_tt_push_stopped(\PDO $pdo, string $userId, string $atUtc): int {
        return ccrm_send_push_to_user_id($pdo, $userId, ccrm_tt_push_build_notice('stopped', ccrm_tt_push_language($pdo), $atUtc));
    }
}

if (!function_exists('ccrm_tt_push_cleared')) {
    function ccrm_tt_push_cleared(\PDO $pdo, string $userId): int {
        return ccrm_send_push_to_user_id($pdo, $userId, ccrm_tt_push_build_cleared());
    }
}
