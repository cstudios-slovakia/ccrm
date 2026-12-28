<?php
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/workflows_engine.php';
require_once __DIR__ . '/record_delete_modules_lib.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');
ccrm_send_cors('GET, POST, OPTIONS');

$sessionUser = ccrm_require_auth();
$configFile = dirname(__DIR__) . '/config.php';
if (!file_exists($configFile)) {
    http_response_code(503);
    echo json_encode(['success' => false, 'message' => (KOPERNIQ_PRODUCT_NAME . ' is not installed.')]);
    exit;
}
require_once $configFile;

try {
    $pdo = get_db_connection();
    ccrm_apply_schema($pdo);
} catch (\Throwable $e) {
    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Database connection failed.']);
    exit;
}

$action = $_GET['action'] ?? '';

// Module RBAC (VULN-01). Being signed in is not enough: workflows run with
// system privileges (send mail, change projects, create records, call the AI key)
// and their logs hold lead/client payloads. Reading needs `automation` view;
// every write and a manual run needs `automation` edit. Settings actions are
// admin-only and check that themselves.
require_once __DIR__ . '/read_scope.php';
$automationScope = ccrm_read_scope($pdo, $sessionUser);
$automationAllowed = ($_SERVER['REQUEST_METHOD'] === 'GET')
    ? ccrm_can($automationScope, 'automation')
    : ccrm_can_edit($automationScope, 'automation');
if (!$automationAllowed) {
    http_response_code(403);
    echo json_encode(['success' => false, 'message' => 'Forbidden']);
    exit;
}

// Helpers

/** The workflow's current name, or null when it does not exist. */
function ccrm_workflow_name(\PDO $pdo, string $id): ?string {
    $stmt = $pdo->prepare("SELECT `name` FROM `workflows` WHERE `id` = ? LIMIT 1");
    $stmt->execute([$id]);
    $name = $stmt->fetchColumn();
    return $name === false ? null : (string)$name;
}

