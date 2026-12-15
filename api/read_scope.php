<?php
/**
 * Role-Based Read Scope & Projection helpers for CCRM.
 *
 * Single server-side authority for determining:
 * - What collections a session user may see
 * - How employee records are projected (field stripping)
 * - Task visibility predicate (tasks.view_all)
 * - Lead vs client classification
 * - Secret masking for employee and integration settings
 */

require_once __DIR__ . '/permissions.php';
require_once __DIR__ . '/employee_name.php';
require_once __DIR__ . '/auth.php';
// Defines ccrm_sql_real_tasks(), which the task scope below (and every endpoint that
// includes this file) calls. Only sync.php used to load it, so any other endpoint died
// with "Call to undefined function ccrm_sql_real_tasks()".
require_once __DIR__ . '/recurring_tasks.php';
require_once __DIR__ . '/task_people.php'; // the people on a task by users.id (task scope below)
require_once __DIR__ . '/ticket_people.php'; // the people on a ticket by users.id (ticket scope below)

/**
 * Resolve read scope for the given session user.
 *
 * @param \PDO $pdo
 * @param array $sessionUser [id => string, role => string, email => string]
 * @return array
 */
function ccrm_read_scope(\PDO $pdo, array $sessionUser): array {
    $roleName = $sessionUser['role'] ?? 'Viewer';
    $isAdmin = ccrm_is_admin_role_name($roleName);

    $userId = (string)($sessionUser['id'] ?? '');
    $userEmail = (string)($sessionUser['email'] ?? '');
    $userName = (string)($sessionUser['name'] ?? '');

    if ($userName === '' && $userId !== '') {
        try {
            $uStmt = $pdo->prepare("SELECT `name`, `email` FROM `users` WHERE `id` = ? LIMIT 1");
            $uStmt->execute([$userId]);
            if ($uRow = $uStmt->fetch(\PDO::FETCH_ASSOC)) {
                $userName = (string)($uRow['name'] ?? '');
                if ($userEmail === '') {
                    $userEmail = (string)($uRow['email'] ?? '');
                }
            }
        } catch (\Throwable $e) {}
    }

    if ($isAdmin) {
        $permissions = ccrm_admin_role_permissions();
    } else {
        $rolesJson = null;
        try {
            $stmt = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'ROLES_RBAC' LIMIT 1");
            $rolesJson = $stmt->fetchColumn();
        } catch (\Throwable $e) {}

        $rolesList = [];
        if (is_string($rolesJson) && $rolesJson !== '') {
            $decoded = json_decode($rolesJson, true);
            if (is_array($decoded)) {
                $rolesList = $decoded;
            }
        }
        if (empty($rolesList)) {
            $rolesList = ccrm_fallback_roles();
        }

        $matchedRole = ccrm_find_role($rolesList, $roleName);
        $permissions = ccrm_resolve_role_permissions($matchedRole);
    }

    $linkedEmployeeId = null;
    $linkedEmployeeRow = null;
    if ($userId !== '') {
        try {
            $eStmt = $pdo->prepare("SELECT * FROM `employees` WHERE `user_id` = ? LIMIT 1");
            $eStmt->execute([$userId]);
            $eRow = $eStmt->fetch(\PDO::FETCH_ASSOC);
            if ($eRow) {
                $linkedEmployeeId = $eRow['id'];
                $linkedEmployeeRow = $eRow;
            }
        } catch (\Throwable $e) {}
    }

    return [
        'isAdmin' => $isAdmin,
        'roleName' => $roleName,
        'permissions' => $permissions,
        'sessionUserId' => $userId,
        'sessionUserName' => $userName,
        'sessionUserEmail' => $userEmail,
        'linkedEmployeeId' => $linkedEmployeeId,
        'linkedEmployeeRow' => $linkedEmployeeRow,
    ];
}

/**
 * Check if the scope grants a permission key at the required level.
 */
function ccrm_can(array $scope, string $key, string $level = 'view'): bool {
    if (!empty($scope['isAdmin'])) {
        return true;
    }
    $resolved = $scope['permissions'] ?? [];
    if ($level === 'edit') {
        return ccrm_perm_can_edit($resolved, $key);
    }
    return ccrm_perm_can($resolved, $key);
}

/**
 * Check if the scope grants edit level for a permission key.
 */
function ccrm_can_edit(array $scope, string $key): bool {
    return ccrm_can($scope, $key, 'edit');
}

/**
 * Enforce permission or abort with 403 JSON response.
 */
function ccrm_require_perm(\PDO $pdo, array $sessionUser, string $key, string $level = 'view'): array {
    $scope = ccrm_read_scope($pdo, $sessionUser);
    if (!ccrm_can($scope, $key, $level)) {
        http_response_code(403);
        echo json_encode([
            'success' => false,
            'error' => 'Forbidden',
            'message' => "Permission '{$key}' at level '{$level}' required."
        ]);
        exit;
    }
    return $scope;
}

