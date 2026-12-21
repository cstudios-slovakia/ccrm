<?php
/**
 * Offline checks for api/lead_save_guards.php (a rename or a stale lead save must not lose timeline
 * entries or the client link) and for the mailbox rule of ccrm_merge_user_metadata(). No database.
 * Run:  php scripts/test-lead-save-guards.php
 */
chdir(dirname(__DIR__));
require_once __DIR__ . '/../public/api/lead_save_guards.php';

$fails = 0;
$check = function (string $name, bool $ok) use (&$fails) {
    echo ($ok ? "ok   " : "FAIL ") . $name . "\n";
    if (!$ok) { $fails++; }
};
$row = fn($id, $name, $clientId = null, $adjustment = 0) =>
    ['id' => $id, 'name' => $name, 'client_id' => $clientId, 'adjustment' => $adjustment];
$push = fn($id, $name, $clientId = null, $adjustment = 0) =>
    ['id' => $id, 'name' => $name, 'clientId' => $clientId, 'adjustment' => $adjustment];
$byId = function (array $rows) { $out = []; foreach ($rows as $r) $out[$r['id']] = $r; return $out; };

// --- timeline prune ---------------------------------------------------------------------------
[$sql, $params] = ccrm_timeline_prune_query('lead-1', '2026-12-02 10:00:00.123', true);
$check('a save from a snapshot only deletes rows written up to it',
    strpos($sql, '`written_at` IS NULL OR `written_at` <= ?') !== false && $params === ['lead-1', '2026-12-02 10:00:00.123']);
$check('...and never a mailbox-filed row', strpos($sql, "NOT LIKE 'email-%'") !== false);
[$sql, $params] = ccrm_timeline_prune_query('lead-1', '2026-12-02T10:00:00', true);
$check('an ISO snapshot time is compared as a DB time', $params[1] === '2026-12-02 10:00:00');
[$sql, $params] = ccrm_timeline_prune_query('lead-1', null, true);
$check('a client without a snapshot deletes as before', strpos($sql, 'written_at') === false && $params === ['lead-1']);
[$sql, $params] = ccrm_timeline_prune_query('lead-1', 'yesterday; DROP TABLE x', true);
$check('a malformed snapshot is ignored, not put into the query', strpos($sql, 'written_at') === false && $params === ['lead-1']);
[$sql, $params] = ccrm_timeline_prune_query('lead-1', '2026-12-02 10:00:00', false);
$check('without the column it deletes as before', strpos($sql, 'written_at') === false);

// --- a renamed lead keeps its client ------------------------------------------------------------
$rows = $byId([$row('client-1', 'Acme'), $row('lead-1', 'Acme'), $row('client-2', 'Beta')]);
$check('a lead matched to its client by name stays with it when renamed',
    ccrm_lead_rename_keeps_client($push('lead-1', 'Acme - windows'), $rows['lead-1'], $rows) === 'client-1');
$check('case and spaces do not count as a rename',
    ccrm_lead_rename_keeps_client($push('lead-1', '  acme '), $rows['lead-1'], $rows) === null);
$check('a lead renamed to another client goes to that client (no link)',
    ccrm_lead_rename_keeps_client($push('lead-1', 'beta'), $rows['lead-1'], $rows) === null);
$check('a lead already linked keeps its own link',
    ccrm_lead_rename_keeps_client($push('lead-1', 'X'), $row('lead-1', 'Acme', 'client-9'), $rows) === null);
$check('a link sent with the save wins',
    ccrm_lead_rename_keeps_client($push('lead-1', 'X', 'client-2'), $rows['lead-1'], $rows) === null);
$check('a new lead is left alone', ccrm_lead_rename_keeps_client($push('lead-new', 'X'), null, $rows) === null);
$check('a lead with no client of its old name is left alone',
    ccrm_lead_rename_keeps_client($push('lead-7', 'Y'), $row('lead-7', 'Nobody'), $rows) === null);
$two = $byId([$row('client-1', 'Acme'), $row('client-3', 'ACME'), $row('lead-1', 'Acme')]);
$check('two clients of the old name: nothing is guessed',
    ccrm_lead_rename_keeps_client($push('lead-1', 'Z'), $two['lead-1'], $two) === null);
$adj = $byId([$row('lead-a', 'Gamma', null, 500), $row('lead-1', 'Gamma')]);
$check('a client through a positive adjustment counts as the client',
    ccrm_lead_rename_keeps_client($push('lead-1', 'Gamma 2'), $adj['lead-1'], $adj) === 'lead-a');
$check('a renamed client record is not linked to itself or anyone',
    ccrm_lead_rename_keeps_client($push('client-1', 'Acme Ltd'), $rows['client-1'], $rows) === null);

