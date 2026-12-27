<?php
require_once __DIR__ . '/record_versions.php';
require_once __DIR__ . '/brand.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/schema.php';
require_once __DIR__ . '/pipeline_extras.php';
require_once __DIR__ . '/pipeline_match.php';
require_once __DIR__ . '/pipeline_attachments.php';

// This file exposes a PUBLIC lead-capture webhook (POST, authenticated by the
// X-API-KEY header) that is intentionally reachable cross-origin from external
// website forms — hence the wildcard CORS below. The key-management actions
// (get_key / reset_key) are admin-only and gated by the session further down.
header('Content-Type: application/json');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, X-API-KEY');

// Handle OPTIONS request for CORS
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    exit(0);
}

$apiKeyFile = dirname(__DIR__) . '/api_key.txt';
$configFile = dirname(__DIR__) . '/config.php';

// Check if installation exists
if (!file_exists($configFile)) {
    http_response_code(503);
    echo json_encode(['status' => 'error', 'message' => (KOPERNIQ_PRODUCT_NAME . ' is not installed yet.')]);
    exit;
}

require_once $configFile;

try {
    $pdo = get_db_connection();
} catch (\Exception $e) {
    error_log('[ccrm pipeline] database connection failed: ' . $e->getMessage());
    http_response_code(500);
    echo json_encode(['status' => 'error', 'message' => 'Database connection failed.']);
    exit;
}

// Reject a lead-intake request: write ONE line to the PHP error log, then answer
// with the usual JSON error and stop. Without this a refused submission (wrong
// key, bad JSON, missing name, rate limit) left no trace on the server, so a lost
// lead could not be explained afterwards. Search the error log for
// "[ccrm pipeline] rejected". The line carries the status, a reason code, the
// caller's address, origin/user-agent and the NAMES of the payload fields —
// never the API key and never a submitted value (those are personal data).
function ccrm_pipeline_reject(int $status, string $reason, string $message, array $context = [], array $headers = []): void
{
    $clip = static function ($v, int $max = 120): string {
        return substr(preg_replace('/[^\x20-\x7E]/', '?', (string)$v), 0, $max);
    };
    $parts = [
        'status=' . $status,
        'reason=' . $reason,
        'ip=' . $clip($_SERVER['REMOTE_ADDR'] ?? '', 45),
        'origin=' . $clip($_SERVER['HTTP_ORIGIN'] ?? ($_SERVER['HTTP_REFERER'] ?? '-')),
        'ua=' . $clip($_SERVER['HTTP_USER_AGENT'] ?? '-'),
    ];
    foreach ($context as $k => $v) {
        $parts[] = $k . '=' . $clip(is_array($v) ? implode(',', $v) : $v, 300);
    }
    error_log('[ccrm pipeline] rejected ' . implode(' ', $parts));

    http_response_code($status);
    foreach ($headers as $h) {
        header($h);
    }
    echo json_encode(['status' => 'error', 'message' => $message]);
    exit;
}

// Helper to get the stored API key. Never mints: the key is created (and rotated)
// by the admin actions below, so an unauthenticated request cannot influence it.
// The file is read under an explicit lock shared with the writers, so a rotation
// in flight can never hand out a half-written or truncated key.
function getStoredKey($file) {
    if (!file_exists($file)) {
        return '';
    }
    $fh = fopen($file, 'r');
    if ($fh === false) {
        return '';
    }
    flock($fh, LOCK_SH);
    $key = trim(stream_get_contents($fh));
    flock($fh, LOCK_UN);
    fclose($fh);
    return $key;
}

// Write the key atomically: a temporary file renamed into place, so concurrent
// readers never see a partial write and two writers cannot interleave. Returns
// false when the key could not be persisted — callers must treat that as a
// failure, never as "use the in-memory value anyway".
function writeStoredKey($file, $key) {
    $tmp = $file . '.tmp' . bin2hex(random_bytes(4));
    if (file_put_contents($tmp, $key, LOCK_EX) === false) {
        @unlink($tmp);
        return false;
    }
    if (!rename($tmp, $file)) {
        @unlink($tmp);
        return false;
    }
    return true;
}

$action = isset($_GET['action']) ? $_GET['action'] : '';

// 1. GET KEY Action (admin only — reveals the integration secret)
if ($_SERVER['REQUEST_METHOD'] === 'GET' && $action === 'get_key') {
    ccrm_require_admin();
    $key = getStoredKey($apiKeyFile);
    if ($key === '') {
        $key = 'sk_live_' . bin2hex(random_bytes(12));
        if (!writeStoredKey($apiKeyFile, $key)) {
            http_response_code(500);
            echo json_encode(['status' => 'error', 'message' => 'Could not persist the API key.']);
            exit;
        }
    }
    echo json_encode(['status' => 'success', 'api_key' => $key]);
    exit;
}