/**
 * Endpoint gate for scripts that have no database handle of their own yet: resolves the
 * caller's scope and stops with 403 unless they hold ANY of the given keys at `$level`.
 * Returns the scope for finer checks.
 *
 * @param string[] $keys
 */
function ccrm_gate_any(array $sessionUser, array $keys, string $level = 'view'): array {
    $pdo = ccrm_auth_pdo();
    if ($pdo === null) {
        http_response_code(503);
        echo json_encode(['success' => false, 'message' => 'Database connection failed.']);
        exit;
    }
    $scope = ccrm_read_scope($pdo, $sessionUser);
    foreach ($keys as $key) {
        if (ccrm_can($scope, $key, $level)) {
            return $scope;
        }
    }
    http_response_code(403);
    echo json_encode(['success' => false, 'message' => 'Forbidden']);
    exit;
}

function ccrm_gate(array $sessionUser, string $key, string $level = 'view'): array {
    return ccrm_gate_any($sessionUser, [$key], $level);
}

/**
 * Lead vs Client record classifier.
 * A record is a client if its id starts with 'client-' OR adjustment > 0.
 */
function ccrm_is_client_record(array $record): bool {
    $id = (string)($record['id'] ?? '');
    if (str_starts_with($id, 'client-')) {
        return true;
    }
    $adj = (float)($record['adjustment'] ?? 0);
    return $adj > 0;
}

/**
 * Task visibility predicate.
 *
 * If tasks.view_all is granted, all tasks are visible.
 * Otherwise, only tasks owned by, created by, or assigned to the session user.
 */
function ccrm_can_view_task(array $task, array $scope): bool {
    if (!empty($scope['isAdmin']) || ccrm_can($scope, 'tasks.view_all')) {
        return true;
    }
    $userId = trim((string)($scope['sessionUserId'] ?? ''));
    $userName = trim((string)($scope['sessionUserName'] ?? ''));
    $userEmail = trim((string)($scope['sessionUserEmail'] ?? ''));

    // (id, name) per person on the task. A person with an id is that user and nobody else
    // (a rename or a namesake changes nothing); only a person without one (a row from before
    // the ids, an unknown name) is matched by name or e-mail, as before. api/task_people.php.
    $people = [
        [$task['ownerId'] ?? null, $task['owner'] ?? ''],
        [$task['createdById'] ?? null, $task['createdBy'] ?? $task['created_by'] ?? ''],
    ];
    $names = array_values((array)($task['assignedUsers'] ?? []));
    $ids = isset($task['assigneeIds']) && is_array($task['assigneeIds']) && count($task['assigneeIds']) === count($names)
        ? array_values($task['assigneeIds']) : [];
    foreach ($names as $i => $n) {
        $people[] = [$ids[$i] ?? null, $n];
    }
    foreach ($people as [$id, $name]) {
        $id = trim((string)($id ?? ''));
        if ($id !== '') {
            if ($userId !== '' && $id === $userId) return true;
            if ($userId !== '') continue;
        }
        $name = trim((string)$name);
        if ($name === '') continue;
        if (($userName !== '' && $name === $userName) || ($userEmail !== '' && $name === $userEmail)) {
            return true;
        }
    }
    return false;
}

/**
 * Company-wide projection of an employee row.
 *
 * Unallowed fields are completely omitted from the row, not set to null, 0 or [].
 */