function generate_uuid() {
    return sprintf('%04x%04x-%04x-%04x-%04x-%04x%04x%04x',
        mt_rand(0, 0xffff), mt_rand(0, 0xffff),
        mt_rand(0, 0xffff),
        mt_rand(0, 0x0fff) | 0x4000,
        mt_rand(0, 0x3fff) | 0x8000,
        mt_rand(0, 0xffff), mt_rand(0, 0xffff), mt_rand(0, 0xffff)
    );
}

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    if ($action === 'list') {
        try {
            $summaryOnly = (
                (isset($_GET['summary']) && ($_GET['summary'] === '1' || $_GET['summary'] === 'true'))
                || (isset($_GET['lite']) && ($_GET['lite'] === '1' || $_GET['lite'] === 'true'))
                || (isset($_GET['fields']) && $_GET['fields'] === 'summary')
            );
            // Existing AutomationView.tsx still passes list rows directly into handleEditWorkflow()
            // without fetching action=get, so keep decoded nodes/edges on default list requests;
            // always drop the duplicate raw *_json strings (unused anywhere in src/) and allow
            // ?summary=1 / ?lite=1 to skip nodes_json & edges_json completely.
            $cols = $summaryOnly
                ? "`id`, `name`, `description`, `is_active`, `trigger_type`, `trigger_config_json`, `created_at`, `updated_at`"
                : "`id`, `name`, `description`, `is_active`, `trigger_type`, `trigger_config_json`, `nodes_json`, `edges_json`, `created_at`, `updated_at`";
            $stmt = $pdo->query("SELECT {$cols} FROM `workflows` ORDER BY `created_at` DESC LIMIT 200");
            $workflows = $stmt->fetchAll(PDO::FETCH_ASSOC);

            // Get statistics from logs
            $statsStmt = $pdo->query("
                SELECT 
                    `workflow_id`,
                    COUNT(*) as total_runs,
                    SUM(CASE WHEN `status` = 'success' THEN 1 ELSE 0 END) as success_runs,
                    SUM(CASE WHEN `status` = 'failed' THEN 1 ELSE 0 END) as failed_runs,
                    MAX(`created_at`) as last_run
                FROM `workflow_logs`
                GROUP BY `workflow_id`
                LIMIT 200
            ");
            $stats = [];
            while ($row = $statsStmt->fetch(PDO::FETCH_ASSOC)) {
                $stats[$row['workflow_id']] = [
                    'total_runs' => (int)$row['total_runs'],
                    'success_runs' => (int)$row['success_runs'],
                    'failed_runs' => (int)$row['failed_runs'],
                    'last_run' => $row['last_run']
                ];
            }

            // Merge stats into workflows
            foreach ($workflows as &$wf) {
                $wfId = $wf['id'];
                $wf['stats'] = $stats[$wfId] ?? [
                    'total_runs' => 0,
                    'success_runs' => 0,
                    'failed_runs' => 0,
                    'last_run' => null
                ];
                // Decode JSON fields and drop raw duplicate *_json strings.
                $wf['trigger_config'] = json_decode($wf['trigger_config_json'] ?? '{}', true);
                unset($wf['trigger_config_json']);
                if (!$summaryOnly) {
                    $wf['nodes'] = json_decode($wf['nodes_json'] ?? '[]', true);
                    $wf['edges'] = json_decode($wf['edges_json'] ?? '[]', true);
                    unset($wf['nodes_json'], $wf['edges_json']);
                }
            }
            unset($wf);

            echo json_encode(['success' => true, 'workflows' => $workflows]);
        } catch (\Throwable $e) {
            ccrm_log_exception($e);
            http_response_code(500);
            echo json_encode(['success' => false, 'message' => 'An internal error occurred.']);
        }
        exit;
    }

    if ($action === 'get') {
        $id = $_GET['id'] ?? '';
        if (!$id) {
            http_response_code(400);
            echo json_encode(['success' => false, 'message' => 'Missing workflow ID']);
            exit;
        }

        try {
            $stmt = $pdo->prepare("SELECT * FROM `workflows` WHERE `id` = ? LIMIT 1");
            $stmt->execute([$id]);
            $wf = $stmt->fetch(PDO::FETCH_ASSOC);

            if (!$wf) {
                http_response_code(404);
                echo json_encode(['success' => false, 'message' => 'Workflow not found']);
                exit;
            }

            $wf['trigger_config'] = json_decode($wf['trigger_config_json'] ?? '{}', true);
            $wf['nodes'] = json_decode($wf['nodes_json'] ?? '[]', true);
            $wf['edges'] = json_decode($wf['edges_json'] ?? '[]', true);
            unset($wf['trigger_config_json'], $wf['nodes_json'], $wf['edges_json']);

            echo json_encode(['success' => true, 'workflow' => $wf]);
        } catch (\Throwable $e) {
            ccrm_log_exception($e);
            http_response_code(500);
            echo json_encode(['success' => false, 'message' => 'An internal error occurred.']);
        }
        exit;
    }

    if ($action === 'logs') {
        $id = $_GET['id'] ?? '';
        if (!$id) {
            http_response_code(400);
            echo json_encode(['success' => false, 'message' => 'Missing workflow ID']);
            exit;
        }

        try {
            $limit = isset($_GET['limit']) ? max(1, min(200, (int)$_GET['limit'])) : 100;
            $stmt = $pdo->prepare("SELECT `id`, `workflow_id`, `queue_id`, `status`, `execution_time_ms`, `trigger_event`, `execution_log_json`, `created_at` FROM `workflow_logs` WHERE `workflow_id` = ? ORDER BY `created_at` DESC LIMIT ?");
            $stmt->bindValue(1, $id, PDO::PARAM_STR);
            $stmt->bindValue(2, $limit, PDO::PARAM_INT);
            $stmt->execute();
            $logs = $stmt->fetchAll(PDO::FETCH_ASSOC);

            foreach ($logs as &$log) {
                $log['execution_log'] = json_decode($log['execution_log_json'] ?? '[]', true);
                unset($log['execution_log_json']);
            }
            unset($log);

            echo json_encode(['success' => true, 'logs' => $logs]);
        } catch (\Throwable $e) {
            ccrm_log_exception($e);
            http_response_code(500);
            echo json_encode(['success' => false, 'message' => 'An internal error occurred.']);
        }
        exit;
    }

    if ($action === 'get_settings') {
        ccrm_require_admin();
        $cfg = ccrm_load_automation_config($pdo);
        echo json_encode(['success' => true, 'settings' => ['cronToken' => $cfg['cronToken'] ?? '']]);
        exit;
    }
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $payload = json_decode(file_get_contents('php://input'), true) ?: [];

    if ($action === 'save') {
        $id = trim($payload['id'] ?? '');
        $name = trim($payload['name'] ?? 'Untitled Workflow');
        $description = trim($payload['description'] ?? '');
        $trigger_type = trim($payload['trigger_type'] ?? 'manual');
        $trigger_config = $payload['trigger_config'] ?? [];
        $nodes = $payload['nodes'] ?? [];
        $edges = $payload['edges'] ?? [];
        $is_active = isset($payload['is_active']) ? (int)$payload['is_active'] : 1;

        $trigger_config_json = json_encode($trigger_config, JSON_UNESCAPED_UNICODE);
        $nodes_json = json_encode($nodes, JSON_UNESCAPED_UNICODE);
        $edges_json = json_encode($edges, JSON_UNESCAPED_UNICODE);

        try {
            if ($id === '') {
                // Insert
                $id = 'wf-' . generate_uuid();
                $stmt = $pdo->prepare("
                    INSERT INTO `workflows` (`id`, `name`, `description`, `trigger_type`, `trigger_config_json`, `nodes_json`, `edges_json`, `is_active`)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ");
                $stmt->execute([$id, $name, $description, $trigger_type, $trigger_config_json, $nodes_json, $edges_json, $is_active]);
            } else {
                // Update
                $stmt = $pdo->prepare("
                    UPDATE `workflows`
                    SET `name` = ?, `description` = ?, `trigger_type` = ?, `trigger_config_json` = ?, `nodes_json` = ?, `edges_json` = ?, `is_active` = ?
                    WHERE `id` = ?
                ");
                $stmt->execute([$name, $description, $trigger_type, $trigger_config_json, $nodes_json, $edges_json, $is_active, $id]);
            }
            ccrm_audit_log($pdo, $sessionUser, 'workflow.save', ccrm_workflow_audit_detail($id, $name, [
                'trigger' => $trigger_type,
                'active' => $is_active ? 'yes' : 'no',
            ]));

            echo json_encode(['success' => true, 'id' => $id]);
        } catch (\Throwable $e) {
            ccrm_log_exception($e);
            http_response_code(500);
            echo json_encode(['success' => false, 'message' => 'An internal error occurred.']);
        }
        exit;
    }

    if ($action === 'clone') {
        $id = trim($payload['id'] ?? '');
        if (!$id) {
            http_response_code(400);
            echo json_encode(['success' => false, 'message' => 'Missing workflow ID to clone']);
            exit;
        }

        try {
            $stmt = $pdo->prepare("SELECT * FROM `workflows` WHERE `id` = ? LIMIT 1");
            $stmt->execute([$id]);
            $wf = $stmt->fetch(PDO::FETCH_ASSOC);

            if (!$wf) {
                http_response_code(404);
                echo json_encode(['success' => false, 'message' => 'Workflow not found']);
                exit;
            }

            $newId = 'wf-' . generate_uuid();
            $newName = $wf['name'] . ' (Copy)';
            
            $ins = $pdo->prepare("
                INSERT INTO `workflows` (`id`, `name`, `description`, `trigger_type`, `trigger_config_json`, `nodes_json`, `edges_json`, `is_active`)
                VALUES (?, ?, ?, ?, ?, ?, ?, 0)
            ");
            $ins->execute([$newId, $newName, $wf['description'], $wf['trigger_type'], $wf['trigger_config_json'], $wf['nodes_json'], $wf['edges_json']]);
            ccrm_audit_log($pdo, $sessionUser, 'workflow.clone', ccrm_workflow_audit_detail($newId, $newName, ['from' => $id]));

            echo json_encode(['success' => true, 'id' => $newId]);
        } catch (\Throwable $e) {
            ccrm_log_exception($e);
            http_response_code(500);
            echo json_encode(['success' => false, 'message' => 'An internal error occurred.']);
        }
        exit;
    }

    if ($action === 'toggle_active') {
        $id = trim($payload['id'] ?? '');
        $is_active = (int)($payload['is_active'] ?? 0);
        if (!$id) {
            http_response_code(400);
            echo json_encode(['success' => false, 'message' => 'Missing workflow ID']);
            exit;
        }

        try {
            $stmt = $pdo->prepare("UPDATE `workflows` SET `is_active` = ? WHERE `id` = ?");
            $stmt->execute([$is_active, $id]);
            ccrm_audit_log($pdo, $sessionUser, 'workflow.toggle', ccrm_workflow_audit_detail($id, ccrm_workflow_name($pdo, $id), [
                'active' => $is_active ? 'yes' : 'no',
            ]));
            echo json_encode(['success' => true]);
        } catch (\Throwable $e) {
            ccrm_log_exception($e);
            http_response_code(500);
            echo json_encode(['success' => false, 'message' => 'An internal error occurred.']);
        }
        exit;
    }

    if ($action === 'delete') {
        $id = trim($payload['id'] ?? '');
        if (!$id) {
            http_response_code(400);
            echo json_encode(['success' => false, 'message' => 'Missing workflow ID']);
            exit;
        }

        try {
            // Not found is still a success: the caller's intent is met. Permission was checked above.
            $res = ccrm_delete_workflow_for_user($pdo, $sessionUser, $id);
            echo json_encode(['success' => true]);
        } catch (\Throwable $e) {
            ccrm_log_exception($e);
            http_response_code(500);
            echo json_encode(['success' => false, 'message' => 'An internal error occurred.']);
        }
        exit;
    }

    if ($action === 'save_settings') {
        ccrm_require_admin();
        $existing = ccrm_load_automation_config($pdo);

        // AI provider keys are stored in INTEGRATIONS_CONFIG (Settings -> AI);
        // this config only holds the cron endpoint token.
        $newCfg = ['cronToken' => $payload['cronToken'] ?? $existing['cronToken']];

        $stmt = $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('AUTOMATION_CONFIG', ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)");
        $stmt->execute([json_encode($newCfg)]);

        echo json_encode(['success' => true]);
        exit;
    }

    if ($action === 'trigger_manual') {
        $id = trim($payload['id'] ?? '');
        $triggerPayload = $payload['payload'] ?? ['triggered_by' => $sessionUser['email']];
        if (!$id) {
            http_response_code(400);
            echo json_encode(['success' => false, 'message' => 'Missing workflow ID']);
            exit;
        }
        
        try {
            $stmt = $pdo->prepare("SELECT * FROM `workflows` WHERE `id` = ? LIMIT 1");
            $stmt->execute([$id]);
            $wf = $stmt->fetch(PDO::FETCH_ASSOC);
            
            if (!$wf) {
                http_response_code(404);
                echo json_encode(['success' => false, 'message' => 'Workflow not found']);
                exit;
            }
            
            $result = ccrm_execute_workflow($wf, $triggerPayload, $pdo);
            echo json_encode(['success' => true, 'result' => $result]);
        } catch (\Throwable $e) {
            ccrm_log_exception($e);
            http_response_code(500);
            echo json_encode(['success' => false, 'message' => 'An internal error occurred.']);
        }
        exit;
    }
}

http_response_code(400);
echo json_encode(['success' => false, 'message' => 'Invalid Action']);
