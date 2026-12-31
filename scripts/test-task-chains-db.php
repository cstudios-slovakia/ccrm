<?php
/**
 * Integration test for Recursive Subtasks & Visual Task Chains on a throwaway MySQL/MariaDB DB.
 * Covers:
 *  - 4-level recursive subtasks + cycle & max-depth-8 guard
 *  - task_dependencies DAG cycle guard + task_unblocked notification
 *  - multi-prerequisite fan-in task_chain_rules (fires ONLY once ALL prereqs are Done)
 *  - reopen + re-close fire-once idempotency
 *  - relative workday/calendar/parent-deadline/fixed-date due dates (skipping weekends & SK holidays)
 *  - recursive subtask blueprint & chained next-rule blueprint materialization
 *  - default project/client/dev_spec inheritance
 *  - atomic ccrm_advanced_task_save() & ccrm_task_complete_with_subtasks()
 */
$dsn = getenv('CCRM_TEST_DSN');
if (!$dsn) {
    echo "CCRM_TEST_DSN is not set - skipping task chains DB test.\n";
    exit(0);
}
date_default_timezone_set('Europe/Bratislava');
$root = dirname(__DIR__) . '/public/api';
require_once $root . '/schema.php';
require_once $root . '/auth.php';
require_once $root . '/task_chains_lib.php';

$fails = 0;
$check = static function (string $name, bool $ok, $detail = '') use (&$fails): void {
    if (!$ok) $fails++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . ($ok ? '' : "\n       " . (is_string($detail) ? $detail : json_encode($detail, JSON_UNESCAPED_UNICODE))) . "\n";
};

