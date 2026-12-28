<?php
/**
 * Universal fuzzy search API for CCRM.
 * Fetches data and performs case-insensitive, diacritic-insensitive fuzzy matching in PHP.
 */

require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/agency_lib.php';

header('Content-Type: application/json');
ccrm_send_cors('GET, OPTIONS');

if (php_sapi_name() !== 'cli') {
    if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
        http_response_code(405);
        echo json_encode(['success' => false, 'message' => 'Method Not Allowed']);
        exit;
    }
    $sessionUser = ccrm_require_auth();
}

$query = trim($_GET['query'] ?? '');
if (mb_strlen($query) < 2) {
    echo json_encode([]);
    exit;
}

$configFile = dirname(__DIR__) . '/config.php';
require_once $configFile;

try {
    $pdo = get_db_connection();
} catch (\Exception $e) {
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Database connection failed.']);
    exit;
}

// Accent/diacritics removal helper for robust Slovak/Hungarian/Czech fuzzy matching
function remove_accents($str) {
    $unwanted_array = [
        'á'=>'a', 'ä'=>'a', 'č'=>'c', 'ď'=>'d', 'é'=>'e', 'ě'=>'e', 'í'=>'i', 'ĺ'=>'l', 'ľ'=>'l', 'ň'=>'n', 'ó'=>'o', 'ô'=>'o', 'ŕ'=>'r', 'š'=>'s', 'ť'=>'t', 'ú'=>'u', 'ů'=>'u', 'ý'=>'y', 'ž'=>'z',
        'Á'=>'A', 'Ä'=>'A', 'Č'=>'C', 'Ď'=>'D', 'É'=>'E', 'Ě'=>'E', 'Í'=>'I', 'Ĺ'=>'L', 'Ľ'=>'L', 'Ň'=>'N', 'Ó'=>'O', 'Ô'=>'O', 'Ŕ'=>'R', 'Š'=>'S', 'Ť'=>'T', 'Ú'=>'U', 'Ů'=>'U', 'Ý'=>'Y', 'Ž'=>'Z',
        'ö'=>'o', 'ü'=>'u', 'ő'=>'o', 'ű'=>'u', 'Ö'=>'O', 'Ü'=>'U', 'Ő'=>'O', 'Ű'=>'U'
    ];
    return strtr($str, $unwanted_array);
}

// Fuzzy scoring helper
function get_fuzzy_score($query, $target) {
    $q = mb_strtolower(remove_accents($query));
    $t = mb_strtolower(remove_accents($target));
    
    if (empty($q) || empty($t)) return 0;
    
    // 1. Exact match
    if ($q === $t) return 1000;
    
    // 2. Substring exact match (reward earlier starts)
    $pos = mb_strpos($t, $q);
    if ($pos !== false) {
        return 800 - $pos;
    }

    // 2b. The same, ignoring spaces and punctuation ("martin-stefkovic" finds "Martin Štefkovič"),
    // like every search box in the app (src/utils/searchText.ts).
    $qc = preg_replace('/[^\p{L}\p{N}]+/u', '', $q);
    $tc = preg_replace('/[^\p{L}\p{N}]+/u', '', $t);
    if ($qc !== '' && $tc !== '') {
        $posC = mb_strpos($tc, $qc);
        if ($posC !== false) {
            return 790 - $posC;
        }
    }

    // 3. Token-based word search
    $qWords = preg_split('/\s+/', $q, -1, PREG_SPLIT_NO_EMPTY);
    $matchedWords = 0;
    foreach ($qWords as $word) {
        if (mb_strpos($t, $word) !== false) {
            $matchedWords++;
        }
    }
    if ($matchedWords > 0) {
        return 400 * ($matchedWords / count($qWords));
    }
    
    // 4. Character-by-character fuzzy matcher (sequence search)
    $qChars = preg_split('//u', $q, -1, PREG_SPLIT_NO_EMPTY);
    $tChars = preg_split('//u', $t, -1, PREG_SPLIT_NO_EMPTY);
    
    $tIdx = 0;
    $matches = 0;
    $consecutive = 0;
    $seqScore = 0;
    
    foreach ($qChars as $char) {
        $found = false;
        while ($tIdx < count($tChars)) {
            if ($tChars[$tIdx] === $char) {
                $matches++;
                $seqScore += 20 + ($consecutive * 10);
                $consecutive++;
                $tIdx++;
                $found = true;
                break;
            } else {
                $consecutive = 0;
            }
            $tIdx++;
        }
        if (!$found) break;
    }
    
    if ($matches === count($qChars)) {
        return $seqScore;
    }
    
    // 5. Typo tolerance (Jaro-Winkler/similar_text similarity)
    similar_text($q, $t, $percent);
    if ($percent > 45) {
        return $percent * 2;
    }
    
    return 0;
}

