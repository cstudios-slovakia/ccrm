<?php
/**
 * Developer Specifications (`dev_specs`) — Core Library.
 *
 * Enforces RBAC (`files.dev_specs`, `files.dev_specs.delete`), strict Employee IDOR
 * (only specs linked to the caller's own assigned/owned tasks are readable; client
 * metadata stripped when caller lacks clients/leads access), versioning on title/content
 * change, archive-vs-409-hard-delete guard with recycle bin snapshot & audit log,
 * private attachment storage, per-user read tracking, and dev_spec_updated notifications.
 *
 * All functions use function_exists() guards so dual-path loaders never collide.
 */

require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/permissions.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/task_people.php';
require_once __DIR__ . '/task_done.php';
require_once __DIR__ . '/notifications_lib.php';
require_once __DIR__ . '/deleted_records.php';

if (!defined('CCRM_DEV_SPEC_MAX_UPLOAD_BYTES')) {
    define('CCRM_DEV_SPEC_MAX_UPLOAD_BYTES', 15 * 1024 * 1024);
}

if (!function_exists('ccrm_dev_spec_allowed_extensions')) {
    /** @return array<string,string[]> ext => allowed mime prefixes/exact */
    function ccrm_dev_spec_allowed_extensions(): array {
        return [
            'png'  => ['image/png'],
            'jpg'  => ['image/jpeg'],
            'jpeg' => ['image/jpeg'],
            'webp' => ['image/webp'],
            'pdf'  => ['application/pdf'],
            'md'   => ['text/', 'application/octet-stream'],
            'txt'  => ['text/', 'application/octet-stream'],
            'csv'  => ['text/', 'application/csv', 'application/vnd.ms-excel', 'application/octet-stream'],
            'docx' => ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip', 'application/octet-stream'],
            'xlsx' => ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/zip', 'application/octet-stream'],
            'zip'  => ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
        ];
    }
}

if (!function_exists('ccrm_dev_spec_upload_dir')) {
    function ccrm_dev_spec_upload_dir(): string {
        $base = function_exists('ccrm_uploads_dir')
            ? ccrm_uploads_dir()
            : dirname(__DIR__, 2) . '/uploads/';
        $dir = rtrim($base, "/\\") . '/_dev_specs/';
        if (!is_dir($dir)) {
            @mkdir($dir, 0775, true);
        }
        $htaccess = $dir . '.htaccess';
        if (!is_file($htaccess)) {
            @file_put_contents(
                $htaccess,
                "<IfModule mod_authz_core.c>\nRequire all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\nDeny from all\n</IfModule>\n"
            );
        }
        return $dir;
    }
}

if (!function_exists('ccrm_dev_spec_private_path')) {
    function ccrm_dev_spec_private_path(string $storagePath): ?string {
        $name = basename(trim($storagePath));
        if (!preg_match('/^ds_[a-f0-9]{24}\.bin$/', $name)) {
            return null;
        }
        $path = ccrm_dev_spec_upload_dir() . $name;
        return is_file($path) ? $path : null;
    }
}

if (!function_exists('ccrm_dev_spec_validate_upload')) {
    /**
     * Validate extension + magic bytes of an uploaded dev-spec attachment.
     *
     * @return array{ok:bool,file_name?:string,mime_type?:string,error?:string}
     */
    function ccrm_dev_spec_validate_upload(string $rawName, string $bytes): array {
        $clean = str_replace(["\0", "\r", "\n"], '', trim($rawName));
        $clean = basename(str_replace('\\', '/', $clean));
        $clean = trim((string)preg_replace('/[\x00-\x1F\x7F]/u', '', $clean));
        if ($clean === '' || $clean === '.' || $clean === '..' || str_contains($clean, '..')) {
            return ['ok' => false, 'error' => 'Invalid filename.'];
        }
        $clean = mb_substr($clean, 0, 200);
        $ext = strtolower(pathinfo($clean, PATHINFO_EXTENSION));
        $allow = ccrm_dev_spec_allowed_extensions();
        if ($ext === '' || !isset($allow[$ext])) {
            return ['ok' => false, 'error' => 'File type not allowed. Allowed: ' . implode(', ', array_keys($allow)) . '.'];
        }
        $size = strlen($bytes);
        if ($size === 0) {
            return ['ok' => false, 'error' => 'File is empty.'];
        }
        if ($size > CCRM_DEV_SPEC_MAX_UPLOAD_BYTES) {
            return ['ok' => false, 'error' => 'File exceeds 15 MB limit.'];
        }
        // Magic-byte signature checks for binary types
        if ($ext === 'png' && substr($bytes, 0, 8) !== "\x89PNG\r\n\x1a\n") {
            return ['ok' => false, 'error' => 'Invalid PNG signature.'];
        }
        if (($ext === 'jpg' || $ext === 'jpeg') && substr($bytes, 0, 3) !== "\xFF\xD8\xFF") {
            return ['ok' => false, 'error' => 'Invalid JPEG signature.'];
        }
        if ($ext === 'webp' && !(substr($bytes, 0, 4) === 'RIFF' && substr($bytes, 8, 4) === 'WEBP')) {
            return ['ok' => false, 'error' => 'Invalid WebP signature.'];
        }
        if ($ext === 'pdf' && substr($bytes, 0, 5) !== '%PDF-') {
            return ['ok' => false, 'error' => 'Invalid PDF signature.'];
        }
        if (in_array($ext, ['zip', 'docx', 'xlsx'], true) && substr($bytes, 0, 2) !== 'PK') {
            return ['ok' => false, 'error' => 'Invalid ZIP/Office signature.'];
        }
        if (in_array($ext, ['md', 'txt', 'csv'], true) && str_contains(substr($bytes, 0, 4096), "\0")) {
            return ['ok' => false, 'error' => 'Binary bytes are not allowed in text files.'];
        }

        $detected = 'application/octet-stream';
        if (function_exists('finfo_open')) {
            $fi = @finfo_open(FILEINFO_MIME_TYPE);
            if ($fi) {
                $m = @finfo_buffer($fi, $bytes);
                if (is_string($m) && $m !== '') {
                    $detected = $m;
                }
                @finfo_close($fi);
            }
        }
        $mimeMap = [
            'png' => 'image/png',
            'jpg' => 'image/jpeg',
            'jpeg' => 'image/jpeg',
            'webp' => 'image/webp',
            'pdf' => 'application/pdf',
            'md' => 'text/markdown',
            'txt' => 'text/plain',
            'csv' => 'text/csv',
            'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'zip' => 'application/zip',
        ];
        $mime = $mimeMap[$ext] ?? $detected;
        return ['ok' => true, 'file_name' => $clean, 'mime_type' => $mime];
    }
}

