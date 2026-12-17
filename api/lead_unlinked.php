<?php
/**
 * A lead unlinked from its client on purpose (`leads.client_unlinked`, set from the lead page's
 * Unlink; see api/lead_save_guards.php). Code that still groups leads with clients by name
 * leaves such a lead out, as the app does (src/utils/leadClient.ts). Pure, no dependencies.
 */

if (!function_exists('ccrm_is_deliberately_unlinked')) {

    /** Flagged, without a new link, and not itself a client record (client-* or adjustment > 0). */
    function ccrm_is_deliberately_unlinked(array $r): bool {
        if (empty($r['client_unlinked']) || trim((string)($r['client_id'] ?? '')) !== '') return false;
        return strpos((string)($r['id'] ?? ''), 'client-') !== 0 && (float)($r['adjustment'] ?? 0) <= 0;
    }

    /**
     * The same-name records that belong to $rec's client: an unlinked lead is a scope of its own
     * and never joins its former client's group.
     */
    function ccrm_scope_without_unlinked(array $rec, array $records): array {
        if (ccrm_is_deliberately_unlinked($rec)) return [$rec];
        return array_values(array_filter($records, fn($r) => ($r['id'] ?? null) === ($rec['id'] ?? null) || !ccrm_is_deliberately_unlinked($r)));
    }
}
