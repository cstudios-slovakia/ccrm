<?php
/**
 * Deleting what lives around tasks, on behalf of one user: the app's own rules in one place, so the
 * app endpoints and the MCP delete tools (mcp_ext_deletes_tasks.php) delete the same way.
 *
 *   ccrm_delete_time_entry_for_user()      time_entries.php  action delete (soft; locks; team rule)
 *   ccrm_delete_task_comment_for_user()    task_activity.php action delete_comment (soft; author or Admin)
 *   ccrm_delete_task_file_for_user()       task_files.php    action delete (soft; file on disk; uploader or Admin)
 *   ccrm_delete_weekly_plan_card_for_user() weekly_plan.php  action delete_card (hard + tombstone)
 *   ccrm_delete_recurring_task_for_user()  a recurring task template (sync.php's ccrm_delete_omitted)
 *   ccrm_delete_custom_calendar_for_user() / ccrm_delete_calendar_event_for_user()
 *                                          custom_calendars.php delete_calendar / delete_event (soft)
 *
 * Nothing here parses a request, prints or exits: callers turn the returned
 * ['ok','status','message', ...] into their own response. Failures also carry the endpoint's own
 * error text in 'message' (and 'code'/'reason' for time entries).
 *
 * $auditPrefix is "[via MCP key ...] " for the MCP tools. The app paths that never wrote an audit
 * line stay as they were (they pass ''); only a prefixed call adds one, so every MCP delete is traceable.
 */

require_once __DIR__ . '/record_versions.php';
require_once __DIR__ . '/record_delete_lib.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/time_entries_lib.php';
require_once __DIR__ . '/time_settle.php';
require_once __DIR__ . '/time_locks.php';
require_once __DIR__ . '/time_lock.php';
require_once __DIR__ . '/time_presence_lib.php';

/** The calling user's display name the way task_activity.php / task_files.php resolve it. */
function ccrm_delete_actor_name(array $sessionUser): string {
    $name = trim((string)($sessionUser['name'] ?? ($sessionUser['email'] ?? '')));
    return $name !== '' ? $name : 'User';
}

/** Write the audit line of a prefixed (MCP) delete; the app paths pass '' and write none here. */
function ccrm_delete_prefixed_audit(\PDO $pdo, array $sessionUser, string $auditPrefix, string $action, string $detail): void {
    if ($auditPrefix === '') return;
    ccrm_audit_log($pdo, $sessionUser, $action, $auditPrefix . $detail);
}

// ---------------------------------------------------------------------------------------
// Time entries
// ---------------------------------------------------------------------------------------

/** [startUtc, endUtc|null] of a stored row by the D2 interval (start + duration); null end = running. */
function ccrm_te_interval_of(array $row): array {
    $start = $row['start_at'] ?? null;
    if ($start === null || $start === '' || empty($row['end_at'])) {
        return [$start ?: null, null];
    }
    $dur = $row['duration_sec'] ?? null;
    return [$start, is_numeric($dur) ? gmdate('Y-m-d H:i:s', strtotime($start . ' UTC') + (int)$dur) : $row['end_at']];
}

/**
 * Non-admins cannot create, edit, delete or restore a locked entry (age, paid payroll month,
 * approved). An admin can; that override is written to the audit log.
 *
 * Returns the lock reason when the caller is refused, null when the write may go on.
 *
 * @param list<array<string, mixed>> $rows
 */
function ccrm_te_locked_reason_for_user(\PDO $pdo, array $sessionUser, array $rows, array $settings): ?string {
    $today = ccrm_tt_local_date(ccrm_tt_now_utc());
    $reason = null;
    $id = 'new';
    foreach ($rows as $row) {
        $found = ccrm_te_lock_reason_of($pdo, $row, $settings, $today);
        if ($found !== null) {
            $reason = $found;
            $id = (string)($row['id'] ?? 'new');
            break;
        }
    }
    if ($reason === null) {
        return null;
    }
    if (ccrm_is_admin($sessionUser)) {
        ccrm_audit_log($pdo, $sessionUser, 'time_entry.lock_override', "Admin changed locked time entry {$id} ({$reason})");
        return null;
    }
    return $reason;
}

/** A failed time-entry delete: 'code' and 'reason' are the keys the app endpoint answers with. */
function ccrm_te_delete_failure(string $code, int $status, string $message, array $extra = []): array {
    return ccrm_delete_result(false, $status, $message, ['code' => $code] + $extra);
}

