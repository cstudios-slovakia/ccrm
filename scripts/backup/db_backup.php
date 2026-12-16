<?php
/**
 * Database backup. Two tiers:
 *   php scripts/backup/db_backup.php                 daily  -> ccrm_auto_<ts>.sql.gz   (keep 14 days)
 *   php scripts/backup/db_backup.php --tier=hourly   hourly -> ccrm_hourly_<ts>.sql.gz (keep 7 days)
 *
 * Run from the app docroot so config.php resolves (this is how cron invokes it).
 * It NEVER deletes manually-named ccrm_full_* dumps (long-term restore points) or any
 * file that does not match its own tier's name pattern.
 *
 * A dump is written to a hidden .part file and renamed only after the dump tool exited 0
 * and the file is a plausible size, so a failed run never leaves a truncated "newest backup".
 * The 0600 defaults-file that carries the database password (and the .part file) are removed by a
 * shutdown function on EVERY way out, a fatal error included. The run is skipped, with a clear
 * message, when zlib is missing or the free space is below 3x the newest dump.
 *
 * Env overrides: CCRM_BACKUP_DIR, CCRM_BACKUP_KEEP_DAYS, CCRM_BACKUP_HOURLY_KEEP_DAYS,
 * CCRM_BACKUP_OFFSITE_CMD (command run after a good dump with the dump path appended).
 *
 * Added after the 2026-07-06 data-loss incident: before this, no automated
 * backup existed and recovery relied on a one-off manual dump.
 */

if (php_sapi_name() !== 'cli') {
    http_response_code(403);
    exit("CLI only\n");
}

require_once __DIR__ . '/backup_lib.php';

$tier = 'daily';
foreach (array_slice($argv ?? [], 1) as $a) {
    if (strpos($a, '--tier=') === 0) {
        $tier = substr($a, 7);
    }
}
$tiers = ccrm_backup_tiers();
if (!isset($tiers[$tier])) {
    fwrite(STDERR, "unknown tier '{$tier}' (use daily or hourly)\n");
    exit(2);
}

$configPath = getcwd() . '/config.php';
if (!file_exists($configPath)) {
    $configPath = dirname(__DIR__, 2) . '/config.php';
}
if (!file_exists($configPath)) {
    fwrite(STDERR, "config.php not found - run from the app docroot\n");
    exit(1);
}
require $configPath;

foreach (['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASS'] as $c) {
    if (!defined($c)) {
        fwrite(STDERR, "config.php missing {$c}\n");
        exit(1);
    }
}

$destDir  = ccrm_backup_dir();
$keepDays = (int) (getenv($tiers[$tier]['env']) ?: $tiers[$tier]['keepDays']);
if (!is_dir($destDir) && !mkdir($destDir, 0700, true) && !is_dir($destDir)) {
    fwrite(STDERR, "cannot create backup dir {$destDir}\n");
    exit(1);
}

$prefix  = $tiers[$tier]['prefix'];
$outFile = "{$destDir}/{$prefix}" . date('Ymd_His') . '.sql.gz';
$partFile = "{$destDir}/." . basename($outFile) . '.part';

// Temporary files of this run: removed on every exit path (see the file header).
$cleanupFiles = [];
register_shutdown_function(function () use (&$cleanupFiles) {
    foreach ($cleanupFiles as $f) {
        if (is_string($f) && $f !== '' && file_exists($f)) {
            @unlink($f);
        }
    }
});

function ccrm_backup_fail(string $msg, array $cleanup = []): void
{
    foreach ($cleanup as $f) {
        @unlink($f);
    }
    fwrite(STDERR, date('c') . " BACKUP FAILED: {$msg}\n");
    exit(1);
}

// The dump is compressed by PHP: without zlib there is no way to write it.
if (!function_exists('gzopen')) {
    ccrm_backup_fail('the PHP zlib extension is not installed (gzopen is missing); enable it or ask the host');
}

// Hourly dumps for 7 days are up to 168 files: do not fill the disk of a small hosting plan.
$free = @disk_free_space($destDir);
$space = ccrm_backup_space_check($free === false ? null : (float) $free, ccrm_backup_newest_size($destDir));
if (!$space['ok']) {
    ccrm_backup_fail($space['message']);
}

