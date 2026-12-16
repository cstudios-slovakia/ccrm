<?php
/**
 * Backup helpers (scripts/backup/backup_lib.php) and the run-time guards of scripts/backup/db_backup.php.
 * No database needed.   Run:  php scripts/test-backup-lib.php   (npm run test:backup)
 */
require_once __DIR__ . '/backup/backup_lib.php';

$fails = 0;
$check = function (string $name, bool $ok, $detail = '') use (&$fails): void {
    if (!$ok) $fails++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . ($ok ? '' : "\n       " . (is_string($detail) ? $detail : json_encode($detail))) . "\n";
};

// The cron lines create the folder themselves: the shell opens the redirect before PHP starts.
$lines = explode("\n", trim(ccrm_backup_cron_lines('/home/u/app')));
$check('two cron lines', count($lines) === 2, $lines);
foreach ($lines as $i => $l) {
    $check("cron line " . ($i + 1) . " creates ~/db_backups before it redirects into it", strpos($l, 'mkdir -p $HOME/db_backups && cd ') !== false
        && strpos($l, 'mkdir -p') < strpos($l, '>> $HOME/db_backups/backup.log'), $l);
}

// Free space: at least 3x the newest dump; nothing to compare with when there is no dump yet.
$check('enough free space passes', ccrm_backup_space_check(40e6, 10e6)['ok'] === true);
$low = ccrm_backup_space_check(29e6, 10e6);
$check('under 3x the newest dump is refused with a readable message', $low['ok'] === false && strpos($low['message'], 'free disk space') !== false, $low);
$check('no earlier dump: nothing to compare, the run may start', ccrm_backup_space_check(1000.0, 0)['ok'] === true);
$check('free space unknown: the run may start', ccrm_backup_space_check(null, 10e6)['ok'] === true);

// The newest dump of any tier sets the size to compare with.
$dir = sys_get_temp_dir() . '/ccrm_backup_test_' . getmypid();
mkdir($dir);
file_put_contents($dir . '/ccrm_auto_20260101_000000.sql.gz', str_repeat('a', 100));
touch($dir . '/ccrm_auto_20260101_000000.sql.gz', time() - 7200);
file_put_contents($dir . '/ccrm_hourly_20260101_010000.sql.gz', str_repeat('b', 300));
file_put_contents($dir . '/ccrm_full_manual.sql.gz', str_repeat('c', 9999));
$check('the newest dump of either tier is used, manual dumps are ignored', ccrm_backup_newest_size($dir) === 300, ccrm_backup_newest_size($dir));
array_map('unlink', glob($dir . '/*'));
rmdir($dir);

// db_backup.php: checks zlib up front and removes its credentials file on every way out.
$src = (string)file_get_contents(__DIR__ . '/backup/db_backup.php');
$check("db_backup.php checks for zlib before it starts", strpos($src, "function_exists('gzopen')") !== false && strpos($src, "function_exists('gzopen')") < strpos($src, 'tempnam('));
$check('db_backup.php registers a shutdown cleanup for the credentials file', strpos($src, 'register_shutdown_function') !== false && strpos($src, '$cleanupFiles = [$cnf, $errFile, $partFile]') !== false);
$check('db_backup.php checks the free space before dumping', strpos($src, 'ccrm_backup_space_check(') !== false);

echo $fails === 0 ? "\nAll backup checks passed.\n" : "\n$fails FAILED\n";
exit($fails === 0 ? 0 : 1);
