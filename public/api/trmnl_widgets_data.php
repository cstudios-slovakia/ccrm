<?php
/**
 * Unified live data loader for all TRMNL widgets (zero extra DB tables).
 * All queries use standard SQL compatible with both MySQL 8 and SQLite tests.
 */

if (!function_exists('ccrm_trmnl_load_widget_data')) {
    function ccrm_trmnl_fmt_money(float $val, string $currency = 'EUR'): string {
        $abs = abs($val);
        if ($abs >= 1000000) {
            $num = number_format($val / 1000000, 1, '.', '') . 'M';
        } elseif ($abs >= 10000) {
            $num = number_format($val / 1000, 1, '.', '') . 'k';
        } else {
            $num = number_format($val, 0, '.', ' ');
        }
        $sym = $currency === 'EUR' ? '€' : ($currency === 'USD' ? '$' : $currency . ' ');
        return $currency === 'EUR' || $currency === 'USD' ? "{$sym}{$num}" : "{$num} {$currency}";
    }

    /**
     * Load requested widget datasets (empty $neededTypes loads everything for editor preview).
     *
     * @param string[] $neededTypes
     */
    function ccrm_trmnl_load_widget_data(PDO $pdo, array $neededTypes = [], ?int $nowTs = null): array {
        $now = $nowTs ?? time();
        $today = date('Y-m-d', $now);
        $plus14 = date('Y-m-d', strtotime('+14 days', $now) ?: ($now + 14 * 86400));
        $monthStart = date('Y-m-01', $now);
        $weekAgo = date('Y-m-d', strtotime('-7 days', $now) ?: ($now - 7 * 86400));

        $needAll = count($neededTypes) === 0;
        $needs = array_flip($neededTypes);
        $want = fn(string ...$types): bool => $needAll || (bool)array_intersect($types, array_keys($needs));

        $currency = 'EUR';
        try {
            $curRow = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` IN ('CURRENCY', 'SYSTEM_CURRENCY') LIMIT 1")->fetchColumn();
            if (is_string($curRow) && trim($curRow) !== '') {
                $decoded = json_decode($curRow, true);
                $currency = strtoupper(trim((string)(is_string($decoded) ? $decoded : $curRow), "\"' "));
                if ($currency === '') $currency = 'EUR';
            }
        } catch (\Throwable $e) {
        }

        $out = [
            'today' => $today,
            'currency' => $currency,
        ];

        $needsKpi = $want('kpi_tile');

        // 1. Who's out (Vacations & Public Holidays)
        $outTodayList = [];
        if ($want('whos_out') || $needsKpi) {
            $upcomingList = [];
            $holidaysList = [];
            try {
                $st = $pdo->prepare(
                    "SELECT v.`id`, v.`employee_id`, v.`start_date`, v.`end_date`, v.`days_count`, e.`name` AS `emp_name`
                     FROM `employee_vacations` v
                     INNER JOIN `employees` e ON e.`id` = v.`employee_id`
                     WHERE v.`status` IN ('approved', 'taken')
                       AND v.`end_date` >= ?
                       AND v.`start_date` <= ?
                     ORDER BY v.`start_date` ASC, e.`name` ASC"
                );
                $st->execute([$today, $plus14]);
                foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
                    $sd = substr((string)$r['start_date'], 0, 10);
                    $ed = substr((string)$r['end_date'], 0, 10);
                    $name = trim((string)$r['emp_name']);
                    if ($name === '') continue;
                    if ($sd <= $today && $ed >= $today) {
                        $outTodayList[] = [
                            'id' => (string)$r['employee_id'],
                            'name' => $name,
                            'endDate' => $ed,
                            'daysCount' => (float)$r['days_count'],
                        ];
                    } elseif ($sd > $today) {
                        $upcomingList[] = [
                            'id' => (string)$r['employee_id'],
                            'name' => $name,
                            'startDate' => $sd,
                            'endDate' => $ed,
                            'daysCount' => (float)$r['days_count'],
                        ];
                    }
                }
            } catch (\Throwable $e) {
            }

            if ($want('whos_out')) {
                try {
                    $stH = $pdo->prepare(
                        "SELECT `date`, COALESCE(NULLIF(TRIM(`local_name`), ''), `name_en`) AS `h_name`
                         FROM `public_holidays`
                         WHERE `date` >= ? AND `date` <= ?
                         ORDER BY `date` ASC"
                    );
                    $stH->execute([$today, $plus14]);
                    $seenDates = [];
                    foreach ($stH->fetchAll(PDO::FETCH_ASSOC) as $h) {
                        $d = substr((string)$h['date'], 0, 10);
                        $n = trim((string)$h['h_name']);
                        if ($d === '' || $n === '' || isset($seenDates[$d . '|' . $n])) continue;
                        $seenDates[$d . '|' . $n] = true;
                        $holidaysList[] = ['date' => $d, 'name' => $n];
                    }
                } catch (\Throwable $e) {
                }
                $out['whosOut'] = [
                    'today' => $outTodayList,
                    'upcoming' => $upcomingList,
                    'holidays' => $holidaysList,
                ];
            }
        }

        // 2. Support Tickets
        $openTicketsCount = 0;
        $urgentTicketsCount = 0;
        if ($want('tickets_queue') || $needsKpi) {
            $unassignedTicketsCount = 0;
            $ticketItems = [];
            try {
                $rows = $pdo->query(
                    "SELECT `id`, `ticket_number`, `title`, `status`, `priority`, `assignee_id`, `assignee_name`, `created_at`
                     FROM `tickets`
                     WHERE LOWER(COALESCE(`status`, 'new')) NOT IN ('closed', 'resolved', 'done', 'cancelled')
                     ORDER BY
                       CASE `priority`
                         WHEN 'critical' THEN 0
                         WHEN 'high' THEN 1
                         WHEN 'normal' THEN 2
                         ELSE 3
                       END ASC,
                       `created_at` DESC"
                )->fetchAll(PDO::FETCH_ASSOC);
                foreach ($rows as $r) {
                    $openTicketsCount++;
                    $prio = strtolower((string)($r['priority'] ?? 'normal'));
                    if ($prio === 'critical' || $prio === 'high') $urgentTicketsCount++;
                    $assignee = trim((string)($r['assignee_name'] ?? ''));
                    $assigneeId = trim((string)($r['assignee_id'] ?? ''));
                    if ($assignee === '' && $assigneeId === '') $unassignedTicketsCount++;
                    if (count($ticketItems) < 25) {
                        $ticketItems[] = [
                            'id' => (string)$r['id'],
                            'number' => (string)$r['ticket_number'],
                            'title' => trim((string)$r['title']),
                            'priority' => $prio,
                            'status' => (string)$r['status'],
                            'assignee' => $assignee,
                        ];
                    }
                }
            } catch (\Throwable $e) {
            }
            if ($want('tickets_queue')) {
                $out['tickets'] = [
                    'openCount' => $openTicketsCount,
                    'unassignedCount' => $unassignedTicketsCount,
                    'urgentCount' => $urgentTicketsCount,
                    'items' => $ticketItems,
                ];
            }
        }

        // 3. Tasks Focus
        $overdueTasksCount = 0;
        $dueTodayTasksCount = 0;
        if ($want('tasks_summary') || $needsKpi) {
            $taskItems = [];
            $ownersSet = [];
            $taskProjects = [];
            $projNames = [];
            try {
                foreach ($pdo->query("SELECT `id`, `name` FROM `projects` WHERE COALESCE(`archived`, 0) = 0 ORDER BY `name` ASC")->fetchAll(PDO::FETCH_ASSOC) as $pr) {
                    $pid = (string)$pr['id'];
                    $pn = trim((string)$pr['name']) ?: $pid;
                    $projNames[$pid] = $pn;
                    $taskProjects[] = ['id' => $pid, 'name' => $pn];
                }
            } catch (\Throwable $e) {
            }

            $assigneesByTask = [];
            try {
                foreach ($pdo->query("SELECT `task_id`, `user_name` FROM `task_assignees`")->fetchAll(PDO::FETCH_ASSOC) as $ta) {
                    $un = trim((string)$ta['user_name']);
                    if ($un !== '') {
                        $assigneesByTask[(string)$ta['task_id']][] = $un;
                        $ownersSet[$un] = true;
                    }
                }
            } catch (\Throwable $e) {
            }

            try {
                $realTasksSql = function_exists('ccrm_sql_real_tasks') ? ccrm_sql_real_tasks() : '(`task_kind` IS NULL)';
                $rows = $pdo->query(
                    "SELECT `id`, `title`, `priority`, `deadline`, `deadline_time`, `status`, `owner`, `related_project_id`, `completed_at`
                     FROM `tasks`
                     WHERE {$realTasksSql} AND COALESCE(`archived`, 0) = 0
                     ORDER BY `deadline` ASC, CASE `priority` WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END ASC"
                )->fetchAll(PDO::FETCH_ASSOC);
                foreach ($rows as $r) {
                    $st = strtolower(trim((string)($r['status'] ?? 'todo')));
                    $isDone = in_array($st, ['done', 'completed', 'cancelled', 'closed'], true) || trim((string)($r['completed_at'] ?? '')) !== '';
                    $dl = substr(trim((string)($r['deadline'] ?? '')), 0, 10);
                    $doneToday = $isDone && str_starts_with(trim((string)($r['completed_at'] ?? '')), $today);
                    if ($isDone && !$doneToday) continue;

                    $owner = trim((string)($r['owner'] ?? ''));
                    if ($owner !== '') $ownersSet[$owner] = true;

                    if (!$isDone && $dl !== '') {
                        if ($dl < $today) $overdueTasksCount++;
                        elseif ($dl === $today) $dueTodayTasksCount++;
                    }
                    $pid = trim((string)($r['related_project_id'] ?? ''));
                    $tid = (string)$r['id'];
                    $taskItems[] = [
                        'id' => $tid,
                        'title' => trim((string)$r['title']),
                        'priority' => strtolower((string)($r['priority'] ?? 'medium')),
                        'deadline' => $dl,
                        'deadlineTime' => trim((string)($r['deadline_time'] ?? '')),
                        'status' => (string)$r['status'],
                        'owner' => $owner,
                        'assignees' => array_values(array_unique($assigneesByTask[$tid] ?? [])),
                        'projectId' => $pid,
                        'projectName' => $projNames[$pid] ?? '',
                        'completedToday' => $doneToday,
                    ];
                }
            } catch (\Throwable $e) {
            }

            if ($want('tasks_summary')) {
                $ownersList = array_keys($ownersSet);
                sort($ownersList, SORT_NATURAL | SORT_FLAG_CASE);
                $out['tasks'] = [
                    'owners' => $ownersList,
                    'projects' => $taskProjects,
                    'items' => $taskItems,
                ];
            }
        }

        // 4. Today's Schedule (Calendar Events + Meeting Notes)
        if ($want('today_schedule')) {
            $events = [];
            $calOwners = [];
            try {
                $stC = $pdo->prepare(
                    "SELECT `title`, `start_time`, `end_time`, `owner`
                     FROM `custom_calendar_events`
                     WHERE `deleted_at` IS NULL
                       AND `start_date` <= ?
                       AND `end_date` >= ?
                     ORDER BY COALESCE(NULLIF(TRIM(`start_time`), ''), '00:00') ASC"
                );
                $stC->execute([$today, $today]);
                foreach ($stC->fetchAll(PDO::FETCH_ASSOC) as $c) {
                    $owner = trim((string)($c['owner'] ?? ''));
                    if ($owner !== '') $calOwners[$owner] = true;
                    $stT = trim((string)($c['start_time'] ?? ''));
                    $enT = trim((string)($c['end_time'] ?? ''));
                    $timeStr = $stT !== '' ? ($enT !== '' ? "{$stT}-{$enT}" : $stT) : '00:00';
                    $events[] = [
                        'kind' => 'calendar',
                        'title' => trim((string)$c['title']),
                        'time' => $timeStr,
                        'meta' => $owner,
                        'owner' => $owner,
                    ];
                }
            } catch (\Throwable $e) {
            }

            try {
                $stM = $pdo->prepare(
                    "SELECT `title`, `lead_name`
                     FROM `meeting_notes`
                     WHERE COALESCE(`archived`, 0) = 0 AND `date` = ?
                     ORDER BY `id` ASC"
                );
                $stM->execute([$today]);
                foreach ($stM->fetchAll(PDO::FETCH_ASSOC) as $m) {
                    $events[] = [
                        'kind' => 'meeting',
                        'title' => trim((string)$m['title']),
                        'time' => '',
                        'meta' => trim((string)($m['lead_name'] ?? '')),
                        'owner' => '',
                    ];
                }
            } catch (\Throwable $e) {
            }

            $ownersArr = array_keys($calOwners);
            sort($ownersArr, SORT_NATURAL | SORT_FLAG_CASE);
            $out['schedule'] = [
                'owners' => $ownersArr,
                'events' => $events,
            ];
        }

        // 5. Sales Pipeline (Leads)
        $openLeadsTotal = 0;
        $pipelineTotal = 0.0;
        $wonMonthCount = 0;
        $wonMonthValue = 0.0;
        if ($want('sales_pipeline') || $needsKpi) {
            $openLeads = [];
            $wonMonthLeads = [];
            $divsMap = [];
            $closedSet = ['won', 'lost', 'cancelled', 'closed', 'archived', 'done'];
            try {
                $rows = $pdo->query(
                    "SELECT `status`, `division`, `value`, `created_at`, `updated_at`
                     FROM `leads`
                     WHERE COALESCE(`archived`, 0) = 0"
                )->fetchAll(PDO::FETCH_ASSOC);
                foreach ($rows as $r) {
                    $st = trim((string)($r['status'] ?? 'new'));
                    $stLower = strtolower($st);
                    $div = trim((string)($r['division'] ?? ''));
                    if ($div !== '') $divsMap[$div] = true;
                    $val = (float)($r['value'] ?? 0);
                    $created = substr(trim((string)($r['created_at'] ?? '')), 0, 10);
                    $updated = substr(trim((string)($r['updated_at'] ?? '')), 0, 10);

                    if ($stLower === 'won') {
                        $refDate = $updated !== '' ? $updated : $created;
                        if ($refDate >= $monthStart) {
                            $wonMonthCount++;
                            $wonMonthValue += $val;
                            $wonMonthLeads[] = ['division' => $div, 'value' => $val];
                        }
                    } elseif (!in_array($stLower, $closedSet, true)) {
                        $openLeadsTotal++;
                        $pipelineTotal += $val;
                        $openLeads[] = [
                            'status' => $st,
                            'division' => $div,
                            'value' => $val,
                            'isRecentWeek' => ($created !== '' && $created >= $weekAgo),
                        ];
                    }
                }
            } catch (\Throwable $e) {
            }
            if ($want('sales_pipeline')) {
                $divs = array_keys($divsMap);
                sort($divs, SORT_NATURAL | SORT_FLAG_CASE);
                $out['sales'] = [
                    'divisions' => $divs,
                    'openLeads' => $openLeads,
                    'wonMonthLeads' => $wonMonthLeads,
                ];
            }
        }

        // 6. Invoicing & Cashflow Pulse
        $overdueInvCount = 0;
        $overdueInvTotal = 0.0;
        $invoicedMonthTotal = 0.0;
        if ($want('invoicing_pulse') || $needsKpi) {
            $unpaidCount = 0;
            $unpaidTotal = 0.0;
            $overdueItems = [];
            $incomeMonthTotal = 0.0;
            $expenseMonthTotal = 0.0;

            try {
                $rows = $pdo->query(
                    "SELECT `document_number`, `client_name`, `total_price`, `currency`, `status`, `issued_at`, `due_date`
                     FROM `invoices_offers`
                     WHERE `type` = 'invoice'
                     ORDER BY `due_date` ASC"
                )->fetchAll(PDO::FETCH_ASSOC);
                foreach ($rows as $r) {
                    $st = strtolower(trim((string)($r['status'] ?? 'draft')));
                    if ($st === 'cancelled' || $st === 'draft') continue;
                    $tot = (float)($r['total_price'] ?? 0);
                    $issued = substr(trim((string)($r['issued_at'] ?? '')), 0, 10);
                    $due = substr(trim((string)($r['due_date'] ?? '')), 0, 10);
                    $cur = strtoupper(trim((string)($r['currency'] ?? $currency))) ?: $currency;

                    if ($issued >= $monthStart) $invoicedMonthTotal += $tot;
                    if ($st !== 'paid') {
                        $unpaidCount++;
                        $unpaidTotal += $tot;
                        if ($due !== '' && $due < $today) {
                            $overdueInvCount++;
                            $overdueInvTotal += $tot;
                            if (count($overdueItems) < 12) {
                                $overdueItems[] = [
                                    'number' => (string)$r['document_number'],
                                    'clientName' => trim((string)$r['client_name']),
                                    'dueDate' => $due,
                                    'total' => $tot,
                                    'currency' => $cur,
                                ];
                            }
                        }
                    }
                }
            } catch (\Throwable $e) {
            }

            if ($want('invoicing_pulse')) {
                try {
                    $stF = $pdo->prepare(
                        "SELECT `type`, `amount_planned`, `amount_real`, `status`, `issue_date`, `paid_date`
                         FROM `financial_records`
                         WHERE `status` <> 'cancelled'
                           AND COALESCE(NULLIF(`paid_date`, ''), `issue_date`) >= ?"
                    );
                    $stF->execute([$monthStart]);
                    foreach ($stF->fetchAll(PDO::FETCH_ASSOC) as $fr) {
                        $amt = (float)$fr['amount_real'] > 0 ? (float)$fr['amount_real'] : (float)$fr['amount_planned'];
                        if (($fr['type'] ?? '') === 'income') $incomeMonthTotal += $amt;
                        elseif (($fr['type'] ?? '') === 'expense') $expenseMonthTotal += $amt;
                    }
                } catch (\Throwable $e) {
                }
                $out['invoicing'] = [
                    'overdueCount' => $overdueInvCount,
                    'overdueTotal' => $overdueInvTotal,
                    'unpaidCount' => $unpaidCount,
                    'unpaidTotal' => $unpaidTotal,
                    'invoicedMonthTotal' => $invoicedMonthTotal,
                    'incomeMonthTotal' => $incomeMonthTotal,
                    'expenseMonthTotal' => $expenseMonthTotal,
                    'overdueItems' => $overdueItems,
                ];
            }
        }

        // 7. Agency Shifts Today
        if ($want('agency_shifts')) {
            $rentedWorkers = 0;
            $benchWorkers = 0;
            $workplaces = [];
            $shifts = [];
            try {
                foreach ($pdo->query("SELECT `worker_status` FROM `agency_workers` WHERE `worker_status` IN ('rented', 'bench')")->fetchAll(PDO::FETCH_ASSOC) as $aw) {
                    if ($aw['worker_status'] === 'rented') $rentedWorkers++;
                    elseif ($aw['worker_status'] === 'bench') $benchWorkers++;
                }
            } catch (\Throwable $e) {
            }
            try {
                foreach ($pdo->query("SELECT `id`, `name` FROM `agency_workplaces` WHERE COALESCE(`active`, 1) = 1 ORDER BY `name` ASC")->fetchAll(PDO::FETCH_ASSOC) as $wp) {
                    $workplaces[] = ['id' => (string)$wp['id'], 'name' => (string)$wp['name']];
                }
            } catch (\Throwable $e) {
            }
            try {
                $stA = $pdo->prepare(
                    "SELECT s.`workplace_id`, s.`shift_label`, s.`start_time`, s.`end_time`, s.`status`,
                            COALESCE(NULLIF(TRIM(w.`preferred_name`), ''), w.`full_name`) AS `worker_name`,
                            COALESCE(wp.`name`, '') AS `workplace_name`
                     FROM `agency_shifts` s
                     INNER JOIN `agency_workers` w ON w.`id` = s.`worker_id`
                     LEFT JOIN `agency_workplaces` wp ON wp.`id` = s.`workplace_id`
                     WHERE s.`work_date` = ?
                     ORDER BY CASE s.`status` WHEN 'sick' THEN 0 WHEN 'absent' THEN 1 WHEN 'scheduled' THEN 2 WHEN 'worked' THEN 3 ELSE 4 END ASC, w.`full_name` ASC"
                );
                $stA->execute([$today]);
                foreach ($stA->fetchAll(PDO::FETCH_ASSOC) as $sh) {
                    $shifts[] = [
                        'workerName' => trim((string)$sh['worker_name']),
                        'workplaceId' => (string)($sh['workplace_id'] ?? ''),
                        'workplaceName' => trim((string)($sh['workplace_name'] ?? '')),
                        'shiftLabel' => trim((string)($sh['shift_label'] ?? '')),
                        'startTime' => trim((string)($sh['start_time'] ?? '')),
                        'endTime' => trim((string)($sh['end_time'] ?? '')),
                        'status' => strtolower((string)($sh['status'] ?? 'scheduled')),
                    ];
                }
            } catch (\Throwable $e) {
            }
            $out['agency'] = [
                'rentedWorkers' => $rentedWorkers,
                'benchWorkers' => $benchWorkers,
                'workplaces' => $workplaces,
                'shifts' => $shifts,
            ];
        }

        // 8. Warehouse Low Stock Alerts
        $lowStockCount = 0;
        if ($want('low_stock') || $needsKpi) {
            $warehouses = [];
            $lowItems = [];
            if ($want('low_stock')) {
                try {
                    foreach ($pdo->query("SELECT `id`, `name` FROM `warehouses` ORDER BY `is_default` DESC, `name` ASC")->fetchAll(PDO::FETCH_ASSOC) as $wh) {
                        $warehouses[] = ['id' => (string)$wh['id'], 'name' => (string)$wh['name']];
                    }
                } catch (\Throwable $e) {
                }
            }
            try {
                $rows = $pdo->query(
                    "SELECT wi.`id`, wi.`sku`, wi.`name`, wi.`unit`, wi.`min_stock`,
                            ws.`warehouse_id`, (ws.`quantity` - ws.`reserved_quantity`) AS `avail_qty`,
                            w.`name` AS `warehouse_name`
                     FROM `warehouse_items` wi
                     INNER JOIN `warehouse_stock` ws ON ws.`item_id` = wi.`id`
                     LEFT JOIN `warehouses` w ON w.`id` = ws.`warehouse_id`
                     WHERE wi.`min_stock` > 0
                       AND (ws.`quantity` - ws.`reserved_quantity`) <= wi.`min_stock`
                     ORDER BY `avail_qty` ASC, wi.`name` ASC"
                )->fetchAll(PDO::FETCH_ASSOC);
                foreach ($rows as $r) {
                    $lowStockCount++;
                    if (count($lowItems) < 30) {
                        $lowItems[] = [
                            'id' => (string)$r['id'],
                            'sku' => (string)$r['sku'],
                            'name' => trim((string)$r['name']),
                            'unit' => (string)($r['unit'] ?: 'ks'),
                            'minStock' => (float)$r['min_stock'],
                            'quantity' => (float)$r['avail_qty'],
                            'warehouseId' => (string)$r['warehouse_id'],
                            'warehouseName' => trim((string)($r['warehouse_name'] ?? '')),
                        ];
                    }
                }
            } catch (\Throwable $e) {
            }
            if ($want('low_stock')) {
                $out['lowStock'] = [
                    'warehouses' => $warehouses,
                    'items' => $lowItems,
                ];
            }
        }

        // 9. Single KPI Tile Summary Dictionary
        if ($needsKpi) {
            $activeProjCount = 0;
            $overdueProjCount = 0;
            try {
                foreach ($pdo->query("SELECT `status`, `completion_deadline`, `finished_at` FROM `projects` WHERE COALESCE(`archived`, 0) = 0")->fetchAll(PDO::FETCH_ASSOC) as $pr) {
                    $st = strtolower(trim((string)($pr['status'] ?? 'active')));
                    if (in_array($st, ['completed', 'cancelled', 'closed', 'archived'], true)) continue;
                    if (trim((string)($pr['finished_at'] ?? '')) !== '') continue;
                    $activeProjCount++;
                    $dl = substr(trim((string)($pr['completion_deadline'] ?? '')), 0, 10);
                    if ($dl !== '' && $dl < $today) $overdueProjCount++;
                }
            } catch (\Throwable $e) {
            }

            $outTodayCount = count($outTodayList);
            $out['kpis'] = [
                'open_leads' => ['value' => (string)$openLeadsTotal, 'numericValue' => $openLeadsTotal, 'sub' => ccrm_trmnl_fmt_money($pipelineTotal, $currency), 'urgent' => false],
                'pipeline_value' => ['value' => ccrm_trmnl_fmt_money($pipelineTotal, $currency), 'numericValue' => $pipelineTotal, 'sub' => "{$openLeadsTotal} open", 'urgent' => false],
                'won_month' => ['value' => ccrm_trmnl_fmt_money($wonMonthValue, $currency), 'numericValue' => $wonMonthValue, 'sub' => "{$wonMonthCount} won", 'urgent' => false],
                'open_tickets' => ['value' => (string)$openTicketsCount, 'numericValue' => $openTicketsCount, 'sub' => "{$urgentTicketsCount} urgent", 'urgent' => $urgentTicketsCount > 0],
                'urgent_tickets' => ['value' => (string)$urgentTicketsCount, 'numericValue' => $urgentTicketsCount, 'sub' => "{$openTicketsCount} open", 'urgent' => $urgentTicketsCount > 0],
                'active_projects' => ['value' => (string)$activeProjCount, 'numericValue' => $activeProjCount, 'sub' => "{$overdueProjCount} overdue", 'urgent' => $overdueProjCount > 0],
                'overdue_projects' => ['value' => (string)$overdueProjCount, 'numericValue' => $overdueProjCount, 'sub' => "{$activeProjCount} active", 'urgent' => $overdueProjCount > 0],
                'overdue_tasks' => ['value' => (string)$overdueTasksCount, 'numericValue' => $overdueTasksCount, 'sub' => "{$dueTodayTasksCount} due today", 'urgent' => $overdueTasksCount > 0],
                'tasks_due_today' => ['value' => (string)$dueTodayTasksCount, 'numericValue' => $dueTodayTasksCount, 'sub' => "{$overdueTasksCount} overdue", 'urgent' => $dueTodayTasksCount > 0 || $overdueTasksCount > 0],
                'overdue_invoices' => ['value' => (string)$overdueInvCount, 'numericValue' => $overdueInvCount, 'sub' => ccrm_trmnl_fmt_money($overdueInvTotal, $currency), 'urgent' => $overdueInvCount > 0],
                'invoiced_month' => ['value' => ccrm_trmnl_fmt_money($invoicedMonthTotal, $currency), 'numericValue' => $invoicedMonthTotal, 'sub' => "{$overdueInvCount} overdue", 'urgent' => false],
                'out_today' => ['value' => (string)$outTodayCount, 'numericValue' => $outTodayCount, 'sub' => $today, 'urgent' => false],
                'low_stock_count' => ['value' => (string)$lowStockCount, 'numericValue' => $lowStockCount, 'sub' => 'Below minimum', 'urgent' => $lowStockCount > 0],
            ];
        }

        return $out;
    }
}
