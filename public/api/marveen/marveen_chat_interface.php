<?php
/**
 * Chat Interface Connector Runtime (`chat_interface`).
 *
 * Provides persistent multi-thread conversations (both internal CRM `+ Test Chat`
 * simulator threads and unauthenticated public visitor links), validated attachment
 * storage with harness auto-vaulting, and direct integration with an optional linked
 * AI Agent connector in Active, Sentry, or Off mode.
 */

if (!function_exists('ccrm_marveen_chat_interface_dir')) {
    function ccrm_marveen_chat_interface_dir(string $connectorId): string {
        $safeId = preg_replace('/[^a-zA-Z0-9_-]/', '', $connectorId) ?: 'default';
        $dir = ccrm_marveen_storage_root() . '/chat_interfaces/' . $safeId;
        if (!is_dir($dir)) {
            @mkdir($dir, 0700, true);
        }
        $mediaDir = $dir . '/media';
        if (!is_dir($mediaDir)) {
            @mkdir($mediaDir, 0700, true);
        }
        $htaccess = $dir . '/.htaccess';
        if (!file_exists($htaccess)) {
            @file_put_contents($htaccess, "Order deny,allow\nDeny from all\n");
        }
        return $dir;
    }
}

if (!function_exists('ccrm_marveen_chat_interface_store_read')) {
    function ccrm_marveen_chat_interface_store_read(string $connectorId): array {
        $dir = ccrm_marveen_chat_interface_dir($connectorId);
        $file = $dir . '/threads.json';
        if (!is_file($file)) {
            return ['threads' => [], 'messages' => []];
        }
        $raw = @file_get_contents($file);
        $decoded = is_string($raw) ? json_decode($raw, true) : null;
        if (!is_array($decoded)) {
            return ['threads' => [], 'messages' => []];
        }
        return [
            'threads' => is_array($decoded['threads'] ?? null) ? $decoded['threads'] : [],
            'messages' => is_array($decoded['messages'] ?? null) ? $decoded['messages'] : [],
        ];
    }
}

if (!function_exists('ccrm_marveen_chat_interface_store_update')) {
    function ccrm_marveen_chat_interface_store_update(string $connectorId, callable $mutator): array {
        $dir = ccrm_marveen_chat_interface_dir($connectorId);
        $file = $dir . '/threads.json';
        $fp = @fopen($file, 'c+');
        if ($fp === false) {
            throw new \RuntimeException('Failed to open chat interface store.');
        }
        try {
            if (!flock($fp, LOCK_EX)) {
                throw new \RuntimeException('Failed to lock chat interface store.');
            }
            $raw = stream_get_contents($fp);
            $decoded = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
            $store = is_array($decoded)
                ? [
                    'threads' => is_array($decoded['threads'] ?? null) ? $decoded['threads'] : [],
                    'messages' => is_array($decoded['messages'] ?? null) ? $decoded['messages'] : [],
                ]
                : ['threads' => [], 'messages' => []];

            $res = $mutator($store);

            ftruncate($fp, 0);
            rewind($fp);
            fwrite($fp, json_encode($store, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT));
            fflush($fp);
            flock($fp, LOCK_UN);
            return ['store' => $store, 'result' => $res];
        } finally {
            @fclose($fp);
        }
    }
}

if (!function_exists('ccrm_marveen_chat_interface_public_url')) {
    function ccrm_marveen_chat_interface_public_url(string $token): string {
        $tok = trim($token);
        if ($tok === '') {
            return '';
        }
        $host = trim((string)($_SERVER['HTTP_HOST'] ?? ''));
        if ($host === '') {
            return '/chat.html?token=' . rawurlencode($tok);
        }
        $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
        return $scheme . '://' . $host . '/chat.html?token=' . rawurlencode($tok);
    }
}

