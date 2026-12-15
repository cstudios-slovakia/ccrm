<?php
/**
 * Leads without movement ("quiet leads"): server side.
 *
 * THE RULE MUST STAY EQUIVALENT TO src/utils/quietLeads.ts (computeQuietLeads), which draws the
 * list in My Tasks. Here it feeds the bell notification and the daily digest line. Change one,
 * change the other.
 *
 *   - Movement = the newest of the lead's visible timeline events, its newest `notes` row
 *     (created_at / updated_at), the newest task created for or completed on it, and its creation
 *     date as the fallback. Never `leads.updated_at`.
 *   - Which leads: not a client (`client-*` id or adjustment > 0), stage not closed
 *     (lost / rejected / accepted / won / client, or a stage in the "closed" group, or a sub-stage
 *     of one), not snoozed (`stale_snooze_until` > today).
 *   - Quiet: whole days since the newest movement >= the setting `LEAD_QUIET_DAYS` (0 / unset = off).
 *   - Whose: owner and assigned employees (user names). A lead with nobody on it is listed in the
 *     app for everyone who sees leads and counted separately in their daily digest ("2 with no
 *     owner"); it has no bell.
 *
 * Columns (leads): `stale_snooze_until` DATE NULL (the first day the lead may show as quiet again;
 * shared, set by api/lead_quiet.php) and `stale_notified_sig` VARCHAR(64) NULL (what the last bell was
 * sent for: "<newest movement>|<snooze end>"). New movement or an ended snooze changes the signature,
 * which is what lets the bell fire again for the next quiet period. Neither is ever written by
 * sync.php, and neither is a timeline entry: a snooze must not count as movement.
 *
 * Every function is guarded: `php kprnq update` can load api/ and public/api/ in one process.
 */

if (!function_exists('ccrm_lead_quiet_normalize_days')) {
    /** A positive whole number of days (max 3650), or 0 for "off". */
    function ccrm_lead_quiet_normalize_days($raw): int {
        $n = (int)(is_numeric($raw) ? $raw : 0);
        return $n <= 0 ? 0 : min($n, 3650);
    }
}

if (!function_exists('ccrm_lead_quiet_snooze_choices')) {
    /** The snooze periods the app offers, in days (QUIET_SNOOZE_DAYS in quietLeads.ts). */
    function ccrm_lead_quiet_snooze_choices(): array {
        return [7, 14, 21, 28];
    }
}

if (!function_exists('ccrm_lead_quiet_days')) {
    /** The "Remind after N days without movement" setting; 0 = off. */
    function ccrm_lead_quiet_days(PDO $pdo): int {
        try {
            $q = $pdo->prepare("SELECT `value` FROM `system_settings` WHERE `key` = 'LEAD_QUIET_DAYS' LIMIT 1");
            $q->execute();
            return ccrm_lead_quiet_normalize_days($q->fetchColumn());
        } catch (\Throwable $e) {
            return 0;
        }
    }
}

if (!function_exists('ccrm_lead_quiet_heal')) {
    /**
     * Add the two columns (idempotent). Called by ccrm_apply_migrations() and, as the
     * pre-transaction healing, by sync.php before beginTransaction() (never inside a transaction:
     * MySQL commits on DDL).
     */
    function ccrm_lead_quiet_heal(PDO $pdo): void {
        try {
            if (!ccrm_table_exists($pdo, 'leads')) {
                return;
            }
            if (!ccrm_column_exists($pdo, 'leads', 'stale_snooze_until')) {
                $pdo->exec("ALTER TABLE `leads` ADD COLUMN `stale_snooze_until` DATE NULL COMMENT 'Quiet-lead reminder snoozed until this day (shared per lead); not a timeline entry'");
            }
            if (!ccrm_column_exists($pdo, 'leads', 'stale_notified_sig')) {
                $pdo->exec("ALTER TABLE `leads` ADD COLUMN `stale_notified_sig` VARCHAR(64) NULL COMMENT 'What the last quiet-lead bell was sent for: newest movement | snooze end'");
            }
        } catch (\Throwable $e) {
            error_log('[ccrm lead quiet] heal failed: ' . $e->getMessage());
        }
    }
}

if (!function_exists('ccrm_lead_quiet_stamp')) {
    /** "YYYY-MM-DD HH:MM" (or "" when unreadable): seconds and a "T" separator dropped, so stamps compare as text. */
    function ccrm_lead_quiet_stamp($value): string {
        $s = substr(str_replace('T', ' ', trim((string)$value)), 0, 16);
        return preg_match('/^\d{4}-\d{2}-\d{2}/', $s) ? $s : '';
    }
}

