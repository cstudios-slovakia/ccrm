<?php
require_once __DIR__ . '/api/brand.php';
require_once __DIR__ . '/api/auth.php';
require_once __DIR__ . '/api/read_scope.php';
require_once __DIR__ . '/api/employee_files.php';
require_once __DIR__ . '/api/agency_lib.php';
require_once __DIR__ . '/api/documents_lib.php';
require_once __DIR__ . '/api/lockdown_lib.php';

header('Content-Type: application/json');
ccrm_send_cors('POST, OPTIONS');

if (php_sapi_name() !== 'cli') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        http_response_code(405);
        echo json_encode(['success' => false, 'error' => 'Method not allowed.']);
        exit;
    }

    // SECURITY: only authenticated users may upload files, and only when they
    // may edit at least one content module that stores attachments.
    $sessionUser = ccrm_require_auth();
    $configFile = __DIR__ . '/config.php';
    if (!file_exists($configFile)) {
        http_response_code(503);
        echo json_encode(['success' => false, 'error' => (KOPERNIQ_PRODUCT_NAME . ' is not installed.')]);
        exit;
    }
    require_once $configFile;
    try {
        $pdo = get_db_connection();
    } catch (\Throwable $e) {
        http_response_code(503);
        echo json_encode(['success' => false, 'error' => 'Database connection failed.']);
        exit;
    }
    ccrm_assert_not_locked_down($pdo);
    $perms = ccrm_user_permissions($pdo, $sessionUser);
    $uploadOk = false;
    // Employee documents (contracts) are private: they need employees = edit AND the
    // employees.files toggle, and they are stored out of public reach (below). The
    // `employees` module is deliberately NOT in the generic list, or any HR role could
    // use this endpoint to drop a file into the public uploads directory.
    $isEmployeeDoc = (isset($_POST['module']) && (string)$_POST['module'] === 'employees');
    $isAgencyDoc = (isset($_POST['module']) && (string)$_POST['module'] === 'agency');
    if ($isEmployeeDoc) {
        $uploadScope = ccrm_read_scope($pdo, $sessionUser);
        $uploadOk = ccrm_can_edit($uploadScope, 'employees') && ccrm_can($uploadScope, 'employees.files');
    } elseif ($isAgencyDoc) {
        $uploadScope = ccrm_read_scope($pdo, $sessionUser);
        $uploadOk = ccrm_can_edit($uploadScope, 'agency');
    } else {
        foreach (['files', 'leads', 'clients', 'projects', 'meetings', 'invoices', 'warehouse', 'unified_entries', 'tasks', 'email'] as $mod) {
            if (ccrm_perm_can_edit($perms, $mod)) {
                $uploadOk = true;
                break;
            }
        }
    }
    if (!$uploadOk) {
        http_response_code(403);
        echo json_encode(['success' => false, 'error' => 'You do not have permission to upload files.']);
        exit;
    }

    if (!isset($_FILES['file']) || !isset($_POST['eventId'])) {
        http_response_code(400);
        echo json_encode(['success' => false, 'error' => 'Missing file or eventId.']);
        exit;
    }

    $file = $_FILES['file'];

    // Surface a clear message when the upload was rejected for exceeding PHP size limits
    // instead of the generic "failed to save" that follows.
    if (isset($file['error']) && $file['error'] !== UPLOAD_ERR_OK) {
        http_response_code(400);
        $msg = ($file['error'] === UPLOAD_ERR_INI_SIZE || $file['error'] === UPLOAD_ERR_FORM_SIZE)
            ? 'File is too large for the server upload limit.'
            : 'File upload error (code ' . $file['error'] . ').';
        echo json_encode(['success' => false, 'error' => $msg]);
        exit;
    }

    // Keep hyphens so the stored name matches client-generated event ids (which contain "-").
    $eventId = preg_replace('/[^a-zA-Z0-9_\-]/', '', $_POST['eventId']);

    // Reject anything the web server might execute. ccrm_safe_upload_name()
    // inspects EVERY extension, not just the last one, so `shell.php.jpg` — which
    // the old last-extension check happily accepted — is rejected too.
    $fileName = ccrm_safe_upload_name((string)$file['name']);
    if ($fileName === null) {
        http_response_code(415);
        echo json_encode(['success' => false, 'error' => 'File type not allowed.']);
        exit;
    }

    // Prefix file name with eventId to keep it unique. An employee document gets a
    // random name in the private directory instead; the original name travels back in
    // `fileName` and is kept only in the employee's record.
    if ($isEmployeeDoc) {
        $privateName = ccrm_employee_private_new_name($fileName);
        $targetPath = ccrm_employee_private_dir() . $privateName;
    } elseif ($isAgencyDoc) {
        $privateName = ccrm_agency_private_new_name($fileName);
        $targetPath = ccrm_agency_private_dir() . $privateName;
    } else {
        $uploadDir = ccrm_uploads_dir();
        $targetPath = $uploadDir . $eventId . '_' . $fileName;
    }

    if (move_uploaded_file($file['tmp_name'], $targetPath)) {
        // Bytes that do not carry their format's magic number were truncated or
        // mangled on the way in. Keeping them would hide the problem until someone
        // opens the document weeks later and gets a blank black preview pane, so
        // refuse now, while the user is still standing in front of the upload form.
        if (!ccrm_stored_file_matches_extension($targetPath, $fileName)) {
            @unlink($targetPath);
            http_response_code(422);
            echo json_encode([
                'success' => false,
                'error' => 'The uploaded file is damaged or incomplete (it is not a valid ' .
                    strtoupper(pathinfo($fileName, PATHINFO_EXTENSION)) . ' file). Please try attaching it again.'
            ]);
            exit;
        }

        if ($isEmployeeDoc) {
            // No text extraction for HR documents: nothing indexes them, and the text
            // would only travel through places that are not access controlled.
            echo json_encode([
                'success' => true,
                'fileName' => $fileName,
                // The storage key, not a URL: the client stores it in the file record and
                // downloads through api/employee_file.php.
                'filePath' => ccrm_employee_private_prefix() . $privateName,
                'private' => true,
                'extractedText' => ''
            ], JSON_INVALID_UTF8_SUBSTITUTE);
            exit;
        }

        if ($isAgencyDoc) {
            $workerId = trim((string)($_POST['workerId'] ?? ''));
            $category = trim((string)($_POST['category'] ?? 'other')) ?: 'other';
            $checklistItemId = !empty($_POST['checklistItemId']) ? trim((string)$_POST['checklistItemId']) : null;
            $fileId = ccrm_agency_uid('agf');
            $storageName = ccrm_agency_private_prefix() . $privateName;
            $sizeBytes = intval($file['size'] ?? @filesize($targetPath) ?: 0);
            $mimeType = (string)($file['type'] ?? 'application/octet-stream');
            $uploader = (string)($sessionUser['name'] ?? $sessionUser['email'] ?? '');

            if ($workerId !== '') {
                $pdo->prepare(
                    "INSERT INTO `agency_worker_files` (`id`, `worker_id`, `category`, `checklist_item_id`, `file_name`, `mime_type`, `size_bytes`, `storage_name`, `uploaded_by`)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
                )->execute([$fileId, $workerId, $category, $checklistItemId, $fileName, $mimeType, $sizeBytes, $storageName, $uploader]);
                if ($checklistItemId !== null) {
                    $pdo->prepare("UPDATE `agency_worker_checklists` SET `file_id` = ?, `status` = CASE WHEN `status` IN ('pending', 'missing') THEN 'submitted' ELSE `status` END WHERE `id` = ?")
                        ->execute([$fileId, $checklistItemId]);
                }
                ccrm_agency_log_timeline($pdo, $workerId, 'compliance', "Document uploaded: {$fileName}", '', ['fileId' => $fileId, 'category' => $category], null, $uploader);
            }

            echo json_encode([
                'success' => true,
                'file' => [
                    'id' => $fileId,
                    'workerId' => $workerId,
                    'category' => $category,
                    'checklistItemId' => $checklistItemId,
                    'fileName' => $fileName,
                    'mimeType' => $mimeType,
                    'sizeBytes' => $sizeBytes,
                    'uploadedBy' => $uploader,
                    'createdAt' => date('Y-m-d H:i:s'),
                ],
                'fileName' => $fileName,
                'filePath' => $storageName,
                'private' => true,
                'extractedText' => '',
            ], JSON_INVALID_UTF8_SUBSTITUTE);
            exit;
        }

        $extractedText = ccrm_extract_text_from_file($targetPath, $fileName);

        // Coerce to valid UTF-8, strip control bytes, and DROP the text entirely
        // when it is mostly binary garbage (which is what the naive PDF stream
        // extractor produces for image-heavy or compressed PDFs — the "weird
        // symbols" the user saw). Clamp what survives by BYTES (not characters)
        // so it can never overflow the timeline `content` TEXT column (65535
        // bytes) nor bloat the whole-dataset sync payload the client POSTs back.
        // Sanitize once at the registry's 1 MB cap; the 20 kB response copy is cut from that.
        $fullExtractedText = ccrm_sanitize_upload_text($extractedText, 1000000);
        $extractedText = $fullExtractedText;
        if (strlen($extractedText) > 20000) {
            $extractedText = (function_exists('mb_strcut') ? mb_strcut($extractedText, 0, 20000, 'UTF-8') : substr($extractedText, 0, 20000)) . "\n... [skrátené]";
        }

        // Documents registry: one index row per stored file, with the fuller text (cap 1 MB; the
        // timeline entry keeps the 20 kB copy). Never fails the upload.
        try {
            if (isset($pdo) && $pdo instanceof \PDO) {
                ccrm_documents_upsert_file(
                    $pdo,
                    $eventId . '_' . $fileName,
                    $targetPath,
                    $fileName,
                    $fullExtractedText,
                    (string)($sessionUser['name'] ?? $sessionUser['email'] ?? '')
                );
            }
        } catch (\Throwable $e) {
            error_log('[ccrm documents] upload index skipped: ' . $e->getMessage());
        }

        echo json_encode([
            'success' => true,
            'fileName' => $fileName,
            // Return the actual stored path so the client stores it and never has to
            // reconstruct the URL from an event id (which may be mutated after upload).
            'filePath' => '/uploads/' . $eventId . '_' . $fileName,
            'extractedText' => $extractedText
        ], JSON_INVALID_UTF8_SUBSTITUTE);
    } else {
        http_response_code(500);
        echo json_encode(['success' => false, 'error' => 'Failed to save uploaded file.']);
    }
}

