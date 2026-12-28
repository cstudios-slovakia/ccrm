<?php
/**
 * Shared helpers for the database backup script and `php kprnq backup`.
 * No side effects on include: functions only.
 */

/** Tier name => [file prefix, default retention days, env var that overrides it]. */
function ccrm_backup_tiers(): array
{
    return [
        'daily'  => ['prefix' => 'ccrm_auto_',   'keepDays' => 14, 'env' => 'CCRM_BACKUP_KEEP_DAYS'],
        'hourly' => ['prefix' => 'ccrm_hourly_', 'keepDays' => 7,  'env' => 'CCRM_BACKUP_HOURLY_KEEP_DAYS'],
    ];
}

function ccrm_backup_dir(): string
{
    return getenv('CCRM_BACKUP_DIR') ?: ((getenv('HOME') ?: sys_get_temp_dir()) . '/db_backups');
}

/** Dump files of one tier, newest first: [['path','mtime','size'], ...]. */
function ccrm_backup_list(string $dir, string $tier): array
{
    $tiers = ccrm_backup_tiers();
    if (!isset($tiers[$tier])) {
        return [];
    }
    $rows = [];
    foreach (glob($dir . '/' . $tiers[$tier]['prefix'] . '*.sql.gz') ?: [] as $f) {
        $rows[] = ['path' => $f, 'mtime' => (int) filemtime($f), 'size' => (int) filesize($f)];
    }
    usort($rows, function ($a, $b) { return $b['mtime'] <=> $a['mtime']; });
    return $rows;
}

/** mtime of the newest dump of any tier, or null when there is none. */
function ccrm_backup_newest_time(string $dir): ?int
{
    $newest = null;
    foreach (array_keys(ccrm_backup_tiers()) as $tier) {
        $rows = ccrm_backup_list($dir, $tier);
        if ($rows && ($newest === null || $rows[0]['mtime'] > $newest)) {
            $newest = $rows[0]['mtime'];
        }
    }
    return $newest;
}

function ccrm_backup_age_text(int $seconds): string
{
    if ($seconds < 90) return $seconds . ' s';
    if ($seconds < 5400) return round($seconds / 60) . ' min';
    if ($seconds < 172800) return round($seconds / 3600, 1) . ' h';
    return round($seconds / 86400, 1) . ' days';
}

function ccrm_backup_size_text(int $bytes): string
{
    return $bytes >= 1048576 ? round($bytes / 1048576, 1) . ' MB' : round($bytes / 1024) . ' KB';
}

/**
 * The two cron lines an operator should install, with this install's real paths. The directory is
 * created by the line itself (`mkdir -p`): the shell opens the `>> backup.log` redirect BEFORE php
 * starts, so on a fresh install the line would fail without a word if it relied on the script to
 * create the folder.
 */
function ccrm_backup_cron_lines(string $appDir): string
{
    $php = 'php';
    $dir = escapeshellarg(rtrim(str_replace('\\', '/', $appDir), '/'));
    $mk = 'mkdir -p $HOME/db_backups && ';
    return "17 * * * * {$mk}cd {$dir} && {$php} scripts/backup/db_backup.php --tier=hourly >> \$HOME/db_backups/backup.log 2>&1\n"
         . "43 3 * * * {$mk}cd {$dir} && {$php} scripts/backup/db_backup.php >> \$HOME/db_backups/backup.log 2>&1\n";
}

/**
 * Whether a dump may start: the free space must be at least 3x the newest dump (a dump of the same
 * database is about as big again; the 3x leaves room for growth and for the previous file still being
 * there). With no earlier dump there is nothing to compare with, so it may start.
 *
 * @return array{ok:bool,message:string}
 */
function ccrm_backup_space_check(?float $freeBytes, int $newestSize): array
{
    if ($freeBytes === null || $newestSize <= 0) {
        return ['ok' => true, 'message' => ''];
    }
    $need = 3 * $newestSize;
    if ($freeBytes >= $need) {
        return ['ok' => true, 'message' => ''];
    }
    return [
        'ok' => false,
        'message' => 'not enough free disk space: ' . ccrm_backup_size_text((int) $freeBytes) . ' free, at least '
            . ccrm_backup_size_text($need) . ' needed (3x the newest dump of ' . ccrm_backup_size_text($newestSize) . ')',
    ];
}

/** Size of the newest dump of any tier in the directory (0 when there is none). */
function ccrm_backup_newest_size(string $dir): int
{
    $best = null;
    foreach (array_keys(ccrm_backup_tiers()) as $tier) {
        $rows = ccrm_backup_list($dir, $tier);
        if ($rows && ($best === null || $rows[0]['mtime'] > $best['mtime'])) {
            $best = $rows[0];
        }
    }
    return $best ? $best['size'] : 0;
}

/** Prints the newest dump per tier; used by `php kprnq backup status`. */
function ccrm_backup_print_status(string $dir): void
{
    echo "Backup directory: {$dir}\n";
    if (!is_dir($dir)) {
        echo "  (does not exist yet: no backup has run)\n";
    }
    $now = time();
    foreach (ccrm_backup_tiers() as $tier => $def) {
        $rows = ccrm_backup_list($dir, $tier);
        if (!$rows) {
            echo sprintf("  %-7s none\n", $tier);
            continue;
        }
        $n = $rows[0];
        echo sprintf(
            "  %-7s newest %s, %s ago, %s; %d file(s)\n",
            $tier,
            basename($n['path']),
            ccrm_backup_age_text(max(0, $now - $n['mtime'])),
            ccrm_backup_size_text($n['size']),
            count($rows)
        );
    }
}

/**
 * Load DB credentials from config.php constants in the given app directory.
 *
 * @return array{host:string,port:int,name:string,user:string,pass:string}
 */
function ccrm_backup_load_db_config(string $appDir): array
{
    if (!defined('DB_NAME')) {
        $candidates = [rtrim($appDir, '/') . '/config.php', rtrim($appDir, '/') . '/public/config.php'];
        $loaded = false;
        foreach ($candidates as $cfg) {
            if (is_file($cfg)) {
                require_once $cfg;
                $loaded = true;
                break;
            }
        }
        if (!$loaded) {
            throw new RuntimeException('config.php not found - run from the app docroot.');
        }
    }
    foreach (['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASS'] as $c) {
        if (!defined($c)) {
            throw new RuntimeException("config.php missing {$c}");
        }
    }
    return [
        'host' => (string)DB_HOST,
        'port' => (int)DB_PORT,
        'name' => (string)DB_NAME,
        'user' => (string)DB_USER,
        'pass' => (string)DB_PASS,
    ];
}
