<?php
/**
 * CCRM MCP gateway — delete tools for the modules area (docs/MCP-DELETES.md). Wired in through
 * mcp_ext_deletes.php. The deletes themselves are app functions in record_delete_modules_lib.php,
 * the same ones newsletter.php, agency.php, workflows.php, notes.php and delete_file.php call;
 * this file holds no SQL that deletes.
 *
 * Newsletter, agency and automation need only what the app needs: edit on the module (agency
 * workers also the agency.delete toggle). A note and a file check the finer rule inside the lib.
 */

require_once __DIR__ . '/record_delete_modules_lib.php';

function mcp_ext_deletes_modules_permissions(): array {
    return [
        'delete_newsletter_campaign' => ['edit' => ['newsletter']],
        'remove_newsletter_suppression' => ['edit' => ['newsletter']],
        'delete_agency_worker' => ['edit' => ['agency'], 'delete' => ['agency']],
        // The app asks only for agency edit here (no agency.delete toggle); mirrored on purpose.
        'delete_agency_worker_file' => ['edit' => ['agency']],
        'delete_agency_workplace' => ['edit' => ['agency']],
        'delete_agency_shift' => ['edit' => ['agency']],
        'delete_workflow' => ['edit' => ['automation']],
        // The module depends on the record the note hangs on (leads, clients or projects); checked in the lib.
        'delete_note' => ['any_edit' => ['leads', 'clients', 'projects']],
        'delete_file' => ['view' => ['files'], 'edit' => ['files'], 'delete' => ['files']],
    ];
}

function mcp_ext_deletes_modules_tool_definitions(): array {
    $id = fn(string $d) => ['type' => 'string', 'description' => $d];
    $str = fn(string $d) => ['type' => 'string', 'description' => $d];
    return [
        [
            'name' => 'delete_newsletter_campaign',
            'description' => 'Delete one newsletter campaign, as the Delete button in the app does (it leaves the campaign list). A campaign that is sending is refused: it has to be paused or cancelled in the app first. Already-sent campaigns can be deleted too.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => ['id' => $id('Campaign ID (from list_newsletter_campaigns)')], 'required' => ['id']],
        ],
        [
            'name' => 'remove_newsletter_suppression',
            'description' => 'Take e-mail addresses off the newsletter suppression list (the opposite of add_newsletter_suppression), so future campaigns can reach them again. Only do this when the person asked to be re-subscribed or the user is sure the address was suppressed by mistake: people who unsubscribed themselves must not be mailed again against their wish. Addresses that are not on the list are reported as not found.',
            'inputSchema' => ['type' => 'object', 'required' => ['emails'], 'properties' => [
                'emails' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Up to 200 e-mail addresses to remove (see list_newsletter_suppressions)'],
            ]],
        ],
        [
            'name' => 'delete_agency_worker',
            'description' => 'Delete one agency worker (candidate or rented employee) with everything of theirs: uploaded files, checklist, timeline, shifts, placements and payments, as the Delete button in the app does. Allowed for roles with the agency.delete permission. Payments already booked as expenses in the financial ledger stay there. To keep the history, move the worker to an inactive stage with move_agency_worker_stage instead.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => ['id' => $id('Agency worker ID (from list_agency_workers)')], 'required' => ['id']],
        ],
        [
            'name' => 'delete_agency_worker_file',
            'description' => 'Delete one uploaded file of an agency worker (also from the server), as the app does; a checklist item that pointed to it becomes empty again. The app allows this with agency edit rights alone.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => ['id' => $id('Agency worker file ID (from get_agency_worker)')], 'required' => ['id']],
        ],
        [
            'name' => 'delete_agency_workplace',
            'description' => 'Delete one agency workplace, as the app does. Placements and shifts that used it are kept but show no workplace afterwards. To stop using a workplace without losing the link, set it inactive with upsert_agency_workplace instead.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => ['id' => $id('Workplace ID (from list_agency_workplaces)')], 'required' => ['id']],
        ],
        [
            'name' => 'delete_agency_shift',
            'description' => 'Delete one logged agency shift, as the app does. A shift in a month that is already paid out is refused unless the user is an Admin ("Period locked").' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => ['id' => $id('Shift ID (from list_agency_shifts)')], 'required' => ['id']],
        ],
        [
            'name' => 'delete_workflow',
            'description' => 'Delete one automation workflow with its queued runs and its run history, as the app does. To stop it without losing it, use set_workflow_active with active false instead.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => ['id' => $id('Workflow ID (from list_workflows)')], 'required' => ['id']],
        ],
        [
            'name' => 'delete_note',
            'description' => 'Delete one note on a lead, client or project (the free-text notes on the record\'s Notes tab; not timeline entries). Allowed with edit and the delete right of the record\'s module (leads, clients or projects). Notes are not listed by any read tool yet, so only use an ID the user gave you.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => ['id' => $id('Note ID (note-...)')], 'required' => ['id']],
        ],
        [
            'name' => 'delete_file',
            'description' => 'Delete one uploaded file from a lead/client timeline or from a project\'s file slots (also from the server), as the Files screen does; the record and its timeline entry stay. Identify it as list_files does: source + the record id, plus the file name; for source=lead also event_id, the id of the list_files row. Needs the files delete permission. Employee documents cannot be deleted here.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'required' => ['source', 'id', 'file_name'], 'properties' => [
                'source' => ['type' => 'string', 'enum' => ['lead', 'project'], 'description' => 'Where the file hangs: a lead/client or a project'],
                'id' => $id('Lead/client or project ID'),
                'file_name' => $str('The file name exactly as list_files shows it'),
                'event_id' => $id('source=lead only: the timeline entry ID (the id of the list_files row)'),
                'slot' => $str('source=project only: the slot id or label, when the same name is in several slots'),
            ]],
        ],
    ];
}

