<?php
/**
 * What sync.php does with the deletions a save still asks for (docs/SYNC-SAFETY.md, phase 4).
 *
 * A save never deletes a business record. Until phase 4 a record missing from a tab's copy counted as
 * deleted (a v2 `deleted` block, or the omission of a v1 full snapshot), which is how one empty tab
 * wiped an install on 2026-07-06, 2026-07-10 and 2026-12-15. A deletion is now a request of its own
 * (api/record_delete.php). sync.php applies the rest of the save as before, ignores the deletions and
 * calls this file to say so in the answer.
 *
 * What an old tab does with the answer (checked against the v1.14.37 bundle):
 *   - `conflicts` lists the ids it believes it deleted: it sets "pull again" and shows "Some changes were
 *     not saved on the server. They will be retried, or revert after refresh.", and on the next poll the
 *     records come back from the server. It does not loop: the pull resets its baseline.
 *   - `deleteBlocked` (table => ids) keeps that collection's baseline, so nothing is marked saved.
 *   - `deletesIgnored` / `reloadRequired` are new keys an older bundle ignores; the current client
 *     never triggers them, since it does not send deletions at all.
 */

/**
 * The ids a save asked to delete, by sync collection, and whether it was a legacy full snapshot (the
 * only way such a save deleted anything was by omission, which is not listed per id: a snapshot of
 * 800 records would have to be compared with the database to name them, and nothing is deleted).
 *
 * @return array{named: array<string,string[]>, legacy: bool}
 */
function ccrm_sync_ignored_deletes(array $payload, bool $isDeltaSync): array {
    $named = [];
    $deleted = (isset($payload['deleted']) && is_array($payload['deleted'])) ? $payload['deleted'] : [];
    foreach ($deleted as $collection => $ids) {
        if (!is_string($collection) || !is_array($ids)) continue;
        if ($collection === 'unifiedEntriesData') {
            // { "<entryId>": ["<rowId>", ...] }
            foreach ($ids as $entryIds) {
                foreach (ccrm_explicit_deleted_ids(['x' => $entryIds], 'x') as $id) $named[$collection][] = $id;
            }
            continue;
        }
        $list = ccrm_explicit_deleted_ids($deleted, $collection);
        if ($list) $named[$collection] = $list;
    }
    return ['named' => $named, 'legacy' => !$isDeltaSync];
}

/** Database table of each sync collection a tab may name in `deleted` (the `deleteBlocked` key is the table). */
function ccrm_sync_collection_tables(): array {
    return [
        'leads' => 'leads', 'meetingNotes' => 'meeting_notes', 'users' => 'users',
        'projectTypes' => 'project_types', 'projects' => 'projects',
        'customDashboards' => 'custom_dashboards', 'warehouses' => 'warehouses',
        'suppliers' => 'suppliers', 'warehouseItems' => 'warehouse_items',
        'warehouseBatches' => 'warehouse_batches', 'warehouseMovements' => 'warehouse_movements',
        'financialCategories' => 'financial_categories', 'clientCategories' => 'client_categories',
        'clientContacts' => 'client_contacts', 'offerCategories' => 'offer_categories',
        'financialRecords' => 'financial_records', 'invoicesOffers' => 'invoices_offers',
        'aiCustomTemplates' => 'ai_custom_templates', 'employees' => 'employees',
        'employeeSalaries' => 'employee_salaries', 'employeeVacations' => 'employee_vacations',
        'orders' => 'orders', 'tickets' => 'tickets', 'supportContracts' => 'support_contracts',
    ];
}

/**
 * The answer's part about ignored deletions. Adds the ids to $conflictedIds (the answer's `conflicts`)
 * and to $GLOBALS['ccrm_delete_blocked'] (`deleteBlocked`), and returns the extra top-level keys.
 *
 * @param array{named: array<string,string[]>, legacy: bool} $ignored
 * @return array{deletesIgnored: bool, reloadRequired: bool}
 */
function ccrm_sync_ignored_deletes_report(array $ignored, array &$conflictedIds): array {
    $tables = ccrm_sync_collection_tables();
    foreach ($ignored['named'] as $collection => $ids) {
        $conflictedIds[$collection] = array_values(array_unique(array_merge($conflictedIds[$collection] ?? [], $ids)));
        if (isset($tables[$collection])) {
            $GLOBALS['ccrm_delete_blocked'] = $GLOBALS['ccrm_delete_blocked'] ?? [];
            $GLOBALS['ccrm_delete_blocked'][$tables[$collection]] = array_values(array_unique(array_merge($GLOBALS['ccrm_delete_blocked'][$tables[$collection]] ?? [], $ids)));
        }
    }
    $any = $ignored['named'] !== [] || $ignored['legacy'];
    if ($ignored['named'] !== []) {
        error_log('[ccrm] IGNORED deletions in a save (a deletion is a request of its own): ' . implode(', ', array_map(fn($c, $ids) => $c . ' x' . count($ids), array_keys($ignored['named']), $ignored['named'])));
    }
    return ['deletesIgnored' => $any, 'reloadRequired' => $any];
}
