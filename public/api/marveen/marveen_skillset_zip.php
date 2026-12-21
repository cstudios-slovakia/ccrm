<?php
/**
 * Portable Koperniq Agent Skillset Bundle (.zip / .json) parser, compiler,
 * exporter, and Safe Non-PII Catalog MCP Tool allowlist.
 */

if (!function_exists('ccrm_marveen_safe_catalog_mcp_tools')) {
    /**
     * Strict PHP allowlist of non-PII, non-financial workspace catalog MCP tools
     * that a caller-isolated Skillset (`HARNESS.json.allowedMcpTools`) may opt into
     * (e.g. hotel room availability, product inventory catalog, service categories).
     *
     * Cross-user PII, communications, tasks, leads, clients, workers, and invoices
     * are NEVER permitted here.
     */
    function ccrm_marveen_safe_catalog_mcp_tools(): array {
        return [
            'list_rooms',
            'get_room_occupancy',
            'list_inventory_items',
            'get_inventory_item',
            'list_warehouses',
            'list_project_types',
            'list_offer_categories',
            'list_price_levels',
            'list_public_holidays',
            'get_workspace_catalog',
        ];
    }
}

if (!function_exists('ccrm_marveen_filter_safe_mcp_tools')) {
    function ccrm_marveen_filter_safe_mcp_tools(array $requested): array {
        $safe = ccrm_marveen_safe_catalog_mcp_tools();
        $out = [];
        foreach ($requested as $toolName) {
            $clean = strtolower(trim((string)$toolName));
            if ($clean !== '' && in_array($clean, $safe, true) && !in_array($clean, $out, true)) {
                $out[] = $clean;
            }
        }
        return $out;
    }
}

if (!function_exists('ccrm_marveen_compile_skillset_markdown')) {
    /**
     * Compiles structured `instructions` + `skills[]` + `references[]` into a single
     * prompt markdown string while remaining backwards-compatible with legacy `skillMd`.
     */
    function ccrm_marveen_compile_skillset_markdown(array $pack): string {
        $instructions = trim((string)($pack['instructions'] ?? ''));
        $skills = is_array($pack['skills'] ?? null) ? $pack['skills'] : [];
        $refs = is_array($pack['references'] ?? null) ? $pack['references'] : [];
        $legacyMd = trim((string)($pack['skillMd'] ?? ''));

        if ($instructions === '' && empty($skills) && empty($refs)) {
            return $legacyMd;
        }

        $sections = [];
        if ($instructions !== '') {
            $sections[] = $instructions;
        }
        foreach ($skills as $sk) {
            if (!is_array($sk)) continue;
            $content = trim((string)($sk['content'] ?? ''));
            if ($content === '') continue;
            $title = trim((string)($sk['title'] ?? ($sk['id'] ?? 'Skill')));
            if (!str_starts_with($content, '#')) {
                $sections[] = "### Skill: {$title}\n" . $content;
            } else {
                $sections[] = $content;
            }
        }
        foreach ($refs as $rf) {
            if (!is_array($rf)) continue;
            $content = trim((string)($rf['content'] ?? ''));
            if ($content === '') continue;
            $rName = trim((string)($rf['name'] ?? 'reference.md'));
            $sections[] = "### Reference (`{$rName}`)\n" . $content;
        }
        return implode("\n\n---\n\n", $sections);
    }
}