// 2. RESET KEY Action (admin only)
if ($_SERVER['REQUEST_METHOD'] === 'POST' && $action === 'reset_key') {
    $admin = ccrm_require_admin();
    $key = 'sk_live_' . bin2hex(random_bytes(12));
    if (!writeStoredKey($apiKeyFile, $key)) {
        http_response_code(500);
        echo json_encode(['status' => 'error', 'message' => 'Could not persist the API key.']);
        exit;
    }
    ccrm_audit_log($pdo, $admin, 'api_key.reset', 'Public lead-intake API key rotated');
    echo json_encode(['status' => 'success', 'api_key' => $key]);
    exit;
}

// Helper to get settings from database
function get_db_setting($pdo, $key, $default) {
    $stmt = $pdo->prepare("SELECT `value` FROM `system_settings` WHERE `key` = ?");
    $stmt->execute([$key]);
    $val = $stmt->fetchColumn();
    if ($val === false) {
        return $default;
    }
    $decoded = json_decode($val, true);
    return $decoded !== null ? $decoded : $val;
}

/**
 * Lowercase and strip Slovak/Hungarian diacritics, so "Spoločnosť" and
 * "SPOLOCNOST" are the same label to the reader below.
 */
function ccrm_pipeline_fold($s) {
    $s = mb_strtolower(trim((string)$s), 'UTF-8');
    return strtr($s, [
        'á' => 'a', 'ä' => 'a', 'č' => 'c', 'ď' => 'd', 'é' => 'e', 'ě' => 'e',
        'í' => 'i', 'ĺ' => 'l', 'ľ' => 'l', 'ň' => 'n', 'ó' => 'o', 'ô' => 'o',
        'ö' => 'o', 'ő' => 'o', 'ŕ' => 'r', 'ř' => 'r', 'š' => 's', 'ť' => 't',
        'ú' => 'u', 'ů' => 'u', 'ü' => 'u', 'ű' => 'u', 'ý' => 'y', 'ž' => 'z',
    ]);
}

/**
 * Pull a "Label: value" line out of a free-text form message.
 *
 * Most website contact forms post the whole submission as one blob in
 * `message` and send only name/e-mail/phone as real fields:
 *
 *     Meno: Peter Puhovich
 *     Firma: Pstudios
 *     Project Budget: 3500€-5000€
 *
 * Everything after the first colon is the value. With $contains the label only
 * has to *hold* the word, which is what catches "Project Budget" and
 * "Web Budget" as well as a bare "Budget". Returns '' when nothing matches.
 */
function ccrm_pipeline_labelled_value($message, array $labels, $contains = false) {
    foreach (preg_split('/\r\n|\r|\n/', (string)$message) as $line) {
        $line = trim(preg_replace('/^[\s\-\*•·]+/u', '', $line));
        $pos = mb_strpos($line, ':', 0, 'UTF-8');
        if ($pos === false || $pos === 0) {
            continue;
        }
        $label = ccrm_pipeline_fold(mb_substr($line, 0, $pos, 'UTF-8'));
        $value = trim(mb_substr($line, $pos + 1, null, 'UTF-8'));
        if ($value === '') {
            continue;
        }
        foreach ($labels as $candidate) {
            $candidate = ccrm_pipeline_fold($candidate);
            if ($contains ? mb_strpos($label, $candidate) !== false : $label === $candidate) {
                return $value;
            }
        }
    }
    return '';
}

/**
 * Read a money amount the way a web form actually sends one.
 *
 * A JSON number arrives as a number, but a form field arrives as whatever the
 * visitor picked or the form builder formatted: "4500", "4 500 EUR",
 * "3500€-5000€", "8000€+", "4.500,00", "1,234.56". floatval() alone turns
 * "4 500" into 4. So take the first amount in the string — the lower bound of a
 * range, which is the number the pipeline can count on — then decide which
 * separator is the decimal one: where both appear the last one wins, and a lone
 * separator followed by exactly three digits is a thousands group
 * ("4.500" = 4500, "4,50" = 4.5).
 */