function get_excerpt($text, $query, $maxLen = 80) {
    if (empty($text)) return '';
    $text = str_replace(["\r", "\n", "\t"], " ", strip_tags($text));
    $text = preg_replace('/\s+/', ' ', $text);
    
    $pos = mb_stripos(remove_accents($text), remove_accents($query));
    if ($pos === false) {
        return mb_substr($text, 0, $maxLen) . (mb_strlen($text) > $maxLen ? '...' : '');
    }
    $start = max(0, $pos - 25);
    $len = mb_strlen($query) + 50;
    $excerpt = mb_substr($text, $start, $len);
    if ($start > 0) $excerpt = '...' . $excerpt;
    if ($start + $len < mb_strlen($text)) $excerpt = $excerpt . '...';
    return trim($excerpt);
}

// Build a SQL LIKE pre-filter across columns using both raw and accent-stripped tokens
// so MySQL narrows large tables before PHP fuzzy scoring runs.
function ccrm_search_like_filter(array $columns, string $query): array {
    $escapeLike = static function (string $s): string {
        return str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $s);
    };
    $terms = [];
    $raw = trim($query);
    if ($raw !== '') {
        $terms[] = $raw;
        $ascii = remove_accents($raw);
        if (mb_strtolower($ascii) !== mb_strtolower($raw)) {
            $terms[] = $ascii;
        }
        $words = preg_split('/\s+/u', $raw, -1, PREG_SPLIT_NO_EMPTY) ?: [];
        foreach ($words as $w) {
            if (mb_strlen($w) >= 2) {
                $terms[] = $w;
                $wa = remove_accents($w);
                if (mb_strtolower($wa) !== mb_strtolower($w)) {
                    $terms[] = $wa;
                }
            }
        }
    }
    $terms = array_values(array_unique($terms));
    $terms = array_slice($terms, 0, 6);
    if (!$terms || !$columns) {
        return ['', []];
    }
    $orParts = [];
    $params = [];
    foreach ($terms as $term) {
        $pattern = '%' . $escapeLike($term) . '%';
        $colParts = [];
        foreach ($columns as $col) {
            $colParts[] = "{$col} LIKE ? ESCAPE '\\\\'";
            $params[] = $pattern;
        }
        $orParts[] = '(' . implode(' OR ', $colParts) . ')';
    }
    return ['(' . implode(' OR ', $orParts) . ')', $params];
}

// Each source is searched only when the caller may read that module (the command-line
// run has no user and searches everything), and a lead or client only if it is one the
// caller would be sent.
$scope = isset($sessionUser) ? ccrm_read_scope($pdo, $sessionUser) : null;
$allow = function (string $key) use ($scope): bool {
    return $scope === null || ccrm_can($scope, $key);
};

$candidates = [];
// Sources that failed this request. Search stays best-effort across the four
// sources, but a failure is now recorded rather than swallowed silently.
$searchErrors = [];