/**
 * Soft-delete one time entry the way the app's Delete does (time_entries.php): the owner, or a
 * role with time_tracking_team, needs edit on time tracking; a locked entry (or one that overlaps
 * a locked neighbour) is refused for non-admins and the admin override is audited; the worked time
 * of the entry's neighbours is settled; a running timer's presence is released. Deleting another
 * user's entry is audited.
 */
function ccrm_delete_time_entry_for_user(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix = ''): array {
    $id = ccrm_tt_nullable_id($id);
    if ($id === null) return ccrm_te_delete_failure('bad_request', 400, 'A valid time entry id is required.');

    $scope = ccrm_read_scope($pdo, $sessionUser);
    if (!ccrm_can($scope, 'time_tracking') || !ccrm_can($scope, 'time_tracking', 'edit')) {
        return ccrm_te_delete_failure('forbidden', 403, 'You do not have permission to delete time entries.');
    }
    $callerId = (string)$sessionUser['id'];
    $canTeam = ccrm_can($scope, 'time_tracking_team');
    $settings = ccrm_tt_load_settings($pdo);

    $stmt = $pdo->prepare("SELECT * FROM `time_entries` WHERE `id` = ?");
    $stmt->execute([$id]);
    $row = $stmt->fetch(\PDO::FETCH_ASSOC);
    if (!$row) return ccrm_te_delete_failure('not_found', 404, 'Time entry not found.');
    $ownerId = (string)$row['user_id'];
    if ($ownerId !== $callerId && !$canTeam) {
        return ccrm_te_delete_failure('forbidden', 403, "You may delete only your own time entries (deleting another user's needs time_tracking_team).");
    }

    $reason = ccrm_te_locked_reason_for_user($pdo, $sessionUser, [$row], $settings);
    if ($reason !== null) return ccrm_te_delete_failure('entry_locked', 403, "This time entry is locked ({$reason}); only an Admin can delete it.", ['reason' => $reason]);
    // Its neighbours' worked time changes when it goes.
    $hit = ccrm_te_refuse_locked_neighbours($pdo, $sessionUser, $ownerId, [ccrm_te_interval_of($row)], $settings, (string)$row['id']);
    if ($hit !== null) {
        return ccrm_te_delete_failure('entry_locked', 403, "This time entry overlaps a locked entry ({$hit['id']}, {$hit['reason']}); only an Admin can delete it.", ['reason' => $hit['reason']]);
    }

    // A running entry is timer state: its owner's lock serialises it with start / stop (D5.1).
    $isTimer = $row['start_at'] !== null && $row['end_at'] === null;
    if ($isTimer) {
        ccrm_tt_lock_prepare($pdo, $ownerId);
    }
    try {
        $pdo->beginTransaction();
        if ($isTimer) {
            ccrm_tt_lock_user($pdo, $ownerId);
        }
        $pdo->prepare("UPDATE `time_entries` SET `deleted_at` = UTC_TIMESTAMP() WHERE `id` = ? AND `deleted_at` IS NULL")->execute([$id]);
        ccrm_tt_settle_rows($pdo, [$row]); // its neighbours get its share back
        if ($isTimer) {
            ccrm_tt_presence_touch($pdo, $ownerId, ccrm_tt_now_utc(), false); // the last running one gone: NULL
        }
        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        ccrm_log_exception($e);
        return ccrm_te_delete_failure('save_failed', 500, 'Failed to delete the time entry.');
    }
    if ($ownerId !== $callerId) {
        ccrm_audit_log($pdo, $sessionUser, 'time_entry.delete', $auditPrefix . "Deleted time entry {$id} of user {$ownerId}");
    } else {
        ccrm_delete_prefixed_audit($pdo, $sessionUser, $auditPrefix, 'time_entry.delete', "Deleted time entry {$id}");
    }
    return ccrm_delete_result(true, 200, 'Time entry deleted.', ['id' => $id, 'name' => 'time entry ' . $id]);
}

// ---------------------------------------------------------------------------------------
// Task comments and files
// ---------------------------------------------------------------------------------------

/**
 * The real task $taskId, if $sessionUser may open it (tasks view, then visibility), as the
 * task_activity.php / task_files.php endpoints check before every action. Failure: a result array.
 *
 * @return array{0: ?array, 1: ?array, 2: bool} [task row, failure, isAdmin]
 */
