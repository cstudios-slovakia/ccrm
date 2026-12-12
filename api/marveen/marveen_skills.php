<?php
/**
 * Universal Marveen Skill Pack Registry.
 *
 * Stores portable, client-agnostic or workspace-configured Skill Packs in
 * `system_settings` (`MARVEEN_SKILL_PACKS`) and mirrors them to
 * `uploads/.marveen/skills/<id>/` (`manifest.json` + `SKILL.md`).
 *
 * Koperniq core ships only generic, brand-free starter templates; specific
 * businesses import or edit their own Skill Packs per instance.
 */

if (!function_exists('ccrm_marveen_skills_settings_key')) {
    function ccrm_marveen_skills_settings_key(): string {
        return 'MARVEEN_SKILL_PACKS';
    }
}

if (!function_exists('ccrm_marveen_valid_capabilities')) {
    function ccrm_marveen_valid_capabilities(): array {
        return ['reply', 'caller_agency_worker', 'caller_lead', 'caller_task', 'caller_ticket'];
    }
}

if (!function_exists('ccrm_marveen_valid_chat_modes')) {
    function ccrm_marveen_valid_chat_modes(): array {
        return ['active', 'sentry', 'off'];
    }
}

if (!function_exists('ccrm_marveen_normalize_skill_pack')) {
    function ccrm_marveen_normalize_skill_pack(array $raw): array {
        $rawId = strtolower(trim((string)($raw['id'] ?? ($raw['name'] ?? 'custom-skill'))));
        $id = preg_replace('/[^a-z0-9_-]+/', '-', $rawId) ?? '';
        $id = trim($id, '-_');
        if ($id === '') {
            $id = 'skill-' . substr(bin2hex(random_bytes(4)), 0, 8);
        }

        $hIn = is_array($raw['harness'] ?? null) ? $raw['harness'] : [];
        $mode = strtolower(trim((string)($hIn['mode'] ?? 'caller_isolated')));
        if (!in_array($mode, ['caller_isolated', 'full_crm'], true)) {
            $mode = 'caller_isolated';
        }

        $directMode = strtolower(trim((string)($hIn['defaultDirectMode'] ?? 'active')));
        if (!in_array($directMode, ccrm_marveen_valid_chat_modes(), true)) {
            $directMode = 'active';
        }

        $groupMode = strtolower(trim((string)($hIn['defaultGroupMode'] ?? 'sentry')));
        if (!in_array($groupMode, ccrm_marveen_valid_chat_modes(), true)) {
            $groupMode = 'sentry';
        }

        $validCaps = ccrm_marveen_valid_capabilities();
        $capsIn = is_array($hIn['capabilities'] ?? null) ? $hIn['capabilities'] : ['reply', 'caller_lead', 'caller_task'];
        $caps = [];
        foreach ($capsIn as $c) {
            $cs = strtolower(trim((string)$c));
            if (in_array($cs, $validCaps, true) && !in_array($cs, $caps, true)) {
                $caps[] = $cs;
            }
        }

        $zeroChannelsIn = is_array($hIn['zeroPiiOutChannels'] ?? null) ? $hIn['zeroPiiOutChannels'] : [];
        $zeroChannels = [];
        foreach ($zeroChannelsIn as $zc) {
            $zcs = strtolower(trim((string)$zc));
            if ($zcs !== '' && !in_array($zcs, $zeroChannels, true)) {
                $zeroChannels[] = $zcs;
            }
        }

        $autoVault = strtolower(trim((string)($hIn['autoVaultAttachments'] ?? 'none')));
        if (!in_array($autoVault, ['agency_worker', 'none'], true)) {
            $autoVault = 'none';
        }

        $catsIn = is_array($hIn['allowedTaskCategories'] ?? null) ? $hIn['allowedTaskCategories'] : [];
        $cats = [];
        foreach ($catsIn as $cat) {
            $cs = strtolower(trim((string)$cat));
            $cs = preg_replace('/[^a-z0-9_-]+/', '_', $cs) ?? '';
            $cs = trim($cs, '_-');
            if ($cs !== '' && !in_array($cs, $cats, true)) {
                $cats[] = $cs;
            }
        }

        $dedupeHours = max(1, min(72, (int)($hIn['taskDedupeHours'] ?? 6)));

        return [
            'id' => $id,
            'name' => trim((string)($raw['name'] ?? $id)) ?: $id,
            'description' => trim((string)($raw['description'] ?? '')),
            'version' => trim((string)($raw['version'] ?? '1.0.0')) ?: '1.0.0',
            'harness' => [
                'mode' => $mode,
                'defaultDirectMode' => $directMode,
                'defaultGroupMode' => $groupMode,
                'capabilities' => $caps,
                'zeroPiiOutChannels' => $zeroChannels,
                'autoVaultAttachments' => $autoVault,
                'autoSentryOnEscalation' => array_key_exists('autoSentryOnEscalation', $hIn) ? (bool)$hIn['autoSentryOnEscalation'] : true,
                'autoSentryOnHumanReply' => array_key_exists('autoSentryOnHumanReply', $hIn) ? (bool)$hIn['autoSentryOnHumanReply'] : true,
                'taskDedupeHours' => $dedupeHours,
                'allowedTaskCategories' => $cats,
            ],
            'skillMd' => trim((string)($raw['skillMd'] ?? '')),
            'updatedAt' => trim((string)($raw['updatedAt'] ?? gmdate('c'))),
        ];
    }
}

