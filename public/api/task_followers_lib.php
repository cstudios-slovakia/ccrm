<?php
/**
 * Followers of one task, as the task detail's "Following" menu lists and edits them.
 *
 * Who counts as a follower is decided by ccrm_task_resolve_follower_ids() in notifications_lib.php
 * (owner, creator and assignees, plus explicit task_followers rows, minus explicit unfollows).
 * This file adds the rules for reading that list and for changing it for someone else:
 *
 *  - only someone who can see the task reads its followers;
 *  - adding or removing another person needs the same right as editing the task
 *    (Admin, or tasks edit plus being its creator, owner or assignee), mirroring canEditTask();
 *  - only a person who can see the task can be added, or they would be notified about a task
 *    they cannot open;
 *  - an assignee is not removed by someone else: they unfollow themselves.
 */

require_once __DIR__ . '/notifications_lib.php';
require_once __DIR__ . '/read_scope.php';

if (!function_exists('ccrm_task_followers_load_task')) {
    /**
     * The task as ccrm_can_view_task() reads it, or null for a missing task or a recurring template.
     *
     * @return array{id: string, owner: string, createdBy: string, assignedUsers: string[]}|null
     */
    function ccrm_task_followers_load_task(PDO $pdo, string $taskId): ?array {
        if ($taskId === '' || strlen($taskId) > 50) return null;
        $stmt = $pdo->prepare(
            "SELECT `id`, `owner`, `created_by` FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1"
        );
        $stmt->execute([$taskId]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$row) return null;
        $aStmt = $pdo->prepare("SELECT `user_name` FROM `task_assignees` WHERE `task_id` = ?");
        $aStmt->execute([$taskId]);
        $assignees = [];
        foreach ($aStmt->fetchAll(PDO::FETCH_COLUMN) ?: [] as $name) {
            $name = trim((string)$name);
            if ($name !== '') $assignees[] = $name;
        }
        return [
            'id' => (string)$row['id'],
            'owner' => trim((string)($row['owner'] ?? '')),
            'createdBy' => trim((string)($row['created_by'] ?? '')),
            'assignedUsers' => $assignees,
        ];
    }
}

if (!function_exists('ccrm_task_followers_same_person')) {
    function ccrm_task_followers_same_person(string $a, string $b): bool {
        $a = trim($a);
        $b = trim($b);
        return $a !== '' && $b !== '' && mb_strtolower($a, 'UTF-8') === mb_strtolower($b, 'UTF-8');
    }
}

if (!function_exists('ccrm_task_followers_can_view')) {
    function ccrm_task_followers_can_view(array $task, array $scope): bool {
        if (!empty($scope['isAdmin'])) return true;
        return ccrm_can($scope, 'tasks', 'view') && ccrm_can_view_task($task, $scope);
    }
}

if (!function_exists('ccrm_task_followers_can_manage')) {
    /** May the session user add or remove other people? Mirrors canEditTask() in src/utils/taskSelectors.ts. */
    function ccrm_task_followers_can_manage(array $task, array $scope): bool {
        if (!empty($scope['isAdmin'])) return true;
        if (!ccrm_can($scope, 'tasks', 'edit')) return false;
        $me = (string)($scope['sessionUserName'] ?? '');
        if ($me === '') return false;
        if (ccrm_task_followers_same_person($task['createdBy'], $me) || ccrm_task_followers_same_person($task['owner'], $me)) {
            return true;
        }
        foreach ($task['assignedUsers'] as $name) {
            if (ccrm_task_followers_same_person($name, $me)) return true;
        }
        return false;
    }
}

if (!function_exists('ccrm_task_followers_is_assignee')) {
    function ccrm_task_followers_is_assignee(array $task, string $name): bool {
        if (ccrm_task_followers_same_person($task['owner'], $name)) return true;
        foreach ($task['assignedUsers'] as $assignee) {
            if (ccrm_task_followers_same_person($assignee, $name)) return true;
        }
        return false;
    }
}