// 1. LEADS & CLIENTS
if ($allow('leads') || $allow('clients')) try {
    [$likeSql, $likeParams] = ccrm_search_like_filter(['`name`', '`city`', '`email`', '`contact_person`', '`phone`'], $query);
    $leadSql = "SELECT `id`, `name`, `status`, `city`, `client_type`, `value`, `email`, `phone`, `contact_person`, `ai_summary`, `adjustment` FROM `leads` WHERE `archived` = 0"
        . ($likeSql !== '' ? " AND {$likeSql}" : '')
        . " LIMIT 200";
    $stmt = $pdo->prepare($leadSql);
    $stmt->execute($likeParams);
    while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
        if ($scope !== null && !ccrm_lead_row_visible($row, $scope)) {
            continue;
        }
        $isClient = $row['status'] === 'accepted';
        $type = $isClient ? 'client' : 'lead';
        
        // Calculate max score from multiple fields
        $fieldsToMatch = [
            $row['name'],
            $row['city'] ?? '',
            $row['email'] ?? '',
            $row['contact_person'] ?? '',
            $row['phone'] ?? ''
        ];
        
        $maxScore = 0;
        foreach ($fieldsToMatch as $f) {
            $score = get_fuzzy_score($query, $f);
            if ($score > $maxScore) {
                $maxScore = $score;
            }
        }
        
        if ($maxScore >= 15) {
            $subtitle = ($row['city'] ? $row['city'] : '') . 
                        ($row['client_type'] ? ' (' . ucfirst($row['client_type']) . ')' : '') . 
                        ($row['value'] > 0 ? ' | €' . number_format($row['value'], 2) : '');
            
            $excerptText = "Status: " . ucfirst($row['status']) . 
                          ($row['email'] ? " | Email: " . $row['email'] : "") . 
                          ($row['ai_summary'] ? " | " . $row['ai_summary'] : "");
            
            $candidates[] = [
                'score' => $maxScore,
                'item' => [
                    'id' => $row['id'],
                    'type' => $type,
                    'title' => $row['name'],
                    'subtitle' => trim($subtitle, ' | '),
                    'excerpt' => get_excerpt($excerptText, $query),
                    'url' => $isClient ? '#client-' . rawurlencode($row['name']) : '#lead-' . $row['id']
                ]
            ];
        }
    }
} catch (\Exception $e) {
    // One source failing must not blank the whole search, but it must not be
    // invisible either: an empty catch here meant a broken table silently
    // returned "no results" and nobody could tell search from an outage.
    $searchErrors[] = $e->getMessage();
    error_log('[ccrm universal_search] source failed: ' . $e->getMessage());
}

// 2. EMAILS
if ($allow('email')) try {
    [$likeSql, $likeParams] = ccrm_search_like_filter(['te.`title`', 'te.`content`', 'l.`name`'], $query);
    $emailSql = "
        SELECT te.`id`, te.`lead_id`, te.`title`, te.`content`, te.`timestamp`, l.`name` as `lead_name`, l.`adjustment` as `lead_adjustment`
        FROM `timeline_events` te
        LEFT JOIN `leads` l ON te.`lead_id` = l.`id`
        WHERE te.`type` = 'email' AND (l.`id` IS NULL OR l.`archived` = 0)"
        . ($likeSql !== '' ? " AND {$likeSql}" : '')
        . " ORDER BY te.`timestamp` DESC LIMIT 200";
    $stmt = $pdo->prepare($emailSql);
    $stmt->execute($likeParams);
    while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
        // A mail on a lead or client the caller may not open stays out of their results.
        if ($scope !== null && $row['lead_name'] !== null
            && !ccrm_lead_row_visible(['id' => $row['lead_id'], 'adjustment' => $row['lead_adjustment']], $scope)) {
            continue;
        }
        $fieldsToMatch = [
            $row['title'],
            $row['content'] ?? '',
            $row['lead_name'] ?? ''
        ];
        
        $maxScore = 0;
        foreach ($fieldsToMatch as $f) {
            $score = get_fuzzy_score($query, $f);
            if ($score > $maxScore) {
                $maxScore = $score;
            }
        }
        
        if ($maxScore >= 15) {
            $dateStr = date('Y-m-d H:i', strtotime($row['timestamp']));
            $candidates[] = [
                'score' => $maxScore,
                'item' => [
                    'id' => $row['id'],
                    'type' => 'email',
                    'title' => $row['title'],
                    'subtitle' => "Email to/from: " . ($row['lead_name'] ?: 'Unknown') . " (" . $dateStr . ")",
                    'excerpt' => get_excerpt($row['content'], $query),
                    'url' => '#lead-' . $row['lead_id']
                ]
            ];
        }
    }
} catch (\Exception $e) {
    // One source failing must not blank the whole search, but it must not be
    // invisible either: an empty catch here meant a broken table silently
    // returned "no results" and nobody could tell search from an outage.
    $searchErrors[] = $e->getMessage();
    error_log('[ccrm universal_search] source failed: ' . $e->getMessage());
}

