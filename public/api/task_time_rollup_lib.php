<?php
/**
 * Task time rollup graph engine.
 *
 * Computes directional rolled-up tracked time across:
 *   - Recursive subtasks (`tasks.parent_task_id`, L1-L4+)
 *   - Direct & upstream manual prerequisites (`task_dependencies`, excluding
 *     auto-recorded spawn edges from `task_chain_rules` so spawned On-Done
 *     tasks never echo their trigger task's time back)
 *   - Downstream spawned On-Done chains (`task_chain_rules.spawned_task_id`)
 *     and their subtasks / nested follow-ups
 *
 * Underlying `time_entries` rows remain attached to the specific task tracked
 * so project, client, report, and payroll totals never double-count.
 *
 * All functions use `function_exists()` guards for dual-path safety.
 */

if (!function_exists('ccrm_task_time_load_graph')) {
    /**
     * Loads lightweight task hierarchy, manual dependency, and spawned On-Done maps.
     *
     * @return array{
     *   exists: array<string,bool>,
     *   estimates: array<string,int>,
     *   children: array<string,string[]>,
     *   manualPrereqs: array<string,string[]>,
     *   spawnedFollowups: array<string,string[]>
     * }
     */
    function ccrm_task_time_load_graph(\PDO $pdo): array {
        $exists = [];
        $estimates = [];
        $children = [];
        $manualPrereqs = [];
        $spawnedFollowups = [];

        $hasEstimate = !function_exists('ccrm_column_exists') || ccrm_column_exists($pdo, 'tasks', 'estimate_minutes');
        $hasParent = !function_exists('ccrm_column_exists') || ccrm_column_exists($pdo, 'tasks', 'parent_task_id');
        $cols = '`id`'
            . ($hasParent ? ', `parent_task_id`' : ', NULL AS `parent_task_id`')
            . ($hasEstimate ? ', `estimate_minutes`' : ', NULL AS `estimate_minutes`');

        $tStmt = $pdo->query("SELECT {$cols} FROM `tasks` WHERE " . (function_exists('ccrm_sql_real_tasks') ? ccrm_sql_real_tasks() : "(`task_kind` IS NULL OR `task_kind` <> 'recurring')"));
        if ($tStmt) {
            foreach ($tStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $r) {
                $id = (string)$r['id'];
                if ($id === '') continue;
                $exists[$id] = true;
                $est = $r['estimate_minutes'];
                if ($est !== null && is_numeric($est) && (int)$est > 0) {
                    $estimates[$id] = (int)$est;
                }
                $pid = trim((string)($r['parent_task_id'] ?? ''));
                if ($pid !== '' && $pid !== $id) {
                    $children[$pid][] = $id;
                }
            }
        }

        // Auto-recorded spawn edges: (spawned_task_id, trigger/rule_prereq_id)
        // These exist in `task_dependencies` purely as completion history and must
        // NOT be traversed backwards as manual prerequisites.
        $spawnEdges = [];
        $hasRules = function_exists('ccrm_table_exists') && ccrm_table_exists($pdo, 'task_chain_rules');
        if ($hasRules) {
            $seenSpawn = [];
            $rStmt = $pdo->query(
                "SELECT `id`, `trigger_task_id`, `spawned_task_id`
                   FROM `task_chain_rules`
                  WHERE `spawned_task_id` IS NOT NULL AND `spawned_task_id` <> ''"
            );
            $ruleSpawnById = [];
            if ($rStmt) {
                foreach ($rStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $r) {
                    $rid = (string)$r['id'];
                    $trig = (string)$r['trigger_task_id'];
                    $spawn = (string)$r['spawned_task_id'];
                    if (!isset($exists[$spawn])) continue;
                    $ruleSpawnById[$rid] = $spawn;
                    if ($trig !== '' && $trig !== $spawn) {
                        $spawnEdges[$spawn . "\0" . $trig] = true;
                        if (isset($exists[$trig]) && !isset($seenSpawn[$trig . "\0" . $spawn])) {
                            $seenSpawn[$trig . "\0" . $spawn] = true;
                            $spawnedFollowups[$trig][] = $spawn;
                        }
                    }
                }
            }

            if ($ruleSpawnById && ccrm_table_exists($pdo, 'task_chain_rule_prerequisites')) {
                $rpStmt = $pdo->query("SELECT `rule_id`, `prerequisite_task_id` FROM `task_chain_rule_prerequisites`");
                if ($rpStmt) {
                    foreach ($rpStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $rp) {
                        $rid = (string)$rp['rule_id'];
                        $pid = (string)$rp['prerequisite_task_id'];
                        if (!isset($ruleSpawnById[$rid]) || $pid === '') continue;
                        $spawn = $ruleSpawnById[$rid];
                        if ($spawn !== $pid) {
                            $spawnEdges[$spawn . "\0" . $pid] = true;
                        }
                    }
                }
            }
        }

        $hasDeps = function_exists('ccrm_table_exists') && ccrm_table_exists($pdo, 'task_dependencies');
        if ($hasDeps) {
            $seenDep = [];
            $dStmt = $pdo->query("SELECT `task_id`, `prerequisite_task_id` FROM `task_dependencies`");
            if ($dStmt) {
                foreach ($dStmt->fetchAll(\PDO::FETCH_ASSOC) ?: [] as $d) {
                    $tid = (string)$d['task_id'];
                    $pre = (string)$d['prerequisite_task_id'];
                    if ($tid === '' || $pre === '' || $tid === $pre) continue;
                    if (!isset($exists[$tid]) || !isset($exists[$pre])) continue;
                    if (isset($spawnEdges[$tid . "\0" . $pre])) continue;
                    $k = $tid . "\0" . $pre;
                    if (!isset($seenDep[$k])) {
                        $seenDep[$k] = true;
                        $manualPrereqs[$tid][] = $pre;
                    }
                }
            }
        }

        return [
            'exists' => $exists,
            'estimates' => $estimates,
            'children' => $children,
            'manualPrereqs' => $manualPrereqs,
            'spawnedFollowups' => $spawnedFollowups,
        ];
    }
}

