<?php
/**
 * Deleting module records on behalf of one user: newsletter, agency, automation, notes and uploaded
 * files. The app's endpoints (newsletter.php, agency.php, workflows.php, notes.php, delete_file.php)
 * and the MCP delete tools (mcp_ext_deletes_modules.php) both call these functions, so a record is
 * deleted by one set of rules wherever the request comes from.
 *
 * Each function enforces the permission the endpoint enforced, does the same side effects, and
 * returns ccrm_delete_result(). Nothing here reads a request or prints; the caller turns the
 * result into its own response. A function that finds nothing to delete answers 404; the app
 * endpoints keep answering success for that (the caller's intent is met), MCP reports not found.
 *
 * Audit: where the app already wrote an audit line (workflow, file) it is written always. Where the
 * app wrote none, a line is written only when the caller passes an audit prefix (the MCP tools do),
 * so the app's own behaviour is unchanged.
 */

require_once __DIR__ . '/record_versions.php';
require_once __DIR__ . '/record_delete_lib.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/deleted_records.php';
require_once __DIR__ . '/agency_lib.php';
require_once __DIR__ . '/newsletter_audience.php';
require_once __DIR__ . '/newsletter_lib.php';

/** Audit line for a delete that the app itself did not audit; only for callers that pass a prefix. */
function ccrm_delete_modules_audit(\PDO $pdo, array $sessionUser, string $auditPrefix, string $action, string $detail): void {
    if ($auditPrefix === '') return;
    ccrm_audit_log($pdo, $sessionUser, $action, $auditPrefix . $detail);
}

// ---------------------------------------------------------------------------------------
// Newsletter (newsletter.php: delete, suppression_remove)
// ---------------------------------------------------------------------------------------

/**
 * Soft-delete one newsletter campaign. Needs newsletter edit; refused while it is sending.
 * Extra result key `code` is the endpoint's machine code (invalid_input, forbidden, not_found, campaign_sending).
 */
