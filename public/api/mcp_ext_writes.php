<?php
/**
 * CCRM MCP gateway — write paths rebuilt to follow the app's own rules (audit Part B, F3/F4/F8).
 *
 * Required by mcp.php; the tool switch there delegates to these functions. Each one validates its
 * input, writes related rows in one transaction, and mirrors what the browser does:
 *
 *   invoices        src/utils/invoiceFinanceBridge.ts, documentNumbering.ts, PriceOffersView.calculatedTotals
 *   stock           src/utils/warehousePricing.ts, WarehouseView purchase/sale handlers
 *   payroll         sync.php "Synchronize Employee Salaries & Auto-Expense Linkage"
 *   projects        src/utils/projects.ts finishedAtForStatus
 *   leads / tasks   LeadsDatagrid.handleUpdateLeadState, TaskDashboardView completion stamps
 *
 * Money-moving rules (decision D2): invoices are created as drafts and can only be sent or
 * cancelled, expenses are recorded as planned/pending, and nothing here marks money as received.
 * Settling money stays a decision made in the app.
 */

// ccrm_column_exists(), and the payroll definitions (due, status, period key) shared with sync.php
require_once __DIR__ . '/record_versions.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/payroll_lib.php';

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

require_once __DIR__ . '/mcp_task_people.php'; // people by users.id (mcp_person, mcp_people)

/** A registered user's current name from a name (ambiguous names are refused; see mcp_person). */
function mcp_user_exists(\PDO $pdo, string $name): string {
    return mcp_person($pdo, $name)['name'];
}

function mcp_row_exists(\PDO $pdo, string $table, string $id, string $label): void {
    static $allowed = [
        'leads', 'projects', 'tasks', 'warehouses', 'warehouse_items', 'warehouse_movements',
        'employees', 'employee_vacations', 'financial_categories', 'financial_records',
        'project_types', 'client_categories', 'offer_categories', 'meeting_notes', 'suppliers',
        'tickets', 'orders', 'invoices_offers', 'support_contracts', 'workflows',
        'agency_workers', 'agency_workplaces', 'newsletter_campaigns', 'unified_entries',
        'custom_dashboards', 'time_entries', 'weekly_plan_cards',
    ];
    if (!in_array($table, $allowed, true)) throw new \LogicException('table not allowed');
    $stmt = $pdo->prepare("SELECT 1 FROM `{$table}` WHERE id = ? LIMIT 1");
    $stmt->execute([$id]);
    if (!$stmt->fetchColumn()) throw new \InvalidArgumentException("{$label} not found: {$id}");
}

/** Next "PREFIX-YYYY-NNNN" from the highest number already on file (nextDocumentNumber). */
function mcp_next_document_number(\PDO $pdo, string $table, string $column, string $prefix, int $year, int $pad): string {
    static $tables = ['invoices_offers' => 'document_number', 'warehouse_movements' => 'document_number'];
    if (($tables[$table] ?? null) !== $column) throw new \LogicException('table not allowed');
    $head = "{$prefix}-{$year}-";
    $stmt = $pdo->prepare("SELECT `{$column}` FROM `{$table}` WHERE `{$column}` LIKE ?");
    $stmt->execute([$head . '%']);
    $highest = 0;
    foreach ($stmt->fetchAll(\PDO::FETCH_COLUMN) as $no) {
        $seq = (int)substr((string)$no, strlen($head));
        if ($seq > $highest) $highest = $seq;
    }
    return $head . str_pad((string)($highest + 1), $pad, '0', STR_PAD_LEFT);
}

