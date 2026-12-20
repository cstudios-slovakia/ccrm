<?php
/**
 * Pure-PHP GD renderers for the extended TRMNL widget suite (1:1 monochrome parity).
 */

require_once __DIR__ . '/trmnl_qr.php';

if (!function_exists('ccrm_trmnl_draw_extra_widget')) {
    function ccrm_trmnl_fmt_short_ymd(string $ymd): string {
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $ymd, $m)) {
            return (int)$m[3] . '.' . (int)$m[2] . '.';
        }
        return $ymd;
    }

    function ccrm_trmnl_parse_day_utc(string $ymd): ?int {
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})/', trim($ymd), $m)) return null;
        $ts = gmmktime(0, 0, 0, (int)$m[2], (int)$m[3], (int)$m[1]);
        return $ts === false ? null : intdiv($ts, 86400);
    }

    /**
     * Draw a compact list widget with optional solid black urgent top banner.
     *
     * @param array<int,array{title:string,sub?:string,badge:string,urgent?:bool,soon?:bool}> $rows
     */
    function ccrm_trmnl_draw_badge_list($im, array $rect, string $heading, string $countBadge, ?string $urgentBadge, ?string $statLine, array $rows, string $emptyText, float $scale, array $colors, array $fonts, int $maxRows = 5): void {
        if (!function_exists('imagefilledrectangle')) return;
        if (!function_exists('imageline')) return;
        [$x, $y, $w, $h] = $rect;
        $pad = (int)round(14 * $scale);
        $ix = $x + $pad;
        $iw = max(40, $w - $pad * 2);
        $curY = $y + $pad;
        $maxY = $y + $h - $pad;
        $borderW = max(2, (int)round(2 * $scale));

        if ($urgentBadge !== null && $urgentBadge !== '') {
            $topH = $pad + (int)round(22 * $scale) + ($statLine ? (int)round(20 * $scale) : (int)round(8 * $scale));
            imagefilledrectangle($im, $x, $y, $x + $w - 1, min($y + $h - 1, $y + $topH), $colors['black']);
            $bPt = 8.5 * $scale;
            $bW = ccrm_trmnl_text_width($urgentBadge, $bPt, $fonts['bold']) + (int)round(12 * $scale);
            $bH = (int)round(18 * $scale);
            imagefilledrectangle($im, $ix + $iw - $bW, $curY, $ix + $iw, $curY + $bH, $colors['white']);
            ccrm_trmnl_draw_text($im, $bPt, $ix + $iw - $bW + (int)round(6 * $scale), $curY + (int)round(3 * $scale), $colors['black'], $urgentBadge, $fonts['bold']);
            ccrm_trmnl_draw_text($im, 12 * $scale, $ix, $curY, $colors['white'], ccrm_trmnl_truncate($heading, max(30, $iw - $bW - 8), 12 * $scale, $fonts['bold']), $fonts['bold']);
            $curY += (int)round(24 * $scale);
            if ($statLine) {
                ccrm_trmnl_draw_text($im, 9 * $scale, $ix, $curY, $colors['light'], ccrm_trmnl_truncate($statLine, $iw, 9 * $scale, $fonts['bold']), $fonts['bold']);
            }
            $curY = $y + $topH + (int)round(10 * $scale);
        } else {
            $cntW = $countBadge !== '' ? ccrm_trmnl_text_width($countBadge, 9.5 * $scale, $fonts['bold']) : 0;
            ccrm_trmnl_draw_text($im, 12 * $scale, $ix, $curY, $colors['black'], ccrm_trmnl_truncate($heading, max(30, $iw - $cntW - 10), 12 * $scale, $fonts['bold']), $fonts['bold']);
            if ($countBadge !== '') {
                ccrm_trmnl_draw_text($im, 9.5 * $scale, $ix + $iw - $cntW, $curY + (int)round(2 * $scale), $colors['dark'], $countBadge, $fonts['bold']);
            }
            $curY += (int)round(22 * $scale);
            imageline($im, $ix, $curY, $ix + $iw, $curY, $colors['light']);
            $curY += (int)round(8 * $scale);
            if ($statLine) {
                ccrm_trmnl_draw_text($im, 9 * $scale, $ix, $curY, $colors['dark'], ccrm_trmnl_truncate($statLine, $iw, 9 * $scale, $fonts['bold']), $fonts['bold']);
                $curY += (int)round(18 * $scale);
            }
        }

        if (!$rows) {
            ccrm_trmnl_draw_text($im, 10 * $scale, $ix, $curY + (int)round(16 * $scale), $colors['dark'], ccrm_trmnl_truncate($emptyText, $iw, 10 * $scale, $fonts['regular']), $fonts['regular']);
            return;
        }

        $rowH = (int)round(36 * $scale);
        foreach (array_slice($rows, 0, $maxRows) as $row) {
            if ($curY + $rowH > $maxY - (int)round(8 * $scale)) break;
            $urg = !empty($row['urgent']);
            $soon = !empty($row['soon']);
            $railCol = $urg ? $colors['black'] : ($soon ? $colors['dark'] : $colors['light']);
            $railW = $urg ? max(3, (int)round(3 * $scale)) : max(2, (int)round(2 * $scale));
            imagefilledrectangle($im, $ix, $curY + 2, $ix + $railW - 1, $curY + $rowH - 6, $railCol);

            $pill = (string)($row['badge'] ?? '');
            $pillPt = 8.5 * $scale;
            $pillW = $pill !== '' ? max((int)round(36 * $scale), ccrm_trmnl_text_width($pill, $pillPt, $fonts['bold']) + (int)round(10 * $scale)) : 0;
            $pillH = (int)round(19 * $scale);
            $pillX = $ix + $iw - $pillW;
            $pillY = $curY + (int)round(5 * $scale);

            if ($pill !== '') {
                if ($urg) {
                    imagefilledrectangle($im, $pillX, $pillY, $pillX + $pillW, $pillY + $pillH, $colors['black']);
                    $tw = ccrm_trmnl_text_width($pill, $pillPt, $fonts['bold']);
                    ccrm_trmnl_draw_text($im, $pillPt, $pillX + (int)(($pillW - $tw) / 2), $pillY + (int)round(3 * $scale), $colors['white'], $pill, $fonts['bold']);
                } else {
                    $bCol = $soon ? $colors['black'] : $colors['light'];
                    $tCol = $soon ? $colors['black'] : $colors['dark'];
                    ccrm_trmnl_draw_rect_border($im, $pillX, $pillY, $pillX + $pillW, $pillY + $pillH, $bCol, $soon ? $borderW : 1);
                    $tw = ccrm_trmnl_text_width($pill, $pillPt, $fonts['bold']);
                    ccrm_trmnl_draw_text($im, $pillPt, $pillX + (int)(($pillW - $tw) / 2), $pillY + (int)round(3 * $scale), $tCol, $pill, $fonts['bold']);
                }
            }

            $textMaxW = max(30, ($pillW > 0 ? $pillX : $ix + $iw) - ($ix + (int)round(9 * $scale)) - (int)round(6 * $scale));
            ccrm_trmnl_draw_text($im, 10 * $scale, $ix + (int)round(9 * $scale), $curY, $colors['black'], ccrm_trmnl_truncate((string)$row['title'], $textMaxW, 10 * $scale, $fonts['bold']), $fonts['bold']);
            $sub = trim((string)($row['sub'] ?? ''));
            if ($sub !== '') {
                ccrm_trmnl_draw_text($im, 8.5 * $scale, $ix + (int)round(9 * $scale), $curY + (int)round(16 * $scale), $colors['dark'], ccrm_trmnl_truncate($sub, $textMaxW, 8.5 * $scale, $fonts['regular']), $fonts['regular']);
            }
            $curY += $rowH;
        }
    }

    function ccrm_trmnl_draw_qr_widget($im, array $rect, array $w, float $scale, string $lang, array $colors, array $fonts): void {
        if (!function_exists('imagefilledrectangle')) return;
        if (!function_exists('imagerectangle')) return;
        [$x, $y, $wPx, $hPx] = $rect;
        $pad = (int)round(14 * $scale);
        $s = is_array($w['settings'] ?? null) ? $w['settings'] : [];
        $payload = ccrm_trmnl_qr_payload($s);
        $heading = trim((string)($s['title'] ?? ''))
            ?: (($s['qrMode'] ?? 'url') === 'wifi'
                ? ccrm_trmnl_t($lang, 'Guest Wi-Fi', 'Hosťovská Wi-Fi', 'Vendég Wi-Fi')
                : ccrm_trmnl_t($lang, 'Scan QR', 'Naskenujte QR', 'QR-kód'));

        $matrix = ccrm_trmnl_qr_matrix($payload);
        if ($matrix === null) {
            $msg = $payload !== ''
                ? ccrm_trmnl_t($lang, 'Text too long for QR', 'Text je príliš dlhý', 'Túl hosszú szöveg')
                : ccrm_trmnl_t($lang, 'Enter URL or Wi-Fi', 'Zadajte URL alebo Wi-Fi', 'Adjon meg URL-t');
            ccrm_trmnl_draw_text($im, 12 * $scale, $x + $pad, $y + (int)($hPx / 2) - (int)(16 * $scale), $colors['black'], $heading, $fonts['bold']);
            ccrm_trmnl_draw_text($im, 9.5 * $scale, $x + $pad, $y + (int)($hPx / 2) + (int)(4 * $scale), $colors['dark'], $msg, $fonts['regular']);
            return;
        }

        $n = count($matrix);
        $qz = 2;
        $totMod = $n + $qz * 2;
        $isWide = (int)($w['colSpan'] ?? 1) >= 2;
        $maxQrPx = min($wPx - $pad * 2, $hPx - $pad * 2 - ($isWide ? 0 : (int)round(52 * $scale)));
        $modPx = max(1, (int)floor($maxQrPx / $totMod));
        $qrSize = $modPx * $totMod;

        $sub = trim((string)($s['subtitle'] ?? ''));
        if ($sub === '' && ($s['showDetails'] ?? true) !== false) {
            $sub = ($s['qrMode'] ?? 'url') === 'wifi'
                ? 'Wi-Fi: ' . trim((string)($s['wifiSsid'] ?? ''))
                : $payload;
        }

        if ($isWide) {
            $qx = $x + $pad;
            $qy = $y + (int)(($hPx - $qrSize) / 2);
            $tx = $qx + $qrSize + (int)round(18 * $scale);
            $tw = max(40, $x + $wPx - $pad - $tx);
            ccrm_trmnl_draw_text($im, 15 * $scale, $tx, $qy + (int)round(10 * $scale), $colors['black'], ccrm_trmnl_truncate($heading, $tw, 15 * $scale, $fonts['bold']), $fonts['bold']);
            if ($sub !== '') {
                ccrm_trmnl_draw_text($im, 10 * $scale, $tx, $qy + (int)round(36 * $scale), $colors['dark'], ccrm_trmnl_truncate($sub, $tw, 10 * $scale, $fonts['regular']), $fonts['regular']);
            }
        } else {
            ccrm_trmnl_draw_text($im, 11 * $scale, $x + $pad, $y + $pad, $colors['black'], ccrm_trmnl_truncate($heading, $wPx - $pad * 2, 11 * $scale, $fonts['bold']), $fonts['bold']);
            $qx = $x + (int)(($wPx - $qrSize) / 2);
            $qy = $y + (int)round(40 * $scale);
            if ($sub !== '') {
                ccrm_trmnl_draw_text($im, 8.5 * $scale, $x + $pad, $y + $hPx - $pad - (int)round(12 * $scale), $colors['dark'], ccrm_trmnl_truncate($sub, $wPx - $pad * 2, 8.5 * $scale, $fonts['regular']), $fonts['regular']);
            }
        }

        imagefilledrectangle($im, $qx, $qy, $qx + $qrSize, $qy + $qrSize, $colors['white']);
        imagerectangle($im, $qx, $qy, $qx + $qrSize, $qy + $qrSize, $colors['black']);
        for ($r = 0; $r < $n; $r++) {
            for ($c = 0; $c < $n; $c++) {
                if (!$matrix[$r][$c]) continue;
                $rx = $qx + ($c + $qz) * $modPx;
                $ry = $qy + ($r + $qz) * $modPx;
                imagefilledrectangle($im, $rx, $ry, $rx + $modPx - 1, $ry + $modPx - 1, $colors['black']);
            }
        }
    }

    function ccrm_trmnl_draw_kpi_widget($im, array $rect, array $w, ?array $wd, float $scale, string $lang, array $colors, array $fonts): void {
        if (!function_exists('imagefilledrectangle')) return;
        [$x, $y, $wPx, $hPx] = $rect;
        $pad = (int)round(14 * $scale);
        $iw = max(40, $wPx - $pad * 2);
        $s = is_array($w['settings'] ?? null) ? $w['settings'] : [];
        $metric = (string)($s['metric'] ?? 'open_leads');
        $labels = [
            'open_leads' => ['Open leads', 'Otvorené príležitosti', 'Nyitott leadek'],
            'pipeline_value' => ['Pipeline value', 'Hodnota pipeline', 'Pipeline érték'],
            'won_month' => ['Won this month', 'Vyhrané mesiac', 'Havi lezárt'],
            'open_tickets' => ['Open tickets', 'Otvorené tikety', 'Nyitott jegyek'],
            'urgent_tickets' => ['Urgent tickets', 'Urgentné tikety', 'Sürgős jegyek'],
            'active_projects' => ['Active projects', 'Aktívne projekty', 'Aktív projektek'],
            'overdue_projects' => ['Overdue projects', 'Meškajúce projekty', 'Lejárt projektek'],
            'overdue_tasks' => ['Overdue tasks', 'Úlohy po termíne', 'Lejárt feladatok'],
            'tasks_due_today' => ['Tasks due today', 'Úlohy na dnes', 'Mai feladatok'],
            'overdue_invoices' => ['Overdue invoices', 'Faktúry po splatnosti', 'Lejárt számlák'],
            'invoiced_month' => ['Invoiced this month', 'Fakturované mesiac', 'Havi számlázás'],
            'out_today' => ['Out today', 'Neprítomní dnes', 'Ma távol'],
            'low_stock_count' => ['Low stock', 'Nízke zásoby', 'Alacsony készlet'],
        ];
        $lbl = $labels[$metric] ?? $labels['open_leads'];
        $heading = trim((string)($s['title'] ?? '')) ?: ccrm_trmnl_t($lang, $lbl[0], $lbl[1], $lbl[2]);
        $kpi = $wd['kpis'][$metric] ?? ['value' => '0', 'sub' => '', 'urgent' => false];
        $isDark = !empty($s['invert']) || !empty($kpi['urgent']);

        if ($isDark) {
            imagefilledrectangle($im, $x, $y, $x + $wPx - 1, $y + $hPx - 1, $colors['black']);
        }
        $fg = $isDark ? $colors['white'] : $colors['black'];
        $subCol = $isDark ? $colors['light'] : $colors['dark'];
        $sub = trim((string)($s['subtitle'] ?? '')) ?: (string)($kpi['sub'] ?? '');

        ccrm_trmnl_draw_text($im, 9.5 * $scale, $x + $pad, $y + $pad, $subCol, ccrm_trmnl_str_upper(ccrm_trmnl_truncate($heading, $iw, 9.5 * $scale, $fonts['bold'])), $fonts['bold']);
        $valStr = (string)($kpi['value'] ?? '0');
        $valPt = ccrm_trmnl_str_len($valStr) > 6 ? 26 * $scale : 38 * $scale;
        ccrm_trmnl_draw_text($im, $valPt, $x + $pad, $y + (int)(($hPx - (int)round(52 * $scale)) / 2), $fg, ccrm_trmnl_truncate($valStr, $iw, $valPt, $fonts['bold']), $fonts['bold']);
        if ($sub !== '') {
            ccrm_trmnl_draw_text($im, 10 * $scale, $x + $pad, $y + $hPx - $pad - (int)round(14 * $scale), $subCol, ccrm_trmnl_truncate($sub, $iw, 10 * $scale, $fonts['bold']), $fonts['bold']);
        }
    }

    function ccrm_trmnl_draw_sales_widget($im, array $rect, array $w, ?array $wd, float $scale, string $lang, array $colors, array $fonts): void {
        if (!function_exists('imagefilledrectangle')) return;
        if (!function_exists('imageline')) return;
        if (!function_exists('imagerectangle')) return;
        [$x, $y, $wPx, $hPx] = $rect;
        $pad = (int)round(14 * $scale);
        $ix = $x + $pad;
        $iw = max(40, $wPx - $pad * 2);
        $curY = $y + $pad;
        $maxY = $y + $hPx - $pad;

        $s = is_array($w['settings'] ?? null) ? $w['settings'] : [];
        $div = trim((string)($s['division'] ?? ''));
        $cur = (string)($wd['currency'] ?? 'EUR');
        $heading = trim((string)($s['title'] ?? '')) ?: ccrm_trmnl_t($lang, 'Sales Pipeline', 'Obchodný lievik', 'Értékesítési tölcsér');

        $open = array_values(array_filter(is_array($wd['sales']['openLeads'] ?? null) ? $wd['sales']['openLeads'] : [], fn($l) => $div === '' || ($l['division'] ?? '') === $div));
        $won = array_values(array_filter(is_array($wd['sales']['wonMonthLeads'] ?? null) ? $wd['sales']['wonMonthLeads'] : [], fn($l) => $div === '' || ($l['division'] ?? '') === $div));

        $pipeVal = array_sum(array_map(fn($l) => (float)($l['value'] ?? 0), $open));
        $wonVal = array_sum(array_map(fn($l) => (float)($l['value'] ?? 0), $won));
        $newWk = count(array_filter($open, fn($l) => !empty($l['isRecentWeek'])));

        $cntStr = $div !== '' ? $div : (string)count($open);
        $cntW = ccrm_trmnl_text_width($cntStr, 9.5 * $scale, $fonts['bold']);
        ccrm_trmnl_draw_text($im, 12 * $scale, $ix, $curY, $colors['black'], ccrm_trmnl_truncate($heading, max(30, $iw - $cntW - 10), 12 * $scale, $fonts['bold']), $fonts['bold']);
        ccrm_trmnl_draw_text($im, 9.5 * $scale, $ix + $iw - $cntW, $curY + (int)round(2 * $scale), $colors['dark'], $cntStr, $fonts['bold']);
        $curY += (int)round(22 * $scale);
        imageline($im, $ix, $curY, $ix + $iw, $curY, $colors['light']);
        $curY += (int)round(8 * $scale);

        $valStr = function_exists('ccrm_trmnl_fmt_money') ? ccrm_trmnl_fmt_money((float)$pipeVal, $cur) : (string)round($pipeVal);
        ccrm_trmnl_draw_text($im, 25 * $scale, $ix, $curY, $colors['black'], $valStr, $fonts['bold']);
        $curY += (int)round(36 * $scale);
        ccrm_trmnl_draw_text($im, 9.5 * $scale, $ix, $curY, $colors['dark'], ccrm_trmnl_truncate(count($open) . ' ' . ccrm_trmnl_t($lang, 'open', 'otvorených', 'nyitott') . ' · +' . $newWk . ' ' . ccrm_trmnl_t($lang, 'this week', 'týždeň', 'héten'), $iw, 9.5 * $scale, $fonts['regular']), $fonts['regular']);
        $curY += (int)round(16 * $scale);
        $wonStr = function_exists('ccrm_trmnl_fmt_money') ? ccrm_trmnl_fmt_money((float)$wonVal, $cur) : (string)round($wonVal);
        ccrm_trmnl_draw_text($im, 9.5 * $scale, $ix, $curY, $colors['dark'], ccrm_trmnl_truncate(ccrm_trmnl_t($lang, 'Won', 'Vyhrané', 'Lezárt') . ': ' . count($won) . " ({$wonStr})", $iw, 9.5 * $scale, $fonts['bold']), $fonts['bold']);
        $curY += (int)round(22 * $scale);

        if (($s['showStageBars'] ?? true) !== false && $open) {
            $byStage = [];
            foreach ($open as $l) {
                $st = (string)($l['status'] ?? 'new');
                if (!isset($byStage[$st])) $byStage[$st] = ['c' => 0, 'v' => 0.0];
                $byStage[$st]['c']++;
                $byStage[$st]['v'] += (float)($l['value'] ?? 0);
            }
            uasort($byStage, fn($a, $b) => $b['v'] <=> $a['v'] ?: ($b['c'] <=> $a['c']));
            $topStages = array_slice($byStage, 0, 4, true);
            $stageVals = array_values(array_map(fn($x) => $x['v'] > 0 ? $x['v'] : (float)$x['c'], $topStages));
            $maxV = max(array_merge([1.0], $stageVals));
            foreach ($topStages as $st => $info) {
                if ($curY + (int)round(24 * $scale) > $maxY) break;
                $mStr = function_exists('ccrm_trmnl_fmt_money') ? ccrm_trmnl_fmt_money((float)$info['v'], $cur) : (string)round($info['v']);
                ccrm_trmnl_draw_text($im, 8.5 * $scale, $ix, $curY, $colors['black'], "{$st} ({$info['c']}) · {$mStr}", $fonts['bold']);
                $curY += (int)round(13 * $scale);
                $pct = max(0.06, min(1.0, ($info['v'] > 0 ? $info['v'] : $info['c']) / $maxV));
                imagefilledrectangle($im, $ix, $curY, $ix + (int)round($iw * $pct), $curY + (int)round(7 * $scale), $colors['black']);
                imagerectangle($im, $ix, $curY, $ix + $iw, $curY + (int)round(7 * $scale), $colors['black']);
                $curY += (int)round(14 * $scale);
            }
        }
    }

    /** Return true if handled, false if standard widget type. */
    function ccrm_trmnl_draw_extra_widget($im, array $rect, array $w, ?array $roomsData, ?array $wd, int $nowTs, float $scale, string $lang, array $colors, array $fonts): bool {
        $type = (string)($w['type'] ?? '');
        $s = is_array($w['settings'] ?? null) ? $w['settings'] : [];
        $maxRows = ((int)($w['rowSpan'] ?? 1) === 2) ? 10 : 5;

        switch ($type) {
            case 'rooms_overview': {
                $heading = trim((string)($s['title'] ?? '')) ?: ccrm_trmnl_t($lang, 'Meeting Rooms', 'Zasadačky', 'Tárgyalók');
                $rooms = is_array($roomsData['rooms'] ?? null) ? $roomsData['rooms'] : [];
                $roomIds = is_array($s['roomIds'] ?? null) ? $s['roomIds'] : [];
                if ($roomIds) $rooms = array_values(array_filter($rooms, fn($r) => in_array((string)$r['id'], $roomIds, true)));
                $resAll = is_array($roomsData['reservations'] ?? null) ? $roomsData['reservations'] : [];
                $rows = [];
                foreach ($rooms as $r) {
                    $rid = (string)$r['id'];
                    $cur = null;
                    $next = null;
                    foreach ($resAll as $res) {
                        if ((string)($res['roomId'] ?? '') !== $rid) continue;
                        $stT = strtotime((string)($res['start'] ?? ''));
                        $enT = strtotime((string)($res['end'] ?? ''));
                        if (!$stT || !$enT) continue;
                        if ($stT <= $nowTs && $enT > $nowTs) $cur = $enT;
                        elseif ($stT > $nowTs && ($next === null || $stT < $next)) $next = $stT;
                    }
                    $rows[] = [
                        'title' => (string)$r['name'],
                        'sub' => $cur ? ccrm_trmnl_t($lang, 'until ', 'do ', 'eddig ') . date('H:i', $cur) : ($next ? ccrm_trmnl_t($lang, 'next ', 'ďalšie ', 'köv. ') . date('H:i', $next) : ccrm_trmnl_t($lang, 'all day', 'celý deň', 'egész nap')),
                        'badge' => $cur ? ccrm_trmnl_t($lang, 'BUSY', 'OBSADENÉ', 'FOGLALT') : ccrm_trmnl_t($lang, 'FREE', 'VOĽNÉ', 'SZABAD'),
                        'urgent' => $cur !== null,
                        'soon' => $cur === null,
                    ];
                }
                ccrm_trmnl_draw_badge_list($im, $rect, $heading, (string)count($rows), null, null, $rows, ccrm_trmnl_t($lang, 'No active rooms', 'Žiadne zasadačky', 'Nincs tárgyaló'), $scale, $colors, $fonts, $maxRows);
                return true;
            }
            case 'whos_out': {
                $heading = trim((string)($s['title'] ?? '')) ?: ccrm_trmnl_t($lang, "Who's Out", 'Kto chýba', 'Ki hiányzik');
                $outToday = is_array($wd['whosOut']['today'] ?? null) ? $wd['whosOut']['today'] : [];
                $upDays = (int)($s['upcomingDays'] ?? 7);
                $todayDay = ccrm_trmnl_parse_day_utc((string)($wd['today'] ?? date('Y-m-d', $nowTs)));
                $rows = [];
                foreach ($outToday as $e) {
                    $rows[] = ['title' => (string)$e['name'], 'sub' => ccrm_trmnl_t($lang, 'until ', 'do ', 'eddig ') . ccrm_trmnl_fmt_short_ymd((string)$e['endDate']), 'badge' => ccrm_trmnl_t($lang, 'TODAY', 'DNES', 'MA'), 'urgent' => true];
                }
                if ($upDays > 0 && $todayDay !== null) {
                    foreach (is_array($wd['whosOut']['upcoming'] ?? null) ? $wd['whosOut']['upcoming'] : [] as $e) {
                        $sd = ccrm_trmnl_parse_day_utc((string)$e['startDate']);
                        if ($sd !== null && $sd - $todayDay <= $upDays) {
                            $rows[] = ['title' => (string)$e['name'], 'sub' => ccrm_trmnl_fmt_short_ymd((string)$e['startDate']) . '-' . ccrm_trmnl_fmt_short_ymd((string)$e['endDate']), 'badge' => ccrm_trmnl_fmt_short_ymd((string)$e['startDate'])];
                        }
                    }
                }
                if (($s['showHolidays'] ?? true) !== false && $todayDay !== null) {
                    foreach (is_array($wd['whosOut']['holidays'] ?? null) ? $wd['whosOut']['holidays'] : [] as $h) {
                        $hd = ccrm_trmnl_parse_day_utc((string)$h['date']);
                        if ($hd !== null && $hd - $todayDay <= max(7, $upDays)) {
                            $rows[] = ['title' => (string)$h['name'], 'sub' => ccrm_trmnl_t($lang, 'Public holiday', 'Sviatok', 'Ünnepnap'), 'badge' => ccrm_trmnl_fmt_short_ymd((string)$h['date']), 'soon' => true];
                        }
                    }
                }
                $uBadge = count($outToday) > 0 ? ccrm_trmnl_t($lang, 'OUT', 'CHÝBA', 'TÁVOL') . ': ' . count($outToday) : null;
                ccrm_trmnl_draw_badge_list($im, $rect, $heading, '', $uBadge, null, $rows, ccrm_trmnl_t($lang, 'Everyone is in today', 'Dnes sú všetci prítomní', 'Ma mindenki bent van'), $scale, $colors, $fonts, $maxRows);
                return true;
            }
            case 'qr_code':
                ccrm_trmnl_draw_qr_widget($im, $rect, $w, $scale, $lang, $colors, $fonts);
                return true;
            case 'tickets_queue': {
                $heading = trim((string)($s['title'] ?? '')) ?: ccrm_trmnl_t($lang, 'Support Tickets', 'Tikety podpory', 'Támogatási jegyek');
                $td = $wd['tickets'] ?? [];
                $items = is_array($td['items'] ?? null) ? $td['items'] : [];
                if (!empty($s['onlyUrgent'])) $items = array_values(array_filter($items, fn($i) => in_array($i['priority'] ?? '', ['critical', 'high'], true)));
                if (!empty($s['onlyUnassigned'])) $items = array_values(array_filter($items, fn($i) => trim((string)($i['assignee'] ?? '')) === ''));
                $rows = array_map(fn($i) => [
                    'title' => (($i['number'] ?? '') !== '' ? $i['number'] . ' · ' : '') . $i['title'],
                    'sub' => ($i['assignee'] ?? '') ?: ccrm_trmnl_t($lang, 'Unassigned', 'Nepriradené', 'Kiosztatlan'),
                    'badge' => strtoupper((string)$i['priority']),
                    'urgent' => in_array($i['priority'] ?? '', ['critical', 'high'], true),
                ], $items);
                $urg = (int)($td['urgentCount'] ?? 0);
                $stat = (int)($td['openCount'] ?? 0) . ' ' . ccrm_trmnl_t($lang, 'open', 'otvorených', 'nyitott') . ' · ' . (int)($td['unassignedCount'] ?? 0) . ' ' . ccrm_trmnl_t($lang, 'unassigned', 'nepriradených', 'kiosztatlan');
                ccrm_trmnl_draw_badge_list($im, $rect, $heading, (string)count($rows), $urg > 0 ? "{$urg} " . ccrm_trmnl_t($lang, 'URGENT', 'URGENTNÉ', 'SÜRGŐS') : null, $stat, $rows, ccrm_trmnl_t($lang, 'Queue is clear', 'Žiadne tikety', 'Nincs nyitott jegy'), $scale, $colors, $fonts, $maxRows - 1);
                return true;
            }
            case 'tasks_summary': {
                $heading = trim((string)($s['title'] ?? '')) ?: ccrm_trmnl_t($lang, 'Tasks Focus', 'Prehľad úloh', 'Feladatok');
                $owner = trim((string)($s['owner'] ?? ''));
                $pid = trim((string)($s['projectId'] ?? ''));
                $todayDay = ccrm_trmnl_parse_day_utc(date('Y-m-d', $nowTs)) ?? 0;
                $items = array_values(array_filter(is_array($wd['tasks']['items'] ?? null) ? $wd['tasks']['items'] : [], function ($t) use ($owner, $pid) {
                    if (!empty($t['completedToday'])) return false;
                    if ($owner !== '' && ($t['owner'] ?? '') !== $owner && !in_array($owner, $t['assignees'] ?? [], true)) return false;
                    if ($pid !== '' && ($t['projectId'] ?? '') !== $pid) return false;
                    return true;
                }));
                $over = 0; $tod = 0; $rows = [];
                foreach ($items as $t) {
                    $d = ccrm_trmnl_parse_day_utc((string)($t['deadline'] ?? ''));
                    $diff = $d !== null ? $d - $todayDay : 999;
                    if ($diff < 0) $over++;
                    elseif ($diff === 0) $tod++;
                    if (!empty($s['onlyOverdueOrToday']) && $diff > 0) continue;
                    $rows[] = [
                        'title' => (string)$t['title'],
                        'sub' => (string)(($t['projectName'] ?? '') ?: ($t['owner'] ?? '')),
                        'badge' => $diff === 0 ? ccrm_trmnl_t($lang, 'TODAY', 'DNES', 'MA') : ($diff < 0 ? '-' . abs($diff) . 'd' : ($diff < 999 ? "{$diff}d" : '—')),
                        'urgent' => $diff <= 0,
                    ];
                }
                $uBadge = $over > 0 ? "{$over} " . ccrm_trmnl_t($lang, 'OVERDUE', 'PO TERMÍNE', 'LEJÁRT') : null;
                ccrm_trmnl_draw_badge_list($im, $rect, $heading, "{$tod}/" . count($items), $uBadge, "{$tod} " . ccrm_trmnl_t($lang, 'due today', 'dnes', 'ma') . " · " . count($items) . " " . ccrm_trmnl_t($lang, 'open', 'otvorených', 'nyitott'), $rows, ccrm_trmnl_t($lang, 'All caught up', 'Všetko splnené', 'Nincs feladat'), $scale, $colors, $fonts, $maxRows - 1);
                return true;
            }
            case 'today_schedule': {
                $heading = trim((string)($s['title'] ?? '')) ?: ccrm_trmnl_t($lang, "Today's Schedule", 'Dnešný program', 'Mai program');
                $owner = trim((string)($s['owner'] ?? ''));
                $rows = [];
                foreach (is_array($wd['schedule']['events'] ?? null) ? $wd['schedule']['events'] : [] as $ev) {
                    if (($ev['kind'] ?? '') === 'calendar' && ($s['includeCalendar'] ?? true) === false) continue;
                    if (($ev['kind'] ?? '') === 'meeting' && ($s['includeMeetings'] ?? true) === false) continue;
                    if ($owner !== '' && ($ev['owner'] ?? '') !== $owner) continue;
                    $rows[] = ['time' => (string)($ev['time'] ?: '—'), 'title' => (string)$ev['title'], 'sub' => (string)($ev['meta'] ?? '')];
                }
                if (($s['includeRooms'] ?? true) !== false && $owner === '') {
                    $roomMap = [];
                    foreach (is_array($roomsData['rooms'] ?? null) ? $roomsData['rooms'] : [] as $r) $roomMap[(string)$r['id']] = (string)$r['name'];
                    $dayStr = date('Y-m-d', $nowTs);
                    foreach (is_array($roomsData['reservations'] ?? null) ? $roomsData['reservations'] : [] as $res) {
                        $stT = strtotime((string)($res['start'] ?? ''));
                        $enT = strtotime((string)($res['end'] ?? ''));
                        if ($stT && $enT && date('Y-m-d', $stT) === $dayStr) {
                            $rows[] = ['time' => date('H:i', $stT) . '-' . date('H:i', $enT), 'title' => (string)($res['title'] ?? ''), 'sub' => $roomMap[(string)($res['roomId'] ?? '')] ?? ''];
                        }
                    }
                }
                usort($rows, fn($a, $b) => strcmp($a['time'], $b['time']));
                $mapped = array_map(fn($r) => ['title' => $r['time'] . '  ' . $r['title'], 'sub' => $r['sub'], 'badge' => ''], $rows);
                ccrm_trmnl_draw_badge_list($im, $rect, $heading, (string)count($mapped), null, null, $mapped, ccrm_trmnl_t($lang, 'Nothing scheduled today', 'Dnes bez programu', 'Ma nincs esemény'), $scale, $colors, $fonts, $maxRows);
                return true;
            }
            case 'sales_pipeline':
                ccrm_trmnl_draw_sales_widget($im, $rect, $w, $wd, $scale, $lang, $colors, $fonts);
                return true;
            case 'invoicing_pulse': {
                $heading = trim((string)($s['title'] ?? '')) ?: ccrm_trmnl_t($lang, 'Invoicing & Cash', 'Fakturácia a tok', 'Számlázás');
                $inv = $wd['invoicing'] ?? [];
                $cur = (string)($wd['currency'] ?? 'EUR');
                $overCnt = (int)($inv['overdueCount'] ?? 0);
                $overTot = function_exists('ccrm_trmnl_fmt_money') ? ccrm_trmnl_fmt_money((float)($inv['overdueTotal'] ?? 0), $cur) : '0';
                $moTot = function_exists('ccrm_trmnl_fmt_money') ? ccrm_trmnl_fmt_money((float)($inv['invoicedMonthTotal'] ?? 0), $cur) : '0';
                $incStr = function_exists('ccrm_trmnl_fmt_money') ? ccrm_trmnl_fmt_money((float)($inv['incomeMonthTotal'] ?? 0), $cur) : '0';
                $expStr = function_exists('ccrm_trmnl_fmt_money') ? ccrm_trmnl_fmt_money((float)($inv['expenseMonthTotal'] ?? 0), $cur) : '0';
                $stat = ($s['showCashflow'] ?? true) !== false ? "+{$incStr} / -{$expStr} · " . ccrm_trmnl_t($lang, 'Month', 'Mesiac', 'Hó') . ": {$moTot}" : null;
                $rows = ($s['showOverdueList'] ?? true) !== false
                    ? array_map(fn($it) => [
                        'title' => (string)(($it['clientName'] ?? '') ?: ($it['number'] ?? '')),
                        'sub' => ($it['number'] ?? '') . ' · ' . ccrm_trmnl_fmt_short_ymd((string)($it['dueDate'] ?? '')),
                        'badge' => function_exists('ccrm_trmnl_fmt_money') ? ccrm_trmnl_fmt_money((float)$it['total'], (string)($it['currency'] ?? $cur)) : '',
                        'urgent' => true,
                    ], is_array($inv['overdueItems'] ?? null) ? $inv['overdueItems'] : [])
                    : [];
                ccrm_trmnl_draw_badge_list($im, $rect, $heading, $moTot, $overCnt > 0 ? "{$overCnt}: {$overTot}" : null, $stat, $rows, ccrm_trmnl_t($lang, 'No overdue invoices', 'Žiadne faktúry po splatnosti', 'Nincs lejárt számla'), $scale, $colors, $fonts, $maxRows - 1);
                return true;
            }
            case 'kpi_tile':
                ccrm_trmnl_draw_kpi_widget($im, $rect, $w, $wd, $scale, $lang, $colors, $fonts);
                return true;
            case 'agency_shifts': {
                $heading = trim((string)($s['title'] ?? '')) ?: ccrm_trmnl_t($lang, 'Agency Shifts', 'Zmeny agentúry', 'Műszakok');
                $wpId = trim((string)($s['workplaceId'] ?? ''));
                $ag = $wd['agency'] ?? [];
                $shifts = array_values(array_filter(is_array($ag['shifts'] ?? null) ? $ag['shifts'] : [], fn($sh) => $wpId === '' || ($sh['workplaceId'] ?? '') === $wpId));
                $alerts = count(array_filter($shifts, fn($sh) => in_array($sh['status'] ?? '', ['sick', 'absent'], true)));
                if (!empty($s['onlyAlerts'])) $shifts = array_values(array_filter($shifts, fn($sh) => in_array($sh['status'] ?? '', ['sick', 'absent'], true)));
                $rows = array_map(fn($sh) => [
                    'title' => (string)$sh['workerName'],
                    'sub' => implode(' · ', array_filter([$sh['workplaceName'] ?? '', ($sh['startTime'] ?? '') && ($sh['endTime'] ?? '') ? "{$sh['startTime']}-{$sh['endTime']}" : ($sh['shiftLabel'] ?? '')])),
                    'badge' => strtoupper((string)$sh['status']),
                    'urgent' => in_array($sh['status'] ?? '', ['sick', 'absent'], true),
                ], $shifts);
                $stat = count($shifts) . ' ' . ccrm_trmnl_t($lang, 'shifts', 'zmien', 'műszak') . ' · ' . (int)($ag['rentedWorkers'] ?? 0) . ' / ' . (int)($ag['benchWorkers'] ?? 0);
                ccrm_trmnl_draw_badge_list($im, $rect, $heading, (string)count($rows), $alerts > 0 ? "{$alerts} " . ccrm_trmnl_t($lang, 'ALERT', 'VÝPADOK', 'HIÁNY') : null, $stat, $rows, ccrm_trmnl_t($lang, 'No shifts today', 'Dnes nie sú zmeny', 'Ma nincs műszak'), $scale, $colors, $fonts, $maxRows - 1);
                return true;
            }
            case 'low_stock': {
                $heading = trim((string)($s['title'] ?? '')) ?: ccrm_trmnl_t($lang, 'Low Stock', 'Nízke zásoby', 'Alacsony készlet');
                $whId = trim((string)($s['warehouseId'] ?? ''));
                $items = array_values(array_filter(is_array($wd['lowStock']['items'] ?? null) ? $wd['lowStock']['items'] : [], fn($i) => ($whId === '' || ($i['warehouseId'] ?? '') === $whId) && (empty($s['onlyOutOfStock']) || (float)$i['quantity'] <= 0)));
                $outCnt = count(array_filter($items, fn($i) => (float)$i['quantity'] <= 0));
                $rows = array_map(fn($i) => [
                    'title' => (string)$i['name'],
                    'sub' => implode(' · ', array_filter([$i['sku'] ?? '', $i['warehouseName'] ?? ''])),
                    'badge' => (string)round((float)$i['quantity']) . '/' . (string)round((float)$i['minStock']),
                    'urgent' => (float)$i['quantity'] <= 0,
                    'soon' => (float)$i['quantity'] > 0,
                ], $items);
                ccrm_trmnl_draw_badge_list($im, $rect, $heading, (string)count($rows), $outCnt > 0 ? "{$outCnt} " . ccrm_trmnl_t($lang, 'OUT', 'VYPREDANÉ', 'ELFOGYOTT') : null, null, $rows, ccrm_trmnl_t($lang, 'All stock above minimum', 'Zásoby v poriadku', 'Készlet rendben'), $scale, $colors, $fonts, $maxRows);
                return true;
            }
            default:
                return false;
        }
    }
}