function ccrm_delete_newsletter_campaign_for_user(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix = ''): array {
    $scope = ccrm_read_scope($pdo, $sessionUser);
    if (!ccrm_can($scope, 'newsletter', 'edit')) return ccrm_delete_result(false, 403, 'Forbidden', ['code' => 'forbidden']);
    $id = trim($id);
    if ($id === '') return ccrm_delete_result(false, 400, 'id is required.', ['code' => 'invalid_input']);

    $userName = trim((string)($scope['sessionUserName'] ?? ''));
    if ($userName === '') $userName = (string)($sessionUser['id'] ?? '');

    $owns = !$pdo->inTransaction();
    if ($owns) $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare("SELECT * FROM `newsletter_campaigns` WHERE `id` = ? AND `deleted_at` IS NULL LIMIT 1 FOR UPDATE");
        $stmt->execute([$id]);
        $row = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$row) {
            if ($owns) $pdo->rollBack();
            return ccrm_delete_result(false, 404, 'Campaign not found.', ['code' => 'not_found']);
        }
        if ($row['status'] === 'sending') {
            if ($owns) $pdo->rollBack();
            return ccrm_delete_result(false, 409, 'A campaign that is sending cannot be deleted. Pause or cancel it first.', ['code' => 'campaign_sending']);
        }
        $now = gmdate('Y-m-d H:i:s');
        $pdo->prepare("UPDATE `newsletter_campaigns` SET `deleted_at` = ?, `updated_at` = ?, `updated_by` = ? WHERE `id` = ?")
            ->execute([$now, $now, mb_substr($userName, 0, 50, 'UTF-8'), $row['id']]);
        if ($owns) $pdo->commit();
    } catch (\Throwable $e) {
        if ($owns && $pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    ccrm_delete_modules_audit($pdo, $sessionUser, $auditPrefix, 'newsletter.delete', "Campaign {$row['id']} \"{$row['name']}\"");
    return ccrm_delete_result(true, 200, 'Deleted.', ['id' => (string)$row['id'], 'name' => (string)$row['name']]);
}

/** Take one e-mail address off the newsletter suppression list (hard delete). Needs newsletter edit. */
function ccrm_delete_newsletter_suppression_for_user(\PDO $pdo, array $sessionUser, string $email, string $auditPrefix = ''): array {
    $scope = ccrm_read_scope($pdo, $sessionUser);
    if (!ccrm_can($scope, 'newsletter', 'edit')) return ccrm_delete_result(false, 403, 'Forbidden', ['code' => 'forbidden']);
    $email = ccrm_newsletter_normalize_email($email);
    if ($email === '') return ccrm_delete_result(false, 400, 'email is required.', ['code' => 'invalid_input']);
    $stmt = $pdo->prepare("DELETE FROM `newsletter_suppressions` WHERE `email` = ?");
    $stmt->execute([$email]);
    if ($stmt->rowCount() === 0) return ccrm_delete_result(false, 404, 'That address is not on the suppression list.', ['code' => 'not_found']);
    ccrm_delete_modules_audit($pdo, $sessionUser, $auditPrefix, 'newsletter.suppression_remove', "Suppression {$email}");
    return ccrm_delete_result(true, 200, 'Removed.', ['id' => $email, 'name' => $email]);
}

// ---------------------------------------------------------------------------------------
// Agency (agency.php: delete_worker, delete_file, delete_workplace, delete_shift)
// ---------------------------------------------------------------------------------------

/**
 * Delete one agency worker with their files (also from disk), checklists, timeline, shifts,
 * placements and payments, and write a tombstone. Needs agency edit plus agency.delete.
 */
function ccrm_delete_agency_worker_for_user(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix = ''): array {
    $scope = ccrm_read_scope($pdo, $sessionUser);
    if (!(ccrm_can_edit($scope, 'agency') && ccrm_can($scope, 'agency.delete'))) return ccrm_delete_result(false, 403, 'Forbidden');
    $id = trim($id);
    if ($id === '') return ccrm_delete_result(false, 400, 'Missing worker id');
    $userName = (string)($sessionUser['name'] ?? $sessionUser['email'] ?? 'System');

    // Remove private files on disk first.
    $fStmt = $pdo->prepare("SELECT `storage_name` FROM `agency_worker_files` WHERE `worker_id` = ?");
    $fStmt->execute([$id]);
    foreach ($fStmt->fetchAll(\PDO::FETCH_COLUMN) as $sName) {
        $p = ccrm_agency_private_path((string)$sName);
        if ($p) @unlink($p);
    }
    $snap = ccrm_deleted_snapshot($pdo, 'agency_workers', $id);
    $owns = !$pdo->inTransaction();
    if ($owns) $pdo->beginTransaction();
    try {
        foreach (['agency_worker_files', 'agency_worker_checklists', 'agency_timeline_events', 'agency_shifts', 'agency_placements', 'agency_payments'] as $tbl) {
            $pdo->prepare("DELETE FROM `{$tbl}` WHERE `worker_id` = ?")->execute([$id]);
        }
        $delWorker = $pdo->prepare("DELETE FROM `agency_workers` WHERE `id` = ?");
        $delWorker->execute([$id]);
        $deleted = $delWorker->rowCount() > 0;
        if ($deleted && $snap) ccrm_record_deleted($pdo, 'agency_workers', $id, $snap, $userName, isset($sessionUser['id']) ? (string)$sessionUser['id'] : null);
        if ($owns) $pdo->commit();
    } catch (\Throwable $e) {
        if ($owns && $pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    if (!$deleted) return ccrm_delete_result(false, 404, 'Worker not found.');
    $name = (string)($snap['label'] ?? $id);
    ccrm_delete_modules_audit($pdo, $sessionUser, $auditPrefix, 'agency.worker_delete', "Worker {$id} \"{$name}\"");
    return ccrm_delete_result(true, 200, 'Deleted.', ['id' => $id, 'name' => $name]);
}

/** Delete one file of an agency worker (disk, checklist link, row). Needs agency edit only, as in the app. */
function ccrm_delete_agency_worker_file_for_user(\PDO $pdo, array $sessionUser, string $fileId, string $auditPrefix = ''): array {
    $scope = ccrm_read_scope($pdo, $sessionUser);
    if (!ccrm_can_edit($scope, 'agency')) return ccrm_delete_result(false, 403, 'Forbidden');
    $fileId = trim($fileId);
    if ($fileId === '') return ccrm_delete_result(false, 400, 'Missing file id');
    $st = $pdo->prepare("SELECT * FROM `agency_worker_files` WHERE `id` = ? LIMIT 1");
    $st->execute([$fileId]);
    $row = $st->fetch(\PDO::FETCH_ASSOC);
    if (!$row) return ccrm_delete_result(false, 404, 'File not found.');
    $p = ccrm_agency_private_path((string)$row['storage_name']);
    if ($p) @unlink($p);
    require_once __DIR__ . '/documents_lib.php';
    ccrm_documents_forget($pdo, 'agency:' . $fileId);
    $owns = !$pdo->inTransaction();
    if ($owns) $pdo->beginTransaction();
    try {
        $pdo->prepare("UPDATE `agency_worker_checklists` SET `file_id` = NULL WHERE `file_id` = ?")->execute([$fileId]);
        $pdo->prepare("DELETE FROM `agency_worker_files` WHERE `id` = ?")->execute([$fileId]);
        if ($owns) $pdo->commit();
    } catch (\Throwable $e) {
        if ($owns && $pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    ccrm_delete_modules_audit($pdo, $sessionUser, $auditPrefix, 'agency.file_delete', "File {$fileId} \"{$row['file_name']}\" of worker {$row['worker_id']}");
    return ccrm_delete_result(true, 200, 'Deleted.', ['id' => $fileId, 'name' => (string)$row['file_name']]);
}

/**
 * Delete one agency workplace. Needs agency edit only, as in the app. Placements and shifts that
 * name it keep their workplace_id (there is no foreign key); they simply show no workplace.
 */
function ccrm_delete_agency_workplace_for_user(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix = ''): array {
    $scope = ccrm_read_scope($pdo, $sessionUser);
    if (!ccrm_can_edit($scope, 'agency')) return ccrm_delete_result(false, 403, 'Forbidden');
    $id = trim($id);
    if ($id === '') return ccrm_delete_result(false, 400, 'Missing workplace id');
    $st = $pdo->prepare("SELECT `name` FROM `agency_workplaces` WHERE `id` = ? LIMIT 1");
    $st->execute([$id]);
    $name = $st->fetchColumn();
    $del = $pdo->prepare("DELETE FROM `agency_workplaces` WHERE `id` = ?");
    $del->execute([$id]);
    if ($del->rowCount() === 0) return ccrm_delete_result(false, 404, 'Workplace not found.');
    ccrm_delete_modules_audit($pdo, $sessionUser, $auditPrefix, 'agency.workplace_delete', "Workplace {$id} \"{$name}\"");
    return ccrm_delete_result(true, 200, 'Deleted.', ['id' => $id, 'name' => (string)$name]);
}

/** Delete one agency shift. Needs agency edit; a non-admin may not touch a shift in a paid period (409). */
function ccrm_delete_agency_shift_for_user(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix = ''): array {
    $scope = ccrm_read_scope($pdo, $sessionUser);
    if (!ccrm_can_edit($scope, 'agency')) return ccrm_delete_result(false, 403, 'Forbidden');
    $id = trim($id);
    if ($id === '') return ccrm_delete_result(false, 400, 'Missing shift id');
    $st = $pdo->prepare("SELECT `worker_id`, `work_date` FROM `agency_shifts` WHERE `id` = ? LIMIT 1");
    $st->execute([$id]);
    $row = $st->fetch(\PDO::FETCH_ASSOC);
    if (!$row) return ccrm_delete_result(false, 404, 'Shift not found.');
    if (empty($scope['isAdmin']) && ccrm_agency_is_period_paid($pdo, (string)$row['worker_id'], (string)$row['work_date'])) {
        return ccrm_delete_result(false, 409, 'Period locked');
    }
    $pdo->prepare("DELETE FROM `agency_shifts` WHERE `id` = ?")->execute([$id]);
    $name = 'Shift ' . $row['work_date'];
    ccrm_delete_modules_audit($pdo, $sessionUser, $auditPrefix, 'agency.shift_delete', "Shift {$id} on {$row['work_date']} of worker {$row['worker_id']}");
    return ccrm_delete_result(true, 200, 'Deleted.', ['id' => $id, 'name' => $name]);
}

// ---------------------------------------------------------------------------------------
// Automation (workflows.php: delete)
// ---------------------------------------------------------------------------------------

/** audit_log detail for a workflow change: "<id> "<name>" (key: value, ...)". */
function ccrm_workflow_audit_detail(string $id, ?string $name, array $facts = []): string {
    $parts = [];
    foreach ($facts as $k => $v) {
        $parts[] = $k . ': ' . $v;
    }
    return $id . ($name !== null ? ' "' . mb_substr($name, 0, 200) . '"' : '') . ($parts ? ' (' . implode(', ', $parts) . ')' : '');
}

/**
 * Delete one workflow with its queued runs and run logs. Needs automation edit. The audit line
 * (workflow.delete) is always written, as in the app.
 */
function ccrm_delete_workflow_for_user(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix = ''): array {
    $scope = ccrm_read_scope($pdo, $sessionUser);
    if (!ccrm_can_edit($scope, 'automation')) return ccrm_delete_result(false, 403, 'Forbidden');
    $id = trim($id);
    if ($id === '') return ccrm_delete_result(false, 400, 'Missing workflow ID');

    $nameStmt = $pdo->prepare("SELECT `name` FROM `workflows` WHERE `id` = ? LIMIT 1");
    $nameStmt->execute([$id]);
    $nm = $nameStmt->fetchColumn();
    $name = $nm === false ? null : (string)$nm;

    $owns = !$pdo->inTransaction();
    if ($owns) $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare("DELETE FROM `workflows` WHERE `id` = ?");
        $stmt->execute([$id]);
        $deleted = $stmt->rowCount() > 0;

        $stmt2 = $pdo->prepare("DELETE FROM `workflow_queue` WHERE `workflow_id` = ?");
        $stmt2->execute([$id]);

        // Whether run history should outlive the workflow (it carries lead payloads) is an open
        // product decision; until then the audit row records who deleted what and how much
        // history went with it.
        $stmt3 = $pdo->prepare("DELETE FROM `workflow_logs` WHERE `workflow_id` = ?");
        $stmt3->execute([$id]);

        ccrm_audit_log($pdo, $sessionUser, 'workflow.delete', $auditPrefix . ccrm_workflow_audit_detail($id, $name, [
            'run logs deleted' => (string)$stmt3->rowCount(),
            'queued runs dropped' => (string)$stmt2->rowCount(),
        ]));
        if ($owns) $pdo->commit();
    } catch (\Throwable $e) {
        if ($owns && $pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    if (!$deleted) return ccrm_delete_result(false, 404, 'Workflow not found.');
    return ccrm_delete_result(true, 200, 'Deleted.', ['id' => $id, 'name' => (string)$name]);
}

// ---------------------------------------------------------------------------------------
// Notes (notes.php: DELETE)
// ---------------------------------------------------------------------------------------

if (!function_exists('ccrm_notes_module')) {
    /**
     * The permission module guarding the notes of one kind of record, or null for an unknown kind.
     * Clients are `leads` rows with a `client-*` id, so their notes follow the `clients` module.
     */
    function ccrm_notes_module(string $entityType, string $entityId): ?string {
        if ($entityType === 'lead') {
            return strpos($entityId, 'client-') === 0 ? 'clients' : 'leads';
        }
        if ($entityType === 'project') {
            return 'projects';
        }
        return null;
    }
}

/**
 * May the caller reach the notes of this record beyond its module? A project's notes follow the
 * project's own visibility (projects.view_all off: only managers and assigned employees), the same
 * rule that decides whether the app sends the project at all. Leads and clients have no per-row
 * rule beyond the module. Used by notes.php and the MCP note tools.
 */
function ccrm_note_record_visible(\PDO $pdo, array $scope, string $entityType, string $entityId): bool {
    if ($entityType !== 'project') return true;
    return !empty(ccrm_visible_project_ids($pdo, $scope, [$entityId])[$entityId]);
}

/**
 * Delete one note: edit on the module of the record it hangs on plus that module's delete right
 * (or admin). Answers 404 for a missing note; the notes endpoint answers success for that.
 */
function ccrm_delete_note_for_user(\PDO $pdo, array $sessionUser, string $id, string $auditPrefix = ''): array {
    $scope = ccrm_read_scope($pdo, $sessionUser);
    $stmt = $pdo->prepare("SELECT * FROM `notes` WHERE `id` = ? LIMIT 1");
    $stmt->execute([$id]);
    $note = $stmt->fetch(\PDO::FETCH_ASSOC);
    if (!$note) return ccrm_delete_result(false, 404, 'Note not found.');
    $module = ccrm_notes_module((string)$note['entity_type'], (string)$note['entity_id']);
    if ($module === null || !ccrm_note_record_visible($pdo, $scope, (string)$note['entity_type'], (string)$note['entity_id'])) {
        return ccrm_delete_result(false, 404, 'Note not found.');
    }
    if (!ccrm_can($scope, $module, 'edit')) {
        return ccrm_delete_result(false, 403, "Permission '{$module}' at level 'edit' required.");
    }
    if (empty($scope['isAdmin']) && empty(ccrm_perm_module($scope['permissions'] ?? [], $module)['delete'])) {
        return ccrm_delete_result(false, 403, "Permission '{$module}.delete' required.");
    }
    $pdo->prepare("DELETE FROM `notes` WHERE `id` = ?")->execute([$id]);
    $preview = mb_substr(trim((string)$note['content']), 0, 60, 'UTF-8');
    ccrm_delete_modules_audit($pdo, $sessionUser, $auditPrefix, 'note.delete', "Note {$id} on {$note['entity_type']} {$note['entity_id']}");
    return ccrm_delete_result(true, 200, 'Deleted.', ['id' => $id, 'name' => $preview]);
}

// ---------------------------------------------------------------------------------------
// Uploaded files (delete_file.php)
// ---------------------------------------------------------------------------------------

/**
 * Remove one file from uploads/ by its name on disk. $sessionUser null = a CLI call (tests): no
 * permission check and no audit, as the endpoint always did.
 *
 * Needs files edit plus files.delete; an `emp_contract_*` file also needs employees edit plus
 * employees.files. Only the base name is used, `.htaccess` is never removed and a path that
 * resolves outside uploads/ (a symlink) is refused. The result `message` is the endpoint's own
 * response text; a missing file on disk is a success (the caller cleans up its own references).
 */
function ccrm_delete_upload_for_user(?\PDO $pdo, ?array $sessionUser, string $fileName, string $auditPrefix = ''): array {
    $scope = null;
    if ($sessionUser !== null) {
        $scope = ccrm_read_scope($pdo, $sessionUser);
        if (!ccrm_can_edit($scope, 'files') || !ccrm_perm_module($scope['permissions'] ?? [], 'files')['delete']) {
            return ccrm_delete_result(false, 403, 'You do not have permission to delete files.');
        }
    }
    if ($fileName === '') return ccrm_delete_result(false, 400, 'Missing fileName parameter');

    // Strictly validate the filename to prevent directory traversal. basename() alone stops `../`,
    // but the resolved path is re-checked against the uploads root below so a symlink inside
    // uploads/ cannot redirect the unlink.
    $fileName = basename(str_replace(["\0", '\\'], ['', '/'], $fileName));
    if ($fileName === '' || $fileName === '.' || $fileName === '..') {
        return ccrm_delete_result(false, 400, 'Invalid fileName parameter');
    }

    $uploadDir = ccrm_uploads_dir();
    $filePath = $uploadDir . $fileName;

    // Employee documents are private (see employee_files.php). A legacy public contract that the
    // migration has not moved yet is protected by the same rule instead of by its location.
    if (strncmp($fileName, 'emp_contract_', 13) === 0 && $scope !== null) {
        if (!ccrm_can_edit($scope, 'employees') || !ccrm_can($scope, 'employees.files')) {
            return ccrm_delete_result(false, 403, 'You do not have permission to delete this file.');
        }
    }

    // Never delete the directory's own guard file: it keeps uploads/ from executing what it stores.
    if ($fileName === '.htaccess') return ccrm_delete_result(false, 403, 'This file cannot be deleted.');

    $realBase = realpath($uploadDir);
    $realTarget = realpath($filePath);
    if ($realTarget !== false && ($realBase === false || strpos($realTarget, $realBase) !== 0)) {
        return ccrm_delete_result(false, 403, 'This file cannot be deleted.');
    }

    if ($sessionUser !== null) {
        try {
            ccrm_audit_log($pdo, $sessionUser, 'file.delete', $auditPrefix . $fileName);
        } catch (\Throwable $e) {
            error_log('[ccrm delete_file] audit failed: ' . $e->getMessage());
        }
    }

    // The registry index (document_index) must not keep serving the text of a file that is gone.
    $forget = static function () use ($pdo, $fileName): void {
        if ($pdo instanceof \PDO) {
            require_once __DIR__ . '/documents_lib.php';
            ccrm_documents_forget($pdo, $fileName);
        }
    };

    if (file_exists($filePath)) {
        if (unlink($filePath)) {
            $forget();
            return ccrm_delete_result(true, 200, 'File deleted successfully', ['id' => $fileName, 'name' => $fileName]);
        }
        return ccrm_delete_result(false, 500, 'Failed to delete file from disk');
    }
    // Not on disk: still a success, so the caller can clean up database state.
    $forget();
    return ccrm_delete_result(true, 200, 'File not found on disk, proceeding with database sync cleanup', ['id' => $fileName, 'name' => $fileName]);
}

/** The file name on disk for a stored path or name: the last path segment, as uploadDiskName() in the app. */
function ccrm_upload_disk_name(string $pathOrName): string {
    $trimmed = ltrim(str_replace('\\', '/', $pathOrName), '/');
    $parts = explode('/', $trimmed);
    $last = end($parts);
    return $last !== false && $last !== '' ? $last : $trimmed;
}

/** The files on a timeline event: attachments_json first, the single legacy file as fallback (timelineEventFiles()). */
function ccrm_timeline_event_files(array $row): array {
    $out = [];
    $att = !empty($row['attachments_json']) ? json_decode((string)$row['attachments_json'], true) : null;
    if (is_array($att)) {
        foreach ($att as $f) {
            if (!is_array($f) || trim((string)($f['name'] ?? '')) === '') continue;
            $path = trim((string)($f['path'] ?? ''));
            $out[] = ['name' => (string)$f['name'], 'size' => (string)($f['size'] ?? ''), 'path' => $path !== '' ? $path : '/uploads/' . $row['id'] . '_' . $f['name']];
        }
    }
    if ($out) return $out;
    $name = trim((string)($row['file_name'] ?? ''));
    return $name === '' ? [] : [['name' => $name, 'size' => (string)($row['file_size'] ?? ''), 'path' => '/uploads/' . $row['id'] . '_' . $name]];
}

/**
 * The "Attachment deleted" trace on the lead's timeline, as buildAttachmentDeletedTrace() writes it in
 * the app: title in the system language, the file name as content, the user who deleted it. Best
 * effort: the file is already gone, so a failed trace is logged and never fails the deletion.
 */
function ccrm_log_attachment_deleted(\PDO $pdo, string $leadId, string $fileName, string $author): void {
    $titles = ['en' => 'Attachment deleted', 'sk' => 'Príloha zmazaná', 'hu' => 'Melléklet törölve'];
    try {
        require_once __DIR__ . '/notifications_lib.php';
        $lang = ccrm_notif_system_language($pdo);
        $pdo->prepare("INSERT INTO `timeline_events` (`id`, `lead_id`, `type`, `timestamp`, `title`, `content`, `author`) VALUES (?, ?, 'attachment_deleted', ?, ?, ?, ?)")
            ->execute(['ad-' . bin2hex(random_bytes(8)), $leadId, date('Y-m-d H:i:s'), $titles[$lang] ?? $titles['en'], $fileName, $author !== '' ? mb_substr($author, 0, 100, 'UTF-8') : null]);
    } catch (\Throwable $e) {
        error_log('[ccrm] attachment-deleted trace not written: ' . $e->getMessage());
    }
}

/**
 * Take one file off a lead/client timeline event and delete it from uploads/ (detachTimelineFile()
 * plus delete_file.php, the two steps the app's Files screen does). The event stays. Returns the
 * ccrm_delete_upload_for_user() result, or a refusal: nothing is detached unless the file is gone.
 * The caller has already checked that the user may see the lead.
 */
function ccrm_delete_lead_event_file_for_user(\PDO $pdo, array $sessionUser, string $leadId, string $eventId, string $fileName, string $auditPrefix = ''): array {
    $st = $pdo->prepare("SELECT * FROM `timeline_events` WHERE `id` = ? AND `lead_id` = ? AND `hidden` = 0 LIMIT 1");
    $st->execute([$eventId, $leadId]);
    $row = $st->fetch(\PDO::FETCH_ASSOC);
    if (!$row) return ccrm_delete_result(false, 404, 'Timeline entry not found.');
    $files = ccrm_timeline_event_files($row);
    $hit = null;
    foreach ($files as $i => $f) { if ($f['name'] === $fileName) { $hit = $i; break; } }
    if ($hit === null) return ccrm_delete_result(false, 404, 'That entry has no file with this name.');
    $res = ccrm_delete_upload_for_user($pdo, $sessionUser, ccrm_upload_disk_name($files[$hit]['path']), $auditPrefix);
    if (!$res['ok']) return $res;
    array_splice($files, $hit, 1);
    $next = $files[0] ?? null;
    $pdo->prepare("UPDATE `timeline_events` SET `attachments_json` = ?, `file_name` = ?, `file_size` = ? WHERE `id` = ?")->execute([
        $files ? json_encode($files, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) : null,
        $next['name'] ?? null,
        $next ? $next['size'] : null,
        $eventId,
    ]);
    ccrm_log_attachment_deleted($pdo, $leadId, $fileName, (string)($sessionUser['name'] ?? ''));
    return ccrm_delete_result(true, 200, 'Deleted.', ['id' => $eventId, 'name' => $fileName]);
}

/**
 * Take one file out of a project's custom file slots and delete it from uploads/ (removeProjectUploadedFile()
 * plus delete_file.php). $slot narrows the match to one slot id or label. The caller has checked that
 * the project exists.
 */
function ccrm_delete_project_file_for_user(\PDO $pdo, array $sessionUser, string $projectId, string $fileName, string $slot = '', string $auditPrefix = ''): array {
    $st = $pdo->prepare("SELECT `custom_files_json` FROM `projects` WHERE `id` = ? LIMIT 1");
    $st->execute([$projectId]);
    $json = $st->fetchColumn();
    if ($json === false) return ccrm_delete_result(false, 404, 'Project not found.');
    $slots = json_decode((string)$json, true);
    if (!is_array($slots)) $slots = [];
    $hit = null;
    foreach ($slots as $si => $s) {
        if (!is_array($s) || !is_array($s['files'] ?? null)) continue;
        if ($slot !== '' && (string)($s['id'] ?? '') !== $slot && (string)($s['label'] ?? '') !== $slot) continue;
        foreach ($s['files'] as $fi => $f) {
            if (is_array($f) && (string)($f['name'] ?? '') === $fileName) { $hit = [$si, $fi, $f]; break 2; }
        }
    }
    if ($hit === null) return ccrm_delete_result(false, 404, 'That project has no file with this name.');
    $path = trim((string)($hit[2]['path'] ?? ''));
    $res = ccrm_delete_upload_for_user($pdo, $sessionUser, ccrm_upload_disk_name($path !== '' ? $path : $fileName), $auditPrefix);
    if (!$res['ok']) return $res;
    array_splice($slots[$hit[0]]['files'], $hit[1], 1);
    $pdo->prepare("UPDATE `projects` SET `custom_files_json` = ? WHERE `id` = ?")->execute([json_encode($slots, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE), $projectId]);
    ccrm_bump_version($pdo, 'projects', $projectId);
    return ccrm_delete_result(true, 200, 'Deleted.', ['id' => $projectId, 'name' => $fileName]);
}