/**
 * Coerce extracted text to valid, storable UTF-8 and clamp it to a safe byte
 * length so it can never overflow the timeline `content` TEXT column or carry
 * invalid byte sequences into the sync transaction.
 */
function ccrm_sanitize_upload_text($str, $maxBytes) {
    if (!is_string($str)) $str = (string) $str;
    $str = ccrm_clean_extracted_text($str);
    // Discard extraction output that is not genuinely readable. For a scanned or
    // image-based PDF (e.g. a product catalogue) the stream extractor emits
    // decompressed binary and metadata (xmp ids, hex blobs) that render as "weird
    // symbols" — better to store nothing than garbage. Only real, word-like text
    // is kept, so a text-based PDF/DOCX/TXT still contributes useful content.
    if ($str === '' || !ccrm_text_is_readable($str)) {
        return '';
    }
    if (strlen($str) > $maxBytes) {
        $str = function_exists('mb_strcut') ? mb_strcut($str, 0, $maxBytes, 'UTF-8') : substr($str, 0, $maxBytes);
        $str .= "\n... [skrátené]";
    }
    return $str;
}

/**
 * Coerce to valid UTF-8 and strip control/binary bytes (keeping tab, newline and
 * carriage return) so extracted text is always safe to store and display.
 */
function ccrm_clean_extracted_text($str) {
    if (!is_string($str) || $str === '') return '';
    if (function_exists('mb_convert_encoding')) {
        $clean = @mb_convert_encoding($str, 'UTF-8', 'UTF-8');
        if ($clean !== false) $str = $clean;
    }
    $clean = @iconv('UTF-8', 'UTF-8//IGNORE', $str);
    if ($clean !== false) $str = $clean;
    // Remove C0/C1 control characters except \t (09), \n (0A), \r (0D), and DEL.
    $stripped = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $str);
    if ($stripped !== null) $str = $stripped;
    // Collapse absurd whitespace runs the extractor leaves behind.
    $str = preg_replace('/[ \t]{2,}/', ' ', $str);
    $str = preg_replace('/\n{3,}/', "\n\n", $str);
    return trim($str);
}