if (!function_exists('ccrm_task_followers_viewer_ids')) {
    /**
     * Ids of every user who can see the task. The role's permissions are resolved once per role;
     * visibility without tasks.view_all then only depends on the user's own name.
     *
     * @return array<string, true>
     */
    function ccrm_task_followers_viewer_ids(PDO $pdo, array $task): array {
        $viewers = [];
        $roleScopes = [];
        try {
            $rows = $pdo->query("SELECT `id`, `name`, `email`, `role` FROM `users`")->fetchAll(PDO::FETCH_ASSOC) ?: [];
        } catch (\Throwable $e) {
            return $viewers;
        }
        foreach ($rows as $u) {
            $id = trim((string)($u['id'] ?? ''));
            $name = trim((string)($u['name'] ?? ''));
            $email = trim((string)($u['email'] ?? ''));
            if ($id === '' || ($name === '' && $email === '')) continue;
            $role = (string)($u['role'] ?? 'Viewer');
            if (!isset($roleScopes[$role])) {
                // No id: the role's permissions are all that is needed, not the linked employee row.
                $roleScopes[$role] = ccrm_read_scope($pdo, ['id' => '', 'role' => $role, 'name' => $name !== '' ? $name : $email, 'email' => $email]);
            }
            $scope = $roleScopes[$role];
            $scope['sessionUserId'] = $id;
            $scope['sessionUserName'] = $name;
            $scope['sessionUserEmail'] = $email;
            if (ccrm_task_followers_can_view($task, $scope)) {
                $viewers[$id] = true;
            }
        }
        return $viewers;
    }
}

if (!function_exists('ccrm_task_followers_payload')) {
    /**
     * What the "Following" menu shows: whether the session user follows the task, whether they may
     * change other people, the followers, and who else could be added.
     */
    function ccrm_task_followers_payload(PDO $pdo, array $task, array $scope): array {
        $directory = ccrm_notif_load_users($pdo);
        $me = (string)($scope['sessionUserId'] ?? '');
        $followerIds = ccrm_task_resolve_follower_ids($pdo, $task['id'], $directory);
        $followerSet = array_fill_keys($followerIds, true);
        $canManage = ccrm_task_followers_can_manage($task, $scope);

        $followers = [];
        foreach ($followerIds as $id) {
            $u = $directory['byId'][$id] ?? null;
            if (!$u) continue;
            $followers[] = [
                'id' => $u['id'],
                'name' => $u['name'],
                'assignee' => ccrm_task_followers_is_assignee($task, $u['name']),
                'creator' => ccrm_task_followers_same_person($task['createdBy'], $u['name']),
            ];
        }
        usort($followers, static function (array $a, array $b): int {
            if ($a['assignee'] !== $b['assignee']) return $a['assignee'] ? -1 : 1;
            return strcasecmp($a['name'], $b['name']);
        });

        $candidates = [];
        if ($canManage) {
            foreach (ccrm_task_followers_viewer_ids($pdo, $task) as $id => $_) {
                if (isset($followerSet[$id]) || $id === $me) continue;
                $u = $directory['byId'][$id] ?? null;
                if ($u) $candidates[] = ['id' => $u['id'], 'name' => $u['name']];
            }
            usort($candidates, static fn(array $a, array $b): int => strcasecmp($a['name'], $b['name']));
        }

        return [
            'following' => $me !== '' && isset($followerSet[$me]),
            'canManage' => $canManage,
            'followers' => $followers,
            'candidates' => $candidates,
        ];
    }
}

if (!function_exists('ccrm_task_set_follower')) {
    /** An explicit follow (1) or unfollow (0) row, which wins over the implicit followers. */
    function ccrm_task_set_follower(PDO $pdo, string $taskId, string $userId, bool $following): void {
        $pdo->prepare(
            "INSERT INTO `task_followers` (`task_id`, `user_id`, `following`)
             VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE `following` = VALUES(`following`)"
        )->execute([$taskId, $userId, $following ? 1 : 0]);
    }
}