if (!function_exists('ccrm_marveen_chat_interface_resolve_agent')) {
    function ccrm_marveen_chat_interface_resolve_agent(PDO $pdo, array $chatConnector): ?array {
        $settings = is_array($chatConnector['settings'] ?? null) ? $chatConnector['settings'] : [];
        $linkedId = trim((string)($settings['linkedAgentId'] ?? ''));
        if ($linkedId === '') {
            return null;
        }
        $st = $pdo->prepare("SELECT * FROM `company_mailboxes` WHERE `id` = ? LIMIT 1");
        $st->execute([$linkedId]);
        $row = $st->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            return null;
        }
        $agentSettings = function_exists('ccrm_decrypt_email_settings')
            ? ccrm_decrypt_email_settings(json_decode((string)($row['settings_json'] ?? '{}'), true) ?: [])
            : (json_decode((string)($row['settings_json'] ?? '{}'), true) ?: []);
        $row['settings'] = $agentSettings;
        $agentType = strtolower(trim((string)($agentSettings['connectorType'] ?? '')));
        if (!ccrm_marveen_is_agent_connector_type($agentType)) {
            return null;
        }

        $subId = trim((string)($settings['linkedSubagentId'] ?? ''));
        $subName = '';
        $model = trim((string)($agentSettings['agentModel'] ?? ''));
        if ($subId !== '' && $subId !== 'main' && function_exists('ccrm_marveen_list_subagents')) {
            foreach (ccrm_marveen_list_subagents($pdo, $row) as $sub) {
                if (($sub['id'] ?? '') === $subId) {
                    $subName = (string)($sub['name'] ?? $subId);
                    if (!empty($sub['agentModel'])) {
                        $model = trim((string)$sub['agentModel']);
                    }
                    break;
                }
            }
        }
        if ($subName === '') {
            $subId = '';
        }

        $skill = function_exists('ccrm_marveen_resolve_agent_skill')
            ? ccrm_marveen_resolve_agent_skill($pdo, $row, $subId !== '' ? $subId : null)
            : null;

        $hasCred = trim((string)($agentSettings['apiKey'] ?? '')) !== ''
            || trim((string)($agentSettings['subscriptionToken'] ?? '')) !== '';
        if (!$hasCred && function_exists('ccrm_marveen_resolve_provider_api_key')) {
            $hasCred = ccrm_marveen_resolve_provider_api_key($pdo, $linkedId, $agentType, $agentSettings) !== '';
        }

        return [
            'connector' => $row,
            'summary' => [
                'id' => (string)$row['id'],
                'name' => (string)($row['name'] ?? $linkedId),
                'connectorType' => $agentType,
                'model' => $model,
                'subagentId' => $subId,
                'subagentName' => $subName,
                'skillName' => is_array($skill) ? (string)($skill['name'] ?? '') : '',
                'skillVersion' => is_array($skill) ? (string)($skill['version'] ?? '') : '',
                'ready' => !empty($row['is_active']) && $hasCred,
            ],
        ];
    }
}

if (!function_exists('ccrm_marveen_chat_interface_find_by_public_token')) {
    function ccrm_marveen_chat_interface_find_by_public_token(PDO $pdo, string $token): ?array {
        $tok = trim($token);
        if ($tok === '' || strlen($tok) < 12) {
            return null;
        }
        $rows = $pdo->query("SELECT * FROM `company_mailboxes` WHERE `is_active` = 1")->fetchAll(PDO::FETCH_ASSOC);
        foreach ($rows as $row) {
            $settings = function_exists('ccrm_decrypt_email_settings')
                ? ccrm_decrypt_email_settings(json_decode((string)($row['settings_json'] ?? '{}'), true) ?: [])
                : (json_decode((string)($row['settings_json'] ?? '{}'), true) ?: []);
            $cType = strtolower(trim((string)($settings['connectorType'] ?? '')));
            if ($cType !== 'chat_interface') {
                continue;
            }
            $enabled = !array_key_exists('chatPublicEnabled', $settings) || !empty($settings['chatPublicEnabled']);
            if (!$enabled) {
                continue;
            }
            $storedTok = trim((string)($settings['chatPublicToken'] ?? ''));
            if ($storedTok !== '' && hash_equals($storedTok, $tok)) {
                $row['settings'] = $settings;
                return $row;
            }
        }
        return null;
    }
}

if (!function_exists('ccrm_marveen_chat_interface_sanitize_thread_for_crm')) {
    function ccrm_marveen_chat_interface_sanitize_thread_for_crm(PDO $pdo, array $connector, array $t, array $msgs): array {
        unset($t['sessionToken']);
        $lastMsg = !empty($msgs) ? end($msgs) : null;
        $t['messageCount'] = count($msgs);
        $t['lastMessageText'] = is_array($lastMsg)
            ? mb_substr((string)($lastMsg['text'] ?: (!empty($lastMsg['attachments']) ? '📎 Attachment' : '')), 0, 120, 'UTF-8')
            : '';
        $t['lastMessageTs'] = is_array($lastMsg) && !empty($lastMsg['createdAt'])
            ? (int)strtotime((string)$lastMsg['createdAt'])
            : (int)($t['lastMessageTs'] ?? 0);
        if (function_exists('ccrm_marveen_harness_get_binding') && !empty($t['chatId'])) {
            $b = ccrm_marveen_harness_get_binding($pdo, (string)$connector['id'], (string)$t['chatId']);
            $t['boundEntityId'] = $b['entity_id'] ?? null;
        }
        return $t;
    }
}

