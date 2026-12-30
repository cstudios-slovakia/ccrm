<?php
/**
 * Developer Specifications — Pure-PHP Markdown & UTF-8 PDF Exporter.
 *
 * Zero external Composer dependencies. Embeds offline bundled Inter-Regular.ttf
 * and Inter-Bold.ttf via TrueType CIDFontType2 (/Identity-H) with /ToUnicode
 * CMaps so Slovak/Hungarian diacritics render, copy, and search cleanly on
 * PHP 8.4 and PHP 8.6.
 *
 * All functions use function_exists() guards for dual-path safety.
 */

if (!function_exists('ccrm_dev_spec_export_markdown')) {
    function ccrm_dev_spec_export_markdown(array $spec): string {
        $code = (string)($spec['code'] ?? 'SPEC');
        $title = (string)($spec['title'] ?? 'Specification');
        $version = (int)($spec['current_version'] ?? ($spec['version'] ?? 1));
        $status = (string)($spec['status'] ?? 'active');
        $updated = (string)($spec['updated_at'] ?? ($spec['created_at'] ?? ''));
        $content = (string)($spec['content'] ?? '');

        $header = "---\n"
            . "code: {$code}\n"
            . "title: " . str_replace(["\r", "\n"], ' ', $title) . "\n"
            . "version: v{$version}\n"
            . "status: {$status}\n"
            . ($updated !== '' ? "updated_at: {$updated}\n" : '')
            . "---\n\n"
            . "# {$code}: {$title}\n\n";
        return $header . ltrim($content);
    }
}