if (!function_exists('ccrm_marveen_skill_starter_templates')) {
    /**
     * Brand-free starter templates shown in the UI when creating a new Skill Pack.
     */
    function ccrm_marveen_skill_starter_templates(): array {
        return [
            ccrm_marveen_normalize_skill_pack([
                'id' => 'generic-workforce-agency',
                'name' => 'Workforce Recruitment & Emergency Watchdog (Template)',
                'description' => 'Generic candidate intake into Agency Workers, FAQ answers, private attachment vaulting, and emergency task escalation.',
                'version' => '1.0.0',
                'harness' => [
                    'mode' => 'caller_isolated',
                    'defaultDirectMode' => 'active',
                    'defaultGroupMode' => 'sentry',
                    'capabilities' => ['reply', 'caller_agency_worker', 'caller_lead', 'caller_task'],
                    'zeroPiiOutChannels' => ['messenger'],
                    'autoVaultAttachments' => 'agency_worker',
                    'autoSentryOnEscalation' => true,
                    'autoSentryOnHumanReply' => true,
                    'taskDedupeHours' => 6,
                    'allowedTaskCategories' => ['medical_emergency', 'legal_police_trc', 'attendance_accommodation_pay', 'b2b_or_employer'],
                ],
                'skillMd' => <<<'MD'
# Workforce Recruitment & Operations Assistant

## Scope & Privacy
- Only discuss the current caller's own inquiry.
- Never share or claim access to other applicants, clients, or internal financial rates.
- On zero-PII channels (e.g., Facebook Messenger), collect applicant fields write-only and never repeat or disclose personal information in replies.

## Candidate Intake
- Confirm eligibility criteria defined by your workspace, collect required profile details incrementally, and save via `upsert_caller_agency_worker`.
- For B2B partners or employer requests, save contact details via `upsert_caller_lead` and create a task via `create_caller_task`.

## Emergency & Problem Escalation
- When a worker or candidate reports a medical emergency, legal/permit problem, shift/accommodation/pay issue, create a task via `create_caller_task` with a clear summary and verbatim quote.
- In Sentry mode (`sentry`), never send a chat reply; only create a task when an actual problem or emergency is detected.
MD
            ]),
            ccrm_marveen_normalize_skill_pack([
                'id' => 'generic-customer-intake',
                'name' => 'Lead Qualification & Customer Intake (Template)',
                'description' => 'Qualify inbound leads, answer product/service FAQs, save caller details into CRM Leads, and escalate urgent requests.',
                'version' => '1.0.0',
                'harness' => [
                    'mode' => 'caller_isolated',
                    'defaultDirectMode' => 'active',
                    'defaultGroupMode' => 'off',
                    'capabilities' => ['reply', 'caller_lead', 'caller_task'],
                    'zeroPiiOutChannels' => ['messenger'],
                    'autoVaultAttachments' => 'none',
                    'autoSentryOnEscalation' => true,
                    'autoSentryOnHumanReply' => true,
                    'taskDedupeHours' => 6,
                    'allowedTaskCategories' => ['sales_callback', 'urgent_issue', 'billing_question'],
                ],
                'skillMd' => <<<'MD'
# Lead Qualification & Customer Intake

- Answer inbound questions clearly in the caller's language.
- Collect name, company, email, phone, and inquiry summary using `upsert_caller_lead`.
- When human follow-up or urgent assistance is needed, call `create_caller_task`.
MD
            ]),
            ccrm_marveen_normalize_skill_pack([
                'id' => 'generic-support-sentry',
                'name' => 'Silent Group & Support Watchdog (Template)',
                'description' => 'Monitor group chats or support channels silently and create CRM Tasks or Tickets when incidents occur.',
                'version' => '1.0.0',
                'harness' => [
                    'mode' => 'caller_isolated',
                    'defaultDirectMode' => 'sentry',
                    'defaultGroupMode' => 'sentry',
                    'capabilities' => ['caller_task', 'caller_ticket'],
                    'zeroPiiOutChannels' => ['messenger'],
                    'autoVaultAttachments' => 'none',
                    'autoSentryOnEscalation' => false,
                    'autoSentryOnHumanReply' => true,
                    'taskDedupeHours' => 6,
                    'allowedTaskCategories' => ['incident', 'delay', 'complaint'],
                ],
                'skillMd' => <<<'MD'
# Silent Support Watchdog

- Monitor incoming messages for genuine operational incidents, delays, or complaints.
- Ignore casual banter, greetings, or routine status acknowledgements.
- When a real problem is detected, call `create_caller_task` (or `create_caller_ticket`) with a concise summary.
MD
            ]),
        ];
    }
}