if (!function_exists('ccrm_marveen_chat_interface_format_messages_url')) {
    function ccrm_marveen_chat_interface_format_messages_url(array $msgs, string $connectorId, ?string $publicToken = null, string $threadId = '', string $sessionToken = ''): array {
        foreach ($msgs as &$m) {
            if (!empty($m['attachments']) && is_array($m['attachments'])) {
                foreach ($m['attachments'] as &$att) {
                    $file = (string)($att['storageName'] ?? '');
                    if ($file === '') {
                        continue;
                    }
                    if ($publicToken !== null) {
                        $att['url'] = '/api/chat_interface_public.php?action=media'
                            . '&token=' . rawurlencode($publicToken)
                            . '&threadId=' . rawurlencode($threadId)
                            . '&sessionToken=' . rawurlencode($sessionToken)
                            . '&file=' . rawurlencode($file);
                    } else {
                        $att['url'] = '/api/company_mailboxes.php?action=chat_interface_media'
                            . '&id=' . rawurlencode($connectorId)
                            . '&file=' . rawurlencode($file);
                    }
                }
                unset($att);
            }
        }
        unset($m);
        return $msgs;
    }
}

if (!function_exists('ccrm_marveen_chat_interface_get_state')) {
    function ccrm_marveen_chat_interface_get_state(PDO $pdo, array $chatConnector): array {
        $connId = (string)$chatConnector['id'];
        $settings = is_array($chatConnector['settings'] ?? null) ? $chatConnector['settings'] : [];
        $resolved = ccrm_marveen_chat_interface_resolve_agent($pdo, $chatConnector);
        $hasAgent = $resolved !== null;
        $defaultMode = (string)($settings['chatDefaultMode'] ?? ($hasAgent ? 'active' : 'off'));
        if (!$hasAgent) {
            $defaultMode = 'off';
        } elseif (!in_array($defaultMode, ['active', 'sentry', 'off'], true)) {
            $defaultMode = 'active';
        }
        $defaultProfile = (string)($settings['chatDefaultProfile'] ?? 'whatsapp');
        if (!in_array($defaultProfile, ['whatsapp', 'messenger', 'whatsapp_group_sentry', 'admin_full_crm'], true)) {
            $defaultProfile = 'whatsapp';
        }
        $publicEnabled = !array_key_exists('chatPublicEnabled', $settings) || !empty($settings['chatPublicEnabled']);
        $publicToken = trim((string)($settings['chatPublicToken'] ?? ''));

        $store = ccrm_marveen_chat_interface_store_read($connId);
        $rawThreads = $store['threads'];
        $rawMsgs = $store['messages'];

        $threads = [];
        $messages = [];
        foreach ($rawThreads as $tid => $t) {
            if (!is_array($t)) {
                continue;
            }
            $tMsgs = is_array($rawMsgs[$tid] ?? null) ? array_values($rawMsgs[$tid]) : [];
            $messages[$tid] = ccrm_marveen_chat_interface_format_messages_url($tMsgs, $connId);
            $threads[] = ccrm_marveen_chat_interface_sanitize_thread_for_crm($pdo, $chatConnector, $t, $tMsgs);
        }
        usort($threads, static fn($a, $b) => ((int)($b['lastMessageTs'] ?? 0)) <=> ((int)($a['lastMessageTs'] ?? 0)));

        return [
            'connectorId' => $connId,
            'publicEnabled' => $publicEnabled,
            'publicToken' => $publicToken,
            'publicUrl' => $publicEnabled ? ccrm_marveen_chat_interface_public_url($publicToken) : '',
            'defaultMode' => $defaultMode,
            'defaultProfile' => $defaultProfile,
            'welcomeMessage' => trim((string)($settings['chatWelcomeMessage'] ?? '')),
            'linkedAgent' => $resolved ? $resolved['summary'] : null,
            'threads' => $threads,
            'messages' => $messages,
        ];
    }
}

