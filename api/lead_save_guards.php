<?php
/**
 * Guards for a lead saved through sync.php, kept here because sync.php is at its size limit.
 *
 * 1. Timeline entries the saving browser never saw survive the save.
 *    sync.php rewrites a saved lead's timeline: it deletes the stored rows and inserts the ones
 *    the browser sent. A row another writer added since that browser last synced (an MCP
 *    log_communication e-mail, a WhatsApp message, a voice note) was not in the payload, so it was
 *    deleted without a word, for example when someone renamed the lead from an older copy.
 *    `timeline_events.written_at` records when a row was last written (insert or update), and the
 *    delete now only takes rows written at or before the browser's snapshot (`baseSyncedAt`). Rows
 *    that predate the column have NULL and behave as before. Mailbox-filed rows (`email-*`) were
 *    never deleted here and still are not.
 *
 * 2. A rename does not take a lead away from its client.
 *    A lead with no `client_id` belongs to its client by name only (src/utils/leadClient.ts), so
 *    renaming the lead, or renaming the client anywhere but the Clients page profile save, moved
 *    the lead (its timeline, e-mails included) out of the client's profile. When a rename would
 *    break that name match, the lead is linked to the client by id instead. The rule follows
 *    clientProfileGroups(): a client record is a `client-*` row or one with adjustment > 0, and
 *    names compare trimmed and lower-cased. Nothing is linked when the match was ambiguous (two
 *    client records of that name) or when the new name belongs to another client.
 *
 * 3. A lead unlinked from its client on purpose stays unlinked.
 *    `leads.client_unlinked` = 1 is set from the lead page's Unlink. sync.php writes `client_id`
 *    with COALESCE (an empty value never clears it), so the unlink is applied here on its own, and
 *    the rename rules above never link such a lead again. A new link clears the flag.
 *
 * Loaded by api/schema.php (the written_at migration), so it is part of ccrm_schema_fingerprint().
 */

require_once __DIR__ . '/record_versions.php';
require_once __DIR__ . '/schema.php';