// --- a renamed client keeps its name-matched leads ----------------------------------------------
$rows = $byId([
    $row('client-1', 'Acme'), $row('lead-1', 'acme'), $row('lead-2', 'Acme', 'client-1'),
    $row('lead-3', 'Acme', 'client-5'), $row('lead-4', 'Other'),
]);
$check('renaming a client links the unlinked leads of its old name',
    ccrm_client_rename_left_behind($push('client-1', 'Acme Ltd'), $rows['client-1'], $rows) === ['lead-1']);
$check('no rename, nothing to link', ccrm_client_rename_left_behind($push('client-1', 'ACME'), $rows['client-1'], $rows) === []);
$check('a pipeline lead renamed links nobody', ccrm_client_rename_left_behind($push('lead-4', 'X'), $rows['lead-4'], $rows) === []);
$dup = $byId([$row('client-1', 'Acme'), $row('client-2', 'Acme'), $row('lead-1', 'Acme')]);
$check('another client still carries the old name: its group keeps the leads',
    ccrm_client_rename_left_behind($push('client-1', 'Acme Ltd'), $dup['client-1'], $dup) === []);

// --- the mailbox belongs to the account owner ---------------------------------------------------
require_once __DIR__ . '/../public/api/auth.php';
$stored = json_encode(['language' => 'sk', 'emailSettings' => ['imapHost' => 'mail.x.sk', 'imapPassword' => 'enc:v1:abc', 'isValidated' => true]]);
$adminCopy = json_encode(['language' => 'sk', 'preferences' => ['a' => 1]]);
$merged = json_decode(ccrm_merge_user_metadata($adminCopy, $stored, true), true);
$check('an admin save from a copy without the mailbox keeps the stored mailbox',
    ($merged['emailSettings']['imapHost'] ?? '') === 'mail.x.sk' && $merged['emailSettings']['imapPassword'] === 'enc:v1:abc' && $merged['preferences'] === ['a' => 1]);
$staleAdmin = json_encode(['emailSettings' => ['imapHost' => 'old.x.sk', 'isValidated' => false]]);
$merged = json_decode(ccrm_merge_user_metadata($staleAdmin, $stored, true), true);
$check('...and an admin copy with an older mailbox cannot overwrite it', $merged['emailSettings']['imapHost'] === 'mail.x.sk' && $merged['emailSettings']['isValidated'] === true);
$merged = json_decode(ccrm_merge_user_metadata($staleAdmin, json_encode(['language' => 'sk']), true), true);
$check('...nor give a colleague a mailbox they do not have', !isset($merged['emailSettings']));
$merged = json_decode(ccrm_merge_user_metadata($adminCopy, $stored, false), true);
$check('the owner\'s own save without the key keeps the mailbox too', $merged['emailSettings']['imapHost'] === 'mail.x.sk');
$check('a save with nothing stored and nothing sent is passed through untouched', ccrm_merge_user_metadata($adminCopy, json_encode(['language' => 'sk']), true) === $adminCopy);

// --- a lead unlinked on purpose stays unlinked ---------------------------------------------------
$rows = $byId([$row('client-1', 'Acme'), $row('lead-1', 'Acme') + ['client_unlinked' => 1]]);
$check('a renamed lead unlinked on purpose is not linked back by name',
    ccrm_lead_rename_keeps_client($push('lead-1', 'Acme 2'), $rows['lead-1'], $rows) === null);
$check('...nor when the push itself carries the flag',
    ccrm_lead_rename_keeps_client($push('lead-1', 'Acme 2') + ['clientUnlinked' => true], $row('lead-1', 'Acme'), $byId([$row('client-1', 'Acme'), $row('lead-1', 'Acme')])) === null);
$check('a renamed client does not pick up a lead unlinked from it',
    ccrm_client_rename_left_behind($push('client-1', 'Acme Ltd'), $rows['client-1'], $rows) === []);
[$sql, $params] = ccrm_client_unlink_write(['clientId' => null, 'clientUnlinked' => true], 'lead-1');
$check('an unlink clears client_id and sets the flag', strpos($sql, '`client_id` = NULL, `client_unlinked` = 1') !== false && $params === ['lead-1']);
[$sql] = ccrm_client_unlink_write(['clientId' => 'client-2', 'clientUnlinked' => false], 'lead-1');
$check('a new link only clears the flag', strpos($sql, '`client_unlinked` = NULL') !== false && strpos($sql, '`client_id`') === false);
[$sql] = ccrm_client_unlink_write(['clientId' => 'client-2', 'clientUnlinked' => true], 'lead-1');
$check('a link wins over a stale flag', strpos($sql, '`client_id` = NULL') === false);
$check('an older bundle without the key changes nothing', ccrm_client_unlink_write(['clientId' => null], 'lead-1') === null);

echo $fails === 0 ? "\nall passed\n" : "\n$fails FAILED\n";
exit($fails === 0 ? 0 : 1);