if (!function_exists('ccrm_marveen_chat_interface_create_thread')) {
    function ccrm_marveen_chat_interface_create_thread(PDO $pdo, array $chatConnector, array $input, string $kind = 'simulator'): array {
        $connId = (string)$chatConnector['id'];
        $settings = is_array($chatConnector['settings'] ?? null) ? $chatConnector['settings'] : [];
        $resolved = ccrm_marveen_chat_interface_resolve_agent($pdo, $chatConnector);
        $hasAgent = $resolved !== null;

        $kind = $kind === 'visitor' ? 'visitor' : 'simulator';
        $name = mb_substr(trim((string)($input['name'] ?? '')), 0, 100, 'UTF-8');
        if ($kind === 'visitor' && $name === '') {
            throw new \InvalidArgumentException('Please enter your name to start the chat.');
        }
        if ($name === '') {
            $name = 'Test Caller';
        }
        $phone = mb_substr(trim((string)($input['phone'] ?? '')), 0, 40, 'UTF-8');
        $email = mb_substr(trim((string)($input['email'] ?? '')), 0, 120, 'UTF-8');
        $digits = preg_replace('/\D+/', '', $phone);

        if ($kind === 'visitor') {
            $profile = 'chat_interface';
            $isGroup = false;
            $chatId = 'ci-vis-' . bin2hex(random_bytes(6));
            $defaultMode = (string)($settings['chatDefaultMode'] ?? ($hasAgent ? 'active' : 'off'));
            $mode = $hasAgent && in_array($defaultMode, ['active', 'sentry', 'off'], true) ? $defaultMode : 'off';
            $sessionToken = bin2hex(random_bytes(16));
        } else {
            $profile = strtolower(trim((string)($input['channelProfile'] ?? ($settings['chatDefaultProfile'] ?? 'whatsapp'))));
            if (!in_array($profile, ['whatsapp', 'messenger', 'whatsapp_group_sentry', 'admin_full_crm'], true)) {
                $profile = 'whatsapp';
            }
            $isGroup = $profile === 'whatsapp_group_sentry';
            $reqMode = strtolower(trim((string)($input['mode'] ?? '')));
            if ($hasAgent) {
                $mode = in_array($reqMode, ['active', 'sentry', 'off'], true)
                    ? $reqMode
                    : ($isGroup ? 'sentry' : 'active');
            } else {
                $mode = 'off';
            }
            if ($profile === 'whatsapp') {
                $useDigits = strlen($digits) >= 8 ? $digits : ('421999' . str_pad((string)random_int(100000, 999999), 6, '0', STR_PAD_LEFT));
                $chatId = $useDigits . '@s.whatsapp.net';
            } elseif ($profile === 'whatsapp_group_sentry') {
                $chatId = 'ci-grp-' . bin2hex(random_bytes(5)) . '@g.us';
            } elseif ($profile === 'messenger') {
                $chatId = 'ci-fb-' . bin2hex(random_bytes(6));
            } else {
                $chatId = 'ci-admin-' . bin2hex(random_bytes(5));
            }
            $sessionToken = '';
        }

        $threadId = 'thr-' . bin2hex(random_bytes(6));
        $nowIso = gmdate('c');
        $nowTs = time();
        $thread = [
            'id' => $threadId,
            'chatId' => $chatId,
            'kind' => $kind,
            'name' => $name,
            'phone' => $phone,
            'email' => $email,
            'mode' => $mode,
            'channelProfile' => $profile,
            'isGroup' => $isGroup,
            'sessionToken' => $sessionToken,
            'createdAt' => $nowIso,
            'lastMessageTs' => $nowTs,
        ];

        $initialMsgs = [];
        $welcome = trim((string)($settings['chatWelcomeMessage'] ?? ''));
        if ($kind === 'visitor' && $welcome !== '') {
            $initialMsgs[] = [
                'id' => 'w-' . bin2hex(random_bytes(5)),
                'role' => 'assistant',
                'author' => (string)($chatConnector['name'] ?? 'Support'),
                'text' => $welcome,
                'timestamp' => date('H:i'),
                'createdAt' => $nowIso,
            ];
        }

        ccrm_marveen_chat_interface_store_update($connId, static function (array &$store) use ($threadId, $thread, $initialMsgs): bool {
            $store['threads'][$threadId] = $thread;
            $store['messages'][$threadId] = $initialMsgs;
            return true;
        });

        return [
            'thread' => $thread,
            'messages' => $initialMsgs,
        ];
    }
}

