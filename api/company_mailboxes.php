<?php
/**
 * Unified External Connectors & Company Mailboxes (`#settings/email/mailboxes`).
 *
 * Supports all 7 external connector types in `company_mailboxes`:
 *   - Email: `gmail`, `smtp`, `exchange` (IMAP/SMTP, M365 Graph client-credentials check, or
 *     Microsoft 365 sign-in: `provider` = `microsoft365`, no host and no password; an admin signs
 *     in with Microsoft (graph_oauth.php), which stores the tokens in the same profile, and the
 *     mailbox is then read through Graph. Saving it again keeps the sign-in.)
 *   - Messaging: `whatsapp` (WAAI QR-code pairing)
 *   - Subscription AI Agents (Marveen runtime + CCRM MCP): `claude`, `antigravity`, `chatgpt`
 *
 * Actions:
 *   GET  ?action=list               Admin: all connectors (secrets masked), filing state, and environment capabilities
 *   GET  ?action=my                 Authenticated user: active connectors assigned to the current user (`userIds[]`)
 *   POST ?action=save               Admin: create or update a connector (masked secrets keep stored values)
 *   POST ?action=delete             Admin: {id}; mail already filed stays on its timelines
 *   POST ?action=test               Admin: {id?, ...settings}: test IMAP/SMTP, M365 Graph, WAAI, or Marveen subscription probe
 *   POST ?action=run                Admin: {id}: file that email mailbox now
 *   POST ?action=agent_login_start  Admin: {id?, connectorType, agentEndpoint?}: start PTY OAuth login for subscription agent
 *   POST ?action=agent_login_code   Admin: {id?, connectorType, code, agentEndpoint?}: submit OAuth code / token to PTY
 *   POST ?action=agent_install_cli  Admin: {connectorType}: on-demand install of claude / codex / gemini CLI
 *   POST ?action=agent_run          Assigned user / Admin: {id, prompt, systemPrompt?}: run prompt via Marveen + CCRM MCP
 */
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/imap_client.php';
require_once __DIR__ . '/mail_filing.php';
require_once __DIR__ . '/botman/botman_lib.php';
require_once __DIR__ . '/marveen/marveen_lib.php';
require_once __DIR__ . '/graph_mail.php';

header('Content-Type: application/json');
ccrm_send_cors('GET, POST, OPTIONS');

$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    http_response_code(503);
    echo json_encode(['success' => false, 'error' => (KOPERNIQ_PRODUCT_NAME . ' is not installed yet.')]);
    exit;
}
require_once $configFile;

$action = (string)($_GET['action'] ?? '');
$method = $_SERVER['REQUEST_METHOD'];

// `my` and `agent_*` workspace actions are accessible to any signed-in CRM user (enforced per-connector via `userIds[]`);
// all other management actions require an administrator.
$sessionUser = in_array($action, [
    'llm_sources',
    'my',
    'agent_run',
    'agent_state',
    'agent_memory_save',
    'agent_artifact_save',
    'agent_artifact_delete',
    'agent_subagent_save',
    'agent_subagent_delete',
    'agent_task_save',
    'agent_task_delete',
    'agent_task_run',
    'agent_autonomous_save',
    'agent_trigger_save',
    'agent_trigger_delete',
    'agent_trigger_test',
    'agent_heartbeat',
    'agent_chat_clear',
    'agent_model_save',
    'agent_skills_list',
    'agent_skill_save',
    'agent_skill_delete',
    'agent_skill_import',
    'skillsets_list',
    'skillset_export',
    'skillset_upload',
    'skillset_assign',
    'skillset_file_save',
    'wa_chats',
    'wa_send',
    'wa_resync',
    'wa_agent_takeover',
    'chat_interface_state',
    'chat_interface_thread_create',
    'chat_interface_send',
    'chat_interface_upload',
    'chat_interface_mode',
    'chat_interface_thread_reset',
    'chat_interface_thread_delete',
    'chat_interface_media',
], true)
    ? ccrm_require_auth()
    : ccrm_require_admin();
if (session_status() === PHP_SESSION_ACTIVE) {
    session_write_close();
}

try {
    $pdo = get_db_connection();
} catch (\Throwable $e) {
    http_response_code(500);
    echo json_encode(['success' => false, 'error' => 'Database connection failed.']);
    exit;
}
ccrm_migrate_mail_filing($pdo);

const CCRM_CONNECTOR_TYPES = [
    'gmail', 'smtp', 'exchange', 'whatsapp', 'chat_interface',
    'telegram', 'messenger', 'slack', 'discord', 'teams', 'viber', 'twilio', 'webchat',
    'claude', 'antigravity', 'chatgpt',
    'claude_api', 'gemini_api', 'openai_api',
];
const CCRM_EMAIL_CONNECTOR_TYPES = ['gmail', 'smtp', 'exchange'];
const CCRM_AGENT_CONNECTOR_TYPES = ['claude', 'antigravity', 'chatgpt', 'claude_api', 'gemini_api', 'openai_api'];

function ccrm_infer_connector_type(array $s, string $address = ''): string {
    $explicit = strtolower(trim((string)($s['connectorType'] ?? '')));
    if (in_array($explicit, CCRM_CONNECTOR_TYPES, true)) {
        return $explicit;
    }
    if (($s['provider'] ?? '') === 'exchange' || ($s['provider'] ?? '') === 'microsoft365') {
        return 'exchange';
    }
    $imapHost = strtolower(trim((string)($s['imapHost'] ?? '')));
    if (str_contains($imapHost, 'gmail.com') || str_contains($imapHost, 'googlemail.com')) {
        return 'gmail';
    }
    foreach (CCRM_CONNECTOR_TYPES as $t) {
        if (str_starts_with($address, $t . ':')) {
            return $t;
        }
    }
    return 'smtp';
}

function ccrm_normalize_user_ids($rawUserIds, ?string $fallbackOwner = null): array {
    $out = [];
    if (is_array($rawUserIds)) {
        foreach ($rawUserIds as $uid) {
            $u = trim((string)$uid);
            if ($u !== '' && !in_array($u, $out, true)) {
                $out[] = $u;
            }
        }
    }
    $fb = trim((string)$fallbackOwner);
    if ($fb !== '' && !in_array($fb, $out, true)) {
        array_unshift($out, $fb);
    }
    return $out;
}

/** Clean connector settings payload while preserving backward compatibility for email connectors. */
function ccrm_company_mailbox_clean(array $in, string $address = '', ?string $fallbackOwner = null): array {
    $str = fn($k, $max = 255) => mb_substr(trim((string)($in[$k] ?? '')), 0, $max, 'UTF-8');
    $secure = fn($k) => in_array(($in[$k] ?? 'ssl'), ['ssl', 'tls', 'none'], true) ? $in[$k] : 'ssl';
    $connectorType = ccrm_infer_connector_type($in, $address);
    $userIds = ccrm_normalize_user_ids($in['userIds'] ?? null, $fallbackOwner);
    // A Microsoft 365 mailbox is the Exchange connector signed in with Microsoft. Nothing of its
    // profile comes from the form but who it is assigned to: the sign-in fills in the rest.
    if (($in['provider'] ?? '') === 'microsoft365') {
        return ['connectorType' => 'exchange', 'provider' => 'microsoft365', 'userIds' => $userIds];
    }
    $provider = ($connectorType === 'exchange' || ($in['provider'] ?? 'smtp') === 'exchange') ? 'exchange' : 'smtp';

    $s = [
        'connectorType' => $connectorType,
        'provider' => $provider,
        'userIds' => $userIds,
        'imapHost' => $str('imapHost'),
        'imapPort' => $str('imapPort', 6),
        'imapSecure' => $secure('imapSecure'),
        'imapUsername' => $str('imapUsername'),
        'imapPassword' => (string)($in['imapPassword'] ?? ''),
        'smtpHost' => $str('smtpHost'),
        'smtpPort' => $str('smtpPort', 6),
        'smtpSecure' => $secure('smtpSecure'),
        'smtpUsername' => $str('smtpUsername'),
        'smtpPassword' => (string)($in['smtpPassword'] ?? ''),
        'exchangeUrl' => $str('exchangeUrl'),
        'exchangeMode' => in_array(($in['exchangeMode'] ?? 'imap'), ['imap', 'graph'], true) ? $in['exchangeMode'] : 'imap',
        'graphTenantId' => $str('graphTenantId', 120),
        'graphClientId' => $str('graphClientId', 120),
        'graphClientSecret' => (string)($in['graphClientSecret'] ?? ''),
        'imapAllowSelfSigned' => !empty($in['imapAllowSelfSigned']),
        // WhatsApp (WAAI) fields
        'waAccountId' => $str('waAccountId', 120),
        'waServiceUrl' => $str('waServiceUrl', 500),
        'waStatus' => in_array(($in['waStatus'] ?? ''), ['connected', 'qr_required', 'disconnected'], true)
            ? $in['waStatus']
            : ($str('waAccountId', 120) !== '' ? 'connected' : 'qr_required'),
        // AI Agent (Marveen Subscription / Direct API Key) fields
        'subscriptionToken' => (string)($in['subscriptionToken'] ?? ''),
        'subscriptionAccount' => $str('subscriptionAccount', 180),
        'apiKey' => (string)($in['apiKey'] ?? ''),
        'subscriptionPlan' => $str('subscriptionPlan', 80),
        'agentModel' => $str('agentModel', 120),
        'agentEndpoint' => $str('agentEndpoint', 500),
        'skillPackId' => $str('skillPackId', 120),
        // Chat Interface Connector fields
        'linkedAgentId' => $str('linkedAgentId', 120),
        'linkedSubagentId' => $str('linkedSubagentId', 120),
        'chatDefaultMode' => in_array(($in['chatDefaultMode'] ?? ''), ['active', 'sentry', 'off'], true)
            ? $in['chatDefaultMode']
            : ($str('linkedAgentId', 120) !== '' ? 'active' : 'off'),
        'chatDefaultProfile' => in_array(($in['chatDefaultProfile'] ?? ''), ['whatsapp', 'messenger', 'whatsapp_group_sentry', 'admin_full_crm'], true)
            ? $in['chatDefaultProfile']
            : 'whatsapp',
        'chatPublicEnabled' => !array_key_exists('chatPublicEnabled', $in) || !empty($in['chatPublicEnabled']),
        'chatPublicToken' => $str('chatPublicToken', 128),
        'chatWelcomeMessage' => $str('chatWelcomeMessage', 500),
        // BotMan Multi-Channel Driver fields
        'botmanToken' => (string)($in['botmanToken'] ?? ''),
        'botmanAppId' => $str('botmanAppId', 160),
        'botmanAppSecret' => (string)($in['botmanAppSecret'] ?? ''),
        'botmanSigningSecret' => (string)($in['botmanSigningSecret'] ?? ''),
        'botmanVerifyToken' => (string)($in['botmanVerifyToken'] ?? ''),
        'botmanChannelId' => $str('botmanChannelId', 500),
        'botmanFromNumber' => $str('botmanFromNumber', 80),
        'botmanSenderName' => $str('botmanSenderName', 120),
        'botmanServiceUrl' => $str('botmanServiceUrl', 500),
        'botmanWebhookRegistered' => !empty($in['botmanWebhookRegistered']),
    ];

    if ($connectorType === 'gmail') {
        if ($s['imapHost'] === '') $s['imapHost'] = 'imap.gmail.com';
        if ($s['imapPort'] === '') $s['imapPort'] = '993';
        $s['imapSecure'] = 'ssl';
        if ($s['smtpHost'] === '') $s['smtpHost'] = 'smtp.gmail.com';
        if ($s['smtpPort'] === '') $s['smtpPort'] = '465';
        $s['smtpSecure'] = 'ssl';
        if ($s['imapUsername'] === '' && $address !== '' && str_contains($address, '@')) {
            $s['imapUsername'] = $address;
        }
    }

    if ($s['smtpUsername'] === '') {
        $s['smtpUsername'] = $s['imapUsername'];
    }
    if ($s['smtpPassword'] === '' && $s['imapPassword'] !== '' && $s['imapPassword'] !== CCRM_SECRET_MASK) {
        $s['smtpPassword'] = $s['imapPassword'];
    }
    if ($s['apiKey'] !== '' && $s['apiKey'] !== CCRM_SECRET_MASK && $s['subscriptionToken'] === '') {
        $s['subscriptionToken'] = $s['apiKey'];
    } elseif ($s['subscriptionToken'] !== '' && $s['subscriptionToken'] !== CCRM_SECRET_MASK && $s['apiKey'] === '' && in_array($connectorType, ['claude_api', 'gemini_api', 'openai_api'], true)) {
        $s['apiKey'] = $s['subscriptionToken'];
    }
    if ($s['agentModel'] === '' && in_array($connectorType, CCRM_AGENT_CONNECTOR_TYPES, true)) {
        $s['agentModel'] = match ($connectorType) {
            'claude', 'claude_api' => 'claude-sonnet-5-5',
            'antigravity', 'gemini_api' => 'gemini-4-neon:medium',
            'chatgpt', 'openai_api' => 'gpt-6.1-terra',
            default => '',
        };
    }

    if ($connectorType === 'chat_interface' && $s['chatPublicToken'] === '') {
        $s['chatPublicToken'] = bin2hex(random_bytes(16));
    }

    foreach (ccrm_email_secret_keys() as $k) {
        if (($s[$k] ?? null) === '') {
            unset($s[$k]);
        }
    }
    return $s;
}