if (!class_exists('CcrmSimpleTrueTypeFont')) {
    final class CcrmSimpleTrueTypeFont {
        public string $raw = '';
        public int $unitsPerEm = 1000;
        public int $ascent = 800;
        public int $descent = -200;
        public int $capHeight = 700;
        public array $bbox = [0, -200, 1000, 800];
        public int $numGlyphs = 0;
        public int $numberOfHMetrics = 0;
        public array $widths = [];
        /** @var array<int,int> unicode codepoint => gid */
        public array $cmap = [];
        /** @var array<int,int> used gid => unicode codepoint */
        public array $usedGids = [];
        public string $psName = 'Inter';

        public static function fromFile(string $path, string $psName): self {
            $data = @file_get_contents($path);
            if ($data === false || strlen($data) < 64) {
                throw new \RuntimeException('Font file missing or unreadable: ' . basename($path));
            }
            $font = new self();
            $font->raw = $data;
            $font->psName = $psName;
            $font->parse();
            return $font;
        }

        private function u16(int $off): int {
            $v = unpack('n', substr($this->raw, $off, 2));
            return $v ? (int)$v[1] : 0;
        }

        private function s16(int $off): int {
            $v = $this->u16($off);
            return $v >= 32768 ? $v - 65536 : $v;
        }

        private function u32(int $off): int {
            $v = unpack('N', substr($this->raw, $off, 4));
            return $v ? (int)$v[1] : 0;
        }

        private function parse(): void {
            $numTables = $this->u16(4);
            $tables = [];
            for ($i = 0; $i < $numTables; $i++) {
                $rec = 12 + $i * 16;
                $tag = substr($this->raw, $rec, 4);
                $tables[$tag] = [
                    'offset' => $this->u32($rec + 8),
                    'length' => $this->u32($rec + 12),
                ];
            }
            if (!isset($tables['head'], $tables['hhea'], $tables['maxp'], $tables['hmtx'], $tables['cmap'])) {
                throw new \RuntimeException('Required TrueType tables missing in ' . $this->psName);
            }

            $head = $tables['head']['offset'];
            $this->unitsPerEm = max(1, $this->u16($head + 18));
            $this->bbox = [
                $this->toPdfUnits($this->s16($head + 36)),
                $this->toPdfUnits($this->s16($head + 38)),
                $this->toPdfUnits($this->s16($head + 40)),
                $this->toPdfUnits($this->s16($head + 42)),
            ];

            $hhea = $tables['hhea']['offset'];
            $this->ascent = $this->toPdfUnits($this->s16($hhea + 4));
            $this->descent = $this->toPdfUnits($this->s16($hhea + 6));
            $this->numberOfHMetrics = $this->u16($hhea + 34);

            $maxp = $tables['maxp']['offset'];
            $this->numGlyphs = $this->u16($maxp + 4);

            if (isset($tables['OS/2']) && $tables['OS/2']['length'] >= 90) {
                $os2 = $tables['OS/2']['offset'];
                $ch = $this->s16($os2 + 88);
                if ($ch > 0) {
                    $this->capHeight = $this->toPdfUnits($ch);
                }
            }

            $hmtx = $tables['hmtx']['offset'];
            $lastW = 0;
            for ($gid = 0; $gid < $this->numGlyphs; $gid++) {
                if ($gid < $this->numberOfHMetrics) {
                    $lastW = $this->toPdfUnits($this->u16($hmtx + $gid * 4));
                }
                $this->widths[$gid] = $lastW;
            }

            $this->parseCmap($tables['cmap']['offset']);
        }

        private function toPdfUnits(int $v): int {
            return (int)round($v * 1000 / $this->unitsPerEm);
        }

        private function parseCmap(int $cmapOff): void {
            $numSub = $this->u16($cmapOff + 2);
            $fmt12 = null;
            $fmt4 = null;
            for ($i = 0; $i < $numSub; $i++) {
                $rec = $cmapOff + 4 + $i * 8;
                $pid = $this->u16($rec);
                $eid = $this->u16($rec + 2);
                $subOff = $cmapOff + $this->u32($rec + 4);
                $fmt = $this->u16($subOff);
                if ($fmt === 12 && ($pid === 3 && $eid === 10 || $pid === 0)) {
                    $fmt12 = $subOff;
                } elseif ($fmt === 4 && ($pid === 3 && $eid === 1 || $pid === 0)) {
                    $fmt4 = $subOff;
                }
            }
            if ($fmt4 !== null) {
                $this->parseCmapFormat4($fmt4);
            }
            if ($fmt12 !== null) {
                $this->parseCmapFormat12($fmt12);
            }
        }

        private function parseCmapFormat4(int $off): void {
            $segCount = intdiv($this->u16($off + 6), 2);
            $endOff = $off + 14;
            $startOff = $endOff + $segCount * 2 + 2;
            $deltaOff = $startOff + $segCount * 2;
            $rangeOff = $deltaOff + $segCount * 2;
            for ($i = 0; $i < $segCount; $i++) {
                $end = $this->u16($endOff + $i * 2);
                $start = $this->u16($startOff + $i * 2);
                if ($start === 0xFFFF && $end === 0xFFFF) {
                    break;
                }
                $delta = $this->s16($deltaOff + $i * 2);
                $roPos = $rangeOff + $i * 2;
                $ro = $this->u16($roPos);
                for ($cp = $start; $cp <= $end; $cp++) {
                    if ($ro === 0) {
                        $gid = ($cp + $delta) & 0xFFFF;
                    } else {
                        $gOff = $roPos + $ro + ($cp - $start) * 2;
                        $gid = $this->u16($gOff);
                        if ($gid !== 0) {
                            $gid = ($gid + $delta) & 0xFFFF;
                        }
                    }
                    if ($gid !== 0 && !isset($this->cmap[$cp])) {
                        $this->cmap[$cp] = $gid;
                    }
                }
            }
        }

        private function parseCmapFormat12(int $off): void {
            $numGroups = $this->u32($off + 12);
            for ($i = 0; $i < $numGroups; $i++) {
                $gOff = $off + 16 + $i * 12;
                $start = $this->u32($gOff);
                $end = $this->u32($gOff + 4);
                $startGid = $this->u32($gOff + 8);
                if ($end > 0x10FFFF) {
                    continue;
                }
                for ($cp = $start; $cp <= $end; $cp++) {
                    $gid = $startGid + ($cp - $start);
                    if ($gid > 0 && $gid <= 0xFFFF) {
                        $this->cmap[$cp] = $gid;
                    }
                }
            }
        }

        public function glyphFor(int $cp): int {
            if (isset($this->cmap[$cp])) {
                $gid = $this->cmap[$cp];
                $this->usedGids[$gid] = $cp;
                return $gid;
            }
            // Fallback to ASCII '?' or space
            $fallback = $this->cmap[0x3F] ?? ($this->cmap[0x20] ?? 0);
            if ($fallback > 0 && !isset($this->usedGids[$fallback])) {
                $this->usedGids[$fallback] = isset($this->cmap[0x3F]) ? 0x3F : 0x20;
            }
            return $fallback;
        }

        public function measureText(string $utf8, float $fontSize): float {
            $cps = ccrm_pdf_utf8_codepoints($utf8);
            $total = 0;
            foreach ($cps as $cp) {
                $gid = $this->glyphFor($cp);
                $total += $this->widths[$gid] ?? 500;
            }
            return $total * $fontSize / 1000.0;
        }

        public function encodeHex(string $utf8): string {
            $cps = ccrm_pdf_utf8_codepoints($utf8);
            $hex = '';
            foreach ($cps as $cp) {
                $gid = $this->glyphFor($cp);
                $hex .= sprintf('%04X', $gid);
            }
            return '<' . $hex . '>';
        }

        public function buildWidthArray(): string {
            if (empty($this->usedGids)) {
                return '[0 [500]]';
            }
            $gids = array_keys($this->usedGids);
            sort($gids);
            $parts = [];
            foreach ($gids as $gid) {
                $w = $this->widths[$gid] ?? 500;
                $parts[] = "{$gid} [{$w}]";
            }
            return '[' . implode(' ', $parts) . ']';
        }

        public function buildToUnicodeCmap(): string {
            $gids = array_keys($this->usedGids);
            sort($gids);
            $lines = [];
            foreach ($gids as $gid) {
                $cp = $this->usedGids[$gid];
                if ($cp <= 0xFFFF) {
                    $utf16Hex = sprintf('%04X', $cp);
                } else {
                    $u = $cp - 0x10000;
                    $hi = 0xD800 + ($u >> 10);
                    $lo = 0xDC00 + ($u & 0x3FF);
                    $utf16Hex = sprintf('%04X%04X', $hi, $lo);
                }
                $lines[] = sprintf('<%04X> <%s>', $gid, $utf16Hex);
            }
            $chunks = array_chunk($lines, 100);
            $cmap = "/CIDInit /ProcSet findresource begin\n"
                . "12 dict begin\n"
                . "begincmap\n"
                . "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n"
                . "/CMapName /{$this->psName}-UCS def\n"
                . "/CMapType 2 def\n"
                . "1 begincodespacerange\n"
                . "<0000> <FFFF>\n"
                . "endcodespacerange\n";
            foreach ($chunks as $chunk) {
                $cmap .= count($chunk) . " beginbfchar\n" . implode("\n", $chunk) . "\nendbfchar\n";
            }
            $cmap .= "endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n";
            return $cmap;
        }
    }
}