// 3. MEETINGS
function get_meeting_notes_plain_text($notes) {
    if (empty($notes)) return '';
    $notes = trim($notes);
    if (strpos($notes, '[') === 0) {
        $blocks = json_decode($notes, true);
        if (is_array($blocks)) {
            $plainText = '';
            foreach ($blocks as $b) {
                if (isset($b['content'])) {
                    $plainText .= $b['content'] . ' ';
                }
            }
            return trim($plainText);
        }
    }
    return $notes;
}

if ($allow('meetings')) try {
    [$likeSql, $likeParams] = ccrm_search_like_filter(['`title`', '`notes`', '`lead_name`', '`ai_summary_json`'], $query);
    $meetSql = "
        SELECT `id`, `title`, `date`, `notes`, `lead_name`, `ai_summary_json`
        FROM `meeting_notes`
        WHERE (`archived` = 0 OR `archived` IS NULL)"
        . ($likeSql !== '' ? " AND {$likeSql}" : '')
        . " ORDER BY `date` DESC LIMIT 200";
    $stmt = $pdo->prepare($meetSql);
    $stmt->execute($likeParams);
    while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
        $aiSummaryText = '';
        if (!empty($row['ai_summary_json'])) {
            $sumObj = json_decode($row['ai_summary_json'], true);
            $aiSummaryText = $sumObj['summary'] ?? '';
        }
        
        $plainNotes = get_meeting_notes_plain_text($row['notes'] ?? '');
        
        $fieldsToMatch = [
            $row['title'],
            $plainNotes,
            $row['lead_name'] ?? '',
            $aiSummaryText
        ];
        
        $maxScore = 0;
        foreach ($fieldsToMatch as $f) {
            $score = get_fuzzy_score($query, $f);
            if ($score > $maxScore) {
                $maxScore = $score;
            }
        }
        
        if ($maxScore >= 15) {
            $searchText = $plainNotes . " " . $aiSummaryText;
            $candidates[] = [
                'score' => $maxScore,
                'item' => [
                    'id' => $row['id'],
                    'type' => 'meeting',
                    'title' => $row['title'],
                    'subtitle' => "Meeting regarding: " . ($row['lead_name'] ?: 'General') . " (" . $row['date'] . ")",
                    'excerpt' => get_excerpt($searchText, $query),
                    'url' => '#meetings/' . $row['id']
                ]
            ];
        }
    }
} catch (\Exception $e) {
    // One source failing must not blank the whole search, but it must not be
    // invisible either: an empty catch here meant a broken table silently
    // returned "no results" and nobody could tell search from an outage.
    $searchErrors[] = $e->getMessage();
    error_log('[ccrm universal_search] source failed: ' . $e->getMessage());
}