// Credentials go in a 0600 defaults-file so the password never appears in the
// process list or shell history. mysqldump and mariadb-dump read different groups.
$cnf = tempnam(sys_get_temp_dir(), 'ccrmdump');
if ($cnf === false) {
    ccrm_backup_fail('cannot create a temporary file for the database credentials');
}
$errFile = $cnf . '.err';
$cleanupFiles = [$cnf, $errFile, $partFile];
chmod($cnf, 0600);
$cnfBody = "host=" . DB_HOST . "\nport=" . DB_PORT . "\nuser=" . DB_USER . "\npassword=\"" . addcslashes(DB_PASS, "\\\"") . "\"\n";
file_put_contents($cnf, "[mysqldump]\n{$cnfBody}[mariadb-dump]\n{$cnfBody}");

// Prefer mysqldump; fall back to mariadb-dump (newer MariaDB ships only that name).
$tool = null;
foreach (['mysqldump', 'mariadb-dump'] as $cand) {
    $probe = @shell_exec((stripos(PHP_OS, 'WIN') === 0 ? 'where ' : 'command -v ') . $cand . ' 2>' . (stripos(PHP_OS, 'WIN') === 0 ? 'NUL' : '/dev/null'));
    if ($probe && trim($probe) !== '') {
        $tool = $cand;
        break;
    }
}
if ($tool === null) {
    ccrm_backup_fail('neither mysqldump nor mariadb-dump found in PATH', [$cnf]);
}

// stderr goes to its own file (deprecation notes must never land inside the dump);
// stdout is compressed by PHP so the dump tool's real exit code is visible.
$cmd = $tool . ' --defaults-extra-file=' . escapeshellarg($cnf)
     . ' --single-transaction --quick --routines --triggers --no-tablespaces '
     . escapeshellarg(DB_NAME);
$proc = proc_open($cmd, [1 => ['pipe', 'w'], 2 => ['file', $errFile, 'w']], $pipes);
if (!is_resource($proc)) {
    ccrm_backup_fail("could not start {$tool}", [$cnf, $errFile]);
}
$gz = gzopen($partFile, 'wb6');
if (!$gz) {
    proc_terminate($proc);
    ccrm_backup_fail("cannot write {$partFile}", [$cnf, $errFile]);
}
while (!feof($pipes[1])) {
    $chunk = fread($pipes[1], 1 << 20);
    if ($chunk === false) {
        break;
    }
    if ($chunk !== '') {
        gzwrite($gz, $chunk);
    }
}
gzclose($gz);
fclose($pipes[1]);
$rc = proc_close($proc);

$err = trim((string) @file_get_contents($errFile));
@unlink($cnf);
@unlink($errFile);

clearstatcache();
$size = file_exists($partFile) ? filesize($partFile) : 0;
if ($rc !== 0 || $size < 1000) {
    ccrm_backup_fail("rc={$rc}, size={$size}: {$err}", [$partFile]);
}
if (!rename($partFile, $outFile)) {
    ccrm_backup_fail("cannot move {$partFile} to {$outFile}", [$partFile]);
}

// Prune this tier only (its own name pattern); ccrm_full_* and other files stay.
$cutoff = time() - $keepDays * 86400;
$pruned = 0;
foreach (glob("{$destDir}/{$prefix}*.sql.gz") ?: [] as $f) {
    if (filemtime($f) < $cutoff) {
        @unlink($f);
        $pruned++;
    }
}
// Leftovers of a run that was killed half way.
foreach (glob("{$destDir}/.{$prefix}*.sql.gz.part") ?: [] as $f) {
    if (filemtime($f) < time() - 86400) {
        @unlink($f);
    }
}

echo date('c') . " OK [{$tier}] {$outFile} (" . ccrm_backup_size_text($size) . "), pruned {$pruned} old\n";

// Optional off-site copy. A failure is reported but never fails the backup.
$offsite = getenv('CCRM_BACKUP_OFFSITE_CMD');
if (($offsite === false || $offsite === '') && defined('CCRM_BACKUP_OFFSITE_CMD')) {
    $offsite = constant('CCRM_BACKUP_OFFSITE_CMD');
}
if (is_string($offsite) && trim($offsite) !== '') {
    exec($offsite . ' ' . escapeshellarg($outFile) . ' 2>&1', $offOut, $offRc);
    if ($offRc === 0) {
        echo date('c') . " off-site copy OK\n";
    } else {
        fwrite(STDERR, date('c') . " OFF-SITE COPY FAILED (rc={$offRc}): " . trim(implode(' ', $offOut)) . "\n");
    }
}