/**
 * Heuristic: is this string genuinely human-readable prose (as opposed to the
 * binary noise, hex ids and XMP metadata a naive PDF extractor produces)?
 *
 * A character-ratio test is not enough — a hex blob like
 * "xmp.did:0a36bf44-a353-4174-a29b" is 100% printable and its a-f digits count
 * as "letters", so it sails through. Instead we look for actual WORDS: run-length
 * tokens made only of letters, of sensible length, and containing a vowel. Real
 * documents have many; metadata/hex dumps have almost none.
 */
function ccrm_text_is_readable($str) {
    $len = function_exists('mb_strlen') ? mb_strlen($str, 'UTF-8') : strlen($str);
    if ($len < 20) return false;

    $tokens = preg_split('/\s+/u', $str, -1, PREG_SPLIT_NO_EMPTY);
    if (!$tokens || count($tokens) < 5) return false;

    // Latin vowels incl. common Slovak/Hungarian accented forms.
    $vowel = '/[aàáâäeèéêiìíîoòóôöőuùúûüűyý]/iu';

    $realWords = 0;
    $total = 0;
    foreach ($tokens as $tok) {
        $total++;
        // Trim surrounding punctuation/symbols before judging the token.
        $w = preg_replace('/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/u', '', $tok);
        if ($w === null || $w === '') continue;
        if (preg_match('/^\p{L}{2,30}$/u', $w) && preg_match($vowel, $w)) {
            $realWords++;
        }
    }

    // Need a solid absolute count of real words AND a healthy proportion of them,
    // so a few stray words buried in a binary dump do not qualify.
    return $realWords >= 8 && ($realWords / max(1, $total)) >= 0.45;
}