if (!function_exists('ccrm_dev_spec_perms')) {
    function ccrm_dev_spec_perms(array $scope): array {
        if (!empty($scope['isAdmin'])) {
            return ['view' => true, 'edit' => true, 'delete' => true];
        }
        $perms = $scope['permissions'] ?? ($scope['perms'] ?? []);
        return ccrm_perm_module($perms, 'files.dev_specs');
    }
}

if (!function_exists('ccrm_dev_spec_can_view_registry')) {
    function ccrm_dev_spec_can_view_registry(array $scope): bool {
        return !empty(ccrm_dev_spec_perms($scope)['view']);
    }
}

if (!function_exists('ccrm_dev_spec_can_manage')) {
    function ccrm_dev_spec_can_manage(array $scope): bool {
        return !empty(ccrm_dev_spec_perms($scope)['edit']);
    }
}

if (!function_exists('ccrm_dev_spec_can_delete')) {
    function ccrm_dev_spec_can_delete(array $scope): bool {
        return !empty(ccrm_dev_spec_perms($scope)['delete']);
    }
}

if (!function_exists('ccrm_dev_spec_can_see_clients')) {
    function ccrm_dev_spec_can_see_clients(array $scope): bool {
        if (!empty($scope['isAdmin'])) {
            return true;
        }
        return ccrm_can($scope, 'clients') || ccrm_can($scope, 'leads');
    }
}

if (!function_exists('ccrm_dev_spec_employee_can_read')) {
    /**
     * Strict IDOR guard for users without files.dev_specs permission:
     * returns true ONLY if the spec is linked to at least one real task
     * owned by or assigned to the caller.
     */
    function ccrm_dev_spec_employee_can_read(\PDO $pdo, array $scope, string $specId): bool {
        $uid = (string)($scope['sessionUserId'] ?? ($scope['userId'] ?? ''));
        $uname = (string)($scope['sessionUserName'] ?? ($scope['userName'] ?? ''));
        if ($uid === '' && $uname === '') {
            return false;
        }
        [$ownSql, $ownParams] = ccrm_task_person_sql($pdo, 't.`owner_id`', 't.`owner`', $uid, $uname);
        [$asgSql, $asgParams] = ccrm_task_person_sql($pdo, 'a.`user_id`', 'a.`user_name`', $uid, $uname);
        $sql = "SELECT 1
                  FROM `dev_spec_links` l
                  JOIN `tasks` t ON t.`id` = l.`entity_id` AND " . ccrm_sql_real_tasks('t') . "
                 WHERE l.`spec_id` = ?
                   AND l.`entity_type` = 'task'
                   AND (
                       ({$ownSql})
                       OR EXISTS (
                           SELECT 1 FROM `task_assignees` a
                            WHERE a.`task_id` = t.`id` AND ({$asgSql})
                       )
                   )
                 LIMIT 1";
        $stmt = $pdo->prepare($sql);
        $stmt->execute(array_merge([$specId], $ownParams, $asgParams));
        return (bool)$stmt->fetchColumn();
    }
}

if (!function_exists('ccrm_dev_spec_assert_read')) {
    /**
     * Authorizes read access to a single spec.
     * For callers WITHOUT files.dev_specs registry access, ALWAYS returns 403
     * when not linked to their own task (even if spec id does not exist) so
     * spec IDs cannot be enumerated.
     *
     * @return array{ok:bool,status?:int,error?:string,spec?:array}
     */
    function ccrm_dev_spec_assert_read(\PDO $pdo, array $scope, string $specId): array {
        $specId = trim($specId);
        if ($specId === '') {
            return ['ok' => false, 'status' => 400, 'error' => 'spec_id is required.'];
        }
        $canRegistry = ccrm_dev_spec_can_view_registry($scope);
        if (!$canRegistry && !ccrm_dev_spec_employee_can_read($pdo, $scope, $specId)) {
            return ['ok' => false, 'status' => 403, 'error' => 'Forbidden: specification is not assigned to your tasks.'];
        }
        $stmt = $pdo->prepare(
            "SELECT s.*, l.`name` AS `client_name`
               FROM `dev_specs` s
               LEFT JOIN `leads` l ON l.`id` = s.`client_id`
              WHERE s.`id` = ?
              LIMIT 1"
        );
        $stmt->execute([$specId]);
        $row = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$row) {
            return ['ok' => false, 'status' => 404, 'error' => 'Specification not found.'];
        }
        return ['ok' => true, 'spec' => $row];
    }
}

if (!function_exists('ccrm_dev_spec_project_for_scope')) {
    function ccrm_dev_spec_project_for_scope(array $spec, array $scope): array {
        $spec['current_version'] = (int)($spec['current_version'] ?? 1);
        $spec['version'] = $spec['current_version'];
        if (!ccrm_dev_spec_can_see_clients($scope)) {
            unset($spec['client_id'], $spec['client_name']);
        }
        return $spec;
    }
}

if (!function_exists('ccrm_dev_spec_next_code')) {
    function ccrm_dev_spec_next_code(\PDO $pdo): string {
        $year = date('Y');
        $prefix = "SPEC-{$year}-";
        $stmt = $pdo->prepare(
            "SELECT `code` FROM `dev_specs` WHERE `code` LIKE ? ORDER BY `code` DESC LIMIT 1 FOR UPDATE"
        );
        $stmt->execute([$prefix . '%']);
        $last = (string)($stmt->fetchColumn() ?: '');
        $seq = 1;
        if ($last !== '' && preg_match('/^SPEC-\d{4}-(\d+)$/', $last, $m)) {
            $seq = ((int)$m[1]) + 1;
        }
        return sprintf('SPEC-%s-%04d', $year, $seq);
    }
}

if (!function_exists('ccrm_dev_spec_read_state_map')) {
    /**
     * @param string[] $specIds
     * @return array<string,int> spec_id => last_seen_version
     */
    function ccrm_dev_spec_read_state_map(\PDO $pdo, string $userId, array $specIds): array {
        if ($userId === '' || empty($specIds)) {
            return [];
        }
        $ph = implode(',', array_fill(0, count($specIds), '?'));
        $stmt = $pdo->prepare(
            "SELECT `spec_id`, `last_seen_version` FROM `dev_spec_reads`
              WHERE `user_id` = ? AND `spec_id` IN ({$ph})"
        );
        $stmt->execute(array_merge([$userId], array_values($specIds)));
        $out = [];
        foreach ($stmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $r) {
            $out[(string)$r['spec_id']] = (int)$r['last_seen_version'];
        }
        return $out;
    }
}