if (!function_exists('ccrm_marveen_parse_skillset_zip')) {
    /**
     * Safely validates and parses a `.zip` Skillset Bundle in memory/temp without
     * ever extracting executable files or untrusted paths to disk.
     */
    function ccrm_marveen_parse_skillset_zip(string $zipBytes): array {
        $maxCompressed = 4 * 1024 * 1024;
        $maxUncompressed = 8 * 1024 * 1024;
        $maxEntries = 64;
        $allowedExts = ['json', 'md', 'txt', 'yaml', 'yml', 'csv'];

        if ($zipBytes === '') {
            throw new \InvalidArgumentException('Uploaded ZIP archive is empty.');
        }
        if (strlen($zipBytes) > $maxCompressed) {
            throw new \InvalidArgumentException('Skillset ZIP exceeds the 4 MB compressed size limit.');
        }
        if (!str_starts_with($zipBytes, "PK\x03\x04") && !str_starts_with($zipBytes, "PK\x05\x06")) {
            throw new \InvalidArgumentException('Invalid ZIP archive header.');
        }
        if (!class_exists('ZipArchive')) {
            throw new \RuntimeException('PHP ZipArchive extension is required to import .zip Skillset bundles.');
        }

        $tmpFile = tempnam(sys_get_temp_dir(), 'ccrm_skzip_');
        if ($tmpFile === false) {
            throw new \RuntimeException('Unable to allocate temporary file for ZIP parsing.');
        }

        try {
            if (@file_put_contents($tmpFile, $zipBytes) === false) {
                throw new \RuntimeException('Failed to buffer ZIP archive.');
            }
            $za = new \ZipArchive();
            $openRes = $za->open($tmpFile, \ZipArchive::RDONLY);
            if ($openRes !== true) {
                throw new \InvalidArgumentException('Corrupted or unreadable ZIP archive.');
            }

            try {
                if ($za->numFiles > $maxEntries) {
                    throw new \InvalidArgumentException("Skillset ZIP contains too many entries (max {$maxEntries}).");
                }

                $rawEntries = [];
                $totalBytes = 0;

                for ($i = 0; $i < $za->numFiles; $i++) {
                    $stat = $za->statIndex($i);
                    if (!is_array($stat)) continue;
                    $entryName = (string)($stat['name'] ?? '');
                    if ($entryName === '') continue;

                    // Block backslashes, leading slashes, null/control chars, and `..` traversal
                    if (
                        str_contains($entryName, '\\') ||
                        str_starts_with($entryName, '/') ||
                        preg_match('/[\x00-\x1F]/', $entryName) ||
                        preg_match('#(^|/)\\.\\.(/|$)#', $entryName)
                    ) {
                        throw new \InvalidArgumentException("Rejected unsafe path in ZIP archive: {$entryName}");
                    }

                    // Block symlinks encoded in Unix external attributes
                    $extAttr = (int)($stat['external_attributes'] ?? 0);
                    $unixMode = ($extAttr >> 16) & 0xFFFF;
                    if ($unixMode !== 0 && (($unixMode & 0170000) === 0120000)) {
                        throw new \InvalidArgumentException("Rejected symbolic link in ZIP archive: {$entryName}");
                    }

                    // Skip OS metadata files and directory entries
                    if (
                        str_ends_with($entryName, '/') ||
                        str_starts_with($entryName, '__MACOSX/') ||
                        str_contains($entryName, '/.DS_Store') ||
                        basename($entryName) === '.DS_Store' ||
                        basename($entryName) === 'Thumbs.db'
                    ) {
                        continue;
                    }

                    $ext = strtolower(pathinfo($entryName, PATHINFO_EXTENSION));
                    if ($ext === '' || !in_array($ext, $allowedExts, true)) {
                        throw new \InvalidArgumentException(
                            "Disallowed file type in Skillset ZIP ('{$entryName}'). Only .json, .md, .txt, .yaml, .yml, and .csv text files are permitted."
                        );
                    }

                    $entrySize = (int)($stat['size'] ?? 0);
                    if ($entrySize < 0 || ($totalBytes + $entrySize) > $maxUncompressed) {
                        throw new \InvalidArgumentException('Skillset ZIP exceeds the 8 MB uncompressed size limit.');
                    }

                    $contents = $za->getFromIndex($i);
                    if (!is_string($contents)) {
                        throw new \InvalidArgumentException("Failed to read '{$entryName}' from ZIP archive.");
                    }
                    $totalBytes += strlen($contents);
                    if ($totalBytes > $maxUncompressed) {
                        throw new \InvalidArgumentException('Skillset ZIP exceeds the 8 MB uncompressed size limit.');
                    }

                    $rawEntries[$entryName] = $contents;
                }
            } finally {
                $za->close();
            }

            if (empty($rawEntries)) {
                throw new \InvalidArgumentException('Skillset ZIP contains no readable skillset files.');
            }

            // Unwrap a single shared top-level folder if all entries sit inside `<folder>/...`
            $paths = array_keys($rawEntries);
            $firstSlash = strpos($paths[0], '/');
            if ($firstSlash !== false) {
                $candidatePrefix = substr($paths[0], 0, $firstSlash + 1);
                $allSharePrefix = true;
                foreach ($paths as $p) {
                    if (!str_starts_with($p, $candidatePrefix) || strlen($p) <= strlen($candidatePrefix)) {
                        $allSharePrefix = false;
                        break;
                    }
                }
                if ($allSharePrefix) {
                    $unwrapped = [];
                    foreach ($rawEntries as $p => $c) {
                        $unwrapped[substr($p, strlen($candidatePrefix))] = $c;
                    }
                    $rawEntries = $unwrapped;
                }
            }

            $manifest = [];
            $harnessOverride = null;
            $instructionsText = null;
            $fallbackSkillPack = null;
            $skillFiles = [];
            $refFiles = [];

            ksort($rawEntries, SORT_NATURAL | SORT_FLAG_CASE);

            foreach ($rawEntries as $relPath => $body) {
                $lower = strtolower($relPath);
                if ($lower === 'manifest.json' || $lower === 'skillset.json') {
                    $dec = json_decode($body, true);
                    if (!is_array($dec)) {
                        throw new \InvalidArgumentException("Invalid JSON in {$relPath}.");
                    }
                    $manifest = array_merge($manifest, $dec);
                    continue;
                }
                if ($lower === 'harness.json') {
                    $dec = json_decode($body, true);
                    if (!is_array($dec)) {
                        throw new \InvalidArgumentException("Invalid JSON in {$relPath}.");
                    }
                    $harnessOverride = isset($dec['harness']) && is_array($dec['harness']) ? $dec['harness'] : $dec;
                    continue;
                }
                if ($lower === 'instructions.md' || $lower === 'prompt.md') {
                    $instructionsText = trim($body);
                    continue;
                }
                if ($lower === 'skill.md') {
                    $fallbackSkillPack = ccrm_marveen_parse_skill_import($body);
                    continue;
                }
                if (str_starts_with($lower, 'skills/') && !str_contains(substr($relPath, 7), '/')) {
                    $base = basename($relPath);
                    $slug = preg_replace('/\.[^.]+$/', '', $base) ?: $base;
                    $title = ucwords(str_replace(['-', '_'], ' ', preg_replace('/^\d+[-_]?/', '', $slug) ?: $slug));
                    if (preg_match('/^#\s+(.+)$/m', $body, $hm)) {
                        $title = trim($hm[1]);
                    }
                    $skillFiles[] = [
                        'id' => $slug,
                        'title' => $title ?: $slug,
                        'content' => trim($body),
                    ];
                    continue;
                }
                if (str_starts_with($lower, 'references/') && !str_contains(substr($relPath, 11), '/')) {
                    $refFiles[] = [
                        'name' => basename($relPath),
                        'content' => trim($body),
                    ];
                    continue;
                }
            }

            if ($fallbackSkillPack !== null && empty($manifest)) {
                $manifest = $fallbackSkillPack;
            }
            if ($instructionsText !== null) {
                $manifest['instructions'] = $instructionsText;
            } elseif (!isset($manifest['instructions']) && $fallbackSkillPack !== null) {
                $manifest['instructions'] = $fallbackSkillPack['instructions'] ?? ($fallbackSkillPack['skillMd'] ?? '');
            }
            if ($harnessOverride !== null) {
                $baseHarness = is_array($manifest['harness'] ?? null) ? $manifest['harness'] : [];
                $manifest['harness'] = array_merge($baseHarness, $harnessOverride);
            }
            if (!empty($skillFiles)) {
                $manifest['skills'] = $skillFiles;
            }
            if (!empty($refFiles)) {
                $manifest['references'] = $refFiles;
            }

            if (empty($manifest['id']) && empty($manifest['name']) && empty($manifest['instructions']) && empty($manifest['skills'])) {
                throw new \InvalidArgumentException(
                    'Skillset ZIP must contain at least one of manifest.json, skillset.json, INSTRUCTIONS.md, skills/*.md, or SKILL.md.'
                );
            }

            return ccrm_marveen_normalize_skill_pack($manifest);
        } finally {
            @unlink($tmpFile);
        }
    }
}