/** Run $fn holding a named MySQL lock so two callers cannot be handed the same document number. */
function mcp_with_lock(\PDO $pdo, string $name, callable $fn) {
    $got = $pdo->prepare("SELECT GET_LOCK(?, 10)");
    $got->execute([$name]);
    if ((int)$got->fetchColumn() !== 1) throw new \Exception('The system is busy numbering another document; please retry.');
    try {
        return $fn();
    } finally {
        $pdo->prepare("SELECT RELEASE_LOCK(?)")->execute([$name]);
    }
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

/** Canonical configured status key, or an error naming the valid ones. */
function mcp_project_status_check(\PDO $pdo, string $status): string {
    foreach (ccrm_project_statuses($pdo) as $key) {
        if (strtolower($key) === strtolower($status)) return $key;
    }
    throw new \InvalidArgumentException("Unknown project status '{$status}'. Configured statuses: " . implode(', ', ccrm_project_statuses($pdo)) . '.');
}

/** finishedAtForStatus: a completed status stamps today, an open one clears the date, cancelled keeps it. */
function mcp_finished_at_for_status(\PDO $pdo, string $status, ?string $current): ?string {
    $group = ccrm_project_status_group($status, $pdo);
    $current = $current ? substr($current, 0, 10) : '';
    if ($group === 'completed') return $current !== '' ? $current : mcp_today();
    if ($group === 'cancelled') return $current !== '' ? $current : null;
    return null;
}

function mcp_create_project_row(\PDO $pdo, array $a): string {
    $name = trim((string)($a['name'] ?? ''));
    if ($name === '') throw new \InvalidArgumentException("'name' is required.");
    $clientId = !empty($a['client_id']) ? (string)$a['client_id'] : null;
    if ($clientId !== null) mcp_row_exists($pdo, 'leads', $clientId, 'Client/lead');
    $status = isset($a['status']) && $a['status'] !== '' ? mcp_project_status_check($pdo, (string)$a['status']) : ccrm_default_project_status($pdo);
    $budget = mcp_number($a, 'budget', false, 0);
    // The app treats a budget that is not positive as "no budget set" (sync.php); value keeps an explicit 0 there too.
    if ($budget !== null && (float)$budget <= 0) $budget = null;
    $value = mcp_number($a, 'value', false, 0);
    $start = mcp_optional_date($a, 'start_date') ?? mcp_today();
    $invoiceDate = mcp_optional_date($a, 'invoice_date');
    $completionDeadline = mcp_optional_date($a, 'completion_deadline');
    if ($completionDeadline !== null && $completionDeadline < $start) throw new \InvalidArgumentException("'completion_deadline' cannot be before 'start_date'.");

    if (!empty($a['project_type_id'])) {
        mcp_row_exists($pdo, 'project_types', (string)$a['project_type_id'], 'Project type');
        $typeId = (string)$a['project_type_id'];
    } else {
        $typeId = $pdo->query("SELECT id FROM project_types LIMIT 1")->fetchColumn();
        if (!$typeId) throw new \Exception('No project type is configured; create one in Settings first.');
    }

    $division = isset($a['division']) && trim((string)$a['division']) !== '' ? mb_substr(trim((string)$a['division']), 0, 100) : null;
    $contactPhone = isset($a['contact_phone']) ? trim((string)preg_replace('/[\x00-\x1F\x7F]/u', '', (string)$a['contact_phone'])) : '';
    $contactPhone = $contactPhone === '' ? null : mb_substr($contactPhone, 0, 50);
    $contactEmail = isset($a['contact_email']) ? trim((string)preg_replace('/[\x00-\x1F\x7F]/u', '', (string)$a['contact_email'])) : '';
    $contactEmail = $contactEmail === '' ? null : mb_substr($contactEmail, 0, 190);

    $id = 'proj_' . bin2hex(random_bytes(8));
    $pdo->prepare(
        "INSERT INTO projects (id, project_type_id, name, lead_id, client_id, budget, value, division, contact_phone, contact_email, start_date, invoice_date, completion_deadline, status, finished_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())"
    )->execute([$id, $typeId, $name, $clientId, $clientId, $budget, $value, $division, $contactPhone, $contactEmail, $start, $invoiceDate, $completionDeadline, $status, mcp_finished_at_for_status($pdo, $status, null)]);
    // A project made for a lead keeps the lead's referral, as "Convert to project" in the app does.
    if ($clientId !== null && ccrm_column_exists($pdo, 'projects', 'referral_lead_id')) {
        $pdo->prepare("UPDATE projects p JOIN leads l ON l.id = p.lead_id SET p.referral_lead_id = l.referral_lead_id WHERE p.id = ? AND l.referral_lead_id IS NOT NULL AND l.referral_lead_id <> ''")
            ->execute([$id]);
        ccrm_bump_version($pdo, 'projects', $id);
    }
    if (!empty($a['managers']) && is_array($a['managers']) && function_exists('mcp_crm_plus_sync_project_managers')) {
        mcp_crm_plus_sync_project_managers($pdo, $id, $a['managers']);
    }
    if (!empty($a['custom_fields']) && is_array($a['custom_fields']) && function_exists('mcp_crm_plus_upsert_project_data')) {
        mcp_crm_plus_upsert_project_data($pdo, $typeId, $id, $a['custom_fields']);
    }
    return $id;
}

function mcp_do_update_project(\PDO $pdo, array $user, array $args): array {
    $id = mcp_require_string($args, 'id');
    $cur = $pdo->prepare("SELECT project_type_id, status, finished_at, start_date, completion_deadline, acceptance_criteria_json, scope_approved_at, scope_approved_by FROM projects WHERE id = ?");
    $cur->execute([$id]);
    $row = $cur->fetch(\PDO::FETCH_ASSOC);
    if (!$row) throw new \Exception("Project not found with ID: {$id}");

    $sets = []; $params = [];
    $add = function (string $col, $val) use (&$sets, &$params) { $sets[] = "`{$col}` = ?"; $params[] = $val; };

    if (array_key_exists('name', $args)) {
        $n = trim((string)$args['name']);
        if ($n === '') throw new \InvalidArgumentException("'name' cannot be empty.");
        $add('name', $n);
    }
    if (array_key_exists('status', $args)) {
        $status = mcp_project_status_check($pdo, mcp_require_string($args, 'status'));
        $add('status', $status);
        $add('finished_at', mcp_finished_at_for_status($pdo, $status, $row['finished_at']));
    }
    foreach (['budget', 'value'] as $f) {
        if (array_key_exists($f, $args)) {
            $num = $args[$f] === null || $args[$f] === '' ? null : mcp_number($args, $f, true, 0);
            // Same as sync.php: a budget that is not positive means "no budget set".
            if ($f === 'budget' && $num !== null && (float)$num <= 0) $num = null;
            $add($f, $num);
        }
    }
    foreach (['start_date', 'invoice_date', 'completion_deadline'] as $f) {
        if (array_key_exists($f, $args)) $add($f, $args[$f] === null || $args[$f] === '' ? null : mcp_require_date($args, $f));
    }
    $start = array_key_exists('start_date', $args) ? ($args['start_date'] ?: null) : $row['start_date'];
    $deadline = array_key_exists('completion_deadline', $args) ? ($args['completion_deadline'] ?: null) : $row['completion_deadline'];
    if ($start && $deadline && $deadline < $start) throw new \InvalidArgumentException("'completion_deadline' cannot be before 'start_date'.");
    if (array_key_exists('delay_reason', $args)) {
        $r = trim((string)$args['delay_reason']);
        if (mb_strlen($r) > 500) throw new \InvalidArgumentException("'delay_reason' is limited to 500 characters.");
        $add('delay_reason', $r === '' ? null : $r);
    }
    if (array_key_exists('rating', $args)) $add('rating', (int)mcp_number($args, 'rating', true, 0, 5));
    if (array_key_exists('division', $args)) {
        $d = trim((string)$args['division']);
        $add('division', $d === '' ? null : mb_substr($d, 0, 100));
    }
    if (array_key_exists('contact_phone', $args)) {
        $cp = trim((string)preg_replace('/[\x00-\x1F\x7F]/u', '', (string)$args['contact_phone']));
        $add('contact_phone', $cp === '' ? null : mb_substr($cp, 0, 50));
    }
    if (array_key_exists('contact_email', $args)) {
        $ce = trim((string)preg_replace('/[\x00-\x1F\x7F]/u', '', (string)$args['contact_email']));
        $add('contact_email', $ce === '' ? null : mb_substr($ce, 0, 190));
    }
    if (array_key_exists('archived', $args)) $add('archived', !empty($args['archived']) ? 1 : 0);
    if (array_key_exists('acceptance_criteria', $args)) {
        if (!is_array($args['acceptance_criteria'])) {
            throw new \InvalidArgumentException("'acceptance_criteria' must be an array.");
        }
        require_once __DIR__ . '/project_scope.php';
        $nowIso = gmdate('Y-m-d\TH:i:s\Z');
        $incoming = [];
        foreach ($args['acceptance_criteria'] as $item) {
            if (is_string($item)) {
                $title = trim($item);
                if ($title === '') continue;
                $incoming[] = ['id' => mcp_new_id('ac_'), 'title' => $title, 'done' => false];
                continue;
            }
            if (!is_array($item)) continue;
            $cid = isset($item['id']) && trim((string)$item['id']) !== '' ? trim((string)$item['id']) : mcp_new_id('ac_');
            $title = trim((string)($item['title'] ?? ''));
            if ($title === '') continue;
            $incoming[] = [
                'id' => $cid,
                'title' => $title,
                'done' => !empty($item['done']),
                'removedAt' => !empty($item['remove']) || !empty($item['removedAt']) ? $nowIso : null,
            ];
        }
        $stored = ccrm_scope_criteria_decode($row['acceptance_criteria_json'] ?? null);
        $merged = ccrm_scope_merge_criteria($stored, $incoming, $nowIso, (string)($user['name'] ?? ''));
        $add('acceptance_criteria_json', $merged ? json_encode($merged, JSON_UNESCAPED_UNICODE) : null);
    }

    $extraTouched = false;
    if (array_key_exists('managers', $args) && is_array($args['managers']) && function_exists('mcp_crm_plus_sync_project_managers')) {
        mcp_crm_plus_sync_project_managers($pdo, $id, $args['managers']);
        $extraTouched = true;
    }
    if (array_key_exists('custom_fields', $args) && is_array($args['custom_fields']) && function_exists('mcp_crm_plus_upsert_project_data')) {
        mcp_crm_plus_upsert_project_data($pdo, (string)$row['project_type_id'], $id, $args['custom_fields']);
        $extraTouched = true;
    }
    $scopeAction = array_key_exists('scope_action', $args) && $args['scope_action'] !== null && $args['scope_action'] !== ''
        ? mcp_enum($args, 'scope_action', ['approve', 'withdraw'])
        : null;

    if (!$sets && !$extraTouched && $scopeAction === null) return ['success' => true, 'message' => 'No fields updated'];
    if ($sets) {
        $params[] = $id;
        $pdo->prepare("UPDATE projects SET " . implode(', ', $sets) . " WHERE id = ?")->execute($params);
        ccrm_bump_version($pdo, 'projects', $id);
    } elseif ($extraTouched) {
        $pdo->prepare("UPDATE projects SET updated_at = CURRENT_TIMESTAMP WHERE id = ?")->execute([$id]);
        ccrm_bump_version($pdo, 'projects', $id);
    }
    if ($scopeAction !== null) {
        require_once __DIR__ . '/project_scope.php';
        ccrm_scope_apply_action($pdo, $id, $scopeAction, (string)($user['name'] ?? ''));
    }
    mcp_audit($pdo, $user, 'project_update', "Updated project $id");
    $out = ['success' => true, 'id' => $id, 'updated_fields' => array_values(array_intersect(array_keys($args), ['name', 'status', 'budget', 'value', 'start_date', 'invoice_date', 'completion_deadline', 'delay_reason', 'rating', 'division', 'contact_phone', 'contact_email', 'archived', 'managers', 'custom_fields', 'acceptance_criteria', 'scope_action']))];
    if (array_key_exists('acceptance_criteria', $args) || $scopeAction !== null) {
        $fresh = $pdo->prepare("SELECT acceptance_criteria_json, scope_approved_at, scope_approved_by FROM projects WHERE id = ?");
        $fresh->execute([$id]);
        $fRow = $fresh->fetch(\PDO::FETCH_ASSOC) ?: [];
        $out += mcp_project_scope_summary($fRow['acceptance_criteria_json'] ?? null, $fRow['scope_approved_at'] ?? null, $fRow['scope_approved_by'] ?? null);
    }
    return $out;
}

function mcp_do_manage_project_acceptance_criteria(\PDO $pdo, array $user, array $args): array {
    require_once __DIR__ . '/project_scope.php';
    $projectId = mcp_require_string($args, 'project_id');
    $cur = $pdo->prepare("SELECT id, acceptance_criteria_json, scope_approved_at, scope_approved_by FROM projects WHERE id = ? LIMIT 1");
    $cur->execute([$projectId]);
    $row = $cur->fetch(\PDO::FETCH_ASSOC);
    if (!$row) throw new \Exception("Project not found with ID: {$projectId}");

    $nowIso = gmdate('Y-m-d\TH:i:s\Z');
    $actor = (string)($user['name'] ?? '');
    $stored = ccrm_scope_criteria_decode($row['acceptance_criteria_json'] ?? null);
    $working = $stored;
    $touched = false;

    if (!empty($args['update']) && is_array($args['update'])) {
        $byId = [];
        foreach ($working as $idx => $c) $byId[$c['id']] = $idx;
        foreach ($args['update'] as $u) {
            if (!is_array($u)) continue;
            $cid = trim((string)($u['id'] ?? ''));
            if ($cid === '' || !isset($byId[$cid])) {
                throw new \InvalidArgumentException("Acceptance criterion not found: {$cid}");
            }
            $idx = $byId[$cid];
            if ($working[$idx]['removedAt'] !== null) {
                throw new \InvalidArgumentException("Removed acceptance criterion cannot be edited: {$cid}");
            }
            if (array_key_exists('title', $u)) {
                $t = trim((string)$u['title']);
                if ($t === '') throw new \InvalidArgumentException("Criterion title cannot be empty for {$cid}.");
                $working[$idx]['title'] = mb_substr($t, 0, 300);
                $touched = true;
            }
            if (array_key_exists('done', $u)) {
                $working[$idx]['done'] = !empty($u['done']);
                $touched = true;
            }
        }
    }

    if (!empty($args['remove']) && is_array($args['remove'])) {
        $removeIds = array_flip(array_map('strval', $args['remove']));
        foreach ($working as $idx => $c) {
            if (isset($removeIds[$c['id']]) && $c['removedAt'] === null) {
                $working[$idx]['removedAt'] = $nowIso;
                $touched = true;
            }
        }
    }

    if (!empty($args['add']) && is_array($args['add'])) {
        foreach ($args['add'] as $item) {
            if (is_string($item)) {
                $title = trim($item);
                if ($title === '') continue;
                $working[] = ['id' => mcp_new_id('ac_'), 'title' => mb_substr($title, 0, 300), 'done' => false, 'removedAt' => null];
                $touched = true;
            } elseif (is_array($item)) {
                $title = trim((string)($item['title'] ?? ''));
                if ($title === '') continue;
                $working[] = ['id' => mcp_new_id('ac_'), 'title' => mb_substr($title, 0, 300), 'done' => !empty($item['done']), 'removedAt' => null];
                $touched = true;
            }
        }
    }

    if ($touched) {
        $merged = ccrm_scope_merge_criteria($stored, $working, $nowIso, $actor);
        $pdo->prepare("UPDATE projects SET acceptance_criteria_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
            ->execute([$merged ? json_encode($merged, JSON_UNESCAPED_UNICODE) : null, $projectId]);
        ccrm_bump_version($pdo, 'projects', $projectId);
    }

    $scopeAction = array_key_exists('scope_action', $args) && $args['scope_action'] !== null && $args['scope_action'] !== ''
        ? mcp_enum($args, 'scope_action', ['approve', 'withdraw'])
        : null;
    if ($scopeAction !== null) {
        ccrm_scope_apply_action($pdo, $projectId, $scopeAction, $actor);
    }

    if ($touched || $scopeAction !== null) {
        mcp_audit($pdo, $user, 'project_scope_update', "Updated acceptance criteria / scope on project $projectId");
    }

    $fresh = $pdo->prepare("SELECT acceptance_criteria_json, scope_approved_at, scope_approved_by FROM projects WHERE id = ?");
    $fresh->execute([$projectId]);
    $fRow = $fresh->fetch(\PDO::FETCH_ASSOC) ?: [];
    return ['success' => true, 'project_id' => $projectId] + mcp_project_scope_summary(
        $fRow['acceptance_criteria_json'] ?? null,
        $fRow['scope_approved_at'] ?? null,
        $fRow['scope_approved_by'] ?? null
    );
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

/** Canonical configured task state, or an error naming the valid ones. */
function mcp_task_state_check(\PDO $pdo, string $status): string {
    $states = mcp_config_json($pdo, 'TASK_STATES', []);
    if (!is_array($states) || !$states) return $status;
    foreach ($states as $s) { if (strtolower($s) === strtolower($status)) return $s; }
    if (strtolower($status) === 'done') return mcp_task_done_state($pdo);
    throw new \InvalidArgumentException("Unknown task status '{$status}'. Configured statuses: " . implode(', ', $states) . '.');
}

function mcp_task_done_state(\PDO $pdo): string {
    require_once __DIR__ . '/task_done.php';
    $states = mcp_config_json($pdo, 'TASK_STATES', []);
    return ccrm_task_done_state(is_array($states) ? $states : []) ?? 'done';
}

/**
 * The optional 'category' argument of create_task / update_task as [write?, value]: omitted leaves the
 * task alone, null or "" clears, a slug ("bug") sets, anything else is an argument error (the rule is
 * ccrm_task_category_write(), the one sync.php uses). While `tasks.category` is not migrated yet a
 * clear is a no-op and a set is refused with a clear message; no statement ever names a missing column.
 */
function mcp_task_category_arg(\PDO $pdo, array $args): array {
    if (!array_key_exists('category', $args)) return [false, null];
    $w = ccrm_task_category_checked($args);
    if ($w === null) {
        throw new \InvalidArgumentException("'category' must be \"bug\" (or another short lowercase slug), or null / an empty string to clear it.");
    }
    if (!ccrm_tasks_have_category($pdo)) {
        if ($w[0] !== null) throw new \InvalidArgumentException("Task categories are not available on this database yet (an update is still rolling out). Try again shortly.");
        return [false, null];
    }
    return [true, $w[0]];
}

function mcp_do_create_task(\PDO $pdo, array $user, array $args): array {
    $title = mcp_require_string($args, 'title');
    $deadline = mcp_require_date($args, 'deadline');
    $startDate = mcp_optional_date($args, 'start_date');
    if ($startDate !== null && $startDate > $deadline) throw new \InvalidArgumentException("'start_date' cannot be after 'deadline'.");
    $time = isset($args['deadline_time']) && $args['deadline_time'] !== '' ? (string)$args['deadline_time'] : null;
    if ($time !== null && !preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $time)) throw new \InvalidArgumentException("'deadline_time' must be HH:MM.");
    $priority = mcp_enum($args, 'priority', ['low', 'medium', 'high'], 'medium');
    $states = mcp_config_json($pdo, 'TASK_STATES', []);
    $status = isset($args['status']) && $args['status'] !== '' ? mcp_task_state_check($pdo, (string)$args['status']) : ((is_array($states) && $states) ? (string)$states[0] : 'todo');
    $ownerP = mcp_person_given($args, 'owner', 'owner_id') ? mcp_person($pdo, $args['owner'] ?? null, $args['owner_id'] ?? null) : ['id' => (string)($user['id'] ?? '') !== '' ? (string)$user['id'] : null, 'name' => (string)$user['name']];
    $owner = $ownerP['name'];
    $projId = !empty($args['project_id']) ? (string)$args['project_id'] : null;
    $leadId = !empty($args['client_id']) ? (string)$args['client_id'] : null;
    $agencyWorkerId = !empty($args['related_agency_worker_id']) ? (string)$args['related_agency_worker_id'] : null;
    $ticketId = !empty($args['ticket_id']) ? (string)$args['ticket_id'] : null;
    $isLocking = !empty($args['is_locking']) ? 1 : 0;
    $requiresConclusion = !empty($args['requires_conclusion']) ? 1 : 0;
    if ($projId !== null) mcp_row_exists($pdo, 'projects', $projId, 'Project');
    if ($leadId !== null) mcp_row_exists($pdo, 'leads', $leadId, 'Client/lead');
    if ($agencyWorkerId !== null) mcp_row_exists($pdo, 'agency_workers', $agencyWorkerId, 'Agency worker');
    if ($ticketId !== null) mcp_row_exists($pdo, 'tickets', $ticketId, 'Ticket');
    [$catWrite, $category] = mcp_task_category_arg($pdo, $args);
    // The owner first, then the named and the id-given co-assignees, once per person.
    $people = [$ownerP];
    $seenP = [$ownerP['id'] => true];
    foreach (mcp_people($pdo, $args['assignees'] ?? [], $args['assignee_ids'] ?? []) as $p) {
        if (!isset($seenP[$p['id']])) { $seenP[$p['id']] = true; $people[] = $p; }
    }
    $assignees = array_map(static fn($p) => $p['name'], $people);

    if (function_exists('mcp_ds_validate_task_extensions')) {
        mcp_ds_validate_task_extensions($pdo, '', $args);
    }
    $id = 'tsk_' . bin2hex(random_bytes(8));
    mcp_tx($pdo, function () use ($pdo, $id, $title, $args, $priority, $startDate, $deadline, $time, $status, $owner, $user, $projId, $leadId, $agencyWorkerId, $ticketId, $isLocking, $requiresConclusion, $assignees, $catWrite, $category, $ownerP, $people) {
        // The category column is named only when the database has it (mcp_task_category_arg checked).
        $pdo->prepare(
            "INSERT INTO tasks (id, title, description, priority, start_date, deadline, deadline_time, status, owner, created_by, related_project_id, related_lead_id, related_agency_worker_id, is_locking, requires_conclusion"
            . ($catWrite ? ', category' : '') . ")
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?" . ($catWrite ? ', ?' : '') . ")" /* recurring-template: mcp creates normal tasks */
        )->execute(array_merge([$id, $title, $args['description'] ?? null, $priority, $startDate, $deadline, $time, $status, $owner, $user['name'], $projId, $leadId, $agencyWorkerId, $isLocking, $requiresConclusion], $catWrite ? [$category] : []));
        foreach ($people as $p) ccrm_task_assignee_insert($pdo, $id, $p['name'], $p['id']);
        ccrm_task_people_stamp($pdo, $id, ['owner' => $owner, 'created_by' => (string)$user['name']], ['owner' => $ownerP['id'], 'created_by' => (string)($user['id'] ?? '')]);
        if (!empty($args['tags']) && is_array($args['tags'])) {
            $insTag = $pdo->prepare("INSERT IGNORE INTO tags (name) VALUES (?)");
            $insLink = $pdo->prepare("INSERT IGNORE INTO task_tags (task_id, tag_name) VALUES (?, ?)");
            foreach ($args['tags'] as $tg) {
                $tg = trim((string)$tg);
                if ($tg !== '') { $insTag->execute([$tg]); $insLink->execute([$id, $tg]); }
            }
        }
        if ($ticketId !== null) {
            $pdo->prepare("INSERT IGNORE INTO ticket_task_links (ticket_id, task_id, sync_mode) VALUES (?, ?, 'auto_resolve')")
                ->execute([$ticketId, $id]);
            ccrm_bump_version($pdo, 'tickets', $ticketId);
        }
        if ($isLocking && $projId !== null) {
            $pdo->prepare("UPDATE projects SET updated_at = CURRENT_TIMESTAMP WHERE id = ?")->execute([$projId]);
            ccrm_bump_version($pdo, 'projects', $projId);
        }
    });
    mcp_audit($pdo, $user, 'task_create', "Created task '$title' (ID: $id, deadline: $deadline)");
    require_once __DIR__ . '/task_activity_lib.php';
    ccrm_migrate_task_activities($pdo);
    ccrm_record_task_created($pdo, $id, $user['name']);
    // After the commit, so a rolled-back create never mails anyone.
    if (function_exists('mcp_ds_apply_task_extensions')) mcp_ds_apply_task_extensions($pdo, $user, $id, $args);
    require_once __DIR__ . '/task_reminders.php';
    ccrm_notify_new_task_assignees($pdo, $id, $user['name']);
    return ['success' => true, 'id' => $id, 'title' => $title, 'status' => $status, 'deadline' => $deadline, 'assignees' => array_values(array_unique($assignees)), 'owner' => $owner, 'owner_id' => $ownerP['id'], 'assignee_ids' => array_map(static fn($p) => $p['id'], $people), 'category' => $catWrite ? $category : null];
}

/**
 * A task flagged "Requires conclusion" cannot be finished without one, whether
 * the conclusion is already stored or comes with this call. Same rule as the
 * app (src/utils/taskConclusion.ts) and the sync endpoint.
 */
function mcp_require_conclusion_to_finish(array $row, $incoming): void {
    if ((int)($row['requires_conclusion'] ?? 0) !== 1) return;
    if (trim((string)($row['conclusion'] ?? '')) !== '' || trim((string)$incoming) !== '') return;
    // Written for the AI client that reads it: this is a missing argument, not a failure to report.
    throw new \InvalidArgumentException("This task requires a conclusion before it can be completed, so it is still open. Nothing is broken: call again and pass 'conclusion' with a short note on how it was finished. Write the note yourself if you know how the task ended, and then tell the user the exact text you stored; if you do not know, ask the user for it instead of reporting a failure.");
}

/**
 * TT2 phase 8 (D10.2, C14): after a committed status change, pause or stop the MCP key user's own
 * timer on that task (never a start, never anyone else's). A timer failure never fails the task
 * write that already committed; it is logged and left out of the answer.
 */
function mcp_task_status_timer(\PDO $pdo, array $user, string $taskId, string $oldStatus, string $newStatus): ?array {
    $uid = (string)($user['id'] ?? '');
    if ($uid === '' || $oldStatus === $newStatus) return null;
    try {
        require_once __DIR__ . '/time_status_lib.php';
        $r = ccrm_tt_task_status_changed($pdo, $taskId, $oldStatus, $newStatus, $uid);
        return $r['applied'] ? $r : null;
    } catch (\Throwable $e) {
        if (function_exists('ccrm_log_exception')) ccrm_log_exception($e);
        return null;
    }
}

/** Names currently on a task's assignee list and tag list (the "before" half of the save notifications). */
function mcp_task_people_and_tags(\PDO $pdo, string $id): array {
    $t = $pdo->prepare("SELECT tag_name FROM task_tags WHERE task_id = ?");
    $t->execute([$id]);
    return [ccrm_task_assignee_labels($pdo, $id), $t->fetchAll(\PDO::FETCH_COLUMN) ?: []];
}

/** Closing an occurrence of a recurring template makes the engine create the next one (sync.php does this after the save). */
function mcp_task_process_recurring_source(\PDO $pdo, $sourceId): void {
    if (!$sourceId) return;
    try {
        require_once __DIR__ . '/recurring_tasks.php';
        ccrm_process_recurring_tasks($pdo, (string)$sourceId);
    } catch (\Throwable $e) {
        error_log('[ccrm mcp recurring_tasks post-save] ' . $e->getMessage());
    }
}

/**
 * After a committed task update: the notifications the app's save path sends (sync.php calls
 * ccrm_task_notify_after_save with the stored row before the save) and the task_status_changed
 * workflow trigger. A failure here never fails the write that already committed.
 */
function mcp_task_after_save(\PDO $pdo, array $user, string $id, array $oldRow, array $oldAssignees, array $oldTags, string $incomingConclusion): void {
    try {
        $st = $pdo->prepare("SELECT id, title, description, priority, start_date, deadline, deadline_time, status, owner, completed_at, conclusion FROM tasks WHERE id = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1");
        $st->execute([$id]);
        $n = $st->fetch(\PDO::FETCH_ASSOC);
        if (!$n) return;
        [$newAssignees, $newTags] = mcp_task_people_and_tags($pdo, $id);
        $t = [
            'id' => $n['id'], 'title' => $n['title'], 'description' => $n['description'], 'priority' => $n['priority'],
            'startDate' => $n['start_date'], 'deadline' => $n['deadline'], 'deadlineTime' => $n['deadline_time'],
            'status' => $n['status'], 'owner' => $n['owner'], 'completedAt' => $n['completed_at'],
            'conclusion' => $n['conclusion'], 'assignedUsers' => $newAssignees, 'tags' => $newTags,
        ];
        require_once __DIR__ . '/task_notify.php';
        ccrm_task_notify_after_save($pdo, $t, false, $oldRow, $oldAssignees, $oldTags, $newTags, $incomingConclusion, (string)$user['name']);
        $oldStatus = (string)($oldRow['status'] ?? '');
        if ($oldStatus !== '' && $oldStatus !== (string)$n['status']) {
            require_once __DIR__ . '/workflows_engine.php';
            ccrm_trigger_workflow('task_status_changed', array_merge($t, [
                'changedBy' => (string)$user['name'], 'changedByEmail' => (string)($user['email'] ?? ''),
                'oldStatus' => $oldStatus, 'newStatus' => (string)$n['status'],
            ]), $pdo);
        }
    } catch (\Throwable $e) {
        error_log('[ccrm mcp] task save notifications failed for ' . $id . ': ' . $e->getMessage());
    }
}

function mcp_do_update_task(\PDO $pdo, array $user, array $args): array {
    require_once __DIR__ . '/task_done.php';
    $id = mcp_require_string($args, 'id');
    $chkKind = $pdo->prepare("SELECT task_kind FROM tasks WHERE id = ? LIMIT 1"); /* recurring-template: template refusal */
    $chkKind->execute([$id]);
    if ($chkKind->fetchColumn() === 'recurring') {
        throw new \InvalidArgumentException("Recurring task templates cannot be updated through MCP: {$id}");
    }
    // Same visibility rule as the read tools: a caller without tasks.view_all may
    // only touch their own, created and assigned tasks (judged on the stored row,
    // like sync.php's visibleTaskIds check).
    [$scopeSql, $scopeParams] = mcp_task_scope($user);
    require_once __DIR__ . '/task_conclusion.php';
    $cur = $pdo->prepare("SELECT title, description, owner" . mcp_task_people_cols($pdo) . ", start_date, deadline_time, recurring_source_id, status, priority, deadline, archived, completed_at, requires_conclusion, conclusion" . (ccrm_tasks_have_conclusion_source($pdo) ? ', conclusion_source' : '') . " FROM tasks WHERE id = ? AND " . ccrm_sql_real_tasks() . ($scopeSql !== '' ? " AND $scopeSql" : ''));
    $cur->execute(array_merge([$id], $scopeParams));
    $row = $cur->fetch(\PDO::FETCH_ASSOC);
    if (!$row) throw new \Exception("Task not found with ID: {$id}");

    $oldAssMcp = ccrm_task_assignee_labels($pdo, $id);
    [, $oldTagsMcp] = mcp_task_people_and_tags($pdo, $id);

    $sets = []; $params = []; $newOwner = null; $ownerP = null; $stampFields = []; $stampOffered = []; $becameDone = false; $reopened = false;
    $add = function (string $col, $val) use (&$sets, &$params) { $sets[] = "`{$col}` = ?"; $params[] = $val; };
    if (array_key_exists('title', $args)) $add('title', mcp_require_string($args, 'title'));
    if (array_key_exists('description', $args)) $add('description', $args['description']);
    if (array_key_exists('priority', $args)) $add('priority', mcp_enum($args, 'priority', ['low', 'medium', 'high']));
    if (array_key_exists('start_date', $args)) {
        $add('start_date', $args['start_date'] === null || $args['start_date'] === '' ? null : mcp_require_date($args, 'start_date'));
    }
    if (array_key_exists('deadline', $args)) {
        $newDeadline = mcp_require_date($args, 'deadline');
        // Deadline history as sync.php keeps it: a later date is one postponement and pins the original.
        if ($row['deadline'] !== null && substr((string)$newDeadline, 0, 10) > substr((string)$row['deadline'], 0, 10)) {
            $sets[] = "`original_deadline` = COALESCE(`original_deadline`, ?)"; $params[] = substr((string)$row['deadline'], 0, 10);
            $sets[] = "`deadline_moves` = COALESCE(`deadline_moves`, 0) + 1";
        }
        $add('deadline', $newDeadline);
    }
    if (array_key_exists('deadline_time', $args)) {
        $t = $args['deadline_time'] === null || $args['deadline_time'] === '' ? null : (string)$args['deadline_time'];
        if ($t !== null && !preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $t)) throw new \InvalidArgumentException("'deadline_time' must be HH:MM.");
        $add('deadline_time', $t);
    }
    if (array_key_exists('status', $args)) {
        $status = mcp_task_state_check($pdo, mcp_require_string($args, 'status'));
        $add('status', $status);
        $wasDone = mcp_done_task_state((string)$row['status'], (array)mcp_config_json($pdo, 'TASK_STATES', []));
        $isDone = mcp_done_task_state($status, (array)mcp_config_json($pdo, 'TASK_STATES', []));
        if ($isDone && !$wasDone) {
            $effectiveRow = $row;
            if (array_key_exists('requires_conclusion', $args)) {
                $effectiveRow['requires_conclusion'] = !empty($args['requires_conclusion']) ? 1 : 0;
            }
            if (array_key_exists('conclusion', $args)) {
                $effectiveRow['conclusion'] = trim((string)$args['conclusion']);
            }
            mcp_require_conclusion_to_finish($effectiveRow, $args['conclusion'] ?? null);
            $add('completed_by', $user['name']); $add('completed_at', date('Y-m-d H:i'));
            $stampFields['completed_by'] = (string)$user['name']; $stampOffered['completed_by'] = (string)($user['id'] ?? '');
            $becameDone = true;
        }
        if (!$isDone && $wasDone) {
            $add('completed_by', null); $add('completed_at', null);
            $stampFields['completed_by'] = null;
        }
        require_once __DIR__ . '/project_breakdown_migrations.php';
        $taskStates = (array)mcp_config_json($pdo, 'TASK_STATES', []);
        if ($isDone || !ccrm_task_is_initial_state($status, $taskStates)) {
            $sets[] = "`first_started_at` = COALESCE(`first_started_at`, NOW())";
        }
        // A finished task moved to an open state is a reopening (the block above already cleared who finished it); ccrm_task_record_reopen() below logs it and counts it.
        $reopened = ccrm_task_is_reopened($row, $status, $taskStates);
    }
    if (array_key_exists('requires_conclusion', $args)) $add('requires_conclusion', !empty($args['requires_conclusion']) ? 1 : 0);
    if (array_key_exists('is_locking', $args)) $add('is_locking', !empty($args['is_locking']) ? 1 : 0);
    $conclusionVia = null; // 'ai' once this call stores a new conclusion text (api/task_conclusion.php)
    if (array_key_exists('conclusion', $args)) {
        $c = trim((string)$args['conclusion']);
        $add('conclusion', $c === '' ? null : mb_substr($c, 0, 5000));
        require_once __DIR__ . '/task_conclusion.php';
        if (ccrm_tasks_have_conclusion_source($pdo)) {
            $add('conclusion_source', ccrm_task_conclusion_source_after($row['conclusion'] ?? null, mb_substr($c, 0, 5000), $row['conclusion_source'] ?? null, 'ai'));
            if ($c !== '' && mb_substr($c, 0, 5000) !== trim((string)($row['conclusion'] ?? ''))) $conclusionVia = 'ai';
        }
    }
    // An empty owner unassigns, as the app's "Unassigned" pick does (ccrm_task_unassign_owner, inside the transaction).
    // A person is given as `owner` (name) or `owner_id` (user id); the id wins.
    $unassignOwner = (array_key_exists('owner', $args) || array_key_exists('owner_id', $args)) && !mcp_person_given($args, 'owner', 'owner_id');
    if (mcp_person_given($args, 'owner', 'owner_id')) {
        $ownerP = mcp_person($pdo, $args['owner'] ?? null, $args['owner_id'] ?? null);
        $newOwner = $ownerP['name']; $add('owner', $newOwner);
        $stampFields['owner'] = $newOwner; $stampOffered['owner'] = $ownerP['id'];
    }
    foreach (['related_project_id' => 'project_id', 'related_lead_id' => 'client_id', 'related_agency_worker_id' => 'related_agency_worker_id'] as $col => $arg) {
        foreach ($col === $arg ? [$col] : [$col, $arg] as $k) {
            if (array_key_exists($k, $args)) {
                $v = $args[$k] === null || $args[$k] === '' ? null : (string)$args[$k];
                if ($v !== null) {
                    $refTable = $col === 'related_project_id' ? 'projects' : ($col === 'related_agency_worker_id' ? 'agency_workers' : 'leads');
                    mcp_row_exists($pdo, $refTable, $v, 'Linked record');
                }
                $add($col, $v);
                break;
            }
        }
    }
    // Archiving keeps the task (delete_task removes it); list_tasks hides archived tasks by default.
    if (array_key_exists('archived', $args)) {
        $arch = filter_var($args['archived'], FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
        if ($arch === null) throw new \InvalidArgumentException("'archived' must be true or false.");
        $add('archived', $arch ? 1 : 0);
    }
    $ticketId = array_key_exists('ticket_id', $args) ? trim((string)$args['ticket_id']) : null;
    if ($ticketId !== null && $ticketId !== '') mcp_row_exists($pdo, 'tickets', $ticketId, 'Ticket');
    [$catWrite, $category] = mcp_task_category_arg($pdo, $args);
    if ($catWrite) $add('category', $category);
    $hasTags = !empty($args['tags']) && is_array($args['tags']);
    $hasChainExt = array_key_exists('parent_task_id', $args) || array_key_exists('acceptance_criteria', $args) || !empty($args['prerequisite_task_ids']) || !empty($args['followup_tasks']) || !empty($args['dev_spec_ids']);
    if (!$sets && $ticketId === null && !$hasTags && !$unassignOwner && !$hasChainExt) return ['success' => true, 'message' => 'No fields updated'];
    if (($sets || array_key_exists('acceptance_criteria', $args)) && !mcp_done_task_state((string)($row['status'] ?? ''), (array)mcp_config_json($pdo, 'TASK_STATES', []))) {
        require_once __DIR__ . '/task_chains_lib.php';
        $openPreLock = function_exists('ccrm_task_open_prerequisites') ? ccrm_task_open_prerequisites($pdo, $id) : [];
        if (!empty($openPreLock)) {
            throw new \RuntimeException('Task is locked until prerequisite(s) are completed: ' . implode(', ', array_column($openPreLock, 'title')));
        }
    }
    if (function_exists('mcp_ds_validate_task_extensions')) {
        mcp_ds_validate_task_extensions($pdo, $id, $args);
    }
    $params[] = $id;
    require_once __DIR__ . '/task_activity_lib.php';
    ccrm_migrate_task_activities($pdo);
    mcp_tx($pdo, function () use ($pdo, $sets, $params, $id, $newOwner, $ownerP, $stampFields, $stampOffered, $unassignOwner, $becameDone, $reopened, $ticketId, $args, $hasTags, $row, $oldAssMcp, $user, $conclusionVia) {
        if ($sets) {
            $pdo->prepare("UPDATE tasks SET " . implode(', ', $sets) . " WHERE id = ? AND " . ccrm_sql_real_tasks())->execute($params);
            if ($stampFields) ccrm_task_people_stamp($pdo, $id, $stampFields, $stampOffered, $row);
        }
        if ($reopened) {
            try { ccrm_task_record_reopen($pdo, $id, (string)($user['name'] ?? ''), null, isset($user['id']) ? (string)$user['id'] : null); }
            catch (\PDOException $e) { // only a column not migrated yet is tolerated (the update stands); a deadlock must roll back
                if (stripos($e->getMessage(), 'Unknown column') === false) throw $e;
                if (function_exists('ccrm_log_exception')) ccrm_log_exception($e);
            }
        }
        // The assignee list is the visibility rule, so a new owner must be on it. The previous owner stays
        // on as an assignee; remove_task_assignees takes them off when the user asks for that.
        if ($newOwner !== null) ccrm_task_assignee_add($pdo, $id, $newOwner, $ownerP['id']);
        if ($unassignOwner) { require_once __DIR__ . '/record_delete_lib.php'; ccrm_task_unassign_owner($pdo, $id); mcp_task_restamp_owner($pdo, $id); }
        if ($hasTags) {
            $insTag = $pdo->prepare("INSERT IGNORE INTO tags (name) VALUES (?)");
            $insLink = $pdo->prepare("INSERT IGNORE INTO task_tags (task_id, tag_name) VALUES (?, ?)");
            foreach ($args['tags'] as $tg) {
                $tg = trim((string)$tg);
                if ($tg !== '') { $insTag->execute([$tg]); $insLink->execute([$id, $tg]); }
            }
        }
        if ($ticketId !== null && $ticketId !== '') {
            $pdo->prepare("INSERT IGNORE INTO ticket_task_links (ticket_id, task_id, sync_mode) VALUES (?, ?, 'auto_resolve')")
                ->execute([$ticketId, $id]);
            ccrm_bump_version($pdo, 'tickets', $ticketId);
        }
        $afterAssMcp = $oldAssMcp;
        if ($newOwner !== null && !in_array($newOwner, $afterAssMcp, true)) $afterAssMcp[] = $newOwner;
        if ($unassignOwner) $afterAssMcp = ccrm_task_assignee_labels($pdo, $id);
        ccrm_record_task_changes($pdo, $id, [
            'status' => $row['status'] ?? null,
            'priority' => $row['priority'] ?? null,
            'deadline' => $row['deadline'] ?? null,
            'archived' => !empty($row['archived']),
            'conclusion' => $row['conclusion'] ?? null,
            'assignees' => $oldAssMcp,
        ], [
            'status' => array_key_exists('status', $args) ? (string)$args['status'] : ($row['status'] ?? null),
            'priority' => array_key_exists('priority', $args) ? (string)$args['priority'] : ($row['priority'] ?? null),
            'deadline' => array_key_exists('deadline', $args) ? (string)$args['deadline'] : ($row['deadline'] ?? null),
            'archived' => array_key_exists('archived', $args) ? (bool)filter_var($args['archived'], FILTER_VALIDATE_BOOLEAN) : !empty($row['archived']),
            'conclusion' => array_key_exists('conclusion', $args) ? trim((string)$args['conclusion']) : ($row['conclusion'] ?? null),
            'conclusion_source' => $conclusionVia,
            'assignees' => $afterAssMcp,
        ], $user['name']);
        if (function_exists('mcp_crm_plus_bump_locking_projects')) mcp_crm_plus_bump_locking_projects($pdo, $id);
        if ($becameDone && function_exists('mcp_crm_plus_resolve_linked_tickets')) mcp_crm_plus_resolve_linked_tickets($pdo, $id);
    });
    mcp_audit($pdo, $user, 'task_update', "Updated task $id");
    if (function_exists('mcp_ds_apply_task_extensions')) mcp_ds_apply_task_extensions($pdo, $user, $id, $args);
    $spawnedChain = [];
    $unblockedChain = [];
    if ($becameDone && function_exists('ccrm_task_chain_on_done')) {
        $chainRes = ccrm_task_chain_on_done($pdo, $id, $user);
        $spawnedChain = $chainRes['spawned'] ?? [];
        $unblockedChain = $chainRes['unblocked'] ?? [];
    }
    if ($becameDone) mcp_task_process_recurring_source($pdo, $row['recurring_source_id'] ?? null);
    mcp_task_after_save($pdo, $user, $id, $row, $oldAssMcp, $oldTagsMcp, array_key_exists('conclusion', $args) ? trim((string)$args['conclusion']) : trim((string)($row['conclusion'] ?? '')));
    $out = ['success' => true, 'id' => $id] + mcp_task_people_now($pdo, $id);
    if ($spawnedChain) $out['spawned_tasks'] = $spawnedChain;
    if ($unblockedChain) $out['unblocked_task_ids'] = $unblockedChain;
    // The stored conclusion goes back whenever this call wrote one or finished the task, so the
    // assistant has the exact text to show the user.
    if (array_key_exists('conclusion', $args) || $becameDone) {
        $storedConc = array_key_exists('conclusion', $args) ? mb_substr(trim((string)$args['conclusion']), 0, 5000) : trim((string)($row['conclusion'] ?? ''));
        $out['conclusion'] = $storedConc === '' ? null : $storedConc;
    }
    if (isset($status) && $status !== (string)$row['status']) {
        $timer = mcp_task_status_timer($pdo, $user, $id, (string)$row['status'], $status);
        if ($timer !== null) $out['timer'] = $timer;
    }
    return $out;
}

function mcp_do_complete_task(\PDO $pdo, array $user, array $args): array {
    $id = mcp_require_string($args, 'id');
    $chkKind = $pdo->prepare("SELECT task_kind FROM tasks WHERE id = ? LIMIT 1"); /* recurring-template: template refusal */
    $chkKind->execute([$id]);
    if ($chkKind->fetchColumn() === 'recurring') {
        throw new \InvalidArgumentException("Recurring task templates cannot be completed through MCP: {$id}");
    }
    $done = mcp_task_done_state($pdo);
    // Judged on the stored row, like sync.php: without tasks.view_all only the
    // caller's own, created and assigned tasks may be completed.
    [$scopeSql, $scopeParams] = mcp_task_scope($user);
    $chk = $pdo->prepare("SELECT title, description, owner, priority, deadline, start_date, deadline_time, completed_at, recurring_source_id, status, requires_conclusion, conclusion FROM tasks WHERE id = ? AND " . ccrm_sql_real_tasks() . ($scopeSql !== '' ? " AND $scopeSql" : ''));
    $chk->execute(array_merge([$id], $scopeParams));
    $row = $chk->fetch(\PDO::FETCH_ASSOC);
    if (!$row) throw new \Exception("Task not found with ID: {$id}");
    require_once __DIR__ . '/task_chains_lib.php';
    $openPreLock = function_exists('ccrm_task_open_prerequisites') ? ccrm_task_open_prerequisites($pdo, $id) : [];
    if (!empty($openPreLock)) {
        throw new \RuntimeException('Task is locked until prerequisite(s) are completed: ' . implode(', ', array_column($openPreLock, 'title')));
    }
    // `note` is the older name of the same field. A client that sends both, with `conclusion` left
    // empty, still means the text in `note`.
    $conclusion = trim((string)($args['conclusion'] ?? ''));
    if ($conclusion === '') $conclusion = trim((string)($args['note'] ?? ''));
    mcp_require_conclusion_to_finish($row, $conclusion);
    require_once __DIR__ . '/task_activity_lib.php';
    ccrm_migrate_task_activities($pdo);
    [$oldAssC, $oldTagsC] = mcp_task_people_and_tags($pdo, $id);
    // A new conclusion text stored here is marked as written through an AI assistant (api/task_conclusion.php).
    require_once __DIR__ . '/task_conclusion.php';
    $newConclusion = $conclusion !== '' && mb_substr($conclusion, 0, 5000) !== trim((string)($row['conclusion'] ?? ''));
    $markAi = $newConclusion && ccrm_tasks_have_conclusion_source($pdo);
    $stmt = $pdo->prepare("UPDATE tasks SET status = ?, completed_by = ?, completed_at = ?, first_started_at = COALESCE(first_started_at, NOW()), conclusion = COALESCE(?, conclusion)" . ($markAi ? ", conclusion_source = 'ai'" : '') . " WHERE id = ? AND " . ccrm_sql_real_tasks());
    $stmt->execute([$done, $user['name'], date('Y-m-d H:i'), $conclusion === '' ? null : mb_substr($conclusion, 0, 5000), $id]);
    ccrm_task_people_stamp($pdo, $id, ['completed_by' => (string)$user['name']], ['completed_by' => (string)($user['id'] ?? '')]);
    ccrm_record_task_changes($pdo, $id, [
        'status' => $row['status'] ?? null,
        'conclusion' => $row['conclusion'] ?? null,
    ], [
        'status' => $done,
        'conclusion' => $conclusion !== '' ? mb_substr($conclusion, 0, 5000) : ($row['conclusion'] ?? null),
        'conclusion_source' => $markAi ? 'ai' : null,
    ], $user['name']);
    if (function_exists('mcp_crm_plus_bump_locking_projects')) mcp_crm_plus_bump_locking_projects($pdo, $id);
    if (function_exists('mcp_crm_plus_resolve_linked_tickets')) mcp_crm_plus_resolve_linked_tickets($pdo, $id);
    mcp_audit($pdo, $user, 'task_complete', "Marked task $id as done");
    $spawnedChain = [];
    $unblockedChain = [];
    if (function_exists('ccrm_task_chain_on_done')) {
        $chainRes = ccrm_task_chain_on_done($pdo, $id, $user);
        $spawnedChain = $chainRes['spawned'] ?? [];
        $unblockedChain = $chainRes['unblocked'] ?? [];
    }
    mcp_task_process_recurring_source($pdo, $row['recurring_source_id'] ?? null);
    mcp_task_after_save($pdo, $user, $id, $row, $oldAssC, $oldTagsC, $conclusion !== '' ? mb_substr($conclusion, 0, 5000) : trim((string)($row['conclusion'] ?? '')));
    // The stored conclusion goes back so the assistant has the exact text to show the user.
    $storedConc = $conclusion !== '' ? mb_substr($conclusion, 0, 5000) : trim((string)($row['conclusion'] ?? ''));
    $out = ['success' => true, 'id' => $id, 'status' => $done, 'completed_by' => $user['name'], 'completed_by_id' => (string)($user['id'] ?? '') !== '' ? (string)$user['id'] : null, 'conclusion' => $storedConc === '' ? null : $storedConc];
    if ($spawnedChain) $out['spawned_tasks'] = $spawnedChain;
    if ($unblockedChain) $out['unblocked_task_ids'] = $unblockedChain;
    $timer = mcp_task_status_timer($pdo, $user, $id, (string)($row['status'] ?? ''), $done);
    if ($timer !== null) $out['timer'] = $timer;
    return $out;
}

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

function mcp_do_list_clients(\PDO $pdo, array $args): array {
    $profiles = mcp_client_profiles($pdo, ['include_archived' => !empty($args['include_archived'])]);
    $term = isset($args['search']) ? strtolower(trim((string)$args['search'])) : '';
    // A profile's updated_at is the newest of its records (mcp_client_profiles): the window applies to that moment.
    $from = mcp_optional_moment($args, 'updated_from', false);
    $to = mcp_optional_moment($args, 'updated_to', true);
    $out = [];
    foreach ($profiles as $p) {
        $ts = $p['updated_at__ts'] ?? null;
        if ($from !== null && ($ts === null || $ts < $from)) continue;
        if ($to !== null && ($ts === null || $ts >= $to)) continue;
        if (!empty($args['city']) && strtolower((string)$p['city']) !== strtolower((string)$args['city'])) continue;
        if (!empty($args['client_type']) && $p['client_type'] !== $args['client_type']) continue;
        if ($term !== '') {
            $hay = strtolower(implode(' ', [$p['name'], $p['email'], $p['phone'], $p['company_id']]));
            if (strpos($hay, $term) === false) continue;
        }
        unset($p['_leads']);
        $p['url'] = mcp_client_url($pdo, (string)$p['name']);
        $out[] = $p;
    }
    $sort = in_array($args['sort_by'] ?? '', ['name', 'created_at', 'value', 'updated_at'], true) ? $args['sort_by'] : 'name';
    $key = ['value' => 'total_value', 'updated_at' => 'updated_at__ts'][$sort] ?? $sort;
    // name, value and created_at ascend (oldest first, as list_clients always did); updated_at starts with the newest.
    $dir = $sort === 'updated_at' ? -1 : 1;
    $order = strtolower((string)($args['sort_order'] ?? ''));
    if ($order === 'desc') $dir = -1; elseif ($order === 'asc') $dir = 1;
    // id breaks ties, so a row never moves between pages.
    usort($out, function ($a, $b) use ($key, $dir) {
        $c = ($key === 'total_value' || $key === 'updated_at__ts') ? ((float)($a[$key] ?? 0) <=> (float)($b[$key] ?? 0)) : strcasecmp((string)$a[$key], (string)$b[$key]);
        return $c !== 0 ? $dir * $c : strcmp((string)$a['id'], (string)$b['id']);
    });
    $page = array_slice($out, max(0, (int)($args['offset'] ?? 0)), mcp_limit($args));
    return array_map('mcp_row_moments', mcp_profiles_activity($pdo, $page));
}

function mcp_do_create_client(\PDO $pdo, array $user, array $args): array {
    $name = mcp_require_string($args, 'name');
    $dup = $pdo->prepare("SELECT id FROM leads WHERE id LIKE 'client-%' AND LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1");
    $dup->execute([$name]);
    if ($existing = $dup->fetchColumn()) throw new \Exception("A client named '{$name}' already exists ({$existing}).");

    $owner = !empty($args['owner']) ? mcp_user_exists($pdo, (string)$args['owner']) : $user['name'];
    $clientCategoryId = !empty($args['client_category_id']) ? trim((string)$args['client_category_id']) : null;
    if ($clientCategoryId !== null) mcp_row_exists($pdo, 'client_categories', $clientCategoryId, 'Client category');
    $companyClientId = !empty($args['company_client_id']) ? trim((string)$args['company_client_id']) : null;
    if ($companyClientId !== null) mcp_row_exists($pdo, 'leads', $companyClientId, 'Company client');

    $first = array_key_exists('contact_first_name', $args) ? (trim((string)$args['contact_first_name']) ?: null) : null;
    $last = array_key_exists('contact_last_name', $args) ? (trim((string)$args['contact_last_name']) ?: null) : null;
    $contactPerson = $args['contact_person'] ?? (($first !== null || $last !== null) ? trim(($first ?? '') . ' ' . ($last ?? '')) : null);
    $ticketEmails = null;
    if (array_key_exists('ticket_allowed_emails', $args)) {
        $rawList = is_array($args['ticket_allowed_emails']) ? $args['ticket_allowed_emails'] : [$args['ticket_allowed_emails']];
        $cleanList = array_values(array_filter(array_map(fn($x) => trim((string)$x), $rawList)));
        $ticketEmails = $cleanList ? json_encode($cleanList, JSON_UNESCAPED_UNICODE) : null;
    }
    $cfJson = null;
    if (!empty($args['custom_fields']) && is_array($args['custom_fields']) && function_exists('mcp_crm_plus_merge_lead_custom_fields')) {
        $mergedCf = mcp_crm_plus_merge_lead_custom_fields($pdo, $args['custom_fields'], []);
        $cfJson = $mergedCf ? json_encode($mergedCf, JSON_UNESCAPED_UNICODE) : null;
    }

    // Same record the Clients register creates: id client-*, an accepted (won) stage, a registration note.
    $id = 'client-' . (int)round(microtime(true) * 1000);
    $won = mcp_won_lead_state($pdo);
    mcp_tx($pdo, function () use ($pdo, $user, $args, $id, $name, $won, $owner, $clientCategoryId, $companyClientId, $first, $last, $contactPerson, $ticketEmails, $cfJson) {
        $pdo->prepare(
            "INSERT INTO leads (id, name, company_id, tax_id, vat_id, website, contact_person, contact_first_name, contact_last_name, email, phone, street, city, postal_code, country, interest_note, status, client_type, division, client_category_id, price_level_id, company_client_id, contact_role, ticket_allowed_emails, custom_fields_json, source, owner, value, adjustment, rating, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ai_assistant', ?, 0, ?, 5, ?)"
        )->execute([
            $id, $name, $args['company_id'] ?? null, $args['tax_id'] ?? null, $args['vat_id'] ?? null, $args['website'] ?? null,
            $contactPerson, $first, $last, $args['email'] ?? null, $args['phone'] ?? null,
            $args['street'] ?? null, $args['city'] ?? null, $args['postal_code'] ?? null, $args['country'] ?? 'Slovakia',
            $args['notes'] ?? null, $won, mcp_enum($args, 'client_type', ['business', 'person', 'partner'], 'business'),
            !empty($args['division']) ? trim((string)$args['division']) : null, $clientCategoryId,
            !empty($args['price_level_id']) ? trim((string)$args['price_level_id']) : null, $companyClientId,
            !empty($args['contact_role']) ? trim((string)$args['contact_role']) : null, $ticketEmails, $cfJson,
            $owner, (float)($args['adjustment'] ?? 0), date('Y-m-d'),
        ]);
        if ($first === null && $last === null) {
            ccrm_set_contact_parts_from_person($pdo, $id);
        }
        $pdo->prepare(
            "INSERT INTO timeline_events (id, lead_id, type, timestamp, title, content, author)
             VALUES (?, ?, 'note', ?, 'Client Registered', 'Client profile registered via MCP.', ?)"
        )->execute([mcp_new_id('ev_'), $id, mcp_now_local(), $user['name']]);
    });
    mcp_audit($pdo, $user, 'client_create', "Created client '$name' (IČO: " . ($args['company_id'] ?? '') . ", ID: $id)");
    return ['success' => true, 'id' => $id, 'name' => $name, 'company_id' => $args['company_id'] ?? null];
}

// ---------------------------------------------------------------------------
// Invoices  (invoiceFinanceBridge.ts, PriceOffersView.calculatedTotals)
// ---------------------------------------------------------------------------

/** The company's default VAT rate (Settings → Billing); nothing else from that setting is read. */
function mcp_default_vat_rate(\PDO $pdo): float {
    return ccrm_default_vat_rate($pdo);
}

/** Is an invoice's linked ledger movement settled (money recorded against it)? */
function mcp_movement_settled(array $rec): bool {
    return $rec['status'] === 'paid' || $rec['status'] === 'partially_paid' || (float)$rec['amountReal'] > 0;
}

function mcp_do_create_invoice(\PDO $pdo, array $user, array $args): array {
    $clientId = mcp_require_string($args, 'client_id');
    $title = mcp_require_string($args, 'title');
    $issuedAt = mcp_optional_date($args, 'issued_at') ?? mcp_today();
    $dueDate = mcp_optional_date($args, 'due_date') ?? mcp_iso_shift($issuedAt, 14);
    if ($dueDate < $issuedAt) throw new \InvalidArgumentException("'due_date' cannot be before 'issued_at'.");
    $currency = strtoupper(trim((string)($args['currency'] ?? mcp_currency($pdo))));
    if (!preg_match('/^[A-Z]{3}$/', $currency)) throw new \InvalidArgumentException("'currency' must be a 3-letter code.");
    $items = $args['items'] ?? null;
    if (!is_array($items) || !$items) throw new \InvalidArgumentException('Invoice must contain at least one line item.');
    if (count($items) > 200) throw new \InvalidArgumentException('An invoice can hold at most 200 line items.');

    $cl = $pdo->prepare("SELECT name, email, phone, street, city, postal_code, country, company_id, tax_id, vat_id FROM leads WHERE id = ?");
    $cl->execute([$clientId]);
    $client = $cl->fetch(\PDO::FETCH_ASSOC);
    if (!$client) throw new \InvalidArgumentException("Client not found: {$clientId}");

    // Line maths exactly as the Invoicing screen does: a line's total is net of discount, VAT is added per line.
    $defaultVat = mcp_default_vat_rate($pdo);
    $lines = []; $subtotal = 0.0; $vatTotal = 0.0;
    foreach ($items as $i => $item) {
        if (!is_array($item)) throw new \InvalidArgumentException('Each item must be an object.');
        $n = $i + 1;
        $name = trim((string)($item['title'] ?? $item['name'] ?? ''));
        if ($name === '') throw new \InvalidArgumentException("Item {$n}: 'title' is required.");
        $qty = mcp_number(['v' => $item['quantity'] ?? 1], 'v', true, 0.0001, 1000000);
        $price = mcp_number(['v' => $item['unit_price'] ?? null], 'v', true, 0, 100000000);
        $vat = mcp_number(['v' => $item['vat_rate'] ?? $defaultVat], 'v', true, 0, 100);
        $disc = mcp_number(['v' => $item['discount_pct'] ?? 0], 'v', true, 0, 100);
        $net = round($qty * $price * (1 - $disc / 100), 2);
        $lines[] = [
            'name' => $name,
            'description' => isset($item['description']) && trim((string)$item['description']) !== '' ? trim((string)$item['description']) : null,
            'unit' => isset($item['unit']) && trim((string)$item['unit']) !== '' ? mb_substr(trim((string)$item['unit']), 0, 20) : 'ks',
            'sku' => isset($item['sku']) && trim((string)$item['sku']) !== '' ? mb_substr(trim((string)$item['sku']), 0, 100) : null,
            'warehouse_item_id' => !empty($item['warehouse_item_id']) ? (string)$item['warehouse_item_id'] : null,
            'qty' => $qty, 'price' => $price, 'vat' => $vat, 'disc' => $disc, 'net' => $net,
        ];
        $subtotal += $net;
        $vatTotal += $net * ($vat / 100);
    }
    $subtotal = round($subtotal, 2); $vatTotal = round($vatTotal, 2); $total = round($subtotal + $vatTotal, 2);
    $projectId = !empty($args['project_id']) ? trim((string)$args['project_id']) : null;
    if ($projectId !== null) mcp_row_exists($pdo, 'projects', $projectId, 'Project');
    $notes = isset($args['notes']) && trim((string)$args['notes']) !== '' ? trim((string)$args['notes']) : null;

    $year = (int)substr($issuedAt, 0, 4);
    $invId = 'inv_' . bin2hex(random_bytes(8));

    $result = mcp_with_lock($pdo, 'ccrm_invoice_number', function () use ($pdo, $user, $args, $clientId, $client, $title, $notes, $projectId, $issuedAt, $dueDate, $currency, $lines, $subtotal, $vatTotal, $total, $year, $invId) {
        if (!empty($args['document_number'])) {
            $docNum = trim((string)$args['document_number']);
            $dup = $pdo->prepare("SELECT 1 FROM invoices_offers WHERE document_number = ? LIMIT 1");
            $dup->execute([$docNum]);
            if ($dup->fetchColumn()) throw new \InvalidArgumentException("Document number {$docNum} is already used.");
        } else {
            $docNum = mcp_next_document_number($pdo, 'invoices_offers', 'document_number', 'FA', $year, 3);
        }
        $clientName = $client['name'] ?: ('Client ' . $clientId);

        mcp_tx($pdo, function () use ($pdo, $user, $clientId, $client, $clientName, $title, $notes, $projectId, $docNum, $issuedAt, $dueDate, $currency, $lines, $subtotal, $vatTotal, $total, $invId) {
            $pdo->prepare(
                "INSERT INTO invoices_offers (id, document_number, type, mode, lead_id, client_id, client_name, client_email, client_phone, client_street, client_city, client_postal_code, client_country, client_ico, client_dic, client_icdph, title, subject, closing_note, subtotal, vat_amount, total_price, currency, status, status_changed_at, issued_at, due_date, created_by)
                 VALUES (?, ?, 'invoice', 'default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)"
            )->execute([
                $invId, $docNum, $clientId, $clientId, $clientName, $client['email'], $client['phone'], $client['street'], $client['city'],
                $client['postal_code'], $client['country'] ?: 'Slovakia', $client['company_id'], $client['tax_id'], $client['vat_id'],
                $title, $title, $notes, $subtotal, $vatTotal, $total, $currency, mcp_today(), $issuedAt, $dueDate, $user['name'],
            ]);
            $ins = $pdo->prepare(
                // rv-exempt: the invoice above is new, so are its lines
                "INSERT INTO invoice_offer_items (id, invoice_offer_id, warehouse_item_id, sku, name, description, quantity, unit, unit_price, vat_rate, discount_pct, total_price)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            );
            foreach ($lines as $l) $ins->execute([mcp_new_id('it_'), $invId, $l['warehouse_item_id'], $l['sku'], $l['name'], $l['description'], $l['qty'], $l['unit'], $l['price'], $l['vat'], $l['disc'], $l['net']]);

            // The linked ledger movement the app derives from every live invoice: pending, nothing received.
            // Skipped when the same invoice number was already entered by hand (double-entry guard).
            $hand = $pdo->prepare("SELECT 1 FROM financial_records WHERE type = 'income' AND id NOT LIKE 'fr-inv-%' AND LOWER(TRIM(invoice_number)) = LOWER(TRIM(?)) LIMIT 1");
            $hand->execute([$docNum]);
            if (!$hand->fetchColumn()) {
                $pdo->prepare(
                    "INSERT INTO financial_records (id, type, subtype, title, description, amount_planned, amount_real, currency, status, issue_date, due_date, project_id, client_id, invoice_number, tax_rate, payment_method, created_by)
                     VALUES (?, 'income', 'invoice', ?, ?, ?, 0, ?, 'pending', ?, ?, ?, ?, ?, ?, 'bank_transfer', ?)"
                )->execute([
                    'fr-inv-' . $invId, $docNum . ' — ' . $clientName, $title, $total, $currency, $issuedAt, $dueDate, $projectId, $clientId, $docNum,
                    $subtotal > 0 ? round($vatTotal / $subtotal * 100) : ccrm_default_vat_rate($pdo), $user['name'],
                ]);
            }
        });
        return ['docNum' => $docNum, 'clientName' => $clientName];
    });

    mcp_audit($pdo, $user, 'invoice_create', "Issued draft invoice {$result['docNum']} for {$total} {$currency} to {$result['clientName']}");
    return [
        'success' => true, 'id' => $invId, 'document_number' => $result['docNum'], 'status' => 'draft', 'client_name' => $result['clientName'],
        'subtotal' => $subtotal, 'vat_amount' => $vatTotal, 'total_price' => $total, 'currency' => $currency,
        'note' => 'Created as a draft. Sending, approving and settling money are done in the app.',
    ];
}

function mcp_do_update_invoice_status(\PDO $pdo, array $user, array $args): array {
    $id = mcp_require_string($args, 'id');
    $stmt = $pdo->prepare("SELECT id, document_number, type, status FROM invoices_offers WHERE id = ?");
    $stmt->execute([$id]);
    $doc = $stmt->fetch(\PDO::FETCH_ASSOC);
    if (!$doc) throw new \Exception("Invoice not found with ID: {$id}");

    if ($doc['type'] === 'price_offer') {
        // A price offer's statuses are configurable, so they are judged by group:
        // MCP may move an offer between draft, open (sent) and cancelled statuses.
        // Won and lost are verdicts, and are left to the app.
        $status = isset($args['status']) ? trim((string)$args['status']) : '';
        if ($status === '') throw new \InvalidArgumentException("'status' is required.");
        $group = ccrm_offer_status_group($status, $pdo);
        if ($group === null) {
            $keys = array_column(ccrm_offer_status_defs($pdo), 'key');
            throw new \InvalidArgumentException("Unknown offer status '{$status}'. Valid: " . implode(', ', $keys) . '.');
        }
        if (!in_array($group, ['draft', 'open', 'cancelled'], true)) {
            throw new \InvalidArgumentException("Status '{$status}' can only be set in the app: accepting or rejecting an offer is a verdict. MCP may set an offer to a draft, sent or cancelled status.");
        }
        if ($doc['status'] === $status) return ['success' => true, 'id' => $id, 'status' => $status, 'message' => 'No change.'];
        if (ccrm_offer_status_group((string)$doc['status'], $pdo) === 'cancelled' || $doc['status'] === 'invoiced') {
            throw new \InvalidArgumentException("A {$doc['status']} document cannot be changed through MCP.");
        }
    } else {
        if (!mcp_can_edit('financial')) {
            throw new \Exception("Updating invoice or proforma status requires 'financial' edit permission.");
        }
        // Proformas and invoices have a configurable list of their own (Price offers → Settings →
        // Invoice statuses), judged by group exactly like an offer's: approving, invoicing and
        // settling money change the books, so MCP may only move a document between draft, open
        // (sent) and cancelled statuses.
        $status = isset($args['status']) ? trim((string)$args['status']) : '';
        if ($status === '') throw new \InvalidArgumentException("'status' is required.");
        $group = ccrm_invoice_status_group($status, $pdo);
        if ($group === null) {
            $keys = array_column(ccrm_invoice_status_defs($pdo), 'key');
            throw new \InvalidArgumentException("Unknown invoice status '{$status}'. Valid: " . implode(', ', $keys) . '.');
        }
        if (!in_array($group, ['draft', 'open', 'cancelled'], true)) {
            throw new \InvalidArgumentException("Status '{$status}' can only be set in the app: approving, invoicing and settling money change the books. MCP may set a document to a draft, sent or cancelled status. To record a payment of an invoice use settle_financial_movement with invoice_id.");
        }
        if ($doc['status'] === $status) return ['success' => true, 'id' => $id, 'status' => $status, 'message' => 'No change.'];
        if (ccrm_invoice_status_group((string)$doc['status'], $pdo) === 'cancelled' || $doc['status'] === 'invoiced') {
            throw new \InvalidArgumentException("A {$doc['status']} document cannot be changed through MCP.");
        }
    }

    mcp_tx($pdo, function () use ($pdo, $doc, $status, $group, $id) {
        $pdo->prepare("UPDATE invoices_offers SET status = ?, status_changed_at = ? WHERE id = ?")->execute([$status, mcp_today(), $id]);
        ccrm_bump_version($pdo, 'invoices_offers', $id);
        // A cancelled invoice is no longer expected income. Money already recorded against it stays (the app's rule).
        if ($group === 'cancelled' && $doc['type'] === 'invoice') {
            $pdo->prepare(
                "UPDATE financial_records SET status = 'cancelled'
                 WHERE id = ? AND status NOT IN ('paid', 'partially_paid') AND amount_real = 0"
            )->execute(['fr-inv-' . $id]);
            ccrm_bump_version($pdo, 'financial_records', 'fr-inv-' . $id);
        }
    });
    mcp_audit($pdo, $user, 'invoice_status_update', "Updated document $id ({$doc['document_number']}) to '$status'");
    return ['success' => true, 'id' => $id, 'status' => $status];
}

function mcp_do_record_expense(\PDO $pdo, array $user, array $args): array {
    $title = mcp_require_string($args, 'title');
    $amount = mcp_number($args, 'amount', true, 0.01, 1000000000);
    $currency = strtoupper(trim((string)($args['currency'] ?? mcp_currency($pdo))));
    if (!preg_match('/^[A-Z]{3}$/', $currency)) throw new \InvalidArgumentException("'currency' must be a 3-letter code.");
    $issue = mcp_require_date($args, 'issue_date');
    $due = mcp_optional_date($args, 'due_date') ?? $issue;
    if (isset($args['status']) && $args['status'] === 'paid') {
        throw new \InvalidArgumentException("MCP records expenses as 'planned' or 'pending'; mark them paid in the app so the payment date and amount are confirmed.");
    }
    $status = mcp_enum($args, 'status', ['planned', 'pending'], 'planned');
    $catId = !empty($args['category_id']) ? (string)$args['category_id'] : null;
    if ($catId !== null) {
        $c = $pdo->prepare("SELECT type FROM financial_categories WHERE id = ?");
        $c->execute([$catId]);
        $type = $c->fetchColumn();
        if ($type === false) throw new \InvalidArgumentException("Category not found: {$catId}");
        if ($type !== 'expense') throw new \InvalidArgumentException("Category {$catId} is an income category.");
    }
    $projId = !empty($args['project_id']) ? (string)$args['project_id'] : null;
    $clientId = !empty($args['client_id']) ? (string)$args['client_id'] : null;
    if ($projId !== null) mcp_row_exists($pdo, 'projects', $projId, 'Project');
    if ($clientId !== null) mcp_row_exists($pdo, 'leads', $clientId, 'Client/lead');
    $desc = isset($args['description']) && trim((string)$args['description']) !== '' ? trim((string)$args['description']) : null;
    $taxRate = mcp_number($args, 'tax_rate', false, 0, 100) ?? ccrm_default_vat_rate($pdo);
    $payMethod = isset($args['payment_method']) && trim((string)$args['payment_method']) !== '' ? trim((string)$args['payment_method']) : 'bank_transfer';
    $invNum = isset($args['invoice_number']) && trim((string)$args['invoice_number']) !== '' ? trim((string)$args['invoice_number']) : null;

    $id = 'fin_' . bin2hex(random_bytes(8));
    $pdo->prepare(
        "INSERT INTO financial_records (id, type, subtype, title, description, category_id, amount_planned, amount_real, currency, status, issue_date, due_date, paid_date, payment_method, project_id, client_id, invoice_number, tax_rate, created_by)
         VALUES (?, 'expense', 'expense', ?, ?, ?, ?, 0, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)"
    )->execute([$id, $title, $desc, $catId, $amount, $currency, $status, $issue, $due, $payMethod, $projId, $clientId, $invNum, $taxRate, $user['name']]);
    mcp_audit($pdo, $user, 'expense_record', "Recorded {$status} expense '{$title}' for {$amount} {$currency}");
    return ['success' => true, 'id' => $id, 'title' => $title, 'amount' => $amount, 'status' => $status];
}

// ---------------------------------------------------------------------------
// Stock  (WarehouseView purchase / sale handlers, warehousePricing.ts)
// ---------------------------------------------------------------------------

function mcp_do_adjust_stock(\PDO $pdo, array $user, array $args): array {
    $itemId = mcp_require_string($args, 'item_id');
    $change = mcp_number($args, 'quantity_change', true, -1000000000, 1000000000);
    if ($change == 0.0) throw new \InvalidArgumentException("'quantity_change' cannot be zero.");
    $reason = mcp_require_string($args, 'reason');
    $notes = trim((string)($args['notes'] ?? ''));

    $it = $pdo->prepare("SELECT id, name, avg_purchase_price, default_sell_price, default_location FROM warehouse_items WHERE id = ?");
    $it->execute([$itemId]);
    $item = $it->fetch(\PDO::FETCH_ASSOC);
    if (!$item) throw new \InvalidArgumentException("Warehouse item not found: {$itemId}");

    $whId = !empty($args['warehouse_id']) ? (string)$args['warehouse_id'] : null;
    if ($whId === null) {
        $whId = $pdo->query("SELECT id FROM warehouses WHERE is_default = 1 LIMIT 1")->fetchColumn() ?: $pdo->query("SELECT id FROM warehouses LIMIT 1")->fetchColumn();
        if (!$whId) throw new \Exception('No warehouse exists to record the movement against.');
    } else {
        mcp_row_exists($pdo, 'warehouses', $whId, 'Warehouse');
    }

    $r = strtolower($reason);
    $type = in_array($r, ['receipt', 'purchase', 'inward'], true) ? 'inward' : (in_array($r, ['sale', 'issue', 'outward'], true) ? 'outward' : 'adjustment');
    if ($type === 'inward' && $change <= 0) throw new \InvalidArgumentException('A receipt needs a positive quantity_change.');
    if ($type === 'outward' && $change >= 0) throw new \InvalidArgumentException('A sale needs a negative quantity_change.');
    $unitPurchase = mcp_number($args, 'unit_purchase_price', false, 0);
    $unitSell = mcp_number($args, 'unit_sell_price', false, 0);
    $qty = abs($change);
    $prefix = $type === 'inward' ? 'PRI' : ($type === 'outward' ? 'VYD' : 'INV');

    $result = mcp_with_lock($pdo, 'ccrm_warehouse_number', function () use ($pdo, $user, $item, $itemId, $whId, $change, $qty, $type, $prefix, $reason, $notes, $unitPurchase, $unitSell) {
        return mcp_tx($pdo, function () use ($pdo, $user, $item, $itemId, $whId, $change, $qty, $type, $prefix, $reason, $notes, $unitPurchase, $unitSell) {
            $stk = $pdo->prepare("SELECT quantity, reserved_quantity FROM warehouse_stock WHERE warehouse_id = ? AND item_id = ? FOR UPDATE");
            $stk->execute([$whId, $itemId]);
            $row = $stk->fetch(\PDO::FETCH_ASSOC) ?: ['quantity' => 0, 'reserved_quantity' => 0];
            $onHand = (float)$row['quantity'];
            if ($change < 0) {
                $available = $type === 'outward' ? $onHand - (float)$row['reserved_quantity'] : $onHand;
                if ($qty > $available + 1e-9) {
                    throw new \Exception("Insufficient stock for '{$item['name']}': " . ($type === 'outward' ? 'available' : 'on hand') . " {$available}, requested {$qty}.");
                }
            }

            $totalOnHandAll = (float)$pdo->query("SELECT COALESCE(SUM(quantity), 0) FROM warehouse_stock WHERE item_id = " . $pdo->quote($itemId))->fetchColumn();
            $avg = (float)$item['avg_purchase_price'];
            $costValue = 0.0; $sellValue = 0.0; $unitCost = $avg; $unitSellUsed = (float)$item['default_sell_price'];

            if ($type === 'inward') {
                if ($unitPurchase !== null) {
                    // nextWeightedAveragePrice: weigh the new lot against the item's stock in every warehouse.
                    $newTotal = $totalOnHandAll + $qty;
                    $newAvg = $newTotal > 0 ? ($totalOnHandAll * $avg + $qty * $unitPurchase) / $newTotal : $unitPurchase;
                    $pdo->prepare("UPDATE warehouse_items SET avg_purchase_price = ?, last_purchase_price = ? WHERE id = ?")->execute([round($newAvg, 2), $unitPurchase, $itemId]);
                    $unitCost = $unitPurchase;
                    $costValue = $qty * $unitPurchase;
                } else {
                    $unitCost = 0.0;
                }
            } elseif ($type === 'outward') {
                $unitSellUsed = $unitSell ?? (float)$item['default_sell_price'];
                $costValue = $qty * $avg;
                $sellValue = $qty * $unitSellUsed;
            } else {
                $costValue = $qty * $avg;
            }

            $pdo->prepare(
                "INSERT INTO warehouse_stock (warehouse_id, item_id, quantity, location) VALUES (?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE quantity = quantity + VALUES(quantity)"
            )->execute([$whId, $itemId, $change, $item['default_location']]);

            $docNum = mcp_next_document_number($pdo, 'warehouse_movements', 'document_number', $prefix, (int)date('Y'), 4);
            $movId = 'mov-' . bin2hex(random_bytes(6));
            // issued_at is app-local wall time (the app writes nowLocalDateTime()), not MySQL NOW() (UTC on a server).
            $pdo->prepare(
                "INSERT INTO warehouse_movements (id, document_number, type, status, warehouse_id, total_cost_value, total_sell_value, total_profit_value, created_by, note, issued_at)
                 VALUES (?, ?, ?, 'confirmed', ?, ?, ?, ?, ?, ?, ?)"
            )->execute([$movId, $docNum, $type, $whId, round($costValue, 2), round($sellValue, 2), $type === 'outward' ? round($sellValue - $costValue, 2) : 0, $user['email'], trim("Reason: {$reason}. {$notes}"), mcp_now_local()]);
            // rv-exempt: the movement above is new, so are its lines
            $pdo->prepare(
                "INSERT INTO warehouse_movement_items (id, movement_id, item_id, quantity, unit_purchase_price, unit_sell_price, total_price, note)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
            )->execute([mcp_new_id('mvi-'), $movId, $itemId, $qty, $unitCost, $unitSellUsed, round($type === 'outward' ? $sellValue : $costValue, 2), $reason]);

            return ['docNum' => $docNum, 'type' => $type, 'newQty' => $onHand + $change];
        });
    });

    mcp_audit($pdo, $user, 'stock_adjust', "Adjusted stock for item $itemId by $change ({$reason}) as {$result['type']} {$result['docNum']}");
    return [
        'success' => true, 'item_id' => $itemId, 'warehouse_id' => $whId, 'quantity_change' => $change,
        'new_quantity' => $result['newQty'], 'movement_type' => $result['type'], 'document_number' => $result['docNum'],
        'note' => $result['type'] === 'inward' && $unitPurchase === null ? 'No unit_purchase_price given: stock was added but the average purchase price was not updated.' : null,
    ];
}

// ---------------------------------------------------------------------------
// Payroll  (sync.php employee salaries + auto-expense linkage)
// ---------------------------------------------------------------------------

/**
 * Normalize raw salary component items (from DB items_json or MCP args) into canonical
 * [{categoryId, categoryName, salary, paid}] entries.
 */
function mcp_normalize_salary_items(array $rawItems): array {
    $out = [];
    foreach ($rawItems as $idx => $it) {
        if (!is_array($it)) continue;
        $catId = trim((string)($it['categoryId'] ?? ($it['category_id'] ?? '')));
        $catName = trim((string)($it['categoryName'] ?? ($it['category_name'] ?? '')));
        if ($catId === '') $catId = ($idx === 0 ? 'base' : ('item-' . ($idx + 1)));
        if ($catName === '') $catName = ($catId === 'base' ? 'Base salary' : $catId);
        $salRaw = $it['salary'] ?? ($it['amount'] ?? 0);
        $paidRaw = $it['paid'] ?? ($it['paidAmount'] ?? 0);
        $sal = round(max(0.0, (float)$salRaw), 2);
        $paid = round(max(0.0, (float)$paidRaw), 2);
        $out[] = [
            'categoryId' => $catId,
            'categoryName' => $catName,
            'salary' => $sal,
            'paid' => $paid,
        ];
    }
    return $out;
}

/**
 * Allocate a new total_paid across existing multi-component salary items without
 * discarding any component. When total_paid covers all component salaries, each
 * component is marked paid in full (paid = salary). For partial payments, existing
 * paid amounts are topped up in order (or re-allocated sequentially if total_paid decreased).
 */
function mcp_allocate_paid_across_items(array $items, float $targetPaid): array {
    $count = count($items);
    if ($count === 0) return $items;
    $targetPaid = round(max(0.0, $targetPaid), 2);

    if ($count === 1) {
        $items[0]['paid'] = $targetPaid;
        return $items;
    }

    $sumSalary = 0.0;
    $sumCurrentPaid = 0.0;
    foreach ($items as $it) {
        $sumSalary += (float)$it['salary'];
        $sumCurrentPaid += (float)$it['paid'];
    }
    $sumSalary = round($sumSalary, 2);
    $sumCurrentPaid = round($sumCurrentPaid, 2);

    if ($targetPaid <= 0.0) {
        foreach ($items as &$it) $it['paid'] = 0.0;
        unset($it);
        return $items;
    }

    if ($targetPaid >= $sumSalary) {
        foreach ($items as &$it) $it['paid'] = round((float)$it['salary'], 2);
        unset($it);
        return $items;
    }

    if ($targetPaid >= $sumCurrentPaid) {
        $remaining = round($targetPaid - $sumCurrentPaid, 2);
        foreach ($items as &$it) {
            if ($remaining <= 0.0) break;
            $gap = round(max(0.0, (float)$it['salary'] - (float)$it['paid']), 2);
            if ($gap <= 0.0) continue;
            $add = min($gap, $remaining);
            $it['paid'] = round((float)$it['paid'] + $add, 2);
            $remaining = round($remaining - $add, 2);
        }
        unset($it);
        return $items;
    }

    // total_paid decreased: allocate sequentially from 0 up to targetPaid
    $remaining = $targetPaid;
    foreach ($items as &$it) {
        $take = min(round((float)$it['salary'], 2), $remaining);
        $it['paid'] = round($take, 2);
        $remaining = round(max(0.0, $remaining - $take), 2);
    }
    unset($it);
    return $items;
}

function mcp_do_record_salary_payout(\PDO $pdo, array $user, array $args): array {
    $empId = mcp_require_string($args, 'employee_id');
    $periodKey = mcp_require_string($args, 'period_key');
    if (!preg_match('/^(\d{4})-(0[1-9]|1[0-2])$/', $periodKey, $m)) {
        throw new \InvalidArgumentException("'period_key' must be a month in YYYY-MM format (weekly payroll is managed in the app).");
    }
    $year = (int)$m[1]; $month = (int)$m[2];
    $payDate = mcp_optional_date($args, 'payment_date');
    $dueDate = mcp_optional_date($args, 'due_date');
    $method = trim((string)($args['payment_method'] ?? 'bank_transfer')) ?: 'bank_transfer';

    $e = $pdo->prepare("SELECT id, name, auto_expense, expense_category_id, salary_due_day FROM employees WHERE id = ?");
    $e->execute([$empId]);
    $emp = $e->fetch(\PDO::FETCH_ASSOC);
    if (!$emp) throw new \InvalidArgumentException("Employee not found: {$empId}");
    $defaults = mcp_employee_defaults($pdo);

    $ex = $pdo->prepare("SELECT * FROM employee_salaries WHERE employee_id = ? AND period_key = ?");
    $ex->execute([$empId, $periodKey]);
    $existing = $ex->fetch(\PDO::FETCH_ASSOC);

    // A closed month (first paid in full, not reopened by an admin) is not changed from here
    $hasClosedAt = ccrm_column_exists($pdo, 'employee_salaries', 'closed_at');
    $existingItems = [];
    if ($existing) {
        $isClosed = $hasClosedAt ? !empty($existing['closed_at']) : $existing['status'] === 'paid';
        if ($isClosed) {
            throw new \InvalidArgumentException("The {$periodKey} payout for this employee is already paid and the month is closed; correct it in the app.");
        }
        $decoded = json_decode((string)$existing['items_json'], true);
        if (is_array($decoded)) {
            $existingItems = mcp_normalize_salary_items($decoded);
        }
    }

    $hasExplicitItems = array_key_exists('items', $args) && is_array($args['items']) && count($args['items']) > 0;
    $hasExplicitTotalSalary = array_key_exists('total_salary', $args) && $args['total_salary'] !== null && $args['total_salary'] !== '';
    $hasExplicitTotalPaid = array_key_exists('total_paid', $args) && $args['total_paid'] !== null && $args['total_paid'] !== '';

    if ($hasExplicitItems) {
        $finalItems = mcp_normalize_salary_items($args['items']);
        if (count($finalItems) === 0) {
            throw new \InvalidArgumentException("'items' must contain at least one valid salary component.");
        }
        $itemsSalarySum = round(array_sum(array_column($finalItems, 'salary')), 2);
        $itemsPaidSum = round(array_sum(array_column($finalItems, 'paid')), 2);
        $totalSalary = $hasExplicitTotalSalary
            ? mcp_number($args, 'total_salary', true, 0, 100000000)
            : $itemsSalarySum;
        $totalPaid = $hasExplicitTotalPaid
            ? mcp_number($args, 'total_paid', false, 0, 100000000)
            : $itemsPaidSum;
        if ($hasExplicitTotalPaid && abs($totalPaid - $itemsPaidSum) > 0.009) {
            $finalItems = mcp_allocate_paid_across_items($finalItems, $totalPaid);
        }
    } elseif (count($existingItems) > 0) {
        $existingSalarySum = round(array_sum(array_column($existingItems, 'salary')), 2);
        $totalSalary = $hasExplicitTotalSalary
            ? mcp_number($args, 'total_salary', true, 0, 100000000)
            : (isset($existing['total_salary']) ? (float)$existing['total_salary'] : $existingSalarySum);
        $totalPaid = $hasExplicitTotalPaid
            ? mcp_number($args, 'total_paid', false, 0, 100000000)
            : (isset($existing['total_paid']) ? (float)$existing['total_paid'] : 0.0);

        $finalItems = $existingItems;
        if (count($finalItems) === 1) {
            $finalItems[0]['salary'] = round($totalSalary, 2);
            $finalItems[0]['paid'] = round($totalPaid, 2);
        } else {
            // Preserve all existing components; allocate the updated paid amount across them.
            $finalItems = mcp_allocate_paid_across_items($finalItems, $totalPaid);
            if (!$hasExplicitTotalSalary) {
                $totalSalary = $existingSalarySum;
            }
        }
    } else {
        if (!$hasExplicitTotalSalary) {
            throw new \InvalidArgumentException("Missing required field: total_salary (or pass 'items').");
        }
        $totalSalary = mcp_number($args, 'total_salary', true, 0, 100000000);
        $totalPaid = $hasExplicitTotalPaid ? mcp_number($args, 'total_paid', false, 0, 100000000) : 0.0;
        $finalItems = [[
            'categoryId' => 'base',
            'categoryName' => 'Base salary',
            'salary' => round($totalSalary, 2),
            'paid' => round($totalPaid, 2),
        ]];
    }

    $salId = $existing['id'] ?? ('sal-' . $empId . '-' . $periodKey);
    // Paid against Cena práce once the payslip is in, otherwise the gross.
    $laborCost = array_key_exists('labor_cost', $args)
        ? ($args['labor_cost'] === null || $args['labor_cost'] === '' ? null : mcp_number($args, 'labor_cost', true, 0, 100000000))
        : ($existing['labor_cost'] ?? null);
    $netPay = array_key_exists('net_pay', $args)
        ? ($args['net_pay'] === null || $args['net_pay'] === '' ? null : mcp_number($args, 'net_pay', true, 0, 100000000))
        : ($existing['net_pay'] ?? null);
    $due = ccrm_salary_due(['labor_cost' => $laborCost, 'total_salary' => $totalSalary]);
    $status = ccrm_salary_status($due, $totalPaid);
    // The month closes the first time it becomes paid in full
    $closedAt = ($hasClosedAt && $status === 'paid' && ($existing['status'] ?? null) !== 'paid') ? date('Y-m-d H:i:s') : null;

    if (!$dueDate) {
        if (!empty($existing['due_date'])) {
            $dueDate = (string)$existing['due_date'];
        } else {
            $dueDay = (int)($emp['salary_due_day'] ?: $defaults['dueDay']);
            if ($dueDay < 1 || $dueDay > 31) $dueDay = 15;
            $dueDate = gmdate('Y-m-d', gmmktime(0, 0, 0, $month + 1, min($dueDay, 28), $year));
        }
    }
    if ($totalPaid > 0 && !$payDate) $payDate = mcp_today();
    if ($totalPaid <= 0) $payDate = null;

    $note = array_key_exists('note', $args) ? ($args['note'] ?? null) : ($existing['note'] ?? null);
    $autoExpense = $emp['auto_expense'] !== null ? ((int)$emp['auto_expense'] === 1) : $defaults['autoExpense'];
    $finId = $existing['financial_record_id'] ?? null;

    mcp_tx($pdo, function () use ($pdo, $user, $emp, $empId, $periodKey, $year, $month, $totalSalary, $totalPaid, $laborCost, $netPay, $due, $status, $closedAt, $dueDate, $payDate, $method, $note, $salId, $finalItems, $autoExpense, $defaults, &$finId) {
        if ($autoExpense && ($due > 0 || $totalPaid > 0)) {
            $catId = $emp['expense_category_id'] ?: $defaults['expenseCategoryId'];
            $finId = $finId ?: ('fr-sal-' . $salId);
            $frStatus = $status === 'pending' ? 'planned' : $status;
            // Like sync.php: amounts, status and dates follow the payroll month; title and category
            // are set when the expense is created only.
            $pdo->prepare(
                "INSERT INTO financial_records (id, type, subtype, title, description, category_id, amount_planned, amount_real, currency, status, issue_date, due_date, paid_date, payment_method, created_by)
                 VALUES (?, 'expense', 'salary', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    amount_planned = VALUES(amount_planned), amount_real = VALUES(amount_real), status = VALUES(status),
                    due_date = VALUES(due_date), paid_date = VALUES(paid_date), payment_method = VALUES(payment_method)"
            )->execute([
                $finId, "Salary: {$emp['name']} ({$periodKey})", "Monthly payroll salary payout for {$emp['name']}", $catId,
                $due, $totalPaid, mcp_currency($pdo), $frStatus, sprintf('%04d-%02d-01', $year, $month), $dueDate,
                $totalPaid > 0 ? $payDate : null, $method, $user['email'],
            ]);
            ccrm_bump_version($pdo, 'financial_records', $finId);
        } else {
            $finId = null;
        }
        $items = json_encode($finalItems, JSON_UNESCAPED_UNICODE);
        $pdo->prepare(
            "INSERT INTO employee_salaries (id, employee_id, period_type, period_key, year, period_number, items_json, total_salary, total_paid, labor_cost, net_pay, status, due_date, payment_date, payment_method, financial_record_id, note)
             VALUES (?, ?, 'monthly', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE items_json = VALUES(items_json), total_salary = VALUES(total_salary), total_paid = VALUES(total_paid),
                labor_cost = VALUES(labor_cost), net_pay = VALUES(net_pay), status = VALUES(status), due_date = VALUES(due_date), payment_date = VALUES(payment_date), payment_method = VALUES(payment_method),
                financial_record_id = VALUES(financial_record_id), note = VALUES(note)"
        )->execute([$salId, $empId, $periodKey, $year, $month, $items, $totalSalary, $totalPaid, $laborCost, $netPay, $status, $dueDate, $payDate, $method, $finId, $note]);
        ccrm_bump_version($pdo, 'employee_salaries', $salId);
        if ($closedAt !== null) {
            $pdo->prepare("UPDATE employee_salaries SET closed_at = ?, closed_by = ? WHERE id = ? AND closed_at IS NULL")
                ->execute([$closedAt, $user['email'] ?? null, $salId]);
            ccrm_bump_version($pdo, 'employee_salaries', $salId);
        }
    });

    mcp_audit($pdo, $user, 'record_salary_payout', "Recorded salary payout {$salId} for employee {$empId} ({$periodKey}): {$totalPaid} of {$due} due (gross {$totalSalary})");
    return ['success' => true, 'id' => $salId, 'status' => $status, 'total_salary' => $totalSalary, 'labor_cost' => $laborCost, 'net_pay' => $netPay, 'amount_due' => $due, 'total_paid' => $totalPaid, 'items' => $finalItems, 'financial_record_id' => $finId, 'due_date' => $dueDate];
}

// ---------------------------------------------------------------------------
// Vacations
// ---------------------------------------------------------------------------

function mcp_working_days_between(\PDO $pdo, ?string $workCountry, string $start, string $end): int {
    require_once __DIR__ . '/holidays_lib.php';
    $country = ($workCountry === 'SK' || $workCountry === 'HU') ? $workCountry : ccrm_holiday_company_country($pdo);
    $hols = [];
    for ($y = (int)substr($start, 0, 4); $y <= (int)substr($end, 0, 4); $y++) {
        foreach (ccrm_holidays_year($pdo, $country, $y, false)['days'] as $d) {
            $hols[$d['date']] = true;
        }
    }
    $count = 0;
    $cur = new \DateTimeImmutable($start, new \DateTimeZone('UTC'));
    $last = new \DateTimeImmutable($end, new \DateTimeZone('UTC'));
    while ($cur <= $last) {
        $iso = $cur->format('Y-m-d');
        if (ccrm_holiday_is_weekday($iso) && !isset($hols[$iso])) $count++;
        $cur = $cur->modify('+1 day');
    }
    return $count;
}

function mcp_do_record_vacation(\PDO $pdo, array $user, array $args): array {
    $empId = mcp_require_string($args, 'employee_id');
    $empStmt = $pdo->prepare("SELECT id, work_country FROM employees WHERE id = ? LIMIT 1");
    $empStmt->execute([$empId]);
    $empRow = $empStmt->fetch(\PDO::FETCH_ASSOC);
    if (!$empRow) throw new \InvalidArgumentException("Employee not found: {$empId}");
    $start = mcp_require_date($args, 'start_date');
    $end = mcp_require_date($args, 'end_date');
    if ($end < $start) throw new \InvalidArgumentException("'end_date' cannot be before 'start_date'.");
    $spanDays = (int)((strtotime($end) - strtotime($start)) / 86400) + 1;
    if (array_key_exists('days_count', $args) && $args['days_count'] !== null && $args['days_count'] !== '') {
        $days = mcp_number($args, 'days_count', true, 0.5, 366);
    } else {
        $days = (float)max(0, mcp_working_days_between($pdo, $empRow['work_country'] ?? null, $start, $end));
        if ($days < 0.5) throw new \InvalidArgumentException("No working days in range {$start}..{$end}; pass 'days_count' explicitly if intentional.");
    }
    if ($days > $spanDays) throw new \InvalidArgumentException("'days_count' ({$days}) is more than the {$spanDays} calendar days in the range.");

    $defaults = mcp_employee_defaults($pdo);
    $typeIds = array_column($defaults['vacationTypes'], 'id');
    $typeId = (string)($args['vacation_type_id'] ?? 'annual');
    if (!in_array($typeId, $typeIds, true)) throw new \InvalidArgumentException("Unknown vacation_type_id '{$typeId}'. Configured types: " . implode(', ', $typeIds) . '.');
    $status = mcp_enum($args, 'status', ['requested', 'pending', 'approved', 'rejected', 'taken'], 'pending');

    $ov = $pdo->prepare("SELECT id, start_date, end_date FROM employee_vacations WHERE employee_id = ? AND status <> 'rejected' AND start_date <= ? AND end_date >= ? LIMIT 1");
    $ov->execute([$empId, $end, $start]);
    if ($clash = $ov->fetch(\PDO::FETCH_ASSOC)) {
        throw new \InvalidArgumentException("Overlaps an existing leave {$clash['id']} ({$clash['start_date']} to {$clash['end_date']}).");
    }

    $id = 'vac-' . bin2hex(random_bytes(6));
    $pdo->prepare(
        "INSERT INTO employee_vacations (id, employee_id, vacation_type_id, start_date, end_date, days_count, status, note, approved_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )->execute([$id, $empId, $typeId, $start, $end, $days, $status, $args['note'] ?? null, in_array($status, ['approved', 'taken'], true) ? ($user['name'] ?: $user['email']) : null]);
    mcp_audit($pdo, $user, 'record_vacation', "Logged vacation {$id} for employee {$empId} ({$start} - {$end})");
    return ['id' => $id, 'success' => true, 'status' => $status, 'days_count' => $days];
}

// ---------------------------------------------------------------------------
// Finance summary  (same model as the overview table)
// ---------------------------------------------------------------------------

function mcp_financial_period_columns(\PDO $pdo, int $year, string $period): array {
    $p = strtolower(trim($period));
    if ($p === 'month') {
        $m = (int)date('n');
        $id = sprintf('%04d-%02d', $year, $m);
        return [['id' => $id, 'start' => $id . '-01', 'end' => $id . '-' . sprintf('%02d', mcp_dim($year, $m - 1))]];
    }
    if ($p === 'quarter') {
        $qStart = ((int)ceil((int)date('n') / 3) - 1) * 3 + 1;
        return array_slice(mcp_year_columns($year), $qStart - 1, 3);
    }
    if ($p === 'all') {
        $row = $pdo->query("SELECT MIN(YEAR(COALESCE(paid_date, due_date, issue_date))) AS min_y, MAX(YEAR(COALESCE(paid_date, due_date, issue_date))) AS max_y FROM financial_records")->fetch(\PDO::FETCH_ASSOC);
        $minY = max(2018, (int)($row['min_y'] ?: $year));
        $maxY = min((int)date('Y') + 2, max($year, (int)($row['max_y'] ?: $year)));
        $cols = [];
        for ($y = $minY; $y <= $maxY; $y++) {
            foreach (mcp_year_columns($y) as $c) $cols[] = $c;
        }
        return $cols;
    }
    return mcp_year_columns($year);
}

function mcp_financial_summary_connected(\PDO $pdo, int $year, string $period = 'year'): array {
    $period = in_array(strtolower($period), ['month', 'quarter', 'year', 'all'], true) ? strtolower($period) : 'year';
    $byId = mcp_fin_categories($pdo);
    $agg = mcp_fin_aggregate(mcp_fin_load($pdo, '1=1'), $byId, mcp_financial_period_columns($pdo, $year, $period), mcp_today());
    $t = ['income' => ['real' => 0.0, 'estimated' => 0.0], 'expense' => ['real' => 0.0, 'estimated' => 0.0]];
    foreach (['income', 'expense'] as $type) {
        foreach ($agg['totalsByType'][$type] as $c) { $t[$type]['real'] += $c['real']; $t[$type]['estimated'] += $c['estimated']; }
    }
    $out = [
        'mode' => 'connected', 'year' => $year, 'period' => $period, 'currency' => mcp_currency($pdo),
        'paid_revenue' => mcp_round2($t['income']['real']),
        'planned_revenue' => mcp_round2($t['income']['real'] + $t['income']['estimated']),
        'paid_expenses' => mcp_round2($t['expense']['real']),
        'planned_expenses' => mcp_round2($t['expense']['real'] + $t['expense']['estimated']),
        'net_profit' => mcp_round2($t['income']['real'] - $t['expense']['real']),
        'net_expected' => mcp_round2(($t['income']['real'] + $t['income']['estimated']) - ($t['expense']['real'] + $t['expense']['estimated'])),
        'basis' => 'cash basis: a movement counts in the year of its paid date, else due date, else issue date; cancelled movements count as nothing; recurring rules are expanded on the calendar.',
    ];
    if (mcp_can('invoices')) {
        // Open invoices: live invoice documents whose linked ledger movement is not fully paid.
        $stmt = $pdo->query(
            "SELECT COUNT(*) FROM invoices_offers io
             WHERE io.type = 'invoice' AND io.status NOT IN ('cancelled', 'rejected')
               AND NOT EXISTS (
                 SELECT 1 FROM financial_records fr
                 WHERE fr.type = 'income' AND fr.status = 'paid'
                   AND (fr.id = CONCAT('fr-inv-', io.id) OR (fr.invoice_number IS NOT NULL AND fr.invoice_number = io.document_number)))"
        );
        $out['unpaid_invoices_count'] = (int)$stmt->fetchColumn();
    }
    return $out;
}