/**
 * Extracts plain text from the uploaded file based on its extension.
 */
function ccrm_extract_text_from_file($filePath, $fileName) {
    $ext = strtolower(pathinfo($fileName, PATHINFO_EXTENSION));
    
    if ($ext === 'txt' || $ext === 'md' || $ext === 'markdown') {
        return @file_get_contents($filePath) ?: '';
    }
    
    if ($ext === 'pdf') {
        return ccrm_extract_pdf_text($filePath);
    }
    
    if ($ext === 'docx') {
        return ccrm_extract_docx_text($filePath);
    }
    
    if ($ext === 'pptx') {
        return ccrm_extract_pptx_text($filePath);
    }

    if ($ext === 'xlsx') {
        return ccrm_extract_xlsx_text($filePath);
    }

    if ($ext === 'doc' || $ext === 'xls') {
        // Legacy OLE binary formats: no reliable pure-PHP parser, so fall back to
        // scraping printable text runs directly from the raw bytes. Noisy output
        // (binary noise, record markers) is expected here and gets discarded by
        // ccrm_text_is_readable() in the caller, same as the PDF stream extractor.
        return ccrm_extract_ole_text($filePath);
    }

    if (in_array($ext, ['jpg', 'jpeg', 'png', 'heic', 'heif'], true)) {
        $sourcePath = $filePath;
        $convertedTmp = null;
        // escapeshellarg() drops non-ASCII bytes under the C locale, so an accented
        // stored name ("Záručný list.jpg") would reach the tools as a path that does
        // not exist. Hand them an ASCII-named copy instead.
        $asciiCopy = null;
        if (preg_match('/[^\x20-\x7E]/', $filePath)) {
            $asciiCopy = tempnam(sys_get_temp_dir(), 'ocrsrc_');
            if ($asciiCopy !== false && @copy($filePath, $asciiCopy . '.' . $ext)) {
                @unlink($asciiCopy);
                $asciiCopy .= '.' . $ext;
                $filePath = $asciiCopy;
                $sourcePath = $asciiCopy;
            } else {
                if ($asciiCopy) @unlink($asciiCopy);
                $asciiCopy = null;
            }
        }
        $cleanupAscii = function () use (&$asciiCopy) { if ($asciiCopy) { @unlink($asciiCopy); $asciiCopy = null; } };

        // Tesseract can't read HEIC/HEIF (the format iPhones save photos in by
        // default) directly, so convert to PNG first with whatever decoder the
        // server happens to have. If none is installed, skip OCR quietly — the
        // file itself still uploads fine.
        if ($ext === 'heic' || $ext === 'heif') {
            $convertedTmp = tempnam(sys_get_temp_dir(), 'heic_') . '.png';
            if (!empty(@shell_exec('which heif-convert'))) {
                @shell_exec('heif-convert ' . escapeshellarg($filePath) . ' ' . escapeshellarg($convertedTmp) . ' > /dev/null 2>&1');
            } elseif (!empty(@shell_exec('which magick'))) {
                @shell_exec('magick ' . escapeshellarg($filePath) . ' ' . escapeshellarg($convertedTmp) . ' > /dev/null 2>&1');
            } elseif (!empty(@shell_exec('which convert'))) {
                @shell_exec('convert ' . escapeshellarg($filePath) . ' ' . escapeshellarg($convertedTmp) . ' > /dev/null 2>&1');
            }
            if (!file_exists($convertedTmp) || filesize($convertedTmp) === 0) {
                @unlink($convertedTmp);
                $cleanupAscii();
                return '';
            }
            $sourcePath = $convertedTmp;
        }

        // OCR fallback: try running tesseract if available
        $tesseract = @shell_exec('which tesseract');
        if (!empty($tesseract)) {
            $outputFile = tempnam(sys_get_temp_dir(), 'ocr_');
            @shell_exec('tesseract ' . escapeshellarg($sourcePath) . ' ' . escapeshellarg($outputFile) . ' --dpi 150 > /dev/null 2>&1');
            $txtPath = $outputFile . '.txt';
            if (file_exists($txtPath)) {
                $text = @file_get_contents($txtPath) ?: '';
                @unlink($outputFile);
                @unlink($txtPath);
                if ($convertedTmp) @unlink($convertedTmp);
                $cleanupAscii();
                return $text;
            }
            @unlink($outputFile);
        }
        if ($convertedTmp) @unlink($convertedTmp);
        $cleanupAscii();
    }
    
    return '';
}