if (!function_exists('ccrm_lead_quiet_day')) {
    /** Calendar day number of "YYYY-MM-DD..." or null. */
    function ccrm_lead_quiet_day($value): ?int {
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})/', trim((string)$value), $m)) {
            return null;
        }
        return (int)floor(gmmktime(0, 0, 0, (int)$m[2], (int)$m[3], (int)$m[1]) / 86400);
    }
}

if (!function_exists('ccrm_lead_quiet_is_closed')) {
    /** isClosedLeadState (src/utils/leadSla.ts). */
    function ccrm_lead_quiet_is_closed(string $state, array $groups, array $parents): bool {
        $closed = ['lost', 'rejected', 'accepted', 'won', 'client'];
        $key = strtolower(trim($state));
        if ($key === '') return false;
        if (in_array($key, $closed, true) || ($groups[$key] ?? null) === 'closed') return true;
        $parent = $parents[$key] ?? null;
        if ($parent) {
            $pk = strtolower(trim((string)$parent));
            if (in_array($pk, $closed, true) || ($groups[$pk] ?? null) === 'closed') return true;
        }
        return false;
    }
}

if (!function_exists('ccrm_lead_quiet_linked_activity')) {
    /**
     * Newest note and task movement per lead: [leadId => ['at' => 'YYYY-MM-DD HH:MM', 'kind' => 'note'|'task']].
     * Notes count by created_at and updated_at; tasks by creation and completion (real tasks only,
     * never a recurring template). The sync sends it to the browser as `lead.linkedActivity`.
     */
    function ccrm_lead_quiet_linked_activity(PDO $pdo): array {
        $out = [];
        $take = static function (string $leadId, string $at, string $kind) use (&$out): void {
            $at = ccrm_lead_quiet_stamp($at);
            if ($leadId !== '' && $at !== '' && (!isset($out[$leadId]) || $at >= $out[$leadId]['at'])) {
                $out[$leadId] = ['at' => $at, 'kind' => $kind];
            }
        };
        try {
            $rows = $pdo->query(
                "SELECT `entity_id`, MAX(`created_at`) AS `at`, MAX(`updated_at`) AS `at2`
                   FROM `notes` WHERE `entity_type` = 'lead' GROUP BY `entity_id`"
            )->fetchAll(PDO::FETCH_ASSOC) ?: [];
            foreach ($rows as $r) {
                $take((string)$r['entity_id'], (string)$r['at'], 'note');
                $take((string)$r['entity_id'], (string)$r['at2'], 'note');
            }
        } catch (\Throwable $e) {
            // No notes table yet on this install.
        }
        try {
            $rows = $pdo->query(
                "SELECT `related_lead_id`, MAX(`created_at`) AS `at`, MAX(`completed_at`) AS `at2`
                   FROM `tasks` WHERE `related_lead_id` IS NOT NULL AND " . ccrm_sql_real_tasks() . " GROUP BY `related_lead_id`"
            )->fetchAll(PDO::FETCH_ASSOC) ?: [];
            foreach ($rows as $r) {
                $take((string)$r['related_lead_id'], (string)$r['at'], 'task');
                $take((string)$r['related_lead_id'], (string)$r['at2'], 'task'); // completion: local "YYYY-MM-DD HH:MM"
            }
        } catch (\Throwable $e) {
        }
        return $out;
    }
}

