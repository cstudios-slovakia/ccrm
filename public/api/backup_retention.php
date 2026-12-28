<?php
/**
 * Remote snapshot retention selection (pure logic, zero side effects).
 *
 * Modes:
 *   - 'append_only' : ALWAYS returns [] (never deletes anything remotely).
 *   - 'gfs'         : Grandfather-Father-Son in UTC — keeps the newest snapshot in each
 *                     of the last N hourly (24), daily (14), and monthly (12) UTC buckets
 *                     (union of kept sets); returns older matching snapshot names.
 *   - 'days'        : returns matching snapshots strictly older than $nowTs - $keepDays * 86400.
 *
 * Files under files/ or names not matching koperniq_<host>_YYYYMMDD_HHMMSSZ... are ignored.
 */

if (!function_exists('ccrm_backup_parse_snapshot_ts')) {
    /**
     * Parse UTC Unix timestamp from a backup snapshot filename, or null if not a snapshot.
     */
    function ccrm_backup_parse_snapshot_ts(string $name): ?int {
        $norm = str_replace('\\', '/', trim($name));
        if ($norm === '' || str_starts_with(strtolower(ltrim($norm, '/')), 'files/') || strpos(strtolower($norm), '/files/') !== false) {
            return null;
        }
        $base = basename($norm);
        if (!preg_match('/^koperniq_[A-Za-z0-9._-]+_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})Z(?:\.[A-Za-z0-9._-]+)*$/', $base, $m)) {
            return null;
        }
        $y = (int)$m[1];
        $mo = (int)$m[2];
        $d = (int)$m[3];
        $h = (int)$m[4];
        $mi = (int)$m[5];
        $s = (int)$m[6];
        if (!checkdate($mo, $d, $y) || $h > 23 || $mi > 59 || $s > 59) {
            return null;
        }
        return gmmktime($h, $mi, $s, $mo, $d, $y);
    }
}

if (!function_exists('ccrm_backup_select_prunable')) {
    /**
     * @param array<int, string|array{name?:string}> $remoteSnapshots
     * @param array{hourly?:int,daily?:int,monthly?:int} $gfs
     * @return string[] Snapshot names safe to delete
     */
    function ccrm_backup_select_prunable(
        array $remoteSnapshots,
        string $mode,
        int $keepDays = 14,
        array $gfs = ['hourly' => 24, 'daily' => 14, 'monthly' => 12],
        ?int $nowTs = null
    ): array {
        $mode = strtolower(trim($mode));
        if ($mode === 'append_only' || $mode === '') {
            return [];
        }
        $now = $nowTs ?? time();

        $parsed = [];
        foreach ($remoteSnapshots as $item) {
            $name = is_array($item) ? (string)($item['name'] ?? '') : (string)$item;
            if ($name === '') {
                continue;
            }
            $ts = ccrm_backup_parse_snapshot_ts($name);
            if ($ts === null) {
                continue;
            }
            $parsed[] = ['name' => $name, 'ts' => $ts];
        }
        if (!$parsed) {
            return [];
        }

        if ($mode === 'days') {
            if ($keepDays < 1) {
                return [];
            }
            $cutoff = $now - ($keepDays * 86400);
            $prune = [];
            foreach ($parsed as $row) {
                if ($row['ts'] < $cutoff) {
                    $prune[] = $row['name'];
                }
            }
            return $prune;
        }

        if ($mode !== 'gfs') {
            return [];
        }

        $keepHours = max(0, (int)($gfs['hourly'] ?? 24));
        $keepDaily = max(0, (int)($gfs['daily'] ?? 14));
        $keepMonthly = max(0, (int)($gfs['monthly'] ?? 12));

        // Sort newest first (tie-break by name desc for determinism).
        usort($parsed, static function (array $a, array $b): int {
            if ($a['ts'] !== $b['ts']) {
                return $b['ts'] <=> $a['ts'];
            }
            return strcmp($b['name'], $a['name']);
        });

        // Build allowed UTC bucket keys.
        $allowedHourly = [];
        $curHourTs = (int)(floor($now / 3600) * 3600);
        for ($i = 0; $i < $keepHours; $i++) {
            $allowedHourly[gmdate('Y-m-d H', $curHourTs - ($i * 3600))] = true;
        }

        $allowedDaily = [];
        $curDayTs = gmmktime(0, 0, 0, (int)gmdate('n', $now), (int)gmdate('j', $now), (int)gmdate('Y', $now));
        for ($i = 0; $i < $keepDaily; $i++) {
            $allowedDaily[gmdate('Y-m-d', $curDayTs - ($i * 86400))] = true;
        }

        $allowedMonthly = [];
        $curYear = (int)gmdate('Y', $now);
        $curMonth = (int)gmdate('n', $now);
        for ($i = 0; $i < $keepMonthly; $i++) {
            $mIdx = ($curYear * 12 + ($curMonth - 1)) - $i;
            $y = intdiv($mIdx, 12);
            $m = ($mIdx % 12) + 1;
            $allowedMonthly[sprintf('%04d-%02d', $y, $m)] = true;
        }

        $kept = [];
        $hourlySeen = [];
        $dailySeen = [];
        $monthlySeen = [];

        foreach ($parsed as $row) {
            $ts = $row['ts'];
            $hKey = gmdate('Y-m-d H', $ts);
            $dKey = gmdate('Y-m-d', $ts);
            $mKey = gmdate('Y-m', $ts);

            if (isset($allowedHourly[$hKey]) && !isset($hourlySeen[$hKey])) {
                $hourlySeen[$hKey] = true;
                $kept[$row['name']] = true;
            }
            if (isset($allowedDaily[$dKey]) && !isset($dailySeen[$dKey])) {
                $dailySeen[$dKey] = true;
                $kept[$row['name']] = true;
            }
            if (isset($allowedMonthly[$mKey]) && !isset($monthlySeen[$mKey])) {
                $monthlySeen[$mKey] = true;
                $kept[$row['name']] = true;
            }
        }

        $prune = [];
        foreach ($parsed as $row) {
            if (!isset($kept[$row['name']])) {
                $prune[] = $row['name'];
            }
        }
        return $prune;
    }
}