if (!function_exists('ccrm_pdf_utf8_codepoints')) {
    /** @return int[] */
    function ccrm_pdf_utf8_codepoints(string $str): array {
        $out = [];
        $len = strlen($str);
        $i = 0;
        while ($i < $len) {
            $c = ord($str[$i]);
            if ($c < 0x80) {
                if ($c !== 0x0D) {
                    $out[] = $c === 0x09 ? 0x20 : $c;
                }
                $i += 1;
            } elseif (($c & 0xE0) === 0xC0 && $i + 1 < $len) {
                $out[] = (($c & 0x1F) << 6) | (ord($str[$i + 1]) & 0x3F);
                $i += 2;
            } elseif (($c & 0xF0) === 0xE0 && $i + 2 < $len) {
                $out[] = (($c & 0x0F) << 12) | ((ord($str[$i + 1]) & 0x3F) << 6) | (ord($str[$i + 2]) & 0x3F);
                $i += 3;
            } elseif (($c & 0xF8) === 0xF0 && $i + 3 < $len) {
                $out[] = (($c & 0x07) << 18) | ((ord($str[$i + 1]) & 0x3F) << 12) | ((ord($str[$i + 2]) & 0x3F) << 6) | (ord($str[$i + 3]) & 0x3F);
                $i += 4;
            } else {
                $i += 1;
            }
        }
        return $out;
    }
}

if (!function_exists('ccrm_pdf_parse_inline')) {
    /**
     * Split markdown line into styled runs: ['text' => ..., 'style' => 'regular'|'bold'|'code'].
     *
     * @return array<int,array{text:string,style:string}>
     */
    function ccrm_pdf_parse_inline(string $text): array {
        $text = (string)preg_replace('/\[([^\]]+)\]\(([^)]+)\)/u', '$1 ($2)', $text);
        $runs = [];
        $len = strlen($text);
        $pos = 0;
        while ($pos < $len) {
            $nextBold = strpos($text, '**', $pos);
            $nextCode = strpos($text, '`', $pos);
            $next = false;
            $kind = 'regular';
            if ($nextBold !== false && ($nextCode === false || $nextBold < $nextCode)) {
                $next = $nextBold;
                $kind = 'bold';
            } elseif ($nextCode !== false) {
                $next = $nextCode;
                $kind = 'code';
            }
            if ($next === false) {
                $runs[] = ['text' => substr($text, $pos), 'style' => 'regular'];
                break;
            }
            if ($next > $pos) {
                $runs[] = ['text' => substr($text, $pos, $next - $pos), 'style' => 'regular'];
            }
            $delim = $kind === 'bold' ? '**' : '`';
            $dLen = strlen($delim);
            $end = strpos($text, $delim, $next + $dLen);
            if ($end === false) {
                $runs[] = ['text' => substr($text, $next), 'style' => 'regular'];
                break;
            }
            $inner = substr($text, $next + $dLen, $end - $next - $dLen);
            if ($inner !== '') {
                $runs[] = ['text' => $inner, 'style' => $kind];
            }
            $pos = $end + $dLen;
        }
        return $runs ?: [['text' => '', 'style' => 'regular']];
    }
}

