<?php
/**
 * Recursive Subtasks & Visual Task Chains — Core Engine.
 *
 * Powers:
 *  - Arbitrary-depth recursive subtasks (`tasks.parent_task_id`, max depth 8, cycle-safe)
 *  - Active prerequisite DAG dependencies (`task_dependencies`, cycle-safe, task_unblocked alerts)
 *  - Multi-prerequisite fan-in queued follow-ups (`task_chain_rules` + `task_chain_rule_prerequisites`)
 *    with atomic SELECT ... FOR UPDATE fire-once idempotency, relative workday/calendar/parent-deadline
 *    calculation via holidays_lib.php ($fetch = false), default entity + dev-spec inheritance, and
 *    recursive subtask & chained-followup blueprint materialization.
 *
 * All functions use function_exists() guards for dual-path safety.
 */

require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/permissions.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/task_done.php';
require_once __DIR__ . '/task_people.php';
require_once __DIR__ . '/task_activity_lib.php';
require_once __DIR__ . '/holidays_lib.php';
require_once __DIR__ . '/notifications_lib.php';
require_once __DIR__ . '/record_versions.php';
require_once __DIR__ . '/dev_specs_lib.php';

if (!defined('CCRM_TASK_MAX_DEPTH')) {
    define('CCRM_TASK_MAX_DEPTH', 4);
}

if (!function_exists('ccrm_tc_default_open_state')) {
    function ccrm_tc_default_open_state(\PDO $pdo): string {
        $states = ccrm_task_states_setting($pdo);
        foreach ($states as $s) {
            $name = is_array($s) ? (string)($s['name'] ?? ($s['id'] ?? '')) : (string)$s;
            if ($name !== '' && !ccrm_task_status_is_done($name, $states)) {
                return $name;
            }
        }
        return 'new';
    }
}

if (!function_exists('ccrm_tc_default_done_state')) {
    function ccrm_tc_default_done_state(\PDO $pdo): string {
        $states = ccrm_task_states_setting($pdo);
        foreach ($states as $s) {
            $name = is_array($s) ? (string)($s['name'] ?? ($s['id'] ?? '')) : (string)$s;
            if ($name !== '' && ccrm_task_status_is_done($name, $states)) {
                return $name;
            }
        }
        return 'done';
    }
}

if (!function_exists('ccrm_tc_normalize_acceptance_criteria')) {
    /**
     * Normalize task acceptance criteria checklist items from array or JSON string.
     *
     * @param mixed $raw
     * @return array<int,array{id:string,title:string,done:bool}>
     */
    function ccrm_tc_normalize_acceptance_criteria($raw): array {
        if (is_string($raw)) {
            $trim = trim($raw);
            if ($trim === '') {
                return [];
            }
            $decoded = json_decode($trim, true);
            $raw = is_array($decoded) ? $decoded : [];
        }
        if (!is_array($raw)) {
            return [];
        }
        $out = [];
        foreach ($raw as $item) {
            if (!is_array($item)) {
                if (is_string($item) && trim($item) !== '') {
                    $out[] = [
                        'id' => 'ac-' . bin2hex(random_bytes(6)),
                        'title' => mb_substr(trim($item), 0, 300),
                        'done' => false,
                    ];
                }
                continue;
            }
            $title = mb_substr(trim((string)($item['title'] ?? '')), 0, 300);
            if ($title === '') {
                continue;
            }
            $id = trim((string)($item['id'] ?? ''));
            if ($id === '' || strlen($id) > 64) {
                $id = 'ac-' . bin2hex(random_bytes(6));
            }
            $out[] = [
                'id' => $id,
                'title' => $title,
                'done' => !empty($item['done']),
            ];
            if (count($out) >= 100) {
                break;
            }
        }
        return $out;
    }
}

if (!function_exists('ccrm_tc_encode_acceptance_criteria')) {
    /** @param mixed $raw */
    function ccrm_tc_encode_acceptance_criteria($raw): ?string {
        $list = ccrm_tc_normalize_acceptance_criteria($raw);
        if (!$list) {
            return null;
        }
        return json_encode($list, JSON_UNESCAPED_UNICODE) ?: null;
    }
}

if (!function_exists('ccrm_tc_bump_data_version')) {
    function ccrm_tc_bump_data_version(\PDO $pdo): void {
        ccrm_bump_data_version($pdo);
    }
}

if (!function_exists('ccrm_tc_holiday_overrides')) {
    /** @return array<string,string> date => 'extraDayOff'|'extraWorkingDay' */
    function ccrm_tc_holiday_overrides(\PDO $pdo): array {
        $out = [];
        try {
            $raw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'TIME_TRACKING_SETTINGS' LIMIT 1")->fetchColumn();
            $cfg = is_string($raw) ? json_decode($raw, true) : null;
            if (is_array($cfg) && !empty($cfg['holidayOverrides']) && is_array($cfg['holidayOverrides'])) {
                foreach ($cfg['holidayOverrides'] as $o) {
                    if (is_array($o) && isset($o['date'], $o['kind'])) {
                        $out[(string)$o['date']] = (string)$o['kind'];
                    }
                }
            }
        } catch (\Throwable $e) {}
        return $out;
    }
}

if (!function_exists('ccrm_task_chain_add_workdays')) {
    /**
     * Advance a YYYY-MM-DD date by $workdays business days, skipping weekends and
     * cached/built-in workspace public holidays (never performs network fetches).
     */
    function ccrm_task_chain_add_workdays(\PDO $pdo, string $startYmd, int $workdays): string {
        if ($workdays === 0) {
            return $startYmd;
        }
        $country = ccrm_holiday_company_country($pdo);
        $overrides = ccrm_tc_holiday_overrides($pdo);
        $holidayCache = [];
        $isWorkingDay = static function (string $d) use ($pdo, $country, $overrides, &$holidayCache): bool {
            if (isset($overrides[$d])) {
                return $overrides[$d] === 'extraWorkingDay';
            }
            if (!ccrm_holiday_is_weekday($d)) {
                return false;
            }
            $yr = (int)substr($d, 0, 4);
            if (!isset($holidayCache[$yr])) {
                $set = [];
                try {
                    foreach (ccrm_holidays_year($pdo, $country, $yr, false)['days'] as $h) {
                        $set[$h['date']] = true;
                    }
                } catch (\Throwable $e) {
                    foreach (ccrm_holidays_builtin($country, $yr) as $h) {
                        $set[$h['date']] = true;
                    }
                }
                $holidayCache[$yr] = $set;
            }
            return !isset($holidayCache[$yr][$d]);
        };

        $step = $workdays > 0 ? 1 : -1;
        $remaining = abs($workdays);
        $dt = new \DateTimeImmutable($startYmd, new \DateTimeZone('UTC'));
        $guard = 0;
        while ($remaining > 0 && $guard < 1500) {
            $dt = $dt->modify(($step > 0 ? '+' : '-') . '1 day');
            $guard++;
            if ($isWorkingDay($dt->format('Y-m-d'))) {
                $remaining--;
            }
        }
        return $dt->format('Y-m-d');
    }
}

if (!function_exists('ccrm_task_chain_compute_deadline')) {
    /**
     * Compute a spawned follow-up task deadline from rule configuration and prerequisites.
     *
     * @param array<int,array<string,mixed>> $prereqRows
     */
    function ccrm_task_chain_compute_deadline(\PDO $pdo, array $rule, array $prereqRows = [], ?string $completionYmd = null): string {
        $today = $completionYmd && preg_match('/^\d{4}-\d{2}-\d{2}$/', $completionYmd)
            ? $completionYmd
            : date('Y-m-d');
        $mode = (string)($rule['deadline_mode'] ?? 'after_completion_workdays');
        $offset = max(0, (int)($rule['deadline_offset_days'] ?? 3));

        if ($mode === 'fixed_date') {
            $fd = trim((string)($rule['fixed_deadline'] ?? ''));
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $fd)) {
                return $fd;
            }
            return ccrm_task_chain_add_workdays($pdo, $today, $offset);
        }

        if ($mode === 'after_parent_deadline_workdays' || $mode === 'after_parent_deadline_days') {
            $anchor = '';
            foreach ($prereqRows as $pr) {
                $dl = trim((string)($pr['deadline'] ?? ''));
                if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $dl) && ($anchor === '' || $dl > $anchor)) {
                    $anchor = $dl;
                }
            }
            if ($anchor === '') {
                $anchor = $today;
            }
            if ($mode === 'after_parent_deadline_days') {
                return (new \DateTimeImmutable($anchor, new \DateTimeZone('UTC')))->modify("+{$offset} day")->format('Y-m-d');
            }
            return ccrm_task_chain_add_workdays($pdo, $anchor, $offset);
        }

        if ($mode === 'after_completion_days') {
            return (new \DateTimeImmutable($today, new \DateTimeZone('UTC')))->modify("+{$offset} day")->format('Y-m-d');
        }

        // Default: after_completion_workdays
        return ccrm_task_chain_add_workdays($pdo, $today, $offset);
    }
}

if (!function_exists('ccrm_task_parent_would_cycle')) {
    /**
     * Returns true if setting $taskId.parent_task_id = $parentId would create a cycle
     * or exceed $maxDepth total nesting depth.
     */
    function ccrm_task_parent_would_cycle(\PDO $pdo, string $taskId, ?string $parentId, int $maxDepth = CCRM_TASK_MAX_DEPTH): bool {
        $parentId = trim((string)($parentId ?? ''));
        if ($parentId === '') {
            return false;
        }
        if ($taskId !== '' && $parentId === $taskId) {
            return true;
        }
        // Walk ancestors of $parentId upwards
        $cur = $parentId;
        $ancestorsDepth = 1;
        $seen = [];
        $stmt = $pdo->prepare("SELECT `parent_task_id` FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1");
        while ($cur !== '') {
            if ($taskId !== '' && $cur === $taskId) {
                return true;
            }
            if (isset($seen[$cur])) {
                return true;
            }
            $seen[$cur] = true;
            $stmt->execute([$cur]);
            $p = $stmt->fetchColumn();
            if ($p === false || $p === null || trim((string)$p) === '') {
                break;
            }
            $cur = trim((string)$p);
            $ancestorsDepth++;
            if ($ancestorsDepth > $maxDepth + 2) {
                return true;
            }
        }
        // Compute subtree height below $taskId (if it already exists)
        $subHeight = 0;
        if ($taskId !== '') {
            $queue = [[$taskId, 0]];
            $visited = [$taskId => true];
            $cStmt = $pdo->prepare("SELECT `id` FROM `tasks` WHERE `parent_task_id` = ? AND " . ccrm_sql_real_tasks());
            while (!empty($queue)) {
                [$nid, $d] = array_shift($queue);
                $subHeight = max($subHeight, $d);
                if ($ancestorsDepth + $subHeight > $maxDepth) {
                    return true;
                }
                $cStmt->execute([$nid]);
                foreach ($cStmt->fetchAll(\PDO::FETCH_COLUMN) ?: [] as $cid) {
                    $cid = (string)$cid;
                    if (isset($visited[$cid])) continue;
                    $visited[$cid] = true;
                    $queue[] = [$cid, $d + 1];
                }
            }
        }
        return ($ancestorsDepth + $subHeight) > $maxDepth;
    }
}

if (!function_exists('ccrm_task_dep_would_cycle')) {
    /**
     * Returns true if adding dependency ($taskId depends on $prereqId) would introduce a cycle.
     */
    function ccrm_task_dep_would_cycle(\PDO $pdo, string $taskId, string $prereqId): bool {
        $taskId = trim($taskId);
        $prereqId = trim($prereqId);
        if ($taskId === '' || $prereqId === '') {
            return true;
        }
        if ($taskId === $prereqId) {
            return true;
        }
        // Check if $taskId is already reachable as an ancestor prerequisite of $prereqId
        $queue = [$prereqId];
        $seen = [];
        $stmt = $pdo->prepare("SELECT `prerequisite_task_id` FROM `task_dependencies` WHERE `task_id` = ?");
        while (!empty($queue)) {
            $cur = array_shift($queue);
            if ($cur === $taskId) {
                return true;
            }
            if (isset($seen[$cur])) {
                continue;
            }
            $seen[$cur] = true;
            $stmt->execute([$cur]);
            foreach ($stmt->fetchAll(\PDO::FETCH_COLUMN) ?: [] as $up) {
                $up = (string)$up;
                if ($up !== '' && !isset($seen[$up])) {
                    $queue[] = $up;
                }
            }
        }
        return false;
    }
}