function ccrm_pipeline_parse_money($raw) {
    if (is_int($raw) || is_float($raw)) {
        return (float)$raw;
    }
    if (!preg_match('/-?\d[\d\s.,]*/u', (string)$raw, $m)) {
        return 0.00;
    }
    $s = preg_replace('/\s+/u', '', $m[0]);
    $lastComma = strrpos($s, ',');
    $lastDot = strrpos($s, '.');
    if ($lastComma !== false && $lastDot !== false) {
        $decimal = $lastComma > $lastDot ? ',' : '.';
        $group = $decimal === ',' ? '.' : ',';
        $s = str_replace($group, '', $s);
        $s = str_replace($decimal, '.', $s);
    } elseif ($lastComma !== false || $lastDot !== false) {
        $sep = $lastComma !== false ? ',' : '.';
        $pos = $lastComma !== false ? $lastComma : $lastDot;
        $tail = substr($s, $pos + 1);
        if (strlen($tail) === 3 && ctype_digit($tail)) {
            $s = str_replace($sep, '', $s);   // thousands group
        } else {
            $s = str_replace($sep, '.', $s);  // decimal separator
        }
    }
    return (float)$s;
}

/**
 * The first non-empty string a submission sent under any of `$keys`, trimmed
 * and cut to `$maxLength` characters. Null when none of them carried one.
 */
function ccrm_pipeline_text($payload, array $keys, $maxLength) {
    foreach ($keys as $key) {
        if (!isset($payload[$key]) || !is_scalar($payload[$key])) {
            continue;
        }
        $value = trim((string)$payload[$key]);
        if ($value !== '') {
            return mb_substr($value, 0, $maxLength, 'UTF-8');
        }
    }
    return null;
}

/**
 * Read the list ids a submission names, from either the plural or the singular
 * field, in the order the form sent them and without repeats.
 *
 * A form whose interest question is a set of checkboxes has more than one answer
 * to send, so it posts `category_ids` — a JSON array, or the comma-separated
 * string a form builder produces when it flattens one into a single field. A
 * single-choice form posts `category_id`. Up to 1.9.25 only the singular was
 * read, so a visitor who ticked three interests was filed under one of them and
 * the other two were dropped on the floor — including the projects they would
 * have opened (see ccrm_auto_create_project_for_lead).
 *
 * Both fields are accepted together: the plural is the answer set, the singular
 * a form's primary choice, and a caller sending both means all of them.
 */
function ccrm_pipeline_list_ids($payload, $pluralKey, $singularKey) {
    $raw = [];
    foreach ([$pluralKey, $singularKey] as $key) {
        if (!isset($payload[$key])) {
            continue;
        }
        $value = $payload[$key];
        if (is_array($value)) {
            foreach ($value as $item) {
                $raw[] = $item;
            }
        } elseif (is_string($value)) {
            foreach (preg_split('/[\s,;|]+/', $value) as $item) {
                $raw[] = $item;
            }
        } else {
            $raw[] = $value;
        }
    }

    $ids = [];
    foreach ($raw as $item) {
        if (is_array($item) || is_object($item) || is_bool($item) || $item === null) {
            continue;
        }
        $id = intval(is_string($item) ? trim($item) : $item);
        if ($id > 0 && !in_array($id, $ids, true)) {
            $ids[] = $id;
        }
    }
    return $ids;
}

// Labels the message fallback understands, in EN / SK / HU.
const CCRM_PIPELINE_COMPANY_LABELS = ['company', 'company name', 'firma', 'nazov firmy', 'spolocnost', 'organizacia', 'organization', 'ceg', 'cegnev'];
const CCRM_PIPELINE_BUDGET_LABELS = ['budget', 'rozpocet', 'koltsegvetes'];