// 4. UNIFIED ENTRIES
if ($allow('unified_entries')) try {
    $registriesStmt = $pdo->query("SELECT `id`, `name`, `entry_name`, `folder_name` FROM `unified_entries` WHERE `archived` = 0");
    $registries = $registriesStmt->fetchAll(PDO::FETCH_ASSOC);
    
    foreach ($registries as $reg) {
        $safeId = preg_replace('/[^a-z0-9_]/', '', strtolower($reg['id']));
        $tableName = "ue_" . $safeId;
        
        $chkTable = $pdo->query("SHOW TABLES LIKE '{$tableName}'")->rowCount() > 0;
        if ($chkTable) {
            [$likeSql, $likeParams] = ccrm_search_like_filter(['ue.`title`', 'ue.`file_name`', 'l.`name`'], $query);
            $ueSql = "
                SELECT ue.`id`, ue.`title`, ue.`is_folder`, ue.`file_name`, l.`name` as `client_name`
                FROM `{$tableName}` ue
                LEFT JOIN `leads` l ON ue.`client_id` = l.`id`"
                . ($likeSql !== '' ? " WHERE {$likeSql}" : '')
                . " LIMIT 200";
            $stmt = $pdo->prepare($ueSql);
            $stmt->execute($likeParams);
            while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
                $fieldsToMatch = [
                    $row['title'] ?? '',
                    $row['file_name'] ?? '',
                    $row['client_name'] ?? ''
                ];
                
                $maxScore = 0;
                foreach ($fieldsToMatch as $f) {
                    $score = get_fuzzy_score($query, $f);
                    if ($score > $maxScore) {
                        $maxScore = $score;
                    }
                }
                
                if ($maxScore >= 15) {
                    $isFolder = (int)$row['is_folder'] === 1;
                    $typeLabel = $isFolder ? ($reg['folder_name'] ?: 'Folder') : ($reg['entry_name'] ?: 'Entry');
                    
                    $subtitle = "Registry: " . $reg['name'] . " (" . $typeLabel . ")" . 
                                ($row['client_name'] ? " | Client: " . $row['client_name'] : "");
                                
                    $excerptText = $row['file_name'] ? "Attachment: " . $row['file_name'] : "Registry Entry details";
                    $pathSegment = $isFolder ? 'folder-' . $row['id'] : 'entry-' . $row['id'];
                    
                    $candidates[] = [
                        'score' => $maxScore,
                        'item' => [
                            'id' => $reg['id'] . '-' . $row['id'],
                            'type' => 'unified_entry',
                            'title' => $row['title'] ?: 'Untitled',
                            'subtitle' => $subtitle,
                            'excerpt' => get_excerpt($excerptText, $query),
                            'url' => '#ue_' . $reg['id'] . '/' . $pathSegment
                        ]
                    ];
                }
            }
        }
    }
} catch (\Exception $e) {
    // One source failing must not blank the whole search, but it must not be
    // invisible either: an empty catch here meant a broken table silently
    // returned "no results" and nobody could tell search from an outage.
    $searchErrors[] = $e->getMessage();
    error_log('[ccrm universal_search] source failed: ' . $e->getMessage());
}