function ccrm_project_employee_row(array $row, array $scope): ?array {
    if (!ccrm_can($scope, 'employees', 'view')) {
        return null;
    }

    // 1. Directory Group (Always present with employees >= view)
    $projected = [
        'id' => $row['id'],
        'name' => $row['name'],
        'firstName' => $row['firstName'] ?? $row['first_name'] ?? null,
        'lastName' => $row['lastName'] ?? $row['last_name'] ?? null,
        'kind' => $row['kind'] ?? 'employee',
        'contractorType' => $row['contractorType'] ?? $row['contractor_type'] ?? null,
        'companyId' => $row['companyId'] ?? $row['company_id'] ?? null,
        'taxId' => $row['taxId'] ?? $row['tax_id'] ?? null,
        'vatId' => $row['vatId'] ?? $row['vat_id'] ?? null,
        'position' => $row['position'] ?? null,
        'department' => $row['department'] ?? null,
        'email' => $row['email'] ?? null,
        'isActive' => isset($row['isActive'])
            ? (bool)$row['isActive']
            : ((int)($row['is_active'] ?? 1) === 1),
        'userId' => $row['userId'] ?? $row['user_id'] ?? null,
        'workCountry' => $row['workCountry'] ?? $row['work_country'] ?? null,
        'timeTrackingProvider' => $row['timeTrackingProvider'] ?? $row['time_tracking_provider'] ?? 'toggl',
        'timeTrackingUserId' => $row['timeTrackingUserId'] ?? $row['time_tracking_user_id'] ?? null,
        'timeTrackingUserName' => $row['timeTrackingUserName'] ?? $row['time_tracking_user_name'] ?? null,
        'createdAt' => $row['createdAt'] ?? $row['created_at'] ?? null,
        'updatedAt' => $row['updatedAt'] ?? $row['updated_at'] ?? null,
    ];

    // 2. Personal Group (requires employees.personal)
    if (ccrm_can($scope, 'employees.personal')) {
        $projected['pin'] = $row['pin'] ?? null;
        $projected['phone'] = $row['phone'] ?? null;
        $projected['addressStreet'] = $row['addressStreet'] ?? $row['address_street'] ?? null;
        $projected['addressCity'] = $row['addressCity'] ?? $row['address_city'] ?? null;
        $projected['addressZip'] = $row['addressZip'] ?? $row['address_zip'] ?? null;
        $projected['addressCountry'] = $row['addressCountry'] ?? $row['address_country'] ?? 'Slovakia';
        $projected['notes'] = $row['notes'] ?? null;
    }

    // 3. Pay Group (requires employees.salaries)
    if (ccrm_can($scope, 'employees.salaries')) {
        $projected['salaryType'] = $row['salaryType'] ?? $row['salary_type'] ?? 'monthly';
        $projected['salaryAmount'] = isset($row['salaryAmount'])
            ? (float)$row['salaryAmount']
            : (float)($row['salary_amount'] ?? 0);
        // A row in the app's shape has salaryDueDay (null when unset) and no salary_due_day: reading the latter warned on every sync.
        $projected['salaryDueDay'] = isset($row['salaryDueDay'])
            ? $row['salaryDueDay']
            : (isset($row['salary_due_day']) ? (int)$row['salary_due_day'] : null);
        $projected['autoExpense'] = isset($row['autoExpense'])
            ? (bool)$row['autoExpense']
            : ((int)($row['auto_expense'] ?? 0) === 1);
        $projected['expenseCategoryId'] = $row['expenseCategoryId'] ?? $row['expense_category_id'] ?? null;
    }

    // 4. Leave Group (requires employees.vacations)
    if (ccrm_can($scope, 'employees.vacations')) {
        if (isset($row['vacationAllowances'])) {
            $projected['vacationAllowances'] = $row['vacationAllowances'];
        } elseif (!empty($row['vacation_allowances_json'])) {
            $projected['vacationAllowances'] = json_decode($row['vacation_allowances_json'], true);
        } else {
            $projected['vacationAllowances'] = (object)[];
        }
    }

    // 5. Documents Group (requires employees.files)
    if (ccrm_can($scope, 'employees.files')) {
        if (isset($row['files'])) {
            $projected['files'] = $row['files'];
        } elseif (!empty($row['files_json'])) {
            $projected['files'] = json_decode($row['files_json'], true);
        } else {
            $projected['files'] = [];
        }
    }

    return $projected;
}

/** Secret keys inside EMPLOYEE_SETTINGS.timeTracking: masked on the way out, merged on the way in. */
function ccrm_employee_settings_secret_keys(): array {
    return ['togglApiToken', 'clockifyApiKey'];
}

/**
 * Mask secret tokens in EMPLOYEE_SETTINGS.
 */
function ccrm_mask_employee_settings(?array $settings): ?array {
    if (!is_array($settings)) {
        return null;
    }
    if (isset($settings['timeTracking']) && is_array($settings['timeTracking'])) {
        $settings['timeTracking'] = ccrm_mask_secrets(
            $settings['timeTracking'],
            ccrm_employee_settings_secret_keys()
        );
    }
    return $settings;
}

if (!function_exists('ccrm_json_same')) {
    /**
     * Structural equality for JSON-shaped values. Key order does not count, so a
     * settings blob the client echoed back compares equal to the projection it
     * was shown.
     */
    function ccrm_json_same($a, $b): bool {
        $canon = function ($value) use (&$canon): string {
            if (is_array($value)) {
                if ($value === []) {
                    return '[]';
                }
                $keys = array_keys($value);
                $isList = $keys === range(0, count($value) - 1);
                if ($isList) {
                    return '[' . implode(',', array_map($canon, $value)) . ']';
                }
                ksort($value);
                $parts = [];
                foreach ($value as $k => $v) {
                    $parts[] = json_encode((string)$k, JSON_UNESCAPED_UNICODE) . ':' . $canon($v);
                }
                return '{' . implode(',', $parts) . '}';
            }
            if (is_float($value) && floor($value) == $value) {
                $value = (int)$value;
            }
            return json_encode($value, JSON_UNESCAPED_UNICODE);
        };
        return $canon($a) === $canon($b);
    }
}