if (!function_exists('ccrm_dev_spec_link_counts_map')) {
    /**
     * @param string[] $specIds
     * @return array<string,array{projects:int,tickets:int,tasks:int,total:int}>
     */
    function ccrm_dev_spec_link_counts_map(\PDO $pdo, array $specIds): array {
        if (empty($specIds)) {
            return [];
        }
        $ph = implode(',', array_fill(0, count($specIds), '?'));
        $stmt = $pdo->prepare(
            "SELECT `spec_id`, `entity_type`, COUNT(*) AS `cnt`
               FROM `dev_spec_links`
              WHERE `spec_id` IN ({$ph})
              GROUP BY `spec_id`, `entity_type`"
        );
        $stmt->execute(array_values($specIds));
        $out = [];
        foreach ($stmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $r) {
            $sid = (string)$r['spec_id'];
            if (!isset($out[$sid])) {
                $out[$sid] = ['projects' => 0, 'tickets' => 0, 'tasks' => 0, 'total' => 0];
            }
            $et = (string)$r['entity_type'];
            $c = (int)$r['cnt'];
            if ($et === 'project') {
                $out[$sid]['projects'] = $c;
            } elseif ($et === 'ticket') {
                $out[$sid]['tickets'] = $c;
            } elseif ($et === 'task') {
                $out[$sid]['tasks'] = $c;
            }
            $out[$sid]['total'] += $c;
        }
        return $out;
    }
}

if (!function_exists('ccrm_dev_spec_list')) {
    function ccrm_dev_spec_list(\PDO $pdo, array $scope, array $filters = []): array {
        if (!ccrm_dev_spec_can_view_registry($scope)) {
            return ['ok' => false, 'status' => 403, 'error' => 'Permission files.dev_specs required.'];
        }
        $where = [];
        $params = [];
        $status = trim((string)($filters['status'] ?? ''));
        if ($status !== '' && in_array($status, ['draft', 'active', 'archived'], true)) {
            $where[] = 's.`status` = ?';
            $params[] = $status;
        }
        $clientId = trim((string)($filters['client_id'] ?? ''));
        if ($clientId !== '') {
            $where[] = 's.`client_id` = ?';
            $params[] = $clientId;
        }
        $q = trim((string)($filters['search'] ?? ($filters['q'] ?? '')));
        if ($q !== '') {
            $like = '%' . $q . '%';
            $where[] = '(s.`code` LIKE ? OR s.`title` LIKE ? OR s.`content` LIKE ?)';
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
        }
        $limit = max(1, min(200, (int)($filters['limit'] ?? 100)));
        $offset = max(0, (int)($filters['offset'] ?? 0));
        $sqlWhere = $where ? ('WHERE ' . implode(' AND ', $where)) : '';

        $sql = "SELECT s.`id`, s.`code`, s.`title`, s.`client_id`, s.`status`, s.`current_version`,
                       s.`created_by`, s.`updated_by`, s.`created_at`, s.`updated_at`,
                       l.`name` AS `client_name`,
                       (SELECT COUNT(*) FROM `dev_spec_attachments` a WHERE a.`spec_id` = s.`id`) AS `attachments_count`
                  FROM `dev_specs` s
                  LEFT JOIN `leads` l ON l.`id` = s.`client_id`
                  {$sqlWhere}
                 ORDER BY s.`updated_at` DESC, s.`id` DESC
                 LIMIT {$limit} OFFSET {$offset}";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC) ?: [];
        $ids = array_column($rows, 'id');
        $counts = ccrm_dev_spec_link_counts_map($pdo, $ids);
        $reads = ccrm_dev_spec_read_state_map($pdo, (string)($scope['sessionUserId'] ?? ($scope['userId'] ?? '')), $ids);

        $items = [];
        foreach ($rows as $row) {
            $sid = (string)$row['id'];
            $ver = (int)$row['current_version'];
            $seen = $reads[$sid] ?? 0;
            $row['link_counts'] = $counts[$sid] ?? ['projects' => 0, 'tickets' => 0, 'tasks' => 0, 'total' => 0];
            $row['attachments_count'] = (int)$row['attachments_count'];
            $row['last_seen_version'] = $seen;
            $row['has_update'] = $seen > 0 && $seen < $ver;
            $items[] = ccrm_dev_spec_project_for_scope($row, $scope);
        }

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM `dev_specs` s {$sqlWhere}");
        $countStmt->execute($params);
        $total = (int)$countStmt->fetchColumn();

        return ['ok' => true, 'items' => $items, 'total' => $total];
    }
}

if (!function_exists('ccrm_dev_spec_get_attachments')) {
    function ccrm_dev_spec_get_attachments(\PDO $pdo, string $specId): array {
        $stmt = $pdo->prepare(
            "SELECT `id`, `spec_id`, `file_name`, `mime_type`, `file_size`, `uploaded_by`, `created_at`
               FROM `dev_spec_attachments`
              WHERE `spec_id` = ?
              ORDER BY `created_at` ASC"
        );
        $stmt->execute([$specId]);
        $out = [];
        foreach ($stmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $r) {
            $r['file_size'] = (int)$r['file_size'];
            $out[] = $r;
        }
        return $out;
    }
}