// 5. WAREHOUSE PRODUCTS & INVENTORY
if ($allow('warehouse')) try {
    [$likeSql, $likeParams] = ccrm_search_like_filter([
        'wi.`name`', 'wi.`sku`', 'wi.`barcode`', 'wi.`category`',
        'wi.`default_location`', 'wi.`description`', 'wi.`alt_codes_json`', 'wi.`external_id`'
    ], $query);
    $whSql = "
        SELECT wi.`id`, wi.`name`, wi.`sku`, wi.`barcode`, wi.`category`, wi.`unit`, wi.`default_sell_price`, wi.`default_location`, wi.`description`,
               wi.`alt_codes_json`, wi.`external_id`
        FROM `warehouse_items` wi"
        . ($likeSql !== '' ? " WHERE {$likeSql}" : '')
        . " LIMIT 200";
    $stmt = $pdo->prepare($whSql);
    $stmt->execute($likeParams);
    while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
        $rawCat = $row['category'] ?? '';
        $cats = [];
        if (!empty($rawCat)) {
            if (strpos($rawCat, '[') === 0) {
                $cats = json_decode($rawCat, true) ?: [];
            } else {
                $cats = array_map('trim', explode(',', $rawCat));
            }
        }
        $catStr = !empty($cats) ? implode(", ", $cats) : $rawCat;

        $fieldsToMatch = [
            $row['name'] ?? '',
            $row['sku'] ?? '',
            $row['barcode'] ?? '',
            $catStr,
            $row['default_location'] ?? '',
            $row['description'] ?? '',
            // codes beside the SKU (supplier / manufacturer) and the id in the outside system
            $row['external_id'] ?? '',
        ];
        $altCodes = !empty($row['alt_codes_json']) ? json_decode($row['alt_codes_json'], true) : [];
        if (is_array($altCodes)) {
            foreach ($altCodes as $altCode) {
                $fieldsToMatch[] = (string)$altCode;
            }
        }
        
        $maxScore = 0;
        foreach ($fieldsToMatch as $f) {
            $score = get_fuzzy_score($query, $f);
            if ($score > $maxScore) {
                $maxScore = $score;
            }
        }
        
        if ($maxScore >= 15) {
            $excerptText = ($row['description'] ? $row['description'] : "Product: " . $row['name']) . 
                          ($row['default_location'] ? " | Location: " . $row['default_location'] : "");

            // Defer warehouse_stock lookup until after slicing the top 15 results.
            $candidates[] = [
                'score' => $maxScore,
                'productMeta' => [
                    'itemId' => (string)$row['id'],
                    'sku' => (string)($row['sku'] ?? ''),
                    'catStr' => (string)$catStr,
                    'unit' => (string)($row['unit'] ?: 'ks'),
                    'price' => (float)($row['default_sell_price'] ?? 0),
                ],
                'item' => [
                    'id' => 'product-' . $row['id'],
                    'type' => 'product',
                    'title' => $row['name'],
                    'subtitle' => '',
                    'excerpt' => get_excerpt($excerptText, $query),
                    'url' => '#warehouse/' . $row['id']
                ]
            ];
        }
    }
} catch (\Exception $e) {
    $searchErrors[] = $e->getMessage();
    error_log('[ccrm universal_search] product source failed: ' . $e->getMessage());
}

// 5. SEARCH AGENCY WORKERS & CANDIDATES
try {
    if ($allow('agency') && ccrm_agency_is_module_enabled($pdo)) {
        $hasAgencyTbl = $pdo->query("SHOW TABLES LIKE 'agency_workers'")->rowCount() > 0;
        if ($hasAgencyTbl) {
            $canPersonal = $allow('agency.personal');
            $agCols = ['`full_name`', '`worker_code`', '`preferred_name`', '`email`', '`phone`', '`skills_json`', '`notes`'];
            if ($canPersonal) {
                $agCols[] = '`nationality`';
                $agCols[] = '`profile_json`';
            }
            [$likeSql, $likeParams] = ccrm_search_like_filter($agCols, $query);
            $selectCols = $canPersonal
                ? "id, worker_code, full_name, preferred_name, email, phone, worker_status, nationality, profile_json, skills_json, notes"
                : "id, worker_code, full_name, preferred_name, email, phone, worker_status, skills_json, notes";
            $agSql = "SELECT {$selectCols} FROM agency_workers WHERE worker_status != 'archived'"
                . ($likeSql !== '' ? " AND {$likeSql}" : '')
                . " LIMIT 200";
            $stmt = $pdo->prepare($agSql);
            $stmt->execute($likeParams);
            while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
                $scoreName = get_fuzzy_score($query, $row['full_name'] ?? '') * 1.4;
                $scoreCode = get_fuzzy_score($query, $row['worker_code'] ?? '') * 1.3;
                $scorePref = get_fuzzy_score($query, $row['preferred_name'] ?? '') * 1.2;
                $scoreEmail = get_fuzzy_score($query, $row['email'] ?? '') * 1.1;
                $scorePhone = get_fuzzy_score($query, $row['phone'] ?? '');
                $scoreSkills = get_fuzzy_score($query, $row['skills_json'] ?? '') * 0.8;
                $scoreNotes = get_fuzzy_score($query, $row['notes'] ?? '') * 0.6;
                $scoreNat = 0;
                $scorePassport = 0;
                if ($canPersonal) {
                    $scoreNat = get_fuzzy_score($query, $row['nationality'] ?? '') * 0.8;
                    $prof = json_decode((string)($row['profile_json'] ?? '{}'), true);
                    $passportNum = is_array($prof) ? (string)($prof['passport']['number'] ?? '') : '';
                    if ($passportNum !== '') {
                        $scorePassport = get_fuzzy_score($query, $passportNum) * 1.3;
                    }
                }
                $maxScore = max($scoreName, $scoreCode, $scorePref, $scoreEmail, $scorePhone, $scoreSkills, $scoreNotes, $scoreNat, $scorePassport);
                if ($maxScore > 0) {
                    $excerptSrc = trim(($row['email'] ? $row['email'] . ' ' : '') . ($row['phone'] ? $row['phone'] . ' ' : '') . ($row['notes'] ?? ''));
                    if ($excerptSrc === '') {
                        $excerptSrc = $row['worker_code'] ?: $row['worker_status'];
                    }
                    $subtitleParts = [];
                    if (!empty($row['worker_code'])) $subtitleParts[] = $row['worker_code'];
                    if (!empty($row['worker_status'])) $subtitleParts[] = ucfirst((string)$row['worker_status']);
                    $candidates[] = [
                        'score' => $maxScore,
                        'item' => [
                            'id' => 'agency-worker-' . $row['id'],
                            'type' => 'agency_worker',
                            'title' => $row['full_name'],
                            'subtitle' => implode(' • ', $subtitleParts),
                            'excerpt' => get_excerpt($excerptSrc, $query),
                            'url' => '#agency/worker/' . rawurlencode((string)$row['id']),
                        ],
                    ];
                }
            }
        }
    }
} catch (\Exception $e) {
    $searchErrors[] = $e->getMessage();
    error_log('[ccrm universal_search] agency source failed: ' . $e->getMessage());
}

