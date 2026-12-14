<?php
/**
 * CCRM MCP gateway: the people on a task, by users.id (see api/task_people.php and
 * .agents/rules/identify-by-id.md).
 *
 * A tool may name a person by display name (as before) or by user id (`owner_id`,
 * `assignee_ids`, `user_ids`). An id wins. A name that fits two users is refused with a
 * message that asks for the id; a name that fits nobody is refused as it always was. Every
 * task the gateway returns carries current names plus the ids.
 *
 * Required by mcp_ext_writes.php (so every file that uses these helpers has it loaded).
 */
require_once __DIR__ . '/task_people.php';

if (!function_exists('mcp_person')) {

    /**
     * One registered user from an id or a name. Returns ['id' => string, 'name' => current name].
     * An id, when given, decides; the name is then ignored. Throws InvalidArgumentException for an
     * unknown id, an ambiguous name (two users carry it) or a name nobody carries.
     *
     * @param mixed $name
     * @param mixed $id
     */
    function mcp_person(\PDO $pdo, $name, $id = null): array {
        $dir = ccrm_user_ref_directory($pdo);
        $idStr = is_scalar($id) ? trim((string)$id) : '';
        if ($idStr !== '') {
            if (!isset($dir['byId'][$idStr])) throw new \InvalidArgumentException("'{$idStr}' is not a registered user id.");
            return ['id' => $idStr, 'name' => ccrm_user_ref_label($pdo, $idStr, '')];
        }
        $n = trim((string)(is_scalar($name) ? $name : ''));
        [$uid, $how] = ccrm_user_ref_match($pdo, $n);
        if ($how === 'ambiguous') {
            throw new \InvalidArgumentException("More than one user is called '{$n}'. Pass the user id instead (list_team_members shows each person's id).");
        }
        if ($uid === null) throw new \InvalidArgumentException("'{$n}' is not a registered user.");
        return ['id' => $uid, 'name' => ccrm_user_ref_label($pdo, $uid, $n)];
    }

    /**
     * People from a list of names plus a list of ids, in that order, once per person.
     *
     * @param mixed $names
     * @param mixed $ids
     * @return array<int,array{id:string,name:string}>
     */
    function mcp_people(\PDO $pdo, $names, $ids = []): array {
        $out = [];
        $seen = [];
        $add = function (array $p) use (&$out, &$seen) {
            if (isset($seen[$p['id']])) return;
            $seen[$p['id']] = true;
            $out[] = $p;
        };
        if (is_array($names)) {
            foreach ($names as $n) { if (is_scalar($n) && trim((string)$n) !== '') $add(mcp_person($pdo, (string)$n)); }
        }
        if (is_array($ids)) {
            foreach ($ids as $i) { if (is_scalar($i) && trim((string)$i) !== '') $add(mcp_person($pdo, null, (string)$i)); }
        }
        return $out;
    }

    /** True when the call names a person (name or id) for this pair of argument keys. */
    function mcp_person_given(array $args, string $nameKey, string $idKey): bool {
        return trim((string)($args[$nameKey] ?? '')) !== '' || trim((string)($args[$idKey] ?? '')) !== '';
    }

    /** Extra tasks columns a SELECT must carry so the people ids are read, not guessed ('' before the migration). */
    function mcp_task_people_cols(\PDO $pdo, string $alias = ''): string {
        if (!ccrm_task_people_ready($pdo)) return '';
        $a = $alias === '' ? '' : $alias . '.';
        return ", {$a}owner_id, {$a}created_by_id, {$a}completed_by_id";
    }

    /**
     * The people of one task as the gateway returns them (snake_case, additive): current names plus ids.
     * $row needs owner / created_by / completed_by (and the *_id columns when mcp_task_people_cols was selected).
     *
     * @param array<int,array{id:?string,name:string}> $assignees from ccrm_task_assignee_rows()[taskId]
     */
    function mcp_task_people_out(\PDO $pdo, array $row, array $assignees): array {
        $p = ccrm_task_people_item($pdo, $row, $assignees);
        return [
            'owner' => $p['owner'], 'owner_id' => $p['ownerId'],
            'created_by' => $p['createdBy'], 'created_by_id' => $p['createdById'],
            'completed_by' => $p['completedBy'], 'completed_by_id' => $p['completedById'],
            'assignees' => $p['assignedUsers'], 'assignee_ids' => $p['assigneeIds'],
        ];
    }

    /** Current assignee names and ids of one task: ['names' => [...], 'ids' => [...]]. */
    function mcp_task_assignees_now(\PDO $pdo, string $taskId, ?string $ownerName = null): array {
        $p = ccrm_task_people_item($pdo, ['owner' => $ownerName ?? ''], ccrm_task_assignee_rows($pdo, [$taskId])[$taskId] ?? []);
        return ['names' => $p['assignedUsers'], 'ids' => $p['assigneeIds']];
    }

    /** The stored people of one task right now, in the gateway's output shape (mcp_task_people_out). */
    function mcp_task_people_now(\PDO $pdo, string $taskId): array {
        $st = $pdo->prepare("SELECT owner, created_by, completed_by" . mcp_task_people_cols($pdo) . " FROM tasks WHERE id = ? LIMIT 1"); /* recurring-template: by-id read, any task kind */
        $st->execute([$taskId]);
        $row = $st->fetch(\PDO::FETCH_ASSOC) ?: [];
        return mcp_task_people_out($pdo, $row, ccrm_task_assignee_rows($pdo, [$taskId])[$taskId] ?? []);
    }

    /**
     * After ccrm_task_unassign_owner() (record_delete_lib.php) promoted the next assignee to owner, set
     * owner_id to that assignee's id (the promote step writes the name only). Returns the owner name.
     */
    function mcp_task_restamp_owner(\PDO $pdo, string $taskId): string {
        $st = $pdo->prepare("SELECT owner FROM tasks WHERE id = ? LIMIT 1"); /* recurring-template: by-id read, any task kind */
        $st->execute([$taskId]);
        $owner = trim((string)$st->fetchColumn());
        $id = null;
        foreach (ccrm_task_assignee_rows($pdo, [$taskId])[$taskId] ?? [] as $a) {
            if (trim($a['name']) === $owner && $a['id'] !== null) { $id = $a['id']; break; }
        }
        ccrm_task_people_stamp($pdo, $taskId, ['owner' => $owner], ['owner' => $id]);
        return $owner;
    }

    /**
     * SQL for "this person is the (id, name) pair of a column": by id; a name is resolved to its user
     * (ambiguous: refused), and only a name nobody carries is compared as text. Returns [sql, params],
     * or null when neither a name nor an id was given.
     *
     * @param mixed $name
     * @param mixed $id
     */
    function mcp_task_person_filter(\PDO $pdo, string $idCol, string $nameCol, $name, $id = null): ?array {
        $idStr = is_scalar($id) ? trim((string)$id) : '';
        $n = trim((string)(is_scalar($name) ? $name : ''));
        if ($idStr === '' && $n === '') return null;
        if ($idStr !== '') {
            $p = mcp_person($pdo, null, $idStr);
            return ccrm_task_person_sql($pdo, $idCol, $nameCol, $p['id'], $p['name']);
        }
        [$uid, $how] = ccrm_user_ref_match($pdo, $n);
        if ($how === 'ambiguous') {
            throw new \InvalidArgumentException("More than one user is called '{$n}'. Pass the user id instead (list_team_members shows each person's id).");
        }
        if ($uid === null) return ccrm_task_person_sql($pdo, $idCol, $nameCol, null, $n);
        return ccrm_task_person_sql($pdo, $idCol, $nameCol, $uid, ccrm_user_ref_label($pdo, $uid, $n));
    }
}