if (!function_exists('ccrm_dev_spec_get_links')) {
    function ccrm_dev_spec_get_links(\PDO $pdo, array $scope, string $specId): array {
        $stmt = $pdo->prepare(
            "SELECT `id`, `spec_id`, `entity_type`, `entity_id`, `linked_by`, `created_at`
               FROM `dev_spec_links`
              WHERE `spec_id` = ?
              ORDER BY `entity_type` ASC, `created_at` DESC"
        );
        $stmt->execute([$specId]);
        $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC) ?: [];
        if (!$rows) {
            return [];
        }
        $projectIds = [];
        $ticketIds = [];
        $taskIds = [];
        foreach ($rows as $r) {
            if ($r['entity_type'] === 'project') $projectIds[] = (string)$r['entity_id'];
            elseif ($r['entity_type'] === 'ticket') $ticketIds[] = (string)$r['entity_id'];
            elseif ($r['entity_type'] === 'task') $taskIds[] = (string)$r['entity_id'];
        }
        $labels = [];
        $allowedIds = ['project' => [], 'ticket' => [], 'task' => []];
        $canRegistry = ccrm_dev_spec_can_view_registry($scope);

        if ($projectIds && ($canRegistry || ccrm_can($scope, 'projects'))) {
            $ph = implode(',', array_fill(0, count($projectIds), '?'));
            $s = $pdo->prepare("SELECT `id`, `name`, `status` FROM `projects` WHERE `id` IN ({$ph})");
            $s->execute($projectIds);
            foreach ($s->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $p) {
                $labels['project:' . $p['id']] = ['title' => (string)$p['name'], 'status' => (string)$p['status']];
                $allowedIds['project'][$p['id']] = true;
            }
        }
        if ($ticketIds && ($canRegistry || ccrm_can($scope, 'tickets'))) {
            $ph = implode(',', array_fill(0, count($ticketIds), '?'));
            $s = $pdo->prepare("SELECT `id`, `ticket_number`, `title`, `status` FROM `tickets` WHERE `id` IN ({$ph})");
            $s->execute($ticketIds);
            foreach ($s->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $t) {
                $labels['ticket:' . $t['id']] = ['title' => trim((string)$t['ticket_number'] . ' ' . (string)$t['title']), 'status' => (string)$t['status']];
                $allowedIds['ticket'][$t['id']] = true;
            }
        }
        if ($taskIds) {
            $visTasks = (!empty($scope['isAdmin']) || ccrm_can($scope, 'tasks.view_all'))
                ? array_fill_keys($taskIds, true)
                : ccrm_visible_task_ids($pdo, $scope, $taskIds);
            $ph = implode(',', array_fill(0, count($taskIds), '?'));
            $s = $pdo->prepare("SELECT `id`, `title`, `status` FROM `tasks` WHERE `id` IN ({$ph}) AND " . ccrm_sql_real_tasks());
            $s->execute($taskIds);
            foreach ($s->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $tk) {
                if ($canRegistry || isset($visTasks[$tk['id']])) {
                    $labels['task:' . $tk['id']] = ['title' => (string)$tk['title'], 'status' => (string)$tk['status']];
                    $allowedIds['task'][$tk['id']] = true;
                }
            }
        }

        $out = [];
        foreach ($rows as $r) {
            $et = (string)$r['entity_type'];
            $eid = (string)$r['entity_id'];
            if (!$canRegistry && empty($allowedIds[$et][$eid])) {
                continue;
            }
            $meta = $labels[$et . ':' . $eid] ?? ['title' => $eid, 'status' => ''];
            $r['entity_title'] = $meta['title'];
            $r['entity_status'] = $meta['status'];
            $out[] = $r;
        }
        return $out;
    }
}

if (!function_exists('ccrm_dev_spec_get')) {
    function ccrm_dev_spec_get(\PDO $pdo, array $scope, string $specId, ?int $version = null): array {
        $auth = ccrm_dev_spec_assert_read($pdo, $scope, $specId);
        if (!$auth['ok']) {
            return $auth;
        }
        $spec = $auth['spec'];
        $currentVer = (int)$spec['current_version'];
        $uid = (string)($scope['sessionUserId'] ?? ($scope['userId'] ?? ''));
        $reads = ccrm_dev_spec_read_state_map($pdo, $uid, [$specId]);
        $seen = $reads[$specId] ?? 0;

        if ($version !== null && $version > 0 && $version !== $currentVer) {
            $vStmt = $pdo->prepare("SELECT * FROM `dev_spec_versions` WHERE `spec_id` = ? AND `version` = ? LIMIT 1");
            $vStmt->execute([$specId, $version]);
            $vRow = $vStmt->fetch(\PDO::FETCH_ASSOC);
            if (!$vRow) {
                return ['ok' => false, 'status' => 404, 'error' => 'Specification version not found.'];
            }
            $spec['title'] = (string)$vRow['title'];
            $spec['content'] = (string)$vRow['content'];
            $spec['viewed_version'] = $version;
        } else {
            $spec['viewed_version'] = $currentVer;
        }

        $spec['attachments'] = ccrm_dev_spec_get_attachments($pdo, $specId);
        $spec['links'] = ccrm_dev_spec_get_links($pdo, $scope, $specId);
        $spec['last_seen_version'] = $seen;
        $spec['has_update'] = $seen < $currentVer && ($seen > 0 || $currentVer > 1);

        return ['ok' => true, 'spec' => ccrm_dev_spec_project_for_scope($spec, $scope)];
    }
}

if (!function_exists('ccrm_dev_spec_versions')) {
    function ccrm_dev_spec_versions(\PDO $pdo, array $scope, string $specId): array {
        $auth = ccrm_dev_spec_assert_read($pdo, $scope, $specId);
        if (!$auth['ok']) {
            return $auth;
        }
        $stmt = $pdo->prepare(
            "SELECT `id`, `spec_id`, `version`, `title`, `content`, `change_note`, `changed_by`, `created_at`
               FROM `dev_spec_versions`
              WHERE `spec_id` = ?
              ORDER BY `version` DESC"
        );
        $stmt->execute([$specId]);
        $versions = [];
        foreach ($stmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $r) {
            $r['version'] = (int)$r['version'];
            $versions[] = $r;
        }
        return ['ok' => true, 'versions' => $versions];
    }
}

if (!function_exists('ccrm_dev_spec_for_entity')) {
    function ccrm_dev_spec_for_entity(\PDO $pdo, array $scope, string $entityType, string $entityId): array {
        if (!in_array($entityType, ['project', 'ticket', 'task'], true) || trim($entityId) === '') {
            return ['ok' => false, 'status' => 400, 'error' => 'Valid entity_type (project|ticket|task) and entity_id are required.'];
        }
        $entityId = trim($entityId);
        $canRegistry = ccrm_dev_spec_can_view_registry($scope);

        if ($entityType === 'task') {
            if (!empty($scope['isAdmin']) || ccrm_can($scope, 'tasks.view_all')) {
                $okTask = true;
            } else {
                $okTask = isset(ccrm_visible_task_ids($pdo, $scope, [$entityId])[$entityId]);
            }
            if (!$okTask && !$canRegistry) {
                return ['ok' => false, 'status' => 403, 'error' => 'Forbidden: task is not accessible.'];
            }
        } elseif ($entityType === 'project') {
            if (!$canRegistry && !ccrm_can($scope, 'projects')) {
                return ['ok' => false, 'status' => 403, 'error' => 'Forbidden: projects permission required.'];
            }
        } elseif ($entityType === 'ticket') {
            if (!$canRegistry && !ccrm_can($scope, 'tickets')) {
                return ['ok' => false, 'status' => 403, 'error' => 'Forbidden: tickets permission required.'];
            }
        }

        $stmt = $pdo->prepare(
            "SELECT s.`id`, s.`code`, s.`title`, s.`client_id`, s.`status`, s.`current_version`,
                    s.`updated_by`, s.`updated_at`, l.`name` AS `client_name`,
                    sl.`id` AS `link_id`, sl.`linked_by`, sl.`created_at` AS `linked_at`,
                    (SELECT COUNT(*) FROM `dev_spec_attachments` a WHERE a.`spec_id` = s.`id`) AS `attachments_count`
               FROM `dev_spec_links` sl
               JOIN `dev_specs` s ON s.`id` = sl.`spec_id`
               LEFT JOIN `leads` l ON l.`id` = s.`client_id`
              WHERE sl.`entity_type` = ? AND sl.`entity_id` = ?
              ORDER BY s.`updated_at` DESC"
        );
        $stmt->execute([$entityType, $entityId]);
        $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC) ?: [];
        $ids = array_column($rows, 'id');
        $uid = (string)($scope['sessionUserId'] ?? ($scope['userId'] ?? ''));
        $reads = ccrm_dev_spec_read_state_map($pdo, $uid, $ids);

        $items = [];
        foreach ($rows as $r) {
            $sid = (string)$r['id'];
            $ver = (int)$r['current_version'];
            $seen = $reads[$sid] ?? 0;
            $r['attachments_count'] = (int)$r['attachments_count'];
            $r['last_seen_version'] = $seen;
            $r['has_update'] = $seen < $ver && ($seen > 0 || $ver > 1);
            $items[] = ccrm_dev_spec_project_for_scope($r, $scope);
        }
        return ['ok' => true, 'items' => $items];
    }
}

