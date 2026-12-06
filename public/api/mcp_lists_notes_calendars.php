<?php
/**
 * CCRM MCP gateway: read tools for notes and custom calendars, so the AI can find a note,
 * calendar or calendar event by itself (for example before delete_note, delete_custom_calendar
 * or delete_calendar_event) instead of needing its ID from the user. Included by mcp.php.
 *
 * Who sees what follows the app's own endpoints:
 *  - notes (notes.php): the module of the record a note hangs on (`leads`, `clients` for a
 *    client row, `projects`) and, for a project, the project's own visibility
 *    (ccrm_note_record_visible());
 *  - custom calendars (custom_calendars.php): view on `tasks`; calendars are shared by the whole
 *    workspace. Deleted (soft-deleted) calendars and events are not listed.
 *
 * Read only: nothing here writes.
 */

require_once __DIR__ . '/record_delete_modules_lib.php';
require_once __DIR__ . '/notes_migration.php';

const MCP_NOTES_SCAN_CAP = 2000;

function mcp_lists_notes_calendars_permissions(): array {
    return [
        'list_notes' => ['any' => ['leads', 'clients', 'projects']],
        'list_custom_calendars' => ['view' => ['tasks']],
        'list_calendar_events' => ['view' => ['tasks']],
    ];
}

function mcp_lists_notes_calendars_tool_definitions(): array {
    $str = fn(string $d) => ['type' => 'string', 'description' => $d];
    return [
        [
            'name' => 'list_notes',
            'description' => 'List the free-text notes on leads, clients and projects (the Notes tab of a record; not timeline entries), newest first. Give entity_type and entity_id for one record\'s notes, or leave them out to search across every record you may see; query filters by text. Each row has the note ID (for delete_note), the record it hangs on and its name, the author and when it was written (the writer\'s local time).',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'entity_type' => ['type' => 'string', 'enum' => ['lead', 'project'], 'description' => 'lead (also for a client) or project; give together with entity_id'],
                'entity_id' => $str('The lead/client or project ID'),
                'query' => $str('Only notes whose text contains this (case-insensitive)'),
                'author' => $str('Only notes written by this person (name as shown in the app)'),
                'limit' => ['type' => 'integer', 'description' => 'Maximum rows (default 50, at most 200)'],
            ]],
        ],
        [
            'name' => 'list_custom_calendars',
            'description' => 'List the custom calendars (for example a meeting room, company car or showroom calendar) with their IDs (for delete_custom_calendar and list_calendar_events) and how many events each holds. Calendars are shared by the whole workspace.',
            'inputSchema' => ['type' => 'object', 'properties' => new \stdClass()],
        ],
        [
            'name' => 'list_calendar_events',
            'description' => 'List events of the custom calendars, in date order, with their IDs (for delete_calendar_event). Filter by calendar, by a date range (events that overlap it) and by text in the title or notes.',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'calendar_id' => $str('Only this calendar (from list_custom_calendars)'),
                'from' => $str('YYYY-MM-DD: only events that end on or after this day'),
                'to' => $str('YYYY-MM-DD: only events that start on or before this day'),
                'query' => $str('Only events whose title or notes contain this (case-insensitive)'),
                'limit' => ['type' => 'integer', 'description' => 'Maximum rows (default 100, at most 500)'],
            ]],
        ],
    ];
}

function mcp_lists_notes_calendars_execute(\PDO $pdo, array $user, string $tool, array $args) {
    switch ($tool) {
        case 'list_notes': return mcp_list_notes($pdo, $user, $args);
        case 'list_custom_calendars': return mcp_list_custom_calendars($pdo);
        case 'list_calendar_events': return mcp_list_calendar_events($pdo, $args);
    }
    return MCP_NOT_MINE;
}