if (!function_exists('ccrm_tc_resolve_assignees')) {
    /**
     * Resolve incoming assignee list (user ids or names) into users rows.
     *
     * @return array<int,array{id:string,name:string,email:string,lang:string}>
     */
    function ccrm_tc_resolve_assignees(\PDO $pdo, array $rawAssignees): array {
        $dir = ccrm_notif_load_users($pdo);
        $out = [];
        foreach ($rawAssignees as $val) {
            $needle = is_array($val) ? (string)($val['id'] ?? ($val['name'] ?? '')) : (string)$val;
            $u = ccrm_notif_resolve_user($dir, $needle);
            if ($u) {
                $out[$u['id']] = $u;
            }
        }
        return array_values($out);
    }
}

if (!function_exists('ccrm_tc_insert_assignees')) {
    function ccrm_tc_insert_assignees(\PDO $pdo, string $taskId, array $assignees, string $fallbackOwner): array {
        $hasPeople = ccrm_task_people_ready($pdo);
        $resolved = ccrm_tc_resolve_assignees($pdo, $assignees);
        if (!$resolved && $fallbackOwner !== '') {
            $dir = ccrm_notif_load_users($pdo);
            if ($u = ccrm_notif_resolve_user($dir, $fallbackOwner)) {
                $resolved = [$u];
            }
        }
        if ($resolved) {
            if ($hasPeople) {
                $ins = $pdo->prepare("INSERT IGNORE INTO `task_assignees` (`task_id`, `user_name`, `user_id`) VALUES (?, ?, ?)");
                foreach ($resolved as $u) {
                    $ins->execute([$taskId, $u['name'], $u['id']]);
                }
            } else {
                $ins = $pdo->prepare("INSERT IGNORE INTO `task_assignees` (`task_id`, `user_name`) VALUES (?, ?)");
                foreach ($resolved as $u) {
                    $ins->execute([$taskId, $u['name']]);
                }
            }
        } elseif ($fallbackOwner !== '') {
            $pdo->prepare("INSERT IGNORE INTO `task_assignees` (`task_id`, `user_name`) VALUES (?, ?)")
                ->execute([$taskId, $fallbackOwner]);
        }
        return $resolved;
    }
}

if (!function_exists('ccrm_tc_link_specs')) {
    function ccrm_tc_link_specs(\PDO $pdo, string $taskId, array $specIds, string $actorName, string $actorId): void {
        if (!$specIds) {
            return;
        }
        $ins = $pdo->prepare(
            "INSERT IGNORE INTO `dev_spec_links` (`id`, `spec_id`, `entity_type`, `entity_id`, `linked_by`, `linked_by_id`)
             VALUES (?, ?, 'task', ?, ?, ?)"
        );
        foreach (array_unique(array_filter(array_map('strval', $specIds))) as $sid) {
            $ins->execute(['dsl-' . bin2hex(random_bytes(8)), $sid, $taskId, $actorName, $actorId]);
        }
    }
}

if (!function_exists('ccrm_tc_materialize_subtasks')) {
    function ccrm_tc_materialize_subtasks(
        \PDO $pdo,
        array $subtasks,
        string $parentTaskId,
        array $inherited,
        string $openState,
        string $defaultOwner,
        string $actorName,
        string $actorId,
        int $depth = 1
    ): array {
        if ($depth > CCRM_TASK_MAX_DEPTH || empty($subtasks)) {
            return [];
        }
        $created = [];
        $hasPeople = ccrm_task_people_ready($pdo);
        $hasParentCol = ccrm_column_exists($pdo, 'tasks', 'parent_task_id');
        if (!$hasParentCol) {
            return [];
        }
        foreach ($subtasks as $bp) {
            if (!is_array($bp)) continue;
            $title = trim((string)($bp['title'] ?? ''));
            if ($title === '') continue;
            $tid = 'task-' . bin2hex(random_bytes(8));
            $prio = in_array((string)($bp['priority'] ?? ''), ['low', 'medium', 'high'], true) ? (string)$bp['priority'] : 'medium';
            $dl = trim((string)($bp['deadline'] ?? ''));
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $dl)) {
                $dl = (string)($inherited['deadline'] ?? date('Y-m-d'));
            }
            $assignees = is_array($bp['assignees'] ?? ($bp['assignedUsers'] ?? null)) ? ($bp['assignees'] ?? $bp['assignedUsers']) : [];
            $resolvedAssignees = ccrm_tc_resolve_assignees($pdo, $assignees);
            $ownerName = $resolvedAssignees ? $resolvedAssignees[0]['name'] : $defaultOwner;
            $ownerId = $resolvedAssignees ? $resolvedAssignees[0]['id'] : ($actorId !== '' ? $actorId : null);

            $inheritLinks = !array_key_exists('inherit_links', $bp) || !empty($bp['inherit_links']);
            $leadId = !empty($bp['related_lead_id']) ? (string)$bp['related_lead_id'] : ($inheritLinks ? ($inherited['related_lead_id'] ?? null) : null);
            $projId = !empty($bp['related_project_id']) ? (string)$bp['related_project_id'] : ($inheritLinks ? ($inherited['related_project_id'] ?? null) : null);
            $tckId = !empty($bp['related_ticket_id']) ? (string)$bp['related_ticket_id'] : ($inheritLinks ? ($inherited['related_ticket_id'] ?? null) : null);
            $awId = !empty($bp['related_agency_worker_id']) ? (string)$bp['related_agency_worker_id'] : ($inheritLinks ? ($inherited['related_agency_worker_id'] ?? null) : null);

            $acJson = ccrm_tc_encode_acceptance_criteria($bp['acceptance_criteria'] ?? null);
            if ($hasPeople) {
                $pdo->prepare(
                    "/* recurring-template: spawns normal subtask */ INSERT INTO `tasks` (`id`, `parent_task_id`, `title`, `description`, `priority`, `deadline`, `status`, `owner`, `owner_id`, `created_by`, `created_by_id`, `related_lead_id`, `related_project_id`, `related_ticket_id`, `related_agency_worker_id`, `requires_conclusion`, `category`, `acceptance_criteria_json`, `created_at`)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())"
                )->execute([
                    $tid, $parentTaskId, mb_substr($title, 0, 255), (string)($bp['description'] ?? ''),
                    $prio, $dl, $openState, $ownerName, $ownerId, $actorName, $actorId !== '' ? $actorId : null,
                    $leadId ?: null, $projId ?: null, $tckId ?: null, $awId ?: null,
                    !empty($bp['requires_conclusion']) ? 1 : 0,
                    isset($bp['category']) && trim((string)$bp['category']) !== '' ? mb_substr(trim((string)$bp['category']), 0, 100) : null,
                    $acJson,
                ]);
            } else {
                $pdo->prepare(
                    "/* recurring-template: spawns normal subtask */ INSERT INTO `tasks` (`id`, `parent_task_id`, `title`, `description`, `priority`, `deadline`, `status`, `owner`, `created_by`, `related_lead_id`, `related_project_id`, `related_ticket_id`, `related_agency_worker_id`, `requires_conclusion`, `category`, `acceptance_criteria_json`, `created_at`)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())"
                )->execute([
                    $tid, $parentTaskId, mb_substr($title, 0, 255), (string)($bp['description'] ?? ''),
                    $prio, $dl, $openState, $ownerName, $actorName,
                    $leadId ?: null, $projId ?: null, $tckId ?: null, $awId ?: null,
                    !empty($bp['requires_conclusion']) ? 1 : 0,
                    isset($bp['category']) && trim((string)$bp['category']) !== '' ? mb_substr(trim((string)$bp['category']), 0, 100) : null,
                    $acJson,
                ]);
            }

            if ($tckId) {
                $pdo->prepare("INSERT IGNORE INTO `ticket_task_links` (`ticket_id`, `task_id`, `sync_mode`, `created_at`) VALUES (?, ?, 'auto_resolve', NOW())")->execute([$tckId, $tid]);
                ccrm_bump_version($pdo, 'tickets', $tckId);
            }
            ccrm_tc_insert_assignees($pdo, $tid, $assignees, $ownerName);
            ccrm_record_task_created($pdo, $tid, $actorName !== '' ? $actorName : 'System');

            $specIds = is_array($bp['dev_spec_ids'] ?? null) ? $bp['dev_spec_ids'] : [];
            if ($inheritLinks && !empty($inherited['dev_spec_ids'])) {
                $specIds = array_merge($inherited['dev_spec_ids'], $specIds);
            }
            ccrm_tc_link_specs($pdo, $tid, $specIds, $actorName, $actorId);

            $created[] = $tid;
            if (!empty($bp['subtasks']) && is_array($bp['subtasks'])) {
                $subCreated = ccrm_tc_materialize_subtasks(
                    $pdo,
                    $bp['subtasks'],
                    $tid,
                    [
                        'deadline' => $dl,
                        'related_lead_id' => $leadId,
                        'related_project_id' => $projId,
                        'related_ticket_id' => $tckId,
                        'related_agency_worker_id' => $awId,
                        'dev_spec_ids' => $specIds,
                    ],
                    $openState,
                    $ownerName,
                    $actorName,
                    $actorId,
                    $depth + 1
                );
                $created = array_merge($created, $subCreated);
            }
        }
        return $created;
    }
}

if (!function_exists('ccrm_tc_insert_rule_with_prereqs')) {
    function ccrm_tc_insert_rule_with_prereqs(\PDO $pdo, array $ruleData, string $anchorTaskId, array $prereqIds, string $actorName, string $actorId): string {
        $ruleId = !empty($ruleData['id']) ? (string)$ruleData['id'] : ('tcr-' . bin2hex(random_bytes(8)));
        $validModes = ['after_completion_workdays', 'after_completion_days', 'after_parent_deadline_workdays', 'after_parent_deadline_days', 'fixed_date'];
        $mode = in_array((string)($ruleData['deadline_mode'] ?? ''), $validModes, true)
            ? (string)$ruleData['deadline_mode']
            : 'after_completion_workdays';
        $offset = max(0, (int)($ruleData['deadline_offset_days'] ?? 3));
        $fixed = (!empty($ruleData['fixed_deadline']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$ruleData['fixed_deadline']))
            ? (string)$ruleData['fixed_deadline']
            : null;
        $assignees = is_array($ruleData['assignees'] ?? ($ruleData['assignee_ids'] ?? null))
            ? array_values($ruleData['assignees'] ?? $ruleData['assignee_ids'])
            : [];
        $prio = in_array((string)($ruleData['priority'] ?? ''), ['low', 'medium', 'high'], true) ? (string)$ruleData['priority'] : 'medium';
        $inherit = !array_key_exists('inherit_links', $ruleData) || !empty($ruleData['inherit_links']) ? 1 : 0;
        $specIds = is_array($ruleData['dev_spec_ids'] ?? null) ? array_values(array_unique(array_filter(array_map('strval', $ruleData['dev_spec_ids'])))) : [];
        $acJson = ccrm_tc_encode_acceptance_criteria($ruleData['acceptance_criteria'] ?? null);
        $subBp = is_array($ruleData['subtasks_blueprint'] ?? ($ruleData['subtasks'] ?? null)) ? ($ruleData['subtasks_blueprint'] ?? $ruleData['subtasks']) : [];
        $nextBp = is_array($ruleData['next_rules_blueprint'] ?? ($ruleData['followup_tasks'] ?? null)) ? ($ruleData['next_rules_blueprint'] ?? $ruleData['followup_tasks']) : [];

        $pdo->prepare(
            "INSERT INTO `task_chain_rules` (`id`, `trigger_task_id`, `sort_order`, `title`, `description`, `priority`, `assignee_ids_json`, `deadline_mode`, `deadline_offset_days`, `fixed_deadline`, `category`, `requires_conclusion`, `inherit_links`, `related_lead_id`, `related_project_id`, `related_ticket_id`, `related_agency_worker_id`, `dev_spec_ids_json`, `acceptance_criteria_json`, `subtasks_blueprint_json`, `next_rules_blueprint_json`, `created_by`, `created_by_id`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               `sort_order` = IF(`fired_at` IS NULL, VALUES(`sort_order`), `sort_order`),
               `title` = IF(`fired_at` IS NULL, VALUES(`title`), `title`),
               `description` = IF(`fired_at` IS NULL, VALUES(`description`), `description`),
               `priority` = IF(`fired_at` IS NULL, VALUES(`priority`), `priority`),
               `assignee_ids_json` = IF(`fired_at` IS NULL, VALUES(`assignee_ids_json`), `assignee_ids_json`),
               `deadline_mode` = IF(`fired_at` IS NULL, VALUES(`deadline_mode`), `deadline_mode`),
               `deadline_offset_days` = IF(`fired_at` IS NULL, VALUES(`deadline_offset_days`), `deadline_offset_days`),
               `fixed_deadline` = IF(`fired_at` IS NULL, VALUES(`fixed_deadline`), `fixed_deadline`),
               `category` = IF(`fired_at` IS NULL, VALUES(`category`), `category`),
               `requires_conclusion` = IF(`fired_at` IS NULL, VALUES(`requires_conclusion`), `requires_conclusion`),
               `inherit_links` = IF(`fired_at` IS NULL, VALUES(`inherit_links`), `inherit_links`),
               `related_lead_id` = IF(`fired_at` IS NULL, VALUES(`related_lead_id`), `related_lead_id`),
               `related_project_id` = IF(`fired_at` IS NULL, VALUES(`related_project_id`), `related_project_id`),
               `related_ticket_id` = IF(`fired_at` IS NULL, VALUES(`related_ticket_id`), `related_ticket_id`),
               `related_agency_worker_id` = IF(`fired_at` IS NULL, VALUES(`related_agency_worker_id`), `related_agency_worker_id`),
               `dev_spec_ids_json` = IF(`fired_at` IS NULL, VALUES(`dev_spec_ids_json`), `dev_spec_ids_json`),
               `acceptance_criteria_json` = IF(`fired_at` IS NULL, VALUES(`acceptance_criteria_json`), `acceptance_criteria_json`),
               `subtasks_blueprint_json` = IF(`fired_at` IS NULL, VALUES(`subtasks_blueprint_json`), `subtasks_blueprint_json`),
               `next_rules_blueprint_json` = IF(`fired_at` IS NULL, VALUES(`next_rules_blueprint_json`), `next_rules_blueprint_json`)"
        )->execute([
            $ruleId,
            $anchorTaskId,
            (int)($ruleData['sort_order'] ?? 0),
            mb_substr(trim((string)($ruleData['title'] ?? 'Follow-up task')), 0, 255),
            isset($ruleData['description']) ? (string)$ruleData['description'] : null,
            $prio,
            json_encode($assignees, JSON_UNESCAPED_UNICODE),
            $mode,
            $offset,
            $fixed,
            isset($ruleData['category']) && trim((string)$ruleData['category']) !== '' ? mb_substr(trim((string)$ruleData['category']), 0, 100) : null,
            !empty($ruleData['requires_conclusion']) ? 1 : 0,
            $inherit,
            !empty($ruleData['related_lead_id']) ? (string)$ruleData['related_lead_id'] : null,
            !empty($ruleData['related_project_id']) ? (string)$ruleData['related_project_id'] : null,
            !empty($ruleData['related_ticket_id']) ? (string)$ruleData['related_ticket_id'] : null,
            !empty($ruleData['related_agency_worker_id']) ? (string)$ruleData['related_agency_worker_id'] : null,
            json_encode($specIds, JSON_UNESCAPED_UNICODE),
            $acJson,
            json_encode($subBp, JSON_UNESCAPED_UNICODE),
            json_encode($nextBp, JSON_UNESCAPED_UNICODE),
            $actorName,
            $actorId !== '' ? $actorId : null,
        ]);

        // Only update prerequisites if rule has not fired yet
        $chkFired = $pdo->prepare("SELECT `fired_at` FROM `task_chain_rules` WHERE `id` = ? LIMIT 1");
        $chkFired->execute([$ruleId]);
        if (!$chkFired->fetchColumn()) {
            $pdo->prepare("DELETE FROM `task_chain_rule_prerequisites` WHERE `rule_id` = ?")->execute([$ruleId]);
            $allPrereqs = array_values(array_unique(array_filter(array_map('trim', array_merge([$anchorTaskId], $prereqIds)))));
            $insPr = $pdo->prepare("INSERT IGNORE INTO `task_chain_rule_prerequisites` (`rule_id`, `prerequisite_task_id`) VALUES (?, ?)");
            foreach ($allPrereqs as $pid) {
                $insPr->execute([$ruleId, $pid]);
            }
        }
        return $ruleId;
    }
}

