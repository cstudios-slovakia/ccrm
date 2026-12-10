<?php
/**
 * Offline check of the presence push payload builders (api/time_presence_push.php). Nothing is sent.
 * Run:  php scripts/test-time-presence-push.php   (npm run test:time-presence-push)
 */
chdir(dirname(__DIR__));
date_default_timezone_set('Europe/Bratislava');
require_once __DIR__ . '/../public/api/time_presence_push.php';

$fails = 0;
$check = function (string $name, bool $ok, string $detail = '') use (&$fails) {
    echo ($ok ? "ok   " : "FAIL ") . $name . ($ok ? '' : "  $detail") . "\n";
    if (!$ok) { $fails++; }
};

// 07:50 UTC in November is 08:50 in Bratislava (CET).
$q = ccrm_tt_push_build_question('en', '2026-11-19 07:50:00', ['Website', 'Audit', 'Setup']);
$check('question title', $q['title'] === 'Still working?');
$check('question body names items and time', $q['body'] === "Website +2\nTimers pause at 08:50", json_encode($q['body']));
$check('question tag/renotify/interaction', $q['tag'] === 'tt-presence' && $q['renotify'] === true && $q['requireInteraction'] === true);
$check('question url and kind', $q['data']['url'] === '/#time-tracking' && $q['data']['kind'] === 'tt-presence');
$check('question has Yes / No buttons', array_column($q['actions'], 'action') === ['tt-confirm', 'tt-stop'] && array_column($q['actions'], 'title') === ['Yes', 'No, stop timers'], json_encode($q['actions']));
$check('question data carries phase and feedback', $q['data']['phase'] === 'question' && $q['data']['feedback'] === ['tt-confirm' => 'Check-in confirmed', 'tt-stop' => 'Timers stopped'], json_encode($q['data']));
$q1 = ccrm_tt_push_build_question('sk', '2026-11-19 07:50:00', ['Web']);
$check('question sk buttons', array_column($q1['actions'], 'title') === ['Áno', 'Nie, zastaviť']);
$check('question sk single', $q1['title'] === 'Stále pracuješ?' && $q1['body'] === "Web\nČasovače sa pozastavia o 08:50");
$q2 = ccrm_tt_push_build_question('hu', '2026-07-01 07:50:00', []);
$check('question hu summer time, no titles', $q2['title'] === 'Még dolgozol?' && $q2['body'] === 'Az időzítők 09:50-kor szünetelnek', json_encode($q2['body']));
$check('question hu buttons', array_column($q2['actions'], 'title') === ['Igen', 'Nem, leállítás']);

foreach (['en' => ['Paused at 08:50', 'Timers stopped at 08:50'], 'sk' => ['Pozastavené o 08:50', 'Časovače zastavené o 08:50'], 'hu' => ['Szüneteltetve: 08:50', 'Időzítők leállítva: 08:50']] as $lang => [$p, $s]) {
    $a = ccrm_tt_push_build_notice('paused', $lang, '2026-11-19 07:50:00');
    $b = ccrm_tt_push_build_notice('stopped', $lang, '2026-11-19 07:50:00');
    $check("paused $lang", $a['title'] === $p, $a['title']);
    $check("stopped $lang", $b['title'] === $s, $b['title']);
}
$a = ccrm_tt_push_build_notice('paused', 'en', '2026-11-19 07:50:00');
$check('paused tag/renotify/url', $a['tag'] === 'tt-presence' && $a['renotify'] === true && $a['data']['url'] === '/#time-tracking' && $a['data']['phase'] === 'paused');
$check('paused has Resume / Stop buttons', array_column($a['actions'], 'action') === ['tt-resume', 'tt-stop'] && array_column($a['actions'], 'title') === ['Resume', 'Stop'], json_encode($a['actions']));
$check('paused feedback', $a['data']['feedback'] === ['tt-resume' => 'Timers resumed', 'tt-stop' => 'Timers stopped']);
$stopped = ccrm_tt_push_build_notice('stopped', 'en', '2026-11-19 07:50:00');
$check('stopped has no buttons and no feedback', !array_key_exists('actions', $stopped) && !array_key_exists('feedback', $stopped['data']) && $stopped['data']['phase'] === 'stopped');

$c = ccrm_tt_push_build_cleared();
$check('cleared is silent data message', $c['silent'] === true && $c['tag'] === 'tt-presence' && $c['data'] === ['kind' => 'tt-presence-cleared'] && !isset($c['title']));

// Long-running reminder (longEntryWarnHours): own tag per item and step, quiet on a repeat, one Stop button.
$l = ccrm_tt_push_build_long('en', 'te-1', 10, 'Website');
$check('long title and body', $l['title'] === 'Timer running for 10 h' && $l['body'] === "Website\nStill on it? If not, stop it.", json_encode([$l['title'], $l['body']]));
$check('long tag per item and step, no renotify', $l['tag'] === 'tt-long-te-1-10' && $l['renotify'] === false && $l['requireInteraction'] === true);
$check('long has one Stop button answered by the service worker', array_column($l['actions'], 'action') === ['tt-stop'] && $l['data']['kind'] === 'tt-presence' && $l['data']['phase'] === 'long' && $l['data']['feedback'] === ['tt-stop' => 'Timers stopped'], json_encode($l));
$l2 = ccrm_tt_push_build_long('sk', 'te-1', 20, '');
$check('long sk, no title', $l2['title'] === 'Časovač beží už 20 h' && $l2['body'] === 'Stále na tom pracuješ? Ak nie, zastav ho.', json_encode([$l2['title'], $l2['body']]));
$l3 = ccrm_tt_push_build_long('hu', 'te-1', 8, 'Audit');
$check('long hu', $l3['title'] === 'Az időzítő már 8 órája fut', $l3['title']);

exit($fails ? 1 : 0);
