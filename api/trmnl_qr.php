<?php
/**
 * Pure-PHP ISO 18004 Byte-mode QR code generator (Versions 1-10, ECC Level M).
 * Zero dependencies; mirrored bit-for-bit from src/utils/trmnlQr.ts.
 */

if (!function_exists('ccrm_trmnl_qr_matrix')) {
    /** @return array{exp:array<int,int>,log:array<int,int>} */
    function ccrm_trmnl_qr_gf_tables(): array {
        static $tables = null;
        if ($tables !== null) return $tables;
        $exp = array_fill(0, 512, 0);
        $log = array_fill(0, 256, 0);
        $x = 1;
        for ($i = 0; $i < 255; $i++) {
            $exp[$i] = $x;
            $exp[$i + 255] = $x;
            $log[$x] = $i;
            $x <<= 1;
            if ($x & 0x100) $x ^= 0x11d;
        }
        $tables = ['exp' => $exp, 'log' => $log];
        return $tables;
    }

    function ccrm_trmnl_qr_gf_mul(int $a, int $b): int {
        if ($a === 0 || $b === 0) return 0;
        $t = ccrm_trmnl_qr_gf_tables();
        return $t['exp'][$t['log'][$a] + $t['log'][$b]];
    }

    /** @return int[] */
    function ccrm_trmnl_qr_rs_ec(array $data, int $ecLen): array {
        $t = ccrm_trmnl_qr_gf_tables();
        $poly = [1];
        for ($i = 0; $i < $ecLen; $i++) {
            $next = array_fill(0, count($poly) + 1, 0);
            $factor = $t['exp'][$i];
            $pLen = count($poly);
            for ($j = 0; $j < $pLen; $j++) {
                $next[$j] ^= $poly[$j];
                $next[$j + 1] ^= ccrm_trmnl_qr_gf_mul($poly[$j], $factor);
            }
            $poly = $next;
        }
        $res = array_fill(0, $ecLen, 0);
        foreach ($data as $byte) {
            $factor = $byte ^ $res[0];
            array_shift($res);
            $res[] = 0;
            for ($j = 0; $j < $ecLen; $j++) {
                $res[$j] ^= ccrm_trmnl_qr_gf_mul($poly[$j + 1], $factor);
            }
        }
        return $res;
    }

    function ccrm_trmnl_qr_format_bits(int $mask): int {
        $data = $mask & 7;
        $rem = $data << 10;
        for ($i = 4; $i >= 0; $i--) {
            if ($rem & (1 << ($i + 10))) $rem ^= 0x537 << $i;
        }
        return (($data << 10) | $rem) ^ 0x5412;
    }

    function ccrm_trmnl_qr_version_bits(int $version): int {
        $rem = $version << 12;
        for ($i = 5; $i >= 0; $i--) {
            if ($rem & (1 << ($i + 12))) $rem ^= 0x1f25 << $i;
        }
        return ($version << 12) | $rem;
    }

    function ccrm_trmnl_qr_mask_matches(int $mask, int $r, int $c): bool {
        switch ($mask) {
            case 0: return (($r + $c) % 2) === 0;
            case 1: return ($r % 2) === 0;
            case 2: return ($c % 3) === 0;
            case 3: return (($r + $c) % 3) === 0;
            case 4: return ((intdiv($r, 2) + intdiv($c, 3)) % 2) === 0;
            case 5: return ((($r * $c) % 2) + (($r * $c) % 3)) === 0;
            case 6: return (((($r * $c) % 2) + (($r * $c) % 3)) % 2) === 0;
            default: return (((($r + $c) % 2) + (($r * $c) % 3)) % 2) === 0;
        }
    }

    function ccrm_trmnl_qr_score(array $m): int {
        $n = count($m);
        $penalty = 0;
        for ($r = 0; $r < $n; $r++) {
            $runCol = $m[$r][0];
            $runLen = 1;
            for ($c = 1; $c < $n; $c++) {
                if ($m[$r][$c] === $runCol) {
                    $runLen++;
                } else {
                    if ($runLen >= 5) $penalty += 3 + ($runLen - 5);
                    $runCol = $m[$r][$c];
                    $runLen = 1;
                }
            }
            if ($runLen >= 5) $penalty += 3 + ($runLen - 5);
        }
        for ($c = 0; $c < $n; $c++) {
            $runCol = $m[0][$c];
            $runLen = 1;
            for ($r = 1; $r < $n; $r++) {
                if ($m[$r][$c] === $runCol) {
                    $runLen++;
                } else {
                    if ($runLen >= 5) $penalty += 3 + ($runLen - 5);
                    $runCol = $m[$r][$c];
                    $runLen = 1;
                }
            }
            if ($runLen >= 5) $penalty += 3 + ($runLen - 5);
        }
        for ($r = 0; $r < $n - 1; $r++) {
            for ($c = 0; $c < $n - 1; $c++) {
                $b = $m[$r][$c];
                if ($b === $m[$r][$c + 1] && $b === $m[$r + 1][$c] && $b === $m[$r + 1][$c + 1]) {
                    $penalty += 3;
                }
            }
        }
        $dark = 0;
        for ($r = 0; $r < $n; $r++) {
            for ($c = 0; $c < $n; $c++) {
                if ($m[$r][$c]) $dark++;
            }
        }
        $pct = ($dark * 100.0) / ($n * $n);
        return $penalty + (int)floor(abs($pct - 50.0) / 5.0) * 10;
    }

    /**
     * @return bool[][]|null Square boolean matrix (true = black) or null if empty / > 213 bytes.
     */
    function ccrm_trmnl_qr_matrix(string $text): ?array {
        $len = strlen($text);
        if ($len === 0 || $len > 213) return null;

        $versions = [
            ['v' => 1, 'size' => 21, 'ec' => 10, 'g1b' => 1, 'g1d' => 16, 'g2b' => 0, 'g2d' => 0, 'align' => []],
            ['v' => 2, 'size' => 25, 'ec' => 16, 'g1b' => 1, 'g1d' => 28, 'g2b' => 0, 'g2d' => 0, 'align' => [6, 18]],
            ['v' => 3, 'size' => 29, 'ec' => 26, 'g1b' => 1, 'g1d' => 44, 'g2b' => 0, 'g2d' => 0, 'align' => [6, 22]],
            ['v' => 4, 'size' => 33, 'ec' => 18, 'g1b' => 2, 'g1d' => 32, 'g2b' => 0, 'g2d' => 0, 'align' => [6, 26]],
            ['v' => 5, 'size' => 37, 'ec' => 24, 'g1b' => 2, 'g1d' => 43, 'g2b' => 0, 'g2d' => 0, 'align' => [6, 30]],
            ['v' => 6, 'size' => 41, 'ec' => 16, 'g1b' => 4, 'g1d' => 27, 'g2b' => 0, 'g2d' => 0, 'align' => [6, 34]],
            ['v' => 7, 'size' => 45, 'ec' => 18, 'g1b' => 4, 'g1d' => 31, 'g2b' => 0, 'g2d' => 0, 'align' => [6, 22, 38]],
            ['v' => 8, 'size' => 49, 'ec' => 22, 'g1b' => 2, 'g1d' => 38, 'g2b' => 2, 'g2d' => 39, 'align' => [6, 24, 42]],
            ['v' => 9, 'size' => 53, 'ec' => 22, 'g1b' => 3, 'g1d' => 36, 'g2b' => 2, 'g2d' => 37, 'align' => [6, 26, 46]],
            ['v' => 10, 'size' => 57, 'ec' => 26, 'g1b' => 4, 'g1d' => 43, 'g2b' => 1, 'g2d' => 44, 'align' => [6, 28, 50]],
        ];

        $spec = null;
        foreach ($versions as $s) {
            $cap = $s['g1b'] * $s['g1d'] + $s['g2b'] * $s['g2d'];
            $overhead = $s['v'] >= 10 ? 3 : 2;
            if ($len <= $cap - $overhead) { $spec = $s; break; }
        }
        if ($spec === null) return null;

        $totalDataCw = $spec['g1b'] * $spec['g1d'] + $spec['g2b'] * $spec['g2d'];
        $bits = [];
        $pushBits = function (int $val, int $bitLen) use (&$bits): void {
            for ($i = $bitLen - 1; $i >= 0; $i--) $bits[] = ($val >> $i) & 1;
        };

        $pushBits(0b0100, 4);
        $pushBits($len, $spec['v'] >= 10 ? 16 : 8);
        for ($i = 0; $i < $len; $i++) $pushBits(ord($text[$i]), 8);

        $maxBits = $totalDataCw * 8;
        for ($i = 0; $i < 4 && count($bits) < $maxBits; $i++) $bits[] = 0;
        while ((count($bits) % 8) !== 0) $bits[] = 0;

        $dataCw = [];
        for ($i = 0; $i < count($bits); $i += 8) {
            $cw = 0;
            for ($b = 0; $b < 8; $b++) $cw = ($cw << 1) | $bits[$i + $b];
            $dataCw[] = $cw;
        }
        $padIdx = 0;
        while (count($dataCw) < $totalDataCw) {
            $dataCw[] = ($padIdx % 2 === 0) ? 0xec : 0x11;
            $padIdx++;
        }

        $blocks = [];
        $ecs = [];
        $off = 0;
        for ($b = 0; $b < $spec['g1b']; $b++) {
            $blk = array_slice($dataCw, $off, $spec['g1d']);
            $off += $spec['g1d'];
            $blocks[] = $blk;
            $ecs[] = ccrm_trmnl_qr_rs_ec($blk, $spec['ec']);
        }
        for ($b = 0; $b < $spec['g2b']; $b++) {
            $blk = array_slice($dataCw, $off, $spec['g2d']);
            $off += $spec['g2d'];
            $blocks[] = $blk;
            $ecs[] = ccrm_trmnl_qr_rs_ec($blk, $spec['ec']);
        }

        $finalCw = [];
        $maxData = max($spec['g1d'], $spec['g2d']);
        for ($i = 0; $i < $maxData; $i++) {
            foreach ($blocks as $blk) {
                if ($i < count($blk)) $finalCw[] = $blk[$i];
            }
        }
        for ($i = 0; $i < $spec['ec']; $i++) {
            foreach ($ecs as $ec) $finalCw[] = $ec[$i];
        }

        $finalBits = [];
        foreach ($finalCw as $cw) {
            for ($i = 7; $i >= 0; $i--) $finalBits[] = (($cw >> $i) & 1) === 1;
        }

        $n = $spec['size'];
        $grid = array_fill(0, $n, array_fill(0, $n, false));
        $locked = array_fill(0, $n, array_fill(0, $n, false));

        $drawFinder = function (int $r0, int $c0) use ($n, &$grid, &$locked): void {
            for ($dr = -1; $dr <= 7; $dr++) {
                for ($dc = -1; $dc <= 7; $dc++) {
                    $r = $r0 + $dr;
                    $c = $c0 + $dc;
                    if ($r < 0 || $r >= $n || $c < 0 || $c >= $n) continue;
                    $dark = $dr >= 0 && $dr <= 6 && $dc >= 0 && $dc <= 6 &&
                        ($dr === 0 || $dr === 6 || $dc === 0 || $dc === 6 || ($dr >= 2 && $dr <= 4 && $dc >= 2 && $dc <= 4));
                    $grid[$r][$c] = $dark;
                    $locked[$r][$c] = true;
                }
            }
        };

        $drawFinder(0, 0);
        $drawFinder(0, $n - 7);
        $drawFinder($n - 7, 0);

        for ($i = 8; $i < $n - 8; $i++) {
            $dark = ($i % 2) === 0;
            $grid[6][$i] = $dark; $locked[6][$i] = true;
            $grid[$i][6] = $dark; $locked[$i][6] = true;
        }

        $grid[4 * $spec['v'] + 9][8] = true;
        $locked[4 * $spec['v'] + 9][8] = true;

        $aLen = count($spec['align']);
        for ($ri = 0; $ri < $aLen; $ri++) {
            for ($ci = 0; $ci < $aLen; $ci++) {
                if (($ri === 0 && $ci === 0) || ($ri === 0 && $ci === $aLen - 1) || ($ri === $aLen - 1 && $ci === 0)) continue;
                $cr = $spec['align'][$ri];
                $cc = $spec['align'][$ci];
                for ($dr = -2; $dr <= 2; $dr++) {
                    for ($dc = -2; $dc <= 2; $dc++) {
                        $grid[$cr + $dr][$cc + $dc] = max(abs($dr), abs($dc)) !== 1;
                        $locked[$cr + $dr][$cc + $dc] = true;
                    }
                }
            }
        }

        for ($i = 0; $i <= 8; $i++) {
            if ($i !== 6) {
                $locked[8][$i] = true;
                $locked[$i][8] = true;
            }
        }
        for ($i = 0; $i < 8; $i++) {
            $locked[8][$n - 1 - $i] = true;
            if ($i < 7) $locked[$n - 1 - $i][8] = true;
        }

        if ($spec['v'] >= 7) {
            $vb = ccrm_trmnl_qr_version_bits($spec['v']);
            for ($i = 0; $i < 18; $i++) {
                $bit = (($vb >> $i) & 1) === 1;
                $r = intdiv($i, 3);
                $c = $n - 11 + ($i % 3);
                $grid[$r][$c] = $bit; $locked[$r][$c] = true;
                $grid[$c][$r] = $bit; $locked[$c][$r] = true;
            }
        }

        $bitIdx = 0;
        $bitTotal = count($finalBits);
        $upward = true;
        for ($col = $n - 1; $col >= 1; $col -= 2) {
            if ($col === 6) $col--;
            for ($step = 0; $step < $n; $step++) {
                $r = $upward ? ($n - 1 - $step) : $step;
                for ($dc = 0; $dc < 2; $dc++) {
                    $c = $col - $dc;
                    if ($locked[$r][$c]) continue;
                    $grid[$r][$c] = $bitIdx < $bitTotal ? $finalBits[$bitIdx] : false;
                    $bitIdx++;
                }
            }
            $upward = !$upward;
        }

        $best = null;
        $bestScore = PHP_INT_MAX;
        for ($mask = 0; $mask < 8; $mask++) {
            $cand = $grid;
            for ($r = 0; $r < $n; $r++) {
                for ($c = 0; $c < $n; $c++) {
                    if (!$locked[$r][$c] && ccrm_trmnl_qr_mask_matches($mask, $r, $c)) {
                        $cand[$r][$c] = !$cand[$r][$c];
                    }
                }
            }
            $fb = ccrm_trmnl_qr_format_bits($mask);
            for ($i = 0; $i <= 5; $i++) {
                $b = (($fb >> $i) & 1) === 1;
                $cand[8][$i] = $b;
                $cand[$n - 1 - $i][8] = $b;
            }
            $cand[8][7] = (($fb >> 6) & 1) === 1;
            $cand[$n - 7][8] = (($fb >> 6) & 1) === 1;
            $cand[8][8] = (($fb >> 7) & 1) === 1;
            $cand[8][$n - 8] = (($fb >> 7) & 1) === 1;
            $cand[7][8] = (($fb >> 8) & 1) === 1;
            $cand[8][$n - 7] = (($fb >> 8) & 1) === 1;
            for ($i = 9; $i <= 14; $i++) {
                $b = (($fb >> $i) & 1) === 1;
                $cand[14 - $i][8] = $b;
                $cand[8][$n - 15 + $i] = $b;
            }
            $sc = ccrm_trmnl_qr_score($cand);
            if ($sc < $bestScore) {
                $bestScore = $sc;
                $best = $cand;
            }
        }
        return $best;
    }

    function ccrm_trmnl_qr_payload(array $settings): string {
        $mode = ($settings['qrMode'] ?? 'url');
        if ($mode === 'wifi') {
            $ssid = trim((string)($settings['wifiSsid'] ?? ''));
            if ($ssid === '') return '';
            $sec = in_array($settings['wifiSecurity'] ?? 'WPA', ['WPA', 'WEP', 'nopass'], true)
                ? (string)$settings['wifiSecurity']
                : 'WPA';
            $pass = $sec === 'nopass' ? '' : (string)($settings['wifiPassword'] ?? '');
            $esc = fn(string $s) => preg_replace('/([\\\\;,:"])/', '\\\\$1', $s);
            return "WIFI:T:{$sec};S:" . $esc($ssid) . ";P:" . $esc($pass) . ";;";
        }
        if ($mode === 'text') return trim((string)($settings['text'] ?? ''));
        return trim((string)($settings['url'] ?? ''));
    }
}