if (!function_exists('ccrm_task_time_rollup_members_from_graph')) {
    /**
     * Directional, cycle-safe BFS collecting unique related task IDs by bucket.
     *
     * Priority order on deduplication: direct > subtasks > prerequisites > followups.
     * Traversal rules:
     *   - direct / subtasks: expand subtasks (-> subtasks), manual prereqs (-> prerequisites), spawned followups (-> followups)
     *   - prerequisites: expand subtasks (-> prerequisites), upstream manual prereqs (-> prerequisites)
     *   - followups: expand subtasks (-> followups), downstream spawned followups (-> followups)
     *
     * @param array<string,mixed> $graph
     * @return array{subtasks:string[],prerequisites:string[],followups:string[],all:string[]}
     */
    function ccrm_task_time_rollup_members_from_graph(array $graph, string $rootId): array {
        $children = $graph['children'] ?? [];
        $manualPrereqs = $graph['manualPrereqs'] ?? [];
        $spawnedFollowups = $graph['spawnedFollowups'] ?? [];

        $priority = [
            'direct' => 0,
            'subtasks' => 1,
            'prerequisites' => 2,
            'followups' => 3,
        ];
        $assigned = [$rootId => 'direct'];
        $queue = [[$rootId, 'direct']];

        // Track already-expanded (node, bucket) pairs so a node promoted to a
        // higher-priority bucket expands its newly-allowed edges once.
        $expanded = [];

        while (!empty($queue)) {
            [$cur, $bucket] = array_shift($queue);
            $ek = $cur . "\0" . $bucket;
            if (isset($expanded[$ek])) continue;
            $expanded[$ek] = true;

            $enqueue = static function (string $nextId, string $nextBucket) use (&$assigned, &$queue, $priority, $rootId): void {
                if ($nextId === '' || $nextId === $rootId) return;
                if (!isset($assigned[$nextId]) || $priority[$nextBucket] < $priority[$assigned[$nextId]]) {
                    $assigned[$nextId] = $nextBucket;
                    $queue[] = [$nextId, $nextBucket];
                }
            };

            if ($bucket === 'direct' || $bucket === 'subtasks') {
                foreach ($children[$cur] ?? [] as $cid) {
                    $enqueue($cid, 'subtasks');
                }
                foreach ($manualPrereqs[$cur] ?? [] as $pid) {
                    $enqueue($pid, 'prerequisites');
                }
                foreach ($spawnedFollowups[$cur] ?? [] as $fid) {
                    $enqueue($fid, 'followups');
                }
            } elseif ($bucket === 'prerequisites') {
                foreach ($children[$cur] ?? [] as $cid) {
                    $enqueue($cid, 'prerequisites');
                }
                foreach ($manualPrereqs[$cur] ?? [] as $pid) {
                    $enqueue($pid, 'prerequisites');
                }
            } elseif ($bucket === 'followups') {
                foreach ($children[$cur] ?? [] as $cid) {
                    $enqueue($cid, 'followups');
                }
                foreach ($spawnedFollowups[$cur] ?? [] as $fid) {
                    $enqueue($fid, 'followups');
                }
            }
        }

        $subtasks = [];
        $prerequisites = [];
        $followups = [];
        foreach ($assigned as $id => $bucket) {
            if ($bucket === 'subtasks') $subtasks[] = $id;
            elseif ($bucket === 'prerequisites') $prerequisites[] = $id;
            elseif ($bucket === 'followups') $followups[] = $id;
        }

        return [
            'subtasks' => $subtasks,
            'prerequisites' => $prerequisites,
            'followups' => $followups,
            'all' => array_merge([$rootId], $subtasks, $prerequisites, $followups),
        ];
    }
}