// 3. PUBLIC API: CREATE LEAD (POST /api/pipeline.php)
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    // Check API Key
    $providedKey = '';
    if (isset($_SERVER['HTTP_X_API_KEY'])) {
        $providedKey = trim($_SERVER['HTTP_X_API_KEY']);
    } else {
        $headers = function_exists('getallheaders') ? getallheaders() : [];
        if (isset($headers['X-API-KEY'])) {
            $providedKey = trim($headers['X-API-KEY']);
        } elseif (isset($headers['x-api-key'])) {
            $providedKey = trim($headers['x-api-key']);
        }
    }

    $actualKey = getStoredKey($apiKeyFile);

    if ($actualKey === '') {
        ccrm_pipeline_reject(503, 'no_api_key_configured', 'Lead intake is not configured yet. An administrator must generate the API key first.');
    }

    // Throttle per client address (VULN-15): wrong keys, and accepted submissions.
    // The ceilings are generous enough for a busy site whose own server posts the
    // form (every visitor then shares one address) but stop a flood.
    $pipelineIp = (string)($_SERVER['REMOTE_ADDR'] ?? '');
    $pipelineKeyOk = !empty($providedKey) && hash_equals((string)$actualKey, (string)$providedKey);
    if (!$pipelineKeyOk && ccrm_rate_limit_exceeded($pdo, 'pipeline_badkey', $pipelineIp, 20, 900)) {
        ccrm_pipeline_reject(429, 'rate_limited_bad_key', 'Too many failed attempts. Try again later.', [], ['Retry-After: 900']);
    }

    if (!$pipelineKeyOk) {
        ccrm_pipeline_reject(401, $providedKey === '' ? 'api_key_missing' : 'api_key_wrong', 'Unauthorized: Invalid or missing X-API-KEY header', [
            'key_len' => strlen($providedKey),
        ]);
    }

    if (ccrm_rate_limit_exceeded($pdo, 'pipeline_lead', $pipelineIp, 30, 60)) {
        ccrm_pipeline_reject(429, 'rate_limited', 'Too many requests. Slow down and retry shortly.', [], ['Retry-After: 60']);
    }

    $ctype = (string)($_SERVER['CONTENT_TYPE'] ?? '-');
    // Files arrive validated but not yet stored; they are moved into uploads/
    // only once the submission itself has passed every check (pipeline_attachments.php).
    $uploadFiles = [];
    $skippedAttachments = [];
    if (ccrm_pipeline_is_multipart($ctype)) {
        // PHP drops BOTH $_POST and $_FILES when the body exceeds post_max_size.
        if (!$_POST && !$_FILES && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) {
            ccrm_pipeline_reject(413, 'body_too_large', 'Request body is larger than the server accepts.', ['content_type' => $ctype]);
        }
        $payload = ccrm_pipeline_multipart_payload($_POST);
        if ($payload === null) {
            ccrm_pipeline_reject(400, 'malformed_json', 'Malformed JSON in the `payload` field', ['content_type' => $ctype]);
        }
        // The form fields keep the JSON body's 64 KB cap; the files have their own limits.
        if (strlen((string)json_encode($payload)) > 65536) {
            ccrm_pipeline_reject(413, 'body_too_large', 'Form fields too large (64 KB maximum).', ['content_type' => $ctype]);
        }
        // A refused file is skipped, never the submission: the lead matters more.
        $uploadCheck = ccrm_pipeline_validate_uploads(ccrm_pipeline_collect_uploads($_FILES));
        $uploadFiles = $uploadCheck['files'];
        $skippedAttachments = $uploadCheck['skipped'];
    } else {
        // Read payload (a lead form is a few KB; the cap stops oversized blobs being
        // stored in the lead's metadata)
        $input = file_get_contents('php://input', false, null, 0, 65537);
        if (!$input) {
            ccrm_pipeline_reject(400, 'empty_body', 'Empty request body', ['content_type' => $ctype]);
        }
        if (strlen($input) > 65536) {
            ccrm_pipeline_reject(413, 'body_too_large', 'Request body too large (64 KB maximum).', ['content_type' => $ctype]);
        }

        $payload = json_decode($input, true);
        if (json_last_error() !== JSON_ERROR_NONE) {
            ccrm_pipeline_reject(400, 'malformed_json', 'Malformed JSON payload', [
                'json_error' => json_last_error_msg(),
                'content_type' => $ctype,
                'body_len' => strlen($input),
            ]);
        }
    }

    // Required fields: company_name or contact_name
    $contactName = isset($payload['contact_name']) ? trim($payload['contact_name']) : '';
    $companyName = isset($payload['company_name']) ? trim($payload['company_name']) : '';

    // A form that posts its whole submission as one text blob still carries the
    // company and the budget — as labelled lines inside `message`, because that
    // is all the website side bothered to map. Read them back rather than lose
    // them; a real `company_name` / `value` field always wins over the blob.
    $formMessage = isset($payload['message']) ? trim((string)$payload['message']) : '';
    if ($companyName === '' && $formMessage !== '') {
        $companyName = trim(ccrm_pipeline_labelled_value($formMessage, CCRM_PIPELINE_COMPANY_LABELS));
    }

    if (empty($contactName) && empty($companyName)) {
        ccrm_pipeline_reject(400, 'missing_name', 'Missing required field: contact_name or company_name is required', [
            'payload_fields' => is_array($payload) ? array_keys($payload) : ['(not an object)'],
        ]);
    }

    // Idempotency: if the caller supplies a key (Idempotency-Key header or
    // idempotency_key/event_id field), the same submission is processed once.
    // Retries then return the original result instead of creating duplicate
    // leads / timeline events. Table is provisioned here, OUTSIDE any
    // transaction, since DDL implicitly commits in MySQL.
    $idempotencyKey = '';
    if (isset($_SERVER['HTTP_IDEMPOTENCY_KEY'])) {
        $idempotencyKey = trim($_SERVER['HTTP_IDEMPOTENCY_KEY']);
    } elseif (isset($payload['idempotency_key'])) {
        $idempotencyKey = trim((string)$payload['idempotency_key']);
    } elseif (isset($payload['event_id'])) {
        $idempotencyKey = trim((string)$payload['event_id']);
    }
    if ($idempotencyKey !== '') {
        try {
            $pdo->exec("CREATE TABLE IF NOT EXISTS `webhook_events` (
                `event_key` VARCHAR(191) NOT NULL PRIMARY KEY,
                `lead_id` VARCHAR(50) NULL,
                `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
            $seen = $pdo->prepare("SELECT `lead_id` FROM `webhook_events` WHERE `event_key` = ?");
            $seen->execute([$idempotencyKey]);
            $prior = $seen->fetch(PDO::FETCH_ASSOC);
            if ($prior) {
                echo json_encode(['status' => 'success', 'deduplicated' => true, 'lead_id' => $prior['lead_id']]);
                exit;
            }
        } catch (\Throwable $e) {
            // fail open — never drop a real lead because of a dedup-store error
            $idempotencyKey = '';
        }
    }

    // Fetch lists from database for matching
    $defaultLists = ccrm_default_lists(get_db_setting($pdo, 'SYSTEM_LANGUAGE', 'sk'));
    $leadStates = get_db_setting($pdo, 'LEAD_STATES', $defaultLists['leadStates']);
    $leadSources = get_db_setting($pdo, 'LEAD_SOURCES', $defaultLists['leadSources']);
    $leadCategories = get_db_setting($pdo, 'LEAD_CATEGORIES', $defaultLists['leadCategories']);

    // Determine status (first state)
    $status = 'new';
    if (!empty($leadStates)) {
        $status = $leadStates[0];
    }

    // `source_id` and `category_id` are the permanent ids the CRM shows beside
    // each entry in Settings, NOT positions in the lists above. A form written
    // against this endpoint outlives any number of reorderings in the CRM, so
    // resolving by position (which is what this did up to 1.9.19) meant that
    // dragging one category a row up quietly re-filed every submission that
    // named it. See ccrm_normalize_list_ids in api/schema.php.
    $leadSourceIds = get_db_setting($pdo, 'LEAD_SOURCE_IDS', []);
    $leadCategoryIds = get_db_setting($pdo, 'LEAD_CATEGORY_IDS', []);

    // Determine source. A lead has exactly one, so the first id that resolves
    // wins even when a form sends several.
    $source = 'website';
    foreach (ccrm_pipeline_list_ids($payload, 'source_ids', 'source_id') as $sourceId) {
        $matchedSource = ccrm_resolve_list_id($sourceId, $leadSources, $leadSourceIds);
        if ($matchedSource !== null) {
            $source = $matchedSource;
            break;
        }
    }

    // Determine categories — a lead can hold as many interests as the visitor
    // ticked, so every id that resolves is kept, in the order it was sent.
    $categories = [];
    foreach (ccrm_pipeline_list_ids($payload, 'category_ids', 'category_id') as $categoryId) {
        $matchedCategory = ccrm_resolve_list_id($categoryId, $leadCategories, $leadCategoryIds);
        if ($matchedCategory !== null && !in_array($matchedCategory, $categories, true)) {
            $categories[] = $matchedCategory;
        }
    }

    // Create the new lead ID
    $newLeadId = 'lead-' . uniqid();
    // `leads`.`name` is the client as the CRM lists it - the company for a
    // business, the person for a private client - and `contact_person` is the
    // human to talk to there. A submission carrying both used to be filed under
    // the person's name with the company dropped on the floor. The split below
    // is the one the app's own "new client" form makes (ClientsView).
    $name = $companyName !== '' ? $companyName : $contactName;
    $contactPerson = ($companyName !== '' && $contactName !== '') ? $contactName : null;
    // No city on the form means no city. It used to fall back to the country and
    // then to a hardcoded "Bratislava", so every form without a city field
    // produced leads claiming to be somewhere the client had never said.
    $city = isset($payload['city']) ? trim($payload['city']) : "";
    $clientType = $companyName !== '' ? "business" : "person";
    // The lead's worth - the client's budget for the job. `budget` is accepted
    // as an alias because that is what the field is usually labelled on the form,
    // and a "Budget:" line in the message is the last resort.
    $valueRaw = $payload['value'] ?? ($payload['budget'] ?? null);
    $value = $valueRaw !== null ? ccrm_pipeline_parse_money($valueRaw) : 0.00;
    if ($value <= 0 && $formMessage !== '') {
        $value = ccrm_pipeline_parse_money(
            ccrm_pipeline_labelled_value($formMessage, CCRM_PIPELINE_BUDGET_LABELS, true)
        );
    }
    // What the client is asking for. The message is the one free-text field a
    // contact form always has, and `interest_note` is where the app shows it on
    // the lead ("Client interest / problem to solve"); it still goes to the
    // timeline as well.
    $interestNote = $formMessage;
    // Whatever else the form asked (project type, area, deadline, ...) has no
    // lead field to land in, so it follows the message as "Label: value" lines.
    $extraLines = ccrm_pipeline_extra_lines($payload);
    $phone = isset($payload['phone']) ? trim($payload['phone']) : "";
    $email = isset($payload['email']) ? trim($payload['email']) : "";
    $country = isset($payload['country']) ? trim($payload['country']) : "Slovakia";
    // Where the visitor came from before the form: the channel the website
    // remembered on their first page view (facebook, instagram, google,
    // direct, ...) and a free-text detail (medium, campaign, referrer,
    // landing page). Not the same thing as `source_id`, which says which
    // form/site the lead came through. Free text on purpose: it is not a
    // list the operator maintains, so nothing is resolved or validated
    // beyond length and case. `origin` / `origin_detail` are accepted as
    // shorter spellings.
    $trafficOrigin = ccrm_pipeline_text($payload, ['traffic_origin', 'origin'], 50);
    $trafficOrigin = $trafficOrigin !== null ? mb_strtolower($trafficOrigin, 'UTF-8') : null;
    $trafficOriginDetail = $trafficOrigin !== null
        ? ccrm_pipeline_text($payload, ['traffic_origin_detail', 'origin_detail'], 255)
        : null;
    $created_at = date('Y-m-d H:i:s');
    
    // Check if there is an active lead (not closed) for this client
    $existingLead = null;
    $leadStageGroups = get_db_setting($pdo, 'LEAD_STAGE_GROUPS', [
        "new" => "new",
        "contacted" => "in_progress",
        "offer sent" => "in_progress",
        "accepted" => "closed",
        "rejected" => "closed"
    ]);

    // Matched on e-mail or phone only, never on the name (pipeline_match.php):
    // a submission without either always becomes a new lead.
    $potentialLeads = [];
    $matchKeys = ccrm_pipeline_match_keys($email, $phone);
    if ($matchKeys !== null) {
        $stmt = $pdo->prepare("SELECT * FROM `leads` WHERE (email = ? AND email != '') OR (phone = ? AND phone != '') ORDER BY `created_at` DESC");
        $stmt->execute([$matchKeys['email'], $matchKeys['phone']]);
        $potentialLeads = $stmt->fetchAll(PDO::FETCH_ASSOC);
    }

    // What this submission sent, for its timeline note (new lead or appended).
    $submissionNoteFields = [
        'source' => $source,
        'origin' => $trafficOrigin,
        'origin_detail' => $trafficOriginDetail,
        'name' => $name,
        'contact_person' => $contactPerson,
        'email' => $email,
        'phone' => $phone,
        'city' => $city,
        'categories' => $categories,
        'value' => $value,
        'message' => $formMessage,
        'extra_lines' => $extraLines,
    ];

    // The submission's timeline note, which also carries its attachments. The
    // files go to disk before the database transaction and are deleted again if
    // it fails, so a lead never lists a file that is not there.
    $teId = 'ev-' . uniqid();
    $attachments = [];
    $storedPaths = [];
    if ($uploadFiles) {
        $storeResult = ccrm_pipeline_store_uploads($uploadFiles, $teId, ccrm_uploads_dir());
        $attachments = $storeResult['attachments'];
        $storedPaths = $storeResult['stored'];
        $skippedAttachments = array_merge($skippedAttachments, $storeResult['skipped']);
    }
    $attachmentsJson = $attachments ? json_encode($attachments, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : null;
    if ($skippedAttachments) {
        error_log('[ccrm pipeline] skipped attachments: ' . ccrm_pipeline_skipped_note($skippedAttachments));
    }
    // The note says which files were sent but not kept, so nobody assumes the
    // client never sent them.
    $skippedNote = ccrm_pipeline_skipped_note($skippedAttachments);

    // Archived and closed leads never take the inquiry (see pipeline_match.php).
    $existingLead = ccrm_pipeline_pick_open_lead($potentialLeads, is_array($leadStageGroups) ? $leadStageGroups : []);

    if ($existingLead !== null) {
        $existingLeadId = $existingLead['id'];
        try {
            $pdo->beginTransaction();

            // 1. Update contact fields on the existing lead if they were empty
            $updateFields = [];
            $updateParams = [];
            if (empty($existingLead['email']) && !empty($email)) {
                $updateFields[] = "`email` = ?";
                $updateParams[] = $email;
            }
            if (empty($existingLead['phone']) && !empty($phone)) {
                $updateFields[] = "`phone` = ?";
                $updateParams[] = $phone;
            }
            if (empty($existingLead['city']) && !empty($city)) {
                $updateFields[] = "`city` = ?";
                $updateParams[] = $city;
            }
            if (empty($existingLead['contact_person']) && $contactPerson !== null) {
                $updateFields[] = "`contact_person` = ?";
                $updateParams[] = $contactPerson;
            }
            // A budget quoted on the follow-up submission is worth keeping when
            // nobody has put a number on the lead yet - same rule as the contact
            // fields above: fill what is empty, never overwrite what a person set.
            if ((float)($existingLead['value'] ?? 0) === 0.0 && $value > 0) {
                $updateFields[] = "`value` = ?";
                $updateParams[] = $value;
            }
            if (empty($existingLead['interest_note']) && $interestNote !== '') {
                $updateFields[] = "`interest_note` = ?";
                $updateParams[] = $interestNote;
            }
            // First touch wins: the lead keeps the channel that brought the
            // visitor the first time. A later inquiry's origin still goes to
            // the timeline note below, so nothing is lost.
            if (empty($existingLead['traffic_origin']) && $trafficOrigin !== null) {
                $updateFields[] = "`traffic_origin` = ?";
                $updateParams[] = $trafficOrigin;
                $updateFields[] = "`traffic_origin_detail` = ?";
                $updateParams[] = $trafficOriginDetail;
            }
            if (!empty($updateFields)) {
                $updateParams[] = $existingLeadId;
                $updStmt = $pdo->prepare("UPDATE `leads` SET " . implode(', ', $updateFields) . " WHERE `id` = ?");
                $updStmt->execute($updateParams);
                ccrm_bump_version($pdo, 'leads', $existingLeadId);
                if (empty($existingLead['contact_person']) && $contactPerson !== null) ccrm_set_contact_parts_from_person($pdo, (string)$existingLeadId);
            }

            // 2. Add categories if not already associated
            if (!empty($categories)) {
                $catStmt = $pdo->prepare("SELECT `category_name` FROM `lead_categories` WHERE `lead_id` = ?");
                $catStmt->execute([$existingLeadId]);
                $existingCats = $catStmt->fetchAll(PDO::FETCH_COLUMN);

                $insCat = $pdo->prepare("INSERT INTO `lead_categories` (`lead_id`, `category_name`) VALUES (?, ?)");
                foreach ($categories as $catName) {
                    if (!in_array($catName, $existingCats)) {
                        $insCat->execute([$existingLeadId, $catName]);
                    }
                }
            }

            // 3. Insert timeline event note representing the new form submission.
            // The existing lead's interest note is a person's text and is left
            // alone; the extra answers are kept on this timeline note only.
            $teContent = trim(ccrm_pipeline_submission_note($submissionNoteFields) . "\n\n" . $skippedNote);
            $insTe = $pdo->prepare("INSERT INTO `timeline_events` (`id`, `lead_id`, `type`, `timestamp`, `title`, `content`, `attachments_json`) VALUES (?, ?, 'note', ?, 'Form Inquiry (Existing Active Lead)', ?, ?)");
            $insTe->execute([
                $teId,
                $existingLeadId,
                date('Y-m-d H:i:s'),
                $teContent,
                $attachmentsJson
            ]);

            // A child-table write must also bump the parent's updated_at, or the sync
            // conflict guard (ccrm_write_would_clobber) never sees that anything changed
            // and a concurrent lead edit can silently delete this note.
            $pdo->prepare("UPDATE `leads` SET `updated_at` = CURRENT_TIMESTAMP(3) WHERE `id` = ?")->execute([$existingLeadId]);
            ccrm_bump_version($pdo, 'leads', $existingLeadId);

            $pdo->commit();
            ccrm_bump_data_version($pdo);

            if ($idempotencyKey !== '') {
                try {
                    $pdo->prepare("INSERT IGNORE INTO `webhook_events` (`event_key`, `lead_id`) VALUES (?, ?)")
                        ->execute([$idempotencyKey, $existingLeadId]);
                } catch (\Throwable $e) { /* best effort */ }
            }

            echo json_encode([
                'status' => 'success',
                'message' => 'Lead inquiry appended to existing active lead',
                'lead_id' => $existingLeadId,
                'data' => [
                    'name' => $existingLead['name'],
                    'status' => $existingLead['status'],
                    'source' => $existingLead['source'],
                    'appended_categories' => $categories,
                    'attachments' => $attachments,
                    'skipped_attachments' => $skippedAttachments
                ]
            ]);
        } catch (\Exception $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            ccrm_pipeline_remove_stored_paths($storedPaths);
            error_log('[ccrm pipeline] write failed: ' . $e->getMessage());
            http_response_code(500);
            echo json_encode(['status' => 'error', 'message' => 'Database write failed.']);
        }
        exit;
    }

    try {
        $pdo->beginTransaction();

        $newInterestNote = ccrm_pipeline_with_extras($interestNote, $extraLines);

        // Next project manager in the configured rotation (Settings → Users);
        // falls back to the primary user when auto-assignment is off. Never a
        // hardcoded demo name. Held in a variable because an auto-created
        // project below is put in the same person's hands.
        $leadOwner = ccrm_auto_assign_owner($pdo) ?: ccrm_default_owner($pdo);

        // 1. Insert into leads
        $insLead = $pdo->prepare("INSERT INTO `leads` (`id`, `name`, `city`, `client_type`, `status`, `source`, `traffic_origin`, `traffic_origin_detail`, `owner`, `value`, `rating`, `phone`, `email`, `contact_person`, `country`, `interest_note`, `created_at`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
        $insLead->execute([
            $newLeadId,
            $name,
            $city,
            $clientType,
            $status,
            $source,
            $trafficOrigin,
            $trafficOriginDetail,
            $leadOwner,
            $value,
            3,      // Default rating
            $phone,
            $email,
            $contactPerson,
            $country,
            $newInterestNote !== '' ? $newInterestNote : null,
            $created_at
        ]);
        ccrm_set_contact_parts_from_person($pdo, $newLeadId);

        // 2. Insert into lead_categories (rv-exempt: the lead above is new)
        if (!empty($categories)) {
            $insCat = $pdo->prepare("INSERT INTO `lead_categories` (`lead_id`, `category_name`) VALUES (?, ?)");
            foreach ($categories as $catName) {
                $insCat->execute([$newLeadId, $catName]);
            }
        }

        // 3. Insert timeline event
        // The same field-by-field note an appended inquiry gets: the lead's
        // phone and e-mail can be edited later, the note keeps what was sent.
        $teContent = trim(ccrm_pipeline_submission_note($submissionNoteFields) . "\n\n" . $skippedNote);
        $insTe = $pdo->prepare("INSERT INTO `timeline_events` (`id`, `lead_id`, `type`, `timestamp`, `title`, `content`, `attachments_json`) VALUES (?, ?, 'note', ?, 'Lead Created via Public API', ?, ?)");
        $insTe->execute([
            $teId,
            $newLeadId,
            date('Y-m-d H:i:s'),
            $teContent,
            $attachmentsJson
        ]);

        // 4. Pair the lead with its projects, when the operator asked for any
        //    (Projects → Settings → automatic project creation). A web-form
        //    lead is exactly the case the setting exists for, and the interests
        //    it ticked are what decide which types it gets.
        //
        // PROJECT-AUTO-CREATE-DISABLED (v1.9.29): automatic project creation is
        // switched off app-wide. To bring it back, restore the call below and
        // drop the empty list. The response keeps `project_id` / `project_ids`
        // (null / []) so integrations reading them do not break.
        // $autoProjects = ccrm_auto_create_project_for_lead($pdo, $newLeadId, $leadOwner, $categories);
        $autoProjects = [];

        $pdo->commit();
        ccrm_bump_data_version($pdo);

        if ($idempotencyKey !== '') {
            try {
                $pdo->prepare("INSERT IGNORE INTO `webhook_events` (`event_key`, `lead_id`) VALUES (?, ?)")
                    ->execute([$idempotencyKey, $newLeadId]);
            } catch (\Throwable $e) { /* best effort */ }
        }

        echo json_encode([
            'status' => 'success',
            'message' => 'Lead created successfully',
            'lead_id' => $newLeadId,
            'data' => [
                'name' => $name,
                'status' => $status,
                'source' => $source,
                'categories' => $categories,
                // The first project stays under the key integrations already
                // read; `project_ids` carries the rest, one per matched
                // interest category.
                'project_id' => $autoProjects[0]['id'] ?? null,
                'project_ids' => array_column($autoProjects, 'id'),
                'attachments' => $attachments,
                'skipped_attachments' => $skippedAttachments
            ]
        ]);
    } catch (\Exception $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        ccrm_pipeline_remove_stored_paths($storedPaths);
        error_log('[ccrm pipeline] write failed: ' . $e->getMessage());
        http_response_code(500);
        echo json_encode(['status' => 'error', 'message' => 'Database write failed.']);
    }
    exit;
}

http_response_code(405);
echo json_encode(['status' => 'error', 'message' => 'Method Not Allowed']);
exit;