if (!function_exists('ccrm_marveen_chat_interface_save_upload')) {
    function ccrm_marveen_chat_interface_save_upload(string $connectorId, array $file): array {
        $err = (int)($file['error'] ?? UPLOAD_ERR_NO_FILE);
        if ($err !== UPLOAD_ERR_OK) {
            throw new \InvalidArgumentException('File upload failed (error code ' . $err . ').');
        }
        $size = (int)($file['size'] ?? 0);
        if ($size <= 0 || $size > 10 * 1024 * 1024) {
            throw new \InvalidArgumentException('Attachment must be between 1 byte and 10 MB.');
        }
        $tmpName = (string)($file['tmp_name'] ?? '');
        if ($tmpName === '' || (!is_uploaded_file($tmpName) && !is_file($tmpName))) {
            throw new \InvalidArgumentException('Invalid uploaded file.');
        }

        $origName = basename(trim((string)($file['name'] ?? 'attachment')));
        $origName = preg_replace('/[^\w.\- ()]/u', '_', $origName) ?: 'attachment';
        $ext = strtolower(pathinfo($origName, PATHINFO_EXTENSION));
        $allowedExt = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'doc', 'docx', 'txt'];
        if (!in_array($ext, $allowedExt, true)) {
            throw new \InvalidArgumentException('Unsupported file type. Allowed: PDF, PNG, JPG, WEBP, GIF, DOC, DOCX, TXT.');
        }

        $mime = '';
        if (function_exists('finfo_open')) {
            $fi = @finfo_open(FILEINFO_MIME_TYPE);
            if ($fi) {
                $mime = (string)@finfo_file($fi, $tmpName);
                @finfo_close($fi);
            }
        }
        if ($mime === '' && function_exists('mime_content_type')) {
            $mime = (string)(@mime_content_type($tmpName) ?: 'application/octet-stream');
        }

        $dir = ccrm_marveen_chat_interface_dir($connectorId);
        $storageName = 'att_' . bin2hex(random_bytes(8)) . '.' . $ext;
        $dest = $dir . '/media/' . $storageName;
        $moved = is_uploaded_file($tmpName) ? @move_uploaded_file($tmpName, $dest) : @copy($tmpName, $dest);
        if (!$moved) {
            throw new \RuntimeException('Failed to persist uploaded attachment.');
        }
        @chmod($dest, 0640);

        return [
            'id' => 'att-' . bin2hex(random_bytes(5)),
            'fileName' => mb_substr($origName, 0, 180, 'UTF-8'),
            'storageName' => $storageName,
            'mimeType' => mb_substr($mime ?: 'application/octet-stream', 0, 120, 'UTF-8'),
            'sizeBytes' => (int)(@filesize($dest) ?: $size),
            'url' => '',
        ];
    }
}

if (!function_exists('ccrm_marveen_chat_interface_stream_media')) {
    function ccrm_marveen_chat_interface_stream_media(string $connectorId, string $fileName): void {
        $clean = basename(trim($fileName));
        if (!preg_match('/^att_[a-f0-9]+\.[a-z0-9]+$/i', $clean)) {
            http_response_code(400);
            echo json_encode(['success' => false, 'error' => 'Invalid attachment filename.']);
            exit;
        }
        $mediaDir = realpath(ccrm_marveen_chat_interface_dir($connectorId) . '/media');
        $target = $mediaDir !== false ? realpath($mediaDir . DIRECTORY_SEPARATOR . $clean) : false;
        if ($mediaDir === false || $target === false || !str_starts_with($target, $mediaDir . DIRECTORY_SEPARATOR) || !is_file($target)) {
            http_response_code(404);
            echo json_encode(['success' => false, 'error' => 'Attachment not found.']);
            exit;
        }
        $mime = function_exists('mime_content_type') ? (string)(@mime_content_type($target) ?: 'application/octet-stream') : 'application/octet-stream';
        $inline = preg_match('#^(image/(png|jpeg|webp|gif)|application/pdf|text/plain)$#i', $mime) === 1;
        header('X-Content-Type-Options: nosniff');
        header('Content-Type: ' . $mime);
        header('Content-Length: ' . (string)filesize($target));
        header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . '; filename="' . addslashes($clean) . '"');
        readfile($target);
        exit;
    }
}