if (!function_exists('ccrm_dev_spec_notify_updated')) {
    function ccrm_dev_spec_notify_updated(\PDO $pdo, array $spec, int $newVersion, ?string $changeNote, array $actor): void {
        try {
            $stmt = $pdo->prepare(
                "SELECT DISTINCT t.`id`, t.`title`, t.`status`, t.`owner`, t.`owner_id`
                   FROM `dev_spec_links` sl
                   JOIN `tasks` t ON t.`id` = sl.`entity_id` AND " . ccrm_sql_real_tasks('t') . "
                  WHERE sl.`spec_id` = ? AND sl.`entity_type` = 'task'"
            );
            $stmt->execute([(string)$spec['id']]);
            $tasks = $stmt->fetchAll(\PDO::FETCH_ASSOC) ?: [];
            if (!$tasks) {
                return;
            }
            $states = ccrm_task_states_setting($pdo);
            $dir = ccrm_notif_load_users($pdo);
            $actorName = (string)($actor['name'] ?? '');
            $recipientsByTask = [];

            foreach ($tasks as $t) {
                if (ccrm_task_status_is_done((string)($t['status'] ?? ''), $states)) {
                    continue;
                }
                $tid = (string)$t['id'];
                $users = [];
                if ($u = ccrm_notif_resolve_ref($pdo, $dir, (string)($t['owner_id'] ?? ''), (string)($t['owner'] ?? ''))) {
                    $users[$u['id']] = $u;
                }
                $aStmt = $pdo->prepare("SELECT `user_id`, `user_name` FROM `task_assignees` WHERE `task_id` = ?");
                $aStmt->execute([$tid]);
                foreach ($aStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $a) {
                    if ($u = ccrm_notif_resolve_ref($pdo, $dir, (string)($a['user_id'] ?? ''), (string)($a['user_name'] ?? ''))) {
                        $users[$u['id']] = $u;
                    }
                }
                foreach ($users as $uid => $u) {
                    if (!isset($recipientsByTask[$uid])) {
                        $recipientsByTask[$uid] = ['user' => $u, 'taskId' => $tid];
                    }
                }
            }

            $body = $changeNote !== null && trim($changeNote) !== ''
                ? "v{$newVersion}: " . trim($changeNote)
                : "{$spec['code']} updated to v{$newVersion}";
            foreach ($recipientsByTask as $entry) {
                ccrm_create_notifications($pdo, [$entry['user']], [
                    'kind' => 'dev_spec_updated',
                    'entityType' => 'task',
                    'entityId' => $entry['taskId'],
                    'title' => "{$spec['code']} · {$spec['title']}",
                    'body' => $body,
                    'url' => '/#task-' . rawurlencode($entry['taskId']),
                    'actorName' => $actorName,
                ], true);
            }
        } catch (\Throwable $e) {
            error_log('[ccrm dev_specs] notify_updated failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_dev_spec_create')) {
    function ccrm_dev_spec_create(\PDO $pdo, array $scope, array $user, array $data): array {
        if (!ccrm_dev_spec_can_manage($scope)) {
            return ['ok' => false, 'status' => 403, 'error' => 'Permission files.dev_specs (edit) required.'];
        }
        $title = trim((string)($data['title'] ?? ''));
        if ($title === '') {
            return ['ok' => false, 'status' => 400, 'error' => 'title is required.'];
        }
        $title = mb_substr($title, 0, 255);
        $content = (string)($data['content'] ?? '');
        $status = (string)($data['status'] ?? 'active');
        if (!in_array($status, ['draft', 'active', 'archived'], true)) {
            $status = 'active';
        }
        $clientId = isset($data['client_id']) && trim((string)$data['client_id']) !== '' ? trim((string)$data['client_id']) : null;
        $changeNote = isset($data['change_note']) && trim((string)$data['change_note']) !== '' ? mb_substr(trim((string)$data['change_note']), 0, 500) : 'Initial version';
        $actorName = (string)($user['name'] ?? '');
        $actorId = (string)($user['id'] ?? '');
        $id = 'spec-' . bin2hex(random_bytes(8));

        $owns = !$pdo->inTransaction();
        try {
            if ($owns) {
                $pdo->beginTransaction();
            }
            $code = ccrm_dev_spec_next_code($pdo);
            $pdo->prepare(
                "INSERT INTO `dev_specs` (`id`, `code`, `title`, `content`, `client_id`, `status`, `current_version`, `created_by`, `created_by_id`, `updated_by`, `updated_by_id`)
                 VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)"
            )->execute([$id, $code, $title, $content, $clientId, $status, $actorName, $actorId, $actorName, $actorId]);

            $pdo->prepare(
                "INSERT INTO `dev_spec_versions` (`id`, `spec_id`, `version`, `title`, `content`, `change_note`, `changed_by`, `changed_by_id`)
                 VALUES (?, ?, 1, ?, ?, ?, ?, ?)"
            )->execute(['spv-' . bin2hex(random_bytes(8)), $id, $title, $content, $changeNote, $actorName, $actorId]);

            // Author has already seen v1
            if ($actorId !== '') {
                $pdo->prepare(
                    "INSERT INTO `dev_spec_reads` (`spec_id`, `user_id`, `last_seen_version`, `seen_at`)
                     VALUES (?, ?, 1, UTC_TIMESTAMP())
                     ON DUPLICATE KEY UPDATE `last_seen_version` = GREATEST(`last_seen_version`, 1), `seen_at` = UTC_TIMESTAMP()"
                )->execute([$id, $actorId]);
            }

            // Optional initial links
            if (!empty($data['links']) && is_array($data['links'])) {
                $insLink = $pdo->prepare(
                    "INSERT IGNORE INTO `dev_spec_links` (`id`, `spec_id`, `entity_type`, `entity_id`, `linked_by`, `linked_by_id`)
                     VALUES (?, ?, ?, ?, ?, ?)"
                );
                foreach ($data['links'] as $lk) {
                    if (!is_array($lk)) continue;
                    $et = (string)($lk['entity_type'] ?? '');
                    $eid = trim((string)($lk['entity_id'] ?? ''));
                    if (in_array($et, ['project', 'ticket', 'task'], true) && $eid !== '') {
                        $insLink->execute(['dsl-' . bin2hex(random_bytes(8)), $id, $et, $eid, $actorName, $actorId]);
                    }
                }
            }

            ccrm_audit_log($pdo, $user, 'dev_spec.create', "{$code}: {$title}");
            if ($owns) {
                $pdo->commit();
            }
        } catch (\Throwable $e) {
            if ($owns && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            return ['ok' => false, 'status' => 500, 'error' => 'Failed to create specification: ' . $e->getMessage()];
        }

        return ccrm_dev_spec_get($pdo, $scope, $id);
    }
}

if (!function_exists('ccrm_dev_spec_update')) {
    function ccrm_dev_spec_update(\PDO $pdo, array $scope, array $user, string $specId, array $data): array {
        if (!ccrm_dev_spec_can_manage($scope)) {
            return ['ok' => false, 'status' => 403, 'error' => 'Permission files.dev_specs (edit) required.'];
        }
        $owns = !$pdo->inTransaction();
        $notifyPayload = null;
        try {
            if ($owns) {
                $pdo->beginTransaction();
            }
            $stmt = $pdo->prepare("SELECT * FROM `dev_specs` WHERE `id` = ? LIMIT 1 FOR UPDATE");
            $stmt->execute([$specId]);
            $existing = $stmt->fetch(\PDO::FETCH_ASSOC);
            if (!$existing) {
                if ($owns) $pdo->rollBack();
                return ['ok' => false, 'status' => 404, 'error' => 'Specification not found.'];
            }

            $newTitle = array_key_exists('title', $data) ? mb_substr(trim((string)$data['title']), 0, 255) : (string)$existing['title'];
            if ($newTitle === '') {
                if ($owns) $pdo->rollBack();
                return ['ok' => false, 'status' => 400, 'error' => 'title cannot be empty.'];
            }
            $newContent = array_key_exists('content', $data) ? (string)$data['content'] : (string)$existing['content'];
            $newStatus = array_key_exists('status', $data) ? (string)$data['status'] : (string)$existing['status'];
            if (!in_array($newStatus, ['draft', 'active', 'archived'], true)) {
                $newStatus = (string)$existing['status'];
            }
            $newClientId = array_key_exists('client_id', $data)
                ? (trim((string)$data['client_id']) !== '' ? trim((string)$data['client_id']) : null)
                : $existing['client_id'];

            $contentChanged = ($newTitle !== (string)$existing['title']) || ($newContent !== (string)$existing['content']);
            $newVersion = (int)$existing['current_version'] + ($contentChanged ? 1 : 0);
            $actorName = (string)($user['name'] ?? '');
            $actorId = (string)($user['id'] ?? '');
            $changeNote = isset($data['change_note']) && trim((string)$data['change_note']) !== ''
                ? mb_substr(trim((string)$data['change_note']), 0, 500)
                : null;

            $pdo->prepare(
                "UPDATE `dev_specs`
                    SET `title` = ?, `content` = ?, `client_id` = ?, `status` = ?,
                        `current_version` = ?, `updated_by` = ?, `updated_by_id` = ?
                  WHERE `id` = ?"
            )->execute([$newTitle, $newContent, $newClientId, $newStatus, $newVersion, $actorName, $actorId, $specId]);

            if ($contentChanged) {
                $pdo->prepare(
                    "INSERT INTO `dev_spec_versions` (`id`, `spec_id`, `version`, `title`, `content`, `change_note`, `changed_by`, `changed_by_id`)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
                )->execute(['spv-' . bin2hex(random_bytes(8)), $specId, $newVersion, $newTitle, $newContent, $changeNote, $actorName, $actorId]);

                if ($actorId !== '') {
                    $pdo->prepare(
                        "INSERT INTO `dev_spec_reads` (`spec_id`, `user_id`, `last_seen_version`, `seen_at`)
                         VALUES (?, ?, ?, UTC_TIMESTAMP())
                         ON DUPLICATE KEY UPDATE `last_seen_version` = GREATEST(`last_seen_version`, VALUES(`last_seen_version`)), `seen_at` = UTC_TIMESTAMP()"
                    )->execute([$specId, $actorId, $newVersion]);
                }

                $notifyPayload = [
                    'spec' => ['id' => $specId, 'code' => (string)$existing['code'], 'title' => $newTitle],
                    'version' => $newVersion,
                    'changeNote' => $changeNote,
                ];
            }

            ccrm_audit_log($pdo, $user, 'dev_spec.update', "{$existing['code']}: v{$newVersion}" . ($changeNote ? " ({$changeNote})" : ''));
            if ($owns) {
                $pdo->commit();
            }
        } catch (\Throwable $e) {
            if ($owns && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            return ['ok' => false, 'status' => 500, 'error' => 'Failed to update specification: ' . $e->getMessage()];
        }

        if ($notifyPayload !== null) {
            ccrm_dev_spec_notify_updated($pdo, $notifyPayload['spec'], $notifyPayload['version'], $notifyPayload['changeNote'], $user);
        }
        return ccrm_dev_spec_get($pdo, $scope, $specId);
    }
}

if (!function_exists('ccrm_dev_spec_delete')) {
    function ccrm_dev_spec_delete(\PDO $pdo, array $scope, array $user, string $specId, bool $hardDelete = false): array {
        if (!ccrm_dev_spec_can_manage($scope)) {
            return ['ok' => false, 'status' => 403, 'error' => 'Permission files.dev_specs (edit) required.'];
        }
        if (!$hardDelete) {
            return ccrm_dev_spec_update($pdo, $scope, $user, $specId, ['status' => 'archived']);
        }
        if (!ccrm_dev_spec_can_delete($scope)) {
            return ['ok' => false, 'status' => 403, 'error' => 'Permission files.dev_specs.delete required for hard delete.'];
        }

        $filesToUnlink = [];
        $owns = !$pdo->inTransaction();
        try {
            if ($owns) {
                $pdo->beginTransaction();
            }
            $stmt = $pdo->prepare("SELECT * FROM `dev_specs` WHERE `id` = ? LIMIT 1 FOR UPDATE");
            $stmt->execute([$specId]);
            $existing = $stmt->fetch(\PDO::FETCH_ASSOC);
            if (!$existing) {
                if ($owns) $pdo->rollBack();
                return ['ok' => false, 'status' => 404, 'error' => 'Specification not found.'];
            }
            $lCount = (int)$pdo->query("SELECT COUNT(*) FROM `dev_spec_links` WHERE `spec_id` = " . $pdo->quote($specId))->fetchColumn();
            if ($lCount > 0) {
                if ($owns) $pdo->rollBack();
                return [
                    'ok' => false,
                    'status' => 409,
                    'error' => "Cannot hard-delete specification while linked to {$lCount} item(s). Unlink them first or archive the specification.",
                    'link_count' => $lCount,
                ];
            }

            $attStmt = $pdo->prepare("SELECT `storage_path` FROM `dev_spec_attachments` WHERE `spec_id` = ?");
            $attStmt->execute([$specId]);
            foreach ($attStmt->fetchAll(\PDO::FETCH_COLUMN) ?: [] as $sp) {
                if ($p = ccrm_dev_spec_private_path((string)$sp)) {
                    $filesToUnlink[] = $p;
                }
            }

            $tomb = ccrm_deleted_snapshot($pdo, 'dev_specs', $specId);
            $pdo->prepare("DELETE FROM `dev_specs` WHERE `id` = ?")->execute([$specId]);
            ccrm_record_deleted($pdo, 'dev_specs', $specId, $tomb, (string)($user['name'] ?? ''), (string)($user['id'] ?? ''));
            ccrm_audit_log($pdo, $user, 'dev_spec.delete', "{$existing['code']}: {$existing['title']}");
            if ($owns) {
                $pdo->commit();
            }
        } catch (\Throwable $e) {
            if ($owns && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            return ['ok' => false, 'status' => 500, 'error' => 'Failed to delete specification: ' . $e->getMessage()];
        }

        foreach ($filesToUnlink as $f) {
            @unlink($f);
        }
        return ['ok' => true, 'deleted' => true, 'id' => $specId];
    }
}

if (!function_exists('ccrm_dev_spec_add_attachment')) {
    function ccrm_dev_spec_add_attachment(\PDO $pdo, array $scope, array $user, string $specId, string $fileName, string $bytes): array {
        if (!ccrm_dev_spec_can_manage($scope)) {
            return ['ok' => false, 'status' => 403, 'error' => 'Permission files.dev_specs (edit) required.'];
        }
        $chk = $pdo->prepare("SELECT `id`, `code` FROM `dev_specs` WHERE `id` = ? LIMIT 1");
        $chk->execute([$specId]);
        $spec = $chk->fetch(\PDO::FETCH_ASSOC);
        if (!$spec) {
            return ['ok' => false, 'status' => 404, 'error' => 'Specification not found.'];
        }
        $val = ccrm_dev_spec_validate_upload($fileName, $bytes);
        if (!$val['ok']) {
            return ['ok' => false, 'status' => 400, 'error' => $val['error']];
        }
        $storageName = 'ds_' . bin2hex(random_bytes(12)) . '.bin';
        $fullPath = ccrm_dev_spec_upload_dir() . $storageName;
        if (@file_put_contents($fullPath, $bytes) === false) {
            return ['ok' => false, 'status' => 500, 'error' => 'Failed to store uploaded file.'];
        }
        $attId = 'dsa-' . bin2hex(random_bytes(8));
        $actorName = (string)($user['name'] ?? '');
        $actorId = (string)($user['id'] ?? '');
        try {
            $pdo->prepare(
                "INSERT INTO `dev_spec_attachments` (`id`, `spec_id`, `file_name`, `mime_type`, `file_size`, `storage_path`, `uploaded_by`, `uploaded_by_id`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
            )->execute([$attId, $specId, $val['file_name'], $val['mime_type'], strlen($bytes), $storageName, $actorName, $actorId]);
            ccrm_audit_log($pdo, $user, 'dev_spec.attachment_add', "{$spec['code']}: {$val['file_name']}");
        } catch (\Throwable $e) {
            @unlink($fullPath);
            return ['ok' => false, 'status' => 500, 'error' => 'Failed to save attachment metadata.'];
        }
        return [
            'ok' => true,
            'attachment' => [
                'id' => $attId,
                'spec_id' => $specId,
                'file_name' => $val['file_name'],
                'mime_type' => $val['mime_type'],
                'file_size' => strlen($bytes),
                'uploaded_by' => $actorName,
            ],
        ];
    }
}

if (!function_exists('ccrm_dev_spec_delete_attachment')) {
    function ccrm_dev_spec_delete_attachment(\PDO $pdo, array $scope, array $user, string $attachmentId): array {
        if (!ccrm_dev_spec_can_manage($scope)) {
            return ['ok' => false, 'status' => 403, 'error' => 'Permission files.dev_specs (edit) required.'];
        }
        $stmt = $pdo->prepare("SELECT * FROM `dev_spec_attachments` WHERE `id` = ? LIMIT 1");
        $stmt->execute([$attachmentId]);
        $att = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$att) {
            return ['ok' => false, 'status' => 404, 'error' => 'Attachment not found.'];
        }
        $pdo->prepare("DELETE FROM `dev_spec_attachments` WHERE `id` = ?")->execute([$attachmentId]);
        if ($path = ccrm_dev_spec_private_path((string)$att['storage_path'])) {
            @unlink($path);
        }
        ccrm_audit_log($pdo, $user, 'dev_spec.attachment_delete', "{$att['spec_id']}: {$att['file_name']}");
        return ['ok' => true, 'deleted' => true, 'id' => $attachmentId];
    }
}

if (!function_exists('ccrm_dev_spec_get_attachment_file')) {
    function ccrm_dev_spec_get_attachment_file(\PDO $pdo, array $scope, string $attachmentId): array {
        $stmt = $pdo->prepare("SELECT * FROM `dev_spec_attachments` WHERE `id` = ? LIMIT 1");
        $stmt->execute([$attachmentId]);
        $att = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$att) {
            return ccrm_dev_spec_can_view_registry($scope)
                ? ['ok' => false, 'status' => 404, 'error' => 'Attachment not found.']
                : ['ok' => false, 'status' => 403, 'error' => 'Forbidden.'];
        }
        $auth = ccrm_dev_spec_assert_read($pdo, $scope, (string)$att['spec_id']);
        if (!$auth['ok']) {
            return $auth;
        }
        $path = ccrm_dev_spec_private_path((string)$att['storage_path']);
        if ($path === null) {
            return ['ok' => false, 'status' => 404, 'error' => 'Attachment file missing on disk.'];
        }
        return ['ok' => true, 'attachment' => $att, 'path' => $path];
    }
}

if (!function_exists('ccrm_dev_spec_link')) {
    function ccrm_dev_spec_link(\PDO $pdo, array $scope, array $user, string $specId, string $entityType, string $entityId): array {
        if (!ccrm_dev_spec_can_manage($scope)) {
            return ['ok' => false, 'status' => 403, 'error' => 'Permission files.dev_specs (edit) required.'];
        }
        if (!in_array($entityType, ['project', 'ticket', 'task'], true) || trim($entityId) === '') {
            return ['ok' => false, 'status' => 400, 'error' => 'entity_type (project|ticket|task) and entity_id are required.'];
        }
        $chk = $pdo->prepare("SELECT `id`, `code` FROM `dev_specs` WHERE `id` = ? LIMIT 1");
        $chk->execute([$specId]);
        $spec = $chk->fetch(\PDO::FETCH_ASSOC);
        if (!$spec) {
            return ['ok' => false, 'status' => 404, 'error' => 'Specification not found.'];
        }
        $id = 'dsl-' . bin2hex(random_bytes(8));
        $pdo->prepare(
            "INSERT IGNORE INTO `dev_spec_links` (`id`, `spec_id`, `entity_type`, `entity_id`, `linked_by`, `linked_by_id`)
             VALUES (?, ?, ?, ?, ?, ?)"
        )->execute([$id, $specId, $entityType, trim($entityId), (string)($user['name'] ?? ''), (string)($user['id'] ?? '')]);
        ccrm_audit_log($pdo, $user, 'dev_spec.link', "{$spec['code']} -> {$entityType}:{$entityId}");
        return ['ok' => true, 'spec_id' => $specId, 'entity_type' => $entityType, 'entity_id' => trim($entityId)];
    }
}

if (!function_exists('ccrm_dev_spec_unlink')) {
    function ccrm_dev_spec_unlink(\PDO $pdo, array $scope, array $user, string $specId, string $entityType, string $entityId): array {
        if (!ccrm_dev_spec_can_manage($scope)) {
            return ['ok' => false, 'status' => 403, 'error' => 'Permission files.dev_specs (edit) required.'];
        }
        if (!in_array($entityType, ['project', 'ticket', 'task'], true) || trim($entityId) === '') {
            return ['ok' => false, 'status' => 400, 'error' => 'entity_type (project|ticket|task) and entity_id are required.'];
        }
        $pdo->prepare(
            "DELETE FROM `dev_spec_links` WHERE `spec_id` = ? AND `entity_type` = ? AND `entity_id` = ?"
        )->execute([$specId, $entityType, trim($entityId)]);
        ccrm_audit_log($pdo, $user, 'dev_spec.unlink', "{$specId} -X- {$entityType}:{$entityId}");
        return ['ok' => true, 'spec_id' => $specId, 'entity_type' => $entityType, 'entity_id' => trim($entityId)];
    }
}

if (!function_exists('ccrm_dev_spec_mark_read')) {
    function ccrm_dev_spec_mark_read(\PDO $pdo, array $scope, string $specId, ?int $version = null): array {
        $auth = ccrm_dev_spec_assert_read($pdo, $scope, $specId);
        if (!$auth['ok']) {
            return $auth;
        }
        $uid = (string)($scope['sessionUserId'] ?? ($scope['userId'] ?? ''));
        if ($uid === '') {
            return ['ok' => false, 'status' => 400, 'error' => 'No active user id.'];
        }
        $ver = $version !== null && $version > 0 ? min($version, (int)$auth['spec']['current_version']) : (int)$auth['spec']['current_version'];
        $pdo->prepare(
            "INSERT INTO `dev_spec_reads` (`spec_id`, `user_id`, `last_seen_version`, `seen_at`)
             VALUES (?, ?, ?, UTC_TIMESTAMP())
             ON DUPLICATE KEY UPDATE `last_seen_version` = GREATEST(`last_seen_version`, VALUES(`last_seen_version`)), `seen_at` = UTC_TIMESTAMP()"
        )->execute([$specId, $uid, $ver]);
        return ['ok' => true, 'spec_id' => $specId, 'last_seen_version' => $ver];
    }
}

if (!function_exists('ccrm_dev_spec_search_entities')) {
    function ccrm_dev_spec_search_entities(\PDO $pdo, array $scope, string $entityType, string $query = ''): array {
        if (!ccrm_dev_spec_can_manage($scope)) {
            return ['ok' => false, 'status' => 403, 'error' => 'Permission files.dev_specs (edit) required.'];
        }
        $like = '%' . trim($query) . '%';
        $items = [];
        if ($entityType === 'project') {
            $s = $pdo->prepare("SELECT `id`, `name` AS `title`, `status` FROM `projects` WHERE (? = '%%' OR `name` LIKE ? OR `id` LIKE ?) ORDER BY `updated_at` DESC LIMIT 25");
            $s->execute([$like, $like, $like]);
            $items = $s->fetchAll(\PDO::FETCH_ASSOC) ?: [];
        } elseif ($entityType === 'ticket') {
            $s = $pdo->prepare("SELECT `id`, CONCAT(`ticket_number`, ' ', `title`) AS `title`, `status` FROM `tickets` WHERE (? = '%%' OR `title` LIKE ? OR `ticket_number` LIKE ?) ORDER BY `updated_at` DESC LIMIT 25");
            $s->execute([$like, $like, $like]);
            $items = $s->fetchAll(\PDO::FETCH_ASSOC) ?: [];
        } elseif ($entityType === 'task') {
            $s = $pdo->prepare("SELECT `id`, `title`, `status` FROM `tasks` WHERE " . ccrm_sql_real_tasks() . " AND (? = '%%' OR `title` LIKE ? OR `id` LIKE ?) ORDER BY `updated_at` DESC LIMIT 25");
            $s->execute([$like, $like, $like]);
            $items = $s->fetchAll(\PDO::FETCH_ASSOC) ?: [];
        } else {
            return ['ok' => false, 'status' => 400, 'error' => 'Invalid entity_type.'];
        }
        return ['ok' => true, 'items' => $items];
    }
}