if (!function_exists('ccrm_ensure_timeline_written_at')) {

    /**
     * Adds `timeline_events.written_at`. Rows that exist when it is added get NULL, not the
     * migration time: those are rows every browser has already seen. Idempotent; DDL, so call it
     * outside a transaction (schema.php's migrations and sync.php's pre-transaction healing).
     */
    function ccrm_ensure_timeline_written_at(PDO $pdo): void {
        try {
            if (!ccrm_table_exists($pdo, 'timeline_events') || ccrm_column_exists($pdo, 'timeline_events', 'written_at')) {
                return;
            }
            $pdo->exec(
                "ALTER TABLE `timeline_events` ADD COLUMN `written_at` TIMESTAMP(3) NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
                 COMMENT 'When the row was last inserted or updated; a lead save from an older browser copy does not delete newer rows. NULL = before the column existed'"
            );
            $pdo->exec("UPDATE `timeline_events` SET `written_at` = NULL");
        } catch (\Throwable $e) {
            // Without the column, sync.php deletes as it always did. Never block a save over it.
            error_log('[ccrm] timeline_events.written_at not added: ' . $e->getMessage());
        }
    }

    /**
     * The WHERE clause and parameters that delete the timeline rows a lead save replaces.
     * Pure, for the tests. $hasWrittenAt: the column exists.
     *
     * @return array{0:string,1:array}
     */
    function ccrm_timeline_prune_query(string $leadId, ?string $baseSyncedAt, bool $hasWrittenAt): array {
        $sql = "DELETE FROM `timeline_events` WHERE `lead_id` = ? AND `id` NOT LIKE 'email-%'";
        $params = [$leadId];
        $base = $baseSyncedAt === null ? '' : trim($baseSyncedAt);
        if ($hasWrittenAt && preg_match('/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?$/', $base)) {
            $sql .= " AND (`written_at` IS NULL OR `written_at` <= ?)";
            $params[] = str_replace('T', ' ', $base);
        }
        return [$sql, $params];
    }

    /** Deletes the timeline rows of a lead that its save replaces (see the file header). */
    function ccrm_timeline_prune_for_save(PDO $pdo, string $leadId, ?string $baseSyncedAt): void {
        static $hasWrittenAt = null;
        if ($hasWrittenAt === null) {
            $hasWrittenAt = ccrm_column_exists($pdo, 'timeline_events', 'written_at');
        }
        [$sql, $params] = ccrm_timeline_prune_query($leadId, $baseSyncedAt, $hasWrittenAt);
        $pdo->prepare($sql)->execute($params);
    }

    function ccrm_rename_name_key($name): string {
        return mb_strtolower(trim((string)$name), 'UTF-8');
    }

    /** A client record, the way src/utils/clientRecord.ts decides it. Takes a stored row or a pushed lead. */
    function ccrm_rename_is_client_record(array $row): bool {
        return strpos((string)($row['id'] ?? ''), 'client-') === 0 || (float)($row['adjustment'] ?? 0) > 0;
    }

    /**
     * Ids of the client records per name key, from the stored rows (snake_case `leads` rows).
     *
     * @return array<string,string[]>
     */
    function ccrm_rename_clients_by_name(array $storedRows): array {
        $out = [];
        foreach ($storedRows as $row) {
            if (!is_array($row) || !ccrm_rename_is_client_record($row)) continue;
            $k = ccrm_rename_name_key($row['name'] ?? '');
            if ($k !== '') $out[$k][] = (string)$row['id'];
        }
        return $out;
    }

    /**
     * The client a renamed lead stays linked to, or null to leave the link alone. Pure.
     *
     * @param array      $incoming the pushed lead (camelCase keys)
     * @param array|null $stored   its stored `leads` row, null for a new lead
     * @param array      $storedRows every stored `leads` row, by id
     */
    function ccrm_lead_rename_keeps_client(array $incoming, ?array $stored, array $storedRows): ?string {
        if ($stored === null || ccrm_rename_is_client_record($incoming) || ccrm_rename_is_client_record($stored)) {
            return null;
        }
        if (!empty($incoming['clientUnlinked']) || (!array_key_exists('clientUnlinked', $incoming) && !empty($stored['client_unlinked']))) {
            return null;
        }
        if (trim((string)($stored['client_id'] ?? '')) !== '' || trim((string)($incoming['clientId'] ?? '')) !== '') {
            return null;
        }
        $oldKey = ccrm_rename_name_key($stored['name'] ?? '');
        $newKey = ccrm_rename_name_key($incoming['name'] ?? '');
        if ($oldKey === '' || $oldKey === $newKey) {
            return null;
        }
        $clients = ccrm_rename_clients_by_name($storedRows);
        if (count($clients[$oldKey] ?? []) !== 1 || isset($clients[$newKey])) {
            return null;
        }
        return $clients[$oldKey][0];
    }

    /**
     * Leads a renamed client record would leave behind: stored, not client records, no `client_id`,
     * still carrying the client's old name. Empty when the old name was shared with another client
     * record (that one keeps the name group). Pure.
     *
     * @return string[] lead ids
     */
    function ccrm_client_rename_left_behind(array $incoming, ?array $stored, array $storedRows): array {
        if ($stored === null || !ccrm_rename_is_client_record($incoming)) {
            return [];
        }
        $clientId = (string)($stored['id'] ?? '');
        $oldKey = ccrm_rename_name_key($stored['name'] ?? '');
        if ($clientId === '' || $oldKey === '' || $oldKey === ccrm_rename_name_key($incoming['name'] ?? '')) {
            return [];
        }
        $out = [];
        foreach ($storedRows as $row) {
            if (!is_array($row) || (string)($row['id'] ?? '') === $clientId) continue;
            if (ccrm_rename_name_key($row['name'] ?? '') !== $oldKey) continue;
            if (ccrm_rename_is_client_record($row)) return [];
            if (trim((string)($row['client_id'] ?? '')) === '' && empty($row['client_unlinked'])) $out[] = (string)$row['id'];
        }
        return $out;
    }

    /**
     * Applies both rename rules to one pushed lead before it is written: may set `clientId` on the
     * lead itself, and links the leads a renamed client would leave behind. The stored link is
     * never cleared by an empty `clientId` (sync.php writes COALESCE), so the link holds.
     */
    function ccrm_apply_rename_links(PDO $pdo, array &$incoming, ?array $stored, array $storedRows): void {
        $keep = ccrm_lead_rename_keeps_client($incoming, $stored, $storedRows);
        if ($keep !== null) {
            $incoming['clientId'] = $keep;
        }
        $left = ccrm_client_rename_left_behind($incoming, $stored, $storedRows);
        if ($left) {
            $marks = implode(', ', array_fill(0, count($left), '?'));
            $pdo->prepare(
                "UPDATE `leads` SET `client_id` = ?, `updated_at` = CURRENT_TIMESTAMP(3)
                 WHERE `id` IN ($marks) AND (`client_id` IS NULL OR `client_id` = '')"
                 . (ccrm_column_exists($pdo, 'leads', 'client_unlinked') ? " AND (`client_unlinked` IS NULL OR `client_unlinked` = 0)" : "")
            )->execute(array_merge([(string)$stored['id']], $left));
            ccrm_bump_version($pdo, 'leads', $left);
        }
    }

    /** Adds `leads.client_unlinked`. Idempotent DDL: schema migrations and sync.php's pre-transaction heal. */
    function ccrm_ensure_lead_client_unlinked(PDO $pdo): void {
        if (ccrm_table_exists($pdo, 'leads') && !ccrm_column_exists($pdo, 'leads', 'client_unlinked')) {
            $pdo->exec("ALTER TABLE `leads` ADD COLUMN `client_unlinked` TINYINT(1) NULL AFTER `client_id`");
        }
    }

    /**
     * The `client_id` / `client_unlinked` write for one pushed lead, or null to leave both alone.
     * Pure. Only a payload that names `clientUnlinked` has an opinion (an older bundle never does).
     *
     * @return array{0: string, 1: array}|null [sql, params]
     */
    function ccrm_client_unlink_write(array $incoming, string $leadId): ?array {
        if (!array_key_exists('clientUnlinked', $incoming)) return null;
        $hasLink = trim((string)($incoming['clientId'] ?? '')) !== '';
        // rv-exempt: built here, run by ccrm_apply_client_unlink(), which marks the row with ccrm_rv_mark()
        if (!empty($incoming['clientUnlinked']) && !$hasLink) {
            return ["UPDATE `leads` SET `client_id` = NULL, `client_unlinked` = 1 WHERE `id` = ? AND (`client_id` IS NOT NULL OR `client_unlinked` IS NULL OR `client_unlinked` = 0)", [$leadId]];
        }
        // rv-exempt: built here, run by ccrm_apply_client_unlink(), which marks the row with ccrm_rv_mark()
        return ["UPDATE `leads` SET `client_unlinked` = NULL WHERE `id` = ? AND `client_unlinked` = 1", [$leadId]];
    }

    /**
     * Applies ccrm_client_unlink_write() after the lead row is written (inside the save transaction).
     * It is part of the tab's own edit of this lead, so the row is marked as written, not derived.
     */
    function ccrm_apply_client_unlink(PDO $pdo, array $incoming, string $leadId, ?array $stored = null): void {
        // Nothing to do for the usual save: stored without the flag, and the push does not unlink.
        if ($stored !== null && empty($stored['client_unlinked']) && empty($incoming['clientUnlinked'])) return;
        $w = ccrm_client_unlink_write($incoming, $leadId);
        if ($w === null) return;
        $stmt = $pdo->prepare($w[0]);
        $stmt->execute($w[1]);
        if ($stmt->rowCount() > 0) ccrm_rv_mark('leads', $leadId);
    }
}
