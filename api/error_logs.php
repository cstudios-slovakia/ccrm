<?php
require_once dirname(__DIR__) . '/api/auth.php';
require_once dirname(__DIR__) . '/config.php';

header('Content-Type: application/json');
ccrm_send_cors('GET, DELETE, OPTIONS');

// Error logs can contain sensitive request data — restrict to administrators.
$user = ccrm_require_admin();

try {
    $pdo = get_db_connection();
    
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        $id = isset($_GET['id']) ? (int)$_GET['id'] : 0;
        if ($id > 0) {
            $stmt = $pdo->prepare(
                "SELECT `id`, `message`, `file`, `line`, `trace`, `request_uri`, `request_method`, `payload`, `created_at`
                   FROM `error_logs`
                  WHERE `id` = ?
                  LIMIT 1"
            );
            $stmt->execute([$id]);
            $log = $stmt->fetch(PDO::FETCH_ASSOC);
            if (!$log) {
                http_response_code(404);
                echo json_encode(['success' => false, 'message' => 'Error log not found.']);
                exit;
            }
            echo json_encode(['success' => true, 'log' => $log, 'logs' => [$log]]);
            exit;
        }

        $limit = isset($_GET['limit']) ? max(1, min(200, (int)$_GET['limit'])) : 100;
        $summaryOnly = (
            (isset($_GET['summary']) && ($_GET['summary'] === '1' || $_GET['summary'] === 'true'))
            || (isset($_GET['lite']) && ($_GET['lite'] === '1' || $_GET['lite'] === 'true'))
            || (isset($_GET['fields']) && $_GET['fields'] === 'summary')
        );
        // Existing UI callers (App.tsx, PersonalSettingsView.tsx, SettingsView.tsx) still read
        // selectedLog.trace & selectedLog.payload directly from the list response without a detail
        // fetch, so omit the LONGTEXT blobs only when the caller opts into ?summary=1 / ?lite=1.
        $cols = $summaryOnly
            ? "`id`, `message`, `file`, `line`, `request_uri`, `request_method`, `created_at`"
            : "`id`, `message`, `file`, `line`, `trace`, `request_uri`, `request_method`, `payload`, `created_at`";
        $stmt = $pdo->prepare("SELECT {$cols} FROM `error_logs` ORDER BY `created_at` DESC LIMIT ?");
        $stmt->bindValue(1, $limit, PDO::PARAM_INT);
        $stmt->execute();
        $logs = $stmt->fetchAll(PDO::FETCH_ASSOC);
        echo json_encode(['success' => true, 'logs' => $logs]);
        exit;
    }
    
    if ($_SERVER['REQUEST_METHOD'] === 'DELETE') {
        // Wiping the traces of an intrusion is itself a security event.
        $cleared = (int)$pdo->query("SELECT COUNT(*) FROM `error_logs`")->fetchColumn();
        ccrm_audit_log($pdo, $user, 'error_logs.clear', 'Cleared ' . $cleared . ' error log row(s)');
        $pdo->exec("DELETE FROM `error_logs`");
        echo json_encode(['success' => true, 'message' => 'Error logs cleared successfully.']);
        exit;
    }
    
    http_response_code(405);
    echo json_encode(['success' => false, 'message' => 'Method not allowed.']);
} catch (\Exception $e) {
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Database error.']);
}
