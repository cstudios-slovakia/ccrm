<?php
/**
 * CCRM MCP gateway — delete tools for the tasks area (docs/MCP-DELETES.md). Wired in through
 * mcp_ext_deletes.php. The deletes themselves are app functions in record_delete_tasks_lib.php,
 * the same ones the app endpoints call; this file holds no SQL that deletes.
 *
 * Time entries, task comments, task files, weekly plan cards, recurring task templates and the
 * custom calendars (with their events). The permission rules the app has finer than a module
 * toggle (owner, author, uploader, locked weeks) are checked inside the shared functions.
 */

require_once __DIR__ . '/record_delete_tasks_lib.php';

function mcp_ext_deletes_tasks_permissions(): array {
    return [
        // Owner or time_tracking_team, locked weeks and the admin override are checked inside.
        'delete_time_entry' => ['edit' => ['time_tracking']],
        // Author / uploader or Admin is checked inside, as in the app.
        'delete_task_comment' => ['edit' => ['tasks']],
        'delete_task_file' => ['edit' => ['tasks']],
        'delete_weekly_plan_card' => ['edit' => ['tasks.weekly_plan']],
        // As in the app: edit on tasks plus the tasks.delete toggle (Admin: always).
        'delete_recurring_task' => ['edit' => ['tasks'], 'delete' => ['tasks']],
        'delete_custom_calendar' => ['edit' => ['tasks']],
        'delete_calendar_event' => ['edit' => ['tasks']],
    ];
}

function mcp_ext_deletes_tasks_tool_definitions(): array {
    $id = fn(string $d) => ['type' => 'string', 'description' => $d];
    $app = ', as the Delete button in the app does.';
    return [
        [
            'name' => 'delete_time_entry',
            'description' => 'Delete one tracked time entry' . $app . ' Only the entry\'s owner may, or a role with time_tracking_team for a teammate\'s entry; an entry in a locked week (old, approved or in a paid payroll month) can only be deleted by an Admin. The entry is hidden from lists and totals, and the worked time of overlapping entries is recalculated. To correct an entry instead, use update_time_entry.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => ['id' => $id('Time entry ID (from list_time_entries)')], 'required' => ['id']],
        ],
        [
            'name' => 'delete_task_comment',
            'description' => 'Delete one chat comment of a task' . $app . ' Only the comment\'s author or an Admin may; images posted with it are removed too. Find the comment id with get_task_chat.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => [
                'task_id' => $id('Task ID the comment belongs to'),
                'comment_id' => ['type' => 'integer', 'description' => 'Comment ID (from get_task_chat)'],
            ], 'required' => ['task_id', 'comment_id']],
        ],
        [
            'name' => 'delete_task_file',
            'description' => 'Delete one file attached to a task' . $app . ' Only the person who uploaded it or an Admin may; the stored file is removed from the server. Find the file id with get_task.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => [
                'task_id' => $id('Task ID the file belongs to'),
                'file_id' => $id('File ID (from get_task)'),
            ], 'required' => ['task_id', 'file_id']],
        ],
        [
            'name' => 'delete_weekly_plan_card',
            'description' => 'Delete one weekly plan card' . $app . ' Cards are shared by the whole team. To mark a card as done instead, use update_weekly_plan_card.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => ['id' => $id('Weekly plan card ID (from get_weekly_plan)')], 'required' => ['id']],
        ],
        [
            'name' => 'delete_recurring_task',
            'description' => 'Delete one recurring task template (the rule that creates tasks on a schedule)' . $app . ' Tasks it already created stay as ordinary tasks. Needs the tasks.delete permission. To stop it without losing it, pause it with update_recurring_task instead.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => ['id' => $id('Recurring task ID (from list_recurring_tasks)')], 'required' => ['id']],
        ],
        [
            'name' => 'delete_custom_calendar',
            'description' => 'Delete one custom calendar (for example a meeting room or vehicle calendar) together with all its events' . $app . ' Calendars are shared by the whole workspace.' . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => ['id' => $id('Custom calendar ID (from list_custom_calendars)')], 'required' => ['id']],
        ],
        [
            'name' => 'delete_calendar_event',
            'description' => 'Delete one event of a custom calendar' . $app . MCP_DELETE_NOTE,
            'inputSchema' => ['type' => 'object', 'properties' => ['id' => $id('Calendar event ID (from list_calendar_events)')], 'required' => ['id']],
        ],
    ];
}

function mcp_ext_deletes_tasks_execute(\PDO $pdo, array $user, string $tool, array $args) {
    $prefix = mcp_delete_audit_prefix($user);
    switch ($tool) {
        case 'delete_time_entry':
            return mcp_delete_unwrap(ccrm_delete_time_entry_for_user($pdo, $user, mcp_require_string($args, 'id'), $prefix));

        case 'delete_task_comment': {
            $taskId = mcp_require_string($args, 'task_id');
            $commentId = $args['comment_id'] ?? null;
            if (!is_int($commentId) && !(is_string($commentId) && ctype_digit($commentId))) {
                throw new \InvalidArgumentException("'comment_id' must be the numeric comment id from get_task_chat.");
            }
            return mcp_delete_unwrap(ccrm_delete_task_comment_for_user($pdo, $user, $taskId, (int)$commentId, $prefix));
        }

        case 'delete_task_file':
            return mcp_delete_unwrap(ccrm_delete_task_file_for_user($pdo, $user, mcp_require_string($args, 'task_id'), mcp_require_string($args, 'file_id'), $prefix));

        case 'delete_weekly_plan_card':
            return mcp_delete_unwrap(ccrm_delete_weekly_plan_card_for_user($pdo, $user, mcp_require_string($args, 'id'), $prefix));

        case 'delete_recurring_task': {
            $id = mcp_require_string($args, 'id');
            // Same visibility as list_recurring_tasks: a template the key's owner cannot see is "not found".
            [$scopeSql, $scopeParams] = mcp_task_scope($user, 't');
            $stmt = $pdo->prepare("SELECT t.id FROM tasks t WHERE t.id = ? AND t.task_kind = 'recurring'" . ($scopeSql !== '' ? " AND $scopeSql" : '') . ' LIMIT 1'); /* recurring-template: mcp delete visibility */
            $stmt->execute(array_merge([$id], $scopeParams));
            if ($stmt->fetchColumn() === false) throw new \Exception("Recurring task not found with ID: {$id}");
            return mcp_delete_unwrap(ccrm_delete_recurring_task_for_user($pdo, $user, $id, $prefix));
        }

        case 'delete_custom_calendar':
            return mcp_delete_unwrap(ccrm_delete_custom_calendar_for_user($pdo, $user, mcp_require_string($args, 'id'), $prefix));

        case 'delete_calendar_event':
            return mcp_delete_unwrap(ccrm_delete_calendar_event_for_user($pdo, $user, mcp_require_string($args, 'id'), $prefix));
    }
    return MCP_NOT_MINE;
}