if (!function_exists('ccrm_marveen_chat_interface_run_linked_agent')) {
    function ccrm_marveen_chat_interface_run_linked_agent(
        PDO $pdo,
        array $chatConnector,
        array $thread,
        array $recentMsgs,
        string $latestText,
        array $attachments,
        string $actingUserId
    ): ?array {
        $mode = (string)($thread['mode'] ?? 'off');
        if ($mode === 'off') {
            return null;
        }
        $resolved = ccrm_marveen_chat_interface_resolve_agent($pdo, $chatConnector);
        if ($resolved === null) {
            return null;
        }
        $agentConnector = $resolved['connector'];
        $subId = trim((string)($resolved['summary']['subagentId'] ?? ''));
        $scopedSubId = $subId !== '' ? $subId : null;
        $agentSkill = function_exists('ccrm_marveen_resolve_agent_skill')
            ? ccrm_marveen_resolve_agent_skill($pdo, $agentConnector, $scopedSubId)
            : null;

        $profile = (string)($thread['channelProfile'] ?? 'chat_interface');
        $useHarness = (($thread['kind'] ?? '') === 'visitor' || $profile !== 'admin_full_crm')
            && function_exists('ccrm_marveen_build_harness_scope');

        $transcriptLines = [];
        foreach (array_slice($recentMsgs, -20) as $pm) {
            if (($pm['role'] ?? '') === 'system') {
                continue;
            }
            $who = ($pm['role'] ?? '') === 'visitor'
                ? (string)($thread['name'] ?? 'Visitor')
                : (($pm['role'] ?? '') === 'coordinator' ? (string)($pm['author'] ?? 'Coordinator') : 'Agent');
            $txt = trim((string)($pm['text'] ?? ''));
            if (!empty($pm['attachments'])) {
                $attNames = array_map(static fn($a) => (string)($a['fileName'] ?? 'file'), $pm['attachments']);
                $txt .= ($txt !== '' ? ' ' : '') . '[Attached: ' . implode(', ', $attNames) . ']';
            }
            $transcriptLines[] = '[' . ($pm['timestamp'] ?? '') . '] ' . $who . ': ' . $txt;
        }

        $incomingAtts = [];
        foreach ($attachments as $att) {
            if (!is_array($att) || empty($att['storageName'])) {
                continue;
            }
            $incomingAtts[] = [
                'messageId' => (string)($att['id'] ?? $att['storageName']),
                'fileName' => (string)($att['fileName'] ?? $att['storageName']),
                'mediaUrl' => (string)$att['storageName'],
                'mimeType' => (string)($att['mimeType'] ?? ''),
                'caption' => $latestText,
            ];
        }

        $effectivePrompt = $latestText;
        if (!empty($attachments)) {
            $attDesc = array_map(static fn($a) => ($a['fileName'] ?? 'file') . ' (' . ($a['mimeType'] ?? '') . ')', $attachments);
            $effectivePrompt .= ($effectivePrompt !== '' ? "\n\n" : '') . '[Visitor uploaded file(s): ' . implode(', ', $attDesc) . ']';
        }

        $harnessScope = null;
        if ($useHarness) {
            $isGroup = ($profile === 'whatsapp_group_sentry') || !empty($thread['isGroup']);
            $simConnType = match ($profile) {
                'messenger' => 'messenger',
                'chat_interface' => 'chat_interface',
                default => 'whatsapp',
            };
            $harnessSkill = $agentSkill ?? [
                'id' => 'ci-default-harness',
                'name' => 'Caller-Isolated Harness',
                'description' => '',
                'harness' => [
                    'mode' => 'caller_isolated',
                    'defaultDirectMode' => 'active',
                    'defaultGroupMode' => 'sentry',
                    'capabilities' => ['reply', 'caller_agency_worker', 'caller_lead', 'caller_task'],
                    'zeroPiiOutChannels' => ['messenger', 'chat_interface'],
                    'autoVaultAttachments' => 'agency_worker',
                    'autoSentryOnEscalation' => true,
                    'autoSentryOnHumanReply' => true,
                ],
                'skillMd' => '',
            ];
            $trigDef = [
                'id' => 'ci-' . (string)$chatConnector['id'],
                'name' => (string)($chatConnector['name'] ?? 'Chat Interface'),
                'sourceType' => 'whatsapp',
                'sourceConnectorId' => (string)$chatConnector['id'],
                'skillId' => (string)($harnessSkill['id'] ?? ''),
                'harnessMode' => 'caller_isolated',
                'defaultDirectMode' => (string)($harnessSkill['harness']['defaultDirectMode'] ?? 'active'),
                'defaultGroupMode' => (string)($harnessSkill['harness']['defaultGroupMode'] ?? 'sentry'),
                'escalationAssignee' => (string)($harnessSkill['harness']['escalationAssignee'] ?? ''),
                'autoReply' => $mode === 'active',
                'instructions' => '',
            ];
            $evtCtx = [
                'isSandbox' => true,
                'sourceConnectorId' => (string)$chatConnector['id'],
                'sourceConnectorType' => $simConnType,
                'chatInterfaceConnectorId' => (string)$chatConnector['id'],
                'chatId' => (string)$thread['chatId'],
                'chatName' => (string)$thread['name'],
                'isGroup' => $isGroup,
                'chatMode' => $mode,
                'latestMessageText' => $effectivePrompt,
                'conversationTranscript' => implode("\n", $transcriptLines),
                'incomingAttachments' => $incomingAtts,
            ];
            $harnessScope = ccrm_marveen_build_harness_scope($pdo, $trigDef, $evtCtx, $harnessSkill);
            if ($harnessScope !== null) {
                $effectivePrompt = "Incoming message in Chat Interface ({$simConnType}):\n"
                    . $effectivePrompt
                    . "\n\nConversation context:\n```text\n" . implode("\n", $transcriptLines) . "\n```\n"
                    . ($mode === 'sentry'
                        ? "\nIMPORTANT: SILENT SENTRY MODE is active. You have NO reply tool. Only call `create_caller_task` if this is a real emergency/operational problem; otherwise reply `[NO_ESCALATION]`."
                        : "\nIMPORTANT: Caller-Isolated Active Mode is active. Send your reply via `reply_to_current_chat` (or return your reply directly).");
            }
        } elseif ($mode === 'sentry') {
            $effectivePrompt .= "\n\n[SENTRY MODE: Inspect and take any required CRM actions silently; do not send a public chat reply.]";
        }

        $ownerUid = $actingUserId;
        if ($ownerUid === '') {
            $aUserIds = $agentConnector['settings']['userIds'] ?? [];
            $ownerUid = trim((string)($agentConnector['owner_user_id'] ?? ($aUserIds[0] ?? '')));
        }

        $runRes = ccrm_marveen_run_agent(
            $pdo,
            $agentConnector,
            $ownerUid,
            $effectivePrompt,
            '',
            $scopedSubId,
            $harnessScope
        );

        $steps = is_array($runRes['steps'] ?? null) ? $runRes['steps'] : [];
        $modelUsed = (string)($runRes['model'] ?? ($resolved['summary']['model'] ?? ''));

        if ($mode === 'sentry') {
            if (empty($runRes['ok'])) {
                return [
                    'id' => 'sys-' . bin2hex(random_bytes(5)),
                    'role' => 'system',
                    'author' => $resolved['summary']['name'] . ' (Sentry)',
                    'text' => '⚠️ Sentry error: ' . (string)($runRes['error'] ?? 'execution failed'),
                    'silentSentry' => true,
                    'model' => $modelUsed,
                    'steps' => $steps,
                    'timestamp' => date('H:i'),
                    'createdAt' => gmdate('c'),
                ];
            }
            if (!empty($steps)) {
                return [
                    'id' => 'sys-' . bin2hex(random_bytes(5)),
                    'role' => 'system',
                    'author' => $resolved['summary']['name'] . ' (Sentry)',
                    'text' => 'Sentry inspected message and ran ' . count($steps) . ' action(s).',
                    'silentSentry' => true,
                    'model' => $modelUsed,
                    'steps' => $steps,
                    'timestamp' => date('H:i'),
                    'createdAt' => gmdate('c'),
                ];
            }
            return null;
        }

        $sandboxReplies = is_array($runRes['harnessScope']['sandboxReplies'] ?? null)
            ? array_values(array_filter(array_map('trim', $runRes['harnessScope']['sandboxReplies'])))
            : [];
        $rawText = trim((string)($runRes['text'] ?? ''));
        $replyText = !empty($sandboxReplies)
            ? implode("\n\n", $sandboxReplies)
            : ((!empty($runRes['ok']) && $rawText !== '' && !in_array($rawText, ['[IDLE]', '[NO_ESCALATION]'], true))
                ? $rawText
                : (!empty($runRes['ok']) ? 'Completed.' : ('⚠️ ' . (string)($runRes['error'] ?? 'Agent execution failed.'))));

        return [
            'id' => 'a-' . bin2hex(random_bytes(5)),
            'role' => 'assistant',
            'author' => $resolved['summary']['subagentName'] !== ''
                ? $resolved['summary']['subagentName']
                : $resolved['summary']['name'],
            'text' => $replyText,
            'model' => $modelUsed,
            'steps' => $steps,
            'timestamp' => date('H:i'),
            'createdAt' => gmdate('c'),
        ];
    }
}