if (!function_exists('ccrm_setting_value_same')) {
    /**
     * Whether an inbound system_settings value says the same as the stored one.
     * Strings are not enough: a value written by an older encoder ("Nový",
     * "[]") equals the one sync.php writes now, and every secret is encrypted
     * again on each save with a fresh IV, so a legacy plaintext IMAP password or
     * accounting key never compared equal to its own echo. Secrets are decrypted
     * on both sides before the structural compare.
     */
    function ccrm_setting_value_same(string $key, string $stored, string $inbound): bool {
        if ($stored === $inbound) {
            return true;
        }
        $a = json_decode($stored, true);
        $b = json_decode($inbound, true);
        if ($a === null || $b === null) {
            return false;
        }
        if (is_array($a) && is_array($b)) {
            if ($key === 'TICKET_SETTINGS' && function_exists('ccrm_decrypt_config_secrets')) {
                $a = ccrm_decrypt_config_secrets($a, ['imapPassword', 'openAiKey']);
                $b = ccrm_decrypt_config_secrets($b, ['imapPassword', 'openAiKey']);
            } elseif ($key === 'INTEGRATIONS_CONFIG' && function_exists('ccrm_integration_secret_keys')) {
                $a = ccrm_decrypt_config_secrets($a, ccrm_integration_secret_keys());
                $b = ccrm_decrypt_config_secrets($b, ccrm_integration_secret_keys());
            } elseif ($key === 'INVOICING_INTEGRATIONS' && function_exists('ccrm_decrypt_invoicing_secrets')) {
                $a = ccrm_decrypt_invoicing_secrets($a);
                $b = ccrm_decrypt_invoicing_secrets($b);
            }
        }
        return ccrm_json_same($a, $b);
    }
}

/**
 * Project employeeSettings according to caller scope.
 */
function ccrm_project_employee_settings(?array $settings, array $scope): ?array {
    if (!is_array($settings)) {
        return null;
    }
    $masked = ccrm_mask_employee_settings($settings);

    // Full (with masked secrets) to Admin or general_config = edit
    if (!empty($scope['isAdmin']) || ccrm_can_edit($scope, 'general_config')) {
        return $masked;
    }

    // Anyone with employees >= view or any self.* key gets safe types only
    $hasSelf = false;
    foreach (['self.profile', 'self.payroll', 'self.vacations', 'self.files', 'self.hours', 'self.account'] as $sk) {
        if (ccrm_can($scope, $sk, 'view')) {
            $hasSelf = true;
            break;
        }
    }

    if (ccrm_can($scope, 'employees', 'view') || $hasSelf) {
        $safe = [
            'salaryPeriod' => $settings['salaryPeriod'] ?? 'monthly',
            'salaryTypes' => $settings['salaryTypes'] ?? ['monthly', 'hourly'],
            'vacationTypes' => $settings['vacationTypes'] ?? ['vacation', 'sick_leave'],
        ];
        // The defaults a "new employee" form pre-fills are plain configuration, not
        // secrets; HR roles without general_config still need them to create a record.
        if (ccrm_can($scope, 'employees', 'view')) {
            foreach (['salaryDueDay', 'defaultSalaryDueDay', 'defaultAutoExpense', 'defaultExpenseCategoryId'] as $k) {
                if (array_key_exists($k, $settings)) {
                    $safe[$k] = $settings[$k];
                }
            }
        }
        return $safe;
    }

    return null;
}

/**
 * SQL condition limiting a `leads` query to the rows the caller is sent (leads vs clients,
 * the same classifier as ccrm_is_client_record). Empty string when nothing is excluded.
 * `$alias` is the table alias, without a dot.
 */
function ccrm_lead_scope_sql(?array $scope, string $alias = ''): string {
    if ($scope === null || (ccrm_can($scope, 'leads') && ccrm_can($scope, 'clients'))) {
        return '';
    }
    $p = $alias === '' ? '' : "`{$alias}`.";
    $isClient = "({$p}`id` LIKE 'client-%' OR IFNULL({$p}`adjustment`, 0) > 0)";
    if (ccrm_can($scope, 'clients')) {
        return $isClient;
    }
    if (ccrm_can($scope, 'leads')) {
        return "NOT {$isClient}";
    }
    return '0 = 1';
}

/**
 * SQL condition limiting a `tasks` query to the tasks the caller sees (see
 * ccrm_can_view_task: owner, creator or assignee, by name or e-mail), plus its bind
 * values. Empty condition when the caller sees every task.
 *
 * @return array{0:string,1:array<int,string>}
 */
function ccrm_task_scope_sql(?array $scope, string $alias = 't', ?\PDO $pdo = null): array {
    if ($scope === null || !empty($scope['isAdmin']) || ccrm_can($scope, 'tasks.view_all')) {
        return ['', []];
    }
    $names = array_values(array_filter([
        trim((string)($scope['sessionUserName'] ?? '')),
        trim((string)($scope['sessionUserEmail'] ?? '')),
    ], fn($v) => $v !== ''));
    $userId = trim((string)($scope['sessionUserId'] ?? ''));
    if (!$names && $userId === '') {
        return ['0 = 1', []];
    }
    // By users.id; a name or e-mail only for a column whose id is still NULL (api/task_people.php).
    $byId = $pdo !== null && $userId !== '' && function_exists('ccrm_task_people_ready') && ccrm_task_people_ready($pdo);
    $in = $names ? implode(',', array_fill(0, count($names), '?')) : "''";
    if (!$byId) {
        $sql = "(`{$alias}`.`owner` IN ({$in}) OR `{$alias}`.`created_by` IN ({$in}) OR EXISTS (SELECT 1 FROM `task_assignees` `ta_s` WHERE `ta_s`.`task_id` = `{$alias}`.`id` AND `ta_s`.`user_name` IN ({$in})))";
        return [$sql, array_merge($names, $names, $names)];
    }
    $sql = "(`{$alias}`.`owner_id` = ? OR (`{$alias}`.`owner_id` IS NULL AND `{$alias}`.`owner` IN ({$in}))"
        . " OR `{$alias}`.`created_by_id` = ? OR (`{$alias}`.`created_by_id` IS NULL AND `{$alias}`.`created_by` IN ({$in}))"
        . " OR EXISTS (SELECT 1 FROM `task_assignees` `ta_s` WHERE `ta_s`.`task_id` = `{$alias}`.`id` AND (`ta_s`.`user_id` = ? OR (`ta_s`.`user_id` IS NULL AND `ta_s`.`user_name` IN ({$in})))))";
    return [$sql, array_merge([$userId], $names, [$userId], $names, [$userId], $names)];
}