/** Refuses a host / port the server must not connect to for IMAP/SMTP email connectors. */
function ccrm_company_mailbox_validate(array $s): void {
    $connectorType = $s['connectorType'] ?? 'smtp';
    if (!in_array($connectorType, CCRM_EMAIL_CONNECTOR_TYPES, true)) {
        return;
    }
    if ($connectorType === 'exchange' && ($s['exchangeMode'] ?? 'imap') === 'graph') {
        return;
    }
    $isExchange = $s['provider'] === 'exchange';
    $imapPort = (int)$s['imapPort'] > 0 ? (int)$s['imapPort'] : ($isExchange ? 993 : 0);
    $smtpPort = (int)$s['smtpPort'] > 0 ? (int)$s['smtpPort'] : ($isExchange ? 587 : 0);
    ccrm_validate_external_mail_target(ccrm_resolve_mail_host($s, 'imap'), $imapPort);
    if ($s['smtpHost'] !== '' || $isExchange) {
        ccrm_validate_external_mail_target(ccrm_resolve_mail_host($s, 'smtp'), $smtpPort);
    }
}

function ccrm_company_mailbox_public(array $r, array $state): array {
    $settings = ccrm_company_mailbox_settings($r);
    $connectorType = ccrm_infer_connector_type($settings, (string)($r['address'] ?? ''));
    $settings['connectorType'] = $connectorType;
    $userIds = ccrm_normalize_user_ids($settings['userIds'] ?? null, $r['owner_user_id'] ?? null);
    $settings['userIds'] = $userIds;
    $masked = ccrm_mask_secrets($settings, ccrm_email_secret_keys());
    unset($masked['graphAccessToken']);
    $isGraph = ($settings['provider'] ?? '') === 'microsoft365';
    $out = [
        // Microsoft 365: is it signed in, and as whom. `connected` false on such a mailbox means "sign in (again)".
        'connected' => $isGraph ? ($settings['graphRefreshToken'] ?? '') !== '' : null,
        'account' => $isGraph ? (string)($settings['graphAccount'] ?? '') : null,
        'id' => $r['id'],
        'name' => $r['name'],
        'address' => $r['address'],
        'connectorType' => $connectorType,
        'userIds' => $userIds,
        'isActive' => (bool)$r['is_active'],
        'ownerUserId' => $r['owner_user_id'],
        'backfillSince' => $r['backfill_since'],
        'settings' => $masked,
        'lastRunAt' => $r['last_run_at'],
        'lastSuccessAt' => $r['last_success_at'],
        'lastError' => $r['last_error'],
        'folders' => $state,
    ];
    if (in_array($connectorType, CCRM_AGENT_CONNECTOR_TYPES, true) && isset($GLOBALS['pdo']) && $GLOBALS['pdo'] instanceof PDO) {
        $rWithSettings = $r;
        $rWithSettings['settings'] = $settings;
        $out['subagents'] = ccrm_marveen_list_subagents($GLOBALS['pdo'], $rWithSettings);
        $out['triggers'] = ccrm_marveen_list_triggers($GLOBALS['pdo'], $rWithSettings);
    }
    return $out;
}

function ccrm_sync_whatsapp_users_to_integration(PDO $pdo): void {
    try {
        $rows = $pdo->query("SELECT `owner_user_id`, `settings_json` FROM `company_mailboxes` WHERE `is_active` = 1")->fetchAll(PDO::FETCH_ASSOC);
        $waUsers = [];
        $hasWaConnector = false;
        foreach ($rows as $r) {
            $s = ccrm_company_mailbox_settings($r);
            if (ccrm_infer_connector_type($s) !== 'whatsapp') {
                continue;
            }
            $hasWaConnector = true;
            foreach (ccrm_normalize_user_ids($s['userIds'] ?? null, $r['owner_user_id'] ?? null) as $u) {
                if (!in_array($u, $waUsers, true)) {
                    $waUsers[] = $u;
                }
            }
        }
        if ($hasWaConnector && !empty($waUsers)) {
            $pdo->prepare("UPDATE `integration_clients` SET `owner_user_ids` = ? WHERE `name` = 'waai'")
                ->execute([json_encode(array_values($waUsers))]);
        }
    } catch (\Throwable $e) {
        // Non-fatal if integration_clients table is not yet initialized
    }
}

$input = $method === 'POST' ? json_decode((string)file_get_contents('php://input'), true) : [];
if (!is_array($input) || empty($input)) {
    $input = !empty($_POST) ? $_POST : [];
}