// Sort candidates by score descending
usort($candidates, function($a, $b) {
    return $b['score'] <=> $a['score'];
});

// Limit output to top 15 results
$topCandidates = array_slice($candidates, 0, 15);

// Batch warehouse_stock lookup only for the product hits that survived top-15 slicing.
$topProductIds = [];
foreach ($topCandidates as $c) {
    if (!empty($c['productMeta']['itemId'])) {
        $topProductIds[$c['productMeta']['itemId']] = true;
    }
}
$stockByItemId = [];
if ($topProductIds) {
    try {
        $idList = array_keys($topProductIds);
        $ph = implode(',', array_fill(0, count($idList), '?'));
        $stQuery = $pdo->prepare("SELECT `item_id`, SUM(`quantity`) as `total_qty` FROM `warehouse_stock` WHERE `item_id` IN ({$ph}) GROUP BY `item_id`");
        $stQuery->execute($idList);
        foreach ($stQuery->fetchAll(PDO::FETCH_ASSOC) as $sr) {
            $stockByItemId[(string)$sr['item_id']] = (float)$sr['total_qty'];
        }
    } catch (\Exception $e) {}
}

$finalResults = [];
foreach ($topCandidates as $c) {
    $item = $c['item'];
    if (!empty($c['productMeta'])) {
        $pm = $c['productMeta'];
        $onHand = $stockByItemId[$pm['itemId']] ?? 0;
        $item['subtitle'] = "Warehouse Product" .
            ($pm['sku'] !== '' ? " | SKU: " . $pm['sku'] : "") .
            ($pm['catStr'] !== '' ? " | " . $pm['catStr'] : "") .
            " | Stock: " . $onHand . " " . $pm['unit'] .
            " | €" . number_format($pm['price'], 2);
    }
    $finalResults[] = $item;
}

// The response body stays a bare array (the client indexes it directly), so a
// partial result is flagged out-of-band rather than by changing the shape.
if (!empty($searchErrors)) {
    header('X-CCRM-Search-Partial: ' . count($searchErrors));
}

echo json_encode($finalResults);
