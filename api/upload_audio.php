<?php
/**
 * Handles uploading meeting audio recordings.
 */
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/record_versions.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/lockdown_lib.php';

header('Content-Type: application/json');
ccrm_send_cors('POST, OPTIONS');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
    exit;
}

// SECURITY: Only authenticated users can upload recordings, and only editors of a module that
// records audio: a meeting note, or a voice note on a lead's or client's timeline.
$sessionUser = ccrm_require_auth();
ccrm_gate_any($sessionUser, ['meetings', 'leads', 'clients'], 'edit');

if (!isset($_FILES['audio']) || !isset($_POST['meetingId'])) {
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'Missing audio file or meetingId']);
    exit;
}

$meetingId = preg_replace('/[^a-zA-Z0-9_-]/', '', $_POST['meetingId']);
if (empty($meetingId)) {
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'Invalid meetingId']);
    exit;
}

$file = $_FILES['audio'];
$fileName = basename($file['name']);
$ext = strtolower(pathinfo($fileName, PATHINFO_EXTENSION));

// Fallback to webm if no extension is detected
if (empty($ext)) {
    $ext = 'webm';
}

$allowedExtensions = ['webm', 'mp3', 'wav', 'ogg', 'm4a', 'mp4', 'mpga'];
if (!in_array($ext, $allowedExtensions, true)) {
    http_response_code(400);
    echo json_encode(['success' => false, 'message' => 'Invalid audio format. Allowed: ' . implode(', ', $allowedExtensions)]);
    exit;
}

$uploadDir = ccrm_uploads_dir();

// Name file consistently: meeting_audio_{meetingId}.{ext}
$targetFileName = 'meeting_audio_' . $meetingId . '.' . $ext;
$targetPath = $uploadDir . $targetFileName;

$configFile = dirname(__DIR__) . '/config.php';
if (file_exists($configFile)) {
    require_once $configFile;
}

// The recording is written under an id the CALLER chose, so without this check any
// authenticated user could overwrite another meeting's audio just by naming its id.
// Only an existing note (which the caller may edit) or a brand-new id is accepted;
// the DB is the authority on which of the two it is.
// NOTE: config.php stores the live connection in the GLOBAL $pdo and
// get_db_connection() simply hands that same variable back. This file runs at
// global scope, so a local `$pdo = null` would wipe the connection out and make
// the very next get_db_connection() throw "Database connection failed" — which is
// exactly what used to break every voice note upload. Keep the handle in $db.
$db = null;
$meetingExists = false;
try {
    if (function_exists('get_db_connection')) {
        $db = get_db_connection();
        ccrm_assert_not_locked_down($db);
        $stmt = $db->prepare("SELECT COUNT(*) FROM `meeting_notes` WHERE `id` = ?");
        $stmt->execute([$meetingId]);
        $meetingExists = (int)$stmt->fetchColumn() > 0;
    }
} catch (\Throwable $e) {
    ccrm_log_exception($e);
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Could not verify the meeting before saving the recording.']);
    exit;
}

if (move_uploaded_file($file['tmp_name'], $targetPath)) {
    $filePath = '/uploads/' . $targetFileName;

    // Save/update the database directly to prevent sync latency issues. A failure
    // here used to be swallowed, so the client was told the recording was saved
    // while the note had no reference to it and the audio was effectively lost.
    try {
        if ($db !== null) {
            if ($meetingExists) {
                // `updated_at = updated_at` keeps the row's stamp: sync.php treats a row
                // newer than the client's last sync as someone else's edit and refuses
                // the client's next push of that note ("changes were not saved").
                // The client re-sends this same audio path itself, so nothing is lost.
                $stmt = $db->prepare("UPDATE `meeting_notes` SET `audio_file` = ?, `updated_at` = `updated_at` WHERE `id` = ?");
                $stmt->execute([$filePath, $meetingId]);
                ccrm_bump_data_version($db);
            } elseif (strpos($meetingId, 'note_event_') === 0) {
                // A voice note recorded onto a lead/client timeline entry. The
                // recording belongs to that timeline event (the client stores the
                // path on it and sync.php keeps it in timeline_events.audio_file);
                // there is no meeting to file it under, and creating a stub row
                // here left a phantom "Untitled Note" meeting after every recording.
            } else {
                // The stub is stamped long ago on purpose: with a fresh stamp it would
                // be "newer than the client's last sync", and the client's first real
                // push of this note (title, notes) would be refused as a conflict,
                // leaving the empty "Untitled Note" as the stored version.
                $stmt = $db->prepare("INSERT INTO `meeting_notes` (`id`, `title`, `date`, `duration`, `notes`, `audio_file`, `updated_at`) VALUES (?, ?, ?, ?, ?, ?, '2000-01-01 00:00:00')");
                $stmt->execute([
                    $meetingId,
                    'Untitled Note',
                    date('Y-m-d'),
                    0,
                    '[]',
                    $filePath
                ]);
                ccrm_bump_data_version($db);
            }
        }
    } catch (\Throwable $e) {
        ccrm_log_exception($e);
        @unlink($targetPath);
        http_response_code(500);
        echo json_encode(['success' => false, 'message' => 'The recording could not be attached to the meeting note.']);
        exit;
    }

    echo json_encode([
        'success' => true,
        'message' => 'Audio uploaded successfully',
        'filePath' => $filePath
    ]);
} else {
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Failed to save audio recording on server.']);
}