/**
 * Read a single ZIP archive entry with per-entry and cumulative byte caps (zip-bomb guard).
 */
if (!function_exists('ccrm_zip_read_entry_bounded')) {
    function ccrm_zip_read_entry_bounded(\ZipArchive $zip, string $entryName, int &$totalBytes, int $maxEntryBytes = 4194304, int $maxTotalBytes = 10485760): string {
        $stat = $zip->statName($entryName);
        if (!is_array($stat)) {
            return '';
        }
        $size = (int)($stat['size'] ?? 0);
        if ($size <= 0 || $size > $maxEntryBytes || ($totalBytes + $size) > $maxTotalBytes) {
            return '';
        }
        $content = $zip->getFromName($entryName, $maxEntryBytes);
        if (!is_string($content) || $content === '') {
            return '';
        }
        $totalBytes += strlen($content);
        return $content;
    }
}

/**
 * Native Word Document (.docx) text extractor via unzipping word/document.xml.
 */
function ccrm_extract_docx_text($filePath) {
    if (!class_exists('ZipArchive')) {
        return '';
    }
    $zip = new ZipArchive();
    if ($zip->open($filePath) === true) {
        $totalBytes = 0;
        $xmlContent = ccrm_zip_read_entry_bounded($zip, 'word/document.xml', $totalBytes);
        $zip->close();
        if ($xmlContent) {
            $text = strip_tags($xmlContent);
            return html_entity_decode($text, ENT_QUOTES | ENT_HTML5, 'UTF-8');
        }
    }
    return '';
}

/**
 * Native PowerPoint Document (.pptx) text extractor via unzipping slide contents.
 */