/** A finance row that records an employee's pay (auto-expense of a payroll run). */
function ccrm_is_salary_finance_row(array $row): bool {
    return (($row['subtype'] ?? '') === 'salary') || str_starts_with((string)($row['id'] ?? ''), 'fr-sal-');
}

/**
 * The same row without the employee's name: "Salary: Alice (2026-01)" becomes
 * "Payroll (2026-01)". The amount stays, because finance totals need it.
 */
function ccrm_anonymise_salary_finance_row(array $row): array {
    $title = (string)($row['title'] ?? '');
    if (preg_match('/\(([^)]+)\)/', $title, $pm)) {
        $period = $pm[1];
    } elseif (!empty($row['issue_date'])) {
        $period = substr((string)$row['issue_date'], 0, 7);
    } else {
        $period = 'Payroll';
    }
    $row['title'] = "Payroll ({$period})";
    $row['description'] = "Payroll ({$period})";
    return $row;
}

/**
 * May the caller see this STORED lead/client row? The same classifier the sync
 * GET filters by, applied to a raw `leads` row, so a write or delete is limited
 * to exactly the rows the caller was sent.
 */
function ccrm_lead_row_visible(array $dbRow, array $scope): bool {
    return ccrm_is_client_record($dbRow) ? ccrm_can($scope, 'clients') : ccrm_can($scope, 'leads');
}

/**
 * Of the given task ids, the ones the caller may see (set: id => true). Evaluated
 * against the STORED rows, never against what the payload claims, so a forged
 * owner / assignee list cannot widen the caller's reach. Ids that do not exist
 * are not in the result.
 *
 * @param string[] $taskIds
 * @return array<string,true>
 */
function ccrm_visible_task_ids(\PDO $pdo, array $scope, array $taskIds): array {
    $taskIds = array_values(array_unique(array_map('strval', $taskIds)));
    $visible = [];
    if (!$taskIds) {
        return $visible;
    }
    foreach (array_chunk($taskIds, 500) as $chunk) {
        $in = implode(',', array_fill(0, count($chunk), '?'));
        $idCols = ccrm_task_people_ready($pdo) ? ", `owner_id`, `created_by_id`" : '';
        $stmt = $pdo->prepare("SELECT `id`, `owner`, `created_by`{$idCols} FROM `tasks` WHERE `id` IN ($in) AND " . ccrm_sql_real_tasks());
        $stmt->execute($chunk);
        $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC);
        if (!$rows) {
            continue;
        }
        $assigned = ccrm_task_assignee_rows($pdo, $chunk);
        foreach ($rows as $row) {
            // Ids as stored, else the name resolved now (rows from before the ids); see ccrm_can_view_task().
            $people = ccrm_task_people_item($pdo, $row, $assigned[$row['id']] ?? []);
            $task = ['id' => $row['id']] + $people;
            if (ccrm_can_view_task($task, $scope)) {
                $visible[(string)$row['id']] = true;
            }
        }
    }
    return $visible;
}

/**
 * Whether the caller may view a project when projects.view_all is off
 * (assigned via project_managers or project_employees).
 */
function ccrm_can_view_project(array $project, array $scope): bool {
    if (!empty($scope['isAdmin']) || ccrm_can($scope, 'projects.view_all')) {
        return true;
    }
    $needles = array_values(array_filter([
        trim((string)($scope['sessionUserId'] ?? '')),
        trim((string)($scope['sessionUserName'] ?? '')),
        trim((string)($scope['sessionUserEmail'] ?? '')),
    ], fn($v) => $v !== ''));
    if (!$needles) return false;
    $managers = array_map('strval', (array)($project['managers'] ?? []));
    $employees = array_map('strval', (array)($project['assignedEmployees'] ?? []));
    foreach ($needles as $n) {
        if (in_array($n, $managers, true) || in_array($n, $employees, true)) return true;
    }
    return false;
}