if (!function_exists('ccrm_task_time_rollup_members')) {
    /**
     * Convenience wrapper to resolve rollup member IDs for one task.
     *
     * @return array{subtasks:string[],prerequisites:string[],followups:string[],all:string[]}
     */
    function ccrm_task_time_rollup_members(\PDO $pdo, string $rootId): array {
        $rootId = trim($rootId);
        if ($rootId === '') {
            return ['subtasks' => [], 'prerequisites' => [], 'followups' => [], 'all' => []];
        }
        $graph = ccrm_task_time_load_graph($pdo);
        if (!isset($graph['exists'][$rootId])) {
            return ['subtasks' => [], 'prerequisites' => [], 'followups' => [], 'all' => [$rootId]];
        }
        return ccrm_task_time_rollup_members_from_graph($graph, $rootId);
    }
}

if (!function_exists('ccrm_task_time_compute_all_rollups')) {
    /**
     * Computes `taskRollups` for every real task that has at least one related
     * subtask, manual prerequisite, or spawned On-Done follow-up.
     *
     * Hours and `relatedEstimateMinutes` include all related tasks (CCRM rule:
     * task hours are not private). `relatedTaskIds` is filtered to tasks visible
     * to `$scope` so restricted task IDs never leak to non-viewers.
     *
     * @param array<string,int> $byTask Direct closed seconds keyed by task_id
     * @param array<string,mixed> $scope
     * @return array<string,array<string,mixed>>
     */
    function ccrm_task_time_compute_all_rollups(\PDO $pdo, array $byTask, array $scope): array {
        $graph = ccrm_task_time_load_graph($pdo);
        $exists = $graph['exists'];
        if (!$exists) {
            return [];
        }

        // Only tasks that actually have at least one outgoing edge can have a non-empty rollup.
        $candidates = [];
        foreach (['children', 'manualPrereqs', 'spawnedFollowups'] as $k) {
            foreach (array_keys($graph[$k]) as $tid) {
                if (isset($exists[$tid])) {
                    $candidates[$tid] = true;
                }
            }
        }
        if (!$candidates) {
            return [];
        }

        $viewAll = !empty($scope['isAdmin']) || (function_exists('ccrm_can') && ccrm_can($scope, 'tasks.view_all'));
        $rawRollups = [];
        $relatedIdsToCheck = [];

        foreach (array_keys($candidates) as $tid) {
            $members = ccrm_task_time_rollup_members_from_graph($graph, (string)$tid);
            if (empty($members['subtasks']) && empty($members['prerequisites']) && empty($members['followups'])) {
                continue;
            }
            $rawRollups[$tid] = $members;
            if (!$viewAll) {
                foreach ($members['subtasks'] as $id) $relatedIdsToCheck[$id] = true;
                foreach ($members['prerequisites'] as $id) $relatedIdsToCheck[$id] = true;
                foreach ($members['followups'] as $id) $relatedIdsToCheck[$id] = true;
            }
        }
        if (!$rawRollups) {
            return [];
        }

        $visSet = [];
        if (!$viewAll && $relatedIdsToCheck && function_exists('ccrm_visible_task_ids')) {
            $visSet = ccrm_visible_task_ids($pdo, $scope, array_keys($relatedIdsToCheck));
        }

        $estimates = $graph['estimates'];
        $rollups = [];
        foreach ($rawRollups as $tid => $members) {
            $direct = (int)($byTask[$tid] ?? 0);
            $subSec = 0;
            $preSec = 0;
            $folSec = 0;
            $estMin = 0;

            $visSub = [];
            foreach ($members['subtasks'] as $id) {
                $subSec += (int)($byTask[$id] ?? 0);
                $estMin += (int)($estimates[$id] ?? 0);
                if ($viewAll || isset($visSet[$id])) $visSub[] = $id;
            }
            $visPre = [];
            foreach ($members['prerequisites'] as $id) {
                $preSec += (int)($byTask[$id] ?? 0);
                $estMin += (int)($estimates[$id] ?? 0);
                if ($viewAll || isset($visSet[$id])) $visPre[] = $id;
            }
            $visFol = [];
            foreach ($members['followups'] as $id) {
                $folSec += (int)($byTask[$id] ?? 0);
                $estMin += (int)($estimates[$id] ?? 0);
                if ($viewAll || isset($visSet[$id])) $visFol[] = $id;
            }

            $rollups[$tid] = [
                'totalSeconds' => $direct + $subSec + $preSec + $folSec,
                'directSeconds' => $direct,
                'subtasksSeconds' => $subSec,
                'prerequisitesSeconds' => $preSec,
                'followupsSeconds' => $folSec,
                'relatedTaskIds' => [
                    'subtasks' => $visSub,
                    'prerequisites' => $visPre,
                    'followups' => $visFol,
                ],
                'relatedEstimateMinutes' => $estMin,
            ];
        }

        return $rollups;
    }
}