function ccrm_extract_pptx_text($filePath) {
    if (!class_exists('ZipArchive')) {
        return '';
    }
    $zip = new ZipArchive();
    if ($zip->open($filePath) === true) {
        $text = '';
        $totalBytes = 0;
        // Loop through slides slide1.xml, slide2.xml, etc. (up to a reasonable limit, e.g. 50 slides)
        for ($i = 1; $i <= 50; $i++) {
            $slideXml = ccrm_zip_read_entry_bounded($zip, "ppt/slides/slide{$i}.xml", $totalBytes);
            if (!$slideXml) break;
            $text .= strip_tags($slideXml) . " ";
        }
        $zip->close();
        return html_entity_decode(trim($text), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    }
    return '';
}

/**
 * Native Excel Workbook (.xlsx) text extractor via unzipping the shared string
 * table plus any inline strings in the worksheets themselves.
 */
function ccrm_extract_xlsx_text($filePath) {
    if (!class_exists('ZipArchive')) {
        return '';
    }
    $zip = new ZipArchive();
    if ($zip->open($filePath) !== true) {
        return '';
    }

    $text = '';
    $totalBytes = 0;

    // Cell values that repeat across the workbook are stored once here and
    // referenced by index from the sheets, so this is where most real text lives.
    $sharedStrings = ccrm_zip_read_entry_bounded($zip, 'xl/sharedStrings.xml', $totalBytes);
    if ($sharedStrings) {
        $text .= strip_tags($sharedStrings) . ' ';
    }

    // Inline strings (t="inlineStr") and raw cell values live directly in each
    // sheet; loop through a reasonable number of sheets.
    for ($i = 1; $i <= 50; $i++) {
        $sheetXml = ccrm_zip_read_entry_bounded($zip, "xl/worksheets/sheet{$i}.xml", $totalBytes);
        if (!$sheetXml) break;
        $text .= strip_tags($sheetXml) . ' ';
    }

    $zip->close();
    return html_entity_decode(trim($text), ENT_QUOTES | ENT_HTML5, 'UTF-8');
}

/**
 * Best-effort text scraper for legacy OLE binary formats (.doc, .xls).
 *
 * These are Compound File Binary Format documents; parsing them properly needs
 * a real OLE/BIFF reader we don't have here. Instead, scrape runs of printable
 * characters directly from the raw bytes — both plain ASCII and UTF-16LE (each
 * character followed by a NUL byte, which is how Word/Excel store Unicode text)
 * — and let the caller's readability filter throw out whatever is just binary
 * noise or record markers.
 */
function ccrm_extract_ole_text($filePath) {
    $content = @file_get_contents($filePath);
    if (empty($content)) {
        return '';
    }

    $runs = [];

    // UTF-16LE runs: printable ASCII char + NUL, repeated.
    if (preg_match_all('/(?:[\x20-\x7E]\x00){4,}/', $content, $matches)) {
        foreach ($matches[0] as $run) {
            $runs[] = str_replace("\x00", '', $run);
        }
    }

    // Plain single-byte printable ASCII runs.
    if (preg_match_all('/[\x20-\x7E]{4,}/', $content, $matches)) {
        foreach ($matches[0] as $run) {
            $runs[] = $run;
        }
    }

    return implode(' ', $runs);
}

/**
 * Pure PHP text stream extractor for PDF files.
 */
function ccrm_extract_pdf_text($filePath) {
    $content = @file_get_contents($filePath);
    if (empty($content)) {
        return '';
    }

    $texts = [];
    $objs = explode('endobj', $content);
    foreach ($objs as $obj) {
        // Locate stream blocks
        if (preg_match('/stream[\r\n]+(.*?)[\r\n]+endstream/is', $obj, $streamMatch)) {
            $stream = $streamMatch[1];
            // Decode FlateDecode streams
            if (strpos($obj, '/FlateDecode') !== false) {
                $data = @gzuncompress($stream);
                if ($data === false) {
                    $data = @gzuncompress(substr($stream, 1));
                }
                if ($data === false) {
                    $data = @gzuncompress(substr($stream, 2));
                }
                if ($data !== false) {
                    $stream = $data;
                }
            }
            
            // Only page content carries the document's words. A ToUnicode CMap
            // ("/Registry (Adobe) /Ordering (UCS)") or an embedded font program
            // ("... OpenType Layout logic copyright ...") also holds parenthesized
            // strings, and those read as real words, so they slipped past the
            // readability filter and filled timeline entries with "Adobe UCS Adobe
            // UCS ...". Read strings only between the BT / ET text operators.
            if (stripos($stream, 'begincmap') !== false) {
                continue;
            }
            if (!preg_match_all('/(?:^|\s)BT\s(.*?)\sET(?=\s|$)/s', $stream, $blocks)) {
                continue;
            }
            $stream = implode("\n", $blocks[1]);

            // Extract parenthesized strings inside Tj / TJ operators
            preg_match_all('/(?<=\()([^\)]*)(?=\))/s', $stream, $textMatches);
            if (!empty($textMatches[0])) {
                foreach ($textMatches[0] as $txt) {
                    // Skip short markers, PDF codes, or fonts
                    $txt = trim($txt);
                    if ($txt === '' || strpos($txt, '/') === 0 || strpos($txt, 'Identity-H') !== false) {
                        continue;
                    }
                    // Clean up octal sequences & escapes
                    $txt = preg_replace_callback('/\\\\([0-7]{3})/', function($m) {
                        return chr(octdec($m[1]));
                    }, $txt);
                    $txt = str_replace(['\\(', '\\)', '\\\\'], ['(', ')', '\\'], $txt);
                    // Skip fragments that carry no actual letters — for compressed
                    // or image streams these are just decoded binary noise.
                    if (@preg_match('/\p{L}/u', $txt) !== 1 && !preg_match('/[A-Za-z]/', $txt)) {
                        continue;
                    }
                    $texts[] = $txt;
                }
            }
        }
    }
    
    return implode(' ', $texts);
}

