<?php
/**
 * Unit & Security Verification Suite for Universal Marveen Skills & Caller-Isolated Harness.
 * Run directly (`php scripts/test-marveen-harness.php`) or via `src/utils/marveenHarness.test.ts`.
 */

declare(strict_types=1);

$root = dirname(__DIR__);
require_once $root . '/public/api/marveen/marveen_lib.php';

// Build an isolated temporary uploads root so we never touch repo files
$tmpUploads = sys_get_temp_dir() . '/ccrm_harness_test_' . bin2hex(random_bytes(4));
@mkdir($tmpUploads . '/.waai/accounts/wa-testacc/media', 0755, true);
@mkdir($tmpUploads . '/private/agency', 0755, true);

// Remove a temp tree in PHP, not with a shell `rm -rf` (absent or path-mangled on Windows).
function harnessRemoveTree(string $dir): void {
    if (!is_dir($dir)) {
        return;
    }
    $items = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST
    );
    foreach ($items as $item) {
        $item->isDir() && !$item->isLink() ? @rmdir($item->getPathname()) : @unlink($item->getPathname());
    }
    @rmdir($dir);
}

// Clean up on every exit, a failed assertion's exit(1) included. The stdio SQLite handle is
// released first: Windows will not delete a file that is still open.
register_shutdown_function(static function () use ($tmpUploads): void {
    $GLOBALS['stdioPdo'] = null;
    harnessRemoveTree($tmpUploads);
});

// Override ccrm_uploads_dir via constant or symlink? Let's check how ccrm_uploads_dir works.
if (!defined('CCRM_UPLOADS_DIR')) {
    define('CCRM_UPLOADS_DIR', $tmpUploads . '/');
}

// In-memory SQLite PDO with real CCRM schemas needed by the harness & skills
$pdo = new PDO('sqlite::memory:');
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$pdo->exec("
    CREATE TABLE system_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT);
    CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, email TEXT, role TEXT);
    CREATE TABLE leads (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT, client_type TEXT, status TEXT,
        source TEXT, owner TEXT, phone TEXT, email TEXT, contact_person TEXT,
        country TEXT, interest_note TEXT, updated_at TEXT
    );
    CREATE TABLE agency_workers (
        id TEXT PRIMARY KEY, worker_code TEXT, full_name TEXT NOT NULL, preferred_name TEXT,
        email TEXT, phone TEXT, stage_id TEXT NOT NULL, worker_status TEXT NOT NULL,
        nationality TEXT, date_of_birth TEXT, profile_json TEXT, skills_json TEXT,
        notes TEXT, default_pay_rate REAL DEFAULT 0, default_bill_rate REAL DEFAULT 0,
        currency TEXT DEFAULT 'EUR', assigned_recruiter TEXT, created_by TEXT,
        created_at TEXT, updated_at TEXT
    );
    CREATE TABLE agency_worker_checklists (
        id TEXT PRIMARY KEY, worker_id TEXT NOT NULL, item_key TEXT NOT NULL,
        label TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
        expires_at TEXT, note TEXT, file_id TEXT, sort_order INTEGER DEFAULT 0
    );
    CREATE TABLE agency_worker_files (
        id TEXT PRIMARY KEY, worker_id TEXT NOT NULL, category TEXT NOT NULL,
        checklist_item_id TEXT, file_name TEXT NOT NULL, mime_type TEXT,
        size_bytes INTEGER DEFAULT 0, storage_name TEXT NOT NULL, uploaded_by TEXT, created_at TEXT
    );
    CREATE TABLE agency_timeline_events (
        id TEXT PRIMARY KEY, worker_id TEXT NOT NULL, event_type TEXT NOT NULL,
        title TEXT NOT NULL, description TEXT, meta_json TEXT, occurred_at TEXT,
        created_by TEXT, created_at TEXT
    );
    CREATE TABLE tasks (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, priority TEXT NOT NULL,
        start_date TEXT, deadline TEXT NOT NULL, status TEXT NOT NULL, owner TEXT NOT NULL,
        created_by TEXT, related_lead_id TEXT, related_project_id TEXT,
        related_agency_worker_id TEXT, external_source TEXT, category TEXT,
        completed_at TEXT, archived INTEGER DEFAULT 0, comment_count INTEGER DEFAULT 0,
        created_at TEXT, updated_at TEXT
    );
    CREATE TABLE task_assignees (task_id TEXT NOT NULL, user_name TEXT NOT NULL, PRIMARY KEY (task_id, user_name));
    CREATE TABLE task_tags (task_id TEXT NOT NULL, tag_name TEXT NOT NULL, PRIMARY KEY (task_id, tag_name));
    CREATE TABLE task_activities (
        id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, kind TEXT NOT NULL,
        event_type TEXT, author_name TEXT NOT NULL, body TEXT, meta_json TEXT,
        created_at TEXT, updated_at TEXT
    );
");