if (!function_exists('ccrm_marveen_chat_interface_send')) {
    function ccrm_marveen_chat_interface_send(
        PDO $pdo,
        array $chatConnector,
        string $threadId,
        string $senderRole,
        string $authorName,
        string $text,
        array $attachments = [],
        string $actingUserId = ''
    ): array {
        $connId = (string)$chatConnector['id'];
        $cleanText = trim($text);
        if ($cleanText === '' && empty($attachments)) {
            throw new \InvalidArgumentException('Message text or attachment is required.');
        }

        $msgRole = $senderRole === 'coordinator' ? 'coordinator' : 'visitor';
        $userMsg = [
            'id' => ($msgRole === 'coordinator' ? 'c-' : 'v-') . bin2hex(random_bytes(5)),
            'role' => $msgRole,
            'author' => $authorName !== '' ? $authorName : ($msgRole === 'coordinator' ? 'Coordinator' : 'Visitor'),
            'text' => $cleanText,
            'attachments' => array_values($attachments),
            'timestamp' => date('H:i'),
            'createdAt' => gmdate('c'),
        ];

        $saved = ccrm_marveen_chat_interface_store_update(
            $connId,
            static function (array &$store) use ($threadId, $userMsg, $msgRole): array {
                $thread = $store['threads'][$threadId] ?? null;
                if (!is_array($thread)) {
                    throw new \InvalidArgumentException('Chat thread not found.');
                }
                if (!isset($store['messages'][$threadId]) || !is_array($store['messages'][$threadId])) {
                    $store['messages'][$threadId] = [];
                }
                $store['messages'][$threadId][] = $userMsg;
                $thread['lastMessageTs'] = time();
                // Auto-handover to Sentry if a human coordinator steps into an active visitor thread
                if ($msgRole === 'coordinator' && ($thread['kind'] ?? '') === 'visitor' && ($thread['mode'] ?? '') === 'active') {
                    $thread['mode'] = 'sentry';
                }
                $store['threads'][$threadId] = $thread;
                return [
                    'thread' => $thread,
                    'recent' => $store['messages'][$threadId],
                ];
            }
        );

        $thread = $saved['result']['thread'];
        $recent = $saved['result']['recent'];
        $assistantMsg = null;

        if ($msgRole === 'visitor') {
            $assistantMsg = ccrm_marveen_chat_interface_run_linked_agent(
                $pdo,
                $chatConnector,
                $thread,
                $recent,
                $cleanText,
                $attachments,
                $actingUserId
            );
            if ($assistantMsg !== null) {
                ccrm_marveen_chat_interface_store_update(
                    $connId,
                    static function (array &$store) use ($threadId, $assistantMsg): bool {
                        if (!isset($store['messages'][$threadId])) {
                            return false;
                        }
                        $store['messages'][$threadId][] = $assistantMsg;
                        if (isset($store['threads'][$threadId])) {
                            $store['threads'][$threadId]['lastMessageTs'] = time();
                        }
                        return true;
                    }
                );
            }
        }

        return [
            'userMessage' => $userMsg,
            'assistantMessage' => $assistantMsg,
        ];
    }
}

