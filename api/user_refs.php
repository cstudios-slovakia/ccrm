<?php
/**
 * References to a user are users.id; a name stored next to the id is only a label
 * (the user's last known name). See .agents/rules/identify-by-id.md.
 *
 * Why: a reference by name breaks on a rename ("David" -> "Dávid" left a task its
 * assignee could no longer edit), and the database collation (utf8mb4_unicode_ci)
 * calls "David" and "Dávid" equal while PHP and JavaScript do not, so server and
 * browser disagreed about who was meant. Names are resolved to ids here, once,
 * by one rule:
 *
 *   1. a hint the caller trusts (the stored row's id for that same name);
 *   2. a hint the caller only offers (an id sent by a client), accepted when that
 *      user's current name is the name given;
 *   3. exactly one user with that exact name (binary, no collation);
 *   4. exactly one user with that name ignoring case, accents and spacing.
 *
 * Anything else is unresolved (null): the name is kept and never guessed.
 *
 * Loaded by schema.php (the backfill), sync.php and the task endpoints. Guarded
 * because `php kprnq update` loads api/ and dist/api/ in one process.
 */
if (!function_exists('ccrm_user_ref_norm')) {

    /** Comparison key for a name: trimmed, single-spaced, lower case, no accents. */
    function ccrm_user_ref_norm(?string $name): string {
        $s = trim((string)preg_replace('/\s+/u', ' ', (string)$name));
        if ($s === '') return '';
        if (class_exists('Normalizer')) {
            $d = \Normalizer::normalize($s, \Normalizer::FORM_D);
            if (is_string($d)) $s = (string)preg_replace('/\p{Mn}+/u', '', $d);
        } else {
            $s = strtr($s, [
                'á' => 'a', 'ä' => 'a', 'à' => 'a', 'â' => 'a', 'ã' => 'a', 'å' => 'a', 'Á' => 'A', 'Ä' => 'A', 'À' => 'A', 'Â' => 'A',
                'č' => 'c', 'ć' => 'c', 'ç' => 'c', 'Č' => 'C', 'Ć' => 'C', 'Ç' => 'C', 'ď' => 'd', 'Ď' => 'D',
                'é' => 'e', 'ě' => 'e', 'è' => 'e', 'ê' => 'e', 'ë' => 'e', 'É' => 'E', 'Ě' => 'E', 'È' => 'E',
                'í' => 'i', 'ì' => 'i', 'î' => 'i', 'ï' => 'i', 'Í' => 'I', 'ĺ' => 'l', 'ľ' => 'l', 'Ĺ' => 'L', 'Ľ' => 'L',
                'ň' => 'n', 'ń' => 'n', 'ñ' => 'n', 'Ň' => 'N', 'Ń' => 'N', 'Ñ' => 'N',
                'ó' => 'o', 'ô' => 'o', 'ö' => 'o', 'ő' => 'o', 'ò' => 'o', 'õ' => 'o', 'Ó' => 'O', 'Ô' => 'O', 'Ö' => 'O', 'Ő' => 'O',
                'ŕ' => 'r', 'ř' => 'r', 'Ŕ' => 'R', 'Ř' => 'R', 'š' => 's', 'ś' => 's', 'Š' => 'S', 'Ś' => 'S', 'ß' => 'ss',
                'ť' => 't', 'Ť' => 'T', 'ú' => 'u', 'ů' => 'u', 'ü' => 'u', 'ű' => 'u', 'ù' => 'u', 'û' => 'u',
                'Ú' => 'U', 'Ů' => 'U', 'Ü' => 'U', 'Ű' => 'U', 'ý' => 'y', 'ÿ' => 'y', 'Ý' => 'Y', 'ž' => 'z', 'ź' => 'z', 'ż' => 'z',
                'Ž' => 'Z', 'Ź' => 'Z', 'Ż' => 'Z',
            ]);
        }
        return mb_strtolower($s, 'UTF-8');
    }

    /**
     * Every user once per request: id => name, plus exact and normalised name => ids.
     * Call ccrm_user_ref_forget() after writing users in the same request.
     *
     * @return array{byId: array<string,string>, byExact: array<string,string[]>, byNorm: array<string,string[]>}
     */
    function ccrm_user_ref_directory(\PDO $pdo): array {
        $key = spl_object_id($pdo);
        if (isset($GLOBALS['__ccrm_user_ref_dir'][$key])) return $GLOBALS['__ccrm_user_ref_dir'][$key];
        $dir = ['byId' => [], 'byExact' => [], 'byNorm' => []];
        try {
            $rows = $pdo->query("SELECT `id`, `name` FROM `users`")->fetchAll(\PDO::FETCH_ASSOC);
        } catch (\Throwable $e) {
            $rows = [];
        }
        foreach ($rows as $r) {
            $id = (string)$r['id'];
            $name = trim((string)$r['name']);
            $dir['byId'][$id] = $name;
            if ($name === '') continue;
            $dir['byExact'][$name][] = $id;
            $dir['byNorm'][ccrm_user_ref_norm($name)][] = $id;
        }
        $GLOBALS['__ccrm_user_ref_dir'][$key] = $dir;
        return $dir;
    }

    function ccrm_user_ref_forget(): void {
        $GLOBALS['__ccrm_user_ref_dir'] = [];
    }

    /** Whether the id belongs to an existing user. */
    function ccrm_user_ref_exists(\PDO $pdo, ?string $id): bool {
        return $id !== null && $id !== '' && isset(ccrm_user_ref_directory($pdo)['byId'][$id]);
    }

    /**
     * How a name resolves without hints: [id|null, how] where how is exact, normalized,
     * ambiguous, unmatched or empty. Used by the backfill report as well.
     */
    function ccrm_user_ref_match(\PDO $pdo, ?string $name): array {
        $n = trim((string)$name);
        if ($n === '') return [null, 'empty'];
        $dir = ccrm_user_ref_directory($pdo);
        $exact = $dir['byExact'][$n] ?? [];
        if (count($exact) === 1) return [$exact[0], 'exact'];
        if (count($exact) > 1) return [null, 'ambiguous'];
        $norm = $dir['byNorm'][ccrm_user_ref_norm($n)] ?? [];
        if (count($norm) === 1) return [$norm[0], 'normalized'];
        if (count($norm) > 1) return [null, 'ambiguous'];
        return [null, 'unmatched'];
    }

    /**
     * Resolve one name to a user id by the rule at the top of this file.
     *
     * @param array<string,string> $trusted name => id pairs from stored rows (what this record
     *                                      pointed at before; the name may be an old one)
     * @param string[]             $offered ids a client sent along; used only when that user's
     *                                      current name is $name
     */
    function ccrm_user_ref_resolve(\PDO $pdo, ?string $name, array $trusted = [], array $offered = []): ?string {
        $n = trim((string)$name);
        if ($n === '') return null;
        $dir = ccrm_user_ref_directory($pdo);
        // An id the caller chose explicitly wins, as long as that user really carries the name
        // (two people called "Ján Novák": the one picked, not the one stored before).
        foreach ($offered as $id) {
            if (is_string($id) && $id !== '' && ($dir['byId'][$id] ?? null) === $n) return $id;
        }
        if (isset($trusted[$n]) && $trusted[$n] !== '' && $trusted[$n] !== null) {
            // The stored id for this very name, unless somebody else now carries the name
            // (the old holder was renamed and a new account took it).
            $holders = $dir['byExact'][$n] ?? [];
            if (!$holders || in_array((string)$trusted[$n], $holders, true)) return (string)$trusted[$n];
        }
        foreach ($trusted as $id) {
            if ($id !== null && $id !== '' && ($dir['byId'][(string)$id] ?? null) === $n) return (string)$id;
        }
        // A stale spelling of a stored name (an old tab still says "David" for "Dávid").
        $norm = ccrm_user_ref_norm($n);
        foreach ($trusted as $tName => $id) {
            if ($id !== null && $id !== '' && ccrm_user_ref_norm((string)$tName) === $norm
                && !array_diff($dir['byNorm'][$norm] ?? [], [(string)$id])) {
                return (string)$id;
            }
        }
        return ccrm_user_ref_match($pdo, $n)[0];
    }

    /**
     * The last name a deleted user had, from a label stored beside their id (task assignees,
     * task owners), for a reference that kept only the id (a reaction, a reminder key). Null when
     * nothing records it. Indexed lookups, cached per request; only asked for unknown ids.
     */
    function ccrm_user_ref_last_known(\PDO $pdo, string $id): ?string {
        if ($id === '') return null;
        $cache = &$GLOBALS['__ccrm_user_ref_last'];
        if (is_array($cache) && array_key_exists($id, $cache)) return $cache[$id];
        $name = null;
        foreach (["SELECT `user_name` FROM `task_assignees` WHERE `user_id` = ? AND `user_name` <> '' LIMIT 1",
                  "SELECT `owner` FROM `tasks` /* recurring-template: any row that kept the name is a source of the label */ WHERE `owner_id` = ? AND `owner` <> '' LIMIT 1"] as $sql) {
            try {
                $st = $pdo->prepare($sql);
                $st->execute([$id]);
                $v = $st->fetchColumn();
                if (is_string($v) && $v !== '') { $name = $v; break; }
            } catch (\Throwable $e) { /* id columns not migrated yet */ }
        }
        return $cache[$id] = $name;
    }

    /** The name to show for a reference: the user's current name, else the stored label. */
    function ccrm_user_ref_label(\PDO $pdo, ?string $id, ?string $stored): string {
        if ($id !== null && $id !== '') {
            $cur = ccrm_user_ref_directory($pdo)['byId'][$id] ?? null;
            if ($cur !== null && $cur !== '') return $cur;
        }
        return (string)($stored ?? '');
    }

    /**
     * Id for a stored reference that may predate its id column: the stored id, else the
     * name resolved now (exact or unique normalised match). Read path only; writes nothing.
     */
    function ccrm_user_ref_id_or_resolve(\PDO $pdo, ?string $id, ?string $name): ?string {
        if ($id !== null && $id !== '') return $id;
        return ccrm_user_ref_match($pdo, $name)[0];
    }

    /** Whether the user is the person a stored (id, name) reference points at. */
    function ccrm_user_ref_is(\PDO $pdo, ?string $refId, ?string $refName, ?string $userId): bool {
        if ($userId === null || $userId === '') return false;
        $id = ccrm_user_ref_id_or_resolve($pdo, $refId, $refName);
        return $id !== null && $id === $userId;
    }
}