// Seed other unrelated CRM data (must NEVER leak into harnessed prompts/tools)
$pdo->exec("INSERT INTO users (id, name, role) VALUES ('u-1', 'Coordinator Anna', 'Admin')");
$pdo->exec("INSERT INTO system_settings (key, value) VALUES ('TASK_STATES', '[\"todo\",\"in_progress\",\"done\"]')");
$pdo->exec("INSERT INTO leads (id, name, client_type, status, owner) VALUES
    ('cli-secret-1', 'CONFIDENTIAL_CLIENT_ACME_CORP', 'business', 'Client', 'Coordinator Anna'),
    ('cli-secret-2', 'CONFIDENTIAL_CLIENT_BETA_SRO', 'business', 'Client', 'Coordinator Anna')");
$pdo->exec("INSERT INTO agency_workers (id, worker_code, full_name, phone, stage_id, worker_status, nationality, profile_json, default_pay_rate, default_bill_rate) VALUES
    ('agw-worker-a', 'AGW-0001', 'CONFIDENTIAL_WORKER_ALICE', '+421905123456', 'placed', 'rented', 'Filipino', '{\"passport\":{\"number\":\"SECRET_PASS_998877\"}}', 8.50, 16.00),
    ('agw-worker-b', 'AGW-0002', 'CONFIDENTIAL_WORKER_BOB', '+639151375249', 'sourced', 'candidate', 'Nepali', '{\"passport\":{\"number\":\"SECRET_PASS_112233\"}}', 7.20, 14.50)");
$pdo->exec("INSERT INTO agency_worker_checklists (id, worker_id, item_key, label, status) VALUES
    ('chk-a-1', 'agw-worker-a', 'passport', 'Valid Passport', 'pending'),
    ('chk-a-2', 'agw-worker-a', 'permit', 'Work / Residence Permit', 'pending')");

function assertTrue(bool $cond, string $msg): void {
    if (!$cond) {
        fwrite(STDERR, "FAIL: {$msg}\n");
        exit(1);
    }
}

$aiConnector = [
    'id' => 'ai-test-1',
    'name' => 'Test Agent',
    'owner_user_id' => 'u-1',
    'settings' => ['connectorType' => 'gemini_api', 'apiKey' => 'dummy'],
];

// 1. Save a generic Workforce Agency Skill Pack and verify import/list/get
$agencySkill = ccrm_marveen_save_skill($pdo, [
    'id' => 'test-workforce-skill',
    'name' => 'Generic Workforce Skill',
    'description' => 'Test skill',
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
    'skillMd' => "# Generic Workforce Instructions\nCollect candidate fields and escalate emergencies.",
]);
assertTrue(ccrm_marveen_get_skill($pdo, 'test-workforce-skill') !== null, 'Skill should persist in system_settings');

// 2. Test 1-on-1 WhatsApp caller isolation + zero cross-user leakage
$triggerWa = [
    'id' => 'trig-wa',
    'name' => 'WA Intake',
    'sourceType' => 'whatsapp',
    'sourceConnectorId' => 'conn-wa-1',
    'skillId' => 'test-workforce-skill',
    'harnessMode' => 'caller_isolated',
    'defaultDirectMode' => 'active',
    'defaultGroupMode' => 'sentry',
    'autoReply' => true,
    'escalationAssignee' => 'Coordinator Anna',
];
// Caller is a brand new WhatsApp user (+421900111222) — must NOT see Alice, Bob, or Acme Corp
$scopeNewWa = ccrm_marveen_build_harness_scope($pdo, $triggerWa, [
    'sourceConnectorId' => 'conn-wa-1',
    'sourceConnectorType' => 'whatsapp',
    'waAccountId' => 'wa-testacc',
    'chatId' => '421900111222@s.whatsapp.net',
    'chatName' => 'New Applicant',
    'isGroup' => false,
    'chatMode' => 'active',
], $agencySkill);
assertTrue($scopeNewWa !== null, 'Harness scope should build for caller_isolated');
assertTrue($scopeNewWa['boundEntityId'] === null, 'Unknown WA number should start unbound');

$promptNewWa = ccrm_marveen_build_agent_system_prompt($pdo, $aiConnector, '', null, $scopeNewWa);
foreach (['CONFIDENTIAL_CLIENT_ACME_CORP', 'CONFIDENTIAL_CLIENT_BETA_SRO', 'CONFIDENTIAL_WORKER_ALICE', 'CONFIDENTIAL_WORKER_BOB', 'SECRET_PASS_998877', 'SECRET_PASS_112233', '8.50', '16.00'] as $secret) {
    assertTrue(!str_contains($promptNewWa, $secret), "Prompt leaked confidential string: {$secret}");
}

// Tool declarations must ONLY contain caller-bound tools
$tools = ccrm_marveen_collect_agent_tools(static fn() => [], false, false, $scopeNewWa);
$toolNames = array_map(static fn($t) => $t['name'], $tools);
assertTrue($toolNames === ['reply_to_current_chat', 'get_caller_record', 'upsert_caller_agency_worker', 'upsert_caller_lead', 'create_caller_task'], 'Exact 5 allowed tools on 1-on-1 WhatsApp');

// Hard deny global MCP tools
$steps = [];
$sent = [];
foreach (['list_clients', 'list_agency_workers', 'get_agency_worker', 'whatsapp_list_chats', 'whatsapp_read_messages', 'email_list_messages', 'memory_read'] as $blockedTool) {
    $res = json_decode(ccrm_marveen_execute_harness_tool($pdo, $scopeNewWa, $aiConnector, 'u-1', $blockedTool, [], $steps, $sent), true);
    assertTrue(empty($res['ok']) && str_contains((string)$res['error'], 'HARNESS_DENIED'), "Blocked tool {$blockedTool} must return HARNESS_DENIED");
}

// 3. Test Facebook Messenger zeroPiiOutChannels + Anti-Hijack (phone belonging to Alice must NOT attach!)
$triggerFb = [
    'id' => 'trig-fb',
    'name' => 'Messenger Intake',
    'sourceType' => 'whatsapp',
    'sourceConnectorId' => 'conn-fb-1',
    'skillId' => 'test-workforce-skill',
    'harnessMode' => 'caller_isolated',
    'defaultDirectMode' => 'active',
    'autoReply' => true,
];
$scopeFb = ccrm_marveen_build_harness_scope($pdo, $triggerFb, [
    'sourceConnectorId' => 'conn-fb-1',
    'sourceConnectorType' => 'messenger',
    'chatId' => '29303348739315774',
    'chatName' => 'FB User',
    'isGroup' => false,
    'chatMode' => 'active',
], $agencySkill);
assertTrue($scopeFb['zeroPiiOut'] === true, 'Messenger must enable zeroPiiOut');
assertTrue(!in_array('get_caller_record', $scopeFb['allowedTools'], true), 'get_caller_record must be stripped on Messenger');

// Attempt get_caller_record directly -> HARNESS_DENIED
$fbGetRes = json_decode(ccrm_marveen_execute_harness_tool($pdo, $scopeFb, $aiConnector, 'u-1', 'get_caller_record', [], $steps, $sent), true);
assertTrue(empty($fbGetRes['ok']) && str_contains((string)$fbGetRes['error'], 'HARNESS_DENIED'), 'get_caller_record denied on Messenger');

// Write 14 Q2 fields on Messenger including Alice's phone (+639151375249) -> creates NEW PSID worker, returns 0 PII values
$fbWriteRaw = ccrm_marveen_execute_harness_tool($pdo, $scopeFb, $aiConnector, 'u-1', 'upsert_caller_agency_worker', [
    'full_name' => 'Maria Clara Santos',
    'email' => 'maria.santos@example.com',
    'phone' => '+639151375249',
    'nationality' => 'Filipino',
    'date_of_birth' => '1996-05-14',
    'profile' => [
        'applicant' => ['surname' => 'Santos', 'givenNames' => 'Maria', 'middleName' => 'Clara', 'heightCm' => '162', 'sex' => 'F', 'maritalStatus' => 'Single', 'placeOfBirth' => 'Manila'],
        'passport' => ['number' => 'FB_PASS_777', 'issuedDate' => '2023-01-10', 'validUntil' => '2033-01-10', 'issuedAtPlace' => 'DFA Manila'],
        'addresses' => ['homeStreet' => '123 Mabini St, Manila 1000'],
    ],
], $steps, $sent);
$fbWriteRes = json_decode($fbWriteRaw, true);
assertTrue(!empty($fbWriteRes['ok']) && !empty($fbWriteRes['writeOnly']), 'Messenger upsert must be writeOnly');
assertTrue(!str_contains($fbWriteRaw, 'FB_PASS_777') && !str_contains($fbWriteRaw, 'Maria Clara') && !str_contains($fbWriteRaw, '+639151375249'), 'Messenger tool response must contain ZERO PII values');
assertTrue($scopeFb['boundEntityId'] !== 'agw-worker-a', 'Messenger user typing Alice phone must NOT hijack agw-worker-a');

// Verify next turn prompt on Messenger still contains ZERO stored PII values
$promptFb2 = ccrm_marveen_build_agent_system_prompt($pdo, $aiConnector, '', null, $scopeFb);
assertTrue(!str_contains($promptFb2, 'FB_PASS_777') && !str_contains($promptFb2, 'Maria Clara') && !str_contains($promptFb2, 'maria.santos@example.com'), 'Messenger prompt must NEVER leak stored PII');

// 4. Test ineligible applicant saved under stage_id = 'rejected'
$scopeInelig = ccrm_marveen_build_harness_scope($pdo, $triggerWa, [
    'sourceConnectorId' => 'conn-wa-1',
    'sourceConnectorType' => 'whatsapp',
    'chatId' => '93702066068@s.whatsapp.net',
    'chatName' => 'Applicant Ineligible',
    'isGroup' => false,
    'chatMode' => 'active',
], $agencySkill);
$rejRes = json_decode(ccrm_marveen_execute_harness_tool($pdo, $scopeInelig, $aiConnector, 'u-1', 'upsert_caller_agency_worker', [
    'full_name' => 'Rahimi Test',
    'nationality' => 'Afghan',
    'stage_id' => 'rejected',
    'notes' => 'Nationality outside supported quota.',
], $steps, $sent), true);
assertTrue(!empty($rejRes['ok']) && $rejRes['stageId'] === 'rejected', 'Ineligible candidate must be logged under stage_id=rejected');

// 5. Test automatic private attachment vaulting & path traversal block for Alice (+639151375249)
$mediaDir = $tmpUploads . '/.waai/accounts/wa-testacc/media';
if (!is_dir($mediaDir)) @mkdir($mediaDir, 0755, true);
file_put_contents($mediaDir . '/passport_scan.pdf', '%PDF-1.4 dummy passport');
// Note: ccrm_waai_storage_root() points to public/uploads/.waai unless uploads dir exists; test vaulting only if storage root writable or verify path traversal safety directly
$scopeAlice = ccrm_marveen_build_harness_scope($pdo, $triggerWa, [
    'sourceConnectorId' => 'conn-wa-1',
    'sourceConnectorType' => 'whatsapp',
    'waAccountId' => 'wa-testacc',
    'chatId' => '421905123456@s.whatsapp.net',
    'chatName' => 'Alice',
    'isGroup' => false,
    'chatMode' => 'active',
    'incomingAttachments' => [
        ['messageId' => 'msg-trav', 'mediaUrl' => '/uploads/.waai/accounts/wa-testacc/media/../../etc/passwd', 'fileName' => 'passwd'],
    ],
], $agencySkill);
assertTrue($scopeAlice['boundEntityId'] === 'agw-worker-a', '1-on-1 WhatsApp JID with unique phone should bind to Alice');
// Also verify duplicate phone across Bob & FB-worker refuses auto-binding (fail-closed)
assertTrue(ccrm_marveen_harness_match_unique_worker_by_phone($pdo, '639151375249') === null, 'Duplicate phone numbers must fail closed and refuse auto-binding');
$travFiles = (int)$pdo->query("SELECT COUNT(*) FROM agency_worker_files WHERE worker_id = 'agw-worker-a'")->fetchColumn();
assertTrue($travFiles === 0, 'Path traversal attachment must be rejected');

// Verify real vaulting when file is inside ccrm_waai_storage_root()
$waMediaDir = ccrm_waai_storage_root() . '/accounts/wa-testacc/media';
@mkdir($waMediaDir, 0755, true);
$testPdfPath = $waMediaDir . '/trc_document_test.pdf';
file_put_contents($testPdfPath, '%PDF-1.4 dummy trc');
$scopeAlice['incomingAttachments'] = [
    ['messageId' => 'msg-trc-1', 'mediaUrl' => '/uploads/.waai/accounts/wa-testacc/media/trc_document_test.pdf', 'fileName' => 'trc_document_test.pdf', 'mimeType' => 'application/pdf'],
];
$vaultedCnt = ccrm_marveen_harness_vault_attachments($pdo, $scopeAlice);
assertTrue($vaultedCnt === 1, 'Valid attachment inside WAAI media dir should vault to agency_worker_files');
$permitChk = (string)$pdo->query("SELECT status FROM agency_worker_checklists WHERE worker_id = 'agw-worker-a' AND item_key = 'permit'")->fetchColumn();
assertTrue($permitChk === 'submitted', 'TRC attachment should mark permit checklist item submitted');
// Cleanup vaulted file + temp media file
$storedName = (string)$pdo->query("SELECT storage_name FROM agency_worker_files WHERE worker_id = 'agw-worker-a' LIMIT 1")->fetchColumn();
if ($storedName !== '') {
    @unlink(dirname(__DIR__) . '/public/uploads/' . $storedName);
}
@unlink($testPdfPath);
@rmdir($waMediaDir);
@rmdir(dirname($waMediaDir));

// 6. Test Sentry mode on WhatsApp Group + 6-hour deduplication + 1-on-1 Auto-Sentry handoff
$scopeGrp = ccrm_marveen_build_harness_scope($pdo, $triggerWa, [
    'sourceConnectorId' => 'conn-wa-1',
    'sourceConnectorType' => 'whatsapp',
    'chatId' => '120363405141343318@g.us',
    'chatName' => 'GRAFOBAL CLEANING',
    'isGroup' => true,
    'chatMode' => 'sentry',
], $agencySkill);
assertTrue($scopeGrp['allowedTools'] === ['create_caller_task'], 'Group Sentry must allow ONLY create_caller_task');
$grpReplyDeny = json_decode(ccrm_marveen_execute_harness_tool($pdo, $scopeGrp, $aiConnector, 'u-1', 'reply_to_current_chat', ['message' => 'hi'], $steps, $sent), true);
assertTrue(empty($grpReplyDeny['ok']) && str_contains((string)$grpReplyDeny['error'], 'HARNESS_DENIED'), 'Sentry mode must block reply_to_current_chat');

$t1 = json_decode(ccrm_marveen_execute_harness_tool($pdo, $scopeGrp, $aiConnector, 'u-1', 'create_caller_task', [
    'category' => 'attendance_accommodation_pay',
    'priority' => 'high',
    'title' => 'Train delay to Bratislava office',
    'summary' => 'Pareno reported train delay at 07:10.',
    'sender_name' => 'Pareno',
], $steps, $sent), true);
assertTrue(!empty($t1['ok']) && empty($t1['deduplicated']), 'First group emergency creates task');

$t2 = json_decode(ccrm_marveen_execute_harness_tool($pdo, $scopeGrp, $aiConnector, 'u-1', 'create_caller_task', [
    'category' => 'attendance_accommodation_pay',
    'priority' => 'high',
    'title' => 'Train delay update',
    'summary' => 'Pareno arrived in Bratislava at 09:08.',
    'sender_name' => 'Pareno',
], $steps, $sent), true);
assertTrue(!empty($t2['ok']) && !empty($t2['deduplicated']) && $t2['taskId'] === $t1['taskId'], 'Second emergency within 6h deduplicates');
$actCount = (int)$pdo->query("SELECT COUNT(*) FROM task_activities WHERE task_id = '" . $t1['taskId'] . "'")->fetchColumn();
assertTrue($actCount === 1, 'Deduplicated emergency appends 1 comment to task_activities');

// 1-on-1 emergency escalation sets switchToSentryAfterTurn = true
$t1on1 = json_decode(ccrm_marveen_execute_harness_tool($pdo, $scopeAlice, $aiConnector, 'u-1', 'create_caller_task', [
    'category' => 'medical_emergency',
    'priority' => 'high',
    'title' => 'Alice fever / hospital',
    'summary' => 'Alice has 39C fever.',
    'sender_name' => 'Alice',
], $steps, $sent), true);
assertTrue(!empty($t1on1['ok']) && $scopeAlice['switchToSentryAfterTurn'] === true, '1-on-1 escalation must flag switchToSentryAfterTurn');

// 7. Multi-use-case universality: different Skill Pack (Helpdesk Lead + Ticket)
$helpdeskSkill = ccrm_marveen_save_skill($pdo, [
    'id' => 'test-helpdesk-skill',
    'name' => 'Helpdesk Lead & Ticket Skill',
    'harness' => [
        'mode' => 'caller_isolated',
        'capabilities' => ['reply', 'caller_lead', 'caller_ticket'],
        'zeroPiiOutChannels' => [],
    ],
    'skillMd' => '# Helpdesk Bot',
]);
$scopeHd = ccrm_marveen_build_harness_scope($pdo, [
    'sourceConnectorId' => 'conn-wa-2',
    'sourceType' => 'whatsapp',
    'skillId' => 'test-helpdesk-skill',
    'harnessMode' => 'caller_isolated',
    'autoReply' => true,
], [
    'sourceConnectorId' => 'conn-wa-2',
    'sourceConnectorType' => 'whatsapp',
    'chatId' => '421999888777@s.whatsapp.net',
    'chatName' => 'Support Caller',
    'isGroup' => false,
    'chatMode' => 'active',
], $helpdeskSkill);
assertTrue(in_array('upsert_caller_lead', $scopeHd['allowedTools'], true), 'Helpdesk skill enables upsert_caller_lead');
assertTrue(!in_array('upsert_caller_agency_worker', $scopeHd['allowedTools'], true), 'Helpdesk skill must NOT enable agency worker tool');

// 8. Fail-closed guard when no HTTPS API key is configured for caller_isolated run
$noKeyConnector = [
    'id' => 'ai-nokey',
    'name' => 'Local CLI Only',
    'owner_user_id' => 'u-1',
    'settings' => ['connectorType' => 'claude', 'subscriptionToken' => 'cli-only-token'],
];
$failRes = ccrm_marveen_run_agent($pdo, $noKeyConnector, 'u-1', 'Hello', '', null, $scopeNewWa);
assertTrue(empty($failRes['ok']) && str_contains((string)$failRes['error'], 'HARNESS_FAIL_CLOSED'), 'caller_isolated must fail closed instead of falling back to unscoped CLI');

// 9. Regression: legacy messaging triggers with NO skillId and even explicit full_crm on Messenger MUST enforce caller_isolated + zeroPiiOut
$legacyNorm = ccrm_marveen_normalize_trigger_record([
    'id' => 'trig-legacy-fb',
    'sourceType' => 'whatsapp',
    'sourceConnectorId' => 'conn-fb-legacy',
    'autoReply' => true,
]);
assertTrue($legacyNorm['harnessMode'] === 'caller_isolated', 'Legacy messaging trigger without harnessMode must normalize to caller_isolated');

$scopeLegacyFb = ccrm_marveen_build_harness_scope($pdo, [
    'id' => 'trig-legacy-fb',
    'sourceType' => 'whatsapp',
    'sourceConnectorId' => 'conn-fb-legacy',
    'harnessMode' => 'full_crm',
    'autoReply' => true,
], [
    'sourceConnectorId' => 'conn-fb-legacy',
    'sourceConnectorType' => 'messenger',
    'chatId' => '28689005097467735',
    'chatName' => 'Public Messenger Tester',
    'isGroup' => false,
    'chatMode' => 'active',
], null);
assertTrue($scopeLegacyFb !== null && $scopeLegacyFb['mode'] === 'caller_isolated', 'Messenger must ALWAYS force caller_isolated even when legacy trigger says full_crm');
assertTrue($scopeLegacyFb['zeroPiiOut'] === true, 'Messenger without skill must ALWAYS enforce zeroPiiOut');
assertTrue(!in_array('get_caller_record', $scopeLegacyFb['allowedTools'], true), 'Messenger without skill must strip get_caller_record');
$legacyFbDecls = ccrm_marveen_harness_tool_declarations($scopeLegacyFb);
$legacyFbNames = array_map(static fn($d) => $d['name'], $legacyFbDecls);
assertTrue(!in_array('list_agency_workers', $legacyFbNames, true) && !in_array('list_clients', $legacyFbNames, true), 'Legacy Messenger run must never expose global CRM tools');
$legacyFbPrompt = ccrm_marveen_build_agent_system_prompt($pdo, $aiConnector, '', null, $scopeLegacyFb);
assertTrue(str_contains($legacyFbPrompt, 'Third-Party Privacy Rule'), 'Harness prompt must include Third-Party Privacy Rule');
assertTrue(!str_contains($legacyFbPrompt, 'Alice Worker') && !str_contains($legacyFbPrompt, 'Bob Worker'), 'Legacy Messenger prompt must not leak any CRM worker names');

// Even a skill pack that omits messenger from zeroPiiOutChannels cannot disable zero-PII on Messenger
$scopeHdFb = ccrm_marveen_build_harness_scope($pdo, [
    'sourceConnectorId' => 'conn-fb-2',
    'sourceType' => 'whatsapp',
    'skillId' => 'test-helpdesk-skill',
    'harnessMode' => 'caller_isolated',
    'autoReply' => true,
], [
    'sourceConnectorId' => 'conn-fb-2',
    'sourceConnectorType' => 'messenger',
    'chatId' => '99999999999',
    'chatName' => 'FB User 2',
    'isGroup' => false,
    'chatMode' => 'active',
], $helpdeskSkill);
assertTrue($scopeHdFb !== null && $scopeHdFb['zeroPiiOut'] === true, 'Messenger must enforce zeroPiiOut even if skill zeroPiiOutChannels is empty');

// 10. Portable .zip / .json Skillset Bundle export -> upload round-trip, ZIP security, live file editing, safe MCP allowlist & Agent-level inheritance
$structuredPack = ccrm_marveen_save_skill($pdo, [
    'id' => 'test-hotel-concierge',
    'name' => 'Hotel Concierge Skillset',
    'version' => '1.2.0',
    'description' => 'Room availability, guest FAQ, and escalation.',
    'instructions' => '# Hotel Concierge Persona' . "\n" . 'Be polite and concise.',
    'harness' => [
        'mode' => 'caller_isolated',
        'defaultDirectMode' => 'active',
        'defaultGroupMode' => 'sentry',
        'escalationAssignee' => 'FrontDesk',
        'capabilities' => ['reply', 'caller_lead', 'caller_task'],
        'allowedMcpTools' => ['list_rooms', 'get_room_occupancy', 'list_agency_workers', 'list_clients'],
        'zeroPiiOutChannels' => ['messenger'],
    ],
    'skills' => [
        ['id' => '01-rooms-faq', 'title' => 'Rooms FAQ', 'content' => "# Rooms FAQ\nCheck-in is at 14:00."],
        ['id' => '02-booking-intake', 'title' => 'Booking Intake', 'content' => "# Booking Intake\nSave guest lead."],
    ],
    'references' => [
        ['name' => 'seasons.md', 'content' => "High season: July-August."],
    ],
]);
assertTrue(
    $structuredPack['harness']['allowedMcpTools'] === ['list_rooms', 'get_room_occupancy'],
    'Safe catalog MCP allowlist must keep list_rooms/get_room_occupancy and strip PII tools list_agency_workers/list_clients'
);

$zipBinary = ccrm_marveen_export_skillset_zip($structuredPack);
assertTrue(str_starts_with($zipBinary, "PK\x03\x04"), 'Exported skillset ZIP must start with PK header');
$reimported = ccrm_marveen_parse_skillset_upload($zipBinary, 'hotel-concierge.zip');
assertTrue($reimported['id'] === 'test-hotel-concierge' && $reimported['version'] === '1.2.0', 'ZIP round-trip preserves id & version');
assertTrue(count($reimported['skills']) === 2 && count($reimported['references']) === 1, 'ZIP round-trip preserves modular skills & references');
assertTrue(str_contains($reimported['skillMd'], 'Check-in is at 14:00') && str_contains($reimported['skillMd'], 'High season: July-August'), 'Compiled skillMd includes modular skills and references');

// Malicious ZIP rejection: zip-slip traversal (`../`) and `.php` executable payload
$badZipPath = sys_get_temp_dir() . '/ccrm_bad_' . uniqid('', true) . '.zip';
$zaBad = new ZipArchive();
$zaBad->open($badZipPath, ZipArchive::CREATE | ZipArchive::OVERWRITE);
$zaBad->addFromString('../traversal.md', '# Evil');
$zaBad->close();
$threwTraversal = false;
try {
    ccrm_marveen_parse_skillset_zip((string)file_get_contents($badZipPath));
} catch (InvalidArgumentException $e) {
    $threwTraversal = true;
}
@unlink($badZipPath);
assertTrue($threwTraversal, 'ZIP parser must reject ../ path traversal');

$zaPhp = new ZipArchive();
$zaPhp->open($badZipPath, ZipArchive::CREATE | ZipArchive::OVERWRITE);
$zaPhp->addFromString('manifest.json', '{"id":"evil"}');
$zaPhp->addFromString('backdoor.php', '<?php system("id");');
$zaPhp->close();
$threwPhp = false;
try {
    ccrm_marveen_parse_skillset_zip((string)file_get_contents($badZipPath));
} catch (InvalidArgumentException $e) {
    $threwPhp = true;
}
@unlink($badZipPath);
assertTrue($threwPhp, 'ZIP parser must reject .php entries');

// Live sidebar file editing (INSTRUCTIONS.md, skills/*, references/*)
$editedPack = ccrm_marveen_update_skillset_file($pdo, 'test-hotel-concierge', 'skill:03-vip', "# VIP Rules\nOffer airport transfer.", false, 'VIP Rules');
assertTrue(count($editedPack['skills']) === 3 && str_contains($editedPack['skillMd'], 'Offer airport transfer'), 'Live skillset file save adds new modular skill');
$editedPack2 = ccrm_marveen_update_skillset_file($pdo, 'test-hotel-concierge', 'skill:03-vip', '', true);
assertTrue(count($editedPack2['skills']) === 2, 'Live skillset file delete removes modular skill');

// Agent-level & Subagent-level Skillset inheritance + safe catalog MCP tool collection + Sandbox reply
$agentWithSkill = [
    'id' => 'ai-concierge-1',
    'name' => 'Concierge Agent',
    'owner_user_id' => 'u-1',
    'settings' => ['connectorType' => 'gemini_api', 'skillPackId' => 'test-hotel-concierge'],
];
$resolvedMainSk = ccrm_marveen_resolve_agent_skill($pdo, $agentWithSkill, null);
assertTrue($resolvedMainSk !== null && $resolvedMainSk['id'] === 'test-hotel-concierge', 'Main agent resolves attached skillPackId');

$pdo->exec("CREATE TABLE IF NOT EXISTS company_mailboxes (id TEXT PRIMARY KEY, settings_json TEXT)");
ccrm_marveen_save_subagent($pdo, 'ai-concierge-1', [
    'subagentId' => 'sub-override',
    'name' => 'Helpdesk Sub',
    'role' => 'Support',
    'skillPackId' => 'test-helpdesk-skill',
]);
ccrm_marveen_save_subagent($pdo, 'ai-concierge-1', [
    'subagentId' => 'sub-inherit',
    'name' => 'Inherit Sub',
    'role' => 'Concierge Helper',
    'skillPackId' => '',
]);
assertTrue((ccrm_marveen_resolve_agent_skill($pdo, $agentWithSkill, 'sub-override')['id'] ?? '') === 'test-helpdesk-skill', 'Subagent with skillPackId overrides Main Agent skillset');
assertTrue((ccrm_marveen_resolve_agent_skill($pdo, $agentWithSkill, 'sub-inherit')['id'] ?? '') === 'test-hotel-concierge', 'Subagent without skillPackId inherits Main Agent skillset');

$mockMcpCall = static function (string $method, array $params = []): array {
    if ($method === 'tools/list') {
        return [
            'result' => [
                'tools' => [
                    ['name' => 'list_rooms', 'description' => 'List hotel rooms', 'inputSchema' => ['type' => 'object', 'properties' => []]],
                    ['name' => 'list_clients', 'description' => 'List all CRM clients (PII)', 'inputSchema' => ['type' => 'object', 'properties' => []]],
                ],
            ],
        ];
    }
    return ['result' => ['content' => [['text' => '{"rooms":["101","102"]}']]]];
};
$sandboxScope = ccrm_marveen_build_harness_scope($pdo, [
    'id' => 'sandbox-1',
    'sourceType' => 'whatsapp',
    'sourceConnectorId' => 'sandbox-ai',
    'autoReply' => true,
], [
    'isSandbox' => true,
    'sourceConnectorId' => 'sandbox-ai',
    'sourceConnectorType' => 'whatsapp',
    'chatId' => '421999000111@s.whatsapp.net',
    'chatName' => 'Sandbox Tester',
    'isGroup' => false,
    'chatMode' => 'active',
], $resolvedMainSk);
$collectedTools = ccrm_marveen_collect_agent_tools($mockMcpCall, false, true, $sandboxScope);
$collectedNames = array_map(static fn($d) => $d['name'], $collectedTools);
assertTrue(in_array('list_rooms', $collectedNames, true), 'Whitelisted safe catalog MCP tool list_rooms must be exposed');
assertTrue(!in_array('list_clients', $collectedNames, true), 'Non-whitelisted PII MCP tool list_clients must NEVER be exposed');

$sbxSent = [];
$sbxReplyRes = json_decode(ccrm_marveen_execute_harness_tool($pdo, $sandboxScope, $agentWithSkill, 'u-1', 'reply_to_current_chat', ['message' => 'Welcome to our hotel!'], $steps, $sbxSent), true);
assertTrue(!empty($sbxReplyRes['ok']) && !empty($sbxReplyRes['sandbox']) && ($sandboxScope['sandboxReplies'][0] ?? '') === 'Welcome to our hotel!', 'Sandbox reply_to_current_chat captures reply cleanly in memory');

// Gemini 4 thinkingLevel parser & URL builder
$gLow = ccrm_marveen_parse_gemini_model('gemini-4-hydrogen:low');
assertTrue($gLow['model'] === 'gemini-4-hydrogen' && $gLow['thinkingLevel'] === 'LOW', 'Parse gemini-4-hydrogen:low');
$gMed = ccrm_marveen_parse_gemini_model('gemini-4-neon:medium');
assertTrue($gMed['model'] === 'gemini-4-neon' && $gMed['thinkingLevel'] === 'MEDIUM', 'Parse gemini-4-neon:medium');
$gHigh = ccrm_marveen_parse_gemini_model('gemini-4-carbon:high');
assertTrue($gHigh['model'] === 'gemini-4-carbon' && $gHigh['thinkingLevel'] === 'HIGH', 'Parse gemini-4-carbon:high');
$gPref = ccrm_marveen_parse_gemini_model('models/gemini-4-argon:medium');
assertTrue($gPref['model'] === 'gemini-4-argon' && $gPref['thinkingLevel'] === 'MEDIUM', 'Parse models/ prefix with level');
$gLegacy = ccrm_marveen_parse_gemini_model('gemini-2.5-flash');
assertTrue($gLegacy['model'] === 'gemini-2.5-flash' && $gLegacy['thinkingLevel'] === '', 'Parse plain legacy Gemini model without level');
$gUrl = ccrm_marveen_build_api_url('gemini_api', '', 'gemini-4-carbon:high', 'AIzaTestKey');
assertTrue(str_contains($gUrl, '/models/gemini-4-carbon:generateContent') && !str_contains($gUrl, ':high'), 'Gemini API URL must strip thinkingLevel suffix');

// 9. Chat Interface connector runtime: Zero-PII public link, attachments vaulting, thread reset
$pdo->exec("CREATE TABLE IF NOT EXISTS `company_mailboxes` (`id` TEXT PRIMARY KEY, `name` TEXT, `address` TEXT, `is_active` INTEGER DEFAULT 1, `owner_user_id` TEXT, `settings_json` TEXT)");
$ciConn = [
    'id' => 'ci-test-1',
    'name' => 'Test Chat Interface',
    'settings' => [
        'connectorType' => 'chat_interface',
        'linkedAgentId' => '',
        'chatDefaultMode' => 'off',
        'chatPublicEnabled' => true,
        'chatPublicToken' => 'tok-test-1234567890abcdef',
        'chatWelcomeMessage' => 'Welcome! Tell us your name.',
    ],
];
$ciScope = ccrm_marveen_build_harness_scope($pdo, [
    'id' => 'ci-trig',
    'sourceType' => 'whatsapp',
    'sourceConnectorId' => 'ci-test-1',
    'autoReply' => true,
], [
    'sourceConnectorId' => 'ci-test-1',
    'sourceConnectorType' => 'chat_interface',
    'chatInterfaceConnectorId' => 'ci-test-1',
    'chatId' => 'ci-vis-001',
    'chatName' => 'Public Visitor',
    'isGroup' => false,
    'chatMode' => 'active',
], $agencySkill);
assertTrue($ciScope['zeroPiiOut'] === true, 'Public chat_interface must enforce zeroPiiOut === true');
assertTrue(!in_array('get_caller_record', $ciScope['allowedTools'], true), 'Public chat_interface must strip get_caller_record');

$visCreated = ccrm_marveen_chat_interface_create_thread($pdo, $ciConn, ['name' => 'Public Alice', 'phone' => '+421900111222'], 'visitor');
assertTrue(($visCreated['thread']['kind'] ?? '') === 'visitor' && !empty($visCreated['thread']['sessionToken']), 'Visitor thread generates high-entropy sessionToken');
assertTrue(($visCreated['messages'][0]['text'] ?? '') === 'Welcome! Tell us your name.', 'Visitor thread seeds welcome message');

// Attachment vaulting inside chat_interfaces/<id>/media/ + traversal check
$ciMediaDir = ccrm_marveen_chat_interface_dir('ci-test-1') . '/media';
$ciAttName = 'att_' . bin2hex(random_bytes(4)) . '.pdf';
file_put_contents($ciMediaDir . '/' . $ciAttName, '%PDF-1.4 chat interface cv');
$ciUpsert = json_decode(ccrm_marveen_execute_harness_tool($pdo, $ciScope, $aiConnector, 'u-1', 'upsert_caller_agency_worker', [
    'full_name' => 'Public Alice',
    'nationality' => 'Filipino',
], $steps, $sent), true);
assertTrue(!empty($ciUpsert['ok']) && !empty($ciScope['boundEntityId']), 'Chat Interface creates isolated candidate record');
$ciScope['incomingAttachments'] = [
    ['messageId' => 'att-ci-1', 'mediaUrl' => $ciAttName, 'fileName' => 'passport_ci.pdf', 'mimeType' => 'application/pdf'],
    ['messageId' => 'att-ci-trav', 'mediaUrl' => '../../etc/passwd', 'fileName' => 'passwd', 'mimeType' => 'text/plain'],
];
$ciVaulted = ccrm_marveen_harness_vault_attachments($pdo, $ciScope);
assertTrue($ciVaulted === 1, 'Chat Interface attachment vaults valid media and blocks traversal');
$ciStoredFile = (string)$pdo->query("SELECT storage_name FROM agency_worker_files WHERE worker_id = " . $pdo->quote((string)$ciScope['boundEntityId']) . " LIMIT 1")->fetchColumn();
if ($ciStoredFile !== '') {
    @unlink(dirname(__DIR__) . '/public/uploads/' . $ciStoredFile);
}

// Thread reset clears messages & removes agent_chat_bindings row
ccrm_marveen_chat_interface_send($pdo, $ciConn, (string)$visCreated['thread']['id'], 'visitor', 'Public Alice', 'Hello team');
$pdo->prepare("INSERT OR REPLACE INTO `agent_chat_bindings` (`connector_id`, `chat_id`, `entity_type`, `entity_id`) VALUES (?, ?, 'agency_worker', 'agw-dummy')")
    ->execute(['ci-test-1', (string)$visCreated['thread']['chatId']]);
ccrm_marveen_chat_interface_reset_thread($pdo, $ciConn, (string)$visCreated['thread']['id']);
$afterReset = ccrm_marveen_chat_interface_get_state($pdo, $ciConn);
assertTrue(count($afterReset['messages'][$visCreated['thread']['id']] ?? []) === 1, 'Reset keeps welcome message on visitor thread and clears chat history');
$leftBinding = ccrm_marveen_harness_get_binding($pdo, 'ci-test-1', (string)$visCreated['thread']['chatId']);
assertTrue($leftBinding === null, 'Reset deletes agent_chat_bindings row for fresh re-testing');
harnessRemoveTree(dirname($ciMediaDir));

// 10. Official Antigravity CLI (`agy`) slug mapping, credential hydration, PreToolUse gate & stdio MCP bridge
assertTrue(ccrm_marveen_to_agy_model_slug('') === 'gemini-4-hydrogen-low', 'Empty model defaults to gemini-4-hydrogen-low');
assertTrue(ccrm_marveen_to_agy_model_slug('gemini-4-hydrogen:xhigh') === 'gemini-4-hydrogen-xhigh', 'Hydrogen XHigh maps cleanly');
assertTrue(ccrm_marveen_to_agy_model_slug('gemini-4-neon:xhigh') === 'gemini-4-neon-xhigh', 'Neon XHigh maps cleanly');
assertTrue(ccrm_marveen_to_agy_model_slug('gemini-4-carbon:high') === 'gemini-4-carbon-high', 'Carbon High maps cleanly');
assertTrue(ccrm_marveen_to_agy_model_slug('gemini-4-carbon:xhigh') === 'gemini-4-carbon-high', 'Carbon XHigh clamps to high');
assertTrue(ccrm_marveen_to_agy_model_slug('claude-sonnet-5-5') === 'claude-sonnet-5-5-medium', 'Claude Sonnet 5.5 maps to medium effort');
assertTrue(ccrm_marveen_to_agy_model_slug('gemini-4-argon:medium') === 'gemini-4-hydrogen-low', 'Enterprise-only argon falls back to universal hydrogen-low');

// Snapshot + hydrate agy home + preserve 0-byte session markers + reject path traversal + purge stale .gemini_api_key + logout
$agyMockLogin = $tmpUploads . '/agy_login_home';
$agyMockWorker = $tmpUploads . '/agy_worker_home';
@mkdir($agyMockLogin . '/.config/antigravity', 0700, true);
@mkdir($agyMockLogin . '/.gemini/antigravity-cli', 0700, true);
file_put_contents($agyMockLogin . '/.config/antigravity/session.json', '{"token":"test-agy-session"}');
file_put_contents($agyMockLogin . '/.gemini/antigravity-cli/antigravity-oauth-token-unified', '{"token":"unified"}');
file_put_contents($agyMockLogin . '/.gemini/antigravity-cli/antigravity-oauth-token-unified-session', '');
file_put_contents($agyMockLogin . '/.gemini/settings.json', '{"shouldBeSkipped":true}');
$agyBundle = ccrm_marveen_snapshot_agy_home($agyMockLogin);
assertTrue(is_string($agyBundle) && str_starts_with($agyBundle, 'agy-oauth:'), 'Snapshot produces agy-oauth bundle');
@mkdir($agyMockWorker, 0700, true);
file_put_contents($agyMockWorker . '/.gemini_api_key', 'AIzaStaleKeyShouldBePurged');
assertTrue(ccrm_marveen_hydrate_agy_home($agyMockWorker, (string)$agyBundle, true), 'Hydrate agy-oauth bundle succeeds');
assertTrue(is_file($agyMockWorker . '/.config/antigravity/session.json'), 'Hydrated session credential exists');
assertTrue(is_file($agyMockWorker . '/.gemini/antigravity-cli/antigravity-oauth-token-unified'), 'Hydrated unified token exists');
assertTrue(is_file($agyMockWorker . '/.gemini/antigravity-cli/antigravity-oauth-token-unified-session') && filesize($agyMockWorker . '/.gemini/antigravity-cli/antigravity-oauth-token-unified-session') === 0, 'Hydrated 0-byte unified session marker file exists');
assertTrue(!is_file($agyMockWorker . '/.gemini/settings.json'), 'Snapshot skips settings.json');
assertTrue(!is_file($agyMockWorker . '/.gemini_api_key'), 'Hydration purges stale .gemini_api_key');

$logoutDir = ccrm_marveen_storage_root() . '/connectors/logout-test-1';
@mkdir($logoutDir . '/.gemini/antigravity-cli', 0700, true);
file_put_contents($logoutDir . '/.oauth-token', 'agy-oauth:dummy');
file_put_contents($logoutDir . '/.gemini_api_key', 'AIzaDummy');
file_put_contents($logoutDir . '/.gemini/antigravity-cli/antigravity-oauth-token-unified', 'tok');
file_put_contents($logoutDir . '/.gemini/antigravity-cli/antigravity-oauth-token-unified-session', '');
ccrm_marveen_logout('logout-test-1', 'antigravity');
assertTrue(!is_file($logoutDir . '/.oauth-token') && !is_file($logoutDir . '/.gemini_api_key') && !is_file($logoutDir . '/.gemini/antigravity-cli/antigravity-oauth-token-unified-session'), 'ccrm_marveen_logout removes all auth tokens and session markers');

$travPayload = 'agy-oauth:' . base64_encode(json_encode(['v' => 1, 'files' => ['../escape.txt' => base64_encode('bad'), '.gemini/ok.json' => base64_encode('good')]]));
ccrm_marveen_hydrate_agy_home($agyMockWorker, $travPayload, true);
assertTrue(!is_file($tmpUploads . '/escape.txt'), 'Hydration rejects path traversal');
assertTrue(is_file($agyMockWorker . '/.gemini/ok.json'), 'Hydration writes valid .gemini file');

// Test PreToolUse hook security gate via proc_open
$phpCli = ccrm_marveen_find_php_cli();
$gateScript = $root . '/public/api/marveen/marveen_harness_gate.php';
$runGate = static function (string $stdinJson) use ($phpCli, $gateScript): array {
    $proc = proc_open([$phpCli, $gateScript], [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    assertTrue(is_resource($proc), 'Spawn marveen_harness_gate.php');
    fwrite($pipes[0], $stdinJson);
    fclose($pipes[0]);
    $out = (string)stream_get_contents($pipes[1]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    $exit = proc_close($proc);
    $decoded = json_decode(trim($out), true);
    return ['exit' => $exit, 'json' => $decoded, 'raw' => $out];
};
foreach ([
    ['toolCall' => ['name' => 'run_command', 'args' => ['CommandLine' => 'cat /etc/passwd']]],
    ['toolCall' => ['name' => 'read_file', 'args' => ['Path' => '/var/www/html/config.php']]],
    ['toolCall' => ['name' => 'write_file', 'args' => ['Path' => '/tmp/x', 'Content' => 'y']]],
    ['toolCall' => ['name' => 'search_web', 'args' => ['query' => 'test']]],
    ['toolCall' => ['name' => 'invoke_subagent', 'args' => ['Prompt' => 'hack']]],
    ['toolCall' => ['name' => 'call_mcp_tool', 'args' => ['ServerName' => 'ccrm', 'ToolName' => 'list_clients']]],
] as $blockedCall) {
    $gRes = $runGate((string)json_encode($blockedCall));
    assertTrue($gRes['exit'] === 0 && ($gRes['json']['decision'] ?? '') === 'deny', 'Gate exits 0 with decision=deny for ' . $blockedCall['toolCall']['name']);
}
$gInvalid = $runGate('{broken json');
assertTrue($gInvalid['exit'] === 0 && ($gInvalid['json']['decision'] ?? '') === 'deny', 'Gate fails closed with exit 0 and deny on malformed JSON');
$gAllowEager = $runGate((string)json_encode(['toolCall' => ['name' => 'mcp_koperniq_harness_reply_to_current_chat', 'args' => ['message' => 'hi']]]));
assertTrue($gAllowEager['exit'] === 0 && ($gAllowEager['json']['decision'] ?? '') === 'auto_approve', 'Gate allows eager koperniq_harness tool');
$gAllowLazy = $runGate((string)json_encode(['toolCall' => ['name' => 'call_mcp_tool', 'args' => ['ServerName' => 'koperniq_harness', 'ToolName' => 'reply_to_current_chat']]]));
assertTrue($gAllowLazy['exit'] === 0 && ($gAllowLazy['json']['decision'] ?? '') === 'auto_approve', 'Gate allows call_mcp_tool targeting koperniq_harness');

// Test scoped stdio MCP server against a temp SQLite DB
$stdioScript = $root . '/public/api/marveen/marveen_harness_mcp_stdio.php';
$stdioDbPath = $tmpUploads . '/stdio_test.sqlite';
$stdioPdo = new PDO('sqlite:' . $stdioDbPath);
$stdioPdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$stdioPdo->exec("
    CREATE TABLE system_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT);
    CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, email TEXT, role TEXT);
    CREATE TABLE leads (id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT, client_type TEXT, status TEXT, source TEXT, owner TEXT, phone TEXT, email TEXT, contact_person TEXT, country TEXT, interest_note TEXT, updated_at TEXT);
    CREATE TABLE agency_workers (id TEXT PRIMARY KEY, worker_code TEXT, full_name TEXT NOT NULL, preferred_name TEXT, email TEXT, phone TEXT, stage_id TEXT NOT NULL, worker_status TEXT NOT NULL, nationality TEXT, date_of_birth TEXT, profile_json TEXT, skills_json TEXT, notes TEXT, default_pay_rate REAL DEFAULT 0, default_bill_rate REAL DEFAULT 0, currency TEXT DEFAULT 'EUR', assigned_recruiter TEXT, created_by TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE agency_worker_checklists (id TEXT PRIMARY KEY, worker_id TEXT NOT NULL, item_key TEXT NOT NULL, label TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', expires_at TEXT, note TEXT, file_id TEXT, sort_order INTEGER DEFAULT 0);
    CREATE TABLE agency_worker_files (id TEXT PRIMARY KEY, worker_id TEXT NOT NULL, category TEXT NOT NULL, checklist_item_id TEXT, file_name TEXT NOT NULL, mime_type TEXT, size_bytes INTEGER DEFAULT 0, storage_name TEXT NOT NULL, uploaded_by TEXT, created_at TEXT);
    CREATE TABLE agency_timeline_events (id TEXT PRIMARY KEY, worker_id TEXT NOT NULL, event_type TEXT NOT NULL, title TEXT NOT NULL, description TEXT, meta_json TEXT, occurred_at TEXT, created_by TEXT, created_at TEXT);
    CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, priority TEXT NOT NULL, start_date TEXT, deadline TEXT NOT NULL, status TEXT NOT NULL, owner TEXT NOT NULL, created_by TEXT, related_lead_id TEXT, related_project_id TEXT, related_agency_worker_id TEXT, external_source TEXT, category TEXT, completed_at TEXT, archived INTEGER DEFAULT 0, comment_count INTEGER DEFAULT 0, created_at TEXT, updated_at TEXT);
    CREATE TABLE task_assignees (task_id TEXT NOT NULL, user_name TEXT NOT NULL, PRIMARY KEY (task_id, user_name));
    CREATE TABLE task_tags (task_id TEXT NOT NULL, tag_name TEXT NOT NULL, PRIMARY KEY (task_id, tag_name));
    CREATE TABLE task_activities (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, kind TEXT NOT NULL, event_type TEXT, author_name TEXT NOT NULL, body TEXT, meta_json TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE company_mailboxes (id TEXT PRIMARY KEY, name TEXT, address TEXT, is_active INTEGER DEFAULT 1, owner_user_id TEXT, settings_json TEXT);
");
$stdioPdo->exec("INSERT INTO users (id, name, role) VALUES ('u-1', 'Coordinator Anna', 'Admin')");
$stdioSpecFile = $tmpUploads . '/stdio_spec.json';
$stdioResFile = $tmpUploads . '/stdio_res.json';
$stdioScope = $ciScope;
$stdioScope['isSandbox'] = true;
$stdioScope['chatId'] = 'ci-stdio-visitor-01';
file_put_contents($stdioSpecFile, json_encode([
    'connector' => $aiConnector,
    'ownerUserId' => 'u-1',
    'harnessScope' => $stdioScope,
    'resultPath' => $stdioResFile,
    'sqlitePath' => $stdioDbPath,
    'uploadsDir' => $tmpUploads,
]));
$stdioProc = proc_open([$phpCli, $stdioScript, '--spec', $stdioSpecFile], [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $sPipes);
assertTrue(is_resource($stdioProc), 'Spawn marveen_harness_mcp_stdio.php');
fwrite($sPipes[0], json_encode(['jsonrpc' => '2.0', 'id' => 1, 'method' => 'initialize', 'params' => ['protocolVersion' => '2024-11-05']]) . "\n");
fwrite($sPipes[0], json_encode(['jsonrpc' => '2.0', 'method' => 'notifications/initialized']) . "\n");
fwrite($sPipes[0], json_encode(['jsonrpc' => '2.0', 'id' => 2, 'method' => 'tools/list']) . "\n");
fwrite($sPipes[0], json_encode(['jsonrpc' => '2.0', 'id' => 3, 'method' => 'tools/call', 'params' => ['name' => 'upsert_caller_agency_worker', 'arguments' => ['full_name' => 'Stdio Test Candidate', 'nationality' => 'Filipino']]]) . "\n");
fwrite($sPipes[0], json_encode(['jsonrpc' => '2.0', 'id' => 4, 'method' => 'tools/call', 'params' => ['name' => 'reply_to_current_chat', 'arguments' => ['message' => 'Hello from stdio MCP!']]]) . "\n");
fwrite($sPipes[0], json_encode(['jsonrpc' => '2.0', 'id' => 5, 'method' => 'tools/call', 'params' => ['name' => 'get_caller_record', 'arguments' => (object)[]]]) . "\n");
fclose($sPipes[0]);
$stdioOut = (string)stream_get_contents($sPipes[1]);
$stdioErr = (string)stream_get_contents($sPipes[2]);
fclose($sPipes[1]);
fclose($sPipes[2]);
$stdioExit = proc_close($stdioProc);
assertTrue($stdioExit === 0, 'Stdio MCP server exited cleanly: ' . $stdioErr);
$stdioLines = array_values(array_filter(array_map(static fn($l) => json_decode($l, true), explode("\n", trim($stdioOut)))));
assertTrue(count($stdioLines) === 5, 'Stdio MCP emitted 5 JSON-RPC responses (ignoring notification)');
$listedTools = $stdioLines[1]['result']['tools'] ?? [];
$listedNames = array_column($listedTools, 'name');
assertTrue(in_array('reply_to_current_chat', $listedNames, true), 'tools/list exposes reply_to_current_chat');
assertTrue(!in_array('get_caller_record', $listedNames, true), 'tools/list withholds get_caller_record on zeroPiiOut channel');
$replyToolDef = null;
foreach ($listedTools as $lt) {
    if (($lt['name'] ?? '') === 'reply_to_current_chat') {
        $replyToolDef = $lt;
        break;
    }
}
assertTrue(isset($replyToolDef['inputSchema']['properties']['message']['type']) && $replyToolDef['inputSchema']['properties']['message']['type'] === 'string', 'reply_to_current_chat preserves message string property when sanitized to lowercase JSON Schema');
assertTrue(in_array('message', $replyToolDef['inputSchema']['required'] ?? [], true), 'reply_to_current_chat preserves required=[message]');
assertTrue(empty($stdioLines[2]['result']['isError']), 'upsert_caller_agency_worker succeeds via stdio MCP');
assertTrue(empty($stdioLines[3]['result']['isError']), 'reply_to_current_chat succeeds via stdio MCP');
assertTrue(!empty($stdioLines[4]['result']['isError']), 'Unauthorized get_caller_record denied by stdio MCP');
$persistedRes = json_decode((string)@file_get_contents($stdioResFile), true);
assertTrue(($persistedRes['harnessScope']['sandboxReplies'][0] ?? '') === 'Hello from stdio MCP!', 'result.json records sandboxReplies');
assertTrue(!empty($persistedRes['sentReplyTargets']['harness_reply']), 'result.json records sentReplyTargets');
$candCount = (int)$stdioPdo->query("SELECT COUNT(*) FROM agency_workers WHERE full_name = 'Stdio Test Candidate'")->fetchColumn();
assertTrue($candCount === 1, 'Candidate persisted in SQLite via stdio MCP');

echo "ALL_HARNESS_TESTS_PASSED\n";