function mcp_ext_deletes_modules_execute(\PDO $pdo, array $user, string $tool, array $args) {
    $prefix = mcp_delete_audit_prefix($user);
    switch ($tool) {
        case 'delete_newsletter_campaign':
            return mcp_delete_unwrap(ccrm_delete_newsletter_campaign_for_user($pdo, $user, mcp_require_string($args, 'id'), $prefix));

        case 'remove_newsletter_suppression': {
            $emails = $args['emails'] ?? null;
            if (!is_array($emails) || !$emails) throw new \InvalidArgumentException("'emails' must be a non-empty list of e-mail addresses.");
            if (count($emails) > 200) throw new \InvalidArgumentException('At most 200 addresses may be removed at once.');
            $removed = [];
            $notFound = [];
            foreach ($emails as $e) {
                $r = ccrm_delete_newsletter_suppression_for_user($pdo, $user, is_scalar($e) ? (string)$e : '', $prefix);
                if ($r['ok']) { $removed[] = $r['id']; continue; }
                if ($r['status'] === 404 || $r['status'] === 400) { $notFound[] = is_scalar($e) ? (string)$e : ''; continue; }
                throw new \Exception($r['message']);
            }
            if (!$removed) throw new \Exception('None of these addresses is on the suppression list.');
            return ['success' => true, 'removed' => $removed, 'not_on_list' => $notFound];
        }

        case 'delete_agency_worker':
            return mcp_delete_unwrap(ccrm_delete_agency_worker_for_user($pdo, $user, mcp_require_string($args, 'id'), $prefix));

        case 'delete_agency_worker_file':
            return mcp_delete_unwrap(ccrm_delete_agency_worker_file_for_user($pdo, $user, mcp_require_string($args, 'id'), $prefix));

        case 'delete_agency_workplace':
            return mcp_delete_unwrap(ccrm_delete_agency_workplace_for_user($pdo, $user, mcp_require_string($args, 'id'), $prefix));

        case 'delete_agency_shift':
            return mcp_delete_unwrap(ccrm_delete_agency_shift_for_user($pdo, $user, mcp_require_string($args, 'id'), $prefix));

        case 'delete_workflow':
            return mcp_delete_unwrap(ccrm_delete_workflow_for_user($pdo, $user, mcp_require_string($args, 'id'), $prefix));

        case 'delete_note':
            return mcp_delete_unwrap(ccrm_delete_note_for_user($pdo, $user, mcp_require_string($args, 'id'), $prefix));

        case 'delete_file': {
            $source = mcp_enum($args, 'source', ['lead', 'project']);
            if ($source === null) throw new \InvalidArgumentException("'source' must be 'lead' or 'project'. Employee documents cannot be deleted here.");
            $id = mcp_require_string($args, 'id');
            $name = mcp_require_string($args, 'file_name');
            if ($source === 'project') {
                return mcp_delete_unwrap(ccrm_delete_project_file_for_user($pdo, $user, $id, $name, trim((string)($args['slot'] ?? '')), $prefix));
            }
            $eventId = mcp_require_string($args, 'event_id');
            // The same visibility list_files applies: the lead/client module split and the e-mail gate.
            $lead = $pdo->prepare('SELECT id, adjustment FROM leads WHERE id = ?');
            $lead->execute([$id]);
            $leadRow = $lead->fetch(\PDO::FETCH_ASSOC);
            if (!$leadRow || !mcp_lead_module_visible($leadRow)) throw new \Exception("Lead not found with ID: {$id}");
            if (!mcp_can('email')) {
                $t = $pdo->prepare('SELECT type FROM timeline_events WHERE id = ? AND lead_id = ?');
                $t->execute([$eventId, $id]);
                if ($t->fetchColumn() === 'email') throw new \Exception('Timeline entry not found.');
            }
            return mcp_delete_unwrap(ccrm_delete_lead_event_file_for_user($pdo, $user, $id, $eventId, $name, $prefix));
        }
    }
    return MCP_NOT_MINE;
}