/** Filter fetched projects list when projects.view_all is revoked. */
function ccrm_filter_projects_by_scope(array $projects, array $scope): array {
    if (!empty($scope['isAdmin']) || ccrm_can($scope, 'projects.view_all')) {
        return $projects;
    }
    return array_values(array_filter($projects, fn($p) => ccrm_can_view_project($p, $scope)));
}

/** Stored project ids visible to the caller (for POST write/delete scope checks). */
function ccrm_visible_project_ids(\PDO $pdo, array $scope, array $projectIds): array {
    $ids = array_values(array_unique(array_map('strval', $projectIds)));
    $visible = [];
    if (!$ids) return $visible;
    foreach (array_chunk($ids, 500) as $chunk) {
        $in = implode(',', array_fill(0, count($chunk), '?'));
        $mgrs = [];
        $mStmt = $pdo->prepare("SELECT `project_id`, `user_id` FROM `project_managers` WHERE `project_id` IN ($in)");
        $mStmt->execute($chunk);
        while ($r = $mStmt->fetch(\PDO::FETCH_ASSOC)) $mgrs[$r['project_id']][] = $r['user_id'];
        $emps = [];
        try {
            $eStmt = $pdo->prepare("SELECT `project_id`, `user_id` FROM `project_employees` WHERE `project_id` IN ($in)");
            $eStmt->execute($chunk);
            while ($r = $eStmt->fetch(\PDO::FETCH_ASSOC)) $emps[$r['project_id']][] = $r['user_id'];
        } catch (\Throwable $e) {}
        foreach ($chunk as $pid) {
            if (ccrm_can_view_project(['managers' => $mgrs[$pid] ?? [], 'assignedEmployees' => $emps[$pid] ?? []], $scope)) {
                $visible[$pid] = true;
            }
        }
    }
    return $visible;
}

/**
 * Whether the caller may view a ticket when tickets.view_all is off
 * (assigned via assigneeId, assigneeName, assignedUser, assignedUsers, or watchers).
 */
function ccrm_can_view_ticket(array $ticket, array $scope): bool {
    if (!empty($scope['isAdmin']) || ccrm_can($scope, 'tickets.view_all')) {
        return true;
    }
    $needles = array_values(array_filter([
        trim((string)($scope['sessionUserId'] ?? '')),
        trim((string)($scope['sessionUserName'] ?? '')),
        trim((string)($scope['sessionUserEmail'] ?? '')),
    ], fn($v) => $v !== ''));
    if (!$needles) return false;
    if (isset($ticket['scopePeople']) && is_array($ticket['scopePeople'])) {
        // Id-aware shape (ccrm_ticket_scope_people): the user id decides; a name or e-mail only
        // for a person no user could be found for. A renamed watcher keeps the ticket, a namesake does not get it.
        $uid = trim((string)($scope['sessionUserId'] ?? ''));
        if ($uid !== '' && in_array($uid, $ticket['scopePeople']['ids'] ?? [], true)) return true;
        foreach ([$scope['sessionUserName'] ?? '', $scope['sessionUserEmail'] ?? ''] as $n) {
            $n = trim((string)$n);
            if ($n !== '' && in_array($n, $ticket['scopePeople']['names'] ?? [], true)) return true;
        }
        return false;
    }
    $pool = array_merge(
        [(string)($ticket['assigneeId'] ?? ''), (string)($ticket['assigneeName'] ?? ''), (string)($ticket['assignedUser'] ?? '')],
        array_map('strval', (array)($ticket['assignedUsers'] ?? [])),
        array_map('strval', (array)($ticket['watchers'] ?? []))
    );
    foreach ($needles as $n) {
        if (in_array($n, $pool, true)) return true;
    }
    return false;
}

/**
 * Filter fetched tickets list when tickets.view_all is revoked. $people (ticket id =>
 * ccrm_ticket_scope_people()) makes the check id-aware; without it the stored names decide.
 */
function ccrm_filter_tickets_by_scope(array $tickets, array $scope, array $people = []): array {
    if (!empty($scope['isAdmin']) || ccrm_can($scope, 'tickets.view_all')) {
        return $tickets;
    }
    return array_values(array_filter($tickets, fn($tk) => ccrm_can_view_ticket(
        isset($people[(string)($tk['id'] ?? '')]) ? $tk + ['scopePeople' => $people[(string)$tk['id']]] : $tk, $scope)));
}

/** Stored ticket ids visible to the caller (for POST write/delete scope checks). */
function ccrm_visible_ticket_ids(\PDO $pdo, array $scope, array $ticketIds): array {
    $ids = array_values(array_unique(array_map('strval', $ticketIds)));
    $visible = [];
    if (!$ids) return $visible;
    foreach (array_chunk($ids, 500) as $chunk) {
        $in = implode(',', array_fill(0, count($chunk), '?'));
        try {
            $stmt = $pdo->prepare("SELECT `id`, `assignee_id`, `assignee_name`, `watchers_json`, `watcher_ids_json` FROM `tickets` WHERE `id` IN ($in)");
            $stmt->execute($chunk);
        } catch (\PDOException $e) { // a database before the watcher_ids_json migration
            $stmt = $pdo->prepare("SELECT `id`, `assignee_id`, `assignee_name`, `watchers_json` FROM `tickets` WHERE `id` IN ($in)");
            $stmt->execute($chunk);
        }
        while ($r = $stmt->fetch(\PDO::FETCH_ASSOC)) {
            $watchers = ccrm_ticket_json_list($r['watchers_json'] ?? null);
            if (ccrm_can_view_ticket([
                'scopePeople' => ccrm_ticket_scope_people($pdo, $r['assignee_id'] ?? '', $r['assignee_name'] ?? '', $watchers,
                    ccrm_ticket_stored_watcher_ids($pdo, $watchers, $r['watcher_ids_json'] ?? null)),
            ], $scope)) {
                $visible[(string)$r['id']] = true;
            }
        }
    }
    return $visible;
}

