<?php
/**
 * Pure-PHP TRMNL 2-bit / 4-bit grayscale PNG renderer & refresh-schedule resolver.
 * Works on plain PHP shared hosting (php-gd + zlib) and Docker without Chromium or ImageMagick.
 */

require_once __DIR__ . '/trmnl_widgets_data.php';
require_once __DIR__ . '/trmnl_widgets_render.php';

if (!function_exists('ccrm_trmnl_grid_spec')) {
    /** @return array{width:int,height:int,cols:int,rows:int,barHeight:int,bitDepth:int} */
    function ccrm_trmnl_grid_spec(string $modelKey): array {
        if ($modelKey === 'trmnl_x') {
            return [
                'width' => 1872,
                'height' => 1404,
                'cols' => 3,
                'rows' => 2,
                'barHeight' => 62,
                'bitDepth' => 4,
            ];
        }
        return [
            'width' => 800,
            'height' => 480,
            'cols' => 3,
            'rows' => 1,
            'barHeight' => 38,
            'bitDepth' => 2,
        ];
    }

    function ccrm_trmnl_clamp_refresh($val, int $fallback = 900): int {
        $n = is_numeric($val) ? (int)$val : $fallback;
        return max(60, min(86400, $n));
    }

    /** True if rule matches local weekday (1=Mon..7=Sun) and minute-of-day (0..1439). */
    function ccrm_trmnl_rule_matches(array $rule, int $isoDay, int $minute): bool {
        $days = array_map('intval', is_array($rule['days'] ?? null) ? $rule['days'] : []);
        if (!$days) return false;
        $from = max(0, min(1439, (int)($rule['fromMinute'] ?? 0)));
        $to = max(0, min(1440, (int)($rule['toMinute'] ?? 1440)));

        if ($from === $to || ($from === 0 && $to === 1440)) {
            return in_array($isoDay, $days, true);
        }
        if ($from < $to) {
            return in_array($isoDay, $days, true) && $minute >= $from && $minute < $to;
        }
        // Midnight-wrapping rule (e.g. 18:00..08:00)
        if ($minute >= $from && in_array($isoDay, $days, true)) return true;
        $yesterday = $isoDay === 1 ? 7 : $isoDay - 1;
        return $minute < $to && in_array($yesterday, $days, true);
    }

    /**
     * Seconds until the next rule boundary (start/end) so devices wake promptly when work hours begin.
     */
    function ccrm_trmnl_seconds_to_next_boundary(array $rules, int $nowTs): ?int {
        if (!$rules) return null;
        $dayStart = strtotime(date('Y-m-d 00:00:00', $nowTs));
        if ($dayStart === false) return null;
        $best = null;
        for ($offset = 0; $offset <= 1; $offset++) {
            $base = $dayStart + $offset * 86400;
            $isoDay = (int)date('N', $base);
            foreach ($rules as $rule) {
                $days = array_map('intval', is_array($rule['days'] ?? null) ? $rule['days'] : []);
                if (!in_array($isoDay, $days, true)) continue;
                $from = max(0, min(1439, (int)($rule['fromMinute'] ?? 0)));
                $to = max(0, min(1440, (int)($rule['toMinute'] ?? 1440)));
                foreach ([$from, $to] as $m) {
                    $ts = $base + $m * 60;
                    if ($ts > $nowTs + 60) {
                        $diff = $ts - $nowTs;
                        if ($best === null || $diff < $best) $best = $diff;
                    }
                }
            }
        }
        return $best;
    }

    /**
     * Resolve effective screen + refresh rate for $screen at $nowTs.
     *
     * @return array{screen:array,refreshRate:int,matchedRuleLabel:?string}
     */
    function ccrm_trmnl_resolve_schedule(PDO $pdo, array $screen, int $nowTs): array {
        $layout = is_array($screen['layout'] ?? null) ? $screen['layout'] : [];
        $sched = is_array($layout['schedule'] ?? null) ? $layout['schedule'] : [];
        $defaultRefresh = ccrm_trmnl_clamp_refresh($sched['defaultRefreshSeconds'] ?? 900, 900);
        $rules = is_array($sched['rules'] ?? null) ? $sched['rules'] : [];

        $isoDay = (int)date('N', $nowTs);
        $minute = (int)date('G', $nowTs) * 60 + (int)date('i', $nowTs);

        $refresh = $defaultRefresh;
        $effective = $screen;
        $matchedLabel = null;

        foreach ($rules as $rule) {
            if (!is_array($rule)) continue;
            if (!ccrm_trmnl_rule_matches($rule, $isoDay, $minute)) continue;
            $refresh = ccrm_trmnl_clamp_refresh($rule['refreshSeconds'] ?? $defaultRefresh, $defaultRefresh);
            $matchedLabel = isset($rule['label']) ? trim((string)$rule['label']) : null;
            $altId = isset($rule['screenId']) ? trim((string)$rule['screenId']) : '';
            if ($altId !== '' && $altId !== (string)$screen['id'] && function_exists('ccrm_devices_get_screen')) {
                $alt = ccrm_devices_get_screen($pdo, $altId);
                if ($alt && (string)$alt['modelKey'] === (string)$screen['modelKey']) {
                    $effective = $alt;
                }
            }
            break;
        }

        $nextBoundary = ccrm_trmnl_seconds_to_next_boundary($rules, $nowTs);
        if ($nextBoundary !== null && $nextBoundary < $refresh) {
            $refresh = max(60, $nextBoundary);
        }

        return [
            'screen' => $effective,
            'refreshRate' => $refresh,
            'matchedRuleLabel' => $matchedLabel,
        ];
    }

    function ccrm_trmnl_png_chunk(string $type, string $data): string {
        $len = pack('N', strlen($data));
        $crc = pack('N', crc32($type . $data));
        return $len . $type . $data . $crc;
    }

    /**
     * Encode a GD image into an uncompressed-palette true grayscale PNG (2-bit 4-gray or 4-bit 16-gray).
     * Produces compact ~8-20 KB files well within TRMNL OG's 90 KB non-PSRAM limit.
     */
    function ccrm_trmnl_encode_gray_png($im, int $bitDepth = 2): string {
        if (!function_exists('imagesx')) throw new \RuntimeException('PHP GD extension is required');
        if (!function_exists('imagesy')) throw new \RuntimeException('PHP GD extension is required');
        if (!function_exists('imagecolorat')) throw new \RuntimeException('PHP GD extension is required');
        $w = imagesx($im);
        $h = imagesy($im);
        $bitDepth = ($bitDepth === 4) ? 4 : 2;
        $levels = ($bitDepth === 4) ? 15 : 3;
        $ppb = ($bitDepth === 4) ? 2 : 4; // pixels per byte
        $shiftStep = $bitDepth;

        $raw = '';
        for ($y = 0; $y < $h; $y++) {
            $raw .= "\x00"; // PNG filter: None
            $byte = 0;
            $inByte = 0;
            for ($x = 0; $x < $w; $x++) {
                $rgb = imagecolorat($im, $x, $y);
                $r = ($rgb >> 16) & 0xFF;
                $g = ($rgb >> 8) & 0xFF;
                $b = $rgb & 0xFF;
                $lum = (int)round(0.299 * $r + 0.587 * $g + 0.114 * $b);
                $q = min($levels, max(0, (int)round(($lum * $levels) / 255)));
                $byte = ($byte << $shiftStep) | $q;
                $inByte++;
                if ($inByte === $ppb) {
                    $raw .= chr($byte);
                    $byte = 0;
                    $inByte = 0;
                }
            }
            if ($inByte > 0) {
                $byte <<= ($ppb - $inByte) * $shiftStep;
                $raw .= chr($byte);
            }
        }

        $ihdr = pack('NNCCCCC', $w, $h, $bitDepth, 0, 0, 0, 0);
        $idat = gzcompress($raw, 9);
        return "\x89PNG\r\n\x1a\n"
            . ccrm_trmnl_png_chunk('IHDR', $ihdr)
            . ccrm_trmnl_png_chunk('IDAT', $idat !== false ? $idat : '')
            . ccrm_trmnl_png_chunk('IEND', '');
    }

    /** @return array{regular:?string,bold:?string} */
    function ccrm_trmnl_fonts(): array {
        static $cached = null;
        if ($cached !== null) return $cached;
        $regCandidates = [
            __DIR__ . '/fonts/DejaVuSans.ttf',
            dirname(__DIR__) . '/public/api/fonts/DejaVuSans.ttf',
            '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
            '/usr/share/fonts/dejavu/DejaVuSans.ttf',
            '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
            '/System/Library/Fonts/Supplemental/Arial.ttf',
            '/Library/Fonts/Arial.ttf',
        ];
        $boldCandidates = [
            __DIR__ . '/fonts/DejaVuSans-Bold.ttf',
            dirname(__DIR__) . '/public/api/fonts/DejaVuSans-Bold.ttf',
            '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
            '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf',
            '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
            '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
            '/Library/Fonts/Arial Bold.ttf',
        ];
        $reg = null;
        foreach ($regCandidates as $p) {
            if (@is_file($p) && @is_readable($p)) { $reg = $p; break; }
        }
        $bold = $reg;
        foreach ($boldCandidates as $p) {
            if (@is_file($p) && @is_readable($p)) { $bold = $p; break; }
        }
        $cached = ['regular' => $reg, 'bold' => $bold];
        return $cached;
    }

    function ccrm_trmnl_str_len(string $s): int {
        return function_exists('mb_strlen') ? mb_strlen($s, 'UTF-8') : strlen($s);
    }

    function ccrm_trmnl_str_sub(string $s, int $start, int $len): string {
        return function_exists('mb_substr') ? mb_substr($s, $start, $len, 'UTF-8') : substr($s, $start, $len);
    }

    function ccrm_trmnl_str_upper(string $s): string {
        return function_exists('mb_strtoupper') ? mb_strtoupper($s, 'UTF-8') : strtoupper($s);
    }

    function ccrm_trmnl_text_width(string $text, float $pt, ?string $font): int {
        if ($text === '') return 0;
        if ($font && function_exists('imagettfbbox')) {
            $box = @imagettfbbox($pt, 0, $font, $text);
            if (is_array($box)) return (int)abs($box[2] - $box[0]);
        }
        $gdFont = $pt >= 16 ? 5 : ($pt >= 12 ? 4 : 3);
        return function_exists('imagefontwidth') ? ccrm_trmnl_str_len($text) * imagefontwidth($gdFont) : ccrm_trmnl_str_len($text) * 8;
    }

    function ccrm_trmnl_truncate(string $text, int $maxWidth, float $pt, ?string $font): string {
        $text = trim($text);
        if ($text === '' || ccrm_trmnl_text_width($text, $pt, $font) <= $maxWidth) return $text;
        $len = ccrm_trmnl_str_len($text);
        while ($len > 1) {
            $cand = ccrm_trmnl_str_sub($text, 0, $len - 1) . '…';
            if (ccrm_trmnl_text_width($cand, $pt, $font) <= $maxWidth) return $cand;
            $len--;
        }
        return '…';
    }

    function ccrm_trmnl_draw_text($im, float $pt, int $x, int $yTop, int $color, string $text, ?string $font): void {
        if ($text === '') return;
        if ($font && function_exists('imagettftext')) {
            $baselineY = $yTop + (int)round($pt * 1.05);
            if (@imagettftext($im, $pt, 0, $x, $baselineY, $color, $font, $text) !== false) {
                return;
            }
        }
        $gdFont = $pt >= 16 ? 5 : ($pt >= 12 ? 4 : 3);
        if (function_exists('imagestring')) {
            if (function_exists('iconv')) {
                $ascii = @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $text);
                if (is_string($ascii) && $ascii !== '') $text = $ascii;
            }
            imagestring($im, $gdFont, $x, $yTop, $text, $color);
        }
    }

    /** @return string[] */
    function ccrm_trmnl_wrap_lines(string $text, int $maxWidth, float $pt, ?string $font): array {
        $words = preg_split('/\s+/', trim($text)) ?: [];
        if (!$words) return [''];
        $lines = [];
        $cur = '';
        foreach ($words as $w) {
            $cand = $cur === '' ? $w : "{$cur} {$w}";
            if ($cur !== '' && ccrm_trmnl_text_width($cand, $pt, $font) > $maxWidth) {
                $lines[] = $cur;
                $cur = $w;
            } else {
                $cur = $cand;
            }
        }
        if ($cur !== '') $lines[] = $cur;
        return $lines;
    }

    function ccrm_trmnl_t(string $lang, string $en, string $sk, string $hu): string {
        return $lang === 'sk' ? $sk : ($lang === 'hu' ? $hu : $en);
    }

    function ccrm_trmnl_fmt_duration(int $minutes, string $lang): string {
        $mins = max(0, $minutes);
        $h = intdiv($mins, 60);
        $m = $mins % 60;
        if ($lang === 'sk') {
            if ($h > 0 && $m > 0) return "{$h} h {$m} min";
            return $h > 0 ? "{$h} h" : "{$m} min";
        }
        if ($lang === 'hu') {
            if ($h > 0 && $m > 0) return "{$h} ó {$m} p";
            return $h > 0 ? "{$h} óra" : "{$m} perc";
        }
        if ($h > 0 && $m > 0) return "{$h}h {$m}m";
        return $h > 0 ? "{$h}h" : "{$m} min";
    }

    function ccrm_trmnl_draw_rect_border($im, int $x1, int $y1, int $x2, int $y2, int $color, int $thick): void {
        if (!function_exists('imagerectangle')) return;
        for ($i = 0; $i < $thick; $i++) {
            imagerectangle($im, $x1 + $i, $y1 + $i, $x2 - $i, $y2 - $i, $color);
        }
    }

    function ccrm_trmnl_draw_room_widget($im, array $rect, array $widget, ?array $roomsData, int $nowTs, float $scale, string $lang, array $colors, array $fonts): void {
        if (!function_exists('imagefilledrectangle')) return;
        if (!function_exists('imageline')) return;
        if (!function_exists('imagerectangle')) return;
        [$x, $y, $w, $h] = $rect;
        $pad = (int)round(14 * $scale);
        $ix = $x + $pad;
        $iw = max(40, $w - $pad * 2);
        $curY = $y + $pad;
        $maxY = $y + $h - $pad;

        $settings = is_array($widget['settings'] ?? null) ? $widget['settings'] : [];
        $roomId = (string)($settings['roomId'] ?? '');
        $showName = ($settings['showRoomName'] ?? true) !== false;
        $rooms = is_array($roomsData['rooms'] ?? null) ? $roomsData['rooms'] : [];
        $room = null;
        foreach ($rooms as $r) {
            if ((string)($r['id'] ?? '') === $roomId) { $room = $r; break; }
        }

        if ($roomId === '' || !$room) {
            $t1 = ccrm_trmnl_t($lang, 'Meeting room', 'Zasadačka', 'Tárgyaló');
            $t2 = $roomId !== ''
                ? ccrm_trmnl_t($lang, 'Room unavailable', 'Miestnosť nedostupná', 'A helyiség nem elérhető')
                : ccrm_trmnl_t($lang, 'Select a room in settings', 'Vyberte zasadačku', 'Válasszon tárgyalót');
            ccrm_trmnl_draw_text($im, 12 * $scale, $ix, $y + (int)($h / 2) - (int)(18 * $scale), $colors['black'], $t1, $fonts['bold']);
            ccrm_trmnl_draw_text($im, 10 * $scale, $ix, $y + (int)($h / 2) + (int)(4 * $scale), $colors['dark'], ccrm_trmnl_truncate($t2, $iw, 10 * $scale, $fonts['regular']), $fonts['regular']);
            return;
        }

        $rules = is_array($room['rules'] ?? null) ? $room['rules'] : ($roomsData['settings'] ?? ['openMinute' => 480, 'closeMinute' => 1080, 'allowWeekends' => false]);
        $openMin = (int)($rules['openMinute'] ?? 480);
        $closeMin = (int)($rules['closeMinute'] ?? 1080);
        $dayStart = strtotime(date('Y-m-d 00:00:00', $nowTs)) ?: $nowTs;
        $openTs = $dayStart + $openMin * 60;
        $closeTs = $dayStart + $closeMin * 60;

        $bookings = [];
        foreach (is_array($roomsData['reservations'] ?? null) ? $roomsData['reservations'] : [] as $res) {
            if ((string)($res['roomId'] ?? '') !== $roomId) continue;
            $s = strtotime((string)($res['start'] ?? ''));
            $e = strtotime((string)($res['end'] ?? ''));
            if ($s === false || $e === false || $e <= $s) continue;
            if ($e <= $dayStart || $s >= $dayStart + 86400) continue;
            $bookings[] = ['s' => $s, 'e' => $e, 'title' => (string)($res['title'] ?? '') ?: ccrm_trmnl_t($lang, 'Reserved', 'Rezervované', 'Foglalt')];
        }
        usort($bookings, fn($a, $b) => $a['s'] <=> $b['s']);

        $current = null;
        $busyUntil = null;
        $next = null;
        foreach ($bookings as $b) {
            if ($b['s'] <= $nowTs && $b['e'] > $nowTs && $current === null) $current = $b;
        }
        if ($current) {
            $busyUntil = $current['e'];
            foreach ($bookings as $b) {
                if ($b['s'] <= $busyUntil && $b['e'] > $busyUntil) $busyUntil = $b['e'];
            }
        }
        $after = $busyUntil ?? $nowTs;
        foreach ($bookings as $b) {
            if ($b['s'] >= $after && $b['s'] < $closeTs && $b !== $current) { $next = $b; break; }
        }

        $isWeekend = (int)date('N', $nowTs) >= 6;
        $closed = !$current && ((empty($rules['allowWeekends']) && $isWeekend) || $nowTs < $openTs || $nowTs >= $closeTs);
        $isOccupied = $current !== null;

        if ($isOccupied) {
            $headerH = $showName ? ((int)round(24 * $scale) + (int)round(8 * $scale)) : 0;
            $topH = $pad + $headerH + (int)round(21 * $scale) + (int)round(8 * $scale) + (int)round(20 * $scale) + (int)round(18 * $scale) + (int)round(10 * $scale);
            imagefilledrectangle($im, $x, $y, $x + $w - 1, min($y + $h - 1, $y + $topH), $colors['black']);
        }

        if ($showName) {
            $titlePt = 13.5 * $scale;
            $nameColor = $isOccupied ? $colors['white'] : $colors['black'];
            $capColor = $isOccupied ? $colors['light'] : $colors['dark'];
            $lineColor = $isOccupied ? $colors['dark'] : $colors['light'];
            ccrm_trmnl_draw_text($im, $titlePt, $ix, $curY, $nameColor, ccrm_trmnl_truncate((string)$room['name'], $iw - (int)(32 * $scale), $titlePt, $fonts['bold']), $fonts['bold']);
            if (!empty($room['capacity'])) {
                $cap = (string)$room['capacity'] . 'x';
                $capW = ccrm_trmnl_text_width($cap, 9.5 * $scale, $fonts['bold']);
                ccrm_trmnl_draw_text($im, 9.5 * $scale, $ix + $iw - $capW, $curY + (int)(2 * $scale), $capColor, $cap, $fonts['bold']);
            }
            $curY += (int)round(24 * $scale);
            imageline($im, $ix, $curY, $ix + $iw, $curY, $lineColor);
            $curY += (int)round(8 * $scale);
        }

        if ($current) {
            $badgeText = ccrm_trmnl_t($lang, 'OCCUPIED', 'OBSADENÉ', 'FOGLALT');
            $badgeBg = $colors['white'];
            $badgeFg = $colors['black'];
            $badgeBorder = $colors['white'];
            $primary = $current['title'];
            $secondary = ccrm_trmnl_t($lang, 'Busy until ' . date('H:i', $busyUntil), 'Obsadené do ' . date('H:i', $busyUntil), 'Foglalt ' . date('H:i', $busyUntil) . '-ig');
        } elseif ($closed) {
            $badgeText = ccrm_trmnl_t($lang, 'CLOSED', 'ZATVORENÉ', 'ZÁRVA');
            $badgeBg = $colors['white'];
            $badgeFg = $colors['dark'];
            $badgeBorder = $colors['dark'];
            $primary = ccrm_trmnl_t($lang, 'Outside booking hours', 'Mimo rezervačných hodín', 'Nyitvatartási időn kívül');
            $secondary = sprintf('%02d:%02d - %02d:%02d', intdiv($openMin, 60), $openMin % 60, intdiv($closeMin, 60), $closeMin % 60);
        } else {
            $badgeText = ccrm_trmnl_t($lang, 'FREE', 'VOĽNÉ', 'SZABAD');
            $badgeBg = $colors['white'];
            $badgeFg = $colors['black'];
            $badgeBorder = $colors['black'];
            if ($next) {
                $freeMins = max(0, (int)round(($next['s'] - $nowTs) / 60));
                $dur = ccrm_trmnl_fmt_duration($freeMins, $lang);
                $primary = ccrm_trmnl_t($lang, "Free for {$dur}", "Voľné ešte {$dur}", "Szabad még {$dur}");
                $secondary = ccrm_trmnl_t($lang, 'Next: ' . date('H:i', $next['s']) . ' · ' . $next['title'], 'Ďalšie: ' . date('H:i', $next['s']) . ' · ' . $next['title'], 'Következő: ' . date('H:i', $next['s']) . ' · ' . $next['title']);
            } else {
                $primary = ccrm_trmnl_t($lang, 'Free until end of day', 'Voľné do konca dňa', 'Nap végéig szabad');
                $secondary = ccrm_trmnl_t($lang, 'Until ' . date('H:i', $closeTs), 'Do ' . date('H:i', $closeTs), date('H:i', $closeTs) . '-ig');
            }
        }

        // Badge pill
        $bPt = 9.5 * $scale;
        $bW = ccrm_trmnl_text_width($badgeText, $bPt, $fonts['bold']) + (int)round(16 * $scale);
        $bH = (int)round(21 * $scale);
        imagefilledrectangle($im, $ix, $curY, $ix + $bW, $curY + $bH, $badgeBg);
        ccrm_trmnl_draw_rect_border($im, $ix, $curY, $ix + $bW, $curY + $bH, $badgeBorder, max(2, (int)round(2 * $scale)));
        ccrm_trmnl_draw_text($im, $bPt, $ix + (int)round(8 * $scale), $curY + (int)round(4 * $scale), $badgeFg, $badgeText, $fonts['bold']);
        $curY += $bH + (int)round(8 * $scale);

        // Primary & Secondary lines
        $pPt = 12.5 * $scale;
        $pColor = $isOccupied ? $colors['white'] : $colors['black'];
        $sColor = $isOccupied ? $colors['light'] : $colors['dark'];
        ccrm_trmnl_draw_text($im, $pPt, $ix, $curY, $pColor, ccrm_trmnl_truncate($primary, $iw, $pPt, $fonts['bold']), $fonts['bold']);
        $curY += (int)round(20 * $scale);
        $sPt = 9.5 * $scale;
        ccrm_trmnl_draw_text($im, $sPt, $ix, $curY, $sColor, ccrm_trmnl_truncate($secondary, $iw, $sPt, $fonts['regular']), $fonts['regular']);
        $curY = $isOccupied ? ($y + $topH + (int)round(10 * $scale)) : ($curY + (int)round(20 * $scale));

        // Wide day timeline bar (2/3 or 3/3)
        $isWide = (int)($widget['colSpan'] ?? 1) >= 2;
        if ($isWide && $closeTs > $openTs && $curY + (int)round(32 * $scale) < $maxY) {
            $barH = (int)round(13 * $scale);
            $span = $closeTs - $openTs;
            imagefilledrectangle($im, $ix, $curY, $ix + $iw, $curY + $barH, $colors['white']);
            $nowFrac = max(0.0, min(1.0, ($nowTs - $openTs) / $span));
            $nowX = $ix + (int)round($iw * $nowFrac);
            if ($nowX > $ix) {
                imagefilledrectangle($im, $ix, $curY, $nowX, $curY + $barH, $colors['light']);
            }
            foreach ($bookings as $b) {
                $f1 = max(0.0, min(1.0, ($b['s'] - $openTs) / $span));
                $f2 = max(0.0, min(1.0, ($b['e'] - $openTs) / $span));
                if ($f2 <= $f1) continue;
                $bx1 = $ix + (int)round($iw * $f1);
                $bx2 = max($bx1 + 2, $ix + (int)round($iw * $f2));
                imagefilledrectangle($im, $bx1, $curY, min($ix + $iw, $bx2), $curY + $barH, $colors['black']);
            }
            imagerectangle($im, $ix, $curY, $ix + $iw, $curY + $barH, $colors['black']);
            if ($nowTs >= $openTs && $nowTs <= $closeTs) {
                imagefilledrectangle($im, $nowX, $curY, min($ix + $iw, $nowX + max(2, (int)round(2 * $scale))), $curY + $barH, $colors['black']);
            }
            $curY += $barH + (int)round(14 * $scale);
        }

        // Timeline agenda rows
        if ($curY + (int)round(18 * $scale) < $maxY) {
            $tlHead = ccrm_trmnl_t($lang, "TODAY'S TIMELINE", 'DNEŠNÝ PREHĽAD', 'MAI IDŐVONAL');
            ccrm_trmnl_draw_text($im, 8.5 * $scale, $ix, $curY, $colors['dark'], $tlHead, $fonts['bold']);
            $curY += (int)round(16 * $scale);

            $upcoming = array_values(array_filter($bookings, fn($b) => $b['e'] > $nowTs));
            $shown = $upcoming ?: array_slice($bookings, -4);
            if (!$shown) {
                ccrm_trmnl_draw_text($im, 9.5 * $scale, $ix, $curY, $colors['dark'], ccrm_trmnl_t($lang, 'No meetings scheduled today', 'Dnes nie sú žiadne stretnutia', 'Ma nincs foglalás'), $fonts['regular']);
            } else {
                $rowH = (int)round(19 * $scale);
                foreach ($shown as $b) {
                    if ($curY + $rowH > $maxY) break;
                    $isNow = $b['s'] <= $nowTs && $b['e'] > $nowTs;
                    $isPast = $b['e'] <= $nowTs;
                    $barCol = $isNow ? $colors['black'] : $colors['light'];
                    $txtCol = $isPast ? $colors['dark'] : $colors['black'];
                    imagefilledrectangle($im, $ix, $curY + 2, $ix + max(2, (int)round(2 * $scale)), $curY + $rowH - 3, $barCol);
                    $timeStr = date('H:i', $b['s']) . '-' . date('H:i', $b['e']);
                    $rowText = "{$timeStr}  {$b['title']}";
                    ccrm_trmnl_draw_text(
                        $im,
                        9.5 * $scale,
                        $ix + (int)round(8 * $scale),
                        $curY,
                        $txtCol,
                        ccrm_trmnl_truncate($rowText, $iw - (int)round(10 * $scale), 9.5 * $scale, $isNow ? $fonts['bold'] : $fonts['regular']),
                        $isNow ? $fonts['bold'] : $fonts['regular']
                    );
                    $curY += $rowH;
                }
            }
        }
    }

    function ccrm_trmnl_draw_text_widget($im, array $rect, array $widget, float $scale, string $lang, array $colors, array $fonts): void {
        if (!function_exists('imagefilledrectangle')) return;
        [$x, $y, $w, $h] = $rect;
        $s = is_array($widget['settings'] ?? null) ? $widget['settings'] : [];
        $invert = !empty($s['invert']);
        $bg = $invert ? $colors['black'] : $colors['white'];
        $fg = $invert ? $colors['white'] : $colors['black'];
        $muted = $invert ? $colors['light'] : $colors['dark'];
        if ($invert) {
            imagefilledrectangle($im, $x, $y, $x + $w - 1, $y + $h - 1, $bg);
        }

        $pad = (int)round(14 * $scale);
        $ix = $x + $pad;
        $iw = max(40, $w - $pad * 2);
        $curY = $y + $pad;
        $maxY = $y + $h - $pad;

        $size = (string)($s['size'] ?? 'md');
        $bodyPt = ($size === 'sm' ? 11.0 : ($size === 'lg' ? 17.5 : 14.0)) * $scale;
        $titlePt = $bodyPt * 1.25;
        $align = (string)($s['align'] ?? 'left');

        $title = trim((string)($s['title'] ?? ''));
        $body = (string)($s['body'] ?? '');
        if ($title === '' && trim($body) === '') {
            $empty = ccrm_trmnl_t($lang, 'Empty text widget', 'Prázdny textový widget', 'Üres szöveg widget');
            $ew = ccrm_trmnl_text_width($empty, 10 * $scale, $fonts['regular']);
            ccrm_trmnl_draw_text($im, 10 * $scale, $x + max($pad, (int)(($w - $ew) / 2)), $y + (int)($h / 2) - (int)(7 * $scale), $muted, $empty, $fonts['regular']);
            return;
        }

        $drawAligned = function (string $txt, float $pt, ?string $font, int $col) use ($im, $ix, $iw, $align, &$curY) {
            $tw = ccrm_trmnl_text_width($txt, $pt, $font);
            $tx = $ix;
            if ($align === 'center') $tx = $ix + max(0, (int)(($iw - $tw) / 2));
            elseif ($align === 'right') $tx = $ix + max(0, $iw - $tw);
            ccrm_trmnl_draw_text($im, $pt, $tx, $curY, $col, $txt, $font);
        };

        if ($title !== '') {
            $tLineH = (int)round($titlePt * 1.45);
            foreach (ccrm_trmnl_wrap_lines($title, $iw, $titlePt, $fonts['bold']) as $line) {
                if ($curY + $tLineH > $maxY) break;
                $drawAligned($line, $titlePt, $fonts['bold'], $fg);
                $curY += $tLineH;
            }
            $curY += (int)round(6 * $scale);
        }

        $bLineH = (int)round($bodyPt * 1.5);
        $rawLines = preg_split("/\r\n?|\n/", $body) ?: [];
        foreach ($rawLines as $rawLine) {
            $trimmed = trim($rawLine);
            if ($trimmed === '') {
                $curY += (int)round($bLineH * 0.55);
                continue;
            }
            $isBullet = str_starts_with($trimmed, '- ') || str_starts_with($trimmed, '* ');
            $clean = $isBullet ? '• ' . trim(substr($trimmed, 2)) : $trimmed;
            $hasBold = str_contains($clean, '**');
            $plain = preg_replace('/\*\*(.+?)\*\*/', '$1', $clean);
            $plain = preg_replace('/\*([^*\n]+?)\*/', '$1', (string)$plain);
            $font = $hasBold ? $fonts['bold'] : $fonts['regular'];

            foreach (ccrm_trmnl_wrap_lines((string)$plain, $iw, $bodyPt, $font) as $wLine) {
                if ($curY + $bLineH > $maxY) break 2;
                $drawAligned($wLine, $bodyPt, $font, $fg);
                $curY += $bLineH;
            }
        }
    }

    /** Parse YYYY-MM-DD into UTC integer day number, or null if invalid. */
    function ccrm_trmnl_parse_ymd_day(?string $raw): ?int {
        if ($raw === null) return null;
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})/', trim($raw), $m)) return null;
        $y = (int)$m[1];
        $mo = (int)$m[2];
        $d = (int)$m[3];
        if (!checkdate($mo, $d, $y)) return null;
        $ts = gmmktime(0, 0, 0, $mo, $d, $y);
        return $ts === false ? null : intdiv($ts, 86400);
    }

    function ccrm_trmnl_fmt_ymd_display(string $ymd): string {
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $ymd, $m)) {
            return (int)$m[3] . '.' . (int)$m[2] . '.' . $m[1];
        }
        return $ymd;
    }

    /**
     * Pure-PHP mirror of resolveTrmnlDeadlines().
     *
     * @return array<int,array{id:string,title:string,clientName:string,projectTypeName:string,deadline:string,startDate:string,daysLeft:int,tone:string}>
     */
    function ccrm_trmnl_resolve_deadlines(array $settings, ?array $projectsData, ?int $nowTs = null): array {
        $todayStr = $nowTs !== null ? date('Y-m-d', $nowTs) : (string)($projectsData['today'] ?? date('Y-m-d'));
        $todayDay = ccrm_trmnl_parse_ymd_day($todayStr);
        if ($todayDay === null) return [];

        $mode = ($settings['mode'] ?? 'projects') === 'custom' ? 'custom' : 'projects';
        if ($mode === 'custom') {
            $customDate = substr(trim((string)($settings['customDate'] ?? '')), 0, 10);
            $targetDay = ccrm_trmnl_parse_ymd_day($customDate);
            if ($targetDay === null) return [];
            $daysLeft = $targetDay - $todayDay;
            $tone = $daysLeft < 0 ? 'overdue' : ($daysLeft === 0 ? 'today' : ($daysLeft <= 7 ? 'soon' : 'ok'));
            $label = trim((string)($settings['customLabel'] ?? '')) ?: trim((string)($settings['title'] ?? '')) ?: 'Deadline';
            return [[
                'id' => 'custom',
                'title' => $label,
                'clientName' => '',
                'projectTypeName' => '',
                'deadline' => $customDate,
                'startDate' => '',
                'daysLeft' => $daysLeft,
                'tone' => $tone,
            ]];
        }

        $selection = in_array($settings['selection'] ?? 'all', ['all', 'filtered', 'selected'], true)
            ? (string)$settings['selection']
            : 'all';
        $projectIds = array_map('strval', is_array($settings['projectIds'] ?? null) ? $settings['projectIds'] : []);
        $projectTypeIds = array_map('strval', is_array($settings['projectTypeIds'] ?? null) ? $settings['projectTypeIds'] : []);
        $divisions = array_map('strval', is_array($settings['divisions'] ?? null) ? $settings['divisions'] : []);
        $statuses = array_map('strval', is_array($settings['statuses'] ?? null) ? $settings['statuses'] : []);
        $managerIds = array_map('strval', is_array($settings['managerIds'] ?? null) ? $settings['managerIds'] : []);
        $employeeIds = array_map('strval', is_array($settings['employeeIds'] ?? null) ? $settings['employeeIds'] : []);
        $includeOverdue = ($settings['includeOverdue'] ?? true) !== false;

        $projects = is_array($projectsData['projects'] ?? null) ? $projectsData['projects'] : [];
        $out = [];

        foreach ($projects as $p) {
            if (!is_array($p)) continue;
            $pid = (string)($p['id'] ?? '');
            if ($selection === 'selected') {
                if (!in_array($pid, $projectIds, true)) continue;
            } else {
                $grp = (string)($p['statusGroup'] ?? 'in_progress');
                $closed = ($grp === 'completed' || $grp === 'cancelled');
                if (($selection === 'all' || !$statuses) && $closed) continue;

                if ($selection === 'filtered') {
                    if ($projectTypeIds && !in_array((string)($p['projectTypeId'] ?? ''), $projectTypeIds, true)) continue;
                    if ($divisions && !in_array((string)($p['division'] ?? ''), $divisions, true)) continue;
                    if ($statuses && !in_array((string)($p['status'] ?? ''), $statuses, true)) continue;
                    $pMgrs = array_map('strval', is_array($p['managerIds'] ?? null) ? $p['managerIds'] : []);
                    if ($managerIds && !array_intersect($managerIds, $pMgrs)) continue;
                    $pEmps = array_map('strval', is_array($p['employeeIds'] ?? null) ? $p['employeeIds'] : []);
                    if ($employeeIds && !array_intersect($employeeIds, $pEmps)) continue;
                }
            }

            $dlStr = substr(trim((string)($p['completionDeadline'] ?? '')), 0, 10);
            $targetDay = ccrm_trmnl_parse_ymd_day($dlStr);
            if ($targetDay === null) continue;
            $daysLeft = $targetDay - $todayDay;
            if (!$includeOverdue && $daysLeft < 0) continue;

            $warnDays = max(0, (int)($p['warningDays'] ?? 0));
            $tone = $daysLeft < 0
                ? 'overdue'
                : ($daysLeft === 0 ? 'today' : ($warnDays > 0 && $daysLeft <= $warnDays ? 'soon' : 'ok'));

            $out[] = [
                'id' => $pid,
                'title' => (string)($p['name'] ?? $pid),
                'clientName' => (string)($p['clientName'] ?? ''),
                'projectTypeName' => (string)($p['projectTypeName'] ?? ''),
                'deadline' => $dlStr,
                'startDate' => substr(trim((string)($p['startDate'] ?? '')), 0, 10),
                'daysLeft' => $daysLeft,
                'tone' => $tone,
            ];
        }

        usort($out, function ($a, $b) {
            return $a['daysLeft'] <=> $b['daysLeft'] ?: strcmp($a['title'], $b['title']);
        });
        return $out;
    }

    function ccrm_trmnl_draw_deadlines_widget($im, array $rect, array $widget, ?array $projectsData, int $nowTs, float $scale, string $lang, array $colors, array $fonts): void {
        if (!function_exists('imagefilledrectangle')) return;
        if (!function_exists('imageline')) return;
        if (!function_exists('imagerectangle')) return;
        [$x, $y, $w, $h] = $rect;
        $pad = (int)round(14 * $scale);
        $ix = $x + $pad;
        $iw = max(40, $w - $pad * 2);
        $curY = $y + $pad;
        $maxY = $y + $h - $pad;

        $settings = is_array($widget['settings'] ?? null) ? $widget['settings'] : [];
        $mode = ($settings['mode'] ?? 'projects') === 'custom' ? 'custom' : 'projects';
        $selection = (string)($settings['selection'] ?? 'all');
        $projectIds = is_array($settings['projectIds'] ?? null) ? $settings['projectIds'] : [];
        $showClient = ($settings['showClient'] ?? true) !== false;
        $customHeading = trim((string)($settings['title'] ?? ''));
        $heading = $customHeading !== ''
            ? $customHeading
            : ($mode === 'custom' ? '' : ccrm_trmnl_t($lang, 'Project Deadlines', 'Termíny projektov', 'Projekt határidők'));

        $items = ccrm_trmnl_resolve_deadlines($settings, $projectsData, $nowTs);
        if (!$items) {
            $t1 = $heading !== '' ? $heading : ccrm_trmnl_t($lang, 'Deadlines', 'Termíny', 'Határidők');
            $t2 = $mode === 'custom'
                ? ccrm_trmnl_t($lang, 'Set a target date in settings', 'Nastavte cieľový dátum', 'Állítson be céldátumot')
                : ccrm_trmnl_t($lang, 'No matching project deadlines', 'Žiadne zodpovedajúce termíny', 'Nincs egyező határidő');
            ccrm_trmnl_draw_text($im, 12 * $scale, $ix, $y + (int)($h / 2) - (int)(18 * $scale), $colors['black'], ccrm_trmnl_truncate($t1, $iw, 12 * $scale, $fonts['bold']), $fonts['bold']);
            ccrm_trmnl_draw_text($im, 10 * $scale, $ix, $y + (int)($h / 2) + (int)(4 * $scale), $colors['dark'], ccrm_trmnl_truncate($t2, $iw, 10 * $scale, $fonts['regular']), $fonts['regular']);
            return;
        }

        $isSingleHero = ($mode === 'custom') || ($selection === 'selected' && count($projectIds) === 1) || (count($items) === 1);
        $isWide = (int)($widget['colSpan'] ?? 1) >= 2;
        $borderW = max(2, (int)round(2 * $scale));

        if ($isSingleHero) {
            $item = $items[0];
            $tone = $item['tone'];
            $isUrgent = ($tone === 'overdue' || $tone === 'today');
            $isSoon = ($tone === 'soon');

            $badgeLabel = $tone === 'overdue'
                ? ccrm_trmnl_t($lang, 'OVERDUE', 'PO TERMÍNE', 'LEJÁRT')
                : ($tone === 'today'
                    ? ccrm_trmnl_t($lang, 'DUE TODAY', 'TERMÍN DNES', 'MA ESZEDÉKES')
                    : ($isSoon
                        ? ccrm_trmnl_t($lang, 'DUE SOON', 'BLÍŽI SA', 'HAMAROSAN')
                        : ccrm_trmnl_t($lang, 'ON TRACK', 'NA ČAS', 'IDŐBEN')));

            $bigNum = $item['daysLeft'] === 0 ? '0' : (string)abs($item['daysLeft']);
            $absDays = abs($item['daysLeft']);
            if ($tone === 'overdue') {
                $unitText = ccrm_trmnl_t($lang, $absDays === 1 ? 'DAY OVERDUE' : 'DAYS OVERDUE', $absDays === 1 ? 'DEŇ PO TERMÍNE' : 'DNÍ PO TERMÍNE', 'NAPJA LEJÁRT');
            } elseif ($tone === 'today') {
                $unitText = ccrm_trmnl_t($lang, 'DUE TODAY', 'TERMÍN JE DNES', 'MA VAN A HATÁRIDŐ');
            } else {
                $unitText = ccrm_trmnl_t($lang, $item['daysLeft'] === 1 ? 'DAY LEFT' : 'DAYS LEFT', $item['daysLeft'] === 1 ? 'DEŇ DO TERMÍNU' : 'DNÍ DO TERMÍNU', 'NAP VAN HÁTRA');
            }

            $metaParts = [];
            if ($showClient && $item['clientName'] !== '') $metaParts[] = $item['clientName'];
            $metaParts[] = ccrm_trmnl_fmt_ymd_display($item['deadline']);
            if ($isWide && $item['projectTypeName'] !== '') $metaParts[] = $item['projectTypeName'];
            $metaStr = implode(' · ', $metaParts);

            if ($isUrgent) {
                $metaBlockH = (int)round(52 * $scale);
                $splitY = max($y + (int)round(90 * $scale), $y + $h - $metaBlockH);
                imagefilledrectangle($im, $x, $y, $x + $w - 1, min($y + $h - 1, $splitY), $colors['black']);

                if ($heading !== '') {
                    ccrm_trmnl_draw_text($im, 9.5 * $scale, $ix, $curY, $colors['light'], ccrm_trmnl_str_upper(ccrm_trmnl_truncate($heading, $iw, 9.5 * $scale, $fonts['bold'])), $fonts['bold']);
                    $curY += (int)round(18 * $scale);
                }
                $bPt = 9.0 * $scale;
                $bW = ccrm_trmnl_text_width($badgeLabel, $bPt, $fonts['bold']) + (int)round(16 * $scale);
                $bH = (int)round(20 * $scale);
                imagefilledrectangle($im, $ix, $curY, $ix + $bW, $curY + $bH, $colors['white']);
                ccrm_trmnl_draw_text($im, $bPt, $ix + (int)round(8 * $scale), $curY + (int)round(4 * $scale), $colors['black'], $badgeLabel, $fonts['bold']);
                $curY += $bH + (int)round(10 * $scale);

                $numPt = 40 * $scale;
                ccrm_trmnl_draw_text($im, $numPt, $ix, $curY, $colors['white'], $bigNum, $fonts['bold']);
                $numW = ccrm_trmnl_text_width($bigNum, $numPt, $fonts['bold']);
                ccrm_trmnl_draw_text($im, 10 * $scale, $ix + $numW + (int)round(10 * $scale), $curY + (int)round(26 * $scale), $colors['light'], ccrm_trmnl_truncate($unitText, max(30, $iw - $numW - (int)round(10 * $scale)), 10 * $scale, $fonts['bold']), $fonts['bold']);
                $curY += (int)round(52 * $scale);

                ccrm_trmnl_draw_text($im, 13.5 * $scale, $ix, min($splitY - (int)round(24 * $scale), $curY), $colors['white'], ccrm_trmnl_truncate($item['title'], $iw, 13.5 * $scale, $fonts['bold']), $fonts['bold']);

                $metaY = $splitY + (int)round(12 * $scale);
                ccrm_trmnl_draw_text($im, 9.5 * $scale, $ix, $metaY, $colors['dark'], ccrm_trmnl_truncate($metaStr, $iw, 9.5 * $scale, $fonts['bold']), $fonts['bold']);
                $metaY += (int)round(16 * $scale);
            } else {
                if ($isSoon) {
                    ccrm_trmnl_draw_rect_border($im, $x, $y, $x + $w - 1, $y + $h - 1, $colors['black'], $borderW);
                }
                if ($heading !== '') {
                    ccrm_trmnl_draw_text($im, 9.5 * $scale, $ix, $curY, $colors['dark'], ccrm_trmnl_str_upper(ccrm_trmnl_truncate($heading, $iw, 9.5 * $scale, $fonts['bold'])), $fonts['bold']);
                    $curY += (int)round(18 * $scale);
                }
                $bPt = 9.0 * $scale;
                $bW = ccrm_trmnl_text_width($badgeLabel, $bPt, $fonts['bold']) + (int)round(16 * $scale);
                $bH = (int)round(20 * $scale);
                $bCol = $isSoon ? $colors['black'] : $colors['dark'];
                ccrm_trmnl_draw_rect_border($im, $ix, $curY, $ix + $bW, $curY + $bH, $bCol, $isSoon ? $borderW : 1);
                ccrm_trmnl_draw_text($im, $bPt, $ix + (int)round(8 * $scale), $curY + (int)round(4 * $scale), $bCol, $badgeLabel, $fonts['bold']);
                $curY += $bH + (int)round(10 * $scale);

                $numPt = 40 * $scale;
                ccrm_trmnl_draw_text($im, $numPt, $ix, $curY, $colors['black'], $bigNum, $fonts['bold']);
                $numW = ccrm_trmnl_text_width($bigNum, $numPt, $fonts['bold']);
                ccrm_trmnl_draw_text($im, 10 * $scale, $ix + $numW + (int)round(10 * $scale), $curY + (int)round(26 * $scale), $colors['dark'], ccrm_trmnl_truncate($unitText, max(30, $iw - $numW - (int)round(10 * $scale)), 10 * $scale, $fonts['bold']), $fonts['bold']);
                $curY += (int)round(52 * $scale);

                ccrm_trmnl_draw_text($im, 13.5 * $scale, $ix, $curY, $colors['black'], ccrm_trmnl_truncate($item['title'], $iw, 13.5 * $scale, $fonts['bold']), $fonts['bold']);
                $curY += (int)round(22 * $scale);
                ccrm_trmnl_draw_text($im, 9.5 * $scale, $ix, $curY, $colors['dark'], ccrm_trmnl_truncate($metaStr, $iw, 9.5 * $scale, $fonts['bold']), $fonts['bold']);
                $metaY = $curY + (int)round(18 * $scale);
            }

            if ($isWide && $item['startDate'] !== '' && $metaY + (int)round(26 * $scale) <= $maxY) {
                $sDay = ccrm_trmnl_parse_ymd_day($item['startDate']);
                $eDay = ccrm_trmnl_parse_ymd_day($item['deadline']);
                if ($sDay !== null && $eDay !== null && $eDay > $sDay) {
                    $cDay = $eDay - $item['daysLeft'];
                    $frac = max(0.0, min(1.0, ($cDay - $sDay) / ($eDay - $sDay)));
                    $barH = (int)round(12 * $scale);
                    imagefilledrectangle($im, $ix, $metaY, $ix + $iw, $metaY + $barH, $colors['white']);
                    $fillW = (int)round($iw * $frac);
                    if ($fillW > 0) imagefilledrectangle($im, $ix, $metaY, $ix + $fillW, $metaY + $barH, $colors['light']);
                    imagerectangle($im, $ix, $metaY, $ix + $iw, $metaY + $barH, $colors['black']);
                }
            }
            return;
        }

        // Multi-project list view
        $titlePt = 12 * $scale;
        $cntStr = (string)count($items);
        $cntW = ccrm_trmnl_text_width($cntStr, 9.5 * $scale, $fonts['bold']);
        ccrm_trmnl_draw_text($im, $titlePt, $ix, $curY, $colors['black'], ccrm_trmnl_truncate($heading, max(40, $iw - $cntW - 12), $titlePt, $fonts['bold']), $fonts['bold']);
        ccrm_trmnl_draw_text($im, 9.5 * $scale, $ix + $iw - $cntW, $curY + (int)round(2 * $scale), $colors['dark'], $cntStr, $fonts['bold']);
        $curY += (int)round(22 * $scale);
        imageline($im, $ix, $curY, $ix + $iw, $curY, $colors['light']);
        $curY += (int)round(8 * $scale);

        $maxRows = ((int)($widget['rowSpan'] ?? 1) === 2) ? 10 : 5;
        $rowH = (int)round(36 * $scale);
        $shown = 0;

        foreach (array_slice($items, 0, $maxRows) as $item) {
            if ($curY + $rowH > $maxY - (int)round(14 * $scale)) break;
            $tone = $item['tone'];
            $isUrg = ($tone === 'overdue' || $tone === 'today');
            $isSoon = ($tone === 'soon');

            $railCol = $isUrg ? $colors['black'] : ($isSoon ? $colors['dark'] : $colors['light']);
            $railW = $isUrg ? max(3, (int)round(3 * $scale)) : max(2, (int)round(2 * $scale));
            imagefilledrectangle($im, $ix, $curY + 2, $ix + $railW - 1, $curY + $rowH - 6, $railCol);

            $pillText = $item['daysLeft'] === 0
                ? ccrm_trmnl_t($lang, 'TODAY', 'DNES', 'MA')
                : ($item['daysLeft'] < 0
                    ? '-' . abs($item['daysLeft']) . ccrm_trmnl_t($lang, 'd', 'd', 'n')
                    : $item['daysLeft'] . ccrm_trmnl_t($lang, 'd', 'd', 'n'));

            $pillPt = 9.0 * $scale;
            $pillW = max((int)round(36 * $scale), ccrm_trmnl_text_width($pillText, $pillPt, $fonts['bold']) + (int)round(12 * $scale));
            $pillH = (int)round(20 * $scale);
            $pillX = $ix + $iw - $pillW;
            $pillY = $curY + (int)round(5 * $scale);

            if ($isUrg) {
                imagefilledrectangle($im, $pillX, $pillY, $pillX + $pillW, $pillY + $pillH, $colors['black']);
                $tw = ccrm_trmnl_text_width($pillText, $pillPt, $fonts['bold']);
                ccrm_trmnl_draw_text($im, $pillPt, $pillX + (int)(($pillW - $tw) / 2), $pillY + (int)round(4 * $scale), $colors['white'], $pillText, $fonts['bold']);
            } else {
                $bCol = $isSoon ? $colors['black'] : $colors['light'];
                $tCol = $isSoon ? $colors['black'] : $colors['dark'];
                ccrm_trmnl_draw_rect_border($im, $pillX, $pillY, $pillX + $pillW, $pillY + $pillH, $bCol, $isSoon ? $borderW : 1);
                $tw = ccrm_trmnl_text_width($pillText, $pillPt, $fonts['bold']);
                ccrm_trmnl_draw_text($im, $pillPt, $pillX + (int)(($pillW - $tw) / 2), $pillY + (int)round(4 * $scale), $tCol, $pillText, $fonts['bold']);
            }

            $textMaxW = max(30, $pillX - ($ix + (int)round(9 * $scale)) - (int)round(6 * $scale));
            ccrm_trmnl_draw_text($im, 10.5 * $scale, $ix + (int)round(9 * $scale), $curY, $colors['black'], ccrm_trmnl_truncate($item['title'], $textMaxW, 10.5 * $scale, $fonts['bold']), $fonts['bold']);

            $subParts = [];
            if ($showClient && $item['clientName'] !== '') $subParts[] = $item['clientName'];
            $subParts[] = ccrm_trmnl_fmt_ymd_display($item['deadline']);
            if ($isWide && $item['projectTypeName'] !== '') $subParts[] = $item['projectTypeName'];
            ccrm_trmnl_draw_text($im, 8.5 * $scale, $ix + (int)round(9 * $scale), $curY + (int)round(16 * $scale), $colors['dark'], ccrm_trmnl_truncate(implode(' · ', $subParts), $textMaxW, 8.5 * $scale, $fonts['regular']), $fonts['regular']);

            $curY += $rowH;
            $shown++;
        }

        $more = count($items) - $shown;
        if ($more > 0 && $curY + (int)round(12 * $scale) <= $maxY) {
            $moreStr = '+' . $more . ' ' . ccrm_trmnl_t($lang, 'more', 'ďalších', 'további');
            ccrm_trmnl_draw_text($im, 8.5 * $scale, $ix, $curY, $colors['dark'], $moreStr, $fonts['bold']);
        }
    }

    function ccrm_trmnl_alloc_palette($im): array {
        if (!function_exists('imagecolorallocate')) {
            return ['black' => 0, 'dark' => 0, 'light' => 0, 'white' => 0];
        }
        return [
            'black' => imagecolorallocate($im, 0, 0, 0),
            'dark' => imagecolorallocate($im, 85, 85, 85),
            'light' => imagecolorallocate($im, 170, 170, 170),
            'white' => imagecolorallocate($im, 255, 255, 255),
        ];
    }

    /** Render a reusable Screen layout for a specific Device into a 2-bit/4-bit grayscale PNG. */
    function ccrm_trmnl_render_screen_png(
        PDO $pdo,
        array $device,
        ?array $screen,
        int $nowTs,
        string $lang = 'en',
        ?array $roomsData = null,
        ?array $projectsData = null,
        ?array $widgetData = null
    ): string {
        if (!extension_loaded('gd')) {
            throw new \RuntimeException('PHP GD extension is required for bitmap rendering');
        }
        if (!function_exists('imagecreatetruecolor')) throw new \RuntimeException('PHP GD extension is required');
        if (!function_exists('imagefilledrectangle')) throw new \RuntimeException('PHP GD extension is required');
        $modelKey = (string)($device['modelKey'] ?? ($screen['modelKey'] ?? 'trmnl_og'));
        $spec = ccrm_trmnl_grid_spec($modelKey);
        $W = $spec['width'];
        $H = $spec['height'];
        $scale = $W / 800.0;
        $borderW = max(2, (int)round(2 * $scale));

        $im = imagecreatetruecolor($W, $H);
        $colors = ccrm_trmnl_alloc_palette($im);
        $fonts = ccrm_trmnl_fonts();
        imagefilledrectangle($im, 0, 0, $W - 1, $H - 1, $colors['white']);

        $layout = is_array($screen['layout'] ?? null) ? $screen['layout'] : [];
        $barPos = (string)($layout['bar']['position'] ?? 'top');
        if (!in_array($barPos, ['top', 'bottom', 'disabled'], true)) $barPos = 'top';
        $hasBar = $barPos !== 'disabled';
        $barH = $hasBar ? $spec['barHeight'] : 0;

        if ($roomsData === null && function_exists('ccrm_devices_rooms_today')) {
            $roomsData = ccrm_devices_rooms_today($pdo);
        }
        $systemName = (string)($roomsData['systemName'] ?? (function_exists('kprnq_resolve_title') ? kprnq_resolve_title(kprnq_system_title_override($pdo)) : 'Koperniq'));
        $deviceName = (string)($device['name'] ?? 'Device');

        $gridY = ($barPos === 'top') ? $barH : 0;
        $gridH = $H - $barH;

        if ($hasBar) {
            $barY = ($barPos === 'bottom') ? ($H - $barH) : 0;
            $pad = (int)round(14 * $scale);
            $barPt = 11.5 * $scale;
            $textY = $barY + (int)round(($barH - 16 * $scale) / 2);
            ccrm_trmnl_draw_text($im, $barPt, $pad, $textY, $colors['black'], ccrm_trmnl_str_upper($systemName), $fonts['bold']);

            $rightStr = $deviceName;
            $rw = ccrm_trmnl_text_width($rightStr, $barPt, $fonts['bold']);
            ccrm_trmnl_draw_text($im, $barPt, max($pad + 120, $W - $pad - $rw), $textY, $colors['black'], $rightStr, $fonts['bold']);

            $lineY = ($barPos === 'top') ? ($barY + $barH - $borderW) : $barY;
            imagefilledrectangle($im, 0, $lineY, $W - 1, $lineY + $borderW - 1, $colors['black']);
        }

        // Fill black grid backdrop so gaps become crisp 2px dividers
        imagefilledrectangle($im, 0, $gridY, $W - 1, $gridY + $gridH - 1, $colors['black']);
        $cols = $spec['cols'];
        $rows = $spec['rows'];
        $cellW = ($W - $borderW * ($cols - 1)) / $cols;
        $cellH = ($gridH - $borderW * ($rows - 1)) / $rows;

        $widgets = is_array($layout['widgets'] ?? null) ? $layout['widgets'] : [];
        if ($projectsData === null && function_exists('ccrm_devices_projects_deadlines')) {
            foreach ($widgets as $cw) {
                if (is_array($cw) && ($cw['type'] ?? '') === 'project_deadlines') {
                    $projectsData = ccrm_devices_projects_deadlines($pdo, $nowTs);
                    break;
                }
            }
        }
        if ($widgetData === null && function_exists('ccrm_trmnl_load_widget_data')) {
            $needed = [];
            foreach ($widgets as $cw) {
                if (!is_array($cw)) continue;
                $wt = (string)($cw['type'] ?? '');
                if ($wt !== '' && $wt !== 'meeting_room_occupancy' && $wt !== 'text' && $wt !== 'project_deadlines' && $wt !== 'rooms_overview' && $wt !== 'qr_code') {
                    $needed[] = $wt;
                }
            }
            if ($needed) {
                $widgetData = ccrm_trmnl_load_widget_data($pdo, array_values(array_unique($needed)), $nowTs);
            }
        }
        $occupied = [];

        $cellRect = function (int $r, int $c, int $cs, int $rs) use ($gridY, $cellW, $cellH, $borderW): array {
            $x = (int)round($c * ($cellW + $borderW));
            $y = $gridY + (int)round($r * ($cellH + $borderW));
            $x2 = (int)round(($c + $cs) * ($cellW + $borderW)) - $borderW;
            $y2 = $gridY + (int)round(($r + $rs) * ($cellH + $borderW)) - $borderW;
            return [$x, $y, max(1, $x2 - $x + 1), max(1, $y2 - $y + 1)];
        };

        foreach ($widgets as $w) {
            if (!is_array($w)) continue;
            $r = max(0, min($rows - 1, (int)($w['row'] ?? 0)));
            $c = max(0, min($cols - 1, (int)($w['col'] ?? 0)));
            $cs = max(1, min($cols - $c, (int)($w['colSpan'] ?? 1)));
            $rs = max(1, min($rows - $r, (int)($w['rowSpan'] ?? 1)));
            for ($rr = $r; $rr < $r + $rs; $rr++) {
                for ($cc = $c; $cc < $c + $cs; $cc++) {
                    $occupied["{$rr}:{$cc}"] = true;
                }
            }
            $rect = $cellRect($r, $c, $cs, $rs);
            imagefilledrectangle($im, $rect[0], $rect[1], $rect[0] + $rect[2] - 1, $rect[1] + $rect[3] - 1, $colors['white']);
            if (($w['type'] ?? '') === 'meeting_room_occupancy') {
                ccrm_trmnl_draw_room_widget($im, $rect, $w, $roomsData, $nowTs, $scale, $lang, $colors, $fonts);
            } elseif (($w['type'] ?? '') === 'project_deadlines') {
                ccrm_trmnl_draw_deadlines_widget($im, $rect, $w, $projectsData, $nowTs, $scale, $lang, $colors, $fonts);
            } elseif (function_exists('ccrm_trmnl_draw_extra_widget') && ccrm_trmnl_draw_extra_widget($im, $rect, $w, $roomsData, $widgetData, $nowTs, $scale, $lang, $colors, $fonts)) {
                // handled by extended widget renderer
            } else {
                ccrm_trmnl_draw_text_widget($im, $rect, $w, $scale, $lang, $colors, $fonts);
            }
        }

        // Fill empty sectors cleanly with white
        for ($r = 0; $r < $rows; $r++) {
            for ($c = 0; $c < $cols; $c++) {
                if (!empty($occupied["{$r}:{$c}"])) continue;
                $rect = $cellRect($r, $c, 1, 1);
                imagefilledrectangle($im, $rect[0], $rect[1], $rect[0] + $rect[2] - 1, $rect[1] + $rect[3] - 1, $colors['white']);
            }
        }

        $png = ccrm_trmnl_encode_gray_png($im, $spec['bitDepth']);
        unset($im);
        return $png;
    }

    /** Render a monochrome setup/pairing/unassigned status screen PNG. */
    function ccrm_trmnl_render_status_png(
        string $modelKey,
        string $systemName,
        string $title,
        array $lines,
        ?string $highlightCode = null
    ): string {
        if (!extension_loaded('gd')) {
            throw new \RuntimeException('PHP GD extension is required for bitmap rendering');
        }
        if (!function_exists('imagecreatetruecolor')) throw new \RuntimeException('PHP GD extension is required');
        if (!function_exists('imagefilledrectangle')) throw new \RuntimeException('PHP GD extension is required');
        $spec = ccrm_trmnl_grid_spec($modelKey);
        $W = $spec['width'];
        $H = $spec['height'];
        $scale = $W / 800.0;

        $im = imagecreatetruecolor($W, $H);
        $colors = ccrm_trmnl_alloc_palette($im);
        $fonts = ccrm_trmnl_fonts();
        imagefilledrectangle($im, 0, 0, $W - 1, $H - 1, $colors['white']);

        $pad = (int)round(36 * $scale);
        ccrm_trmnl_draw_rect_border($im, $pad, $pad, $W - $pad, $H - $pad, $colors['black'], max(2, (int)round(3 * $scale)));

        $sysPt = 13 * $scale;
        $sysText = ccrm_trmnl_str_upper($systemName ?: 'Koperniq');
        $sysW = ccrm_trmnl_text_width($sysText, $sysPt, $fonts['bold']);
        ccrm_trmnl_draw_text($im, $sysPt, (int)(($W - $sysW) / 2), (int)round(72 * $scale), $colors['dark'], $sysText, $fonts['bold']);

        $titlePt = 22 * $scale;
        $tw = ccrm_trmnl_text_width($title, $titlePt, $fonts['bold']);
        ccrm_trmnl_draw_text($im, $titlePt, (int)(($W - $tw) / 2), (int)round(115 * $scale), $colors['black'], $title, $fonts['bold']);

        $y = (int)round(178 * $scale);
        if ($highlightCode !== null && $highlightCode !== '') {
            $codePt = 40 * $scale;
            $cw = ccrm_trmnl_text_width($highlightCode, $codePt, $fonts['bold']);
            $boxW = max((int)round(260 * $scale), $cw + (int)round(64 * $scale));
            $boxH = (int)round(86 * $scale);
            $bx = (int)(($W - $boxW) / 2);
            imagefilledrectangle($im, $bx, $y, $bx + $boxW, $y + $boxH, $colors['black']);
            ccrm_trmnl_draw_text($im, $codePt, (int)(($W - $cw) / 2), $y + (int)round(16 * $scale), $colors['white'], $highlightCode, $fonts['bold']);
            $y += $boxH + (int)round(34 * $scale);
        }

        $linePt = 14 * $scale;
        foreach ($lines as $line) {
            $lw = ccrm_trmnl_text_width((string)$line, $linePt, $fonts['regular']);
            ccrm_trmnl_draw_text($im, $linePt, max($pad + 16, (int)(($W - $lw) / 2)), $y, $colors['dark'], (string)$line, $fonts['regular']);
            $y += (int)round(28 * $scale);
        }

        $png = ccrm_trmnl_encode_gray_png($im, $spec['bitDepth']);
        unset($im);
        return $png;
    }
}