function ccrm_delete_visible_task_row(\PDO $pdo, array $sessionUser, string $taskId): array {
    // The endpoints heal these tables before every request; a caller that is not an endpoint (MCP) needs them too.
    ccrm_migrate_task_activities($pdo);
    ccrm_migrate_task_files($pdo);
    $scope = ccrm_read_scope($pdo, $sessionUser);
    $isAdmin = !empty($scope['isAdmin']);
    if (!$isAdmin && !ccrm_can($scope, 'tasks', 'view')) {
        return [null, ccrm_delete_result(false, 403, "Permission 'tasks' required."), $isAdmin];
    }
    if ($taskId === '' || strlen($taskId) > 50 || !preg_match('/^[A-Za-z0-9._\-]+$/', $taskId)) {
        return [null, ccrm_delete_result(false, 400, 'Valid taskId is required.'), $isAdmin];
    }
    $stmt = $pdo->prepare("SELECT `id`, `title`, `comment_count`, `file_count` FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1");
    $stmt->execute([$taskId]);
    $task = $stmt->fetch(\PDO::FETCH_ASSOC);
    if (!$task) return [null, ccrm_delete_result(false, 404, 'Task not found.'), $isAdmin];
    if (!$isAdmin && !ccrm_can($scope, 'tasks.view_all') && !isset(ccrm_visible_task_ids($pdo, $scope, [$taskId])[$taskId])) {
        return [null, ccrm_delete_result(false, 403, 'You do not have permission to view this task.'), $isAdmin];
    }
    return [$task, null, $isAdmin];
}

/**
 * Soft-delete one chat comment of a task (task_activity.php delete_comment): only its author or an
 * Admin; the task's comment count goes down and images posted with the comment are removed from disk.
 */
function ccrm_delete_task_comment_for_user(\PDO $pdo, array $sessionUser, string $taskId, int $activityId, string $auditPrefix = ''): array {
    [$task, $fail, $isAdmin] = ccrm_delete_visible_task_row($pdo, $sessionUser, trim($taskId));
    if ($fail) return $fail;
    $taskId = (string)$task['id'];
    if ($activityId <= 0) return ccrm_delete_result(false, 400, 'Valid activityId is required.');
    $userName = ccrm_delete_actor_name($sessionUser);

    $imgPaths = [];
    $commentCount = (int)$task['comment_count'];
    $owns = !$pdo->inTransaction();
    try {
        if ($owns) $pdo->beginTransaction();
        $stmt = $pdo->prepare(
            "SELECT `id`, `author_name`, `body`, `meta_json`, `deleted_at`
               FROM `task_activities`
              WHERE `id` = ? AND `task_id` = ? AND `kind` = 'comment'
              FOR UPDATE"
        );
        $stmt->execute([$activityId, $taskId]);
        $row = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$row || !empty($row['deleted_at'])) {
            if ($owns) $pdo->rollBack();
            return ccrm_delete_result(false, 404, 'Comment not found.');
        }
        if (!$isAdmin && strcasecmp((string)$row['author_name'], $userName) !== 0) {
            if ($owns) $pdo->rollBack();
            return ccrm_delete_result(false, 403, 'Only the author or an Admin can delete this comment.');
        }

        $imgPaths = ccrm_extract_task_upload_paths($row['meta_json'] ?? null);
        $pdo->prepare("UPDATE `task_activities` SET `deleted_at` = NOW() WHERE `id` = ?")->execute([$activityId]);
        $pdo->prepare(
            "UPDATE `tasks`
                SET `comment_count` = GREATEST(0, `comment_count` - 1),
                    `updated_at` = `updated_at`
              WHERE `id` = ? AND " . ccrm_sql_real_tasks()
        )->execute([$taskId]);

        $cntStmt = $pdo->prepare("SELECT `comment_count` FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1");
        $cntStmt->execute([$taskId]);
        $commentCount = (int)$cntStmt->fetchColumn();
        if ($owns) {
            $pdo->commit();
            ccrm_bump_data_version($pdo);
        }
    } catch (\Throwable $e) {
        if ($owns && $pdo->inTransaction()) $pdo->rollBack();
        ccrm_log_exception($e);
        return ccrm_delete_result(false, 500, 'Failed to delete comment.');
    }

    ccrm_unlink_task_activity_files($imgPaths);
    ccrm_delete_prefixed_audit($pdo, $sessionUser, $auditPrefix, 'task_comment.delete', "Task {$taskId}: deleted comment {$activityId}");
    $label = mb_substr(trim((string)($row['body'] ?? '')), 0, 80);
    return ccrm_delete_result(true, 200, 'Comment deleted.', [
        'id' => (string)$activityId,
        'name' => 'comment ' . $activityId . ' on task ' . $taskId . ($label !== '' ? ': ' . $label : ''),
        'deletedId' => $activityId,
        'commentCount' => $commentCount,
    ]);
}