if (!function_exists('ccrm_marveen_write_skill_mirror')) {
    function ccrm_marveen_write_skill_mirror(array $pack): void {
        if (!function_exists('ccrm_marveen_storage_root')) {
            return;
        }
        $safeId = preg_replace('/[^a-z0-9_-]/', '-', strtolower((string)($pack['id'] ?? 'skill')));
        $dir = ccrm_marveen_storage_root() . '/skills/' . $safeId;
        if (!is_dir($dir)) {
            @mkdir($dir, 0700, true);
        }
        $manifest = [
            'id' => $pack['id'],
            'name' => $pack['name'],
            'description' => $pack['description'],
            'version' => $pack['version'],
            'harness' => $pack['harness'],
            'updatedAt' => $pack['updatedAt'],
        ];
        @file_put_contents($dir . '/manifest.json', json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n");
        @chmod($dir . '/manifest.json', 0600);
        @file_put_contents($dir . '/SKILL.md', (string)($pack['skillMd'] ?? '') . "\n");
        @chmod($dir . '/SKILL.md', 0600);
    }
}

if (!function_exists('ccrm_marveen_read_skills_raw')) {
    function ccrm_marveen_read_skills_raw(PDO $pdo): array {
        try {
            $stmt = $pdo->prepare("SELECT `value` FROM `system_settings` WHERE `key` = ? LIMIT 1");
            $stmt->execute([ccrm_marveen_skills_settings_key()]);
            $val = $stmt->fetchColumn();
            if (is_string($val) && $val !== '') {
                $decoded = json_decode($val, true);
                if (is_array($decoded)) {
                    return array_values(array_map('ccrm_marveen_normalize_skill_pack', $decoded));
                }
            }
        } catch (\Throwable $e) {
            // Non-fatal if system_settings is not yet initialized
        }
        return [];
    }
}

if (!function_exists('ccrm_marveen_persist_skills_raw')) {
    function ccrm_marveen_persist_skills_raw(PDO $pdo, array $skills): void {
        $key = ccrm_marveen_skills_settings_key();
        $json = json_encode(array_values($skills), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $driver = strtolower((string)$pdo->getAttribute(PDO::ATTR_DRIVER_NAME));
        if ($driver === 'sqlite') {
            $chk = $pdo->prepare("SELECT COUNT(*) FROM `system_settings` WHERE `key` = ?");
            $chk->execute([$key]);
            if ((int)$chk->fetchColumn() > 0) {
                $upd = $pdo->prepare("UPDATE `system_settings` SET `value` = ? WHERE `key` = ?");
                $upd->execute([$json, $key]);
            } else {
                $ins = $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES (?, ?)");
                $ins->execute([$key, $json]);
            }
            return;
        }
        $stmt = $pdo->prepare(
            "INSERT INTO `system_settings` (`key`, `value`) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)"
        );
        $stmt->execute([$key, $json]);
    }
}

if (!function_exists('ccrm_marveen_list_skills')) {
    function ccrm_marveen_list_skills(PDO $pdo): array {
        return ccrm_marveen_read_skills_raw($pdo);
    }
}

if (!function_exists('ccrm_marveen_get_skill')) {
    function ccrm_marveen_get_skill(PDO $pdo, string $skillId): ?array {
        $needle = strtolower(trim($skillId));
        if ($needle === '') {
            return null;
        }
        foreach (ccrm_marveen_read_skills_raw($pdo) as $pack) {
            if (strtolower((string)$pack['id']) === $needle) {
                return $pack;
            }
        }
        return null;
    }
}

if (!function_exists('ccrm_marveen_save_skill')) {
    function ccrm_marveen_save_skill(PDO $pdo, array $input): array {
        $input['updatedAt'] = gmdate('c');
        $pack = ccrm_marveen_normalize_skill_pack($input);
        $skills = ccrm_marveen_read_skills_raw($pdo);
        $replaced = false;
        foreach ($skills as &$existing) {
            if (($existing['id'] ?? '') === $pack['id']) {
                $existing = $pack;
                $replaced = true;
                break;
            }
        }
        unset($existing);
        if (!$replaced) {
            $skills[] = $pack;
        }
        ccrm_marveen_persist_skills_raw($pdo, $skills);
        ccrm_marveen_write_skill_mirror($pack);
        return $pack;
    }
}

if (!function_exists('ccrm_marveen_delete_skill')) {
    function ccrm_marveen_delete_skill(PDO $pdo, string $skillId): bool {
        $needle = strtolower(trim($skillId));
        if ($needle === '') {
            return false;
        }
        $skills = ccrm_marveen_read_skills_raw($pdo);
        $filtered = array_values(array_filter(
            $skills,
            static fn(array $p): bool => strtolower((string)($p['id'] ?? '')) !== $needle
        ));
        if (count($filtered) === count($skills)) {
            return false;
        }
        ccrm_marveen_persist_skills_raw($pdo, $filtered);
        if (function_exists('ccrm_marveen_storage_root')) {
            $safeId = preg_replace('/[^a-z0-9_-]/', '-', $needle);
            $dir = ccrm_marveen_storage_root() . '/skills/' . $safeId;
            if (is_dir($dir)) {
                @unlink($dir . '/manifest.json');
                @unlink($dir . '/SKILL.md');
                @rmdir($dir);
            }
        }
        return true;
    }
}

if (!function_exists('ccrm_marveen_parse_skill_import')) {
    /**
     * Parses either a JSON Skill Pack payload or a SKILL.md document with
     * JSON/YAML frontmatter (`--- ... ---`).
     */
    function ccrm_marveen_parse_skill_import(string $rawText): array {
        $trimmed = ltrim($rawText);
        if ($trimmed === '') {
            throw new \InvalidArgumentException('Skill import content is empty.');
        }

        if (str_starts_with($trimmed, '{')) {
            $decoded = json_decode($trimmed, true);
            if (!is_array($decoded)) {
                throw new \InvalidArgumentException('Invalid JSON Skill Pack.');
            }
            return ccrm_marveen_normalize_skill_pack($decoded);
        }

        $meta = [];
        $body = $trimmed;
        if (preg_match('/^---\s*\R(.*?)\R---\s*\R?(.*)$/s', $trimmed, $m)) {
            $fm = trim($m[1]);
            $body = trim($m[2]);
            if (str_starts_with($fm, '{')) {
                $fmJson = json_decode($fm, true);
                if (is_array($fmJson)) {
                    $meta = $fmJson;
                }
            } else {
                // Lightweight YAML frontmatter parser supporting nested `harness:` keys & inline JSON/lists
                $section = null;
                $listKey = null;
                foreach (preg_split('/\R/', $fm) as $line) {
                    $rawLine = (string)$line;
                    if (trim($rawLine) === '' || str_starts_with(trim($rawLine), '#')) {
                        continue;
                    }
                    if ($section === 'harness' && $listKey !== null && preg_match('/^\s{2,}-\s+(.+)$/', $rawLine, $lm)) {
                        $meta['harness'][$listKey][] = trim($lm[1], " \t\"'");
                        continue;
                    }
                    if (!str_starts_with($rawLine, ' ') && preg_match('/^([a-zA-Z0-9_]+)\s*:\s*(.*)$/', $rawLine, $km)) {
                        $k = $km[1];
                        $v = trim($km[2]);
                        $listKey = null;
                        if ($k === 'harness' && $v === '') {
                            $section = 'harness';
                            $meta['harness'] = $meta['harness'] ?? [];
                        } else {
                            $section = null;
                            $meta[$k] = ccrm_marveen_parse_fm_scalar($v);
                        }
                        continue;
                    }
                    if ($section === 'harness' && preg_match('/^\s{2,}([a-zA-Z0-9_]+)\s*:\s*(.*)$/', $rawLine, $hm)) {
                        $hk = $hm[1];
                        $hv = trim($hm[2]);
                        if ($hv === '') {
                            $meta['harness'][$hk] = [];
                            $listKey = $hk;
                        } else {
                            $listKey = null;
                            $meta['harness'][$hk] = ccrm_marveen_parse_fm_scalar($hv);
                        }
                    }
                }
            }
        }

        if (empty($meta['name']) && preg_match('/^#\s+(.+)$/m', $body, $h1)) {
            $meta['name'] = trim($h1[1]);
        }
        $meta['skillMd'] = $body;
        return ccrm_marveen_normalize_skill_pack($meta);
    }
}

if (!function_exists('ccrm_marveen_parse_fm_scalar')) {
    function ccrm_marveen_parse_fm_scalar(string $v) {
        if ($v === 'true') return true;
        if ($v === 'false') return false;
        if (is_numeric($v)) return str_contains($v, '.') ? (float)$v : (int)$v;
        if (str_starts_with($v, '[') && str_ends_with($v, ']')) {
            $json = json_decode($v, true);
            if (is_array($json)) return $json;
            $inner = trim(substr($v, 1, -1));
            if ($inner === '') return [];
            return array_values(array_map(static fn($x) => trim($x, " \t\"'"), explode(',', $inner)));
        }
        return trim($v, " \t\"'");
    }
}