if (!function_exists('ccrm_pdf_wrap_runs')) {
    /**
     * Wrap styled runs into lines fitting $maxWidth.
     *
     * @param array<int,array{text:string,style:string}> $runs
     * @return array<int,array<int,array{text:string,style:string}>>
     */
    function ccrm_pdf_wrap_runs(array $runs, CcrmSimpleTrueTypeFont $regular, CcrmSimpleTrueTypeFont $bold, float $fontSize, float $maxWidth): array {
        $tokens = [];
        foreach ($runs as $run) {
            $style = $run['style'];
            $parts = preg_split('/(\s+)/u', $run['text'], -1, PREG_SPLIT_DELIM_CAPTURE | PREG_SPLIT_NO_EMPTY);
            foreach ($parts ?: [] as $part) {
                $tokens[] = ['text' => $part, 'style' => $style, 'isSpace' => trim($part) === ''];
            }
        }
        $lines = [];
        $line = [];
        $lineW = 0.0;
        foreach ($tokens as $tok) {
            $font = $tok['style'] === 'bold' ? $bold : $regular;
            $sz = $tok['style'] === 'code' ? max(7.0, $fontSize - 0.7) : $fontSize;
            $w = $font->measureText($tok['text'], $sz) + ($tok['style'] === 'code' ? 4.0 : 0.0);
            if ($tok['isSpace'] && empty($line)) {
                continue;
            }
            if (!empty($line) && $lineW + $w > $maxWidth) {
                // Trim trailing whitespace on wrapped line
                while (!empty($line) && trim(end($line)['text']) === '') {
                    array_pop($line);
                }
                if (!empty($line)) {
                    $lines[] = $line;
                }
                $line = [];
                $lineW = 0.0;
                if ($tok['isSpace']) {
                    continue;
                }
            }
            $line[] = ['text' => $tok['text'], 'style' => $tok['style']];
            $lineW += $w;
        }
        while (!empty($line) && trim(end($line)['text']) === '') {
            array_pop($line);
        }
        if (!empty($line)) {
            $lines[] = $line;
        }
        return $lines ?: [[['text' => '', 'style' => 'regular']]];
    }
}

