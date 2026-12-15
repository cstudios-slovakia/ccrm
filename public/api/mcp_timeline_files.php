<?php
// Files sent with MCP log_communication, stored like the app's timeline uploads.
//
// An MCP client has no multipart upload, so each file travels inline as
// { name, base64 } or { name, data_url }. The bytes go through the same checks as
// a web-form attachment (api/pipeline_attachments.php): the allowlist of document,
// image and ZIP types, 10 files, 10 MB each, 25 MB together, and the signature
// check against the extension. Unlike the web form, a refused file refuses the
// whole call: the agent is still there to fix it, and a timeline entry that
// silently lost a file is worse than an error.

require_once __DIR__ . '/pipeline_attachments.php';

/**
 * Decodes the `files` argument into temp files shaped like $_FILES entries.
 * Throws InvalidArgumentException naming the file when one cannot be decoded or
 * is refused. Returns [] when $raw is null or empty. $tmpDir defaults to the
 * system temp directory (tests pass their own).
 */
function mcp_timeline_decode_files($raw, ?string $tmpDir = null): array {
    if ($raw === null || $raw === '' || $raw === []) {
        return [];
    }
    if (!is_array($raw) || !array_is_list($raw)) {
        throw new \InvalidArgumentException("'files' must be a list of { name, base64 } objects.");
    }
    if (count($raw) > CCRM_PIPELINE_ATTACHMENT_MAX_FILES) {
        throw new \InvalidArgumentException("'files' takes at most " . CCRM_PIPELINE_ATTACHMENT_MAX_FILES . ' files.');
    }
    $tmpDir = $tmpDir ?? sys_get_temp_dir();
    $uploads = [];
    try {
        foreach ($raw as $i => $f) {
            $name = is_array($f) ? trim((string)($f['name'] ?? '')) : '';
            if ($name === '') {
                throw new \InvalidArgumentException("files[$i] needs a 'name' with its extension, e.g. contract.pdf.");
            }
            $label = ccrm_pipeline_attachment_label($name);
            $b64 = trim((string)($f['base64'] ?? ''));
            $dataUrl = trim((string)($f['data_url'] ?? ($f['dataUrl'] ?? '')));
            if ($b64 === '' && $dataUrl !== '' && preg_match('~^data:[^,]*;base64,(.*)$~s', $dataUrl, $m)) {
                $b64 = $m[1];
            }
            if ($b64 === '') {
                throw new \InvalidArgumentException("$label: send the file's bytes as 'base64' (or a base64 'data_url').");
            }
            // Leave the size limit to the validator, but do not decode something far past it.
            if (strlen($b64) > CCRM_PIPELINE_ATTACHMENT_MAX_BYTES * 4 / 3 + 1024) {
                throw new \InvalidArgumentException("$label: larger than 10 MB.");
            }
            $bin = base64_decode(preg_replace('/\s+/', '', $b64), true);
            if ($bin === false) {
                throw new \InvalidArgumentException("$label: 'base64' is not valid base64.");
            }
            $tmp = tempnam($tmpDir, 'mcpf');
            if ($tmp === false || file_put_contents($tmp, $bin) === false) {
                throw new \RuntimeException("$label: could not be saved on the server.");
            }
            $uploads[] = ['name' => $name, 'type' => '', 'tmp_name' => $tmp, 'error' => UPLOAD_ERR_OK, 'size' => strlen($bin)];
        }
        $checked = ccrm_pipeline_validate_uploads($uploads);
        if ($checked['skipped']) {
            throw new \InvalidArgumentException('Files refused: ' . mcp_timeline_reasons($checked['skipped']) .
                '. Allowed: ' . implode(', ', CCRM_PIPELINE_ATTACHMENT_EXTENSIONS) . '; up to 10 MB each, 25 MB together.');
        }
        return $checked['files'];
    } catch (\Throwable $e) {
        mcp_timeline_discard_temp($uploads);
        throw $e;
    }
}

/**
 * Moves decoded files into uploads/ under the event's id and returns the
 * attachments list the timeline stores ({name, size, path}) plus the disk paths.
 * Throws, after removing everything it stored, when a file's bytes do not match
 * its extension.
 */
function mcp_timeline_store_files(array $files, string $eventId, string $dir): array {
    $res = ccrm_pipeline_store_uploads($files, $eventId, $dir, 'rename');
    mcp_timeline_discard_temp($files);
    if ($res['skipped']) {
        ccrm_pipeline_remove_stored_paths($res['stored']);
        throw new \InvalidArgumentException('Files refused: ' . mcp_timeline_reasons($res['skipped']) . '.');
    }
    return $res;
}

/** Removes temp files that were not moved into uploads/. */
function mcp_timeline_discard_temp(array $files): void {
    foreach ($files as $f) {
        if (!empty($f['tmp_name']) && is_file($f['tmp_name'])) {
            @unlink($f['tmp_name']);
        }
    }
}

function mcp_timeline_reasons(array $skipped): string {
    return implode(', ', array_map(static fn($s) => $s['name'] . ' (' . $s['reason'] . ')', $skipped));
}

/**
 * Makes sure timeline_events.type accepts 'attachment' before an MCP write uses it.
 * sync.php widens the ENUM on its own, but an MCP call can come first after an
 * update. One information_schema read; the ALTER runs only when the value is missing.
 */
function mcp_timeline_ensure_attachment_type(\PDO $pdo): void {
    require_once __DIR__ . '/schema.php';
    ccrm_migrate_timeline_event_types($pdo);
}