if (!function_exists('ccrm_lead_quiet_list')) {
    /**
     * Every quiet lead as of `$today` ("YYYY-MM-DD"), snoozed ones left out (see the file header).
     * Each: id, name, owner, people (owner + assigned names), lastAt, daysQuiet, snoozeUntil,
     * notifiedSig, status. Cheap enough for the cron: three grouped queries and one pass.
     *
     * @return array<int, array<string, mixed>>
     */
    function ccrm_lead_quiet_list(PDO $pdo, int $days, string $today): array {
        $todayDay = ccrm_lead_quiet_day($today);
        if ($days <= 0 || $todayDay === null) return [];
        $setting = static function (string $key) use ($pdo): array {
            try {
                $q = $pdo->prepare("SELECT `value` FROM `system_settings` WHERE `key` = ? LIMIT 1");
                $q->execute([$key]);
                $v = json_decode((string)$q->fetchColumn(), true);
                return is_array($v) ? $v : [];
            } catch (\Throwable $e) {
                return [];
            }
        };
        $groups = array_change_key_case($setting('LEAD_STAGE_GROUPS'), CASE_LOWER);
        $parents = array_change_key_case($setting('LEAD_STATE_PARENTS'), CASE_LOWER);
        $timeline = [];
        try {
            $rows = $pdo->query("SELECT `lead_id`, MAX(`timestamp`) AS `at` FROM `timeline_events` WHERE `hidden` = 0 GROUP BY `lead_id`")->fetchAll(PDO::FETCH_ASSOC) ?: [];
        } catch (\Throwable $e) {
            $rows = $pdo->query("SELECT `lead_id`, MAX(`timestamp`) AS `at` FROM `timeline_events` GROUP BY `lead_id`")->fetchAll(PDO::FETCH_ASSOC) ?: [];
        }
        foreach ($rows as $r) $timeline[(string)$r['lead_id']] = (string)$r['at'];
        $linked = ccrm_lead_quiet_linked_activity($pdo);

        $out = [];
        $stmt = $pdo->query("SELECT `id`, `name`, `status`, `owner`, `assigned_employees`, `created_at`, `adjustment`, `stale_snooze_until`, `stale_notified_sig` FROM `leads`");
        while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
            $id = (string)$row['id'];
            if (str_starts_with($id, 'client-') || (float)($row['adjustment'] ?? 0) > 0) continue;
            if (ccrm_lead_quiet_is_closed((string)$row['status'], $groups, $parents)) continue;
            $snooze = (string)($row['stale_snooze_until'] ?? '');
            $snoozeDay = ccrm_lead_quiet_day($snooze);
            if ($snoozeDay !== null && $snoozeDay > $todayDay) continue;

            $last = ccrm_lead_quiet_stamp($row['created_at']);
            foreach ([ccrm_lead_quiet_stamp($timeline[$id] ?? ''), ccrm_lead_quiet_stamp($linked[$id]['at'] ?? '')] as $at) {
                if ($at !== '' && $at >= $last) $last = $at;
            }
            $lastDay = ccrm_lead_quiet_day($last);
            if ($lastDay === null) continue;
            $quiet = max(0, $todayDay - $lastDay);
            if ($quiet < $days) continue;

            $assigned = [];
            if (!empty($row['assigned_employees']) && is_array($ae = json_decode((string)$row['assigned_employees'], true))) {
                foreach ($ae as $n) if (trim((string)$n) !== '') $assigned[] = trim((string)$n);
            }
            $out[] = [
                'id' => $id,
                'name' => (string)$row['name'],
                'status' => (string)$row['status'],
                'owner' => trim((string)$row['owner']),
                'assigned' => $assigned,
                'lastAt' => $last,
                'lastDay' => $lastDay,
                'daysQuiet' => $quiet,
                'snoozeUntil' => $snooze !== '' ? substr($snooze, 0, 10) : '',
                'snoozeDay' => $snoozeDay,
                'notifiedSig' => (string)($row['stale_notified_sig'] ?? ''),
            ];
        }
        return $out;
    }
}

if (!function_exists('ccrm_lead_quiet_counts_by_user')) {
    /**
     * Quiet leads for the daily digest line:
     *   'mine'    => [userId => number of quiet leads that person owns or is assigned to],
     *   'unowned' => number of quiet leads nobody is on (no owner, no assigned employee: the
     *                "No owner" rows of the list in My Tasks, isLeadUnowned in quietLeads.ts).
     * The unowned number goes to everyone who may see leads (ccrm_lead_quiet_sees_leads), as the
     * list does. Both empty / 0 while the setting is off.
     */
    function ccrm_lead_quiet_counts_by_user(PDO $pdo, string $today): array {
        $out = ['mine' => [], 'unowned' => 0];
        $days = ccrm_lead_quiet_days($pdo);
        if ($days <= 0) return $out;
        require_once __DIR__ . '/schema.php';
        require_once __DIR__ . '/task_notify.php';
        ccrm_lead_quiet_heal($pdo); // the cron may run before the first schema pass of a new release
        try {
            foreach (ccrm_lead_quiet_list($pdo, $days, $today) as $q) {
                if ($q['owner'] === '' && !$q['assigned']) {
                    $out['unowned']++;
                    continue;
                }
                foreach (ccrm_task_notify_people_ids($pdo, $q['owner'], $q['assigned']) as $uid => $u) {
                    $out['mine'][(string)$uid] = ($out['mine'][(string)$uid] ?? 0) + 1;
                }
            }
        } catch (\Throwable $e) {
            error_log('[ccrm lead quiet] digest counts failed: ' . $e->getMessage());
        }
        return $out;
    }
}

if (!function_exists('ccrm_lead_quiet_role_sees_leads')) {
    /**
     * Does a role with this name see leads? `$roles` is the stored ROLES_RBAC list (empty = the
     * built-in roles). The same answer the sync gives a signed-in user (ccrm_read_scope +
     * ccrm_can($scope, 'leads')): Admin always, otherwise the role's `leads` permission at view or
     * better; an unknown role sees nothing. Leads have no "own only" scope, so this is the whole test.
     */
    function ccrm_lead_quiet_role_sees_leads(array $roles, string $roleName): bool {
        require_once __DIR__ . '/permissions.php';
        if (ccrm_is_admin_role_name($roleName)) return true;
        if (!$roles) $roles = ccrm_fallback_roles();
        return ccrm_perm_can(ccrm_resolve_role_permissions(ccrm_find_role($roles, $roleName)), 'leads');
    }
}