/**
 * The projects a caller WORKS ON, as id => name: ones they manage, ones a task they
 * see points at, and ones they have already logged time on. The time-tracking picker
 * offers exactly these to someone without the projects module — an Employee could
 * otherwise never put their hours on the project they are working on (they get no
 * project list at all, and the server refused any project not derived from a task).
 *
 * Names only: it grants no right to open or edit the project.
 *
 * @return array<string,string>
 */
function ccrm_workable_projects(\PDO $pdo, array $scope): array {
    $ids = [];
    try {
        $userId = trim((string)($scope['sessionUserId'] ?? ''));
        if ($userId !== '') {
            $stmt = $pdo->prepare("SELECT `project_id` FROM `project_managers` WHERE `user_id` = ?");
            $stmt->execute([$userId]);
            foreach ($stmt->fetchAll(\PDO::FETCH_COLUMN) as $pid) {
                $ids[(string)$pid] = true;
            }
            $stmt = $pdo->prepare("SELECT DISTINCT `project_id` FROM `time_entries` WHERE `user_id` = ? AND `project_id` IS NOT NULL");
            $stmt->execute([$userId]);
            foreach ($stmt->fetchAll(\PDO::FETCH_COLUMN) as $pid) {
                $ids[(string)$pid] = true;
            }
        }
        [$taskCond, $taskBind] = ccrm_task_scope_sql($scope, 't', $pdo);
        // Real tasks only: a recurring-series template is not work anyone is doing.
        $realTasks = function_exists('ccrm_sql_real_tasks') ? ccrm_sql_real_tasks('t') : "(`t`.`task_kind` IS NULL)";
        $sql = "SELECT DISTINCT `t`.`related_project_id` FROM `tasks` `t` WHERE `t`.`related_project_id` IS NOT NULL AND `t`.`related_project_id` <> '' AND {$realTasks}"
            . ($taskCond !== '' ? " AND {$taskCond}" : '');
        $stmt = $pdo->prepare($sql);
        $stmt->execute($taskBind);
        foreach ($stmt->fetchAll(\PDO::FETCH_COLUMN) as $pid) {
            $ids[(string)$pid] = true;
        }
        // Anyone who tracks time may put it on any active project (owner decision 2026-11-23):
        // the picker offers them all, names only, without opening the projects module.
        if (ccrm_can($scope, 'time_tracking')) {
            foreach ($pdo->query("SELECT `id` FROM `projects` WHERE `archived` = 0")->fetchAll(\PDO::FETCH_COLUMN) as $pid) {
                $ids[(string)$pid] = true;
            }
        }
        if (!$ids) {
            return [];
        }
        $names = [];
        foreach (array_chunk(array_keys($ids), 500) as $chunk) {
            $in = implode(',', array_fill(0, count($chunk), '?'));
            $stmt = $pdo->prepare("SELECT `id`, `name` FROM `projects` WHERE `id` IN ($in)");
            $stmt->execute($chunk);
            while ($r = $stmt->fetch(\PDO::FETCH_ASSOC)) {
                $name = trim((string)($r['name'] ?? ''));
                $names[(string)$r['id']] = $name !== '' ? $name : 'Unknown';
            }
        }
        return $names;
    } catch (\Throwable $e) {
        error_log('[ccrm] workable projects lookup failed: ' . $e->getMessage());
        return [];
    }
}

/**
 * May the caller log time on this project without the projects module? With time tracking:
 * any existing project (an archived one too, so an old entry stays editable). Without it:
 * only the ones they work on (ccrm_workable_projects).
 */
function ccrm_works_on_project(\PDO $pdo, array $scope, string $projectId): bool {
    if ($projectId === '') {
        return false;
    }
    if (ccrm_can($scope, 'time_tracking')) {
        try {
            $stmt = $pdo->prepare("SELECT 1 FROM `projects` WHERE `id` = ? LIMIT 1");
            $stmt->execute([$projectId]);
            return (bool)$stmt->fetchColumn();
        } catch (\Throwable $e) {
            error_log('[ccrm] project lookup failed: ' . $e->getMessage());
            return false;
        }
    }
    return isset(ccrm_workable_projects($pdo, $scope)[$projectId]);
}