if (!function_exists('ccrm_marveen_chat_interface_set_mode')) {
    function ccrm_marveen_chat_interface_set_mode(string $connectorId, string $threadId, string $mode): array {
        $nextMode = strtolower(trim($mode));
        if (!in_array($nextMode, ['active', 'sentry', 'off'], true)) {
            throw new \InvalidArgumentException('Mode must be active, sentry, or off.');
        }
        $res = ccrm_marveen_chat_interface_store_update(
            $connectorId,
            static function (array &$store) use ($threadId, $nextMode): array {
                if (!isset($store['threads'][$threadId]) || !is_array($store['threads'][$threadId])) {
                    throw new \InvalidArgumentException('Chat thread not found.');
                }
                $store['threads'][$threadId]['mode'] = $nextMode;
                return $store['threads'][$threadId];
            }
        );
        return $res['result'];
    }
}

if (!function_exists('ccrm_marveen_chat_interface_reset_thread')) {
    function ccrm_marveen_chat_interface_reset_thread(PDO $pdo, array $chatConnector, string $threadId): array {
        $connId = (string)$chatConnector['id'];
        $res = ccrm_marveen_chat_interface_store_update(
            $connId,
            static function (array &$store) use ($threadId, $chatConnector): array {
                if (!isset($store['threads'][$threadId]) || !is_array($store['threads'][$threadId])) {
                    throw new \InvalidArgumentException('Chat thread not found.');
                }
                $thread = $store['threads'][$threadId];
                $store['messages'][$threadId] = [];
                $welcome = trim((string)($chatConnector['settings']['chatWelcomeMessage'] ?? ''));
                if (($thread['kind'] ?? '') === 'visitor' && $welcome !== '') {
                    $store['messages'][$threadId][] = [
                        'id' => 'w-' . bin2hex(random_bytes(5)),
                        'role' => 'assistant',
                        'author' => (string)($chatConnector['name'] ?? 'Support'),
                        'text' => $welcome,
                        'timestamp' => date('H:i'),
                        'createdAt' => gmdate('c'),
                    ];
                }
                $store['threads'][$threadId]['lastMessageTs'] = time();
                return $thread;
            }
        );
        $chatId = (string)($res['result']['chatId'] ?? '');
        if ($chatId !== '' && function_exists('ccrm_marveen_ensure_chat_bindings_table')) {
            ccrm_marveen_ensure_chat_bindings_table($pdo);
            $pdo->prepare("DELETE FROM `agent_chat_bindings` WHERE `connector_id` = ? AND `chat_id` = ?")
                ->execute([$connId, $chatId]);
        }
        return $res['result'];
    }
}

if (!function_exists('ccrm_marveen_chat_interface_delete_thread')) {
    function ccrm_marveen_chat_interface_delete_thread(PDO $pdo, array $chatConnector, string $threadId): void {
        $connId = (string)$chatConnector['id'];
        $res = ccrm_marveen_chat_interface_store_update(
            $connId,
            static function (array &$store) use ($threadId): string {
                $chatId = (string)($store['threads'][$threadId]['chatId'] ?? '');
                unset($store['threads'][$threadId], $store['messages'][$threadId]);
                return $chatId;
            }
        );
        $chatId = (string)($res['result'] ?? '');
        if ($chatId !== '' && function_exists('ccrm_marveen_ensure_chat_bindings_table')) {
            ccrm_marveen_ensure_chat_bindings_table($pdo);
            $pdo->prepare("DELETE FROM `agent_chat_bindings` WHERE `connector_id` = ? AND `chat_id` = ?")
                ->execute([$connId, $chatId]);
        }
    }
}