if (!function_exists('ccrm_dev_spec_export_pdf')) {
    function ccrm_dev_spec_export_pdf(array $spec): string {
        $regPath = null;
        $boldPath = null;
        foreach ([
            __DIR__ . '/fonts',
            dirname(__DIR__) . '/public/api/fonts',
            dirname(__DIR__, 2) . '/public/api/fonts',
        ] as $cand) {
            if (is_file($cand . '/Inter-Regular.ttf') && is_file($cand . '/Inter-Bold.ttf')) {
                $regPath = $cand . '/Inter-Regular.ttf';
                $boldPath = $cand . '/Inter-Bold.ttf';
                break;
            }
        }
        if ($regPath === null) {
            $regPath = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
            $boldPath = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
        }
        $regularPath = $regPath;
        $fReg = CcrmSimpleTrueTypeFont::fromFile($regularPath, 'InterRegular');
        $fBold = CcrmSimpleTrueTypeFont::fromFile($boldPath, 'InterBold');

        // A4 in points (72 dpi)
        $pageW = 595.28;
        $pageH = 841.89;
        $marginL = 44.0;
        $marginR = 44.0;
        $contentW = $pageW - $marginL - $marginR;
        $topY = $pageH - 64.0;
        $bottomY = 48.0;

        $code = (string)($spec['code'] ?? 'SPEC');
        $title = (string)($spec['title'] ?? 'Specification');
        $version = (int)($spec['current_version'] ?? ($spec['version'] ?? 1));
        $status = strtoupper((string)($spec['status'] ?? 'active'));
        $updated = substr((string)($spec['updated_at'] ?? ($spec['created_at'] ?? date('Y-m-d H:i'))), 0, 16);
        $clientName = trim((string)($spec['client_name'] ?? ''));

        $pages = [];
        $curOps = '';
        $y = $topY;

        $newPage = static function () use (&$pages, &$curOps, &$y, $topY): void {
            if ($curOps !== '') {
                $pages[] = $curOps;
            }
            $curOps = '';
            $y = $topY;
        };

        $ensureSpace = static function (float $need) use (&$y, $bottomY, $newPage): void {
            if ($y - $need < $bottomY) {
                $newPage();
            }
        };

        $drawText = static function (string $text, float $x, float $baselineY, string $fontKey, float $size, array $rgb = [0.11, 0.14, 0.21]) use (&$curOps, $fReg, $fBold): void {
            $font = $fontKey === 'F2' ? $fBold : $fReg;
            $hex = $font->encodeHex($text);
            $curOps .= sprintf(
                "BT /%s %.2F Tf %.3F %.3F %.3F rg 1 0 0 1 %.2F %.2F Tm %s Tj ET\n",
                $fontKey,
                $size,
                $rgb[0],
                $rgb[1],
                $rgb[2],
                $x,
                $baselineY,
                $hex
            );
        };

        $drawRect = static function (float $x, float $rectY, float $w, float $h, ?array $fill = null, ?array $stroke = null, float $lw = 0.6) use (&$curOps): void {
            $curOps .= "q\n";
            if ($fill !== null) {
                $curOps .= sprintf("%.3F %.3F %.3F rg\n", $fill[0], $fill[1], $fill[2]);
            }
            if ($stroke !== null) {
                $curOps .= sprintf("%.3F %.3F %.3F RG %.2F w\n", $stroke[0], $stroke[1], $stroke[2], $lw);
            }
            $op = ($fill !== null && $stroke !== null) ? 'B' : ($fill !== null ? 'f' : 'S');
            $curOps .= sprintf("%.2F %.2F %.2F %.2F re %s\nQ\n", $x, $rectY, $w, $h, $op);
        };

        $drawRunsLine = static function (array $lineRuns, float $x, float $baselineY, float $fontSize, array $defaultRgb = [0.15, 0.18, 0.25]) use ($drawText, $drawRect, $fReg, $fBold): void {
            $cx = $x;
            foreach ($lineRuns as $run) {
                if ($run['text'] === '') {
                    continue;
                }
                if ($run['style'] === 'bold') {
                    $drawText($run['text'], $cx, $baselineY, 'F2', $fontSize, $defaultRgb);
                    $cx += $fBold->measureText($run['text'], $fontSize);
                } elseif ($run['style'] === 'code') {
                    $sz = max(7.0, $fontSize - 0.7);
                    $tw = $fReg->measureText($run['text'], $sz);
                    $drawRect($cx, $baselineY - 2.2, $tw + 4.0, $sz + 3.2, [0.94, 0.95, 0.97], [0.86, 0.88, 0.92], 0.4);
                    $drawText($run['text'], $cx + 2.0, $baselineY, 'F1', $sz, [0.18, 0.22, 0.38]);
                    $cx += $tw + 4.0;
                } else {
                    $drawText($run['text'], $cx, $baselineY, 'F1', $fontSize, $defaultRgb);
                    $cx += $fReg->measureText($run['text'], $fontSize);
                }
            }
        };

        // Title Banner
        $titleLines = ccrm_pdf_wrap_runs([['text' => $title, 'style' => 'bold']], $fReg, $fBold, 17.5, $contentW - 28.0);
        $bannerH = 44.0 + count($titleLines) * 21.0;
        $drawRect($marginL, $y - $bannerH, $contentW, $bannerH, [0.96, 0.97, 0.99], [0.85, 0.88, 0.94], 0.8);
        $drawText("{$code}  ·  v{$version}  ·  {$status}", $marginL + 14.0, $y - 18.0, 'F2', 8.5, [0.31, 0.27, 0.78]);
        $ty = $y - 38.0;
        foreach ($titleLines as $tl) {
            $drawRunsLine($tl, $marginL + 14.0, $ty, 17.5, [0.07, 0.09, 0.15]);
            $ty -= 21.0;
        }
        $metaLine = "Updated: {$updated}" . ($clientName !== '' ? "  ·  Client: {$clientName}" : '');
        $drawText($metaLine, $marginL + 14.0, $y - $bannerH + 10.0, 'F1', 8.0, [0.40, 0.44, 0.52]);
        $y -= $bannerH + 16.0;

        // Parse Markdown blocks
        $rawLines = preg_split("/\r\n|\r|\n/", (string)($spec['content'] ?? '')) ?: [];
        $n = count($rawLines);
        $i = 0;

        while ($i < $n) {
            $line = $rawLines[$i];
            $trimmed = trim($line);

            // Empty line
            if ($trimmed === '') {
                $y -= 6.0;
                $i++;
                continue;
            }

            // Fenced code block
            if (str_starts_with($trimmed, '```')) {
                $codeLines = [];
                $i++;
                while ($i < $n && !str_starts_with(trim($rawLines[$i]), '```')) {
                    $codeLines[] = $rawLines[$i];
                    $i++;
                }
                if ($i < $n) {
                    $i++;
                }
                $fontSz = 8.0;
                $lineH = 11.2;
                $wrapped = [];
                foreach ($codeLines as $cl) {
                    $wLines = ccrm_pdf_wrap_runs([['text' => $cl === '' ? ' ' : $cl, 'style' => 'regular']], $fReg, $fBold, $fontSz, $contentW - 20.0);
                    foreach ($wLines as $wl) {
                        $txt = implode('', array_column($wl, 'text'));
                        $wrapped[] = $txt;
                    }
                }
                if (empty($wrapped)) {
                    $wrapped = [' '];
                }
                $idx = 0;
                while ($idx < count($wrapped)) {
                    $availLines = max(1, (int)floor(($y - $bottomY - 14.0) / $lineH));
                    if ($y - $bottomY < 32.0) {
                        $newPage();
                        $availLines = max(1, (int)floor(($y - $bottomY - 14.0) / $lineH));
                    }
                    $slice = array_slice($wrapped, $idx, $availLines);
                    $boxH = count($slice) * $lineH + 12.0;
                    $drawRect($marginL, $y - $boxH, $contentW, $boxH, [0.95, 0.96, 0.98], [0.85, 0.87, 0.91], 0.6);
                    $cy = $y - 13.0;
                    foreach ($slice as $sl) {
                        $drawText($sl, $marginL + 10.0, $cy, 'F1', $fontSz, [0.16, 0.19, 0.27]);
                        $cy -= $lineH;
                    }
                    $y -= $boxH + 8.0;
                    $idx += count($slice);
                }
                continue;
            }

            // Horizontal rule
            if (preg_match('/^(?:---+|\*\*\*+|___+)$/', $trimmed)) {
                $ensureSpace(14.0);
                $drawRect($marginL, $y - 4.0, $contentW, 0.6, [0.82, 0.84, 0.89]);
                $y -= 12.0;
                $i++;
                continue;
            }

            // Headings
            if (preg_match('/^(#{1,4})\s+(.+)$/u', $trimmed, $hm)) {
                $level = strlen($hm[1]);
                $hSize = $level === 1 ? 14.5 : ($level === 2 ? 12.0 : ($level === 3 ? 10.5 : 9.8));
                $hLineH = $hSize + 4.5;
                $hLines = ccrm_pdf_wrap_runs([['text' => trim($hm[2]), 'style' => 'bold']], $fReg, $fBold, $hSize, $contentW);
                $ensureSpace(count($hLines) * $hLineH + 12.0);
                $y -= ($level <= 2 ? 6.0 : 3.0);
                foreach ($hLines as $hl) {
                    $drawRunsLine($hl, $marginL, $y - $hSize, $hSize, $level === 1 ? [0.07, 0.09, 0.15] : [0.13, 0.17, 0.25]);
                    $y -= $hLineH;
                }
                if ($level <= 2) {
                    $drawRect($marginL, $y - 1.5, $contentW, $level === 1 ? 0.9 : 0.5, [0.84, 0.86, 0.92]);
                    $y -= 6.0;
                } else {
                    $y -= 2.0;
                }
                $i++;
                continue;
            }

            // Markdown table
            if (str_contains($trimmed, '|') && $i + 1 < $n && preg_match('/^\|?[\s:\-|]+\|[\s:\-|]*$/', trim($rawLines[$i + 1]))) {
                $parseRow = static function (string $rowLine): array {
                    $r = trim($rowLine);
                    $r = trim($r, '|');
                    return array_map('trim', explode('|', $r));
                };
                $headers = $parseRow($rawLines[$i]);
                $i += 2;
                $bodyRows = [];
                while ($i < $n && str_contains($rawLines[$i], '|') && trim($rawLines[$i]) !== '') {
                    $bodyRows[] = $parseRow($rawLines[$i]);
                    $i++;
                }
                $cols = max(1, count($headers));
                foreach ($bodyRows as $br) {
                    $cols = max($cols, count($br));
                }
                $colW = $contentW / $cols;
                $drawTableRow = static function (array $cells, bool $isHeader) use (&$y, $ensureSpace, $cols, $colW, $marginL, $drawRect, $drawRunsLine, $fReg, $fBold): void {
                    $sz = 8.4;
                    $lh = 11.5;
                    $wrappedCells = [];
                    $maxLines = 1;
                    for ($c = 0; $c < $cols; $c++) {
                        $txt = $cells[$c] ?? '';
                        $runs = $isHeader ? [['text' => $txt, 'style' => 'bold']] : ccrm_pdf_parse_inline($txt);
                        $wl = ccrm_pdf_wrap_runs($runs, $fReg, $fBold, $sz, $colW - 10.0);
                        $wrappedCells[$c] = $wl;
                        $maxLines = max($maxLines, count($wl));
                    }
                    $rowH = $maxLines * $lh + 8.0;
                    $ensureSpace($rowH + 2.0);
                    $fill = $isHeader ? [0.93, 0.94, 0.97] : [1.0, 1.0, 1.0];
                    $drawRect($marginL, $y - $rowH, $colW * $cols, $rowH, $fill, [0.82, 0.85, 0.90], 0.45);
                    for ($c = 0; $c < $cols; $c++) {
                        $cx = $marginL + $c * $colW;
                        if ($c > 0) {
                            $drawRect($cx, $y - $rowH, 0.45, $rowH, [0.82, 0.85, 0.90]);
                        }
                        $cy = $y - 11.5;
                        foreach ($wrappedCells[$c] as $wl) {
                            $drawRunsLine($wl, $cx + 5.0, $cy, $sz, $isHeader ? [0.10, 0.13, 0.21] : [0.18, 0.21, 0.28]);
                            $cy -= $lh;
                        }
                    }
                    $y -= $rowH;
                };
                $ensureSpace(26.0);
                $drawTableRow($headers, true);
                foreach ($bodyRows as $br) {
                    $drawTableRow($br, false);
                }
                $y -= 8.0;
                continue;
            }

            // Checklist item: - [ ] / - [x]
            if (preg_match('/^[-*]\s+\[([ xX])\]\s+(.+)$/u', $trimmed, $cm)) {
                $checked = strtolower($cm[1]) === 'x';
                $runs = ccrm_pdf_parse_inline($cm[2]);
                $wrapped = ccrm_pdf_wrap_runs($runs, $fReg, $fBold, 9.4, $contentW - 22.0);
                $lh = 13.5;
                $ensureSpace(count($wrapped) * $lh + 2.0);
                $boxY = $y - 10.5;
                $drawRect(
                    $marginL + 3.0,
                    $boxY,
                    8.5,
                    8.5,
                    $checked ? [0.31, 0.27, 0.90] : [1.0, 1.0, 1.0],
                    $checked ? [0.31, 0.27, 0.90] : [0.55, 0.60, 0.68],
                    0.8
                );
                if ($checked) {
                    $curOps .= sprintf(
                        "q 1 1 1 RG 1.2 w %.2F %.2F m %.2F %.2F l %.2F %.2F l S Q\n",
                        $marginL + 4.8, $boxY + 4.2,
                        $marginL + 6.6, $boxY + 2.2,
                        $marginL + 10.0, $boxY + 6.4
                    );
                }
                foreach ($wrapped as $wl) {
                    $drawRunsLine($wl, $marginL + 18.0, $y - 9.5, 9.4);
                    $y -= $lh;
                }
                $y -= 2.0;
                $i++;
                continue;
            }

            // Bullet or numbered list
            if (preg_match('/^([-*+]|\d+\.)\s+(.+)$/u', $trimmed, $lm)) {
                $marker = preg_match('/^\d+\.$/', $lm[1]) ? $lm[1] : '•';
                $runs = ccrm_pdf_parse_inline($lm[2]);
                $wrapped = ccrm_pdf_wrap_runs($runs, $fReg, $fBold, 9.4, $contentW - 18.0);
                $lh = 13.5;
                $ensureSpace(count($wrapped) * $lh + 2.0);
                $drawText($marker, $marginL + 4.0, $y - 9.5, 'F2', 9.4, [0.31, 0.27, 0.78]);
                foreach ($wrapped as $wl) {
                    $drawRunsLine($wl, $marginL + 16.0, $y - 9.5, 9.4);
                    $y -= $lh;
                }
                $y -= 2.0;
                $i++;
                continue;
            }

            // Regular paragraph
            $runs = ccrm_pdf_parse_inline($trimmed);
            $wrapped = ccrm_pdf_wrap_runs($runs, $fReg, $fBold, 9.5, $contentW);
            $lh = 13.8;
            foreach ($wrapped as $wl) {
                $ensureSpace($lh + 2.0);
                $drawRunsLine($wl, $marginL, $y - 9.5, 9.5);
                $y -= $lh;
            }
            $y -= 3.5;
            $i++;
        }

        if ($curOps !== '' || empty($pages)) {
            $pages[] = $curOps;
        }

        // Stamp running header and footer with Page X / Y
        $totalPages = count($pages);
        $finalStreams = [];
        for ($p = 0; $p < $totalPages; $p++) {
            $hdrFooter = '';
            $pNum = $p + 1;
            $hdr = "{$code}  ·  v{$version}  ·  {$updated}";
            $hdrHex = $fReg->encodeHex($hdr);
            $hdrFooter .= sprintf(
                "BT /F1 7.6 Tf 0.48 0.52 0.60 rg 1 0 0 1 %.2F %.2F Tm %s Tj ET\n",
                $marginL,
                $pageH - 36.0,
                $hdrHex
            );
            $hdrFooter .= sprintf("q 0.88 0.90 0.94 rg %.2F %.2F %.2F 0.5 re f Q\n", $marginL, $pageH - 42.0, $contentW);
            $hdrFooter .= sprintf("q 0.88 0.90 0.94 rg %.2F %.2F %.2F 0.5 re f Q\n", $marginL, 38.0, $contentW);
            $footLeft = 'Developer Specification';
            $footRight = "Page {$pNum} / {$totalPages}";
            $hdrFooter .= sprintf(
                "BT /F1 7.6 Tf 0.48 0.52 0.60 rg 1 0 0 1 %.2F 25.0 Tm %s Tj ET\n",
                $marginL,
                $fReg->encodeHex($footLeft)
            );
            $rw = $fReg->measureText($footRight, 7.6);
            $hdrFooter .= sprintf(
                "BT /F1 7.6 Tf 0.48 0.52 0.60 rg 1 0 0 1 %.2F 25.0 Tm %s Tj ET\n",
                $pageW - $marginR - $rw,
                $fReg->encodeHex($footRight)
            );
            $finalStreams[] = $pages[$p] . $hdrFooter;
        }

        // Assemble PDF objects
        $objects = [];
        $addObj = static function (string $body) use (&$objects): int {
            $objects[] = $body;
            return count($objects);
        };

        $catalogId = $addObj(''); // 1
        $pagesId = $addObj('');   // 2

        $makeFontObjects = static function (CcrmSimpleTrueTypeFont $font) use ($addObj): int {
            $compressed = gzcompress($font->raw, 6);
            $fontStreamId = $addObj(
                "<< /Length " . strlen($compressed) . " /Length1 " . strlen($font->raw) . " /Filter /FlateDecode >>\nstream\n{$compressed}\nendstream"
            );
            $bboxStr = implode(' ', $font->bbox);
            $descId = $addObj(
                "<< /Type /FontDescriptor /FontName /{$font->psName} /Flags 32 /FontBBox [{$bboxStr}] "
                . "/ItalicAngle 0 /Ascent {$font->ascent} /Descent {$font->descent} /CapHeight {$font->capHeight} "
                . "/StemV 80 /FontFile2 {$fontStreamId} 0 R >>"
            );
            $wArr = $font->buildWidthArray();
            $cidFontId = $addObj(
                "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /{$font->psName} "
                . "/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> "
                . "/FontDescriptor {$descId} 0 R /DW 500 /W {$wArr} /CIDToGIDMap /Identity >>"
            );
            $toUniRaw = $font->buildToUnicodeCmap();
            $toUniZip = gzcompress($toUniRaw, 6);
            $toUniId = $addObj(
                "<< /Length " . strlen($toUniZip) . " /Filter /FlateDecode >>\nstream\n{$toUniZip}\nendstream"
            );
            return $addObj(
                "<< /Type /Font /Subtype /Type0 /BaseFont /{$font->psName} /Encoding /Identity-H "
                . "/DescendantFonts [{$cidFontId} 0 R] /ToUnicode {$toUniId} 0 R >>"
            );
        };

        $f1Id = $makeFontObjects($fReg);
        $f2Id = $makeFontObjects($fBold);

        $pageIds = [];
        foreach ($finalStreams as $stream) {
            $zipped = gzcompress($stream, 6);
            $contentId = $addObj("<< /Length " . strlen($zipped) . " /Filter /FlateDecode >>\nstream\n{$zipped}\nendstream");
            $pageIds[] = $addObj(
                "<< /Type /Page /Parent {$pagesId} 0 R /MediaBox [0 0 595.28 841.89] "
                . "/Resources << /Font << /F1 {$f1Id} 0 R /F2 {$f2Id} 0 R >> >> "
                . "/Contents {$contentId} 0 R >>"
            );
        }

        $kidsStr = implode(' ', array_map(static fn(int $id): string => "{$id} 0 R", $pageIds));
        $objects[$pagesId - 1] = "<< /Type /Pages /Kids [{$kidsStr}] /Count " . count($pageIds) . " >>";
        $objects[$catalogId - 1] = "<< /Type /Catalog /Pages {$pagesId} 0 R >>";

        $pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
        $offsets = [0];
        foreach ($objects as $idx => $body) {
            $offsets[$idx + 1] = strlen($pdf);
            $num = $idx + 1;
            $pdf .= "{$num} 0 obj\n{$body}\nendobj\n";
        }
        $xrefPos = strlen($pdf);
        $count = count($objects) + 1;
        $pdf .= "xref\n0 {$count}\n0000000000 65535 f \n";
        for ($i = 1; $i <= count($objects); $i++) {
            $pdf .= sprintf("%010d 00000 n \n", $offsets[$i]);
        }
        $pdf .= "trailer\n<< /Size {$count} /Root {$catalogId} 0 R >>\nstartxref\n{$xrefPos}\n%%EOF\n";
        return $pdf;
    }
}