$pdo = new PDO($dsn, getenv('CCRM_TEST_USER') ?: null, getenv('CCRM_TEST_PASS') ?: null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
if ((int)$pdo->query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()")->fetchColumn() > 0) {
    fwrite(STDERR, "Refusing: the database is not empty.\n");
    exit(2);
}

foreach (ccrm_schema_statements() as $sql) {
    try { $pdo->exec($sql); } catch (\Throwable $e) {}
}
ccrm_apply_migrations($pdo);

// Seed users, client, project, spec, and task states
$pdo->exec("INSERT INTO `users` (`id`, `name`, `email`, `password_hash`, `role`) VALUES
  ('u-admin', 'Ada Admin', 'ada@example.test', 'x', 'Admin'),
  ('u-dev', 'Dan Dev', 'dan@example.test', 'x', 'Employee')");
$admin = ['id' => 'u-admin', 'name' => 'Ada Admin', 'email' => 'ada@example.test', 'role' => 'Admin'];
$dev = ['id' => 'u-dev', 'name' => 'Dan Dev', 'email' => 'dan@example.test', 'role' => 'Employee'];
$adminScope = ccrm_read_scope($pdo, $admin);

$pdo->exec("INSERT INTO `leads` (`id`, `name`, `owner`, `status`, `created_at`) VALUES ('client-1', 'Client One', 'Ada Admin', 'won', CURDATE())");
$pdo->exec("INSERT INTO `project_types` (`id`, `name`, `color`, `icon`, `attributes_json`) VALUES ('pt-1', 'App', '#6366f1', 'Box', '[]')");
$pdo->exec("INSERT INTO `projects` (`id`, `name`, `project_type_id`, `status`, `created_at`) VALUES ('proj-1', 'App v3', 'pt-1', 'active', CURDATE())");

$specRes = ccrm_dev_spec_create($pdo, $adminScope, $admin, ['title' => 'Core Architecture', 'content' => '# Spec']);
$specId = $specRes['spec']['id'];

// 1. Workday calculation skipping weekend + SK holiday (2026-05-01 Labour Day is Friday!)
$d1 = ccrm_task_chain_compute_deadline($pdo, ['deadline_mode' => 'after_completion_workdays', 'deadline_offset_days' => 2], [], '2026-04-30');
$check('Workday calc skips May 1 SK holiday & weekend (2026-04-30 + 2 wd = 2026-05-05)', $d1 === '2026-05-05', $d1);

$dCal = ccrm_task_chain_compute_deadline($pdo, ['deadline_mode' => 'after_completion_days', 'deadline_offset_days' => 3], [], '2026-04-30');
$check('Calendar day calc (2026-04-30 + 3d = 2026-05-03)', $dCal === '2026-05-03', $dCal);

$dParentDl = ccrm_task_chain_compute_deadline($pdo, ['deadline_mode' => 'after_parent_deadline_workdays', 'deadline_offset_days' => 1], [['deadline' => '2026-05-06'], ['deadline' => '2026-05-08']], '2026-04-01');
$check('Parent deadline mode picks latest prereq deadline (Fri May 8 + 1 wd = Mon May 11)', $dParentDl === '2026-05-11', $dParentDl);

$dFixed = ccrm_task_chain_compute_deadline($pdo, ['deadline_mode' => 'fixed_date', 'fixed_deadline' => '2026-06-15'], [], '2026-04-01');
$check('Fixed date mode returns exact date', $dFixed === '2026-06-15', $dFixed);

// 2. Create prereq tasks A and B, plus save root task with 3-level recursive subtasks & fan-in rule
$pdo->exec("INSERT INTO `tasks` (`id`, `title`, `priority`, `deadline`, `status`, `owner`, `owner_id`, `created_at`) VALUES
  ('t-pre-a', 'Prereq A', 'high', '2026-05-05', 'new', 'Ada Admin', 'u-admin', CURDATE()),
  ('t-pre-b', 'Prereq B', 'medium', '2026-05-07', 'new', 'Dan Dev', 'u-dev', CURDATE())");

$save = ccrm_advanced_task_save($pdo, $adminScope, $admin, [
    'root_temp_id' => 'tmp-root',
    'root' => [
        'title' => 'Root Feature',
        'description' => 'Main epic task',
        'priority' => 'high',
        'deadline' => '2026-05-12',
        'assignees' => ['Dan Dev'],
        'related_project_id' => 'proj-1',
        'related_lead_id' => 'client-1',
        'dev_spec_ids' => [$specId],
    ],
    'subtasks' => [
        ['id' => 'tmp-s1', 'parent_task_id' => 'tmp-root', 'title' => 'Sub 1', 'assignees' => ['Dan Dev']],
        ['id' => 'tmp-s1a', 'parent_task_id' => 'tmp-s1', 'title' => 'Sub 1.1', 'assignees' => ['Dan Dev']],
        ['id' => 'tmp-s1a1', 'parent_task_id' => 'tmp-s1a', 'title' => 'Sub 1.1.1', 'assignees' => ['Dan Dev']],
    ],
    'prerequisite_task_ids' => ['t-pre-a'],
    'queued_followups' => [
        [
            'title' => 'QA & Release',
            'priority' => 'high',
            'assignees' => ['Ada Admin'],
            'deadline_mode' => 'after_completion_workdays',
            'deadline_offset_days' => 3,
            'inherit_links' => true,
            'prerequisite_task_ids' => ['tmp-root', 't-pre-b'], // Fan-in!
            'subtasks_blueprint' => [
                ['title' => 'Run smoke tests', 'subtasks' => [['title' => 'Verify PDF export']]],
            ],
            'next_rules_blueprint' => [
                ['title' => 'Client Sign-Off', 'deadline_mode' => 'after_completion_workdays', 'deadline_offset_days' => 1, 'inherit_links' => true],
            ],
        ],
    ],
]);

$check('ccrm_advanced_task_save succeeds', $save['ok'] && count($save['subtasks']) === 3 && count($save['prerequisites']) === 1 && count($save['queued_followups']) === 1, $save);
$rootId = $save['saved_task_id'];

// Verify default inheritance on nested subtask
$sub3 = $save['subtasks'][2];
$check('3rd-level subtask inherited project, client & dev spec', $sub3['related_project_id'] === 'proj-1' && $sub3['related_lead_id'] === 'client-1' && count($sub3['dev_specs']) === 1, $sub3);

// 3. Cycle & depth guards
$check('Parent cycle detected (self)', ccrm_task_parent_would_cycle($pdo, $rootId, $rootId));
$check('Parent cycle detected (parent -> descendant)', ccrm_task_parent_would_cycle($pdo, $rootId, $sub3['id']));
$check('Dependency cycle detected (t-pre-a depends on rootId)', ccrm_task_dep_would_cycle($pdo, 't-pre-a', $rootId));

// Enforce max subtask level 4 (Root=0 -> L1 -> L2 -> L3 -> L4 allowed; L5 rejected)
$pdo->prepare("INSERT INTO `tasks` (`id`, `parent_task_id`, `title`, `priority`, `deadline`, `status`, `owner`, `created_at`) VALUES ('t-depth-4', ?, 'Depth 4', 'low', CURDATE(), 'new', 'Ada Admin', CURDATE())")
    ->execute([$sub3['id']]);
$check('Depth 4 (L4 under L3) allowed by ccrm_task_parent_would_cycle', !ccrm_task_parent_would_cycle($pdo, 't-depth-4', $sub3['id']));
$check('Depth > 4 (L5 under L4) rejected by ccrm_task_parent_would_cycle', ccrm_task_parent_would_cycle($pdo, 't-depth-5', 't-depth-4'));

// 3b. Hard lock: completing root or nested subtask while prereq A is still open MUST return 409!
$lockedRootAttempt = ccrm_task_complete_with_subtasks($pdo, $adminScope, $admin, $rootId, true);
$check('Hard lock blocks completing root while prereq A is open (409)', !$lockedRootAttempt['ok'] && ($lockedRootAttempt['status'] ?? 0) === 409, $lockedRootAttempt);
$lockedSubAttempt = ccrm_task_complete_with_subtasks($pdo, $adminScope, $admin, $sub3['id'], false);
$check('Hard lock blocks completing nested subtask whose ancestor has open prereq (409)', !$lockedSubAttempt['ok'] && ($lockedSubAttempt['status'] ?? 0) === 409, $lockedSubAttempt);

// 4. Complete Prereq A -> Root task gets task_unblocked notification
$pdo->exec("UPDATE `tasks` SET `status` = 'done' WHERE `id` = 't-pre-a'");
$onA = ccrm_task_chain_on_done($pdo, 't-pre-a', $admin);
$unblockNotif = (int)$pdo->query("SELECT COUNT(*) FROM `notifications` WHERE `user_id` = 'u-dev' AND `kind` = 'task_unblocked' AND `entity_id` = " . $pdo->quote($rootId))->fetchColumn();
$check('Completing prereq A unblocks root & notifies Dan Dev', in_array($rootId, $onA['unblocked'], true) && $unblockNotif === 1, ['onA' => $onA, 'notif' => $unblockNotif]);

// 5. Complete Root + all subtasks via ccrm_task_complete_with_subtasks -> fan-in rule MUST NOT fire yet (Prereq B still open!)
$compRoot = ccrm_task_complete_with_subtasks($pdo, $adminScope, $admin, $rootId, true);
$check('complete_with_subtasks completes root + all descendants, does NOT spawn fan-in yet', $compRoot['ok'] && count($compRoot['completed_task_ids']) >= 4 && empty($compRoot['spawned_tasks']), $compRoot);

// 6. Now complete Prereq B -> fan-in rule FIRES ONCE with nested subtasks + chained next rule + inherited spec!
$pdo->exec("UPDATE `tasks` SET `status` = 'done' WHERE `id` = 't-pre-b'");
$onB = ccrm_task_chain_on_done($pdo, 't-pre-b', $admin, '2026-04-30');
$check('Completing final fan-in prereq B spawns QA & Release with 2 nested subtasks & 2026-05-06 deadline', count($onB['spawned']) === 1 && $onB['spawned'][0]['title'] === 'QA & Release' && count($onB['spawned'][0]['subtasks']) === 2 && $onB['spawned'][0]['deadline'] === '2026-05-06', $onB);

$spawnedQaId = $onB['spawned'][0]['task_id'];
$qaSpecsCnt = (int)$pdo->query("SELECT COUNT(*) FROM `dev_spec_links` WHERE `entity_type` = 'task' AND `entity_id` = " . $pdo->quote($spawnedQaId))->fetchColumn();
$qaNextRuleCnt = (int)$pdo->query("SELECT COUNT(*) FROM `task_chain_rules` WHERE `trigger_task_id` = " . $pdo->quote($spawnedQaId) . " AND `fired_at` IS NULL")->fetchColumn();
$check('Spawned task inherited dev spec and materialized chained next rule', $qaSpecsCnt === 1 && $qaNextRuleCnt === 1, ['specs' => $qaSpecsCnt, 'nextRules' => $qaNextRuleCnt]);

// 7. Reopen & re-close Prereq B -> MUST NOT spawn duplicate!
$pdo->exec("UPDATE `tasks` SET `status` = 'new' WHERE `id` = 't-pre-b'");
$pdo->exec("UPDATE `tasks` SET `status` = 'done' WHERE `id` = 't-pre-b'");
$onBAgain = ccrm_task_chain_on_done($pdo, 't-pre-b', $admin);
$check('Reopening and re-closing does NOT spawn duplicate task (fire-once)', empty($onBAgain['spawned']), $onBAgain);

// 8. Complete spawned QA -> chained Client Sign-Off rule spawns!
$pdo->exec("UPDATE `tasks` SET `status` = 'done' WHERE `id` = " . $pdo->quote($spawnedQaId));
$onQa = ccrm_task_chain_on_done($pdo, $spawnedQaId, $admin, '2026-05-06');
$check('Completing QA spawns chained Client Sign-Off (+1 wd = 2026-05-07)', count($onQa['spawned']) === 1 && $onQa['spawned'][0]['title'] === 'Client Sign-Off' && $onQa['spawned'][0]['deadline'] === '2026-05-07', $onQa);

// 9. On-spot prerequisite creation + safe edit of existing prerequisite (preserves parent_task_id!)
$pdo->exec("INSERT INTO `tasks` (`id`, `parent_task_id`, `title`, `priority`, `deadline`, `status`, `owner`, `owner_id`, `created_at`) VALUES
  ('t-parent-keep', 't-pre-a', 'Existing Nested Prereq', 'low', '2026-05-09', 'new', 'Ada Admin', 'u-admin', CURDATE())");
$save2 = ccrm_advanced_task_save($pdo, $adminScope, $admin, [
    'root_temp_id' => 'tmp-par-root',
    'root' => [
        'title' => 'Parallel Chains Root',
        'description' => 'Testing parallel & sequential chains',
        'priority' => 'high',
        'deadline' => '2026-05-12',
        'assignees' => ['Ada Admin'],
        'related_project_id' => 'proj-1',
    ],
    'subtasks' => [
        ['id' => 'tmp-detach-sub', 'parent_task_id' => 'tmp-par-root', 'title' => 'Detachable Subtask', 'assignees' => ['Ada Admin']],
    ],
    'prerequisites' => [
        [
            'id' => 'tmp-pre-new',
            'title' => 'On-Spot Prerequisite',
            'description' => 'Created right from left column',
            'priority' => 'medium',
            'deadline' => '2026-05-10',
            'assignees' => ['Dan Dev'],
        ],
        [
            'id' => 't-parent-keep',
            'title' => 'Existing Nested Prereq Edited',
            'description' => 'Updated safely',
            'priority' => 'high',
            'deadline' => '2026-05-09',
            'assignees' => ['Ada Admin'],
            'dirty' => true,
        ],
    ],
    'queued_followups' => [
        [
            'id' => 'tmp-chain-a1',
            'title' => 'Chain A Step 1',
            'deadline_mode' => 'after_completion_workdays',
            'deadline_offset_days' => 1,
            'inherit_links' => true,
            'next_rules_blueprint' => [
                [
                    'title' => 'Chain A Step 2',
                    'deadline_mode' => 'after_completion_workdays',
                    'deadline_offset_days' => 1,
                    'inherit_links' => true,
                    'next_rules_blueprint' => [
                        [
                            'title' => 'Chain A Step 3',
                            'deadline_mode' => 'after_completion_workdays',
                            'deadline_offset_days' => 1,
                            'inherit_links' => true,
                        ],
                    ],
                ],
            ],
        ],
        [
            'id' => 'tmp-chain-b1',
            'title' => 'Chain B Step 1',
            'deadline_mode' => 'after_completion_workdays',
            'deadline_offset_days' => 2,
            'inherit_links' => true,
            'next_rules_blueprint' => [
                [
                    'title' => 'Chain B Step 2',
                    'deadline_mode' => 'after_completion_workdays',
                    'deadline_offset_days' => 1,
                    'inherit_links' => true,
                ],
            ],
        ],
    ],
]);
$parRootId = $save2['saved_task_id'] ?? '';
$keptParent = $pdo->query("SELECT `parent_task_id`, `title` FROM `tasks` WHERE `id` = 't-parent-keep'")->fetch(PDO::FETCH_ASSOC);
$newPreId = $save2['id_map']['tmp-pre-new'] ?? '';
$check('On-spot prerequisite created and linked', $save2['ok'] && $newPreId !== '' && str_starts_with($newPreId, 'task-') && count($save2['prerequisites']) === 2, $save2);
$check('Editing existing prerequisite preserves parent_task_id', ($keptParent['parent_task_id'] ?? null) === 't-pre-a' && ($keptParent['title'] ?? '') === 'Existing Nested Prereq Edited', $keptParent);

// 10. Detach saved subtask explicitly (never DELETE FROM tasks!)
$detSubId = $save2['subtasks'][0]['id'] ?? '';
$saveDetach = ccrm_advanced_task_save($pdo, $adminScope, $admin, [
    'root' => $save2['root'],
    'subtasks' => [],
    'detached_subtask_ids' => [$detSubId],
]);
$detRow = $pdo->prepare("SELECT `id`, `parent_task_id` FROM `tasks` WHERE `id` = ?");
$detRow->execute([$detSubId]);
$detRow = $detRow->fetch(PDO::FETCH_ASSOC);
$check('Explicitly detached subtask still exists with parent_task_id = NULL', $saveDetach['ok'] && $detRow && $detRow['parent_task_id'] === null && count($saveDetach['subtasks']) === 0, $detRow);

// 11. Parallel & sequential On-Done chains: Root -> A1->A2->A3 AND B1->B2
$pdo->prepare("UPDATE `tasks` SET `status` = 'done' WHERE `id` = ?")->execute([$parRootId]);
$onPar = ccrm_task_chain_on_done($pdo, $parRootId, $admin, '2026-05-12');
$spawnTitles = array_column($onPar['spawned'], 'title');
sort($spawnTitles);
$check('Completing root spawns BOTH parallel chain heads (A1 & B1)', $spawnTitles === ['Chain A Step 1', 'Chain B Step 1'], $onPar);

$idByTitle = [];
foreach ($onPar['spawned'] as $sp) $idByTitle[$sp['title']] = $sp['task_id'];
$pdo->prepare("UPDATE `tasks` SET `status` = 'done' WHERE `id` = ?")->execute([$idByTitle['Chain A Step 1']]);
$onA2 = ccrm_task_chain_on_done($pdo, $idByTitle['Chain A Step 1'], $admin, '2026-05-13');
$check('Completing A1 spawns A2', count($onA2['spawned']) === 1 && $onA2['spawned'][0]['title'] === 'Chain A Step 2', $onA2);

$a2Id = $onA2['spawned'][0]['task_id'] ?? '';
$pdo->prepare("UPDATE `tasks` SET `status` = 'done' WHERE `id` = ?")->execute([$a2Id]);
$onA3 = ccrm_task_chain_on_done($pdo, $a2Id, $admin, '2026-05-14');
$check('Completing A2 spawns A3', count($onA3['spawned']) === 1 && $onA3['spawned'][0]['title'] === 'Chain A Step 3', $onA3);

$pdo->prepare("UPDATE `tasks` SET `status` = 'done' WHERE `id` = ?")->execute([$idByTitle['Chain B Step 1']]);
$onB2 = ccrm_task_chain_on_done($pdo, $idByTitle['Chain B Step 1'], $admin, '2026-05-14');
$check('Completing B1 spawns B2 independently', count($onB2['spawned']) === 1 && $onB2['spawned'][0]['title'] === 'Chain B Step 2', $onB2);

// 12. Subtask-anchored sequential & parallel On-Done chains
$saveSubChains = ccrm_advanced_task_save($pdo, $adminScope, $admin, [
    'root_temp_id' => 'tmp-subchain-root',
    'root' => [
        'title' => 'Subtask Chains Root',
        'priority' => 'medium',
        'deadline' => '2026-05-15',
        'assignees' => ['Ada Admin'],
    ],
    'subtasks' => [
        ['id' => 'tmp-sub-anchor', 'parent_task_id' => 'tmp-subchain-root', 'title' => 'Backend API', 'assignees' => ['Dan Dev']],
    ],
    'queued_followups' => [
        [
            'id' => 'tmp-sub-a1',
            'trigger_task_id' => 'tmp-sub-anchor',
            'title' => 'Sub A1',
            'deadline_mode' => 'after_completion_workdays',
            'deadline_offset_days' => 1,
            'inherit_links' => true,
            'next_rules_blueprint' => [
                [
                    'title' => 'Sub A2',
                    'deadline_mode' => 'after_completion_workdays',
                    'deadline_offset_days' => 1,
                    'inherit_links' => true,
                ],
            ],
        ],
        [
            'id' => 'tmp-sub-b1',
            'trigger_task_id' => 'tmp-sub-anchor',
            'title' => 'Sub B1',
            'deadline_mode' => 'after_completion_workdays',
            'deadline_offset_days' => 1,
            'inherit_links' => true,
        ],
    ],
]);
$subAnchorId = $saveSubChains['id_map']['tmp-sub-anchor'] ?? '';
$subGraph = ccrm_task_chain_get_graph($pdo, $adminScope, $saveSubChains['saved_task_id']);
$subRules = array_values(array_filter($subGraph['queued_followups'] ?? [], static fn($r) => ($r['trigger_task_id'] ?? '') === $subAnchorId));
$check('Subtask-anchored chains saved and returned by get_graph', $saveSubChains['ok'] && $subAnchorId !== '' && count($subRules) === 2, $subRules);

$pdo->prepare("UPDATE `tasks` SET `status` = 'done' WHERE `id` = ?")->execute([$subAnchorId]);
$onSub = ccrm_task_chain_on_done($pdo, $subAnchorId, $admin, '2026-05-15');
$subSpawnTitles = array_column($onSub['spawned'], 'title');
sort($subSpawnTitles);
$check('Completing subtask spawns BOTH Sub A1 and Sub B1 in parallel', $subSpawnTitles === ['Sub A1', 'Sub B1'], $onSub);

$subA1Id = '';
foreach ($onSub['spawned'] as $sp) {
    if ($sp['title'] === 'Sub A1') $subA1Id = $sp['task_id'];
}
$pdo->prepare("UPDATE `tasks` SET `status` = 'done' WHERE `id` = ?")->execute([$subA1Id]);
$onSubA2 = ccrm_task_chain_on_done($pdo, $subA1Id, $admin, '2026-05-18');
$check('Completing Sub A1 spawns chained Sub A2', count($onSubA2['spawned']) === 1 && $onSubA2['spawned'][0]['title'] === 'Sub A2', $onSubA2);

// 13. batch_meta returns bidirectional prerequisites, blockingTasks, queuedFollowupTitles & respects Employee RBAC
$pdo->exec("INSERT INTO `tasks` (`id`, `title`, `priority`, `deadline`, `status`, `owner`, `owner_id`, `created_at`) VALUES
  ('t-bm-admin-pre', 'Admin Secret Prereq', 'high', '2026-05-20', 'new', 'Ada Admin', 'u-admin', CURDATE()),
  ('t-bm-dev-main', 'Dev Blocked Task', 'medium', '2026-05-22', 'new', 'Dan Dev', 'u-dev', CURDATE())");
$pdo->exec("INSERT INTO `task_dependencies` (`id`, `task_id`, `prerequisite_task_id`, `created_by`) VALUES
  ('dep-bm-1', 't-bm-dev-main', 't-bm-admin-pre', 'Ada Admin')");
$pdo->exec("INSERT INTO `task_chain_rules` (`id`, `trigger_task_id`, `sort_order`, `title`, `deadline_mode`, `deadline_offset_days`) VALUES
  ('rule-bm-1', 't-bm-dev-main', 0, 'Post-Dev QA', 'after_completion_workdays', 2)");
$pdo->exec("INSERT INTO `task_chain_rule_prerequisites` (`rule_id`, `prerequisite_task_id`) VALUES ('rule-bm-1', 't-bm-dev-main')");

$bmAdmin = ccrm_task_chain_batch_meta($pdo, $adminScope, ['t-bm-admin-pre', 't-bm-dev-main']);
$check(
    'Admin batch_meta returns prerequisites, blockingTasks & queuedFollowupTitles',
    ($bmAdmin['meta']['t-bm-dev-main']['prerequisites'][0]['id'] ?? '') === 't-bm-admin-pre'
    && ($bmAdmin['meta']['t-bm-dev-main']['prerequisites'][0]['title'] ?? '') === 'Admin Secret Prereq'
    && ($bmAdmin['meta']['t-bm-dev-main']['prerequisites'][0]['isDone'] ?? true) === false
    && ($bmAdmin['meta']['t-bm-admin-pre']['blockingTasks'][0]['id'] ?? '') === 't-bm-dev-main'
    && ($bmAdmin['meta']['t-bm-admin-pre']['blockingTasks'][0]['title'] ?? '') === 'Dev Blocked Task'
    && ($bmAdmin['meta']['t-bm-dev-main']['queuedFollowupTitles'] ?? []) === ['Post-Dev QA'],
    $bmAdmin['meta']
);

$devScope = ccrm_read_scope($pdo, $dev);
$bmDev = ccrm_task_chain_batch_meta($pdo, $devScope, ['t-bm-dev-main']);
$check(
    'Employee batch_meta hides invisible prerequisite title while preserving count',
    ($bmDev['meta']['t-bm-dev-main']['openPrerequisites'] ?? 0) === 1
    && count($bmDev['meta']['t-bm-dev-main']['prerequisites'] ?? []) === 0
    && count($bmDev['meta']['t-bm-dev-main']['openPrerequisiteTitles'] ?? []) === 0,
    $bmDev['meta']['t-bm-dev-main']
);

echo "\n" . ($fails === 0 ? "ALL TASK CHAINS DB TESTS PASSED.\n" : "{$fails} FAILURE(S).\n");
exit($fails === 0 ? 0 : 1);