if (!function_exists('ccrm_marveen_export_skillset_zip')) {
    /**
     * Exports a normalized Skillset Pack into a portable `.zip` binary archive.
     */
    function ccrm_marveen_export_skillset_zip(array $rawPack): string {
        if (!class_exists('ZipArchive')) {
            throw new \RuntimeException('PHP ZipArchive extension is required to export .zip Skillset bundles.');
        }
        $pack = ccrm_marveen_normalize_skill_pack($rawPack);
        $tmpFile = tempnam(sys_get_temp_dir(), 'ccrm_skexp_');
        if ($tmpFile === false) {
            throw new \RuntimeException('Unable to create temporary ZIP file.');
        }
        // ZipArchive::OVERWRITE on an empty 0-byte tempnam file can warn on some libzip builds; unlink before CREATE
        @unlink($tmpFile);

        try {
            $za = new \ZipArchive();
            if ($za->open($tmpFile, \ZipArchive::CREATE | \ZipArchive::OVERWRITE) !== true) {
                throw new \RuntimeException('Failed to initialize ZIP archive for export.');
            }

            $manifest = [
                'format' => 'koperniq-skillset/v1',
                'id' => $pack['id'],
                'name' => $pack['name'],
                'version' => $pack['version'],
                'description' => $pack['description'],
                'updatedAt' => $pack['updatedAt'],
            ];
            $za->addFromString(
                'manifest.json',
                json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n"
            );
            $za->addFromString(
                'HARNESS.json',
                json_encode($pack['harness'], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n"
            );

            $instr = trim((string)($pack['instructions'] ?? ''));
            if ($instr === '' && empty($pack['skills'])) {
                $instr = trim((string)($pack['skillMd'] ?? ''));
            }
            $za->addFromString('INSTRUCTIONS.md', $instr . "\n");

            foreach (($pack['skills'] ?? []) as $idx => $sk) {
                $skId = preg_replace('/[^a-zA-Z0-9_-]/', '-', (string)($sk['id'] ?? ('skill-' . ($idx + 1)))) ?: ('skill-' . ($idx + 1));
                $skContent = trim((string)($sk['content'] ?? ''));
                $za->addFromString('skills/' . $skId . '.md', $skContent . "\n");
            }

            foreach (($pack['references'] ?? []) as $idx => $rf) {
                $rawName = basename((string)($rf['name'] ?? ('reference-' . ($idx + 1) . '.md')));
                $safeName = preg_replace('/[^a-zA-Z0-9._-]/', '-', $rawName) ?: ('reference-' . ($idx + 1) . '.md');
                if (!preg_match('/\.(md|txt|json|yaml|yml|csv)$/i', $safeName)) {
                    $safeName .= '.md';
                }
                $za->addFromString('references/' . $safeName, trim((string)($rf['content'] ?? '')) . "\n");
            }

            $za->close();
            $bytes = @file_get_contents($tmpFile);
            if (!is_string($bytes) || $bytes === '') {
                throw new \RuntimeException('Failed to read exported Skillset ZIP bytes.');
            }
            return $bytes;
        } finally {
            @unlink($tmpFile);
        }
    }
}

if (!function_exists('ccrm_marveen_parse_skillset_upload')) {
    /**
     * Unified entry point for `.zip`, `.json`, or `SKILL.md` uploads.
     */
    function ccrm_marveen_parse_skillset_upload(string $rawBytes, string $fileName = ''): array {
        $ext = strtolower(pathinfo($fileName, PATHINFO_EXTENSION));
        if ($ext === 'zip' || str_starts_with($rawBytes, "PK\x03\x04") || str_starts_with($rawBytes, "PK\x05\x06")) {
            $parsed = ccrm_marveen_parse_skillset_zip($rawBytes);
            if (
                ($parsed['id'] === 'custom-skill' || str_starts_with($parsed['id'], 'skill-')) &&
                $fileName !== ''
            ) {
                $stem = strtolower(trim((string)pathinfo($fileName, PATHINFO_FILENAME)));
                $cleanStem = trim(preg_replace('/[^a-z0-9_-]+/', '-', $stem) ?? '', '-_');
                if ($cleanStem !== '') {
                    $parsed['id'] = $cleanStem;
                    if ($parsed['name'] === 'custom-skill') {
                        $parsed['name'] = ucwords(str_replace(['-', '_'], ' ', $cleanStem));
                    }
                    $parsed = ccrm_marveen_normalize_skill_pack($parsed);
                }
            }
            return $parsed;
        }
        return ccrm_marveen_parse_skill_import($rawBytes);
    }
}