/**
 * May the caller create a project from the time-tracking picker? The role permission
 * `time_tracking_create_projects` (on by default) on top of time_tracking = edit; someone who may
 * edit projects anyway always may. Twin of `canCreateProjectFromTime` in
 * src/components/timeTracking/createPickerProject.ts.
 */
function ccrm_can_create_project_from_time(array $scope): bool {
    if (ccrm_can($scope, 'projects', 'edit')) {
        return true;
    }
    return ccrm_can($scope, 'time_tracking', 'edit') && ccrm_can($scope, 'time_tracking_create_projects', 'edit');
}

/** A leads row is a client record when its id is client-* or it carries an adjustment (twin of src/utils/clientRecord.ts). */
function ccrm_is_client_row(array $row): bool {
    return strpos((string)($row['id'] ?? ''), 'client-') === 0 || (float)($row['adjustment'] ?? 0) > 0;
}

/**
 * The time-tracking project picker for someone WITHOUT the projects module: a slim list of
 * every active project, every client and every project type, ids and names only (plus a
 * project's client and status, for grouping and the "show finished" toggle). It grants no
 * right to open a project or a client. Empty for a caller without time tracking.
 *
 * @return array{projects: list<array{id:string,name:string,clientId:?string,status:string}>, clients: list<array{id:string,name:string}>, projectTypes: list<array{id:string,name:string}>}|null  null when the lookup failed
 */
function ccrm_time_picker_options(\PDO $pdo, array $scope): ?array {
    $out = ['projects' => [], 'clients' => [], 'projectTypes' => []];
    if (!ccrm_can($scope, 'time_tracking')) {
        return $out;
    }
    try {
        $clients = [];
        foreach ($pdo->query("SELECT `id`, `name`, `adjustment` FROM `leads` WHERE `archived` = 0")->fetchAll(\PDO::FETCH_ASSOC) as $row) {
            if (ccrm_is_client_row($row)) {
                $name = trim((string)($row['name'] ?? ''));
                $clients[(string)$row['id']] = $name !== '' ? $name : 'Unknown';
            }
        }
        // A project's client: its own client, else the client its lead is linked to, else the lead.
        $rows = $pdo->query(
            "SELECT p.`id`, p.`name`, p.`status`, p.`client_id`, p.`lead_id`, l.`name` AS `lead_name`, l.`client_id` AS `lead_client_id`
             FROM `projects` p LEFT JOIN `leads` l ON l.`id` = p.`lead_id`
             WHERE p.`archived` = 0"
        )->fetchAll(\PDO::FETCH_ASSOC);
        foreach ($rows as $row) {
            $clientId = null;
            foreach ([$row['client_id'] ?? null, $row['lead_client_id'] ?? null] as $candidate) {
                if ($candidate !== null && $candidate !== '' && isset($clients[(string)$candidate])) {
                    $clientId = (string)$candidate;
                    break;
                }
            }
            if ($clientId === null && !empty($row['lead_id']) && $row['lead_name'] !== null) {
                // A lead without a client still groups the project: add it to the names.
                $clientId = (string)$row['lead_id'];
                $leadName = trim((string)$row['lead_name']);
                $clients[$clientId] ??= $leadName !== '' ? $leadName : 'Unknown';
            }
            $name = trim((string)($row['name'] ?? ''));
            $out['projects'][] = [
                'id' => (string)$row['id'],
                'name' => $name !== '' ? $name : 'Unknown',
                'clientId' => $clientId,
                'status' => (string)($row['status'] ?? ''),
            ];
        }
        foreach ($clients as $id => $name) {
            $out['clients'][] = ['id' => (string)$id, 'name' => $name];
        }
        foreach ($pdo->query("SELECT `id`, `name` FROM `project_types` ORDER BY `created_at` ASC")->fetchAll(\PDO::FETCH_ASSOC) as $row) {
            $out['projectTypes'][] = ['id' => (string)$row['id'], 'name' => (string)($row['name'] ?? '')];
        }
    } catch (\Throwable $e) {
        // Null, not empty lists: the client then falls back to referenceNames.projects.
        error_log('[ccrm] time picker options failed: ' . $e->getMessage());
        return null;
    }
    return $out;
}

/**
 * The employee field groups of §3.4, as the caller's right to each. Directory is
 * always writable with `employees` = edit; the rest sit behind a toggle.
 *
 * @return array{personal:bool,pay:bool,leave:bool,documents:bool}
 */
function ccrm_employee_group_rights(array $scope): array {
    return [
        'personal' => ccrm_can($scope, 'employees.personal'),
        'pay' => ccrm_can($scope, 'employees.salaries'),
        'leave' => ccrm_can($scope, 'employees.vacations'),
        'documents' => ccrm_can($scope, 'employees.files'),
    ];
}

/** Who may link or unlink a login and an employee record (§3.1): Admin, or employees = edit AND pm_managers = edit. */
function ccrm_can_link_employee_user(array $scope): bool {
    return !empty($scope['isAdmin']) || (ccrm_can_edit($scope, 'employees') && ccrm_can_edit($scope, 'pm_managers'));
}
