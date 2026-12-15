<?php
/**
 * The people on a task, by users.id: assignees (task_assignees.user_id), the primary
 * assignee (tasks.owner_id), the creator (created_by_id), who finished it
 * (completed_by_id), e-mail reminders and reactions. The name columns stay and are
 * written as before (old browser tabs, an older backend, exports and MCP clients read
 * them), but they are labels: what a client is shown is the user's CURRENT name,
 * looked up from the id, so renaming a user is a one-field change.
 *
 * Every task writer goes through these helpers; read paths use ccrm_task_people_item()
 * and ccrm_task_person_sql(). Rows written before the ids existed (or by an older
 * backend during a rollout) have NULL ids and are resolved from the name on read.
 * See .agents/rules/identify-by-id.md.
 */
require_once __DIR__ . '/user_refs.php';

if (!function_exists('ccrm_task_people_ready')) {

    /** Whether the id columns exist (cached per request). Writers skip the ids, never fail, while they are missing. */
    function ccrm_task_people_ready(\PDO $pdo): bool {
        $key = spl_object_id($pdo);
        if (!isset($GLOBALS['__ccrm_task_people_ready'][$key])) {
            $ok = false;
            try {
                $n = $pdo->query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND ((TABLE_NAME = 'tasks' AND COLUMN_NAME IN ('owner_id', 'created_by_id', 'completed_by_id')) OR (TABLE_NAME = 'task_assignees' AND COLUMN_NAME = 'user_id'))")->fetchColumn();
                $ok = (int)$n === 4;
            } catch (\Throwable $e) {}
            $GLOBALS['__ccrm_task_people_ready'][$key] = $ok;
        }
        return $GLOBALS['__ccrm_task_people_ready'][$key];
    }

    /** Task column => its id column. */
    function ccrm_task_people_columns(): array {
        return ['owner' => 'owner_id', 'created_by' => 'created_by_id', 'completed_by' => 'completed_by_id'];
    }

    /**
     * Stored assignees of the given tasks (all tasks when $taskIds is null):
     * task_id => list of ['id' => users.id|null, 'name' => stored label].
     */
    function ccrm_task_assignee_rows(\PDO $pdo, ?array $taskIds = null): array {
        if ($taskIds !== null && !$taskIds) return [];
        $cols = ccrm_task_people_ready($pdo) ? "`task_id`, `user_name`, `user_id`" : "`task_id`, `user_name`, NULL AS `user_id`";
        if ($taskIds === null) {
            $stmt = $pdo->query("SELECT $cols FROM `task_assignees`");
        } else {
            $taskIds = array_values(array_unique(array_map('strval', $taskIds)));
            $stmt = $pdo->prepare("SELECT $cols FROM `task_assignees` WHERE `task_id` IN (" . implode(',', array_fill(0, count($taskIds), '?')) . ")");
            $stmt->execute($taskIds);
        }
        $out = [];
        while ($r = $stmt->fetch(\PDO::FETCH_ASSOC)) {
            $out[(string)$r['task_id']][] = [
                'id' => ($r['user_id'] ?? '') !== '' ? (string)$r['user_id'] : null,
                'name' => (string)$r['user_name'],
            ];
        }
        return $out;
    }

    /**
     * What a client gets for the people on one task row: current names as labels plus the ids.
     * `assignedUsers[i]` and `assigneeIds[i]` describe the same person; the primary assignee
     * comes first (the app reads [0] as the main person). An id is null when the stored name
     * matches no single user (a deleted account keeps its id and its last known name).
     *
     * @param array $row      a `tasks` row (SELECT *)
     * @param array $assignees this task's entries from ccrm_task_assignee_rows()
     */
    function ccrm_task_people_item(\PDO $pdo, array $row, array $assignees): array {
        $out = [];
        foreach (['owner' => 'owner', 'created_by' => 'createdBy', 'completed_by' => 'completedBy'] as $col => $field) {
            $name = $row[$col] ?? null;
            if ($name === null || $name === '') {
                $out[$field] = $col === 'owner' ? (string)($name ?? '') : null;
                $out[$field . 'Id'] = null;
                continue;
            }
            $id = ccrm_user_ref_id_or_resolve($pdo, $row[$col . '_id'] ?? null, (string)$name);
            $out[$field] = ccrm_user_ref_label($pdo, $id, (string)$name);
            $out[$field . 'Id'] = $id;
        }
        $ownerId = $out['ownerId'];
        $ownerKey = mb_strtolower(trim((string)($row['owner'] ?? '')));
        $first = [];
        $rest = [];
        $seen = [];
        foreach ($assignees as $a) {
            $id = ccrm_user_ref_id_or_resolve($pdo, $a['id'] ?? null, $a['name'] ?? '');
            $label = ccrm_user_ref_label($pdo, $id, $a['name'] ?? '');
            $dedupe = $id !== null ? 'id:' . $id : 'name:' . $label;
            if (isset($seen[$dedupe])) continue;
            $seen[$dedupe] = true;
            $isOwner = !$first && ($ownerId !== null && $id !== null
                ? $id === $ownerId
                : ($ownerKey !== '' && mb_strtolower(trim((string)($a['name'] ?? ''))) === $ownerKey));
            if ($isOwner) $first[] = [$id, $label]; else $rest[] = [$id, $label];
        }
        $list = array_merge($first, $rest);
        $out['assignedUsers'] = array_map(static fn($p) => $p[1], $list);
        $out['assigneeIds'] = array_map(static fn($p) => $p[0], $list);
        return $out;
    }

    /**
     * Resolve a list of names (with ids a client may have sent beside them) against what the
     * task pointed at before. Returns a list of ['id' => ?string, 'name' => label to store],
     * deduplicated by person.
     *
     * @param array $names   incoming names (a client's assignedUsers)
     * @param array $offered incoming ids, index-aligned with $names (a client's assigneeIds); optional
     * @param array $stored  the task's stored entries (ccrm_task_assignee_rows) used as trusted hints
     */
    function ccrm_task_people_resolve_list(\PDO $pdo, array $names, array $offered = [], array $stored = []): array {
        $trusted = [];
        foreach ($stored as $s) {
            if (!empty($s['id']) && ($s['name'] ?? '') !== '') $trusted[(string)$s['name']] = (string)$s['id'];
            if (!empty($s['id'])) {
                $cur = ccrm_user_ref_directory($pdo)['byId'][(string)$s['id']] ?? null;
                if ($cur !== null && $cur !== '') $trusted[$cur] = (string)$s['id'];
            }
        }
        $out = [];
        $seen = [];
        foreach (array_values($names) as $i => $name) {
            $n = trim((string)$name);
            if ($n === '') continue;
            $hint = $offered[$i] ?? null;
            $id = ccrm_user_ref_resolve($pdo, $n, $trusted, is_string($hint) ? [$hint] : []);
            $label = ccrm_user_ref_label($pdo, $id, $n);
            $dedupe = $id !== null ? 'id:' . $id : 'name:' . mb_strtolower($label);
            if (isset($seen[$dedupe])) continue;
            $seen[$dedupe] = true;
            $out[] = ['id' => $id, 'name' => mb_substr($label, 0, 100)];
        }
        return $out;
    }

    /**
     * Replace a task's assignee set. Writes user_id beside user_name (the label). Returns the
     * people written (['id', 'name'] each); their names are what the old code wrote.
     */
    function ccrm_task_assignees_replace(\PDO $pdo, string $taskId, array $names, array $offeredIds = []): array {
        $stored = ccrm_task_assignee_rows($pdo, [$taskId])[$taskId] ?? [];
        $people = ccrm_task_people_resolve_list($pdo, $names, $offeredIds, $stored);
        $pdo->prepare("DELETE FROM `task_assignees` WHERE `task_id` = ?")->execute([$taskId]);
        foreach ($people as $p) {
            ccrm_task_assignee_insert($pdo, $taskId, $p['name'], $p['id']);
        }
        return $people;
    }

    /** Add one assignee unless that person (by id, else by name) is already on the task. Returns the label written or null. */
    function ccrm_task_assignee_add(\PDO $pdo, string $taskId, string $name, ?string $offeredId = null): ?string {
        $stored = ccrm_task_assignee_rows($pdo, [$taskId])[$taskId] ?? [];
        $p = ccrm_task_people_resolve_list($pdo, [$name], [$offeredId], $stored)[0] ?? null;
        if ($p === null) return null;
        foreach ($stored as $s) {
            $sid = ccrm_user_ref_id_or_resolve($pdo, $s['id'] ?? null, $s['name'] ?? '');
            if (($p['id'] !== null && $sid === $p['id']) || ($p['id'] === null && $sid === null && $s['name'] === $p['name'])) {
                return null;
            }
        }
        ccrm_task_assignee_insert($pdo, $taskId, $p['name'], $p['id']);
        return $p['name'];
    }

    /** One task_assignees row. INSERT IGNORE: the key is (task_id, user_name) under a case- and accent-insensitive collation; the label is only a label, the id decides. */
    function ccrm_task_assignee_insert(\PDO $pdo, string $taskId, string $name, ?string $id): void {
        if (ccrm_task_people_ready($pdo)) {
            $ins = $pdo->prepare("INSERT IGNORE INTO `task_assignees` (`task_id`, `user_name`, `user_id`) VALUES (?, ?, ?)");
            $ins->execute([$taskId, $name, $id]);
            if ($ins->rowCount() === 0 && $id !== null && $id !== '') {
                // The key is held by another person whose name the collation calls equal ("David" / "Dávid",
                // or two "Ján Novák"): unless this one is already on the task, store them under a distinct label.
                $on = $pdo->prepare("SELECT 1 FROM `task_assignees` WHERE `task_id` = ? AND `user_id` = ? LIMIT 1");
                $on->execute([$taskId, $id]);
                if (!$on->fetchColumn()) $ins->execute([$taskId, mb_substr($name . ' #' . $id, 0, 100), $id]);
            }
        } else {
            $pdo->prepare("INSERT IGNORE INTO `task_assignees` (`task_id`, `user_name`) VALUES (?, ?)")->execute([$taskId, $name]);
        }
    }

    /**
     * Copy one task's assignees to another (recurring occurrences), ids included.
     */
    function ccrm_task_assignees_copy(\PDO $pdo, string $fromTaskId, string $toTaskId): void {
        foreach (ccrm_task_assignee_rows($pdo, [$fromTaskId])[$fromTaskId] ?? [] as $a) {
            $id = ccrm_user_ref_id_or_resolve($pdo, $a['id'], $a['name']);
            ccrm_task_assignee_insert($pdo, $toTaskId, ccrm_user_ref_label($pdo, $id, $a['name']), $id);
        }
    }

    /**
     * Set the id columns for the name columns a writer just set on a task. Pass only the
     * columns that writer wrote: `['owner' => 'Dávid', 'completed_by' => null]`. Offered ids
     * (from a client) count only when that user's current name is the name; the previous id
     * of the same column is trusted for the name it was stored with.
     *
     * @param array $fields  column (owner|created_by|completed_by) => the name written (or null/'' = none)
     * @param array $offered column => id a client sent beside the name
     * @param array $previous stored row before the write (owner, owner_id, ...), if the writer read it
     */
    function ccrm_task_people_stamp(\PDO $pdo, string $taskId, array $fields, array $offered = [], array $previous = []): array {
        if (!ccrm_task_people_ready($pdo)) return [];
        $sets = [];
        $params = [];
        $ids = [];
        foreach (ccrm_task_people_columns() as $col => $idCol) {
            if (!array_key_exists($col, $fields)) continue;
            $name = trim((string)($fields[$col] ?? ''));
            $id = null;
            if ($name !== '') {
                $trusted = [];
                if (!empty($previous[$idCol]) && ($previous[$col] ?? '') !== '') $trusted[(string)$previous[$col]] = (string)$previous[$idCol];
                if (!empty($previous[$idCol])) $trusted['#prev'] = (string)$previous[$idCol];
                $hint = $offered[$col] ?? null;
                $id = ccrm_user_ref_resolve($pdo, $name, $trusted, is_string($hint) ? [$hint] : []);
            }
            $sets[] = "`$idCol` = ?";
            $params[] = $id;
            $ids[$col] = $id;
        }
        if ($sets) {
            $params[] = $taskId;
            $pdo->prepare("UPDATE `tasks` SET " . implode(', ', $sets) . " WHERE `id` = ?")->execute($params); /* recurring-template: by-id write of people ids, any task kind */
        }
        return $ids;
    }

    /**
     * SQL that is true when the (id, name) column pair points at this user: by id, or by name
     * for a row whose id is still NULL (written before the ids existed). Returns [sql, params].
     * Without the id columns it falls back to the name only.
     */
    function ccrm_task_person_sql(\PDO $pdo, string $idCol, string $nameCol, ?string $userId, string $userName): array {
        if (!ccrm_task_people_ready($pdo) || $userId === null || $userId === '') {
            return ["$nameCol = ?", [$userName]];
        }
        return ["($idCol = ? OR ($idCol IS NULL AND $nameCol = ?))", [$userId, $userName]];
    }

    /**
     * SQL true when the user is the task's owner, creator or one of its assignees.
     * $t is the tasks alias ('t' or ''), the subquery covers task_assignees.
     */
    function ccrm_task_involves_sql(\PDO $pdo, string $t, ?string $userId, string $userName, bool $withCreator = true): array {
        $p = $t !== '' ? "$t." : '';
        $parts = [];
        $params = [];
        $cols = $withCreator ? ['owner' => 'owner_id', 'created_by' => 'created_by_id'] : ['owner' => 'owner_id'];
        foreach ($cols as $col => $idCol) {
            [$sql, $ps] = ccrm_task_person_sql($pdo, "$p`$idCol`", "$p`$col`", $userId, $userName);
            $parts[] = $sql;
            $params = array_merge($params, $ps);
        }
        [$aSql, $aPs] = ccrm_task_person_sql($pdo, 'ta_p.`user_id`', 'ta_p.`user_name`', $userId, $userName);
        $parts[] = "EXISTS (SELECT 1 FROM `task_assignees` ta_p WHERE ta_p.`task_id` = {$p}`id` AND $aSql)";
        $params = array_merge($params, $aPs);
        return ['(' . implode(' OR ', $parts) . ')', $params];
    }

    /**
     * E-mail reminders as stored: keyed by users.id where the name resolves, by name where it
     * does not (legacy keys are kept, never dropped). $incoming is keyed by name or by id.
     */
    function ccrm_task_reminders_to_store(\PDO $pdo, $incoming, $previousJson = null): ?string {
        if (!is_array($incoming) && !is_object($incoming)) return null;
        $incoming = (array)$incoming;
        if (!$incoming) return null;
        $prev = is_string($previousJson) && $previousJson !== '' ? json_decode($previousJson, true) : null;
        $trusted = [];
        foreach (is_array($prev) ? array_keys($prev) : [] as $k) {
            if (ccrm_user_ref_exists($pdo, (string)$k)) $trusted['#' . $k] = (string)$k;
        }
        $out = [];
        foreach ($incoming as $key => $value) {
            $key = (string)$key;
            if ($key === '') continue;
            $id = ccrm_user_ref_exists($pdo, $key) ? $key : ccrm_user_ref_resolve($pdo, $key, $trusted);
            $out[$id ?? $key] = $value;
        }
        return $out ? json_encode($out, JSON_UNESCAPED_UNICODE) : null;
    }

    /** Stored reminders keyed for a client: by the user's current name (legacy name keys unchanged unless they resolve). */
    function ccrm_task_reminders_for_client(\PDO $pdo, $stored): ?object {
        $map = is_string($stored) && $stored !== '' ? json_decode($stored, true) : null;
        if (!is_array($map) || !$map) return null;
        $out = [];
        foreach ($map as $key => $value) {
            $key = (string)$key;
            $id = ccrm_user_ref_exists($pdo, $key) ? $key : ccrm_user_ref_match($pdo, $key)[0];
            $out[$id === null ? (ccrm_user_ref_last_known($pdo, $key) ?? $key) : ccrm_user_ref_label($pdo, $id, $key)] = $value; // a deleted user: their last name, not their id
        }
        return (object)$out;
    }

    /**
     * The user a stored reminder key belongs to (id key, else a name that resolves), or null.
     */
    function ccrm_task_reminder_key_user(\PDO $pdo, string $key): ?string {
        return ccrm_user_ref_exists($pdo, $key) ? $key : ccrm_user_ref_match($pdo, $key)[0];
    }

    /** Reactions {emoji: [id or legacy name]} for a client: {emoji: [current name]}. */
    function ccrm_task_reactions_for_client(\PDO $pdo, $stored): ?array {
        $map = is_string($stored) && $stored !== '' ? json_decode($stored, true) : (is_array($stored) ? $stored : null);
        if (!is_array($map) || !$map) return null;
        $out = [];
        foreach ($map as $emoji => $people) {
            if (!is_array($people)) continue;
            $labels = [];
            foreach ($people as $p) {
                $p = (string)$p;
                $id = ccrm_user_ref_exists($pdo, $p) ? $p : ccrm_user_ref_match($pdo, $p)[0];
                $labels[] = $id === null ? (ccrm_user_ref_last_known($pdo, $p) ?? $p) : ccrm_user_ref_label($pdo, $id, $p); // a deleted user: their last name
            }
            $labels = array_values(array_unique($labels));
            if ($labels) $out[(string)$emoji] = $labels;
        }
        return $out ?: null;
    }

    /** Reopenings for a client: `by` is the current name, `byId` the user id (null when unknown). */
    function ccrm_task_reopens_for_client(\PDO $pdo, array $list): array {
        foreach ($list as &$e) {
            $id = ccrm_user_ref_id_or_resolve($pdo, $e['byId'] ?? null, $e['by'] ?? null);
            if ($e['by'] !== null || $id !== null) $e['by'] = ccrm_user_ref_label($pdo, $id, $e['by']);
            $e['byId'] = $id;
        }
        unset($e);
        return $list;
    }
}