if (!function_exists('ccrm_task_chain_on_done')) {
    /**
     * Triggered when a task transitions to a Done state.
     *  1. Dispatches `task_unblocked` notifications for downstream dependent tasks whose
     *     prerequisites are now ALL Done.
     *  2. Atomically locks & fires unfired `task_chain_rules` where ALL prerequisites in
     *     `task_chain_rule_prerequisites` are now Done (fire-once idempotency).
     *
     * @return array{unblocked:string[],spawned:array<int,array{rule_id:string,task_id:string,title:string,deadline:string,subtasks:string[]}>}
     */
    function ccrm_task_chain_on_done(\PDO $pdo, string $completedTaskId, array $actor = [], ?string $completionYmd = null): array {
        $result = ['unblocked' => [], 'spawned' => []];
        $completedTaskId = trim($completedTaskId);
        if ($completedTaskId === '' || !ccrm_table_exists($pdo, 'task_chain_rules')) {
            return $result;
        }

        $states = ccrm_task_states_setting($pdo);
        $openState = ccrm_tc_default_open_state($pdo);
        $actorName = (string)($actor['name'] ?? ($actor['actorName'] ?? 'System'));
        $actorId = (string)($actor['id'] ?? ($actor['actorId'] ?? ''));
        $todayYmd = $completionYmd && preg_match('/^\d{4}-\d{2}-\d{2}$/', $completionYmd) ? $completionYmd : date('Y-m-d');
        $hasPeople = ccrm_task_people_ready($pdo);
        $bumpedData = false;

        $owns = !$pdo->inTransaction();
        $notifyQueue = [];
        try {
            if ($owns) {
                $pdo->beginTransaction();
            }

            // 1. Check active downstream dependencies for unblock notifications
            $depStmt = $pdo->prepare("SELECT DISTINCT `task_id` FROM `task_dependencies` WHERE `prerequisite_task_id` = ?");
            $depStmt->execute([$completedTaskId]);
            $downIds = $depStmt->fetchAll(\PDO::FETCH_COLUMN) ?: [];
            foreach ($downIds as $downId) {
                $downId = (string)$downId;
                $tStmt = $pdo->prepare("SELECT `id`, `title`, `status`, `owner`, " . ($hasPeople ? "`owner_id`" : "NULL AS `owner_id`") . " FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1");
                $tStmt->execute([$downId]);
                $downTask = $tStmt->fetch(\PDO::FETCH_ASSOC);
                if (!$downTask || ccrm_task_status_is_done((string)$downTask['status'], $states)) {
                    continue;
                }
                $prStmt = $pdo->prepare(
                    "SELECT t.`status` FROM `task_dependencies` d
                       JOIN `tasks` t ON t.`id` = d.`prerequisite_task_id` AND " . ccrm_sql_real_tasks('t') . "
                      WHERE d.`task_id` = ?"
                );
                $prStmt->execute([$downId]);
                $allDone = true;
                foreach ($prStmt->fetchAll(\PDO::FETCH_COLUMN) ?: [] as $st) {
                    if (!ccrm_task_status_is_done((string)$st, $states)) {
                        $allDone = false;
                        break;
                    }
                }
                if ($allDone) {
                    $result['unblocked'][] = $downId;
                    $notifyQueue[] = ['kind' => 'task_unblocked', 'task' => $downTask];
                }
            }

            // 2. Check queued follow-up chain rules with fan-in prerequisites
            $rIdsStmt = $pdo->prepare(
                "SELECT DISTINCT p.`rule_id`
                   FROM `task_chain_rule_prerequisites` p
                   JOIN `task_chain_rules` r ON r.`id` = p.`rule_id`
                  WHERE p.`prerequisite_task_id` = ? AND r.`fired_at` IS NULL"
            );
            $rIdsStmt->execute([$completedTaskId]);
            $candidateRuleIds = $rIdsStmt->fetchAll(\PDO::FETCH_COLUMN) ?: [];

            foreach ($candidateRuleIds as $ruleId) {
                $ruleId = (string)$ruleId;
                $lockStmt = $pdo->prepare("SELECT * FROM `task_chain_rules` WHERE `id` = ? AND `fired_at` IS NULL LIMIT 1 FOR UPDATE");
                $lockStmt->execute([$ruleId]);
                $rule = $lockStmt->fetch(\PDO::FETCH_ASSOC);
                if (!$rule) {
                    continue; // Already fired concurrently
                }

                $allPrStmt = $pdo->prepare(
                    "SELECT t.`id`, t.`status`, t.`deadline`, t.`related_lead_id`, t.`related_project_id`,
                            t.`related_ticket_id`, t.`related_agency_worker_id`, t.`owner`
                       FROM `task_chain_rule_prerequisites` p
                       JOIN `tasks` t ON t.`id` = p.`prerequisite_task_id` AND " . ccrm_sql_real_tasks('t') . "
                      WHERE p.`rule_id` = ?"
                );
                $allPrStmt->execute([$ruleId]);
                $prereqRows = $allPrStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [];
                $expectedPrCount = (int)$pdo->query("SELECT COUNT(*) FROM `task_chain_rule_prerequisites` WHERE `rule_id` = " . $pdo->quote($ruleId))->fetchColumn();
                if ($expectedPrCount === 0 || count($prereqRows) < $expectedPrCount) {
                    continue;
                }
                $allPrDone = true;
                foreach ($prereqRows as $pr) {
                    if (!ccrm_task_status_is_done((string)$pr['status'], $states)) {
                        $allPrDone = false;
                        break;
                    }
                }
                if (!$allPrDone) {
                    continue;
                }

                // Anchor task row for default inheritance
                $triggerId = (string)$rule['trigger_task_id'];
                $trStmt = $pdo->prepare("SELECT * FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1");
                $trStmt->execute([$triggerId]);
                $triggerTask = $trStmt->fetch(\PDO::FETCH_ASSOC) ?: ($prereqRows[0] ?? []);

                $inheritLinks = !empty($rule['inherit_links']);
                $leadId = !empty($rule['related_lead_id']) ? (string)$rule['related_lead_id'] : ($inheritLinks ? ($triggerTask['related_lead_id'] ?? null) : null);
                $projId = !empty($rule['related_project_id']) ? (string)$rule['related_project_id'] : ($inheritLinks ? ($triggerTask['related_project_id'] ?? null) : null);
                $tckId = !empty($rule['related_ticket_id']) ? (string)$rule['related_ticket_id'] : ($inheritLinks ? ($triggerTask['related_ticket_id'] ?? null) : null);
                $awId = !empty($rule['related_agency_worker_id']) ? (string)$rule['related_agency_worker_id'] : ($inheritLinks ? ($triggerTask['related_agency_worker_id'] ?? null) : null);

                // Inherited dev specs + explicit rule specs
                $specIds = json_decode((string)($rule['dev_spec_ids_json'] ?? '[]'), true);
                $specIds = is_array($specIds) ? array_values(array_filter(array_map('strval', $specIds))) : [];
                if ($inheritLinks && $triggerId !== '') {
                    $spStmt = $pdo->prepare("SELECT `spec_id` FROM `dev_spec_links` WHERE `entity_type` = 'task' AND `entity_id` = ?");
                    $spStmt->execute([$triggerId]);
                    $inheritedSpecs = $spStmt->fetchAll(\PDO::FETCH_COLUMN) ?: [];
                    $specIds = array_values(array_unique(array_merge($inheritedSpecs, $specIds)));
                }

                $deadline = ccrm_task_chain_compute_deadline($pdo, $rule, $prereqRows, $todayYmd);
                $rawAssignees = json_decode((string)($rule['assignee_ids_json'] ?? '[]'), true);
                $rawAssignees = is_array($rawAssignees) ? $rawAssignees : [];
                $resolvedAssignees = ccrm_tc_resolve_assignees($pdo, $rawAssignees);
                $ownerName = $resolvedAssignees ? $resolvedAssignees[0]['name'] : ((string)($triggerTask['owner'] ?? $actorName));
                $ownerId = $resolvedAssignees ? $resolvedAssignees[0]['id'] : null;

                $newTaskId = 'task-' . bin2hex(random_bytes(8));
                $ruleAcJson = !empty($rule['acceptance_criteria_json']) ? ccrm_tc_encode_acceptance_criteria($rule['acceptance_criteria_json']) : null;
                if ($hasPeople) {
                    $pdo->prepare(
                        "/* recurring-template: spawns normal follow-up task */ INSERT INTO `tasks` (`id`, `title`, `description`, `priority`, `deadline`, `status`, `owner`, `owner_id`, `created_by`, `created_by_id`, `related_lead_id`, `related_project_id`, `related_ticket_id`, `related_agency_worker_id`, `requires_conclusion`, `category`, `acceptance_criteria_json`, `created_at`)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())"
                    )->execute([
                        $newTaskId,
                        (string)$rule['title'],
                        (string)($rule['description'] ?? ''),
                        (string)($rule['priority'] ?? 'medium'),
                        $deadline,
                        $openState,
                        $ownerName,
                        $ownerId,
                        $actorName,
                        $actorId !== '' ? $actorId : null,
                        $leadId ?: null,
                        $projId ?: null,
                        $tckId ?: null,
                        $awId ?: null,
                        !empty($rule['requires_conclusion']) ? 1 : 0,
                        $rule['category'] ?: null,
                        $ruleAcJson,
                    ]);
                } else {
                    $pdo->prepare(
                        "/* recurring-template: spawns normal follow-up task */ INSERT INTO `tasks` (`id`, `title`, `description`, `priority`, `deadline`, `status`, `owner`, `created_by`, `related_lead_id`, `related_project_id`, `related_ticket_id`, `related_agency_worker_id`, `requires_conclusion`, `category`, `acceptance_criteria_json`, `created_at`)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())"
                    )->execute([
                        $newTaskId,
                        (string)$rule['title'],
                        (string)($rule['description'] ?? ''),
                        (string)($rule['priority'] ?? 'medium'),
                        $deadline,
                        $openState,
                        $ownerName,
                        $actorName,
                        $leadId ?: null,
                        $projId ?: null,
                        $tckId ?: null,
                        $awId ?: null,
                        !empty($rule['requires_conclusion']) ? 1 : 0,
                        $rule['category'] ?: null,
                        $ruleAcJson,
                    ]);
                }

                if ($tckId) {
                    $pdo->prepare("INSERT IGNORE INTO `ticket_task_links` (`ticket_id`, `task_id`, `sync_mode`, `created_at`) VALUES (?, ?, 'auto_resolve', NOW())")->execute([$tckId, $newTaskId]);
                    ccrm_bump_version($pdo, 'tickets', $tckId);
                }

                $assignedUsers = ccrm_tc_insert_assignees($pdo, $newTaskId, $rawAssignees, $ownerName);
                ccrm_record_task_created($pdo, $newTaskId, $actorName !== '' ? $actorName : 'System');

                // Record active completed dependencies on the spawned task
                $insDep = $pdo->prepare("INSERT IGNORE INTO `task_dependencies` (`id`, `task_id`, `prerequisite_task_id`, `created_by`) VALUES (?, ?, ?, ?)");
                foreach ($prereqRows as $pr) {
                    $insDep->execute(['tdep-' . bin2hex(random_bytes(8)), $newTaskId, (string)$pr['id'], $actorName]);
                }

                // Attach inherited & explicit dev specs
                ccrm_tc_link_specs($pdo, $newTaskId, $specIds, $actorName, $actorId);

                // Materialize recursive subtasks blueprint
                $subBp = json_decode((string)($rule['subtasks_blueprint_json'] ?? '[]'), true);
                $spawnedSubIds = [];
                if (is_array($subBp) && !empty($subBp)) {
                    $spawnedSubIds = ccrm_tc_materialize_subtasks(
                        $pdo,
                        $subBp,
                        $newTaskId,
                        [
                            'deadline' => $deadline,
                            'related_lead_id' => $leadId,
                            'related_project_id' => $projId,
                            'related_ticket_id' => $tckId,
                            'related_agency_worker_id' => $awId,
                            'dev_spec_ids' => $specIds,
                        ],
                        $openState,
                        $ownerName,
                        $actorName,
                        $actorId,
                        1
                    );
                }

                // Materialize chained next rules anchored to the newly spawned task
                $nextBp = json_decode((string)($rule['next_rules_blueprint_json'] ?? '[]'), true);
                if (is_array($nextBp) && !empty($nextBp)) {
                    foreach ($nextBp as $idx => $nRule) {
                        if (!is_array($nRule) || trim((string)($nRule['title'] ?? '')) === '') continue;
                        $nRule['sort_order'] = $idx;
                        unset($nRule['id']);
                        ccrm_tc_insert_rule_with_prereqs($pdo, $nRule, $newTaskId, [$newTaskId], $actorName, $actorId);
                    }
                }

                // Stamp rule as fired (fire-once guarantee)
                $pdo->prepare("UPDATE `task_chain_rules` SET `fired_at` = UTC_TIMESTAMP(), `spawned_task_id` = ? WHERE `id` = ?")
                    ->execute([$newTaskId, $ruleId]);
                $bumpedData = true;

                $result['spawned'][] = [
                    'rule_id' => $ruleId,
                    'task_id' => $newTaskId,
                    'title' => (string)$rule['title'],
                    'deadline' => $deadline,
                    'subtasks' => $spawnedSubIds,
                ];
                if ($assignedUsers) {
                    $notifyQueue[] = [
                        'kind' => 'task_assigned',
                        'task' => ['id' => $newTaskId, 'title' => (string)$rule['title'], 'deadline' => $deadline],
                        'users' => $assignedUsers,
                    ];
                }
            }

            if ($bumpedData) {
                ccrm_tc_bump_data_version($pdo);
            }
            if ($owns) {
                $pdo->commit();
                if ($bumpedData) {
                    ccrm_flush_data_version($pdo);
                }
            }
        } catch (\Throwable $e) {
            if ($owns && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            error_log('[ccrm task_chains] on_done failed: ' . $e->getMessage());
            return $result;
        }

        // Dispatch notifications post-commit
        try {
            $dir = ccrm_notif_load_users($pdo);
            foreach ($notifyQueue as $item) {
                $tk = $item['task'];
                $tid = (string)$tk['id'];
                if ($item['kind'] === 'task_unblocked') {
                    $recipients = [];
                    if ($u = ccrm_notif_resolve_ref($pdo, $dir, (string)($tk['owner_id'] ?? ''), (string)($tk['owner'] ?? ''))) {
                        $recipients[$u['id']] = $u;
                    }
                    $aStmt = $pdo->prepare("SELECT `user_id`, `user_name` FROM `task_assignees` WHERE `task_id` = ?");
                    $aStmt->execute([$tid]);
                    foreach ($aStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $a) {
                        if ($u = ccrm_notif_resolve_ref($pdo, $dir, (string)($a['user_id'] ?? ''), (string)($a['user_name'] ?? ''))) {
                            $recipients[$u['id']] = $u;
                        }
                    }
                    ccrm_create_notifications($pdo, array_values($recipients), [
                        'kind' => 'task_unblocked',
                        'entityType' => 'task',
                        'entityId' => $tid,
                        'title' => (string)$tk['title'],
                        'body' => 'All prerequisites are done — ready to start.',
                        'url' => '/#task-' . rawurlencode($tid),
                        'actorName' => $actorName,
                    ], true);
                } elseif ($item['kind'] === 'task_assigned' && !empty($item['users'])) {
                    ccrm_create_notifications($pdo, $item['users'], [
                        'kind' => 'task_assigned',
                        'entityType' => 'task',
                        'entityId' => $tid,
                        'title' => (string)$tk['title'],
                        'body' => 'Auto-created from completed prerequisite. Due ' . ccrm_notif_date_token((string)$tk['deadline']),
                        'url' => '/#task-' . rawurlencode($tid),
                        'actorName' => $actorName,
                    ], true);
                }
            }
        } catch (\Throwable $e) {
            error_log('[ccrm task_chains] notifications failed: ' . $e->getMessage());
        }

        return $result;
    }
}

if (!function_exists('ccrm_task_open_prerequisites')) {
    /**
     * Returns all unmet (non-Done) prerequisites on `$taskId` and any of its
     * `parent_task_id` ancestors (cycle-safe, max depth `CCRM_TASK_MAX_DEPTH`).
     * Used to hard-lock tasks and subtasks until prerequisites are completed.
     *
     * @return array<int,array{id:string,title:string,status:string}>
     */
    function ccrm_task_open_prerequisites(\PDO $pdo, string $taskId): array {
        $taskId = trim($taskId);
        if ($taskId === '' || !ccrm_table_exists($pdo, 'task_dependencies')) {
            return [];
        }
        $states = ccrm_task_states_setting($pdo);
        $chainIds = [$taskId];
        $seen = [$taskId => true];
        $cur = $taskId;
        $pStmt = $pdo->prepare("SELECT `parent_task_id` FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1");
        while (count($chainIds) <= CCRM_TASK_MAX_DEPTH + 2) {
            $pStmt->execute([$cur]);
            $p = $pStmt->fetchColumn();
            if ($p === false || $p === null) break;
            $pid = trim((string)$p);
            if ($pid === '' || isset($seen[$pid])) break;
            $seen[$pid] = true;
            $chainIds[] = $pid;
            $cur = $pid;
        }
        $ph = implode(',', array_fill(0, count($chainIds), '?'));
        $stmt = $pdo->prepare(
            "SELECT DISTINCT t.`id`, t.`title`, t.`status`
               FROM `task_dependencies` d
               JOIN `tasks` t ON t.`id` = d.`prerequisite_task_id` AND " . ccrm_sql_real_tasks('t') . "
              WHERE d.`task_id` IN ({$ph})"
        );
        $stmt->execute($chainIds);
        $open = [];
        foreach ($stmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $r) {
            $st = (string)$r['status'];
            if (!ccrm_task_status_is_done($st, $states)) {
                $open[] = [
                    'id' => (string)$r['id'],
                    'title' => (string)$r['title'],
                    'status' => $st,
                ];
            }
        }
        return $open;
    }
}

if (!function_exists('ccrm_order_sync_tasks_for_prereqs')) {
    /**
     * Orders a sync.php task batch so prerequisites are persisted before their
     * dependents (and newly-done items before still-open items). Cycles and
     * ties preserve original order.
     *
     * @param array<int,mixed> $tasks
     * @return array<int,mixed>
     */
    function ccrm_order_sync_tasks_for_prereqs(\PDO $pdo, array $tasks, callable $isDone): array {
        $n = count($tasks);
        if ($n <= 1) {
            return $tasks;
        }
        $idxById = [];
        foreach ($tasks as $i => $t) {
            if (is_array($t) && !empty($t['id'])) {
                $idxById[(string)$t['id']] = $i;
            }
        }
        if (count($idxById) <= 1 || !ccrm_table_exists($pdo, 'task_dependencies')) {
            return $tasks;
        }
        $ids = array_keys($idxById);
        $ph = implode(',', array_fill(0, count($ids), '?'));
        $stmt = $pdo->prepare(
            "SELECT `task_id`, `prerequisite_task_id` FROM `task_dependencies`
              WHERE `task_id` IN ({$ph}) AND `prerequisite_task_id` IN ({$ph})"
        );
        $stmt->execute(array_merge($ids, $ids));
        $adj = [];
        $inDeg = array_fill(0, $n, 0);
        $seenEdge = [];
        foreach ($stmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $r) {
            $depId = (string)$r['task_id'];
            $preId = (string)$r['prerequisite_task_id'];
            if ($depId === $preId || !isset($idxById[$depId], $idxById[$preId])) continue;
            $edgeKey = $preId . "\0" . $depId;
            if (isset($seenEdge[$edgeKey])) continue;
            $seenEdge[$edgeKey] = true;
            $u = $idxById[$preId];
            $v = $idxById[$depId];
            $adj[$u][] = $v;
            $inDeg[$v]++;
        }
        if (empty($seenEdge)) {
            return $tasks;
        }
        $isDoneIdx = [];
        foreach ($tasks as $i => $t) {
            $isDoneIdx[$i] = (is_array($t) && $isDone($t['status'] ?? '')) ? 0 : 1;
        }
        $ready = [];
        for ($i = 0; $i < $n; $i++) {
            if ($inDeg[$i] === 0) $ready[] = $i;
        }
        $ordered = [];
        $emitted = [];
        while (!empty($ready)) {
            usort($ready, static fn(int $a, int $b): int => ($isDoneIdx[$a] <=> $isDoneIdx[$b]) ?: ($a <=> $b));
            $u = array_shift($ready);
            $ordered[] = $tasks[$u];
            $emitted[$u] = true;
            foreach ($adj[$u] ?? [] as $v) {
                $inDeg[$v]--;
                if ($inDeg[$v] === 0) $ready[] = $v;
            }
        }
        // Preserve original order for any cycle remainder.
        for ($i = 0; $i < $n; $i++) {
            if (!isset($emitted[$i])) $ordered[] = $tasks[$i];
        }
        return $ordered;
    }
}

if (!function_exists('ccrm_sync_task_write_blocked_by_prereqs')) {
    /**
     * Returns true when an incoming sync task payload attempts to mutate a locked
     * field on an existing non-Done task that still has unmet prerequisites.
     * Untouched tasks in a bulk push always return false.
     */
    function ccrm_sync_task_write_blocked_by_prereqs(\PDO $pdo, array $oldRow, array $incoming): bool {
        $lockedFieldChanged =
            (array_key_exists('status', $incoming) && (string)$incoming['status'] !== (string)($oldRow['status'] ?? ''))
            || (array_key_exists('title', $incoming) && (string)$incoming['title'] !== (string)($oldRow['title'] ?? ''))
            || (array_key_exists('description', $incoming) && (string)$incoming['description'] !== (string)($oldRow['description'] ?? ''))
            || (array_key_exists('deadline', $incoming) && (string)$incoming['deadline'] !== (string)($oldRow['deadline'] ?? ''))
            || (array_key_exists('priority', $incoming) && (string)$incoming['priority'] !== (string)($oldRow['priority'] ?? ''))
            || (array_key_exists('conclusion', $incoming) && trim((string)($incoming['conclusion'] ?? '')) !== trim((string)($oldRow['conclusion'] ?? '')))
            || (array_key_exists('acceptanceCriteria', $incoming) && ccrm_tc_encode_acceptance_criteria($incoming['acceptanceCriteria']) !== ccrm_tc_encode_acceptance_criteria($oldRow['acceptance_criteria_json'] ?? null));
        if (!$lockedFieldChanged) {
            return false;
        }
        $tid = trim((string)($incoming['id'] ?? ($oldRow['id'] ?? '')));
        return $tid !== '' && !empty(ccrm_task_open_prerequisites($pdo, $tid));
    }
}

if (!function_exists('ccrm_tc_format_task_node')) {
    function ccrm_tc_format_task_node(array $row, array $assigneesMap, array $specsMap): array {
        $tid = (string)$row['id'];
        return [
            'id' => $tid,
            'parent_task_id' => $row['parent_task_id'] ?? null,
            'title' => (string)($row['title'] ?? ''),
            'description' => (string)($row['description'] ?? ''),
            'priority' => (string)($row['priority'] ?? 'medium'),
            'status' => (string)($row['status'] ?? 'new'),
            'deadline' => (string)($row['deadline'] ?? ''),
            'deadline_time' => $row['deadline_time'] ?? null,
            'owner' => (string)($row['owner'] ?? ''),
            'assignees' => $assigneesMap[$tid] ?? [],
            'related_lead_id' => $row['related_lead_id'] ?? null,
            'related_project_id' => $row['related_project_id'] ?? null,
            'related_ticket_id' => $row['related_ticket_id'] ?? null,
            'related_agency_worker_id' => $row['related_agency_worker_id'] ?? null,
            'category' => $row['category'] ?? null,
            'requires_conclusion' => !empty($row['requires_conclusion']),
            'archived' => !empty($row['archived']),
            'external_source' => $row['external_source'] ?? null,
            'acceptance_criteria' => ccrm_tc_normalize_acceptance_criteria($row['acceptance_criteria_json'] ?? null),
            'dev_specs' => $specsMap[$tid] ?? [],
        ];
    }
}

if (!function_exists('ccrm_task_chain_get_graph')) {
    function ccrm_task_chain_get_graph(\PDO $pdo, array $scope, string $taskId): array {
        if (empty($scope['isAdmin']) && !ccrm_can($scope, 'tasks')) {
            return ['ok' => false, 'status' => 403, 'error' => 'Permission tasks required.'];
        }
        $taskId = trim($taskId);
        if ($taskId === '') {
            return ['ok' => false, 'status' => 400, 'error' => 'task_id is required.'];
        }
        $viewAll = !empty($scope['isAdmin']) || ccrm_can($scope, 'tasks.view_all');
        if (!$viewAll && !isset(ccrm_visible_task_ids($pdo, $scope, [$taskId])[$taskId])) {
            return ['ok' => false, 'status' => 403, 'error' => 'Forbidden: task is not visible to you.'];
        }

        $rootStmt = $pdo->prepare("SELECT * FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1");
        $rootStmt->execute([$taskId]);
        $rootRow = $rootStmt->fetch(\PDO::FETCH_ASSOC);
        if (!$rootRow) {
            return ['ok' => false, 'status' => 404, 'error' => 'Task not found.'];
        }

        // Ancestors breadcrumb
        $ancestors = [];
        $curP = trim((string)($rootRow['parent_task_id'] ?? ''));
        $seenAnc = [$taskId => true];
        while ($curP !== '' && !isset($seenAnc[$curP]) && count($ancestors) < CCRM_TASK_MAX_DEPTH) {
            $seenAnc[$curP] = true;
            $aStmt = $pdo->prepare("SELECT `id`, `title`, `status`, `parent_task_id` FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1");
            $aStmt->execute([$curP]);
            $aRow = $aStmt->fetch(\PDO::FETCH_ASSOC);
            if (!$aRow) break;
            if ($viewAll || isset(ccrm_visible_task_ids($pdo, $scope, [$curP])[$curP])) {
                array_unshift($ancestors, ['id' => (string)$aRow['id'], 'title' => (string)$aRow['title'], 'status' => (string)$aRow['status']]);
            }
            $curP = trim((string)($aRow['parent_task_id'] ?? ''));
        }

        // Recursive descendant subtasks (BFS)
        $descRows = [];
        $queue = [$taskId];
        $seenDesc = [$taskId => true];
        $cStmt = $pdo->prepare("SELECT * FROM `tasks` WHERE `parent_task_id` = ? AND " . ccrm_sql_real_tasks() . " ORDER BY `created_at` ASC, `id` ASC");
        while (!empty($queue)) {
            $pid = array_shift($queue);
            $cStmt->execute([$pid]);
            foreach ($cStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $cr) {
                $cid = (string)$cr['id'];
                if (isset($seenDesc[$cid])) continue;
                $seenDesc[$cid] = true;
                $descRows[$cid] = $cr;
                $queue[] = $cid;
            }
        }

        // Upstream prerequisites & downstream active dependents
        $upIds = [];
        $downIds = [];
        if (ccrm_table_exists($pdo, 'task_dependencies')) {
            $uStmt = $pdo->prepare("SELECT `prerequisite_task_id` FROM `task_dependencies` WHERE `task_id` = ?");
            $uStmt->execute([$taskId]);
            $upIds = array_map('strval', $uStmt->fetchAll(\PDO::FETCH_COLUMN) ?: []);
            $dStmt = $pdo->prepare("SELECT `task_id` FROM `task_dependencies` WHERE `prerequisite_task_id` = ?");
            $dStmt->execute([$taskId]);
            $downIds = array_map('strval', $dStmt->fetchAll(\PDO::FETCH_COLUMN) ?: []);
        }

        // Queued / fired chain rules anchored to or referencing root or any descendant subtask
        $ruleRows = [];
        $rulePrereqs = [];
        if (ccrm_table_exists($pdo, 'task_chain_rules')) {
            $treeTaskIds = array_values(array_unique(array_merge([$taskId], array_keys($descRows))));
            if (!$viewAll && count($treeTaskIds) > 1) {
                $treeVis = ccrm_visible_task_ids($pdo, $scope, $treeTaskIds);
                $treeTaskIds = array_values(array_filter($treeTaskIds, static fn($id) => $id === $taskId || isset($treeVis[$id])));
            }
            $tPh = implode(',', array_fill(0, count($treeTaskIds), '?'));
            $rStmt = $pdo->prepare(
                "SELECT DISTINCT r.* FROM `task_chain_rules` r
                   LEFT JOIN `task_chain_rule_prerequisites` p ON p.`rule_id` = r.`id`
                  WHERE r.`trigger_task_id` IN ({$tPh}) OR p.`prerequisite_task_id` IN ({$tPh})
                  ORDER BY r.`sort_order` ASC, r.`created_at` ASC"
            );
            $rStmt->execute(array_merge($treeTaskIds, $treeTaskIds));
            $ruleRows = $rStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [];
            if ($ruleRows) {
                $rIds = array_column($ruleRows, 'id');
                $ph = implode(',', array_fill(0, count($rIds), '?'));
                $prStmt = $pdo->prepare("SELECT `rule_id`, `prerequisite_task_id` FROM `task_chain_rule_prerequisites` WHERE `rule_id` IN ({$ph})");
                $prStmt->execute($rIds);
                foreach ($prStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $pr) {
                    $rulePrereqs[(string)$pr['rule_id']][] = (string)$pr['prerequisite_task_id'];
                }
            }
        }

        // Load related task rows for up/down/spawned
        $extraIds = array_values(array_unique(array_merge($upIds, $downIds, array_filter(array_column($ruleRows, 'spawned_task_id')))));
        $extraRows = [];
        if ($extraIds) {
            $ph = implode(',', array_fill(0, count($extraIds), '?'));
            $eStmt = $pdo->prepare("SELECT * FROM `tasks` WHERE `id` IN ({$ph}) AND " . ccrm_sql_real_tasks());
            $eStmt->execute($extraIds);
            foreach ($eStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $er) {
                $extraRows[(string)$er['id']] = $er;
            }
        }

        $allTaskIds = array_values(array_unique(array_merge([$taskId], array_keys($descRows), array_keys($extraRows))));
        $visSet = $viewAll ? array_fill_keys($allTaskIds, true) : ccrm_visible_task_ids($pdo, $scope, $allTaskIds);

        // Batch assignees
        $assigneesMap = [];
        if ($allTaskIds) {
            $ph = implode(',', array_fill(0, count($allTaskIds), '?'));
            $asStmt = $pdo->prepare("SELECT `task_id`, `user_name` FROM `task_assignees` WHERE `task_id` IN ({$ph})");
            $asStmt->execute($allTaskIds);
            foreach ($asStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $ar) {
                $assigneesMap[(string)$ar['task_id']][] = (string)$ar['user_name'];
            }
        }

        // Batch dev specs metadata
        $specsMap = [];
        $uid = (string)($scope['sessionUserId'] ?? '');
        if ($allTaskIds && ccrm_table_exists($pdo, 'dev_spec_links')) {
            $ph = implode(',', array_fill(0, count($allTaskIds), '?'));
            $spStmt = $pdo->prepare(
                "SELECT sl.`entity_id` AS `task_id`, s.`id`, s.`code`, s.`title`, s.`status`, s.`current_version`,
                        s.`client_id`, l.`name` AS `client_name`, s.`updated_at`
                   FROM `dev_spec_links` sl
                   JOIN `dev_specs` s ON s.`id` = sl.`spec_id`
                   LEFT JOIN `leads` l ON l.`id` = s.`client_id`
                  WHERE sl.`entity_type` = 'task' AND sl.`entity_id` IN ({$ph})
                  ORDER BY s.`updated_at` DESC"
            );
            $spStmt->execute($allTaskIds);
            $spRows = $spStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [];
            $reads = ccrm_dev_spec_read_state_map($pdo, $uid, array_values(array_unique(array_column($spRows, 'id'))));
            foreach ($spRows as $sr) {
                $sid = (string)$sr['id'];
                $ver = (int)$sr['current_version'];
                $seen = $reads[$sid] ?? 0;
                $sr['has_update'] = $seen < $ver && ($seen > 0 || $ver > 1);
                $sr['last_seen_version'] = $seen;
                $specsMap[(string)$sr['task_id']][] = ccrm_dev_spec_project_for_scope($sr, $scope);
            }
        }

        $subtasks = [];
        foreach ($descRows as $cid => $cr) {
            if (!isset($visSet[$cid])) continue;
            $subtasks[] = ccrm_tc_format_task_node($cr, $assigneesMap, $specsMap);
        }
        $prerequisites = [];
        foreach ($upIds as $uid2) {
            if (!isset($extraRows[$uid2]) || !isset($visSet[$uid2])) continue;
            $prerequisites[] = ccrm_tc_format_task_node($extraRows[$uid2], $assigneesMap, $specsMap);
        }
        $dependents = [];
        foreach ($downIds as $did) {
            if (!isset($extraRows[$did]) || !isset($visSet[$did])) continue;
            $dependents[] = ccrm_tc_format_task_node($extraRows[$did], $assigneesMap, $specsMap);
        }

        $rules = [];
        foreach ($ruleRows as $rr) {
            $rid = (string)$rr['id'];
            $rules[] = [
                'id' => $rid,
                'trigger_task_id' => (string)$rr['trigger_task_id'],
                'sort_order' => (int)$rr['sort_order'],
                'title' => (string)$rr['title'],
                'description' => (string)($rr['description'] ?? ''),
                'priority' => (string)$rr['priority'],
                'assignees' => json_decode((string)($rr['assignee_ids_json'] ?? '[]'), true) ?: [],
                'deadline_mode' => (string)$rr['deadline_mode'],
                'deadline_offset_days' => (int)$rr['deadline_offset_days'],
                'fixed_deadline' => $rr['fixed_deadline'] ?: null,
                'category' => $rr['category'] ?: null,
                'requires_conclusion' => !empty($rr['requires_conclusion']),
                'inherit_links' => !empty($rr['inherit_links']),
                'related_lead_id' => $rr['related_lead_id'] ?: null,
                'related_project_id' => $rr['related_project_id'] ?: null,
                'related_ticket_id' => $rr['related_ticket_id'] ?: null,
                'related_agency_worker_id' => $rr['related_agency_worker_id'] ?: null,
                'dev_spec_ids' => json_decode((string)($rr['dev_spec_ids_json'] ?? '[]'), true) ?: [],
                'acceptance_criteria' => ccrm_tc_normalize_acceptance_criteria($rr['acceptance_criteria_json'] ?? null),
                'subtasks_blueprint' => json_decode((string)($rr['subtasks_blueprint_json'] ?? '[]'), true) ?: [],
                'next_rules_blueprint' => json_decode((string)($rr['next_rules_blueprint_json'] ?? '[]'), true) ?: [],
                'prerequisite_task_ids' => $rulePrereqs[$rid] ?? [(string)$rr['trigger_task_id']],
                'fired_at' => $rr['fired_at'] ?: null,
                'spawned_task_id' => $rr['spawned_task_id'] ?: null,
                'spawned_task_status' => isset($rr['spawned_task_id'], $extraRows[$rr['spawned_task_id']]) ? (string)$extraRows[$rr['spawned_task_id']]['status'] : null,
            ];
        }

        $openPrereqsRaw = ccrm_task_open_prerequisites($pdo, $taskId);
        $openPrereqs = $openPrereqsRaw;
        if (!$viewAll && !empty($openPrereqsRaw)) {
            $opVis = ccrm_visible_task_ids($pdo, $scope, array_column($openPrereqsRaw, 'id'));
            $openPrereqs = array_values(array_filter($openPrereqsRaw, static fn($op) => isset($opVis[$op['id']])));
        }

        return [
            'ok' => true,
            'root' => ccrm_tc_format_task_node($rootRow, $assigneesMap, $specsMap),
            'ancestors' => $ancestors,
            'subtasks' => $subtasks,
            'prerequisites' => $prerequisites,
            'open_prerequisites' => $openPrereqs,
            'open_prerequisites_total' => count($openPrereqsRaw),
            'locked_by_prerequisites' => !empty($openPrereqsRaw),
            'dependents' => $dependents,
            'queued_followups' => $rules,
            'dev_specs' => $specsMap[$taskId] ?? [],
        ];
    }
}

if (!function_exists('ccrm_task_chain_batch_meta')) {
    /**
     * Lightweight badge metadata for task lists and drawers.
     *
     * @param string[] $taskIds
     */
    function ccrm_task_chain_batch_meta(\PDO $pdo, array $scope, array $taskIds): array {
        $taskIds = array_values(array_unique(array_filter(array_map('trim', array_map('strval', $taskIds)))));
        if (!$taskIds) {
            return ['ok' => true, 'meta' => []];
        }
        $states = ccrm_task_states_setting($pdo);
        $viewAll = !empty($scope['isAdmin']) || ccrm_can($scope, 'tasks.view_all');
        $meta = [];
        foreach ($taskIds as $id) {
            $meta[$id] = [
                'totalSubtasks' => 0,
                'openSubtasks' => 0,
                'totalPrerequisites' => 0,
                'openPrerequisites' => 0,
                'openPrerequisiteTitles' => [],
                'prerequisites' => [],
                'blockingTasks' => [],
                'queuedFollowups' => 0,
                'queuedFollowupTitles' => [],
                'devSpecsCount' => 0,
                'hasSpecUpdate' => false,
            ];
        }
        $ph = implode(',', array_fill(0, count($taskIds), '?'));

        // Direct children (subtasks)
        $subStmt = $pdo->prepare("SELECT `parent_task_id`, `status` FROM `tasks` WHERE `parent_task_id` IN ({$ph}) AND " . ccrm_sql_real_tasks());
        $subStmt->execute($taskIds);
        foreach ($subStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $r) {
            $pid = (string)$r['parent_task_id'];
            $meta[$pid]['totalSubtasks']++;
            if (!ccrm_task_status_is_done((string)$r['status'], $states)) {
                $meta[$pid]['openSubtasks']++;
            }
        }

        // Upstream prerequisites & downstream blocking relationships (RBAC-filtered titles)
        if (ccrm_table_exists($pdo, 'task_dependencies')) {
            $dStmt = $pdo->prepare(
                "SELECT d.`task_id`, d.`prerequisite_task_id`, t.`title`, t.`status`
                   FROM `task_dependencies` d
                   JOIN `tasks` t ON t.`id` = d.`prerequisite_task_id` AND " . ccrm_sql_real_tasks('t') . "
                  WHERE d.`task_id` IN ({$ph})"
            );
            $dStmt->execute($taskIds);
            $upRows = $dStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [];

            $bStmt = $pdo->prepare(
                "SELECT d.`prerequisite_task_id`, d.`task_id` AS `blocked_task_id`, t.`title`, t.`status`
                   FROM `task_dependencies` d
                   JOIN `tasks` t ON t.`id` = d.`task_id` AND " . ccrm_sql_real_tasks('t') . "
                  WHERE d.`prerequisite_task_id` IN ({$ph})"
            );
            $bStmt->execute($taskIds);
            $downRows = $bStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [];

            $visRelated = [];
            if (!$viewAll) {
                $relatedIds = array_values(array_unique(array_merge(
                    array_map(static fn($r) => (string)$r['prerequisite_task_id'], $upRows),
                    array_map(static fn($r) => (string)$r['blocked_task_id'], $downRows),
                )));
                if ($relatedIds) {
                    $visRelated = ccrm_visible_task_ids($pdo, $scope, $relatedIds);
                }
            }

            foreach ($upRows as $r) {
                $tid = (string)$r['task_id'];
                $pid = (string)$r['prerequisite_task_id'];
                $st = (string)$r['status'];
                $isDone = ccrm_task_status_is_done($st, $states);
                $meta[$tid]['totalPrerequisites']++;
                if (!$isDone) {
                    $meta[$tid]['openPrerequisites']++;
                }
                if ($viewAll || isset($visRelated[$pid])) {
                    if (!$isDone) {
                        $meta[$tid]['openPrerequisiteTitles'][] = (string)$r['title'];
                    }
                    $meta[$tid]['prerequisites'][] = [
                        'id' => $pid,
                        'title' => (string)$r['title'],
                        'status' => $st,
                        'isDone' => $isDone,
                    ];
                }
            }

            foreach ($downRows as $r) {
                $preId = (string)$r['prerequisite_task_id'];
                $blockedId = (string)$r['blocked_task_id'];
                if (!$viewAll && !isset($visRelated[$blockedId])) {
                    continue;
                }
                $st = (string)$r['status'];
                $meta[$preId]['blockingTasks'][] = [
                    'id' => $blockedId,
                    'title' => (string)$r['title'],
                    'status' => $st,
                    'isDone' => ccrm_task_status_is_done($st, $states),
                ];
            }
        }

        // Unfired follow-up rules (count + titles)
        if (ccrm_table_exists($pdo, 'task_chain_rules')) {
            $fStmt = $pdo->prepare(
                "SELECT `trigger_task_id`, `title` FROM `task_chain_rules`
                  WHERE `trigger_task_id` IN ({$ph}) AND `fired_at` IS NULL
                  ORDER BY `sort_order` ASC, `created_at` ASC"
            );
            $fStmt->execute($taskIds);
            foreach ($fStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $r) {
                $tid = (string)$r['trigger_task_id'];
                $meta[$tid]['queuedFollowups']++;
                $meta[$tid]['queuedFollowupTitles'][] = (string)$r['title'];
            }
        }

        // Linked dev specs + per-user update indicator
        $uid = (string)($scope['sessionUserId'] ?? '');
        if (ccrm_table_exists($pdo, 'dev_spec_links')) {
            $spStmt = $pdo->prepare(
                "SELECT sl.`entity_id`, s.`id` AS `spec_id`, s.`current_version`
                   FROM `dev_spec_links` sl
                   JOIN `dev_specs` s ON s.`id` = sl.`spec_id`
                  WHERE sl.`entity_type` = 'task' AND sl.`entity_id` IN ({$ph})"
            );
            $spStmt->execute($taskIds);
            $spRows = $spStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [];
            $reads = ccrm_dev_spec_read_state_map($pdo, $uid, array_values(array_unique(array_column($spRows, 'spec_id'))));
            foreach ($spRows as $r) {
                $tid = (string)$r['entity_id'];
                $sid = (string)$r['spec_id'];
                $ver = (int)$r['current_version'];
                $seen = $reads[$sid] ?? 0;
                $meta[$tid]['devSpecsCount']++;
                if ($seen < $ver && ($seen > 0 || $ver > 1)) {
                    $meta[$tid]['hasSpecUpdate'] = true;
                }
            }
        }

        return ['ok' => true, 'meta' => $meta];
    }
}

if (!function_exists('ccrm_advanced_task_save')) {
    /**
     * Atomically creates or updates a root task, its recursive subtask tree,
     * upstream prerequisites, downstream queued follow-up rules (with multi-prerequisite fan-in),
     * and linked developer specifications.
     */
    function ccrm_advanced_task_save(\PDO $pdo, array $scope, array $user, array $payload): array {
        if (empty($scope['isAdmin']) && !ccrm_can($scope, 'tasks', 'edit')) {
            return ['ok' => false, 'status' => 403, 'error' => 'Permission tasks (edit) required.'];
        }
        $rootIn = is_array($payload['root'] ?? null) ? $payload['root'] : [];
        $title = trim((string)($rootIn['title'] ?? ''));
        if ($title === '') {
            return ['ok' => false, 'status' => 400, 'error' => 'Root task title is required.'];
        }
        $actorName = (string)($user['name'] ?? '');
        $actorId = (string)($user['id'] ?? '');
        $hasPeople = ccrm_task_people_ready($pdo);
        $openState = ccrm_tc_default_open_state($pdo);
        $canManageSpecs = ccrm_dev_spec_can_manage($scope);
        $canEditTickets = !empty($scope['isAdmin']) || ccrm_can($scope, 'tickets', 'edit');
        $viewAll = !empty($scope['isAdmin']) || ccrm_can($scope, 'tasks.view_all');

        $origRootId = trim((string)($rootIn['id'] ?? ''));
        $rootId = $origRootId;
        $isNew = ($rootId === '' || str_starts_with($rootId, 'tmp-'));
        if ($isNew) {
            $rootId = 'task-' . bin2hex(random_bytes(8));
        }

        // Snapshot existing descendant IDs before saving (used to validate explicit subtask detach).
        $existingDescendantIds = [];
        if (!$isNew) {
            $dQueue = [$rootId];
            $dSeen = [$rootId => true];
            $dStmt = $pdo->prepare("SELECT `id` FROM `tasks` WHERE `parent_task_id` = ? AND " . ccrm_sql_real_tasks());
            while (!empty($dQueue)) {
                $dpid = array_shift($dQueue);
                $dStmt->execute([$dpid]);
                foreach ($dStmt->fetchAll(\PDO::FETCH_COLUMN) ?: [] as $dcid) {
                    $dcid = (string)$dcid;
                    if (isset($dSeen[$dcid])) continue;
                    $dSeen[$dcid] = true;
                    $existingDescendantIds[$dcid] = true;
                    $dQueue[] = $dcid;
                }
            }
        }

        // Pre-validate visibility for existing dirty prerequisites and explicitly detached subtasks.
        $prereqsIn = array_key_exists('prerequisites', $payload) && is_array($payload['prerequisites'])
            ? $payload['prerequisites']
            : null;
        $detachedIn = array_key_exists('detached_subtask_ids', $payload) && is_array($payload['detached_subtask_ids'])
            ? array_values(array_unique(array_filter(array_map('trim', array_map('strval', $payload['detached_subtask_ids'])))))
            : [];
        if (!$viewAll) {
            $checkIds = [];
            if ($prereqsIn !== null) {
                foreach ($prereqsIn as $pn) {
                    if (!is_array($pn) || empty($pn['dirty'])) continue;
                    $pid = trim((string)($pn['id'] ?? ''));
                    if ($pid !== '' && !str_starts_with($pid, 'tmp-')) {
                        $checkIds[] = $pid;
                    }
                }
            }
            foreach ($detachedIn as $did) {
                if ($did !== '' && !str_starts_with($did, 'tmp-') && isset($existingDescendantIds[$did])) {
                    $checkIds[] = $did;
                }
            }
            if ($checkIds) {
                $checkIds = array_values(array_unique($checkIds));
                $visCheck = ccrm_visible_task_ids($pdo, $scope, $checkIds);
                foreach ($checkIds as $cid) {
                    if (!isset($visCheck[$cid])) {
                        return ['ok' => false, 'status' => 403, 'error' => 'Forbidden: task is not visible to you.'];
                    }
                }
            }
        }

        $owns = !$pdo->inTransaction();
        $completedIds = [];
        try {
            if ($owns) {
                $pdo->beginTransaction();
            }
            $states = ccrm_task_states_setting($pdo);

            $upsertTask = static function (array $node, ?string $parentTaskId, array $inherited, string $tempToRealMapKey = '') use (
                $pdo, $hasPeople, $openState, $actorName, $actorId, $canManageSpecs, $canEditTickets, $states, &$completedIds
            ): string {
                $rawId = trim((string)($node['id'] ?? ''));
                $isNodeNew = ($rawId === '' || str_starts_with($rawId, 'tmp-'));
                $tid = $isNodeNew ? ('task-' . bin2hex(random_bytes(8))) : $rawId;
                $oldStatus = null;
                $existingParentId = null;
                if (!$isNodeNew) {
                    $chk = $pdo->prepare("SELECT `status`, `parent_task_id` FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1");
                    $chk->execute([$tid]);
                    $found = $chk->fetch(\PDO::FETCH_ASSOC);
                    if (!$found) {
                        $isNodeNew = true;
                    } else {
                        $oldStatus = (string)$found['status'];
                        $existingParentId = ($found['parent_task_id'] !== null && trim((string)$found['parent_task_id']) !== '')
                            ? trim((string)$found['parent_task_id'])
                            : null;
                    }
                }
                $effectiveParentId = ($parentTaskId === '__KEEP__') ? $existingParentId : $parentTaskId;
                if ($effectiveParentId !== null && $effectiveParentId !== '' && $parentTaskId !== '__KEEP__' && ccrm_task_parent_would_cycle($pdo, $isNodeNew ? '' : $tid, $effectiveParentId)) {
                    throw new \InvalidArgumentException('Subtask hierarchy would create a cycle or exceed max depth ' . CCRM_TASK_MAX_DEPTH . '.');
                }
                $tTitle = mb_substr(trim((string)($node['title'] ?? 'Untitled task')), 0, 255);
                if ($tTitle === '') $tTitle = 'Untitled task';
                $tDesc = (string)($node['description'] ?? '');
                $tPrio = in_array((string)($node['priority'] ?? ''), ['low', 'medium', 'high'], true) ? (string)$node['priority'] : 'medium';
                $tDeadline = (!empty($node['deadline']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$node['deadline']))
                    ? (string)$node['deadline']
                    : (string)($inherited['deadline'] ?? date('Y-m-d'));
                $tTime = !empty($node['deadline_time']) ? mb_substr((string)$node['deadline_time'], 0, 10) : null;
                $tStatus = !empty($node['status']) ? (string)$node['status'] : ($oldStatus ?? $openState);
                $inherit = !array_key_exists('inherit_links', $node) || !empty($node['inherit_links']);

                $leadId = array_key_exists('related_lead_id', $node)
                    ? ($node['related_lead_id'] ?: null)
                    : ($inherit ? ($inherited['related_lead_id'] ?? null) : null);
                $projId = array_key_exists('related_project_id', $node)
                    ? ($node['related_project_id'] ?: null)
                    : ($inherit ? ($inherited['related_project_id'] ?? null) : null);
                $tckId = array_key_exists('related_ticket_id', $node)
                    ? ($node['related_ticket_id'] ?: null)
                    : ($inherit ? ($inherited['related_ticket_id'] ?? null) : null);
                $awId = array_key_exists('related_agency_worker_id', $node)
                    ? ($node['related_agency_worker_id'] ?: null)
                    : ($inherit ? ($inherited['related_agency_worker_id'] ?? null) : null);

                $assignees = is_array($node['assignees'] ?? ($node['assignedUsers'] ?? null)) ? ($node['assignees'] ?? $node['assignedUsers']) : [];
                $resolvedAssignees = ccrm_tc_resolve_assignees($pdo, $assignees);
                $ownerName = $resolvedAssignees ? $resolvedAssignees[0]['name'] : (!empty($node['owner']) ? (string)$node['owner'] : $actorName);
                $ownerId = $resolvedAssignees ? $resolvedAssignees[0]['id'] : ($actorId !== '' ? $actorId : null);
                $cat = isset($node['category']) && trim((string)$node['category']) !== '' ? mb_substr(trim((string)$node['category']), 0, 100) : null;
                $reqConc = !empty($node['requires_conclusion']) ? 1 : 0;
                $hasAc = array_key_exists('acceptance_criteria', $node);
                $acJson = $hasAc ? ccrm_tc_encode_acceptance_criteria($node['acceptance_criteria']) : null;

                if ($isNodeNew) {
                    if ($hasPeople) {
                        $pdo->prepare(
                            "/* recurring-template: creates normal task or subtask */ INSERT INTO `tasks` (`id`, `parent_task_id`, `title`, `description`, `priority`, `deadline`, `deadline_time`, `status`, `owner`, `owner_id`, `created_by`, `created_by_id`, `related_lead_id`, `related_project_id`, `related_ticket_id`, `related_agency_worker_id`, `requires_conclusion`, `category`, `acceptance_criteria_json`, `created_at`)
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())"
                        )->execute([$tid, $effectiveParentId ?: null, $tTitle, $tDesc, $tPrio, $tDeadline, $tTime, $tStatus, $ownerName, $ownerId, $actorName, $actorId !== '' ? $actorId : null, $leadId, $projId, $canEditTickets ? $tckId : null, $awId, $reqConc, $cat, $acJson]);
                    } else {
                        $pdo->prepare(
                            "/* recurring-template: creates normal task or subtask */ INSERT INTO `tasks` (`id`, `parent_task_id`, `title`, `description`, `priority`, `deadline`, `deadline_time`, `status`, `owner`, `created_by`, `related_lead_id`, `related_project_id`, `related_ticket_id`, `related_agency_worker_id`, `requires_conclusion`, `category`, `acceptance_criteria_json`, `created_at`)
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())"
                        )->execute([$tid, $effectiveParentId ?: null, $tTitle, $tDesc, $tPrio, $tDeadline, $tTime, $tStatus, $ownerName, $actorName, $leadId, $projId, $canEditTickets ? $tckId : null, $awId, $reqConc, $cat, $acJson]);
                    }
                    ccrm_record_task_created($pdo, $tid, $actorName !== '' ? $actorName : 'System');
                } else {
                    $pdo->prepare(
                        "UPDATE `tasks` /* recurring-template: guarded by ccrm_sql_real_tasks() below */
                            SET `parent_task_id` = ?, `title` = ?, `description` = ?, `priority` = ?,
                                `deadline` = ?, `deadline_time` = ?, `status` = ?, `owner` = ?,
                                `related_lead_id` = ?, `related_project_id` = ?,
                                `related_ticket_id` = IF(? = 1, ?, `related_ticket_id`),
                                `related_agency_worker_id` = ?, `requires_conclusion` = ?, `category` = ?,
                                `acceptance_criteria_json` = IF(? = 1, ?, `acceptance_criteria_json`)
                          WHERE `id` = ? AND " . ccrm_sql_real_tasks()
                    )->execute([
                        $effectiveParentId ?: null, $tTitle, $tDesc, $tPrio, $tDeadline, $tTime, $tStatus, $ownerName,
                        $leadId, $projId, $canEditTickets ? 1 : 0, $tckId, $awId, $reqConc, $cat, $hasAc ? 1 : 0, $acJson, $tid,
                    ]);
                }

                if ($canEditTickets && $tckId) {
                    $pdo->prepare("INSERT IGNORE INTO `ticket_task_links` (`ticket_id`, `task_id`, `sync_mode`, `created_at`) VALUES (?, ?, 'auto_resolve', NOW())")->execute([$tckId, $tid]);
                    ccrm_bump_version($pdo, 'tickets', $tckId);
                }

                if (!empty($assignees) || $isNodeNew) {
                    $pdo->prepare("DELETE FROM `task_assignees` WHERE `task_id` = ?")->execute([$tid]);
                    ccrm_tc_insert_assignees($pdo, $tid, $assignees, $ownerName);
                }

                if ($canManageSpecs && array_key_exists('dev_spec_ids', $node) && is_array($node['dev_spec_ids'])) {
                    $specIds = array_values(array_unique(array_filter(array_map('strval', $node['dev_spec_ids']))));
                    if ($inherit && !empty($inherited['dev_spec_ids']) && $isNodeNew) {
                        $specIds = array_values(array_unique(array_merge($inherited['dev_spec_ids'], $specIds)));
                    }
                    $pdo->prepare("DELETE FROM `dev_spec_links` WHERE `entity_type` = 'task' AND `entity_id` = ?")->execute([$tid]);
                    ccrm_tc_link_specs($pdo, $tid, $specIds, $actorName, $actorId);
                } elseif ($canManageSpecs && $isNodeNew && $inherit && !empty($inherited['dev_spec_ids'])) {
                    ccrm_tc_link_specs($pdo, $tid, $inherited['dev_spec_ids'], $actorName, $actorId);
                }

                if (!$isNodeNew && $oldStatus !== null && !ccrm_task_status_is_done($oldStatus, $states) && ccrm_task_status_is_done($tStatus, $states)) {
                    $completedIds[] = $tid;
                }
                return $tid;
            };

            $rootIn['id'] = $isNew ? $rootId : $rootId;
            $savedRootId = $upsertTask($rootIn, $rootIn['parent_task_id'] ?? null, []);
            $idMap = [$rootIn['id'] => $savedRootId];
            if ($origRootId !== '') {
                $idMap[$origRootId] = $savedRootId;
            }
            if (!empty($payload['root_temp_id'])) {
                $idMap[(string)$payload['root_temp_id']] = $savedRootId;
            }

            $rootSpecs = is_array($rootIn['dev_spec_ids'] ?? null) ? $rootIn['dev_spec_ids'] : [];
            $rootInherit = [
                'deadline' => $rootIn['deadline'] ?? date('Y-m-d'),
                'related_lead_id' => $rootIn['related_lead_id'] ?? null,
                'related_project_id' => $rootIn['related_project_id'] ?? null,
                'related_ticket_id' => $rootIn['related_ticket_id'] ?? null,
                'related_agency_worker_id' => $rootIn['related_agency_worker_id'] ?? null,
                'dev_spec_ids' => $rootSpecs,
            ];

            // Save recursive subtasks list (topologically sorted parents before children)
            $subtasksIn = is_array($payload['subtasks'] ?? null) ? $payload['subtasks'] : [];
            $savedSubtaskIds = [];
            $remaining = $subtasksIn;
            $passes = 0;
            while (!empty($remaining) && $passes < CCRM_TASK_MAX_DEPTH + 2) {
                $nextRemaining = [];
                $progressed = false;
                foreach ($remaining as $st) {
                    if (!is_array($st)) continue;
                    $rawParent = trim((string)($st['parent_task_id'] ?? $savedRootId));
                    $resolvedParent = $idMap[$rawParent] ?? ($rawParent === '' ? $savedRootId : $rawParent);
                    // Defer if parent is an unsaved tmp-* not yet mapped
                    if (str_starts_with($resolvedParent, 'tmp-')) {
                        $nextRemaining[] = $st;
                        continue;
                    }
                    $oldTmp = (string)($st['id'] ?? '');
                    $realSubId = $upsertTask($st, $resolvedParent, $rootInherit);
                    $savedSubtaskIds[] = $realSubId;
                    if ($oldTmp !== '') {
                        $idMap[$oldTmp] = $realSubId;
                    }
                    $progressed = true;
                }
                if (!$progressed) {
                    break;
                }
                $remaining = $nextRemaining;
                $passes++;
            }
            if (!empty($remaining)) {
                throw new \InvalidArgumentException('Unresolved subtask parent_task_id — ensure every tmp-* parent_task_id matches root.id or an earlier subtask id.');
            }

            // Explicit subtask detach (UPDATE parent_task_id = NULL; never DELETE FROM tasks)
            if (!empty($detachedIn) && !$isNew) {
                $detStmt = $pdo->prepare(
                    "UPDATE `tasks` /* recurring-template: guarded by ccrm_sql_real_tasks() */
                        SET `parent_task_id` = NULL
                      WHERE `id` = ? AND " . ccrm_sql_real_tasks()
                );
                foreach ($detachedIn as $did) {
                    if ($did === '' || str_starts_with($did, 'tmp-') || !isset($existingDescendantIds[$did])) {
                        continue;
                    }
                    $detStmt->execute([$did]);
                }
            }

            // Reconcile upstream prerequisites (supports on-spot tmp-* creation & safe dirty edits)
            $hasPrereqIds = array_key_exists('prerequisite_task_ids', $payload) && is_array($payload['prerequisite_task_ids']);
            if ($prereqsIn !== null || $hasPrereqIds) {
                $wantPrereqs = [];
                if ($hasPrereqIds) {
                    foreach ($payload['prerequisite_task_ids'] as $rawPid) {
                        $p = trim((string)$rawPid);
                        if ($p !== '') $wantPrereqs[] = $p;
                    }
                }
                if ($prereqsIn !== null) {
                    foreach ($prereqsIn as $preNode) {
                        if (!is_array($preNode)) continue;
                        $rawPreId = trim((string)($preNode['id'] ?? ''));
                        if ($rawPreId === '' || str_starts_with($rawPreId, 'tmp-')) {
                            $preTitle = trim((string)($preNode['title'] ?? ''));
                            if ($preTitle === '') {
                                throw new \InvalidArgumentException('Prerequisite task title is required.');
                            }
                            $realPreId = $upsertTask($preNode, null, $rootInherit);
                            if ($rawPreId !== '') {
                                $idMap[$rawPreId] = $realPreId;
                            }
                            $wantPrereqs[] = $realPreId;
                        } else {
                            if (!empty($preNode['dirty'])) {
                                $upsertTask($preNode, '__KEEP__', []);
                            }
                            $wantPrereqs[] = $rawPreId;
                        }
                    }
                }
                $wantPrereqs = array_values(array_unique(array_filter(array_map('trim', $wantPrereqs))));
                $pdo->prepare("DELETE FROM `task_dependencies` WHERE `task_id` = ?")->execute([$savedRootId]);
                $insDep = $pdo->prepare("INSERT IGNORE INTO `task_dependencies` (`id`, `task_id`, `prerequisite_task_id`, `created_by`) VALUES (?, ?, ?, ?)");
                foreach ($wantPrereqs as $pid) {
                    $realPid = $idMap[$pid] ?? $pid;
                    if ($realPid === $savedRootId || ccrm_task_dep_would_cycle($pdo, $savedRootId, $realPid)) {
                        throw new \InvalidArgumentException('Prerequisite dependency would create a cycle.');
                    }
                    $insDep->execute(['tdep-' . bin2hex(random_bytes(8)), $savedRootId, $realPid, $actorName]);
                }
            }

            // Optional per-subtask prerequisites (resolved via $idMap so tmp-* IDs work across the graph)
            $insSubDep = $pdo->prepare("INSERT IGNORE INTO `task_dependencies` (`id`, `task_id`, `prerequisite_task_id`, `created_by`) VALUES (?, ?, ?, ?)");
            foreach ($subtasksIn as $st) {
                if (!is_array($st) || empty($st['prerequisite_task_ids']) || !is_array($st['prerequisite_task_ids'])) {
                    continue;
                }
                $rawSubId = trim((string)($st['id'] ?? ''));
                $realSubId = $idMap[$rawSubId] ?? $rawSubId;
                if ($realSubId === '' || str_starts_with($realSubId, 'tmp-')) {
                    continue;
                }
                foreach ($st['prerequisite_task_ids'] as $rawSubPre) {
                    $p = trim((string)$rawSubPre);
                    if ($p === '') continue;
                    $realSubPre = $idMap[$p] ?? $p;
                    if ($realSubPre === $realSubId || ccrm_task_dep_would_cycle($pdo, $realSubId, $realSubPre)) {
                        throw new \InvalidArgumentException('Subtask prerequisite dependency would create a cycle.');
                    }
                    $insSubDep->execute(['tdep-' . bin2hex(random_bytes(8)), $realSubId, $realSubPre, $actorName]);
                }
            }

            // Hard-lock check: refuse completing any task whose prerequisites are still open
            foreach ($completedIds as $cid) {
                $openPre = ccrm_task_open_prerequisites($pdo, $cid);
                if (!empty($openPre)) {
                    if ($owns && $pdo->inTransaction()) {
                        $pdo->rollBack();
                    }
                    $titles = array_column($openPre, 'title');
                    return [
                        'ok' => false,
                        'status' => 409,
                        'error' => 'Task is locked until prerequisite(s) are completed: ' . implode(', ', $titles),
                        'open_prerequisites' => $openPre,
                    ];
                }
            }

            // Reconcile unfired queued follow-up rules for root & saved subtasks (never touch already-fired rules)
            if (array_key_exists('queued_followups', $payload) && is_array($payload['queued_followups'])) {
                $allowedAnchorIds = array_values(array_unique(array_merge([$savedRootId], $savedSubtaskIds)));
                $allowedAnchorSet = array_flip($allowedAnchorIds);
                $keepIds = [];
                foreach ($payload['queued_followups'] as $idx => $rData) {
                    if (!is_array($rData) || trim((string)($rData['title'] ?? '')) === '') continue;
                    $rData['sort_order'] = $idx;
                    $rId = (string)($rData['id'] ?? '');
                    if ($rId === '' || str_starts_with($rId, 'tmp-')) {
                        unset($rData['id']);
                    }
                    $rawAnchor = trim((string)($rData['trigger_task_id'] ?? ''));
                    $resolvedAnchor = $rawAnchor !== '' ? ($idMap[$rawAnchor] ?? $rawAnchor) : $savedRootId;
                    $anchorId = isset($allowedAnchorSet[$resolvedAnchor]) ? $resolvedAnchor : $savedRootId;
                    $prereqIds = is_array($rData['prerequisite_task_ids'] ?? null) && !empty($rData['prerequisite_task_ids'])
                        ? $rData['prerequisite_task_ids']
                        : [$anchorId];
                    $mappedPrereqs = array_map(static fn($x) => $idMap[(string)$x] ?? (string)$x, $prereqIds);
                    $savedRuleId = ccrm_tc_insert_rule_with_prereqs($pdo, $rData, $anchorId, $mappedPrereqs, $actorName, $actorId);
                    $keepIds[] = $savedRuleId;
                }
                $anchorPh = implode(',', array_fill(0, count($allowedAnchorIds), '?'));
                if ($keepIds) {
                    $ph = implode(',', array_fill(0, count($keepIds), '?'));
                    $pdo->prepare("DELETE FROM `task_chain_rules` WHERE `trigger_task_id` IN ({$anchorPh}) AND `fired_at` IS NULL AND `id` NOT IN ({$ph})")
                        ->execute(array_merge($allowedAnchorIds, $keepIds));
                } else {
                    $pdo->prepare("DELETE FROM `task_chain_rules` WHERE `trigger_task_id` IN ({$anchorPh}) AND `fired_at` IS NULL")
                        ->execute($allowedAnchorIds);
                }
            }

            ccrm_tc_bump_data_version($pdo);
            if ($owns) {
                $pdo->commit();
                ccrm_flush_data_version($pdo);
            }
        } catch (\InvalidArgumentException $e) {
            if ($owns && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            return ['ok' => false, 'status' => 400, 'error' => $e->getMessage()];
        } catch (\Throwable $e) {
            if ($owns && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            return ['ok' => false, 'status' => 500, 'error' => 'Failed to save advanced task: ' . $e->getMessage()];
        }

        // Fire chain hooks for any task transitioned to Done during save
        $spawned = [];
        foreach ($completedIds as $cid) {
            $res = ccrm_task_chain_on_done($pdo, $cid, $user);
            if (!empty($res['spawned'])) {
                $spawned = array_merge($spawned, $res['spawned']);
            }
        }

        $graph = ccrm_task_chain_get_graph($pdo, $scope, $savedRootId);
        $graph['saved_task_id'] = $savedRootId;
        $graph['id_map'] = $idMap;
        $graph['spawned_tasks'] = $spawned;
        return $graph;
    }
}

if (!function_exists('ccrm_task_dep_remove')) {
    function ccrm_task_dep_remove(\PDO $pdo, string $taskId, string $prereqId): void {
        $pdo->prepare("DELETE FROM `task_dependencies` WHERE `task_id` = ? AND `prerequisite_task_id` = ?")
            ->execute([trim($taskId), trim($prereqId)]);
        ccrm_tc_bump_data_version($pdo);
    }
}

if (!function_exists('ccrm_task_chain_rule_delete')) {
    /** @return array{ok:bool,status?:int,error?:string,id?:string} */
    function ccrm_task_chain_rule_delete(\PDO $pdo, string $ruleId): array {
        $ruleId = trim($ruleId);
        $chk = $pdo->prepare("SELECT `fired_at` FROM `task_chain_rules` WHERE `id` = ? LIMIT 1");
        $chk->execute([$ruleId]);
        if ($chk->fetchColumn()) {
            return ['ok' => false, 'status' => 409, 'error' => 'Cannot delete a chain rule that has already fired.'];
        }
        $pdo->prepare("DELETE FROM `task_chain_rules` WHERE `id` = ? AND `fired_at` IS NULL")->execute([$ruleId]);
        ccrm_tc_bump_data_version($pdo);
        return ['ok' => true, 'id' => $ruleId];
    }
}

if (!function_exists('ccrm_task_complete_with_subtasks')) {
    function ccrm_task_complete_with_subtasks(\PDO $pdo, array $scope, array $user, string $taskId, bool $includeSubtasks = false): array {
        if (empty($scope['isAdmin']) && !ccrm_can($scope, 'tasks', 'edit')) {
            return ['ok' => false, 'status' => 403, 'error' => 'Permission tasks (edit) required.'];
        }
        $taskId = trim($taskId);
        $viewAll = !empty($scope['isAdmin']) || ccrm_can($scope, 'tasks.view_all');
        if (!$viewAll && !isset(ccrm_visible_task_ids($pdo, $scope, [$taskId])[$taskId])) {
            return ['ok' => false, 'status' => 403, 'error' => 'Forbidden.'];
        }
        $openPre = ccrm_task_open_prerequisites($pdo, $taskId);
        if (!empty($openPre)) {
            $titles = array_column($openPre, 'title');
            if (!$viewAll) {
                $opVis = ccrm_visible_task_ids($pdo, $scope, array_column($openPre, 'id'));
                $openPreVisible = array_values(array_filter($openPre, static fn($op) => isset($opVis[$op['id']])));
                $titles = array_column($openPreVisible, 'title');
                $openPre = $openPreVisible;
            }
            $msg = $titles
                ? 'Task is locked until prerequisite(s) are completed: ' . implode(', ', $titles)
                : 'Task is locked until prerequisite(s) are completed.';
            return [
                'ok' => false,
                'status' => 409,
                'error' => $msg,
                'open_prerequisites' => $openPre,
            ];
        }
        $doneState = ccrm_tc_default_done_state($pdo);
        $states = ccrm_task_states_setting($pdo);
        $actorName = (string)($user['name'] ?? '');
        $now = date('Y-m-d H:i');

        $toComplete = [$taskId];
        if ($includeSubtasks) {
            $queue = [$taskId];
            $seen = [$taskId => true];
            $cStmt = $pdo->prepare("SELECT `id`, `status` FROM `tasks` WHERE `parent_task_id` = ? AND " . ccrm_sql_real_tasks());
            while (!empty($queue)) {
                $pid = array_shift($queue);
                $cStmt->execute([$pid]);
                foreach ($cStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $cr) {
                    $cid = (string)$cr['id'];
                    if (isset($seen[$cid])) continue;
                    $seen[$cid] = true;
                    $queue[] = $cid;
                    if (!ccrm_task_status_is_done((string)$cr['status'], $states)) {
                        $toComplete[] = $cid;
                    }
                }
            }
        }
        if (!$viewAll) {
            $vis = ccrm_visible_task_ids($pdo, $scope, $toComplete);
            $toComplete = array_values(array_filter($toComplete, static fn($id) => isset($vis[$id])));
        }

        $completedNow = [];
        $upd = $pdo->prepare("UPDATE `tasks` SET `status` = ?, `completed_by` = ?, `completed_at` = ? WHERE `id` = ? AND " . ccrm_sql_real_tasks());
        foreach (array_reverse($toComplete) as $tid) {
            $curStmt = $pdo->prepare("SELECT `status` FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1");
            $curStmt->execute([$tid]);
            $curSt = $curStmt->fetchColumn();
            if ($curSt === false || ccrm_task_status_is_done((string)$curSt, $states)) {
                continue;
            }
            $upd->execute([$doneState, $actorName, $now, $tid]);
            ccrm_record_task_changes($pdo, $tid, ['status' => (string)$curSt], ['status' => $doneState], $actorName);
            $completedNow[] = $tid;
        }

        $spawned = [];
        $unblocked = [];
        foreach ($completedNow as $tid) {
            $r = ccrm_task_chain_on_done($pdo, $tid, $user);
            $spawned = array_merge($spawned, $r['spawned']);
            $unblocked = array_merge($unblocked, $r['unblocked']);
        }
        if ($completedNow) {
            ccrm_tc_bump_data_version($pdo);
        }
        return [
            'ok' => true,
            'completed_task_ids' => $completedNow,
            'done_status' => $doneState,
            'spawned_tasks' => $spawned,
            'unblocked_task_ids' => array_values(array_unique($unblocked)),
        ];
    }
}
