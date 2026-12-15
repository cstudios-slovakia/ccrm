<?php
/**
 * People on a ticket by user id (rule: .agents/rules/identify-by-id.md).
 *
 * tickets.assignee_id is the assignee (older rows may hold a name there); assignee_name is its
 * label. tickets.watchers_json keeps the watchers' names (labels, read by older backends and
 * exports); tickets.watcher_ids_json is the identity: a list aligned with it, a users.id or
 * null where no single user carries the name.
 */
require_once __DIR__ . '/user_refs.php';

if (!function_exists('ccrm_ticket_watcher_ids')) {
    /** Decode a JSON list column; anything else is an empty list. */
    function ccrm_ticket_json_list($raw): array {
        if (is_array($raw)) return array_values($raw);
        $v = (is_string($raw) && $raw !== '') ? json_decode($raw, true) : null;
        return is_array($v) ? array_values($v) : [];
    }

    /**
     * The users.id for each watcher a client sent (names; an id is accepted as well), aligned
     * with $names. $prevNames/$prevIds are what the row held, so a watcher whose name changed
     * since keeps the id; a name nobody (or more than one user) carries stays null.
     */
    function ccrm_ticket_watcher_ids(\PDO $pdo, array $names, array $prevNames = [], array $prevIds = []): array {
        $trusted = [];
        foreach ($prevNames as $i => $n) {
            $id = $prevIds[$i] ?? null;
            if (is_string($n) && is_string($id) && $id !== '') $trusted[$n] = $id;
        }
        $out = [];
        foreach ($names as $n) {
            $n = is_scalar($n) ? trim((string)$n) : '';
            $out[] = $n === '' ? null : (ccrm_user_ref_exists($pdo, $n) ? $n : ccrm_user_ref_resolve($pdo, $n, $trusted));
        }
        return $out;
    }

    /** The ids that go with stored watchers: the stored list when it is aligned, else a match by name. */
    function ccrm_ticket_stored_watcher_ids(\PDO $pdo, array $watchers, $storedIds): array {
        $ids = $storedIds === null ? null : ccrm_ticket_json_list($storedIds);
        $out = [];
        foreach ($watchers as $i => $w) {
            $id = ($ids !== null && count($ids) === count($watchers)) ? ($ids[$i] ?? null) : null;
            if (!is_string($id) || $id === '') {
                $w = is_scalar($w) ? (string)$w : '';
                $id = ccrm_user_ref_exists($pdo, $w) ? $w : ccrm_user_ref_match($pdo, $w)[0];
            }
            $out[] = $id;
        }
        return $out;
    }

    /**
     * Who is on a ticket, for the read scope: user ids decide; a name counts only for an entry
     * no user can be found for (so a renamed watcher keeps the ticket, a namesake does not get it).
     * @return array{ids: string[], names: string[]}
     */
    function ccrm_ticket_scope_people(\PDO $pdo, $assigneeId, $assigneeName, array $watchers, array $watcherIds): array {
        $ids = []; $names = [];
        $aid = trim((string)$assigneeId);
        if ($aid !== '' && ccrm_user_ref_exists($pdo, $aid)) {
            $ids[] = $aid;
        } else {
            foreach ([$aid, trim((string)$assigneeName)] as $n) {
                if ($n === '') continue;
                $id = ccrm_user_ref_match($pdo, $n)[0];
                if ($id !== null) $ids[] = $id; else $names[] = $n;
            }
        }
        foreach ($watchers as $i => $w) {
            $id = $watcherIds[$i] ?? null;
            if (is_string($id) && $id !== '') $ids[] = $id;
            elseif (is_scalar($w) && trim((string)$w) !== '') $names[] = trim((string)$w);
        }
        return ['ids' => array_values(array_unique($ids)), 'names' => array_values(array_unique($names))];
    }
}