if (!function_exists('ccrm_task_people_previous')) {
    /** The people columns of a stored task before a write (names, ids when they exist, reminders). */
    function ccrm_task_people_previous(\PDO $pdo, string $taskId): array {
        $cols = "`owner`, `created_by`, `completed_by`, `email_reminders_json`"
            . (ccrm_task_people_ready($pdo) ? ", `owner_id`, `created_by_id`, `completed_by_id`" : "");
        $s = $pdo->prepare("SELECT $cols FROM `tasks` WHERE `id` = ? LIMIT 1"); /* recurring-template: by-id read, any task kind */
        $s->execute([$taskId]);
        return $s->fetch(\PDO::FETCH_ASSOC) ?: [];
    }

    /** Current labels of a task's stored assignees (what the old name-diff code compares against). */
    function ccrm_task_assignee_labels(\PDO $pdo, string $taskId): array {
        $out = [];
        foreach (ccrm_task_assignee_rows($pdo, [$taskId])[$taskId] ?? [] as $a) {
            $out[] = ccrm_user_ref_label($pdo, ccrm_user_ref_id_or_resolve($pdo, $a['id'], $a['name']), $a['name']);
        }
        return $out;
    }

    /**
     * A task saved through sync.php: its assignees and the owner/creator/completer ids.
     * $t is the client's task (names plus the ids it was given: assigneeIds, ownerId,
     * completedById). Returns the assignee labels written.
     */
    function ccrm_task_people_save_from_client(\PDO $pdo, string $taskId, array $t, bool $isNewTask, string $sessionUserName, ?string $sessionUserId, array $previous): array {
        $names = isset($t['assignedUsers']) && is_array($t['assignedUsers']) ? array_values($t['assignedUsers']) : [];
        $offered = isset($t['assigneeIds']) && is_array($t['assigneeIds']) && count($t['assigneeIds']) === count($names) ? array_values($t['assigneeIds']) : [];
        $written = ccrm_task_assignees_replace($pdo, $taskId, $names, $offered);
        $fields = [
            'owner' => (string)($t['owner'] ?? ''),
            'completed_by' => (isset($t['completedBy']) && $t['completedBy'] !== '') ? (string)$t['completedBy'] : null,
        ];
        $offeredCols = [
            'owner' => is_string($t['ownerId'] ?? null) ? $t['ownerId'] : null,
            'completed_by' => is_string($t['completedById'] ?? null) ? $t['completedById'] : null,
        ];
        if ($isNewTask) {
            $fields['created_by'] = $sessionUserName !== '' ? $sessionUserName : null;
            $offeredCols['created_by'] = $sessionUserId;
        }
        ccrm_task_people_stamp($pdo, $taskId, $fields, $offeredCols, $previous);
        return array_map(static fn($p) => $p['name'], $written);
    }
}