/**
 * Soft-delete one file of a task (task_files.php delete): only its uploader or an Admin, and only
 * with edit on tasks for a non-admin. The task's file count is recomputed, the stored file leaves the
 * disk and a "file deleted" activity row is written.
 */
function ccrm_delete_task_file_for_user(\PDO $pdo, array $sessionUser, string $taskId, string $fileId, string $auditPrefix = ''): array {
    [$task, $fail, $isAdmin] = ccrm_delete_visible_task_row($pdo, $sessionUser, trim($taskId));
    if ($fail) return $fail;
    $taskId = (string)$task['id'];
    if (!$isAdmin && !ccrm_can_edit(ccrm_read_scope($pdo, $sessionUser), 'tasks')) {
        return ccrm_delete_result(false, 403, "Editing 'tasks' is required.");
    }
    $fileId = trim($fileId);
    if ($fileId === '' || strlen($fileId) > 64) return ccrm_delete_result(false, 400, 'Valid fileId is required.');
    $userName = trim((string)($sessionUser['name'] ?? $sessionUser['email'] ?? 'User')) ?: 'User';

    $stmt = $pdo->prepare("SELECT * FROM `task_files` WHERE `id` = ? AND `task_id` = ? AND `deleted_at` IS NULL LIMIT 1");
    $stmt->execute([$fileId, $taskId]);
    $fileRow = $stmt->fetch(\PDO::FETCH_ASSOC);
    if (!$fileRow) return ccrm_delete_result(false, 404, 'File not found.');
    if (!$isAdmin && strcasecmp((string)$fileRow['uploaded_by'], $userName) !== 0) {
        return ccrm_delete_result(false, 403, 'Only the uploader or an Admin can delete this file.');
    }

    $path = ccrm_task_files_private_path((string)$fileRow['storage_name']);
    $owns = !$pdo->inTransaction();
    try {
        if ($owns) $pdo->beginTransaction();
        $pdo->prepare("UPDATE `task_files` SET `deleted_at` = NOW() WHERE `id` = ? AND `task_id` = ?")
            ->execute([$fileId, $taskId]);

        $cntStmt = $pdo->prepare("SELECT COUNT(*) FROM `task_files` WHERE `task_id` = ? AND `deleted_at` IS NULL");
        $cntStmt->execute([$taskId]);
        $fileCount = (int)$cntStmt->fetchColumn();

        $pdo->prepare("UPDATE `tasks` SET `file_count` = ?, `updated_at` = `updated_at` WHERE `id` = ? AND " . ccrm_sql_real_tasks())
            ->execute([$fileCount, $taskId]);
        if ($owns) {
            $pdo->commit();
            ccrm_bump_data_version($pdo);
        }
    } catch (\Throwable $e) {
        if ($owns && $pdo->inTransaction()) $pdo->rollBack();
        ccrm_log_exception($e);
        return ccrm_delete_result(false, 500, 'Failed to delete file.');
    }

    if ($path !== null) {
        @unlink($path);
    }
    require_once __DIR__ . '/documents_lib.php';
    ccrm_documents_forget($pdo, 'task:' . $fileId);

    try {
        ccrm_migrate_task_activities($pdo);
        $metaJson = json_encode(['field' => 'file', 'action' => 'deleted', 'fileName' => (string)$fileRow['file_name']], JSON_UNESCAPED_UNICODE);
        $pdo->prepare(
            "INSERT INTO `task_activities` (`task_id`, `kind`, `event_type`, `author_name`, `meta_json`)
             VALUES (?, 'state_change', 'file_deleted', ?, ?)"
        )->execute([$taskId, $userName, $metaJson]);
    } catch (\Throwable $e) {
        // Non-fatal
    }
    ccrm_delete_prefixed_audit($pdo, $sessionUser, $auditPrefix, 'task_file.delete', "Task {$taskId}: deleted file {$fileId} ({$fileRow['file_name']})");
    return ccrm_delete_result(true, 200, 'File deleted.', [
        'id' => $fileId,
        'name' => (string)$fileRow['file_name'],
        'fileCount' => $fileCount,
    ]);
}

// ---------------------------------------------------------------------------------------
// Weekly plan cards
// ---------------------------------------------------------------------------------------