try {
    if ($method === 'GET' && $action === 'llm_sources') {
        ccrm_require_perm($pdo, $sessionUser, 'ai_config', 'view');
        $connectors = [];
        $marveenUrl = trim((string)(getenv('MARVEEN_URL') ?: ''));
        foreach ($pdo->query("SELECT * FROM `company_mailboxes` ORDER BY `name`")->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $s = ccrm_company_mailbox_settings($r);
            $connectorType = ccrm_infer_connector_type($s, (string)($r['address'] ?? ''));
            if (!in_array($connectorType, CCRM_AGENT_CONNECTOR_TYPES, true)) {
                continue;
            }
            $id = (string)$r['id'];
            $hasToken = trim((string)($s['apiKey'] ?? '')) !== ''
                || trim((string)($s['subscriptionToken'] ?? '')) !== ''
                || trim((string)($s['agentEndpoint'] ?? '')) !== ''
                || (!ccrm_marveen_is_api_key_connector_type($connectorType) && $marveenUrl !== '');
            if (!$hasToken && !ccrm_marveen_is_api_key_connector_type($connectorType)) {
                $cDir = ccrm_marveen_connector_dir($id);
                if (
                    is_file($cDir . '/.oauth-token')
                    || is_file($cDir . '/.gemini/oauth_creds.json')
                    || is_dir($cDir . '/.gemini')
                    || is_dir($cDir . '/.config/antigravity')
                    || is_file($cDir . '/.claude-config/.credentials.json')
                    || is_file($cDir . '/.gemini_api_key')
                ) {
                    $hasToken = true;
                } elseif (function_exists('ccrm_marveen_resolve_gemini_api_key') && $connectorType === 'antigravity') {
                    $hasToken = ccrm_marveen_resolve_gemini_api_key($id, '') !== null;
                }
            }
            $connectors[] = [
                'id' => $id,
                'name' => (string)($r['name'] ?? ''),
                'connectorType' => $connectorType,
                'agentModel' => (string)($s['agentModel'] ?? ''),
                'isActive' => (bool)$r['is_active'],
                'hasCredentials' => $hasToken,
            ];
        }
        echo json_encode(['success' => true, 'connectors' => $connectors]);
        exit;
    }

    if ($method === 'GET' && $action === 'my') {
        $uid = (string)($sessionUser['id'] ?? '');
        $isAdmin = strtolower((string)($sessionUser['role'] ?? '')) === 'admin';
        $connectors = [];

        // Include the user's personal mailbox if configured on their profile
        $uStmt = $pdo->prepare("SELECT `name`, `email`, `metadata_json` FROM `users` WHERE `id` = ? LIMIT 1");
        $uStmt->execute([$uid]);
        $uRow = $uStmt->fetch(PDO::FETCH_ASSOC);
        if ($uRow && !empty($uRow['metadata_json'])) {
            $meta = json_decode((string)$uRow['metadata_json'], true);
            $es = is_array($meta['emailSettings'] ?? null) ? $meta['emailSettings'] : [];
            if (!empty($es['imapHost']) && !empty($es['imapUsername'])) {
                $pType = str_contains(strtolower((string)$es['imapHost']), 'gmail')
                    ? 'gmail'
                    : (($es['provider'] ?? '') === 'exchange' ? 'exchange' : 'smtp');
                $connectors[] = [
                    'id' => 'personal',
                    'name' => ((string)$uRow['name']) . ' (Personal)',
                    'address' => (string)($es['imapUsername'] ?: $uRow['email']),
                    'connectorType' => $pType,
                    'userIds' => [$uid],
                    'isActive' => true,
                    'isPersonal' => true,
                    'ownerUserId' => $uid,
                    'backfillSince' => null,
                    'settings' => [
                        'connectorType' => $pType,
                        'provider' => $pType === 'exchange' ? 'exchange' : 'smtp',
                        'imapHost' => (string)($es['imapHost'] ?? ''),
                        'imapPort' => (string)($es['imapPort'] ?? '993'),
                        'smtpHost' => (string)($es['smtpHost'] ?? ''),
                        'smtpPort' => (string)($es['smtpPort'] ?? '465'),
                    ],
                    'lastRunAt' => null,
                    'lastSuccessAt' => null,
                    'lastError' => null,
                    'folders' => [],
                ];
            }
        }

        foreach ($pdo->query("SELECT * FROM `company_mailboxes` WHERE `is_active` = 1 ORDER BY `name`")->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $pub = ccrm_company_mailbox_public($r, []);
            $assigned = $pub['userIds'];
            // If specific users are assigned to this connector, only those users see it;
            // if no users are explicitly assigned yet, admins see it by default.
            $allowed = !empty($assigned) ? in_array($uid, $assigned, true) : $isAdmin;
            if (!$allowed) {
                continue;
            }
            foreach (ccrm_email_secret_keys() as $sk) {
                unset($pub['settings'][$sk]);
            }
            $connectors[] = $pub;
        }
        echo json_encode([
            'success' => true,
            'connectors' => $connectors,
            'mailboxes' => $connectors,
            'skills' => ccrm_marveen_list_skills($pdo),
            'starterTemplates' => ccrm_marveen_skill_starter_templates(),
        ]);
        exit;
    }

    if ($method === 'GET' && $action === 'skillsets_list') {
        echo json_encode([
            'success' => true,
            'skills' => ccrm_marveen_list_skills($pdo),
            'starterTemplates' => ccrm_marveen_skill_starter_templates(),
            'safeCatalogMcpTools' => ccrm_marveen_safe_catalog_mcp_tools(),
        ]);
        exit;
    }

    if (($method === 'GET' || $method === 'POST') && $action === 'skillset_export') {
        $expSkillId = trim((string)($_GET['skillId'] ?? ($input['skillId'] ?? '')));
        $expFormat = strtolower(trim((string)($_GET['format'] ?? ($input['format'] ?? 'zip'))));
        if ($expSkillId === '') {
            throw new \InvalidArgumentException('skillId is required.');
        }
        $pack = ccrm_marveen_get_skill($pdo, $expSkillId);
        if ($pack === null) {
            foreach (ccrm_marveen_skill_starter_templates() as $tpl) {
                if (strtolower((string)$tpl['id']) === strtolower($expSkillId)) {
                    $pack = $tpl;
                    break;
                }
            }
        }
        if ($pack === null) {
            http_response_code(404);
            echo json_encode(['success' => false, 'error' => "Skillset '{$expSkillId}' not found."]);
            exit;
        }
        $safeBase = preg_replace('/[^a-zA-Z0-9_-]/', '-', (string)$pack['id']) ?: 'skillset';
        if ($expFormat === 'json') {
            header('Content-Type: application/json; charset=UTF-8');
            header('Content-Disposition: attachment; filename="' . $safeBase . '-skillset.json"');
            echo json_encode($pack, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n";
            exit;
        }
        $zipBytes = ccrm_marveen_export_skillset_zip($pack);
        header('Content-Type: application/zip');
        header('Content-Disposition: attachment; filename="' . $safeBase . '-skillset.zip"');
        header('Content-Length: ' . strlen($zipBytes));
        echo $zipBytes;
        exit;
    }

    if ($method === 'GET' && $action === 'list') {
        $state = [];
        foreach ($pdo->query("SELECT * FROM `mail_sync_state`")->fetchAll(PDO::FETCH_ASSOC) as $st) {
            $state[$st['mailbox_key']][] = [
                'folder' => $st['folder'], 'lastUid' => (int)$st['last_uid'], 'backfillDone' => (bool)$st['backfill_done'],
                'filedCount' => (int)$st['filed_count'], 'lastRunAt' => $st['last_run_at'], 'lastError' => $st['last_error'],
            ];
        }
        $boxes = [];
        foreach ($pdo->query("SELECT * FROM `company_mailboxes` ORDER BY `name`")->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $boxes[] = ccrm_company_mailbox_public($r, $state['c:' . $r['id']] ?? []);
        }
        $users = [];
        foreach ($pdo->query("SELECT `id`, `name`, `email` FROM `users` ORDER BY `name`")->fetchAll(PDO::FETCH_ASSOC) as $u) {
            if (isset($state['u:' . $u['id']])) {
                $users[] = ['id' => $u['id'], 'name' => $u['name'], 'email' => $u['email'], 'folders' => $state['u:' . $u['id']]];
            }
        }
        // The warning about the missing IMAP extension only matters where a mailbox needs it.
        $needsImap = false;
        foreach ($boxes as $b) {
            if (in_array($b['connectorType'] ?? 'smtp', CCRM_EMAIL_CONNECTOR_TYPES, true)
                && ($b['settings']['provider'] ?? 'smtp') !== 'microsoft365') { $needsImap = true; break; }
        }
        echo json_encode([
            'success' => true,
            'mailboxes' => $boxes,
            'userMailboxes' => $users,
            'imapAvailable' => ccrm_imap_available() || !$needsImap,
            'environment' => ccrm_marveen_detect_env(),
            'skills' => ccrm_marveen_list_skills($pdo),
            'starterTemplates' => ccrm_marveen_skill_starter_templates(),
        ]);
        exit;
    }

    if ($method === 'GET' && $action === 'chat_interface_media') {
        $cid = trim((string)($_GET['id'] ?? ''));
        $file = trim((string)($_GET['file'] ?? ''));
        if ($cid === '' || $file === '') {
            http_response_code(400);
            echo json_encode(['success' => false, 'error' => 'id and file are required.']);
            exit;
        }
        $q = $pdo->prepare("SELECT * FROM `company_mailboxes` WHERE `id` = ? LIMIT 1");
        $q->execute([$cid]);
        $row = $q->fetch(PDO::FETCH_ASSOC) ?: null;
        if (!$row) {
            http_response_code(404);
            echo json_encode(['success' => false, 'error' => 'Connector not found.']);
            exit;
        }
        $settings = ccrm_company_mailbox_settings($row);
        $userIds = ccrm_normalize_user_ids($settings['userIds'] ?? null, $row['owner_user_id'] ?? null);
        $callerId = (string)($sessionUser['id'] ?? '');
        $isAdmin = strtolower((string)($sessionUser['role'] ?? '')) === 'admin';
        if (!$isAdmin && !empty($userIds) && !in_array($callerId, $userIds, true)) {
            http_response_code(403);
            echo json_encode(['success' => false, 'error' => 'You are not assigned to this Chat Interface connector.']);
            exit;
        }
        ccrm_marveen_chat_interface_stream_media($cid, $file);
    }

    if ($method !== 'POST') {
        http_response_code(405);
        echo json_encode(['success' => false, 'error' => 'Method not allowed.']);
        exit;
    }

    $stored = null;
    $id = trim((string)($input['id'] ?? ''));
    if ($id !== '') {
        $q = $pdo->prepare("SELECT * FROM `company_mailboxes` WHERE `id` = ?");
        $q->execute([$id]);
        $stored = $q->fetch(PDO::FETCH_ASSOC) ?: null;
    }

    if (in_array($action, ['skillset_upload', 'skillset_assign', 'skillset_file_save'], true)) {
        $isAdminUser = strtolower((string)($sessionUser['role'] ?? '')) === 'admin';
        $callerUid = (string)($sessionUser['id'] ?? '');
        if ($stored) {
            $stSettings = ccrm_company_mailbox_settings($stored);
            $stUsers = ccrm_normalize_user_ids($stSettings['userIds'] ?? null, $stored['owner_user_id'] ?? null);
            if (!$isAdminUser && !empty($stUsers) && !in_array($callerUid, $stUsers, true)) {
                http_response_code(403);
                echo json_encode(['success' => false, 'error' => 'You are not assigned to this AI connector.']);
                exit;
            }
            $stored['settings'] = $stSettings;
        } elseif (!$isAdminUser) {
            http_response_code(403);
            echo json_encode(['success' => false, 'error' => 'Administrator permission required.']);
            exit;
        }

        $targetSub = trim((string)($input['subagentId'] ?? ''));
        $cleanTargetSub = ($targetSub !== '' && $targetSub !== 'main') ? $targetSub : null;

        if ($action === 'skillset_upload') {
            $rawBytes = '';
            $fileName = trim((string)($input['fileName'] ?? ''));
            if (!empty($_FILES['file']) && is_array($_FILES['file'])) {
                $upErr = (int)($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE);
                if ($upErr !== UPLOAD_ERR_OK) {
                    throw new \InvalidArgumentException('File upload failed (error code ' . $upErr . ').');
                }
                $tmpPath = (string)($_FILES['file']['tmp_name'] ?? '');
                if ($tmpPath === '' || !is_uploaded_file($tmpPath)) {
                    throw new \InvalidArgumentException('Uploaded file buffer is missing.');
                }
                $rawBytes = (string)file_get_contents($tmpPath);
                if ($fileName === '') {
                    $fileName = (string)($_FILES['file']['name'] ?? 'skillset.zip');
                }
            } elseif (!empty($input['base64'])) {
                $decodedB64 = base64_decode((string)$input['base64'], true);
                if (!is_string($decodedB64) || $decodedB64 === '') {
                    throw new \InvalidArgumentException('Invalid base64 Skillset payload.');
                }
                $rawBytes = $decodedB64;
            } elseif (isset($input['content'])) {
                $rawBytes = (string)$input['content'];
            } else {
                throw new \InvalidArgumentException('No Skillset file (.zip, .json, or .md) provided.');
            }

            $parsedPack = ccrm_marveen_parse_skillset_upload($rawBytes, $fileName);
            $savedSkill = ccrm_marveen_save_skill($pdo, $parsedPack);

            $shouldAttach = !array_key_exists('attach', $input) || !empty($input['attach']);
            if ($stored && $shouldAttach) {
                if ($cleanTargetSub !== null) {
                    foreach (ccrm_marveen_list_subagents($pdo, $stored) as $exSub) {
                        if (($exSub['id'] ?? '') === $cleanTargetSub) {
                            $exSub['subagentId'] = $cleanTargetSub;
                            $exSub['skillPackId'] = $savedSkill['id'];
                            ccrm_marveen_save_subagent($pdo, $id, $exSub);
                            break;
                        }
                    }
                } else {
                    $newSettings = $stored['settings'];
                    $newSettings['skillPackId'] = $savedSkill['id'];
                    $blob = json_encode(ccrm_encrypt_config_secrets($newSettings, ccrm_email_secret_keys()), JSON_UNESCAPED_UNICODE);
                    $pdo->prepare("UPDATE `company_mailboxes` SET `settings_json` = ? WHERE `id` = ?")->execute([$blob, $id]);
                    $stored['settings'] = $newSettings;
                    $stored['settings_json'] = $blob;
                }
            }

            $resp = [
                'success' => true,
                'skill' => $savedSkill,
                'skills' => ccrm_marveen_list_skills($pdo),
                'starterTemplates' => ccrm_marveen_skill_starter_templates(),
            ];
            if ($stored) {
                $resp = array_merge($resp, ccrm_marveen_get_connector_state($pdo, $stored, $cleanTargetSub));
            }
            echo json_encode($resp);
            exit;
        }

        if ($action === 'skillset_assign') {
            if (!$stored) {
                throw new \InvalidArgumentException('Connector not found.');
            }
            $nextSkillId = trim((string)($input['skillPackId'] ?? ($input['skillId'] ?? '')));
            if ($cleanTargetSub !== null) {
                foreach (ccrm_marveen_list_subagents($pdo, $stored) as $exSub) {
                    if (($exSub['id'] ?? '') === $cleanTargetSub) {
                        $exSub['subagentId'] = $cleanTargetSub;
                        $exSub['skillPackId'] = $nextSkillId;
                        ccrm_marveen_save_subagent($pdo, $id, $exSub);
                        break;
                    }
                }
            } else {
                $newSettings = $stored['settings'];
                $newSettings['skillPackId'] = $nextSkillId;
                $blob = json_encode(ccrm_encrypt_config_secrets($newSettings, ccrm_email_secret_keys()), JSON_UNESCAPED_UNICODE);
                $pdo->prepare("UPDATE `company_mailboxes` SET `settings_json` = ? WHERE `id` = ?")->execute([$blob, $id]);
                $stored['settings'] = $newSettings;
                $stored['settings_json'] = $blob;
            }
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $cleanTargetSub);
            echo json_encode(array_merge(['success' => true], $state));
            exit;
        }

        if ($action === 'skillset_file_save') {
            $editSkillId = trim((string)($input['skillId'] ?? ''));
            $fileKey = trim((string)($input['fileKey'] ?? ''));
            $fileContent = (string)($input['content'] ?? '');
            $fileDelete = !empty($input['delete']);
            $fileTitle = trim((string)($input['title'] ?? ''));
            if ($editSkillId === '' || $fileKey === '') {
                throw new \InvalidArgumentException('skillId and fileKey are required.');
            }
            $updatedSkill = ccrm_marveen_update_skillset_file($pdo, $editSkillId, $fileKey, $fileContent, $fileDelete, $fileTitle);
            $resp = [
                'success' => true,
                'skill' => $updatedSkill,
                'skills' => ccrm_marveen_list_skills($pdo),
                'starterTemplates' => ccrm_marveen_skill_starter_templates(),
            ];
            if ($stored) {
                $resp = array_merge($resp, ccrm_marveen_get_connector_state($pdo, $stored, $cleanTargetSub));
            }
            echo json_encode($resp);
            exit;
        }
    }

    if ($action === 'agent_install_cli') {
        $provider = strtolower(trim((string)($input['connectorType'] ?? 'claude')));
        $res = ccrm_marveen_install_cli($provider);
        echo json_encode(array_merge(['success' => !empty($res['ok']), 'environment' => ccrm_marveen_detect_env()], $res));
        exit;
    }

    if ($action === 'wa_qr_start') {
        $rawAccId = trim((string)($input['accountId'] ?? ($id ?: ('wa-' . substr(bin2hex(random_bytes(4)), 0, 8)))));
        $reset = !array_key_exists('reset', $input) || !empty($input['reset']);
        $res = ccrm_waai_qr_start($rawAccId, $reset);
        echo json_encode(array_merge(['success' => !empty($res['ok'])], $res));
        exit;
    }

    if ($action === 'wa_qr_poll') {
        $rawAccId = trim((string)($input['accountId'] ?? ($id ?: '')));
        if ($rawAccId === '') {
            echo json_encode(['success' => false, 'error' => 'accountId is required.']);
            exit;
        }
        $res = ccrm_waai_qr_poll($rawAccId);
        if (($res['status'] ?? '') === 'connected' && $stored) {
            $oldSettings = ccrm_company_mailbox_settings($stored);
            $oldSettings['waAccountId'] = (string)($res['accountId'] ?? $rawAccId);
            $oldSettings['waStatus'] = 'connected';
            $blob = json_encode(ccrm_encrypt_config_secrets($oldSettings, ccrm_email_secret_keys()), JSON_UNESCAPED_UNICODE);
            $newAddr = (string)$stored['address'];
            if ((!empty($res['phone'])) && ($newAddr === '' || str_starts_with($newAddr, 'whatsapp:'))) {
                $newAddr = (string)$res['phone'];
            }
            $pdo->prepare("UPDATE `company_mailboxes` SET `address` = ?, `settings_json` = ?, `last_success_at` = NOW(), `last_error` = NULL WHERE `id` = ?")
                ->execute([$newAddr, $blob, $id]);
        }
        echo json_encode(array_merge(['success' => !empty($res['ok'])], $res));
        exit;
    }

    if ($action === 'wa_qr_stop') {
        $rawAccId = trim((string)($input['accountId'] ?? ($id ?: '')));
        $res = $rawAccId !== '' ? ccrm_waai_qr_stop($rawAccId) : ['ok' => true];
        echo json_encode(array_merge(['success' => true], $res));
        exit;
    }

    if (in_array($action, ['wa_chats', 'wa_send', 'wa_resync', 'wa_agent_takeover'], true)) {
        if (!$stored) throw new \InvalidArgumentException('WhatsApp connector not found.');
        $settings = ccrm_company_mailbox_settings($stored);
        $userIds = ccrm_normalize_user_ids($settings['userIds'] ?? null, $stored['owner_user_id'] ?? null);
        $callerId = (string)($sessionUser['id'] ?? '');
        $isAdmin = strtolower((string)($sessionUser['role'] ?? '')) === 'admin';
        if (!$isAdmin && !empty($userIds) && !in_array($callerId, $userIds, true)) {
            http_response_code(403);
            echo json_encode(['success' => false, 'error' => 'You are not assigned to this WhatsApp connector.']);
            exit;
        }
        $stored['settings'] = $settings;

        if ($action === 'wa_chats') {
            $res = ccrm_waai_get_chats($stored);
            $pollStampFile = ccrm_marveen_storage_root() . '/.last_trigger_poll';
            $lastPollTs = is_file($pollStampFile) ? (int)@filemtime($pollStampFile) : 0;
            $runGlobalTick = (time() - $lastPollTs) >= 15;
            if ($runGlobalTick) {
                @file_put_contents($pollStampFile, (string)time());
            }
            try {
                // Always inspect this connector's freshly synced store.json ($0 local read unless a new incoming message arrived)
                $trigRes = ccrm_marveen_process_event_triggers($pdo, $runGlobalTick ? null : $id);
                if (!empty($trigRes['fired'])) {
                    $res = ccrm_waai_get_chats($stored);
                }
            } catch (\Throwable $e) {
                // Non-fatal background trigger check
            }
            echo json_encode(array_merge(['success' => true], $res));
            exit;
        }

        if ($action === 'wa_agent_takeover') {
            $chatId = trim((string)($input['chatId'] ?? ''));
            $chatName = trim((string)($input['chatName'] ?? $chatId));
            $mode = trim((string)($input['mode'] ?? 'active'));
            $agentConnectorId = trim((string)($input['agentConnectorId'] ?? ''));
            $subagentId = trim((string)($input['subagentId'] ?? '')) ?: null;
            if ($chatId === '') {
                throw new \InvalidArgumentException('chatId is required.');
            }
            $author = (string)($sessionUser['name'] ?? 'User');
            $res = ccrm_waai_set_chat_agent_takeover(
                $pdo,
                $stored,
                $chatId,
                $chatName,
                $mode,
                $agentConnectorId,
                $subagentId,
                $author
            );
            echo json_encode(array_merge(['success' => true], $res));
            exit;
        }

        if ($action === 'wa_resync') {
            $resyncChatId = trim((string)($input['chatId'] ?? ''));
            $res = ccrm_waai_resync_chats($stored, $resyncChatId);
            try {
                $trigRes = ccrm_marveen_process_event_triggers($pdo, $id);
                if (!empty($trigRes['fired'])) {
                    $res = ccrm_waai_get_chats($stored);
                }
            } catch (\Throwable $e) {}
            echo json_encode(array_merge(['success' => true], $res));
            exit;
        }

        // $action === 'wa_send'
        $chatId = trim((string)($input['chatId'] ?? ''));
        $text = trim((string)($input['text'] ?? ''));
        if ($chatId === '' || $text === '') {
            throw new \InvalidArgumentException('chatId and text are required.');
        }
        $author = (string)($sessionUser['name'] ?? 'User');
        $res = ccrm_waai_send_message($stored, $chatId, $text, $author);
        echo json_encode(array_merge(['success' => !empty($res['ok'])], $res));
        exit;
    }

    if (in_array($action, [
        'chat_interface_state',
        'chat_interface_thread_create',
        'chat_interface_send',
        'chat_interface_upload',
        'chat_interface_mode',
        'chat_interface_thread_reset',
        'chat_interface_thread_delete',
    ], true)) {
        if (!$stored) {
            throw new \InvalidArgumentException('Chat Interface connector not found.');
        }
        $settings = ccrm_company_mailbox_settings($stored);
        $userIds = ccrm_normalize_user_ids($settings['userIds'] ?? null, $stored['owner_user_id'] ?? null);
        $callerId = (string)($sessionUser['id'] ?? '');
        $callerName = (string)($sessionUser['name'] ?? 'Coordinator');
        $isAdmin = strtolower((string)($sessionUser['role'] ?? '')) === 'admin';
        if (!$isAdmin && !empty($userIds) && !in_array($callerId, $userIds, true)) {
            http_response_code(403);
            echo json_encode(['success' => false, 'error' => 'You are not assigned to this Chat Interface connector.']);
            exit;
        }
        $stored['settings'] = $settings;

        if ($action === 'chat_interface_upload') {
            $threadId = trim((string)($input['threadId'] ?? ($_POST['threadId'] ?? '')));
            if ($threadId === '' || empty($_FILES['file'])) {
                throw new \InvalidArgumentException('threadId and file are required.');
            }
            $store = ccrm_marveen_chat_interface_store_read($id);
            if (!isset($store['threads'][$threadId])) {
                throw new \InvalidArgumentException('Chat thread not found.');
            }
            $att = ccrm_marveen_chat_interface_save_upload($id, $_FILES['file']);
            $att['url'] = '/api/company_mailboxes.php?action=chat_interface_media&id='
                . rawurlencode($id) . '&file=' . rawurlencode((string)$att['storageName']);
            echo json_encode(['success' => true, 'attachment' => $att]);
            exit;
        }

        if ($action === 'chat_interface_thread_create') {
            $created = ccrm_marveen_chat_interface_create_thread($pdo, $stored, $input, 'simulator');
            $state = ccrm_marveen_chat_interface_get_state($pdo, $stored);
            echo json_encode(array_merge([
                'success' => true,
                'threadId' => $created['thread']['id'],
            ], $state));
            exit;
        }

        if ($action === 'chat_interface_mode') {
            $threadId = trim((string)($input['threadId'] ?? ''));
            $mode = trim((string)($input['mode'] ?? ''));
            ccrm_marveen_chat_interface_set_mode($id, $threadId, $mode);
            $state = ccrm_marveen_chat_interface_get_state($pdo, $stored);
            echo json_encode(array_merge(['success' => true], $state));
            exit;
        }

        if ($action === 'chat_interface_thread_reset') {
            $threadId = trim((string)($input['threadId'] ?? ''));
            ccrm_marveen_chat_interface_reset_thread($pdo, $stored, $threadId);
            $state = ccrm_marveen_chat_interface_get_state($pdo, $stored);
            echo json_encode(array_merge(['success' => true], $state));
            exit;
        }

        if ($action === 'chat_interface_thread_delete') {
            $threadId = trim((string)($input['threadId'] ?? ''));
            ccrm_marveen_chat_interface_delete_thread($pdo, $stored, $threadId);
            $state = ccrm_marveen_chat_interface_get_state($pdo, $stored);
            echo json_encode(array_merge(['success' => true], $state));
            exit;
        }

        if ($action === 'chat_interface_send') {
            $threadId = trim((string)($input['threadId'] ?? ''));
            $text = (string)($input['text'] ?? '');
            $atts = is_array($input['attachments'] ?? null) ? $input['attachments'] : [];
            $store = ccrm_marveen_chat_interface_store_read($id);
            $targetThread = $store['threads'][$threadId] ?? null;
            if (!is_array($targetThread)) {
                throw new \InvalidArgumentException('Chat thread not found.');
            }
            // In Communications: replying to an external visitor thread acts as a Human Coordinator;
            // posting in a simulator thread acts as the Visitor so the user can test the AI Agent cleanly.
            $senderRole = (($targetThread['kind'] ?? 'simulator') === 'visitor') ? 'coordinator' : 'visitor';
            $author = $senderRole === 'coordinator' ? $callerName : (string)($targetThread['name'] ?? $callerName);
            $sendRes = ccrm_marveen_chat_interface_send($pdo, $stored, $threadId, $senderRole, $author, $text, $atts, $callerId);
            $state = ccrm_marveen_chat_interface_get_state($pdo, $stored);
            echo json_encode(array_merge([
                'success' => true,
                'assistantMessage' => $sendRes['assistantMessage'] ?? null,
            ], $state));
            exit;
        }

        // $action === 'chat_interface_state'
        $state = ccrm_marveen_chat_interface_get_state($pdo, $stored);
        echo json_encode(array_merge(['success' => true], $state));
        exit;
    }

    if ($action === 'agent_login_start') {
        $provider = strtolower(trim((string)($input['connectorType'] ?? 'claude')));
        $endpoint = trim((string)($input['agentEndpoint'] ?? ''));
        $res = ccrm_marveen_login_start($id ?: ('draft-' . $provider), $provider, $endpoint);
        echo json_encode(array_merge(['success' => !empty($res['ok'])], $res));
        exit;
    }

    if ($action === 'agent_login_code') {
        $provider = strtolower(trim((string)($input['connectorType'] ?? 'claude')));
        $code = trim((string)($input['code'] ?? ''));
        $endpoint = trim((string)($input['agentEndpoint'] ?? ''));
        $res = ccrm_marveen_login_submit_code($id ?: ('draft-' . $provider), $provider, $code, $endpoint);
        if (!empty($res['ok']) && !empty($res['token'])) {
            $callerUid = (string)($sessionUser['id'] ?? '');
            $mcpKey = $callerUid !== '' ? ccrm_marveen_ensure_user_mcp_key($pdo, $callerUid) : 'provisioned';
            ccrm_marveen_ensure_worker_dir(
                $id ?: ('draft-' . $provider),
                $provider,
                (string)$res['token'],
                ccrm_marveen_internal_mcp_url(),
                $mcpKey
            );
            if ($stored) {
                $oldSettings = ccrm_company_mailbox_settings($stored);
                $oldSettings['subscriptionToken'] = (string)$res['token'];
                if (!empty($res['account'])) {
                    $oldSettings['subscriptionAccount'] = (string)$res['account'];
                }
                $blob = json_encode(ccrm_encrypt_config_secrets($oldSettings, ccrm_email_secret_keys()), JSON_UNESCAPED_UNICODE);
                $pdo->prepare("UPDATE `company_mailboxes` SET `settings_json` = ?, `last_success_at` = NOW(), `last_error` = NULL WHERE `id` = ?")
                    ->execute([$blob, $id]);
                // Clear cached probe verification stamps so the next live probe re-checks the new session
                $stampDir = ccrm_marveen_storage_root() . '/verified';
                if (is_dir($stampDir)) {
                    foreach (@glob($stampDir . '/*.ok') ?: [] as $sf) {
                        @unlink($sf);
                    }
                }
            }
        }
        // Never leak the raw token back in plaintext if already persisted; return masked indicator + token for unsaved drafts
        $out = [
            'success' => !empty($res['ok']),
            'ok' => !empty($res['ok']),
            'verified' => !empty($res['verified']),
            'token' => $stored ? CCRM_SECRET_MASK : ($res['token'] ?? ''),
            'account' => (string)($res['account'] ?? ''),
            'mode' => (string)($res['mode'] ?? ''),
            'error' => $res['error'] ?? null,
        ];
        echo json_encode($out);
        exit;
    }

    if ($action === 'agent_logout') {
        $provider = strtolower(trim((string)($input['connectorType'] ?? ($stored ? ccrm_infer_connector_type(ccrm_company_mailbox_settings($stored), (string)($stored['address'] ?? '')) : 'antigravity'))));
        $res = ccrm_marveen_logout($id ?: ('draft-' . $provider), $provider);
        if ($stored) {
            $oldSettings = ccrm_company_mailbox_settings($stored);
            $oldSettings['subscriptionToken'] = '';
            $oldSettings['subscriptionAccount'] = '';
            $blob = json_encode(ccrm_encrypt_config_secrets($oldSettings, ccrm_email_secret_keys()), JSON_UNESCAPED_UNICODE);
            $pdo->prepare("UPDATE `company_mailboxes` SET `settings_json` = ?, `last_error` = NULL WHERE `id` = ?")
                ->execute([$blob, $id]);
        }
        echo json_encode(['success' => !empty($res['ok']), 'ok' => !empty($res['ok'])]);
        exit;
    }

    if (in_array($action, [
        'agent_state',
        'agent_memory_save',
        'agent_artifact_save',
        'agent_artifact_delete',
        'agent_subagent_save',
        'agent_subagent_delete',
        'agent_task_save',
        'agent_task_delete',
        'agent_task_run',
        'agent_autonomous_save',
        'agent_trigger_save',
        'agent_trigger_delete',
        'agent_trigger_test',
        'agent_skills_list',
        'agent_skill_save',
        'agent_skill_delete',
        'agent_skill_import',
        'agent_followup_save',
        'agent_followup_cancel',
        'agent_heartbeat',
        'agent_chat_clear',
        'agent_model_save',
        'agent_run',
    ], true)) {
        if ($action === 'agent_heartbeat' && $id === '') {
            $hb = ccrm_marveen_run_autonomous_ticks($pdo, null, null);
            echo json_encode(array_merge(['success' => true], $hb));
            exit;
        }
        if (!$stored) throw new \InvalidArgumentException('Connector not found.');
        $settings = ccrm_company_mailbox_settings($stored);
        $userIds = ccrm_normalize_user_ids($settings['userIds'] ?? null, $stored['owner_user_id'] ?? null);
        $callerId = (string)($sessionUser['id'] ?? '');
        $isAdmin = strtolower((string)($sessionUser['role'] ?? '')) === 'admin';
        if (!$isAdmin && !empty($userIds) && !in_array($callerId, $userIds, true)) {
            http_response_code(403);
            echo json_encode(['success' => false, 'error' => 'You are not assigned to this AI connector.']);
            exit;
        }
        $stored['settings'] = $settings;
        $provider = (string)($settings['connectorType'] ?? 'antigravity');

        // Ensure MCP key + worker dir + memory.md are provisioned immediately
        $mcpKey = $callerId !== '' ? ccrm_marveen_ensure_user_mcp_key($pdo, $callerId) : 'provisioned';
        ccrm_marveen_ensure_worker_dir(
            $id,
            $provider,
            (string)(($settings['apiKey'] ?? '') !== '' ? $settings['apiKey'] : ($settings['subscriptionToken'] ?? '')),
            ccrm_marveen_internal_mcp_url(),
            $mcpKey
        );

        $activeSubId = trim((string)($input['subagentId'] ?? ($_GET['subagentId'] ?? '')));
        $scopedSubId = ($activeSubId !== '' && $activeSubId !== 'main') ? $activeSubId : null;

        if ($action === 'agent_state') {
            $pollStampFile = ccrm_marveen_storage_root() . '/.last_trigger_poll';
            $lastPollTs = is_file($pollStampFile) ? (int)@filemtime($pollStampFile) : 0;
            if ((time() - $lastPollTs) >= 15) {
                @file_put_contents($pollStampFile, (string)time());
                try {
                    ccrm_marveen_process_event_triggers($pdo);
                } catch (\Throwable $e) {
                    // Non-fatal background trigger check
                }
            }
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true], $state));
            exit;
        }

        if ($action === 'agent_memory_save') {
            $memContent = (string)($input['memoryMd'] ?? '');
            $saved = ccrm_marveen_save_memory($pdo, $id, $memContent, $scopedSubId);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true, 'saved' => $saved], $state));
            exit;
        }

        if ($action === 'agent_artifact_save') {
            $art = ccrm_marveen_save_artifact($pdo, $id, $input);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true, 'artifact' => $art], $state));
            exit;
        }

        if ($action === 'agent_artifact_delete') {
            $artId = trim((string)($input['artifactId'] ?? ($input['name'] ?? '')));
            ccrm_marveen_delete_artifact($pdo, $id, $artId);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true], $state));
            exit;
        }

        if ($action === 'agent_subagent_save') {
            $sub = ccrm_marveen_save_subagent($pdo, $id, $input);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true, 'subagent' => $sub], $state));
            exit;
        }

        if ($action === 'agent_subagent_delete') {
            $delSubId = trim((string)($input['subagentId'] ?? ''));
            ccrm_marveen_delete_subagent($pdo, $id, $delSubId);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, null);
            echo json_encode(array_merge(['success' => true], $state));
            exit;
        }

        if ($action === 'agent_task_save') {
            $task = ccrm_marveen_save_task($pdo, $id, $input);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true, 'task' => $task], $state));
            exit;
        }

        if ($action === 'agent_task_delete') {
            $taskId = trim((string)($input['taskId'] ?? ''));
            ccrm_marveen_delete_task($pdo, $id, $taskId);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true], $state));
            exit;
        }

        if ($action === 'agent_autonomous_save') {
            $autoCfg = ccrm_marveen_save_autonomous_config($pdo, $id, $input);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true, 'autonomousMode' => $autoCfg], $state));
            exit;
        }

        if ($action === 'agent_trigger_save') {
            $trig = ccrm_marveen_save_trigger($pdo, $id, $input);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true, 'trigger' => $trig], $state));
            exit;
        }

        if ($action === 'agent_trigger_delete') {
            $trigId = trim((string)($input['triggerId'] ?? ($input['id'] ?? '')));
            ccrm_marveen_delete_trigger($pdo, $id, $trigId);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true], $state));
            exit;
        }

        if ($action === 'agent_trigger_test') {
            $trigId = trim((string)($input['triggerId'] ?? ($input['id'] ?? '')));
            $testRes = ccrm_marveen_test_trigger($pdo, $stored, $trigId, $callerId);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => !empty($testRes['ok']), 'testResult' => $testRes], $state));
            exit;
        }

        if ($action === 'agent_skills_list') {
            echo json_encode([
                'success' => true,
                'skills' => ccrm_marveen_list_skills($pdo),
                'starterTemplates' => ccrm_marveen_skill_starter_templates(),
            ]);
            exit;
        }

        if ($action === 'agent_skill_save') {
            $skillPayload = is_array($input['skill'] ?? null) ? $input['skill'] : $input;
            $savedSkill = ccrm_marveen_save_skill($pdo, $skillPayload);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true, 'skill' => $savedSkill], $state));
            exit;
        }

        if ($action === 'agent_skill_delete') {
            $skillId = trim((string)($input['skillId'] ?? ''));
            $deleted = ccrm_marveen_delete_skill($pdo, $skillId);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => $deleted], $state));
            exit;
        }

        if ($action === 'agent_skill_import') {
            $rawContent = (string)($input['content'] ?? '');
            $parsed = ccrm_marveen_parse_skill_import($rawContent);
            $savedSkill = ccrm_marveen_save_skill($pdo, $parsed);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true, 'skill' => $savedSkill], $state));
            exit;
        }

        if ($action === 'agent_followup_save') {
            $fup = ccrm_marveen_save_followup($pdo, $id, $input);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true, 'followup' => $fup], $state));
            exit;
        }

        if ($action === 'agent_followup_cancel') {
            $fupId = trim((string)($input['followupId'] ?? ($input['id'] ?? '')));
            ccrm_marveen_cancel_followup($pdo, $id, $fupId);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true], $state));
            exit;
        }

        if ($action === 'agent_task_run' || $action === 'agent_heartbeat') {
            $forceTaskId = $action === 'agent_task_run' ? (trim((string)($input['taskId'] ?? '')) ?: '__autonomous__') : null;
            $hb = ccrm_marveen_run_autonomous_ticks($pdo, $id, $forceTaskId);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true, 'executed' => $hb['executed'] ?? []], $state));
            exit;
        }

        if ($action === 'agent_chat_clear') {
            ccrm_marveen_clear_chat_history($id, $scopedSubId);
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true], $state));
            exit;
        }

        if ($action === 'agent_model_save') {
            $nextModel = mb_substr(trim((string)($input['agentModel'] ?? '')), 0, 120, 'UTF-8');
            if ($scopedSubId !== null) {
                $foundSub = null;
                foreach (ccrm_marveen_list_subagents($pdo, $stored) as $exSub) {
                    if (($exSub['id'] ?? '') === $scopedSubId) {
                        $foundSub = $exSub;
                        break;
                    }
                }
                if ($foundSub === null) {
                    throw new \InvalidArgumentException('Subagent not found.');
                }
                $foundSub['subagentId'] = $scopedSubId;
                $foundSub['agentModel'] = $nextModel;
                ccrm_marveen_save_subagent($pdo, $id, $foundSub);
            } else {
                $newSettings = $stored['settings'];
                $newSettings['agentModel'] = $nextModel;
                $blob = json_encode(ccrm_encrypt_config_secrets($newSettings, ccrm_email_secret_keys()), JSON_UNESCAPED_UNICODE);
                $pdo->prepare("UPDATE `company_mailboxes` SET `settings_json` = ? WHERE `id` = ?")->execute([$blob, $id]);
                $stored['settings'] = $newSettings;
                $stored['settings_json'] = $blob;
            }
            $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);
            echo json_encode(array_merge(['success' => true], $state));
            exit;
        }

        // $action === 'agent_run'
        $prompt = trim((string)($input['prompt'] ?? ''));
        if ($prompt === '') throw new \InvalidArgumentException('Prompt is required.');

        $sandboxChannel = strtolower(trim((string)($input['sandboxChannel'] ?? 'whatsapp')));
        if (!in_array($sandboxChannel, ['whatsapp', 'messenger', 'whatsapp_group_sentry', 'admin_full_crm'], true)) {
            $sandboxChannel = 'whatsapp';
        }

        $userMsg = [
            'id' => 'u-' . uniqid('', false),
            'role' => 'user',
            'author' => (string)($sessionUser['name'] ?? 'User'),
            'subagentId' => $scopedSubId,
            'text' => $prompt,
            'timestamp' => date('H:i'),
            'createdAt' => gmdate('c'),
        ];
        ccrm_marveen_append_chat_message($id, $userMsg, $scopedSubId);

        $agentSkill = ccrm_marveen_resolve_agent_skill($pdo, $stored, $scopedSubId);
        $sandboxHarnessScope = null;
        $runPrompt = $prompt;
        if (
            $agentSkill !== null &&
            (($agentSkill['harness']['mode'] ?? '') === 'caller_isolated') &&
            $sandboxChannel !== 'admin_full_crm' &&
            function_exists('ccrm_marveen_build_harness_scope')
        ) {
            $isSimGroup = $sandboxChannel === 'whatsapp_group_sentry';
            $simConnType = $sandboxChannel === 'messenger' ? 'messenger' : 'whatsapp';
            $simChatMode = $isSimGroup ? 'sentry' : 'active';
            $safeUidDigits = substr(preg_replace('/\D+/', '', (string)crc32($callerId ?: 'admin')) . '99900011', 0, 12);
            $simChatId = $isSimGroup
                ? ('sandbox-grp-' . ($callerId ?: 'admin') . '@g.us')
                : ($simConnType === 'messenger'
                    ? ('sandbox-fb-' . ($callerId ?: 'admin'))
                    : ($safeUidDigits . '@s.whatsapp.net'));
            $priorChat = ccrm_marveen_get_chat_history($id, $scopedSubId);
            $transcriptLines = [];
            foreach (array_slice($priorChat, -20) as $pm) {
                $who = ($pm['role'] ?? '') === 'user' ? ((string)($sessionUser['name'] ?? 'Tester')) : 'Agent';
                $transcriptLines[] = "[{$pm['timestamp']}] {$who}: " . (string)($pm['text'] ?? '');
            }
            $sandboxTrig = [
                'id' => 'sandbox-' . $id,
                'name' => 'Agent Sandbox (' . strtoupper($sandboxChannel) . ')',
                'sourceType' => 'whatsapp',
                'sourceConnectorId' => 'sandbox-' . $id,
                'skillId' => (string)$agentSkill['id'],
                'harnessMode' => 'caller_isolated',
                'defaultDirectMode' => (string)($agentSkill['harness']['defaultDirectMode'] ?? 'active'),
                'defaultGroupMode' => (string)($agentSkill['harness']['defaultGroupMode'] ?? 'sentry'),
                'escalationAssignee' => (string)($agentSkill['harness']['escalationAssignee'] ?? ''),
                'autoReply' => !$isSimGroup,
                'instructions' => '',
            ];
            $sandboxCtx = [
                'isSandbox' => true,
                'sourceConnectorId' => 'sandbox-' . $id,
                'sourceConnectorType' => $simConnType,
                'chatId' => $simChatId,
                'chatName' => (string)($sessionUser['name'] ?? 'Sandbox Tester') . ' (' . strtoupper($sandboxChannel) . ')',
                'isGroup' => $isSimGroup,
                'chatMode' => $simChatMode,
                'latestMessageText' => $prompt,
                'conversationTranscript' => implode("\n", $transcriptLines),
            ];
            $sandboxHarnessScope = ccrm_marveen_build_harness_scope($pdo, $sandboxTrig, $sandboxCtx, $agentSkill);
            if ($sandboxHarnessScope !== null) {
                $runPrompt = "Incoming test message in " . strtoupper($sandboxChannel) . " sandbox:\n"
                    . $prompt
                    . "\n\nConversation context:\n```text\n" . implode("\n", $transcriptLines) . "\n```\n"
                    . ($isSimGroup
                        ? "\nIMPORTANT: SILENT SENTRY MODE is active. You have NO reply tool. Only call `create_caller_task` if this is a real emergency/operational problem; otherwise reply `[NO_ESCALATION]`."
                        : "\nIMPORTANT: Caller-Isolated Active Mode is active. Send your reply to the caller via `reply_to_current_chat` (or return your reply directly).");
            }
        }

        $runRes = ccrm_marveen_run_agent(
            $pdo,
            $stored,
            $callerId,
            $runPrompt,
            trim((string)($input['systemPrompt'] ?? '')),
            $scopedSubId,
            $sandboxHarnessScope
        );
        if (!empty($runRes['ok'])) {
            $pdo->prepare("UPDATE `company_mailboxes` SET `last_run_at` = NOW(), `last_success_at` = NOW(), `last_error` = NULL WHERE `id` = ?")->execute([$id]);
        }

        $sandboxReplies = is_array($runRes['harnessScope']['sandboxReplies'] ?? null)
            ? array_values(array_filter(array_map('trim', $runRes['harnessScope']['sandboxReplies'])))
            : [];
        $resolvedText = !empty($sandboxReplies)
            ? implode("\n\n", $sandboxReplies)
            : (string)($runRes['text'] ?? 'Completed via CCRM MCP.');
        $runRes['text'] = $resolvedText;

        $botMsg = [
            'id' => 'a-' . uniqid('', false),
            'role' => 'assistant',
            'subagentId' => $scopedSubId,
            'text' => !empty($runRes['ok'])
                ? $resolvedText
                : ('⚠️ ' . (string)($runRes['error'] ?? 'Agent execution failed.')),
            'steps' => $runRes['steps'] ?? [],
            'timestamp' => date('H:i'),
            'createdAt' => gmdate('c'),
        ];
        ccrm_marveen_append_chat_message($id, $botMsg, $scopedSubId);
        $state = ccrm_marveen_get_connector_state($pdo, $stored, $scopedSubId);

        echo json_encode(array_merge(['success' => !empty($runRes['ok'])], $runRes, $state));
        exit;
    }

    if ($action === 'delete') {
        if (!$stored) throw new \InvalidArgumentException('Connector not found.');
        $pdo->prepare("DELETE FROM `company_mailboxes` WHERE `id` = ?")->execute([$id]);
        $pdo->prepare("DELETE FROM `mail_sync_state` WHERE `mailbox_key` = ?")->execute(['c:' . $id]);
        ccrm_sync_whatsapp_users_to_integration($pdo);
        ccrm_audit_log($pdo, $sessionUser, 'company_mailbox.delete', 'Company connector ' . $stored['address'] . ' removed');
        echo json_encode(['success' => true]);
        exit;
    }

    if ($action === 'run') {
        if (!$stored) throw new \InvalidArgumentException('Mailbox not found.');
        $r = ccrm_run_mail_filing($pdo, ['only' => 'c:' . $id, 'max_seconds' => 25, 'max_messages' => 100]);
        echo json_encode(['success' => true, 'run' => $r['mailboxes']['c:' . $id] ?? $r]);
        exit;
    }

    if ($action === 'botman_register_webhook') {
        $rawAddress = strtolower(trim((string)($input['address'] ?? '')));
        $rawOwner = trim((string)($input['ownerUserId'] ?? ''));
        $rawSettings = is_array($input['settings'] ?? null) ? $input['settings'] : $input;
        if (isset($input['connectorType'])) {
            $rawSettings['connectorType'] = $input['connectorType'];
        }
        $settings = ccrm_company_mailbox_clean($rawSettings, $rawAddress, $rawOwner);
        if ($stored) {
            $old = ccrm_company_mailbox_settings($stored);
            $settings = ccrm_merge_secrets($settings, $old, ccrm_email_secret_keys());
        }
        $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
        $host = $_SERVER['HTTP_HOST'] ?? 'localhost:8085';
        $webhookUrl = trim((string)($input['webhookUrl'] ?? ''));
        if ($webhookUrl === '') {
            $webhookUrl = $scheme . '://' . $host . '/api/botman_webhook.php?connector_id=' . urlencode($id ?: 'draft') . '&driver=' . urlencode((string)$settings['connectorType']);
        }
        $rowForReg = $stored ?: ['id' => $id ?: 'draft', 'connectorType' => $settings['connectorType']];
        $rowForReg['settings'] = $settings;
        $reg = ccrm_botman_register_webhook($rowForReg, $webhookUrl, $pdo);
        echo json_encode(array_merge(['success' => !empty($reg['ok']), 'webhookUrl' => $webhookUrl], $reg));
        exit;
    }

    if ($action === 'save' || $action === 'test') {
        $rawAddress = strtolower(trim((string)($input['address'] ?? '')));
        $rawOwner = trim((string)($input['ownerUserId'] ?? ''));
        $rawSettings = is_array($input['settings'] ?? null) ? $input['settings'] : $input;
        if (isset($input['userIds']) && is_array($input['userIds'])) {
            $rawSettings['userIds'] = $input['userIds'];
        }
        if (isset($input['connectorType'])) {
            $rawSettings['connectorType'] = $input['connectorType'];
        }
        $settings = ccrm_company_mailbox_clean($rawSettings, $rawAddress, $rawOwner);
        $connectorType = $settings['connectorType'];

        // A password the browser echoes back masked (or leaves out) keeps the stored one. It is only
        // reused for the host it was saved for (the same rule the personal "test connection" applies).
        $isGraph = ($settings['provider'] ?? '') === 'microsoft365';
        if ($isGraph) {
            // The sign-in (account and tokens) belongs to the stored profile and survives a save.
            $old = $stored ? ccrm_company_mailbox_settings($stored) : [];
            if (($old['provider'] ?? '') === 'microsoft365') {
                foreach (['graphAccount', 'graphRefreshToken', 'graphAccessToken'] as $keep) {
                    if (isset($old[$keep])) $settings[$keep] = $old[$keep];
                }
            }
        } elseif ($stored) {
            $old = ccrm_company_mailbox_settings($stored);
            if (in_array($connectorType, CCRM_EMAIL_CONNECTOR_TYPES, true)) {
                $sameTarget = true;
                foreach (['provider', 'imapHost', 'imapPort', 'smtpHost', 'smtpPort', 'imapUsername', 'smtpUsername', 'exchangeUrl'] as $pin) {
                    if (strtolower(trim((string)($settings[$pin] ?? ''))) !== strtolower(trim((string)($old[$pin] ?? '')))) {
                        $sameTarget = false;
                        break;
                    }
                }
                if ($sameTarget) {
                    $settings = ccrm_merge_secrets($settings, $old, ccrm_email_secret_keys());
                } else {
                    foreach (['imapPassword', 'smtpPassword'] as $k) {
                        if (($settings[$k] ?? '') === CCRM_SECRET_MASK || ($settings[$k] ?? '') === '') {
                            throw new \InvalidArgumentException('Please re-enter the password when changing the server, port or account.');
                        }
                    }
                }
            } else {
                $settings = ccrm_merge_secrets($settings, $old, ccrm_email_secret_keys());
                if (($settings['subscriptionAccount'] ?? '') === '' && !empty($old['subscriptionAccount']) && !empty($settings['subscriptionToken'])) {
                    $settings['subscriptionAccount'] = (string)$old['subscriptionAccount'];
                } elseif (empty($settings['subscriptionToken'])) {
                    $settings['subscriptionAccount'] = '';
                }
            }
        }
        if (!$isGraph) {
            ccrm_company_mailbox_validate($settings);
        }

        if ($action === 'test') {
            if ($isGraph) {
                if (!$stored || !ccrm_graph_is_connected($settings)) {
                    echo json_encode(['success' => false, 'error' => 'This mailbox is not signed in with Microsoft yet.']);
                    exit;
                }
                echo json_encode(ccrm_graph_test(ccrm_graph_mailbox($pdo, 'company', $id, $settings, (string)$stored['address'])));
                exit;
            }
            if (in_array($connectorType, CCRM_AGENT_CONNECTOR_TYPES, true)) {
                $cred = trim((string)($settings['apiKey'] ?? '')) !== ''
                    ? (string)$settings['apiKey']
                    : (string)($settings['subscriptionToken'] ?? '');
                $probe = ccrm_marveen_live_probe(
                    $id ?: 'test',
                    $connectorType,
                    $cred,
                    (string)($settings['agentEndpoint'] ?? ''),
                    (string)($settings['agentModel'] ?? '')
                );
                echo json_encode([
                    'success' => !empty($probe['ok']),
                    'imap' => ['ok' => !empty($probe['ok']), 'error' => $probe['error'] ?? null],
                    'smtp' => ['ok' => !empty($probe['ok']), 'error' => null],
                    'detail' => $probe['detail'] ?? null,
                    'error' => $probe['error'] ?? null,
                ]);
                exit;
            }
            if ($connectorType === 'chat_interface') {
                $linkedId = trim((string)($settings['linkedAgentId'] ?? ''));
                $rowForCheck = ['id' => $id ?: 'draft', 'name' => (string)($input['name'] ?? 'Chat Interface'), 'settings' => $settings];
                if ($linkedId !== '') {
                    $resolved = ccrm_marveen_chat_interface_resolve_agent($pdo, $rowForCheck);
                    if ($resolved === null) {
                        echo json_encode([
                            'success' => false,
                            'imap' => ['ok' => false, 'error' => 'Selected Linked AI Agent was not found or is not an AI Agent connector.'],
                            'smtp' => ['ok' => true, 'error' => null],
                            'error' => 'Selected Linked AI Agent was not found or is not an AI Agent connector.',
                        ]);
                        exit;
                    }
                    $sum = $resolved['summary'];
                    if (empty($sum['ready'])) {
                        echo json_encode([
                            'success' => false,
                            'imap' => ['ok' => false, 'error' => 'Linked AI Agent "' . $sum['name'] . '" is inactive or missing API credentials.'],
                            'smtp' => ['ok' => true, 'error' => null],
                            'error' => 'Linked AI Agent "' . $sum['name'] . '" is inactive or missing API credentials.',
                        ]);
                        exit;
                    }
                    $detail = 'Connected to AI Agent "' . $sum['name'] . '" (' . ($sum['model'] ?: $sum['connectorType']) . ($sum['skillName'] ? ' · Skill: ' . $sum['skillName'] : '') . ')';
                    echo json_encode([
                        'success' => true,
                        'imap' => ['ok' => true, 'error' => null],
                        'smtp' => ['ok' => true, 'error' => null],
                        'detail' => $detail,
                    ]);
                    exit;
                }
                echo json_encode([
                    'success' => true,
                    'imap' => ['ok' => true, 'error' => null],
                    'smtp' => ['ok' => true, 'error' => null],
                    'detail' => 'Human-only Live Chat Interface ready (no AI Agent linked).',
                ]);
                exit;
            }
            if ($connectorType === 'whatsapp') {
                $waOk = ($settings['waStatus'] ?? '') === 'connected' || ($settings['waAccountId'] ?? '') !== '';
                echo json_encode([
                    'success' => $waOk,
                    'imap' => ['ok' => $waOk, 'error' => $waOk ? null : 'Scan the WhatsApp QR code first to link the session.'],
                    'smtp' => ['ok' => $waOk, 'error' => null],
                    'error' => $waOk ? null : 'Scan the WhatsApp QR code first to link the session.',
                ]);
                exit;
            }
            if (ccrm_is_botman_connector($connectorType)) {
                $bmTest = ccrm_botman_test_connection($settings, $pdo);
                $bmOk = !empty($bmTest['ok']);
                echo json_encode([
                    'success' => $bmOk,
                    'imap' => ['ok' => $bmOk, 'error' => $bmTest['error'] ?? null],
                    'smtp' => ['ok' => $bmOk, 'error' => null],
                    'handle' => $bmTest['handle'] ?? null,
                    'detail' => $bmTest['detail'] ?? null,
                    'error' => $bmTest['error'] ?? null,
                ]);
                exit;
            }
            if ($connectorType === 'exchange' && ($settings['exchangeMode'] ?? 'imap') === 'graph') {
                $g = ccrm_marveen_graph_mail_check($settings, $rawAddress ?: ($settings['imapUsername'] ?? ''));
                echo json_encode([
                    'success' => !empty($g['ok']),
                    'imap' => ['ok' => !empty($g['ok']), 'error' => $g['error'] ?? null],
                    'smtp' => ['ok' => !empty($g['ok']), 'error' => null],
                    'error' => $g['error'] ?? null,
                ]);
                exit;
            }
            echo json_encode(test_mail_connections($settings));
            exit;
        }

        $name = mb_substr(trim((string)($input['name'] ?? '')), 0, 150, 'UTF-8');
        if ($name === '') throw new \InvalidArgumentException('A name is required.');

        $address = $rawAddress;
        if (in_array($connectorType, CCRM_EMAIL_CONNECTOR_TYPES, true)) {
            if (!filter_var($address, FILTER_VALIDATE_EMAIL)) {
                throw new \InvalidArgumentException('A valid mailbox address is required.');
            }
            if (!$isGraph && ($settings['exchangeMode'] ?? 'imap') !== 'graph') {
                if ($settings['imapUsername'] === '' || (($settings['imapPassword'] ?? '') === '' && !$stored)) {
                    throw new \InvalidArgumentException('The IMAP login and password are required.');
                }
            }
        } else {
            // Non-email connectors (`whatsapp`, `claude`, `antigravity`, `chatgpt`) use phone or provider handle
            if ($address === '') {
                $slug = preg_replace('/[^a-z0-9_-]/', '-', strtolower($name)) ?: bin2hex(random_bytes(3));
                $address = $connectorType . ':' . $slug;
            } elseif (!str_contains($address, '@') && !str_starts_with($address, $connectorType . ':') && $connectorType !== 'whatsapp') {
                $address = $connectorType . ':' . $address;
            }
        }
        if ($connectorType === 'chat_interface' && trim((string)($settings['linkedAgentId'] ?? '')) !== '') {
            $checkLinked = ccrm_marveen_chat_interface_resolve_agent($pdo, [
                'id' => $id ?: 'draft',
                'name' => $name,
                'settings' => $settings,
            ]);
            if ($checkLinked === null) {
                throw new \InvalidArgumentException('Selected Linked AI Agent was not found or is not a valid AI Agent connector.');
            }
        }

        $validUserIds = [];
        foreach ($settings['userIds'] as $candidateUid) {
            $o = $pdo->prepare("SELECT 1 FROM `users` WHERE `id` = ?");
            $o->execute([$candidateUid]);
            if (!$o->fetchColumn()) {
                throw new \InvalidArgumentException('The owner is not a known user.');
            }
            $validUserIds[] = $candidateUid;
        }
        $settings['userIds'] = $validUserIds;
        $owner = $validUserIds[0] ?? '';

        $since = trim((string)($input['backfillSince'] ?? ''));
        if ($since !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $since)) {
            throw new \InvalidArgumentException('The cut-off date must be YYYY-MM-DD.');
        }

        $dup = $pdo->prepare("SELECT * FROM `company_mailboxes` WHERE `address` = ? AND `id` <> ?");
        $dup->execute([$address, $id]);
        $existingDup = $dup->fetch(PDO::FETCH_ASSOC);
        if ($existingDup) {
            if ($id === '' && !in_array($connectorType, CCRM_EMAIL_CONNECTOR_TYPES, true)) {
                $id = (string)$existingDup['id'];
                $stored = $existingDup;
            } else {
                throw new \InvalidArgumentException('A company mailbox with this address already exists.');
            }
        }

        $blob = json_encode(ccrm_encrypt_config_secrets($settings, ccrm_email_secret_keys()), JSON_UNESCAPED_UNICODE);
        $active = array_key_exists('isActive', $input) ? ($input['isActive'] ? 1 : 0) : 1;
        if ($stored) {
            $pdo->prepare(
                "UPDATE `company_mailboxes` SET `name` = ?, `address` = ?, `settings_json` = ?, `is_active` = ?, `owner_user_id` = ?, `backfill_since` = ? WHERE `id` = ?"
            )->execute([$name, $address, $blob, $active, $owner !== '' ? $owner : null, $since !== '' ? $since : null, $id]);
            // A Microsoft 365 delta link is tied to the mailbox it was opened for.
            if ($isGraph && strtolower(trim((string)$stored['address'])) !== $address) {
                $pdo->prepare("DELETE FROM `mail_sync_state` WHERE `mailbox_key` = ?")->execute(['c:' . $id]);
            }
            $audit = 'updated';
        } else {
            $id = 'cmb-' . bin2hex(random_bytes(6));
            $pdo->prepare(
                "INSERT INTO `company_mailboxes` (`id`, `name`, `address`, `settings_json`, `is_active`, `owner_user_id`, `backfill_since`) VALUES (?, ?, ?, ?, ?, ?, ?)"
            )->execute([$id, $name, $address, $blob, $active, $owner !== '' ? $owner : null, $since !== '' ? $since : null]);
            $audit = 'added';
        }

        // Provision MCP keys and isolated Marveen worker config for AI subscription connectors
        if (in_array($connectorType, CCRM_AGENT_CONNECTOR_TYPES, true)) {
            try {
                $targetUsers = !empty($validUserIds) ? $validUserIds : [(string)($sessionUser['id'] ?? '')];
                $firstMcpKey = '';
                foreach ($targetUsers as $uid) {
                    if ($uid !== '') {
                        $k = ccrm_marveen_ensure_user_mcp_key($pdo, $uid);
                        if ($firstMcpKey === '') $firstMcpKey = $k;
                    }
                }
                ccrm_marveen_ensure_worker_dir(
                    $id,
                    $connectorType,
                    (string)(($settings['apiKey'] ?? '') !== '' ? $settings['apiKey'] : ($settings['subscriptionToken'] ?? '')),
                    ccrm_marveen_internal_mcp_url(),
                    $firstMcpKey ?: 'provisioned'
                );
            } catch (\Throwable $e) {
                error_log('CCRM: Marveen worker provisioning warning for ' . $id . ': ' . $e->getMessage());
            }
        }

        if ($connectorType === 'whatsapp') {
            ccrm_sync_whatsapp_users_to_integration($pdo);
        }

        ccrm_audit_log($pdo, $sessionUser, 'company_mailbox.save', 'Company connector ' . $address . ' ' . $audit);
        $q = $pdo->prepare("SELECT * FROM `company_mailboxes` WHERE `id` = ?");
        $q->execute([$id]);
        echo json_encode(['success' => true, 'mailbox' => ccrm_company_mailbox_public($q->fetch(PDO::FETCH_ASSOC), [])]);
        exit;
    }

    http_response_code(400);
    echo json_encode(['success' => false, 'error' => 'Unknown action.']);
} catch (\InvalidArgumentException $e) {
    http_response_code(422);
    echo json_encode(['success' => false, 'error' => $e->getMessage()]);
} catch (\Throwable $e) {
    if (function_exists('ccrm_log_exception')) ccrm_log_exception($e);
    http_response_code(500);
    echo json_encode(['success' => false, 'error' => 'The request failed.']);
}