function mcp_list_notes(\PDO $pdo, array $user, array $args): array {
    if (function_exists('ccrm_notes_ensure_table')) ccrm_notes_ensure_table($pdo);
    $scope = ccrm_read_scope($pdo, $user);
    $limit = min(max(1, (int)($args['limit'] ?? 50)), 200);
    $type = trim((string)($args['entity_type'] ?? ''));
    $entityId = trim((string)($args['entity_id'] ?? ''));
    if (($type === '') !== ($entityId === '')) {
        throw new \InvalidArgumentException("Give 'entity_type' and 'entity_id' together, or neither.");
    }
    if ($type !== '' && !in_array($type, ['lead', 'project'], true)) {
        throw new \InvalidArgumentException("'entity_type' must be 'lead' or 'project'.");
    }

    // The modules the caller may read, as SQL over the stored rows (same classifier as notes.php).
    $kinds = [];
    if (mcp_can('leads')) $kinds[] = "(n.entity_type = 'lead' AND n.entity_id NOT LIKE 'client-%')";
    if (mcp_can('clients')) $kinds[] = "(n.entity_type = 'lead' AND n.entity_id LIKE 'client-%')";
    if (mcp_can('projects')) $kinds[] = "n.entity_type = 'project'";
    if (!$kinds) return [];
    $where = ['(' . implode(' OR ', $kinds) . ')'];
    $params = [];
    if ($type !== '') {
        $where[] = 'n.entity_type = ? AND n.entity_id = ?';
        array_push($params, $type, $entityId);
    }
    $q = trim((string)($args['query'] ?? ''));
    if ($q !== '') {
        $where[] = 'n.content LIKE ?';
        $params[] = '%' . addcslashes($q, '%_\\') . '%';
    }
    $author = trim((string)($args['author'] ?? ''));
    if ($author !== '') {
        $where[] = 'n.author = ?';
        $params[] = $author;
    }
    $stmt = $pdo->prepare("SELECT n.id, n.entity_type, n.entity_id, n.content, n.author, n.created_at, n.updated_at,
            CASE WHEN n.entity_type = 'project' THEN p.name ELSE l.name END AS record_name
        FROM notes n
        LEFT JOIN leads l ON n.entity_type = 'lead' AND l.id = n.entity_id
        LEFT JOIN projects p ON n.entity_type = 'project' AND p.id = n.entity_id
        WHERE " . implode(' AND ', $where) . '
        ORDER BY n.created_at DESC, n.id DESC LIMIT ' . MCP_NOTES_SCAN_CAP);
    $stmt->execute($params);
    $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC);

    // A project's notes follow the project's own visibility (projects.view_all off).
    $projectIds = array_values(array_unique(array_map(
        fn($r) => (string)$r['entity_id'],
        array_filter($rows, fn($r) => $r['entity_type'] === 'project')
    )));
    $visibleProjects = $projectIds ? ccrm_visible_project_ids($pdo, $scope, $projectIds) : [];

    $out = [];
    foreach ($rows as $r) {
        if ($r['entity_type'] === 'project' && empty($visibleProjects[(string)$r['entity_id']])) continue;
        $isClient = $r['entity_type'] === 'lead' && strpos((string)$r['entity_id'], 'client-') === 0;
        $out[] = [
            'id' => $r['id'],
            'record_type' => $r['entity_type'] === 'project' ? 'project' : ($isClient ? 'client' : 'lead'),
            'record_id' => $r['entity_id'],
            'record_name' => $r['record_name'],
            'content' => $r['content'],
            'author' => $r['author'],
            'created_at' => $r['created_at'],
            'updated_at' => $r['updated_at'],
        ];
        if (count($out) >= $limit) break;
    }
    return $out;
}

function mcp_list_custom_calendars(\PDO $pdo): array {
    if (function_exists('ccrm_migrate_custom_calendars')) ccrm_migrate_custom_calendars($pdo);
    $rows = $pdo->query("SELECT c.id, c.name, c.color, c.description, c.created_by, c.created_at, c.updated_at,
            (SELECT COUNT(*) FROM custom_calendar_events e WHERE e.calendar_id = c.id AND e.deleted_at IS NULL) AS event_count
        FROM custom_calendars c
        WHERE c.deleted_at IS NULL
        ORDER BY c.created_at ASC, c.name ASC")->fetchAll(\PDO::FETCH_ASSOC);
    foreach ($rows as &$r) $r['event_count'] = (int)$r['event_count'];
    unset($r);
    return $rows;
}

function mcp_list_calendar_events(\PDO $pdo, array $args): array {
    if (function_exists('ccrm_migrate_custom_calendars')) ccrm_migrate_custom_calendars($pdo);
    $limit = min(max(1, (int)($args['limit'] ?? 100)), 500);
    $where = ['e.deleted_at IS NULL', 'c.deleted_at IS NULL'];
    $params = [];
    $cal = trim((string)($args['calendar_id'] ?? ''));
    if ($cal !== '') {
        $where[] = 'e.calendar_id = ?';
        $params[] = $cal;
    }
    $from = mcp_optional_date($args, 'from');
    $to = mcp_optional_date($args, 'to');
    if ($from !== null) {
        $where[] = 'COALESCE(e.end_date, e.start_date) >= ?';
        $params[] = $from;
    }
    if ($to !== null) {
        $where[] = 'e.start_date <= ?';
        $params[] = $to;
    }
    $q = trim((string)($args['query'] ?? ''));
    if ($q !== '') {
        $like = '%' . addcslashes($q, '%_\\') . '%';
        $where[] = '(e.title LIKE ? OR e.notes LIKE ?)';
        array_push($params, $like, $like);
    }
    $stmt = $pdo->prepare('SELECT e.id, e.calendar_id, c.name AS calendar_name, e.title, e.start_date, e.end_date,
            e.start_time, e.end_time, e.notes, e.owner, e.related_lead_id, e.related_project_id, e.created_by
        FROM custom_calendar_events e
        JOIN custom_calendars c ON c.id = e.calendar_id
        WHERE ' . implode(' AND ', $where) . "
        ORDER BY e.start_date ASC, COALESCE(e.start_time, '00:00') ASC, e.created_at ASC
        LIMIT " . $limit);
    $stmt->execute($params);
    return $stmt->fetchAll(\PDO::FETCH_ASSOC);
}