/**
 * Delete one weekly plan card (weekly_plan.php delete_card): tasks.weekly_plan at edit level; the card
 * is shared by the whole team, so there is no owner rule. Hard delete with a tombstone.
 * A card that is not there gives 404 ('found' false) and the endpoint still answers ok, as before.
 */
function ccrm_delete_weekly_plan_card_for_user(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix = ''): array {
    $id = trim($id);
    if ($id === '') return ccrm_delete_result(false, 400, 'Card id is required');
    $scope = ccrm_read_scope($pdo, $sessionUser);
    if (!ccrm_can($scope, 'tasks.weekly_plan', 'edit')) {
        return ccrm_delete_result(false, 403, "Permission 'tasks.weekly_plan' at level 'edit' required.");
    }
    ccrm_migrate_weekly_plan($pdo);
    $actorId = isset($sessionUser['id']) ? (string)$sessionUser['id'] : (isset($sessionUser['email']) ? (string)$sessionUser['email'] : null);
    $snap = ccrm_deleted_snapshot($pdo, 'weekly_plan_cards', $id);
    $del = $pdo->prepare("DELETE FROM `weekly_plan_cards` WHERE `id` = ?");
    $del->execute([$id]);
    if ($del->rowCount() > 0 && $snap) {
        ccrm_record_deleted($pdo, 'weekly_plan_cards', $id, $snap, $actorId, isset($sessionUser['id']) ? (string)$sessionUser['id'] : null);
    }
    if ($del->rowCount() === 0) return ccrm_delete_result(false, 404, 'Weekly plan card not found.', ['found' => false]);
    ccrm_delete_prefixed_audit($pdo, $sessionUser, $auditPrefix, 'weekly_plan_card.delete', "Deleted weekly plan card {$id}");
    return ccrm_delete_result(true, 200, 'Weekly plan card deleted.', ['id' => $id, 'name' => (string)($snap['label'] ?? $id)]);
}

// ---------------------------------------------------------------------------------------
// Recurring task templates
// ---------------------------------------------------------------------------------------

/**
 * Delete one recurring task template. The app removes templates through sync.php's
 * ccrm_delete_omitted() (no tombstone), gated like its Delete button on edit on tasks plus the
 * tasks.delete toggle (Admin: always); this function calls that same shared function with the
 * same permission. Occurrences already made keep living as ordinary tasks; the
 * template's tags and assignees go with it (database cascade). Visibility is the caller's check.
 */