if (!function_exists('ccrm_lead_quiet_sees_leads')) {
    /**
     * [userId => true] for every user whose role sees leads: who is told about quiet leads nobody
     * is on. Two queries for the whole directory, so the cron does not resolve a scope per person.
     */
    function ccrm_lead_quiet_sees_leads(PDO $pdo): array {
        $out = [];
        try {
            $roles = json_decode((string)$pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'ROLES_RBAC' LIMIT 1")->fetchColumn(), true);
            $roles = is_array($roles) ? $roles : [];
            $byRole = [];
            foreach ($pdo->query("SELECT `id`, `role` FROM `users`")->fetchAll(PDO::FETCH_ASSOC) ?: [] as $r) {
                $role = (string)($r['role'] ?? '');
                if ($role === '') $role = 'Viewer'; // as ccrm_read_scope
                $byRole[$role] = $byRole[$role] ?? ccrm_lead_quiet_role_sees_leads($roles, $role);
                if ($byRole[$role]) $out[(string)$r['id']] = true;
            }
        } catch (\Throwable $e) {
            error_log('[ccrm lead quiet] lead visibility failed: ' . $e->getMessage());
        }
        return $out;
    }
}

if (!function_exists('ccrm_lead_quiet_run')) {
    /**
     * One bell ("lead_quiet", in-app and push) to the owner and assignees of every lead that has just
     * gone quiet. Run by ccrm_task_notify_run() on every cron tick; the signature stored in
     * `stale_notified_sig` keeps it once per quiet period:
     *   sig = "<newest movement>|<snooze end, once it has passed>".
     * New movement changes the first part, an ended snooze the second, so the bell fires again after
     * either, and never twice for the same quiet stretch.
     *
     * "Just" matters: when the setting is first switched on every old lead is already quiet, and a bell
     * for each would bury the team. Only a lead whose quiet moment (newest movement + N days, or the end of
     * its snooze) fell today or yesterday gets a bell; older ones are marked quietly so the run stays cheap.
     * Leads nobody is on get no bell (they show in the list and in the digest line). Never throws.
     */
    function ccrm_lead_quiet_run(PDO $pdo, ?string $today = null): array {
        $summary = ['notified' => 0, 'marked' => 0];
        try {
            $days = ccrm_lead_quiet_days($pdo);
            if ($days <= 0) return $summary;
            $today = $today ?? date('Y-m-d');
            $todayDay = ccrm_lead_quiet_day($today);
            require_once __DIR__ . '/schema.php';
            require_once __DIR__ . '/task_notify.php';
            require_once __DIR__ . '/notifications_lib.php';
            ccrm_lead_quiet_heal($pdo); // the cron may run before the first schema pass of a new release
            $claim = $pdo->prepare(
                "UPDATE `leads` SET `stale_notified_sig` = ?, `updated_at` = `updated_at`
                  WHERE `id` = ? AND (`stale_notified_sig` IS NULL OR `stale_notified_sig` <> ?)"
            );
            foreach (ccrm_lead_quiet_list($pdo, $days, $today) as $q) {
                $snoozeEnded = $q['snoozeDay'] !== null && $q['snoozeDay'] <= $todayDay;
                $sig = substr($q['lastAt'] . '|' . ($snoozeEnded ? $q['snoozeUntil'] : ''), 0, 64);
                if ($q['notifiedSig'] === $sig) continue;
                $people = ccrm_task_notify_people_ids($pdo, $q['owner'], $q['assigned']);
                if (!$people) continue; // nobody to tell: shown in the list only
                $quietSince = $q['lastDay'] + $days;
                $freshFrom = $snoozeEnded ? max($quietSince, $q['snoozeDay']) : $quietSince;
                $claim->execute([$sig, $q['id'], $sig]);
                if ($claim->rowCount() !== 1) continue; // another worker took it
                if ($todayDay - $freshFrom > 1) {
                    $summary['marked']++;
                    continue;
                }
                foreach ($people as $u) {
                    $lang = (string)($u['lang'] ?? 'sk');
                    $n = (int)$q['daysQuiet'];
                    ccrm_create_notifications($pdo, [$u], [
                        'kind' => 'lead_quiet',
                        'entityType' => 'lead',
                        'entityId' => $q['id'],
                        'title' => $q['name'],
                        'body' => ccrm_task_notify_t($lang, "No movement for {$n} days", "Bez pohybu už {$n} dní", "{$n} napja nincs mozgás"),
                        'url' => '/#lead-' . rawurlencode($q['id']),
                        'actorName' => '',
                    ]);
                }
                $summary['notified']++;
            }
        } catch (\Throwable $e) {
            error_log('[ccrm lead quiet] run failed: ' . $e->getMessage());
        }
        return $summary;
    }
}
