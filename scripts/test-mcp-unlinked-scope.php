<?php
/**
 * Offline check: MCP client scopes leave out a lead unlinked from its client on purpose
 * (`leads.client_unlinked`, api/lead_save_guards.php), as the app does. No database.
 * Run:  php scripts/test-mcp-unlinked-scope.php
 */
chdir(dirname(__DIR__));
require_once __DIR__ . '/../public/api/lead_unlinked.php';

$fails = 0;
$check = function (string $name, bool $ok) use (&$fails) {
    echo ($ok ? "ok   " : "FAIL ") . $name . "\n";
    if (!$ok) $fails++;
};
$client = ['id' => 'client-1', 'name' => 'Acme', 'client_id' => null, 'adjustment' => 0];
$lead = ['id' => 'lead-1', 'name' => 'Acme', 'client_id' => null, 'adjustment' => 0];
$unlinked = ['id' => 'lead-2', 'name' => 'Acme', 'client_id' => null, 'client_unlinked' => 1, 'adjustment' => 0];
$all = [$client, $lead, $unlinked];

$ids = fn($rows) => array_column($rows, 'id');
$check('the client scope leaves out the unlinked lead', $ids(ccrm_scope_without_unlinked($client, $all)) === ['client-1', 'lead-1']);
$check('the unlinked lead is a scope of its own', $ids(ccrm_scope_without_unlinked($unlinked, $all)) === ['lead-2']);
$check('a stale flag next to a link counts as linked',
    !ccrm_is_deliberately_unlinked(['id' => 'lead-3', 'client_id' => 'client-1', 'client_unlinked' => 1]));
$check('a client record is never treated as unlinked',
    !ccrm_is_deliberately_unlinked(['id' => 'client-2', 'client_unlinked' => 1]));

echo $fails === 0 ? "\nall passed\n" : "\n$fails FAILED\n";
exit($fails === 0 ? 0 : 1);