function ccrm_delete_recurring_task_for_user(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix = ''): array {
    $id = trim($id);
    if ($id === '' || strlen($id) > 50) return ccrm_delete_result(false, 400, 'A valid recurring task id is required.');
    $scope = ccrm_read_scope($pdo, $sessionUser);
    if (!ccrm_can_edit($scope, 'tasks') || !ccrm_user_may_delete($pdo, $sessionUser, 'tasks')) {
        return ccrm_delete_result(false, 403, 'You do not have permission to delete recurring tasks.');
    }
    $stmt = $pdo->prepare("SELECT `id`, `title` FROM `tasks` WHERE `id` = ? AND `task_kind` = 'recurring' LIMIT 1"); /* recurring-template: delete lookup */
    $stmt->execute([$id]);
    $row = $stmt->fetch(\PDO::FETCH_ASSOC);
    if (!$row) return ccrm_delete_result(false, 404, 'Recurring task not found.');

    $owns = !$pdo->inTransaction();
    try {
        if ($owns) $pdo->beginTransaction();
        $tomb = ccrm_deleted_snapshot($pdo, 'tasks', $id); // the template whole, with its tags and assignees (recycle bin)
        ccrm_delete_omitted($pdo, 'tasks', [$id], null, [], false, true, 'recurring');
        $gone = $pdo->prepare("SELECT COUNT(*) FROM `tasks` WHERE `id` = ?"); /* recurring-template: confirm the template is gone */
        $gone->execute([$id]);
        if ((int)$gone->fetchColumn() !== 0) {
            if ($owns) $pdo->rollBack();
            return ccrm_delete_result(false, 409, 'The recurring task could not be deleted.');
        }
        ccrm_record_deleted($pdo, 'tasks', $id, $tomb ?? ['label' => mb_substr((string)$row['title'], 0, 255), 'extra' => null], ccrm_delete_actor_name($sessionUser), isset($sessionUser['id']) ? (string)$sessionUser['id'] : null);
        ccrm_audit_log($pdo, $sessionUser, 'recurring_task.delete', $auditPrefix . $id . ': ' . (string)$row['title']);
        if ($owns) {
            $pdo->commit();
            ccrm_bump_data_version($pdo);
        }
    } catch (\Throwable $e) {
        if ($owns && $pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    return ccrm_delete_result(true, 200, 'Recurring task deleted.', ['id' => $id, 'name' => (string)$row['title'], 'title' => (string)$row['title']]);
}

// ---------------------------------------------------------------------------------------
// Custom calendars and their events
// ---------------------------------------------------------------------------------------

function ccrm_delete_calendar_gate(\PDO $pdo, array $sessionUser): ?array {
    ccrm_migrate_custom_calendars($pdo);
    if (!ccrm_can(ccrm_read_scope($pdo, $sessionUser), 'tasks', 'edit')) {
        return ccrm_delete_result(false, 403, "Permission 'tasks' at level 'edit' required.");
    }
    return null;
}

/**
 * Soft-delete one custom calendar and all its events (custom_calendars.php delete_calendar).
 * Calendars belong to the workspace, so there is no owner rule: tasks edit is the whole gate.
 * A calendar that is not there (or already deleted) gives 404 and the endpoint still answers ok.
 */
function ccrm_delete_custom_calendar_for_user(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix = ''): array {
    $id = trim($id);
    if ($id === '') return ccrm_delete_result(false, 400, 'Calendar id is required.');
    if ($fail = ccrm_delete_calendar_gate($pdo, $sessionUser)) return $fail;
    $sel = $pdo->prepare("SELECT `name` FROM `custom_calendars` WHERE `id` = ? AND `deleted_at` IS NULL LIMIT 1");
    $sel->execute([$id]);
    $name = $sel->fetchColumn();
    if ($name === false) return ccrm_delete_result(false, 404, 'Calendar not found.', ['found' => false]);

    $actorName = trim((string)($sessionUser['name'] ?? ($sessionUser['email'] ?? '')));
    $owns = !$pdo->inTransaction();
    try {
        if ($owns) $pdo->beginTransaction();
        $pdo->prepare("UPDATE `custom_calendars` SET `deleted_at` = NOW() WHERE `id` = ?")->execute([$id]);
        $pdo->prepare("UPDATE `custom_calendar_events` SET `deleted_at` = NOW() WHERE `calendar_id` = ?")->execute([$id]);
        ccrm_record_deleted($pdo, 'custom_calendars', $id, ['label' => mb_substr((string)$name, 0, 255), 'extra' => null], $actorName);
        if ($owns) {
            $pdo->commit();
            ccrm_bump_data_version($pdo);
        }
    } catch (\Throwable $e) {
        if ($owns && $pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    ccrm_delete_prefixed_audit($pdo, $sessionUser, $auditPrefix, 'custom_calendar.delete', "Deleted calendar {$id}: {$name}");
    return ccrm_delete_result(true, 200, 'Calendar deleted.', ['id' => $id, 'name' => (string)$name]);
}

/** Soft-delete one custom calendar event (custom_calendars.php delete_event). Same gate as the calendar. */
function ccrm_delete_calendar_event_for_user(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix = ''): array {
    $id = trim($id);
    if ($id === '') return ccrm_delete_result(false, 400, 'Event id is required.');
    if ($fail = ccrm_delete_calendar_gate($pdo, $sessionUser)) return $fail;
    $sel = $pdo->prepare("SELECT `title` FROM `custom_calendar_events` WHERE `id` = ? AND `deleted_at` IS NULL LIMIT 1");
    $sel->execute([$id]);
    $title = $sel->fetchColumn();
    if ($title === false) return ccrm_delete_result(false, 404, 'Event not found.', ['found' => false]);

    $actorName = trim((string)($sessionUser['name'] ?? ($sessionUser['email'] ?? '')));
    $pdo->prepare("UPDATE `custom_calendar_events` SET `deleted_at` = NOW() WHERE `id` = ?")->execute([$id]);
    ccrm_record_deleted($pdo, 'custom_calendar_events', $id, ['label' => mb_substr((string)$title, 0, 255), 'extra' => null], $actorName);
    ccrm_delete_prefixed_audit($pdo, $sessionUser, $auditPrefix, 'custom_calendar_event.delete', "Deleted calendar event {$id}: {$title}");
    return ccrm_delete_result(true, 200, 'Event deleted.', ['id' => $id, 'name' => (string)$title]);
}
