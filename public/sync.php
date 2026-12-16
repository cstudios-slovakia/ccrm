<?php
/**
 * Live state sync endpoint.
 *
 * GET  — read of CRM state used to bootstrap the SPA. Requires an authenticated
 *        session (the only exception is DEMO_MODE, which returns just the user
 *        list for the demo login picker). It NEVER returns password material
 *        (see "Fetch Users" below).
 * POST — mutating sync; requires an authenticated session (see api/login.php).
 *
 * Schema/migrations come from the shared api/schema.php (single source of truth).
 */
require_once __DIR__ . '/api/brand.php';
require_once __DIR__ . '/api/auth.php';
require_once __DIR__ . '/api/schema.php';
require_once __DIR__ . '/api/warehouse_item_fields.php';
require_once __DIR__ . '/api/task_reminders.php';
require_once __DIR__ . '/api/recurring_tasks.php';
require_once __DIR__ . '/api/read_scope.php';
require_once __DIR__ . '/api/notifications_lib.php';
require_once __DIR__ . '/api/offer_document.php';
require_once __DIR__ . '/api/sync_child_bumps.php';
require_once __DIR__ . '/api/deleted_records.php';
require_once __DIR__ . '/api/sync_write_guards.php';
require_once __DIR__ . '/api/record_delete_lib.php'; require_once __DIR__ . '/api/task_people.php'; // people on a task by users.id
require_once __DIR__ . '/api/lead_save_guards.php';
require_once __DIR__ . '/api/lead_quiet_lib.php';
require_once __DIR__ . '/api/project_scope.php';
require_once __DIR__ . '/api/github_pushes.php';
require_once __DIR__ . '/api/clickup_lib.php';
// ccrm_employee_file_key() / ccrm_employee_private_gc(). schema.php loads this file only when
// a migration actually runs, which the schema fingerprint skips on almost every request.
require_once __DIR__ . '/api/employee_files.php';

header('Content-Type: application/json');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
ccrm_send_cors('GET, POST, OPTIONS');

$configFile = __DIR__ . '/config.php';

// 1. Check if installation config exists
if (!file_exists($configFile) || @filesize($configFile) < 100) {
    echo json_encode([
        'installed' => false,
        'message' => (KOPERNIQ_PRODUCT_NAME . ' is not installed yet.')
    ]);
    exit;
}

require_once $configFile;
// Loaded after config.php so a per-install override of the licence endpoint or
// public key (define()d there) wins over the compiled-in defaults.
require_once __DIR__ . '/api/license_client.php';

try {
    $pdo = get_db_connection();
} catch (\Exception $e) {
    error_log('[ccrm sync] DB connection failed: ' . $e->getMessage());
    echo json_encode([
        'installed' => false,
        'message' => 'Database connection failed.'
    ]);
    exit;
}

// 2. Ensure schema is present and migrated (idempotent, single source of truth).
try {
    ccrm_apply_schema($pdo);
} catch (\Exception $e) {
    error_log('[ccrm sync] Schema migration failed: ' . $e->getMessage());
    echo json_encode([
        'installed' => false,
        'message' => 'Automated schema migration failed.'
    ]);
    exit;
}

// Helper to query and fetch all system settings
function fetch_system_settings($pdo) {
    $stmt = $pdo->query("SELECT `key`, `value` FROM `system_settings`");
    $settings = [];
    while ($row = $stmt->fetch()) {
        $settings[$row['key']] = $row['value'];
    }
    return $settings;
}

/**
 * Normalize the finance trend anchors (system_settings.FINANCIAL_TREND).
 *
 * Shape: { weeklyBankBalances: { "2026-08-17": 123456.0, ... },
 *          currentBankBalance: 48500.0 | null }
 *
 * Keys that are not a bare `Y-m-d` and values that are not finite numbers are
 * dropped rather than stored: the client builds the whole projection curve by
 * running cash flow forward from these anchors, so one NaN would blank every
 * week after it. `currentBankBalance` stays null when nothing was ever set —
 * which is NOT the same as an operator deliberately anchoring the account at 0.
 *
 * Accepts the raw JSON string from the settings table or an already-decoded
 * array, so both the GET and POST paths can use it.
 */
function ccrm_normalize_financial_trend($raw) {
    $data = is_string($raw) ? json_decode($raw, true) : $raw;
    $balances = [];
    $current = null;

    if (is_array($data)) {
        $inbound = $data['weeklyBankBalances'] ?? null;
        if (is_array($inbound)) {
            foreach ($inbound as $week => $amount) {
                if (!is_string($week) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $week)) continue;
                if (!is_numeric($amount)) continue;
                $value = (float) $amount;
                if (!is_finite($value)) continue;
                $balances[$week] = $value;
            }
        }
        if (array_key_exists('currentBankBalance', $data) && is_numeric($data['currentBankBalance'])) {
            $value = (float) $data['currentBankBalance'];
            if (is_finite($value)) $current = $value;
        }
    }

    ksort($balances);
    return [
        // Empty has to travel as {} for the same reason leadStateSla does: an
        // empty PHP array encodes as [], which the client would read as a list.
        'weeklyBankBalances' => $balances ?: (object) [],
        'currentBankBalance' => $current,
    ];
}

// Compute a cheap content-derived version of the whole dataset. CHECKSUM TABLE
// ... EXTENDED live-scans each table's rows (~8ms total here) and changes only
// when real content changes — inserts, updates and deletes across every column.
// This lets the SPA's `?probe=1` poll detect "nothing changed" without building
// the multi-MB snapshot, and it is immune to no-op re-saves (a sync POST that
// writes identical rows leaves the checksum untouched).
/**
 * The proj_data_/proj_timeline_ column that holds one custom attribute: its id
 * lower-cased and stripped to [a-z0-9_], behind an `attr_` prefix. This is the
 * one place the rule lives. The writers and the readers of those tables must
 * agree on it exactly, or a value saved under one name is read back under
 * another and looks lost after a reload — see ccrm_attr_id_for_column().
 */
function ccrm_attr_column(string $attrId): string {
    return 'attr_' . preg_replace('/[^a-z0-9_]/', '', strtolower($attrId));
}

/**
 * Creates the dynamic tables of one project type — proj_data_<id>,
 * proj_timeline_<id>, proj_gantt_<id> — and adds a column for every attribute
 * the type defines. Idempotent.
 *
 * It never drops a column. Removing an attribute (or a file slot, or a
 * timeline attribute) from the type used to DROP its column, which erased that
 * field in every project of the type, past ones included. The column now
 * stays: the attribute is no longer shown because the type no longer defines
 * it, and adding it back under the same id brings its stored values back.
 *
 * Runs DDL, which MySQL commits implicitly: call it outside a transaction.
 */
function ccrm_ensure_project_type_tables(PDO $pdo, $ragPdo, array $pt): void {
    $safeId = preg_replace('/[^a-z0-9_]/', '', strtolower($pt['id']));
    $dataTable = "proj_data_" . $safeId;
    $timelineTable = "proj_timeline_" . $safeId;
    $ganttTable = "proj_gantt_" . $safeId;

    // Create Data Table
    $createData = "CREATE TABLE IF NOT EXISTS `{$dataTable}` (
        `id` VARCHAR(50) NOT NULL PRIMARY KEY,
        `project_id` VARCHAR(50) NOT NULL,
        `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;";
    $pdo->exec($createData);
    // The RAG mirror has no `projects` table, so drop the FK — with the
    // comma before it, or the statement ends in ", )" and never parses.
    if ($ragPdo) try { $ragPdo->exec(preg_replace('/,\s*FOREIGN KEY \(`project_id`\) REFERENCES `projects` \(`id`\) ON DELETE CASCADE/', '', $createData)); } catch(\Exception $e) {}

    // Add Columns for Data Table (never removed — see the doc comment).
    // The built-in "Files" attribute keeps each document slot's uploads
    // in a column of its own, exactly like a "files" attribute. The
    // columns stay while the switch is off, so turning it off hides the
    // files instead of deleting them.
    $attributes = array_merge(
        is_array($pt['attributes'] ?? null) ? $pt['attributes'] : [],
        is_array($pt['fileFields'] ?? null) ? $pt['fileFields'] : []
    );
    $currentColsStmt = $pdo->query("SHOW COLUMNS FROM `{$dataTable}`");
    $existingCols = [];
    while($col = $currentColsStmt->fetch(PDO::FETCH_ASSOC)) {
        $existingCols[] = $col['Field'];
    }
    foreach ($attributes as $attr) {
        $colName = ccrm_attr_column($attr['id']);
        if (!in_array($colName, $existingCols)) {
            $addCol = "ALTER TABLE `{$dataTable}` ADD COLUMN `{$colName}` LONGTEXT NULL";
            $pdo->exec($addCol);
            if ($ragPdo) try { $ragPdo->exec($addCol); } catch(\Exception $e) {}
        }
    }

    // Create Timeline Table
    $createTimeline = "CREATE TABLE IF NOT EXISTS `{$timelineTable}` (
        `id` VARCHAR(50) NOT NULL PRIMARY KEY,
        `project_id` VARCHAR(50) NOT NULL,
        `type` VARCHAR(50) NOT NULL DEFAULT 'note',
        `event_type` VARCHAR(50) NULL,
        `timestamp` DATETIME NOT NULL,
        `title` VARCHAR(255) NOT NULL,
        `content` TEXT NULL,
        FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;";
    $pdo->exec($createTimeline);
    if ($ragPdo) try { $ragPdo->exec(preg_replace('/,\s*FOREIGN KEY \(`project_id`\) REFERENCES `projects` \(`id`\) ON DELETE CASCADE/', '', $createTimeline)); } catch(\Exception $e) {}

    // Add event_type if missing in existing table
    if (!ccrm_column_exists($pdo, $timelineTable, 'event_type')) {
        $addEvType = "ALTER TABLE `{$timelineTable}` ADD COLUMN `event_type` VARCHAR(50) NULL";
        $pdo->exec($addEvType);
        if ($ragPdo) try { $ragPdo->exec($addEvType); } catch(\Exception $e) {}
    }

    // Add Columns for Timeline Table (never removed either)
    $timelineAttributes = [];
    if (isset($pt['timelineEventTypes']) && is_array($pt['timelineEventTypes'])) {
        foreach ($pt['timelineEventTypes'] as $et) {
            if (isset($et['attributes']) && is_array($et['attributes'])) {
                foreach ($et['attributes'] as $attr) {
                    $timelineAttributes[] = $attr;
                }
            }
        }
    }

    $currentTcolsStmt = $pdo->query("SHOW COLUMNS FROM `{$timelineTable}`");
    $existingTcols = [];
    while($col = $currentTcolsStmt->fetch(PDO::FETCH_ASSOC)) {
        $existingTcols[] = $col['Field'];
    }
    foreach ($timelineAttributes as $attr) {
        $colName = ccrm_attr_column($attr['id']);
        if (!in_array($colName, $existingTcols)) {
            $addCol = "ALTER TABLE `{$timelineTable}` ADD COLUMN `{$colName}` LONGTEXT NULL";
            $pdo->exec($addCol);
            if ($ragPdo) try { $ragPdo->exec($addCol); } catch(\Exception $e) {}
        }
    }

    // Create Gantt Table
    $createGantt = "CREATE TABLE IF NOT EXISTS `{$ganttTable}` (
        `id` VARCHAR(50) NOT NULL PRIMARY KEY,
        `project_id` VARCHAR(50) NOT NULL,
        `title` VARCHAR(255) NOT NULL,
        `contact_id` VARCHAR(50) NULL,
        `start_date` DATE NULL,
        `end_date` DATE NULL,
        `progress` INT NOT NULL DEFAULT 0,
        FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;";
    $pdo->exec($createGantt);
    if ($ragPdo) try { $ragPdo->exec(preg_replace('/,\s*FOREIGN KEY \(`project_id`\) REFERENCES `projects` \(`id`\) ON DELETE CASCADE/', '', $createGantt)); } catch(\Exception $e) {}
}

/**
 * Makes sure every project type that a pushed project points at has its
 * dynamic tables. The tables are normally created when the client pushes the
 * type (`projectTypes`), but a type can reach project_types without that — a
 * seeder, an import, a restore — and under the delta protocol a type that has
 * not changed is never pushed again. Its projects then lose every timeline
 * event, Gantt row and custom attribute: each write throws into a catch that
 * only logs, while the UI keeps showing the edit until the next reload.
 *
 * @param array<int,mixed> $projects the projects of the push
 */
function ccrm_heal_project_type_tables(PDO $pdo, array $projects, $ragPdo = null): void {
    $wanted = [];
    foreach ($projects as $p) {
        if (is_array($p) && isset($p['projectTypeId']) && is_string($p['projectTypeId']) && $p['projectTypeId'] !== '') {
            $wanted[$p['projectTypeId']] = true;
        }
    }
    $tableExists = $pdo->prepare("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?");
    $typeRow = $pdo->prepare("SELECT * FROM `project_types` WHERE `id` = ?");
    foreach (array_keys($wanted) as $typeId) {
        $safeId = preg_replace('/[^a-z0-9_]/', '', strtolower($typeId));
        if ($safeId === '') continue;
        $missing = false;
        foreach (['proj_data_', 'proj_timeline_', 'proj_gantt_'] as $prefix) {
            $tableExists->execute([$prefix . $safeId]);
            if ((int)$tableExists->fetchColumn() === 0) { $missing = true; break; }
        }
        if (!$missing) continue;
        $typeRow->execute([$typeId]);
        $row = $typeRow->fetch(PDO::FETCH_ASSOC);
        if (!$row) continue; // not a type we know: nothing to build the tables from
        try {
            ccrm_ensure_project_type_tables($pdo, $ragPdo, [
                'id' => $row['id'],
                'attributes' => json_decode($row['attributes_json'] ?? '[]', true) ?: [],
                'fileFields' => json_decode($row['file_fields_json'] ?? '[]', true) ?: [],
                'timelineEventTypes' => json_decode($row['timeline_event_types_json'] ?? '[]', true) ?: [],
            ]);
        } catch (Throwable $e) {
            if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
        }
    }
}

/**
 * The attribute id a proj_data_/proj_timeline_ column belongs to, resolved
 * against the type's own attribute list (built by the reader below).
 *
 * The column name alone is not enough: the ids the client mints begin with
 * "attr_" themselves, and the old read did str_replace('attr_', '', $col),
 * which stripped that prefix as well — column `attr_attr_1726_1` came back as
 * key "1726_1", matched no attribute, and every saved value showed as empty
 * after a hard refresh even though it was in the database. Only for a column
 * no attribute claims does this fall back to dropping the single leading prefix.
 */
function ccrm_attr_id_for_column(array $idByColumn, string $col): string {
    return $idByColumn[$col] ?? (string)preg_replace('/^attr_/', '', $col);
}

/**
 * How one attribute value is stored in a proj_data_/proj_timeline_ LONGTEXT
 * column, and how it comes back. The two are exact inverses on purpose.
 *
 * Arrays and objects (multi-select lists, money {amount,currency}, file slots)
 * are stored as JSON. Booleans are stored as the words "true"/"false": bound
 * as a plain string PDO turned true into "1" and false into "", so a ticked
 * checkbox read back as the text "1". Everything else — text, numbers typed
 * into a text field, option labels — is stored verbatim and read back
 * verbatim. The old reader ran json_decode() on every stored value, so a
 * text attribute holding "42" came back as the number 42, an option labelled
 * "1" as the integer 1, and the checkbox's "1" as 1 rather than true.
 */
function ccrm_encode_attr_value($v) {
    if (is_array($v)) return json_encode($v, JSON_UNESCAPED_UNICODE);
    if (is_bool($v)) return $v ? 'true' : 'false';
    return $v;
}

function ccrm_decode_attr_value($stored) {
    if (!is_string($stored) || $stored === '') return $stored;
    if ($stored === 'true') return true;
    if ($stored === 'false') return false;
    $first = $stored[0];
    if ($first === '[' || $first === '{') {
        $decoded = json_decode($stored, true);
        if ($decoded !== null) return $decoded;
    }
    return $stored;
}

function ccrm_compute_data_version($pdo) {
    $candidates = ['leads', 'timeline_events', 'lead_categories', 'tasks', 'task_assignees', 'tags', 'task_tags', 'users', 'roles', 'meeting_notes', 'meeting_tasks', 'unified_entries', 'system_settings', 'project_types', 'projects', 'project_managers', 'project_employees', 'warehouses', 'suppliers', 'warehouse_items', 'warehouse_stock', 'warehouse_batches', 'warehouse_movements', 'warehouse_movement_items', 'financial_categories', 'client_categories', 'offer_categories', 'financial_records', 'invoices_offers', 'invoice_offer_items', 'ai_custom_templates', 'employees', 'employee_salaries', 'employee_vacations', 'orders', 'order_items', 'support_contracts', 'tickets', 'ticket_messages', 'ticket_task_links', 'ticket_time_entries', 'whatsapp_links', 'whatsapp_numbers'];
    try {
        $existing = $pdo->query("SHOW TABLES")->fetchAll(PDO::FETCH_COLUMN);
        $existingSet = array_flip($existing);
        $tables = array_values(array_filter($candidates, function ($t) use ($existingSet) {
            return isset($existingSet[$t]);
        }));
        if (empty($tables)) return '0';
        $quoted = implode(',', array_map(function ($t) { return "`{$t}`"; }, $tables));
        $rows = $pdo->query("CHECKSUM TABLE {$quoted} EXTENDED")->fetchAll(PDO::FETCH_KEY_PAIR);
        return md5(json_encode($rows));
    } catch (\Throwable $e) {
        return '0';
    }
}

// Coerce a string to valid, storable UTF-8 and clamp it to a safe byte length.
//
// Timeline event content can hold text extracted from uploaded PDFs, which is
// produced by raw stream decoding and frequently contains invalid UTF-8 byte
// sequences or is longer (in bytes) than the TEXT column allows. Writing such a
// value throws an "Incorrect string value" / "Data too long" PDOException — and
// because the whole POST sync runs in a single transaction, that would roll back
// the ENTIRE push (the uploaded document, plus any other pending change). This
// scrubs the value so the insert always succeeds.
function ccrm_sanitize_db_text($str, $maxBytes) {
    if ($str === null) return null;
    if (!is_string($str)) $str = (string) $str;
    // Substitute any byte sequence that is not valid UTF-8.
    if (function_exists('mb_convert_encoding')) {
        $clean = @mb_convert_encoding($str, 'UTF-8', 'UTF-8');
        if ($clean !== false) $str = $clean;
    }
    $clean = @iconv('UTF-8', 'UTF-8//IGNORE', $str);
    if ($clean !== false) $str = $clean;
    // Truncate on a character boundary so we never split a multibyte glyph.
    if (strlen($str) > $maxBytes) {
        $str = function_exists('mb_strcut') ? mb_strcut($str, 0, $maxBytes, 'UTF-8') : substr($str, 0, $maxBytes);
    }
    return $str;
}

// Narrow a client-supplied date to the `Y-m-d` form a MySQL DATE column accepts.
// Older/other clients may send a full ISO timestamp ("2026-05-15T00:00:00.000Z");
// binding that raises SQLSTATE 22007 and rolls back the entire sync transaction,
// so every later push fails too until the offending record is repaired.
function ccrm_date_only($val) {
    if ($val === null || $val === '') return null;
    if (!is_string($val)) $val = (string) $val;
    return preg_match('/^(\d{4}-\d{2}-\d{2})/', $val, $m) ? $m[1] : null;
}

// Helper to check if an incoming lead payload is identical to its database record
/**
 * Timeline event types that can carry attached documents: the original `offer`
 * plus the business-document types (order, proforma invoice, advance receipt,
 * invoice, delivery note) and the general-purpose `attachment` (Príloha).
 */
function ccrm_document_event_types() {
    return ['offer', 'order', 'proforma_invoice', 'advance_receipt', 'invoice', 'delivery_note', 'attachment'];
}

/**
 * Normalize an event's attachment list to a compact, comparable JSON string
 * (or null when there is nothing attached), so the identity check and the write
 * path agree on what "unchanged" means.
 */
function ccrm_encode_attachments($attachments) {
    if (!is_array($attachments) || !$attachments) return null;
    $clean = [];
    foreach ($attachments as $a) {
        if (!is_array($a) || !isset($a['name']) || $a['name'] === '') continue;
        $clean[] = [
            'name' => (string)$a['name'],
            'size' => isset($a['size']) ? (string)$a['size'] : '',
            'path' => isset($a['path']) ? (string)$a['path'] : '',
        ];
    }
    return $clean ? json_encode($clean, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) : null;
}

function ccrm_leads_are_identical($inc, $db, $defaultOwner = '') {
    if (!$db) return false;
    
    // Compare basic fields
    $fields = [
        'name' => $inc['name'] ?? '',
        'city' => $inc['city'] ?? '',
        'client_type' => $inc['clientType'] ?? 'person',
        'status' => $inc['status'] ?? 'new',
        'source' => $inc['source'] ?? 'website',
        'owner' => $inc['owner'] ?? $defaultOwner,
        'division' => $inc['division'] ?? null,
        'value' => isset($inc['value']) ? floatval($inc['value']) : 0.00,
        'adjustment' => isset($inc['adjustment']) ? floatval($inc['adjustment']) : 0.00,
        'rating' => isset($inc['rating']) ? intval($inc['rating']) : 3,
        'phone' => $inc['phone'] ?? null,
        'email' => $inc['email'] ?? null,
        'company_id' => $inc['companyId'] ?? null,
        'tax_id' => $inc['taxId'] ?? null,
        'vat_id' => $inc['vatId'] ?? null,
        'contact_person' => $inc['contactPerson'] ?? null,
        'website' => $inc['website'] ?? null,
        'street' => $inc['address']['street'] ?? null,
        'postal_code' => $inc['address']['postalCode'] ?? null,
        'country' => $inc['address']['country'] ?? 'Slovakia',
        'ai_summary' => $inc['aiSummary'] ?? null,
        'ai_summary_fingerprint' => $inc['aiSummaryFingerprint'] ?? null,
        'interest_note' => $inc['interestNote'] ?? null,
        'referral_lead_id' => $inc['referralLeadId'] ?? null,
        'establishment_date' => $inc['establishmentDate'] ?? null,
        'legal_form' => $inc['legalForm'] ?? null,
        'sk_nace' => $inc['skNace'] ?? null,
        'organization_size' => $inc['organizationSize'] ?? null,
        'ownership_type' => $inc['ownershipType'] ?? null,
        'data_source' => $inc['dataSource'] ?? null,
        'dissolution_date' => $inc['dissolutionDate'] ?? null,
        'region' => $inc['region'] ?? null,
        'district' => $inc['district'] ?? null,
        'client_category_id' => $inc['clientCategoryId'] ?? null,
        'archived' => !empty($inc['archived']) ? 1 : 0,
        'follow_ups' => (isset($inc['followUps']) && !empty($inc['followUps'])) ? $inc['followUps'] : null,
        'vat_validation_result' => isset($inc['vatValidationResult']) ? json_encode($inc['vatValidationResult']) : null,
        // 'financial_summary' is deliberately excluded: it is server-owned, so a
        // lead whose only difference is the server-generated report still counts
        // as identical and is skipped (no rewrite, no needless report re-spawn).
        'created_at' => ccrm_date_only($inc['createdAt'] ?? null)
    ];

    // An older browser bundle does not know `clientId` and never sends it; that is
    // "no opinion", not "unlinked" (see the COALESCE on the write below).
    if (array_key_exists('clientId', $inc)) {
        $incClient = ($inc['clientId'] ?? '') !== '' ? $inc['clientId'] : null;
        $dbClient = ($db['client_id'] ?? '') !== '' ? $db['client_id'] : null;
        if ($incClient !== $dbClient) return false;
    }

    // Contact first / last name (docs/NEWSLETTER.md C18): an older bundle never sends them, so
    // their absence is "no opinion" as well.
    foreach (['contactFirstName' => 'contact_first_name', 'contactLastName' => 'contact_last_name'] as $incKey => $dbCol) {
        if (array_key_exists($incKey, $inc) && trim((string)($inc[$incKey] ?? '')) !== trim((string)($db[$dbCol] ?? ''))) return false;
    }

    // Same "no opinion" rule for the price level an older bundle never sends.
    if (array_key_exists('priceLevelId', $inc)) {
        $incLevel = ($inc['priceLevelId'] ?? '') !== '' ? $inc['priceLevelId'] : null;
        $dbLevel = ($db['price_level_id'] ?? '') !== '' ? $db['price_level_id'] : null;
        if ($incLevel !== $dbLevel) return false;
    }

    if (array_key_exists('companyClientId', $inc)) {
        $incComp = ($inc['companyClientId'] ?? '') !== '' ? (string)$inc['companyClientId'] : null;
        $dbComp = ($db['company_client_id'] ?? '') !== '' ? (string)$db['company_client_id'] : null;
        if ($incComp !== $dbComp) return false;
    }
    if (array_key_exists('contactRole', $inc)) {
        $incRole = ($inc['contactRole'] ?? '') !== '' ? (string)$inc['contactRole'] : null;
        $dbRole = ($db['contact_role'] ?? '') !== '' ? (string)$db['contact_role'] : null;
        if ($incRole !== $dbRole) return false;
    }
    if (array_key_exists('contactTags', $inc)) {
        $incTags = is_array($inc['contactTags']) ? array_values(array_filter(array_map('trim', $inc['contactTags']))) : [];
        $dbTags = (!empty($db['contact_tags'])) ? (json_decode($db['contact_tags'], true) ?: []) : [];
        if ($incTags !== $dbTags) return false;
    }
    if (array_key_exists('assignedEmployees', $inc)) {
        $incEmp = is_array($inc['assignedEmployees']) ? array_values(array_unique(array_filter(array_map(fn($x) => trim((string)$x), $inc['assignedEmployees'])))) : [];
        $dbEmp = (!empty($db['assigned_employees'])) ? (json_decode($db['assigned_employees'], true) ?: []) : [];
        if ($incEmp !== $dbEmp) return false;
    }

    if (array_key_exists('ticketAllowedEmails', $inc)) {
        $incEmails = is_array($inc['ticketAllowedEmails']) ? array_values(array_filter(array_map('trim', $inc['ticketAllowedEmails']))) : [];
        $dbEmails = (!empty($db['ticket_allowed_emails'])) ? (json_decode($db['ticket_allowed_emails'], true) ?: []) : [];
        if ($incEmails !== $dbEmails) return false;
    }

    if (array_key_exists('data', $inc)) {
        $sortRec = static function (&$v) use (&$sortRec): void {
            if (!is_array($v)) return;
            $isList = array_keys($v) === range(0, count($v) - 1);
            if (!$isList) ksort($v);
            foreach ($v as &$item) $sortRec($item);
        };
        $incData = is_array($inc['data']) ? $inc['data'] : [];
        $dbData = (!empty($db['custom_fields_json'])) ? (json_decode($db['custom_fields_json'], true) ?: []) : [];
        if (!is_array($dbData)) $dbData = [];
        $sortRec($incData);
        $sortRec($dbData);
        if (json_encode($incData, JSON_UNESCAPED_UNICODE) !== json_encode($dbData, JSON_UNESCAPED_UNICODE)) {
            return false;
        }
    }
    
    foreach ($fields as $col => $val) {
        $dbVal = $db[$col] ?? null;
        if ($col === 'value' || $col === 'adjustment') {
            if (abs(floatval($val) - floatval($dbVal)) > 0.001) return false;
        } elseif ($col === 'rating') {
            if (intval($val) !== intval($dbVal)) return false;
        } elseif ($col === 'archived') {
            if (intval($val) !== intval($dbVal)) return false;
        } elseif ($col === 'follow_ups') {
            // Compare the per-state follow-up map order-independently. $val is the
            // incoming assoc array (or null); $dbVal is the stored JSON string.
            $incMap = is_array($val) ? $val : [];
            $dbMap = ($dbVal !== null && $dbVal !== '') ? (json_decode($dbVal, true) ?: []) : [];
            ksort($incMap);
            ksort($dbMap);
            if (json_encode($incMap) !== json_encode($dbMap)) return false;
        } elseif ($col === 'vat_validation_result') {
            $incDecoded = $val !== null ? json_decode($val, true) : null;
            $dbDecoded = ($dbVal !== null && $dbVal !== '') ? json_decode($dbVal, true) : null;
            if (is_array($incDecoded)) ksort($incDecoded);
            if (is_array($dbDecoded)) ksort($dbDecoded);
            if (json_encode($incDecoded) !== json_encode($dbDecoded)) return false;
        } else {
            $v1 = ($val === '') ? null : $val;
            $v2 = ($dbVal === '') ? null : $dbVal;
            if ($v1 !== $v2) return false;
        }
    }

    // Compare categories
    $incCats = $inc['categories'] ?? [];
    $dbCats = $db['categories'] ?? [];
    sort($incCats);
    sort($dbCats);
    if ($incCats !== $dbCats) return false;
    
    // Compare timeline events. Only the rows the client can see take part in
    // the count: GET leaves hidden mail tombstones out, so the stored list is
    // longer than the client's by exactly those rows, and comparing raw counts
    // would either never match (a lead with one hidden mail is rewritten on
    // every push) or match by accident (the very push that hides a mail has the
    // same length as the stored list, so it was declared identical and the
    // hide UPDATE below never ran — the mail came back after a refresh).
    $incTimeline = $inc['timeline'] ?? [];
    $dbTimeline = $db['timeline'] ?? [];
    $incVisible = 0;
    foreach ($incTimeline as $te) { if (empty($te['hidden'])) $incVisible++; }
    $dbVisible = 0;
    foreach ($dbTimeline as $te) { if (empty($te['hidden'])) $dbVisible++; }
    if ($incVisible !== $dbVisible) return false;

    $dbTeMap = [];
    foreach ($dbTimeline as $te) {
        $dbTeMap[$te['id']] = $te;
    }

    foreach ($incTimeline as $te) {
        $teId = $te['id'] ?? '';
        if (!isset($dbTeMap[$teId])) return false;
        $dbTe = $dbTeMap[$teId];

        // The two flags the client can flip on a mail entry without touching
        // anything else. Left out of the field list below, a "hide this mail"
        // push looked identical to the stored lead and was skipped whole.
        if ((!empty($te['hidden']) ? 1 : 0) !== (!empty($dbTe['hidden']) ? 1 : 0)) return false;
        if ((!empty($te['isOutgoing']) ? 1 : 0) !== (!empty($dbTe['is_outgoing']) ? 1 : 0)) return false;

        $teFields = [
            'type' => $te['type'] ?? 'note',
            'title' => $te['title'] ?? '',
            'content' => $te['content'] ?? null,
            'amount' => isset($te['amount']) ? floatval($te['amount']) : null,
            'file_name' => $te['fileName'] ?? null,
            'file_size' => $te['fileSize'] ?? null,
            'file_type' => $te['fileType'] ?? null,
            'attachments_json' => ccrm_encode_attachments($te['attachments'] ?? null),
            'extra_time' => $te['extraTime'] ?? $te['extra_time'] ?? null,
            'audio_file' => $te['audioFile'] ?? $te['audio_file'] ?? null,
            'transcription' => $te['transcription'] ?? null,
            'timestamp' => $te['timestamp'] ?? null,
            'author' => $te['author'] ?? null
        ];

        foreach ($teFields as $col => $val) {
            $dbVal = $dbTe[$col] ?? null;
            if ($col === 'amount') {
                if ($val !== null && $dbVal !== null) {
                    if (abs(floatval($val) - floatval($dbVal)) > 0.001) return false;
                } elseif ($val !== $dbVal) {
                    return false;
                }
            } elseif ($col === 'timestamp') {
                $v1 = $val ? date('Y-m-d H:i:s', strtotime($val)) : null;
                $v2 = $dbVal ? date('Y-m-d H:i:s', strtotime($dbVal)) : null;
                if ($v1 !== $v2) return false;
            } else {
                $v1 = ($val === '') ? null : $val;
                $v2 = ($dbVal === '') ? null : $dbVal;
                if ($v1 !== $v2) return false;
            }
        }
    }
    
    return true;
}

// 3. Handle GET Request: Read from Database
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $settings = fetch_system_settings($pdo);
    $isDemoMode = ($settings['DEMO_MODE'] ?? 'false') === 'true';
    $dataVersion = ccrm_compute_data_version($pdo);

    // SECURITY: reading CRM state requires an authenticated session.
    // If not authenticated, we only allow access to non-sensitive user profile
    // suggestions if DEMO_MODE is active. Otherwise, require auth.
    $sessionUser = ccrm_current_user();
    // Release the session file before the multi-MB read. PHP locks that file
    // for the whole request, so a slow pull (or a refresh that starts a second
    // one) froze every other call from this browser, including the login check
    // on the new page. The user is already resolved; nothing below writes $_SESSION.
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }
    if ($sessionUser === null) {
        if ($isDemoMode) {
            $users = [];
            $usersStmt = $pdo->query("SELECT `id`, `name`, `email`, `role`, `avatar`, `color` FROM `users` ORDER BY `name` ASC");
            while ($row = $usersStmt->fetch()) {
                $users[] = [
                    'id'     => $row['id'],
                    'name'   => $row['name'],
                    'email'  => $row['email'],
                    'role'   => ccrm_role_label($row['role']),
                    'color'  => $row['color'] ?? '#3b82f6',
                    'avatar' => $row['avatar'] ?? null,
                ];
            }
            // Only what the login screen itself needs: the demo user picker and
            // enough branding to render it.
            //
            // This response used to also carry `leads`, `tasks`, `roles` and every
            // other collection as an empty array. That is indistinguishable from
            // "the database is empty" to a client that is already logged in and
            // holding real data: when a session died mid-session, this 200 (not a
            // 401) flowed straight into applyServerData and blanked the dataset on
            // screen, then re-anchored the delta baseline to empty so the next push
            // would have listed every record as deleted. Sending no collection at
            // all is the safe shape — every consumer skips a key that isn't there.
            echo json_encode([
                'installed' => true,
                'authenticated' => false,
                'demoMode' => true,
                'dataVersion' => $dataVersion,
                'users' => $users,
                'settings' => [
                    // '' = no custom name: the client shows its default (Koperniq).
                    'systemName' => $settings['SYSTEM_NAME'] ?? '',
                    'systemLanguage' => $settings['SYSTEM_LANGUAGE'] ?? 'sk',
                    'systemCurrency' => $settings['SYSTEM_CURRENCY'] ?? '',
                ]
            ]);
            exit;
        } else {
            http_response_code(401);
            // The company language is not sensitive and the login screen needs
            // it: a browser that has never been used has nothing else to go on.
            // Keep this list to values that are safe to show anyone.
            $publicLang = $settings['SYSTEM_LANGUAGE'] ?? 'sk';
            echo json_encode([
                'success' => false,
                'message' => 'Authentication required.',
                'publicSettings' => [
                    'systemLanguage' => in_array($publicLang, ['sk', 'hu', 'en'], true) ? $publicLang : 'sk',
                ],
            ]);
            exit;
        }
    }

    // Task e-mail reminders ride on the polling every open browser already does,
    // so they go out even where no host cron calls api/cron.php. They run after
    // the response has been handed back and at most once a minute overall.
    register_shutdown_function(function () use ($pdo) {
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_write_close();
        }
        if (function_exists('fastcgi_finish_request')) {
            fastcgi_finish_request();
        }
        ccrm_maybe_process_task_reminders($pdo);
        ccrm_task_notify_maybe_run($pdo); // task notification e-mail queue + due/overdue/digest (api/task_notify.php)
        ccrm_maybe_process_recurring_tasks($pdo);
        // Meeting-room reminders, 15 minutes before a booking (api/rooms_lib.php).
        require_once __DIR__ . '/api/rooms_lib.php';
        ccrm_rooms_maybe_process_reminders($pdo);
    });

    // Identity of the session, resolved from `users` rather than taken from the
    // session copy: api/auth.php only refreshes that copy every 60 seconds, so a
    // user who has just changed their own e-mail would look like a different
    // person to the client's check below and be logged out for it.
    $sessionEmailStmt = $pdo->prepare("SELECT `email` FROM `users` WHERE `id` = ? LIMIT 1");
    $sessionEmailStmt->execute([$sessionUser['id']]);
    $sessionEmail = (string)($sessionEmailStmt->fetchColumn() ?: ($sessionUser['email'] ?? ''));

    // Resolve caller read scope and permissions
    $scope = ccrm_read_scope($pdo, $sessionUser);

    // Lightweight probe: the SPA polls this every few seconds to learn whether
    // anything changed. It returns only the current data version (one cheap
    // settings query — no leads/tasks/timeline reads, no multi-MB payload), so
    // the expensive full read only runs when the version actually moved.
    if (isset($_GET['probe'])) {
        echo json_encode([
            'installed' => true,
            'demoMode' => $isDemoMode,
            'dataVersion' => $dataVersion,
            'sessionUser' => ['id' => (string)$sessionUser['id'], 'email' => $sessionEmail],
        ]);
        exit;
    }

    // 3.1. Fetch Leads.
    // Categories and timeline events are pre-fetched in ONE query each and
    // grouped by lead_id, instead of running two queries per lead. With ~1k
    // leads the old per-lead approach issued ~2k round-trips per GET (~1.1s);
    // this collapses it to 3 queries total.
    $canLeads = ccrm_can($scope, 'leads');
    $canClients = ccrm_can($scope, 'clients');
    $canEmail = ccrm_can($scope, 'email');

    $leads = [];
    if ($canLeads || $canClients) {
        $catsByLead = [];
        $catBulk = $pdo->query("SELECT `lead_id`, `category_name` FROM `lead_categories`");
        while ($c = $catBulk->fetch()) {
            $catsByLead[$c['lead_id']][] = $c['category_name'];
        }

        $timelineByLead = [];
        $teBulk = $pdo->query("SELECT * FROM `timeline_events` ORDER BY `timestamp` ASC");
        while ($te = $teBulk->fetch()) {
            // A mail entry the user removed from the timeline. Kept only as a
            // tombstone so the mailbox importer does not file it again.
            if (!empty($te['hidden'])) {
                continue;
            }
            if ($te['type'] === 'email' && !$canEmail) {
                continue;
            }
            $event = [
                'id' => $te['id'],
                'type' => $te['type'],
                'timestamp' => date('Y-m-d H:i', strtotime($te['timestamp'])),
                'title' => $te['title'],
                'content' => $te['content']
            ];
            // Offers always carry their amount. Any other entry that stored one
            // (the warehouse's goods-issue note logs the sale total) keeps it too:
            // it used to be written and never read back, so the figure was gone
            // after the first reload.
            if ($te['type'] === 'offer') {
                $event['amount'] = floatval($te['amount']);
            } elseif ($te['amount'] !== null && floatval($te['amount']) != 0.0) {
                $event['amount'] = floatval($te['amount']);
            }
            // Offers and the business-document types (order, proforma invoice,
            // advance receipt, invoice, delivery note) all carry paperwork.
            if (in_array($te['type'], ccrm_document_event_types(), true)) {
                $event['fileName'] = $te['file_name'];
                $event['fileSize'] = $te['file_size'];
                $event['fileType'] = $te['file_type'];
            }
            // Any entry may carry files, e.g. a web-form inquiry's note (api/pipeline.php).
            $attachments = !empty($te['attachments_json']) ? json_decode($te['attachments_json'], true) : null;
            if (is_array($attachments) && $attachments) {
                $event['attachments'] = $attachments;
            }
            if ($te['type'] === 'appointment') {
                $event['extraTime'] = $te['extra_time'];
            }
            // Mail-derived events render an Incoming/Outgoing badge instead of the
            // usual type badge, and the direction decides which IMAP folder the body
            // is fetched from when the card is opened.
            if ($te['type'] === 'email') {
                $event['isOutgoing'] = !empty($te['is_outgoing']);
                // Which mailbox it was read from (a label), whose personal mailbox that is
                // (only they open it live), and whether the background job stored a readable
                // body. The body itself is fetched on demand (mail_broker.php?action=get_filed_mail):
                // this whole table is read on every load.
                if (!empty($te['mail_account'])) {
                    $event['mailAccount'] = $te['mail_account'];
                }
                if (!empty($te['mail_owner'])) {
                    $event['mailOwner'] = $te['mail_owner'];
                }
                if (!empty($te['mail_has_body'])) {
                    $event['hasStoredBody'] = true;
                }
            }
            // Who produced the entry. Absent on anything nobody triggered in the CRM
            // (incoming mail, public-form inquiries) and on everything written before
            // the column existed — those render without a name rather than guessing one.
            if (isset($te['author']) && $te['author'] !== '' && $te['author'] !== null) {
                $event['author'] = $te['author'];
            }
            // A voice note recorded onto the entry, plus its transcript. Only note
            // events ever carry them, so they are left out entirely rather than sent
            // as nulls the client would have to filter out again.
            if (isset($te['audio_file']) && $te['audio_file'] !== '' && $te['audio_file'] !== null) {
                $event['audioFile'] = $te['audio_file'];
            }
            if (isset($te['transcription']) && $te['transcription'] !== '' && $te['transcription'] !== null) {
                $event['transcription'] = $te['transcription'];
            }
            if (isset($te['external_url']) && $te['external_url'] !== '' && $te['external_url'] !== null) {
                $event['externalUrl'] = $te['external_url'];
            }
            $timelineByLead[$te['lead_id']][] = $event;
        }

        $quietLinked = ccrm_lead_quiet_linked_activity($pdo); // newest note / task per lead (counts as movement)
        $leadsStmt = $pdo->query("SELECT * FROM `leads` ORDER BY `created_at` DESC");
        while ($row = $leadsStmt->fetch()) {
            $isClient = ccrm_is_client_record($row);
            if (!$canLeads && !$isClient) {
                continue;
            }
            if (!$canClients && $isClient) {
                continue;
            }

            $leadId = $row['id'];
            $categories = $catsByLead[$leadId] ?? [];
            $timeline = $timelineByLead[$leadId] ?? [];

            $leads[] = [
                'id' => $row['id'],
                'name' => $row['name'],
                'city' => $row['city'],
                'clientType' => $row['client_type'],
                'status' => $row['status'],
                'source' => $row['source'],
                // Reported by the web form through api/pipeline.php and shown
                // read-only in the app, so it is deliberately absent from the
                // upsert below: a client's copy can never blank it out.
                'trafficOrigin' => $row['traffic_origin'] ?? '',
                'trafficOriginDetail' => $row['traffic_origin_detail'] ?? '',
                'owner' => $row['owner'],
                'division' => $row['division'] ?? null,
                'value' => floatval($row['value']),
                'adjustment' => floatval($row['adjustment'] ?? 0),
                'rating' => intval($row['rating']),
                'phone' => $row['phone'] ?? '',
                'email' => $row['email'] ?? '',
                'companyId' => $row['company_id'] ?? '',
                'taxId' => $row['tax_id'] ?? '',
                'vatId' => $row['vat_id'] ?? '',
                'vatValidationResult' => isset($row['vat_validation_result']) && !empty($row['vat_validation_result']) ? json_decode($row['vat_validation_result'], true) : null,
                'contactPerson' => $row['contact_person'] ?? '',
                'contactFirstName' => $row['contact_first_name'] ?? '',
                'contactLastName' => $row['contact_last_name'] ?? '',
                'priceLevelId' => ($row['price_level_id'] ?? '') !== '' ? $row['price_level_id'] : null,
                'website' => $row['website'] ?? '',
                'address' => [
                    'street' => $row['street'] ?? '',
                    'city' => $row['city'] ?? '',
                    'postalCode' => $row['postal_code'] ?? '',
                    'country' => $row['country'] ?? 'Slovakia'
                ],
                'createdAt' => $row['created_at'],
                'categories' => $categories,
                'timeline' => $timeline,
                'aiSummary' => $row['ai_summary'] ?? '',
                'aiSummaryFingerprint' => $row['ai_summary_fingerprint'] ?? '',
                'interestNote' => $row['interest_note'] ?? '',
                'referralLeadId' => $row['referral_lead_id'] ?? '',
                'clientId' => ($row['client_id'] ?? '') !== '' ? $row['client_id'] : null,
                'establishmentDate' => $row['establishment_date'] ?? '',
                'legalForm' => $row['legal_form'] ?? '',
                'skNace' => $row['sk_nace'] ?? '',
                'organizationSize' => $row['organization_size'] ?? '',
                'ownershipType' => $row['ownership_type'] ?? '',
                'dataSource' => $row['data_source'] ?? '',
                'dissolutionDate' => $row['dissolution_date'] ?? '',
                'region' => $row['region'] ?? '',
                'district' => $row['district'] ?? '',
                'financialSummary' => $row['financial_summary'] ?? '',
                'clientCategoryId' => $row['client_category_id'] ?? null,
                'companyClientId' => ($row['company_client_id'] ?? '') !== '' ? $row['company_client_id'] : null,
                'contactRole' => ($row['contact_role'] ?? '') !== '' ? $row['contact_role'] : null,
                'assignedEmployees' => (!empty($row['assigned_employees']) && is_array($ae = json_decode($row['assigned_employees'], true))) ? array_values(array_filter(array_map(fn($x) => trim((string)$x), $ae))) : [],
                'contactTags' => (!empty($row['contact_tags']) && is_array($ct = json_decode($row['contact_tags'], true))) ? array_values(array_filter(array_map(fn($x) => trim((string)$x), $ct))) : [],
                // Ticket-module data riding on the lead row: withheld without `tickets`.
                'ticketAllowedEmails' => (ccrm_can($scope, 'tickets') && !empty($row['ticket_allowed_emails'])) ? (json_decode($row['ticket_allowed_emails'], true) ?: []) : [],
                'data' => (!empty($row['custom_fields_json']) && is_array($cf = json_decode($row['custom_fields_json'], true))) ? (object)$cf : (object)[],
                'archived' => intval($row['archived'] ?? 0) === 1,
                // Quiet leads: server-owned, deliberately absent from the upsert (api/lead_quiet.php writes the snooze).
                'quietSnoozeUntil' => !empty($row['stale_snooze_until']) ? substr((string)$row['stale_snooze_until'], 0, 10) : null, 'linkedActivity' => $quietLinked[$row['id']] ?? null,
                'followUps' => (isset($row['follow_ups']) && $row['follow_ups'] !== '' && $row['follow_ups'] !== null) ? json_decode($row['follow_ups'], true) : (object)[]
            ];
        }
    }

    // 3.2. Fetch Tasks (assignees and tags pre-fetched in one query, grouped by task_id)
    $canTasks = ccrm_can($scope, 'tasks');
    $canTasksViewAll = ccrm_can($scope, 'tasks.view_all');


    // The ticket link on a task (`relatedTicketId`) is ticket-module data: a
    // caller without `tickets` sees the task but not which ticket it belongs to.
    $canTickets = ccrm_can($scope, 'tickets');
    $canAgency = ccrm_can($scope, 'agency');
    $refAgencyWorkerIds = [];
    $ticketByTask = [];
    if ($canTickets) {
        try {
            $ttStmt = $pdo->query("SELECT `task_id`, `ticket_id` FROM `ticket_task_links`");
            while ($ttRow = $ttStmt->fetch(PDO::FETCH_ASSOC)) {
                $ticketByTask[$ttRow['task_id']] = $ttRow['ticket_id'];
            }
        } catch (\Throwable $e) {}
    }
    $tasks = [];
    $recurringTasks = [];
    $allKnownTags = [];
    if ($canTasks) {
        $assigneesByTask = ccrm_task_assignee_rows($pdo); // task_id => [{id, name}]; labels are re-read from users below

        $tagsByTask = [];
        try {
            $tagsBulk = $pdo->query("SELECT `task_id`, `tag_name` FROM `task_tags`");
            while ($tg = $tagsBulk->fetch()) {
                $tagsByTask[$tg['task_id']][] = $tg['tag_name'];
            }
        } catch (\Throwable $e) {}

        try {
            $allTagsStmt = $pdo->query("SELECT `name` FROM `tags` ORDER BY `name` ASC");
            while ($tRow = $allTagsStmt->fetch()) {
                $allKnownTags[] = $tRow['name'];
            }
        } catch (\Throwable $e) {}

        $tasksStmt = $pdo->query("SELECT *, UNIX_TIMESTAMP(`created_at`) AS `created_ts` FROM `tasks` WHERE " . ccrm_sql_real_tasks() . " ORDER BY `created_at` DESC");
        while ($row = $tasksStmt->fetch()) {
            $taskId = $row['id'];
            $people = ccrm_task_people_item($pdo, $row, $assigneesByTask[$taskId] ?? []); // current names + ids; owner first, the app reads [0] as the main person
            $relTicketId = !$canTickets ? null : (!empty($row['related_ticket_id'])
                ? $row['related_ticket_id']
                : ($ticketByTask[$taskId] ?? null));

            $relAgencyWorkerId = ($canAgency && !empty($row['related_agency_worker_id'])) ? (string)$row['related_agency_worker_id'] : null;
            if ($relAgencyWorkerId !== null) {
                $refAgencyWorkerIds[$relAgencyWorkerId] = true;
            }

            $taskItem = [
                'id' => $taskId,
                'title' => $row['title'],
                'description' => $row['description'] ?? '',
                'priority' => $row['priority'],
                'startDate' => $row['start_date'] ?? null,
                'deadline' => $row['deadline'],
                'deadlineTime' => $row['deadline_time'] ?? null,
                'status' => $row['status'],
                'owner' => $people['owner'], 'ownerId' => $people['ownerId'],
                'createdBy' => $people['createdBy'], 'createdById' => $people['createdById'],
                // UTC with a "Z": `created_at` is stamped by the database clock, and a bare DATETIME
                // is read as browser-local time (the activity timeline showed a fresh task 1h old).
                'createdAt' => isset($row['created_ts']) && $row['created_ts'] !== null
                    ? gmdate('Y-m-d\TH:i:s\Z', (int)$row['created_ts'])
                    : ($row['created_at'] ?? null),
                'relatedLeadId' => $row['related_lead_id'] ?? null,
                'relatedProjectId' => $row['related_project_id'] ?? null,
                'relatedTicketId' => $relTicketId,
                'relatedAgencyWorkerId' => $relAgencyWorkerId,
                'isLocking' => intval($row['is_locking']) === 1,
                'archived' => intval($row['archived'] ?? 0) === 1,
                'completedBy' => $people['completedBy'], 'completedById' => $people['completedById'],
                'completedAt' => $row['completed_at'] ?? null,
                'emailReminders' => ccrm_task_reminders_for_client($pdo, $row['email_reminders_json'] ?? null),
                'requiresConclusion' => intval($row['requires_conclusion'] ?? 0) === 1,
                'conclusion' => $row['conclusion'] ?? null,
                'conclusionSource' => (($row['conclusion_source'] ?? '') === 'ai') ? 'ai' : null, // read-only for clients (api/task_conclusion.php)
                'estimateMinutes' => isset($row['estimate_minutes']) ? (int)$row['estimate_minutes'] : null,
                'category' => $row['category'] ?? null,
                'reopens' => ccrm_task_reopens_for_client($pdo, ccrm_task_reopens_decode($row['reopens_json'] ?? null)), // read-only for clients (api/task_done.php)
                // Deadline history: kept by the server on every save (see the tasks upsert), read-only for clients.
                'originalDeadline' => $row['original_deadline'] ?? null,
                'deadlineMoves' => (int)($row['deadline_moves'] ?? 0),
                'firstStartedAt' => $row['first_started_at'] ?? null,
                'reopenedCount' => ccrm_task_reopened_total($row['reopened_count'] ?? 0, $row['reopens_json'] ?? null), // the larger of the counter and the log (api/task_done.php)
                // Pushed in over the machine API (server-only columns, never written back by a client save).
                'externalSource' => $row['external_source'] ?? null,
                'externalUrl' => $row['external_url'] ?? null,
                'dueInferred' => ccrm_task_due_inferred($row),
                'parentTaskId' => $row['parent_task_id'] ?? null,
                'clickupMeta' => ccrm_decode_clickup_task_meta($row['external_source'] ?? null, $row['external_meta_json'] ?? null),
                'recurringSourceId' => $row['recurring_source_id'] ?? null,
                'recurringOccurrenceDate' => $row['recurring_occurrence_date'] ?? null,
                'commentCount' => (int)($row['comment_count'] ?? 0),
                'fileCount' => (int)($row['file_count'] ?? 0),
                'reactions' => ccrm_task_reactions_for_client($pdo, $row['reactions_json'] ?? null),
                'assignedUsers' => $people['assignedUsers'], 'assigneeIds' => $people['assigneeIds'],
                'tags' => $tagsByTask[$taskId] ?? []
            ];

            if ($canTasksViewAll || ccrm_can_view_task($taskItem, $scope)) {
                $tasks[] = $taskItem;
            }
        }

        $recStmt = $pdo->query("SELECT * FROM `tasks` WHERE `task_kind` = 'recurring' ORDER BY `created_at` DESC"); /* recurring-template: fetch recurring task templates */
        while ($row = $recStmt->fetch()) {
            $rId = $row['id'];
            $people = ccrm_task_people_item($pdo, $row, $assigneesByTask[$rId] ?? []);
            $relTicketId = !$canTickets ? null : (!empty($row['related_ticket_id']) ? $row['related_ticket_id'] : ($ticketByTask[$rId] ?? null));
            $relAgencyWorkerId = ($canAgency && !empty($row['related_agency_worker_id'])) ? (string)$row['related_agency_worker_id'] : null;
            if ($relAgencyWorkerId !== null) {
                $refAgencyWorkerIds[$relAgencyWorkerId] = true;
            }
            $recItem = [
                'id' => $rId,
                'title' => $row['title'],
                'description' => $row['description'] ?? '',
                'priority' => $row['priority'],
                'startDate' => $row['start_date'] ?? null,
                'deadline' => $row['deadline'],
                'deadlineTime' => $row['deadline_time'] ?? null,
                'owner' => $people['owner'], 'ownerId' => $people['ownerId'],
                'createdBy' => $people['createdBy'], 'createdById' => $people['createdById'],
                'createdAt' => $row['created_at'] ?? null,
                'relatedLeadId' => $row['related_lead_id'] ?? null,
                'relatedProjectId' => $row['related_project_id'] ?? null,
                'relatedTicketId' => $relTicketId,
                'relatedAgencyWorkerId' => $relAgencyWorkerId,
                'isLocking' => intval($row['is_locking']) === 1,
                'emailReminders' => ccrm_task_reminders_for_client($pdo, $row['email_reminders_json'] ?? null),
                'requiresConclusion' => intval($row['requires_conclusion'] ?? 0) === 1,
                'estimateMinutes' => isset($row['estimate_minutes']) ? (int)$row['estimate_minutes'] : null,
                'category' => $row['category'] ?? null,
                'recurrence' => ccrm_recurring_validate_json(json_decode($row['recurrence_json'] ?? '[]', true) ?: []),
                'assignedUsers' => $people['assignedUsers'], 'assigneeIds' => $people['assigneeIds'],
                'tags' => $tagsByTask[$rId] ?? []
            ];
            if ($canTasksViewAll || ccrm_can_view_task($recItem, $scope)) {
                $recurringTasks[] = $recItem;
            }
        }
    }

    // 3.3. Fetch Users
    // SECURITY: password hashes are never exposed to clients. Authentication is
    // performed server-side by api/login.php.
    $canPmManagers = ccrm_can($scope, 'pm_managers');
    $usersStmt = $pdo->query("SELECT * FROM `users` ORDER BY `name` ASC");
    $users = [];
    while ($row = $usersStmt->fetch()) {
        $isSelf = ($row['id'] === $scope['sessionUserId']);
        $fullUser = (!empty($scope['isAdmin']) || $canPmManagers || $isSelf);

        $users[] = [
            // Sent so the client's delta sync can track user rows like every other
            // collection (it keys its baseline by id). Not a secret: the id is a
            // deterministic hash of the e-mail address, which clients already see.
            'id' => $row['id'],
            'name' => $row['name'],
            'email' => $row['email'],
            'role' => ccrm_role_label($row['role']),
            'color' => $row['color'] ?? '#3b82f6',
            'avatar' => $row['avatar'] ?? null,
            // Stored inside metadata_json by the users write below; it used to be
            // a hardcoded [] here, so every entry vanished on the next reload.
            'activityLog' => $fullUser ? (function ($raw) {
                $m = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
                return (is_array($m) && isset($m['activityLog']) && is_array($m['activityLog'])) ? array_values($m['activityLog']) : [];
            })($row['metadata_json'] ?? null) : [],
            // SECURITY: mask per-user email passwords (IMAP/SMTP) inside the
            // metadata blob so one user cannot read another's mailbox password.
            'metadata_json' => $fullUser ? ccrm_mask_user_metadata($row['metadata_json']) : null
        ];
    }

    // 3.4. Fetch Roles
    // Read from system_settings table if it exists and is non-empty, otherwise
    // use the built-in Admin/Project Manager fallback. An empty decoded array
    // is treated the same as "missing" — it can only be the result of a stale
    // client push wiping the registry (see the roles.update guard above), never
    // a legitimate state, so recover to the fallback rather than serving every
    // client a permanently empty role list.
    $roles = isset($settings['ROLES_RBAC']) ? json_decode($settings['ROLES_RBAC'], true) : null;
    if (!is_array($roles) || empty($roles)) {
        $roles = ccrm_fallback_roles();
    }
    if (empty($scope['isAdmin']) && !$canPmManagers) {
        $myRoleName = strtolower(trim($scope['roleName']));
        $roles = array_values(array_filter($roles, function ($r) use ($myRoleName) {
            return is_array($r) && strtolower(trim($r['name'] ?? '')) === $myRoleName;
        }));
    }

    // Reconstruct settings from system_settings DB table. Anything not stored yet
    // falls back to the defaults for the installation language, so an unseeded
    // list never shows up as English in a Slovak/Hungarian workspace.
    $defaultLists = ccrm_default_lists($settings['SYSTEM_LANGUAGE'] ?? 'sk');
    $leadStates = isset($settings['LEAD_STATES']) ? json_decode($settings['LEAD_STATES'], true) : $defaultLists['leadStates'];
    $leadSources = isset($settings['LEAD_SOURCES']) ? json_decode($settings['LEAD_SOURCES'], true) : $defaultLists['leadSources'];
    $leadCategories = isset($settings['LEAD_CATEGORIES']) ? json_decode($settings['LEAD_CATEGORIES'], true) : $defaultLists['leadCategories'];
    $divisions = isset($settings['DIVISIONS']) ? json_decode($settings['DIVISIONS'], true) : ($defaultLists['divisions'] ?? []);
    $divisionColors = (isset($settings['DIVISION_COLORS']) ? json_decode($settings['DIVISION_COLORS'], true) : []) ?: (object)[];
    // Every one of these is a map keyed by name on the client. A map the
    // client saved empty ({}) decodes to an empty PHP array here and would be
    // re-encoded as a JSON list ([]), landing in a Record<string,...> state as
    // an Array. `?: (object)[]` keeps the empty case an object on the way out.
    $leadStateColors = (isset($settings['LEAD_STATE_COLORS']) ? json_decode($settings['LEAD_STATE_COLORS'], true) : []) ?: (object)[];
    $leadSourceColors = (isset($settings['LEAD_SOURCE_COLORS']) ? json_decode($settings['LEAD_SOURCE_COLORS'], true) : []) ?: (object)[];
    $leadCategoryColors = (isset($settings['LEAD_CATEGORY_COLORS']) ? json_decode($settings['LEAD_CATEGORY_COLORS'], true) : []) ?: (object)[];
    // Permanent ids for the two lists a website form addresses by number
    // (`source_id` / `category_id` in /api/pipeline.php). Normalized on the way
    // out — as the client normalizes on the way in — so an install that has
    // never saved them still sees exactly the map the backend resolves against,
    // and the settings signature compares equal instead of pushing forever.
    // See ccrm_normalize_list_ids / normalizeListIds.
    $leadSourceIds = ccrm_normalize_list_ids(
        $leadSources,
        isset($settings['LEAD_SOURCE_IDS']) ? json_decode($settings['LEAD_SOURCE_IDS'], true) : []
    );
    $leadCategoryIds = ccrm_normalize_list_ids(
        $leadCategories,
        isset($settings['LEAD_CATEGORY_IDS']) ? json_decode($settings['LEAD_CATEGORY_IDS'], true) : []
    );
    $leadStageGroups = (isset($settings['LEAD_STAGE_GROUPS']) ? json_decode($settings['LEAD_STAGE_GROUPS'], true) : []) ?: (object)[];
    $leadStateParents = (isset($settings['LEAD_STATE_PARENTS']) ? json_decode($settings['LEAD_STATE_PARENTS'], true) : []) ?: (object)[];
    $leadStateFollowUp = (isset($settings['LEAD_STATE_FOLLOWUP']) ? json_decode($settings['LEAD_STATE_FOLLOWUP'], true) : []) ?: (object)[];
    // How many days a lead may sit in each pipeline phase before the app flags it.
    // Normalized on the way out so the client never has to defend against a
    // malformed blob, and so its own normalization compares equal to this one.
    $leadStateSla = ccrm_normalize_lead_state_sla(
        isset($settings['LEAD_STATE_SLA']) ? json_decode($settings['LEAD_STATE_SLA'], true) : null
    );
    // Who new leads are handed to when they arrive without an owner. Normalized
    // on the way out so the UI never has to defend against a malformed blob.
    $leadAssignment = ccrm_normalize_lead_assignment(
        isset($settings['LEAD_ASSIGNMENT']) ? json_decode($settings['LEAD_ASSIGNMENT'], true) : null
    );
    $leadAttributes = ccrm_normalize_lead_attributes(
        isset($settings['LEAD_ATTRIBUTES']) ? json_decode($settings['LEAD_ATTRIBUTES'], true) : null
    );
    // Whether every incoming lead is paired with a freshly created project, and
    // of which type. Normalized on the way out for the same reason.
    $projectAutoCreate = ccrm_normalize_project_auto_create(
        isset($settings['PROJECT_AUTO_CREATE']) ? json_decode($settings['PROJECT_AUTO_CREATE'], true) : null
    );
    // The project statuses (Settings → Project settings). Normalized on the way
    // out, so an install that never opened the editor gets the built-ins.
    $projectStatuses = ccrm_normalize_project_statuses(
        isset($settings['PROJECT_STATUSES']) ? json_decode($settings['PROJECT_STATUSES'], true) : null
    );
    // Settings → Price levels: the named price lists items carry a price for. Same contract.
    $priceLevels = ccrm_normalize_price_levels(
        isset($settings['PRICE_LEVELS']) ? json_decode($settings['PRICE_LEVELS'], true) : null
    );
    // The price-offer statuses (Price offers → Settings). Same contract.
    $offerStatuses = ccrm_normalize_offer_statuses(
        isset($settings['OFFER_STATUSES']) ? json_decode($settings['OFFER_STATUSES'], true) : null
    );
    // The one status list proformas and invoices share (Price offers → Settings). Same contract.
    $invoiceStatuses = ccrm_normalize_offer_statuses(
        isset($settings['INVOICE_STATUSES']) ? json_decode($settings['INVOICE_STATUSES'], true) : null,
        ccrm_default_invoice_status_defs()
    );
    // Order statuses (Settings → Orders). Null when never stored: the client
    // turns that into the built-in list, the same way a missing offer list does
    // on the server. An array is returned as stored and normalized client-side.
    $orderStatuses = isset($settings['ORDER_STATUSES']) ? json_decode($settings['ORDER_STATUSES'], true) : null;
    if (!is_array($orderStatuses)) {
        $orderStatuses = null;
    }
    // Settings → Tasks. Normalized on the way out for the same reason.
    $taskSettings = ccrm_normalize_task_settings(
        isset($settings['TASK_SETTINGS']) ? json_decode($settings['TASK_SETTINGS'], true) : null
    );
    $taskStates = isset($settings['TASK_STATES']) ? json_decode($settings['TASK_STATES'], true) : $defaultLists['taskStates'];
    $taskStateColors = isset($settings['TASK_STATE_COLORS']) ? json_decode($settings['TASK_STATE_COLORS'], true) : [];
    // An empty colour map would make every task state render in the same grey.
    // Fall back to the workflow palette keyed by whatever states are configured.
    if (!is_array($taskStateColors) || !$taskStateColors) {
        $taskStateColors = ccrm_default_task_state_colors(is_array($taskStates) ? $taskStates : []);
    }
    $taskStateTimerActions = ccrm_normalize_task_state_timer_actions(isset($settings['TASK_STATE_TIMER_ACTIONS']) ? json_decode($settings['TASK_STATE_TIMER_ACTIONS'], true) : null, is_array($taskStates) ? $taskStates : null);
    $integrationsConfig = isset($settings['INTEGRATIONS_CONFIG']) ? json_decode($settings['INTEGRATIONS_CONFIG'], true) : (object)[];
    // SECURITY: never send real secret values to the browser — mask them. The
    // frontend only needs to know a secret is set (e.g. "OpenAI configured");
    // the backend uses the real values server-side. Saving a masked field is a
    // no-op (see the POST merge below).
    if (is_array($integrationsConfig)) {
        $integrationsConfig = ccrm_decrypt_config_secrets($integrationsConfig, ccrm_integration_secret_keys());
        $integrationsConfig = ccrm_mask_secrets($integrationsConfig, ccrm_integration_secret_keys());
    }

    // Same treatment for the accounting connectors. The settings blob goes to
    // EVERY authenticated client on every sync, so an unmasked SuperFaktúra API
    // key / iDoklad client secret here was handed to every account in the CRM
    // regardless of role. The connectors read the real values server-side.
    $invoicingIntegrations = isset($settings['INVOICING_INTEGRATIONS'])
        ? json_decode($settings['INVOICING_INTEGRATIONS'], true)
        : null;
    if (is_array($invoicingIntegrations)) {
        $invoicingIntegrations = ccrm_decrypt_invoicing_secrets($invoicingIntegrations);
        $invoicingIntegrations = ccrm_mask_invoicing_secrets($invoicingIntegrations);
    }

    // Ticket workflow configuration (statuses, mailbox, canned replies) is edited
    // on Settings → Tickets, which general_config opens, and it is also part of
    // the ticket module. Withheld from everyone else: null is what the client
    // reads as "use defaults", and a settings save would then write those
    // defaults over the real configuration.
    $canSeeTicketConfig = $canTickets || ccrm_can($scope, 'general_config');
    $ticketStatuses = ($canSeeTicketConfig && isset($settings['TICKET_STATUSES'])) ? json_decode($settings['TICKET_STATUSES'], true) : null;
    if (!is_array($ticketStatuses)) {
        $ticketStatuses = null;
    }
    $ticketSettings = ($canSeeTicketConfig && isset($settings['TICKET_SETTINGS'])) ? json_decode($settings['TICKET_SETTINGS'], true) : null;
    if (is_array($ticketSettings)) {
        $ticketSettings = ccrm_decrypt_config_secrets($ticketSettings, ['imapPassword', 'openAiKey']);
        $ticketSettings = ccrm_mask_secrets($ticketSettings, ['imapPassword', 'openAiKey']);
    }

    // Fetch Meeting Notes (meeting_tasks pre-fetched in one query, grouped by meeting_id)
    $meetingNotes = [];
    if (ccrm_can($scope, 'meetings')) {
        try {
            $tasksByMeeting = [];
            $mtBulk = $pdo->query("SELECT * FROM `meeting_tasks`");
            while ($tr = $mtBulk->fetch()) {
                $tasksByMeeting[$tr['meeting_id']][] = [
                    'id' => $tr['id'],
                    'title' => $tr['title'],
                    'description' => $tr['description'] ?? '',
                    'startDate' => $tr['start_date'] ?? null,
                    'assignedUser' => $tr['assigned_user'] ?? '',
                    'dueDate' => $tr['due_date'] ?? '',
                    'priority' => $tr['priority'],
                    'status' => $tr['status']
                ];
            }

            $meetingsStmt = $pdo->query("SELECT * FROM `meeting_notes` ORDER BY `date` DESC, `created_at` DESC");
            while ($row = $meetingsStmt->fetch()) {
                $meetingId = $row['id'];
                $automatedTasks = $tasksByMeeting[$meetingId] ?? [];

                $aiSummary = json_decode($row['ai_summary_json'] ?? '{}', true);
                if (!isset($aiSummary['summary'])) {
                    $aiSummary = [
                        'summary' => $aiSummary['summary'] ?? '',
                        'actionItems' => $aiSummary['actionItems'] ?? [],
                        'sentiment' => $aiSummary['sentiment'] ?? 'neutral',
                        'topics' => $aiSummary['topics'] ?? []
                    ];
                }

                $meetingNotes[] = [
                    'id' => $meetingId,
                    'title' => $row['title'],
                    'date' => $row['date'],
                    'leadId' => $row['lead_id'] ?? '',
                    'leadName' => $row['lead_name'] ?? '',
                    'duration' => (int)$row['duration'],
                    'notes' => $row['notes'] ?? '[]',
                    'aiSummary' => $aiSummary,
                    'summaryGenerated' => (int)$row['summary_generated'] === 1,
                    'attachedLeads' => json_decode($row['attached_leads_json'] ?? '[]', true),
                    'attachedClients' => json_decode($row['attached_clients_json'] ?? '[]', true),
                    'attachedUsers' => json_decode($row['attached_users_json'] ?? '[]', true),
                    'automatedTasks' => $automatedTasks,
                    'archived' => isset($row['archived']) && (int)$row['archived'] === 1,
                    'audioFile' => $row['audio_file'] ?? null,
                    'transcription' => $row['transcription'] ?? null,
                    'automatedNotes' => $row['automated_notes'] ?? null
                ];
            }
        } catch (\Exception $e) {
            // Fallback
        }
    }

    // 3.5. Fetch Unified Universal Entries configurations & rows
    $unifiedEntries = [];
    $unifiedEntriesData = (object)[];
    if (ccrm_can($scope, 'unified_entries')) {
        $unifiedEntriesData = [];
        try {
            // Check if unified_entries table exists first (if database has not been initialized/migrated yet)
            $chkRegistry = $pdo->query("SHOW TABLES LIKE 'unified_entries'")->rowCount() > 0;
            if ($chkRegistry) {
                $ueStmt = $pdo->query("SELECT * FROM `unified_entries` ORDER BY `created_at` ASC");
                while ($row = $ueStmt->fetch()) {
                    $ueId = $row['id'];
                    $modules = json_decode($row['modules_json'] ?? '[]', true);
                    $folderModules = json_decode($row['folder_modules_json'] ?? '[]', true);
                    $unifiedEntries[] = [
                        'id' => $ueId,
                        'name' => $row['name'],
                        'entryName' => $row['entry_name'] ?? 'Entry',
                        'folderName' => $row['folder_name'] ?? 'Folder',
                        'icon' => $row['icon'],
                        'color' => $row['color'],
                        'modules' => $modules,
                        'folderModules' => $folderModules,
                        'foldersEnabled' => (int)$row['folders_enabled'] === 1,
                        'showFolderSummary' => isset($row['show_folder_summary']) ? ((int)$row['show_folder_summary'] === 1) : false,
                        'warningDays' => isset($row['warning_days']) ? (int)$row['warning_days'] : 0,
                        'archived' => (int)$row['archived'] === 1
                    ];

                    $safeId = preg_replace('/[^a-z0-9_]/', '', strtolower($ueId));
                    $tableName = "ue_" . $safeId;
                    
                    $chkTable = $pdo->query("SHOW TABLES LIKE '{$tableName}'")->rowCount() > 0;
                    if ($chkTable) {
                        $rowsStmt = $pdo->query("SELECT * FROM `{$tableName}` ORDER BY `created_at` ASC");
                        $ueRows = [];
                        while ($r = $rowsStmt->fetch()) {
                            $rowItem = [
                                'id' => $r['id'],
                                'parentId' => $r['parent_id'],
                                'isFolder' => (int)$r['is_folder'] === 1
                            ];
                            if (isset($r['title'])) {
                                $rowItem['title'] = $r['title'];
                            }
                            if (isset($r['due_date'])) {
                                $rowItem['dueDate'] = $r['due_date'];
                            }
                            if (isset($r['file_name'])) {
                                $rowItem['fileName'] = $r['file_name'];
                                $rowItem['fileSize'] = $r['file_size'];
                                $rowItem['fileType'] = $r['file_type'];
                                $rowItem['filePath'] = $r['file_path'];
                            }
                            if (isset($r['client_id'])) {
                                $rowItem['clientId'] = $r['client_id'];
                            }
                            if (isset($r['lead_id'])) {
                                $rowItem['leadId'] = $r['lead_id'];
                            }
                            if (isset($r['number_value'])) {
                                $rowItem['numberValue'] = (float)$r['number_value'];
                            }
                            if (isset($r['money_amount'])) {
                                $rowItem['moneyAmount'] = (float)$r['money_amount'];
                            }
                            // The currency is written whenever the money module is on,
                            // amount or not; a row saved as "USD, amount to be filled
                            // in" must not fall back to the default currency on reload.
                            if (isset($r['money_currency']) && $r['money_currency'] !== '') {
                                $rowItem['moneyCurrency'] = $r['money_currency'];
                            }
                            if (isset($r['warning_days'])) {
                                $rowItem['warningDays'] = (int)$r['warning_days'];
                            }
                            if (isset($r['icon'])) {
                                $rowItem['icon'] = $r['icon'];
                            }
                            $ueRows[] = $rowItem;
                        }
                        $unifiedEntriesData[$ueId] = $ueRows;
                    } else {
                        $unifiedEntriesData[$ueId] = [];
                    }
                }
            }
        } catch (\Exception $e) {
            // Fallback
        }
    }

    // 3.6. Fetch Custom Dynamic Dashboards
    $customDashboards = [];
    $canDashboard = ccrm_can($scope, 'dashboard');
    $canCustomDash = ccrm_can($scope, 'dashboard.custom');
    if ($canCustomDash || $canDashboard) {
        try {
            $dashStmt = $pdo->query("SELECT * FROM `custom_dashboards` ORDER BY `created_at` ASC");
            while ($row = $dashStmt->fetch()) {
                if (!$canCustomDash && ($row['id'] !== '__home__')) {
                    continue;
                }
                $customDashboards[] = [
                    'id' => $row['id'],
                    'name' => $row['name'],
                    'icon' => $row['icon'],
                    'color' => $row['color'],
                    'prompts' => json_decode($row['prompts_json'] ?? '[]', true),
                    'layout' => json_decode($row['layout_json'] ?? '{}', true),
                    'activeModel' => $row['active_model'],
                    'archived' => (int)$row['archived'] === 1
                ];
            }
        } catch (\Exception $e) {
            // Table doesn't exist yet or other query error
        }
    }

    // 3.7. Fetch Project Types & Projects
    $canProjects = ccrm_can($scope, 'projects');
    $projectTypes = [];
    $projects = [];
    if ($canProjects) {
        try {
            $ptStmt = $pdo->query("SELECT * FROM `project_types` ORDER BY `created_at` ASC");
            while ($row = $ptStmt->fetch(PDO::FETCH_ASSOC)) {
                $projectTypes[] = [
                    'id' => $row['id'],
                    'name' => $row['name'],
                    'description' => $row['description'] ?? '',
                    'icon' => $row['icon'],
                    'color' => $row['color'],
                    'attributes' => json_decode($row['attributes_json'] ?? '[]', true),
                    'hasTimeline' => (int)$row['has_timeline'] === 1,
                    'hasGantt' => (int)$row['has_gantt'] === 1,
                    'hasDeadline' => (int)($row['has_deadline'] ?? 0) === 1,
                    'hasInvoiceDate' => (int)($row['has_invoice_date'] ?? 0) === 1,
                    'deadlineWarningDays' => (int)($row['deadline_warning_days'] ?? 0),
                    'deadlineRequired' => (int)($row['deadline_required'] ?? 0) === 1,
                    'hasFiles' => (int)($row['has_files'] ?? 0) === 1,
                    'hasTickets' => (int)($row['has_tickets'] ?? 0) === 1,
                    'fileFields' => json_decode($row['file_fields_json'] ?? '[]', true) ?: [],
                    // How the projects list is laid out for this type. An empty
                    // array means "never arranged", which the client reads as the
                    // default set of columns.
                    'listColumns' => json_decode($row['list_columns_json'] ?? '[]', true) ?: [],
                    'timelineEventTypes' => json_decode($row['timeline_event_types_json'] ?? '[]', true),
                    'timelineAttributes' => json_decode($row['timeline_attributes_json'] ?? '[]', true)
                ];
            }

            // Column -> attribute id, per type, for reading proj_data_/proj_timeline_
            // rows back under the ids the client knows. See ccrm_attr_id_for_column().
            $attrIdByColumn = [];
            $tlAttrIdByColumn = [];
            foreach ($projectTypes as $ptItem) {
                $map = [];
                $defs = array_merge(
                    is_array($ptItem['attributes']) ? $ptItem['attributes'] : [],
                    is_array($ptItem['fileFields']) ? $ptItem['fileFields'] : []
                );
                foreach ($defs as $attrDef) {
                    if (!is_array($attrDef) || !isset($attrDef['id'])) continue;
                    $map[ccrm_attr_column((string)$attrDef['id'])] = (string)$attrDef['id'];
                }
                $attrIdByColumn[$ptItem['id']] = $map;

                // Timeline attributes live under each event type (the writer below
                // adds a column per timelineEventTypes[].attributes[]); the flat
                // timelineAttributes list is the older shape and is read too.
                $tlDefs = is_array($ptItem['timelineAttributes']) ? $ptItem['timelineAttributes'] : [];
                foreach ((is_array($ptItem['timelineEventTypes']) ? $ptItem['timelineEventTypes'] : []) as $evType) {
                    if (is_array($evType) && is_array($evType['attributes'] ?? null)) {
                        $tlDefs = array_merge($tlDefs, $evType['attributes']);
                    }
                }
                $tlMap = [];
                foreach ($tlDefs as $attrDef) {
                    if (!is_array($attrDef) || !isset($attrDef['id'])) continue;
                    $tlMap[ccrm_attr_column((string)$attrDef['id'])] = (string)$attrDef['id'];
                }
                $tlAttrIdByColumn[$ptItem['id']] = $tlMap;
            }

            // Fetch managers
            $managersByProject = [];
            $mgrStmt = $pdo->query("SELECT `project_id`, `user_id` FROM `project_managers`");
            while ($mgr = $mgrStmt->fetch(PDO::FETCH_ASSOC)) {
                $managersByProject[$mgr['project_id']][] = $mgr['user_id'];
            }
            // Fetch assigned employees (same shape as managers; the table may not exist yet on an old install)
            $employeesByProject = [];
            if ($pdo->query("SHOW TABLES LIKE 'project_employees'")->rowCount() > 0) {
                $empStmt = $pdo->query("SELECT `project_id`, `user_id` FROM `project_employees`");
                while ($emp = $empStmt->fetch(PDO::FETCH_ASSOC)) {
                    $employeesByProject[$emp['project_id']][] = $emp['user_id'];
                }
            }

            $projStmt = $pdo->query("SELECT * FROM `projects` ORDER BY `created_at` DESC, `id` DESC");
            while ($pRow = $projStmt->fetch(PDO::FETCH_ASSOC)) {
                $projId = $pRow['id'];
                $ptId = $pRow['project_type_id'];
                $safeId = preg_replace('/[^a-z0-9_]/', '', strtolower($ptId));
                
                $projectItem = [
                    'id' => $projId,
                    'projectTypeId' => $ptId,
                    'name' => $pRow['name'] ?? '',
                    'leadId' => $pRow['lead_id'] ?? null,
                    'clientId' => $pRow['client_id'] ?? null,
                    'status' => $pRow['status'],
                    'division' => $pRow['division'] ?? null,
                    // Star priority. NULL in the column means nobody ever rated this
                    // project; the client draws 0 and 'never rated' the same way, so
                    // both travel as 0 rather than as a null it would have to guard.
                    'rating' => isset($pRow['rating']) ? (int)$pRow['rating'] : 0,
                    'invoiceDate' => $pRow['invoice_date'] ?? null,
                    'completionDeadline' => $pRow['completion_deadline'] ?? null,
                    'delayReason' => $pRow['delay_reason'] ?? null,
                    'startDate' => $pRow['start_date'] ?? null,
                    'finishedAt' => $pRow['finished_at'] ?? null,
                    'createdAt' => $pRow['created_at'] ?? null,
                    'budget' => isset($pRow['budget']) ? (float)$pRow['budget'] : null,
                    'value' => isset($pRow['value']) ? (float)$pRow['value'] : null,
                    'hoursBudget' => isset($pRow['hours_budget']) ? (float)$pRow['hours_budget'] : null,
                    'billableRate' => isset($pRow['billable_rate']) ? (float)$pRow['billable_rate'] : null,
                    'isInternal' => isset($pRow['is_internal']) && (int)$pRow['is_internal'] === 1,
                    'contactPhone' => $pRow['contact_phone'] ?? null,
                    'contactEmail' => $pRow['contact_email'] ?? null,
                    'referralLeadId' => $pRow['referral_lead_id'] ?? null,
                    'acceptanceCriteria' => ccrm_scope_criteria_decode($pRow['acceptance_criteria_json'] ?? null),
                    'scopeApprovedAt' => ccrm_scope_ts_from_db($pRow['scope_approved_at'] ?? null),
                    'scopeApprovedBy' => $pRow['scope_approved_by'] ?? null,
                    'githubRepo' => $pRow['github_repo'] ?? null,
                    'githubBranch' => $pRow['github_branch'] ?? null,
                    'clickupLists' => ccrm_decode_clickup_lists($pRow['clickup_lists_json'] ?? null),
                    'customFileFields' => json_decode($pRow['custom_files_json'] ?? '[]', true) ?: [],
                    // Widget and public status-board settings. `ticketPublicHash` is the
                    // key to the public board, so it stays server-side without `tickets`.
                    'ticketWidgetEnabled' => $canTickets && isset($pRow['ticket_widget_enabled']) && (int)$pRow['ticket_widget_enabled'] === 1,
                    'ticketAllowedDomains' => $canTickets ? (json_decode($pRow['ticket_allowed_domains'] ?? '[]', true) ?: []) : [],
                    'ticketAllowedEmails' => $canTickets ? (json_decode($pRow['ticket_allowed_emails'] ?? '[]', true) ?: []) : [],
                    'ticketPublicHash' => $canTickets ? ($pRow['ticket_public_hash'] ?? null) : null,
                    'ticketWidgetConfig' => ($decodedWidgetCfg = json_decode($pRow['ticket_widget_config_json'] ?? '{}', true)) && is_array($decodedWidgetCfg) && $canTickets ? $decodedWidgetCfg : (object)[],
                    'ticketRetainer' => $canTickets && isset($decodedWidgetCfg['retainer']) && is_array($decodedWidgetCfg['retainer']) ? $decodedWidgetCfg['retainer'] : null,
                    'archived' => isset($pRow['archived']) && (int)$pRow['archived'] === 1,
                    'managers' => $managersByProject[$projId] ?? [],
                    'employees' => $employeesByProject[$projId] ?? [],
                    'data' => [],
                    'timeline' => [],
                    'gantt' => []
                ];

                // Fetch dynamic data
                $dataTable = "proj_data_" . $safeId;
                $chkData = $pdo->query("SHOW TABLES LIKE '{$dataTable}'")->rowCount() > 0;
                if ($chkData) {
                    $dStmt = $pdo->prepare("SELECT * FROM `{$dataTable}` WHERE `project_id` = ?");
                    $dStmt->execute([$projId]);
                    $dRow = $dStmt->fetch(PDO::FETCH_ASSOC);
                    if ($dRow) {
                        $parsedData = [];
                        $idByCol = $attrIdByColumn[$ptId] ?? [];
                        foreach ($dRow as $col => $val) {
                            if (str_starts_with($col, 'attr_')) {
                                $parsedData[ccrm_attr_id_for_column($idByCol, $col)] = ccrm_decode_attr_value($val);
                            }
                        }
                        $projectItem['data'] = $parsedData;
                    }
                }

                 // Fetch timeline
                 $timelineTable = "proj_timeline_" . $safeId;
                 $chkTimeline = $pdo->query("SHOW TABLES LIKE '{$timelineTable}'")->rowCount() > 0;
                 if ($chkTimeline) {
                     $tStmt = $pdo->prepare("SELECT * FROM `{$timelineTable}` WHERE `project_id` = ? ORDER BY `timestamp` ASC");
                     $tStmt->execute([$projId]);
                     while ($tRow = $tStmt->fetch(PDO::FETCH_ASSOC)) {
                         $parsedTeData = [];
                         $tlIdByCol = $tlAttrIdByColumn[$ptId] ?? [];
                         foreach ($tRow as $col => $val) {
                             if (str_starts_with($col, 'attr_')) {
                                 $parsedTeData[ccrm_attr_id_for_column($tlIdByCol, $col)] = ccrm_decode_attr_value($val);
                             }
                         }
                         $projectItem['timeline'][] = [
                             'id' => $tRow['id'],
                             'type' => $tRow['type'],
                             'eventType' => $tRow['event_type'] ?? null,
                             'timestamp' => $tRow['timestamp'],
                             'title' => $tRow['title'],
                             'content' => $tRow['content'],
                             'data' => $parsedTeData
                         ];
                     }
                 }

                // Fetch gantt
                $ganttTable = "proj_gantt_" . $safeId;
                $chkGantt = $pdo->query("SHOW TABLES LIKE '{$ganttTable}'")->rowCount() > 0;
                if ($chkGantt) {
                    $gStmt = $pdo->prepare("SELECT * FROM `{$ganttTable}` WHERE `project_id` = ?");
                    $gStmt->execute([$projId]);
                    while ($gRow = $gStmt->fetch(PDO::FETCH_ASSOC)) {
                        $projectItem['gantt'][] = [
                            'id' => $gRow['id'],
                            'title' => $gRow['title'],
                            'contactId' => $gRow['contact_id'],
                            'startDate' => $gRow['start_date'],
                            'endDate' => $gRow['end_date'],
                            'progress' => (int)$gRow['progress']
                        ];
                    }
                }

                $projects[] = $projectItem;
            }
            $projects = ccrm_filter_projects_by_scope($projects, $scope);

        } catch (\Exception $e) {
            // Fallback if tables don't exist
        }
    }

    // 3.7. Fetch Warehouse Data (Warehouses, Suppliers, Items, Stock, Batches, Movements)
    $warehouses = [];
    $suppliers = [];
    $warehouseItems = [];
    $warehouseStock = [];
    $warehouseBatches = [];
    $warehouseMovements = [];

    if (ccrm_can($scope, 'warehouse')) {
        try {
            if ($pdo->query("SHOW TABLES LIKE 'warehouses'")->rowCount() > 0) {
                $whStmt = $pdo->query("SELECT * FROM `warehouses` ORDER BY `name` ASC");
                while ($row = $whStmt->fetch()) {
                    $warehouses[] = [
                        'id' => $row['id'],
                        'name' => $row['name'],
                        'code' => $row['code'],
                        'address' => $row['address'],
                        'managerUserId' => $row['manager_user_id'],
                        'isDefault' => (int)$row['is_default'] === 1,
                        'createdAt' => $row['created_at'],
                    ];
                }
            }

            if ($pdo->query("SHOW TABLES LIKE 'suppliers'")->rowCount() > 0) {
                $supStmt = $pdo->query("SELECT * FROM `suppliers` ORDER BY `name` ASC");
                while ($row = $supStmt->fetch()) {
                    $suppliers[] = [
                        'id' => $row['id'],
                        'name' => $row['name'],
                        'companyId' => $row['company_id'],
                        'taxId' => $row['tax_id'],
                        'vatId' => $row['vat_id'],
                        'street' => $row['street'],
                        'city' => $row['city'],
                        'postalCode' => $row['postal_code'],
                        'country' => $row['country'] ?? 'Slovakia',
                        'email' => $row['email'],
                        'phone' => $row['phone'],
                        'website' => $row['website'],
                        'iban' => $row['iban'],
                        'swift' => $row['swift'],
                        'paymentDueDays' => (int)($row['payment_due_days'] ?? 14),
                        'notes' => $row['notes'],
                        'contacts' => json_decode($row['contacts_json'] ?? '[]', true) ?: [],
                        'createdAt' => $row['created_at'],
                    ];
                }
            }

            if ($pdo->query("SHOW TABLES LIKE 'warehouse_items'")->rowCount() > 0) {
                // One price per (item, price level), read in a single pass.
                $itemLevelPrices = [];
                if ($pdo->query("SHOW TABLES LIKE 'warehouse_item_prices'")->rowCount() > 0) {
                    foreach ($pdo->query("SELECT `item_id`, `price_level_id`, `price` FROM `warehouse_item_prices`") as $pr) {
                        $itemLevelPrices[$pr['item_id']][$pr['price_level_id']] = (float)$pr['price'];
                    }
                }
                $itemStmt = $pdo->query("SELECT * FROM `warehouse_items` ORDER BY `name` ASC");
                while ($row = $itemStmt->fetch()) {
                    $altCodes = isset($row['alt_codes_json']) && $row['alt_codes_json'] !== '' ? json_decode($row['alt_codes_json'], true) : [];
                    $warehouseItems[] = [
                        'id' => $row['id'],
                        'sku' => $row['sku'],
                        'barcode' => $row['barcode'],
                        'name' => $row['name'],
                        'description' => $row['description'],
                        'category' => $row['category'],
                        'unit' => $row['unit'] ?? 'ks',
                        'minStock' => (float)($row['min_stock'] ?? 0),
                        'optimalStock' => (float)($row['optimal_stock'] ?? 0),
                        'defaultLocation' => $row['default_location'],
                        'hasExpiration' => (int)$row['has_expiration'] === 1,
                        'imageUrl' => $row['image_url'],
                        'defaultSellPrice' => (float)($row['default_sell_price'] ?? 0),
                        'avgPurchasePrice' => (float)($row['avg_purchase_price'] ?? 0),
                        'lastPurchasePrice' => (float)($row['last_purchase_price'] ?? 0),
                        'vatRate' => isset($row['vat_rate']) ? (float)$row['vat_rate'] : null,
                        // An empty map must travel as {} (an empty PHP array encodes as []).
                        'priceLevels' => ($itemLevelPrices[$row['id']] ?? []) ?: (object)[],
                        'packQuantity' => isset($row['pack_quantity']) ? (float)$row['pack_quantity'] : null,
                        'packUnit' => $row['pack_unit'] ?? null,
                        'externalSource' => $row['external_source'] ?? null,
                        'externalId' => $row['external_id'] ?? null,
                        'altCodes' => is_array($altCodes) ? array_values($altCodes) : [],
                        'weightKg' => isset($row['weight_kg']) ? (float)$row['weight_kg'] : null,
                        'createdAt' => $row['created_at'],
                    ];
                }
            }

            if ($pdo->query("SHOW TABLES LIKE 'warehouse_stock'")->rowCount() > 0) {
                $stockStmt = $pdo->query("SELECT * FROM `warehouse_stock`");
                while ($row = $stockStmt->fetch()) {
                    // Synthetic id: the table's key is (warehouse_id, item_id). Without an id
                    // the client's delta diff cannot track a row and re-sends the whole
                    // stock table as absolute quantities on every push, reverting
                    // concurrent changes (MCP, other tabs). Same format as stockRowId()
                    // in src/utils/syncDiff.ts. Writes ignore it.
                    $warehouseStock[] = [
                        'warehouseId' => $row['warehouse_id'],
                        'itemId' => $row['item_id'],
                        'quantity' => (float)($row['quantity'] ?? 0),
                        'reservedQuantity' => (float)($row['reserved_quantity'] ?? 0),
                        'location' => $row['location'],
                        'id' => $row['warehouse_id'] . ':' . $row['item_id'],
                    ];
                }
            }

            if ($pdo->query("SHOW TABLES LIKE 'warehouse_batches'")->rowCount() > 0) {
                $batchStmt = $pdo->query("SELECT * FROM `warehouse_batches` ORDER BY `expiration_date` ASC");
                while ($row = $batchStmt->fetch()) {
                    $warehouseBatches[] = [
                        'id' => $row['id'],
                        'itemId' => $row['item_id'],
                        'warehouseId' => $row['warehouse_id'],
                        'batchNumber' => $row['batch_number'],
                        'expirationDate' => $row['expiration_date'],
                        'initialQuantity' => (float)($row['initial_quantity'] ?? 0),
                        'currentQuantity' => (float)($row['current_quantity'] ?? 0),
                        'purchasePrice' => (float)($row['purchase_price'] ?? 0),
                        'createdAt' => $row['created_at'],
                    ];
                }
            }

            if ($pdo->query("SHOW TABLES LIKE 'warehouse_movements'")->rowCount() > 0) {
                $movStmt = $pdo->query("SELECT * FROM `warehouse_movements` ORDER BY `issued_at` DESC, `created_at` DESC");
                $movementsMap = [];
                while ($row = $movStmt->fetch()) {
                    $movId = $row['id'];
                    $movementsMap[$movId] = [
                        'id' => $movId,
                        'documentNumber' => $row['document_number'],
                        'type' => $row['type'],
                        'status' => $row['status'],
                        'warehouseId' => $row['warehouse_id'],
                        'targetWarehouseId' => $row['target_warehouse_id'],
                        'supplierId' => $row['supplier_id'],
                        'leadId' => $row['lead_id'],
                        'totalCostValue' => (float)($row['total_cost_value'] ?? 0),
                        'totalSellValue' => (float)($row['total_sell_value'] ?? 0),
                        'totalProfitValue' => (float)($row['total_profit_value'] ?? 0),
                        'createdBy' => $row['created_by'],
                        'note' => $row['note'],
                        'fileName' => $row['file_name'],
                        'filePath' => $row['file_path'],
                        'issuedAt' => $row['issued_at'],
                        'createdAt' => $row['created_at'],
                        'items' => [],
                    ];
                }

                if (!empty($movementsMap) && $pdo->query("SHOW TABLES LIKE 'warehouse_movement_items'")->rowCount() > 0) {
                    $itemsStmt = $pdo->query("SELECT * FROM `warehouse_movement_items` ORDER BY `id` ASC");
                    while ($itemRow = $itemsStmt->fetch()) {
                        $mId = $itemRow['movement_id'];
                        if (isset($movementsMap[$mId])) {
                            $movementsMap[$mId]['items'][] = [
                                'id' => $itemRow['id'],
                                'movementId' => $mId,
                                'itemId' => $itemRow['item_id'],
                                'batchId' => $itemRow['batch_id'],
                                'quantity' => (float)($itemRow['quantity'] ?? 0),
                                'unitPurchasePrice' => (float)($itemRow['unit_purchase_price'] ?? 0),
                                'unitSellPrice' => (float)($itemRow['unit_sell_price'] ?? 0),
                                'totalPrice' => (float)($itemRow['total_price'] ?? 0),
                                'expirationDate' => $itemRow['expiration_date'],
                                'note' => $itemRow['note'],
                            ];
                        }
                    }
                }
                $warehouseMovements = array_values($movementsMap);
            }
        } catch (\Throwable $e) {
            error_log('[ccrm sync] warehouse fetch error: ' . $e->getMessage());
        }
    }

    // 3.8. Fetch Financial Categories and Records, Invoices & Price Offers
    $financialCategories = [];
    $clientCategories = [];
    $clientContacts = [];
    $offerCategories = [];
    $financialRecords = [];
    $invoicesOffers = [];
    $aiCustomTemplates = [];
    try {
        if ((ccrm_can($scope, 'financial') || ccrm_can($scope, 'employees.salaries')) && $pdo->query("SHOW TABLES LIKE 'financial_categories'")->rowCount() > 0) {
            $fcStmt = $pdo->query("SELECT * FROM `financial_categories` ORDER BY `level` ASC, `sort_order` ASC, `name` ASC");
            while ($row = $fcStmt->fetch()) {
                $financialCategories[] = [
                    'id' => $row['id'],
                    'type' => $row['type'],
                    'name' => $row['name'],
                    'parentId' => $row['parent_id'],
                    'level' => (int)($row['level'] ?? 1),
                    'sortOrder' => (int)($row['sort_order'] ?? 0),
                    'color' => $row['color'],
                    'icon' => $row['icon'],
                    'createdAt' => $row['created_at'],
                    'updatedAt' => $row['updated_at'],
                ];
            }
        }

        // Customer categories (Clients → Categories): the finance tree's shape
        // without the income/expense type.
        if ((ccrm_can($scope, 'clients') || ccrm_can($scope, 'leads')) && $pdo->query("SHOW TABLES LIKE 'client_categories'")->rowCount() > 0) {
            $ccStmt = $pdo->query("SELECT * FROM `client_categories` ORDER BY `level` ASC, `sort_order` ASC, `name` ASC");
            while ($row = $ccStmt->fetch()) {
                $clientCategories[] = [
                    'id' => $row['id'],
                    'name' => $row['name'],
                    'parentId' => $row['parent_id'],
                    'level' => (int)($row['level'] ?? 1),
                    'sortOrder' => (int)($row['sort_order'] ?? 0),
                    'color' => $row['color'],
                    'icon' => $row['icon'],
                    'createdAt' => $row['created_at'],
                    'updatedAt' => $row['updated_at'],
                ];
            }
        }

        // Company & standalone personal contacts (separate from `leads`)
        if (ccrm_can($scope, 'clients') || ccrm_can($scope, 'leads')) {
            require_once __DIR__ . '/api/client_contacts_lib.php';
            $clientContacts = ccrm_sync_fetch_client_contacts($pdo);
        }

        // Price-offer categories (Settings → Offers & invoicing): the same shape as
        // the customer tree, gated like the offers they file.
        if (ccrm_can($scope, 'invoices') && $pdo->query("SHOW TABLES LIKE 'offer_categories'")->rowCount() > 0) {
            $ocStmt = $pdo->query("SELECT * FROM `offer_categories` ORDER BY `level` ASC, `sort_order` ASC, `name` ASC");
            while ($row = $ocStmt->fetch()) {
                $offerCategories[] = [
                    'id' => $row['id'],
                    'name' => $row['name'],
                    'parentId' => $row['parent_id'],
                    'level' => (int)($row['level'] ?? 1),
                    'sortOrder' => (int)($row['sort_order'] ?? 0),
                    'color' => $row['color'],
                    'icon' => $row['icon'],
                    'createdAt' => $row['created_at'],
                    'updatedAt' => $row['updated_at'],
                ];
            }
        }

        if (ccrm_can($scope, 'financial') && $pdo->query("SHOW TABLES LIKE 'financial_records'")->rowCount() > 0) {
            $canSeeSalaries = ccrm_can($scope, 'employees.salaries');
            $frStmt = $pdo->query("SELECT * FROM `financial_records` ORDER BY `issue_date` DESC, `created_at` DESC");
            while ($row = $frStmt->fetch()) {
                $title = $row['title'];
                $description = $row['description'];
                if (!$canSeeSalaries && ccrm_is_salary_finance_row($row)) {
                    $anon = ccrm_anonymise_salary_finance_row($row);
                    $title = $anon['title'];
                    $description = $anon['description'];
                }

                $financialRecords[] = [
                    'id' => $row['id'],
                    'type' => $row['type'],
                    'subtype' => $row['subtype'] ?? 'regular',
                    'title' => $title,
                    'description' => $description,
                    'categoryId' => $row['category_id'],
                    'categoryPath' => $row['category_path'],
                    'amountPlanned' => (float)($row['amount_planned'] ?? 0),
                    'amountReal' => (float)($row['amount_real'] ?? 0),
                    'currency' => $row['currency'] ?? 'EUR',
                    'status' => $row['status'] ?? 'planned',
                    'issueDate' => $row['issue_date'],
                    'dueDate' => $row['due_date'],
                    'paidDate' => $row['paid_date'],
                    'paymentMethod' => $row['payment_method'],
                    'isRecurring' => (int)($row['is_recurring'] ?? 0) === 1,
                    'recurringFrequency' => $row['recurring_frequency'],
                    'recurringConfig' => !empty($row['recurring_config_json']) ? json_decode($row['recurring_config_json'], true) : null,
                    'recurringStartDate' => $row['recurring_start_date'],
                    'recurringEndDate' => $row['recurring_end_date'],
                    'recurringPlannedEndDate' => $row['recurring_planned_end_date'] ?? null,
                    'recurringAmountHistory' => !empty($row['recurring_amount_history_json']) ? json_decode($row['recurring_amount_history_json'], true) : null,
                    'recurringSkippedDates' => !empty($row['recurring_skipped_dates_json']) ? json_decode($row['recurring_skipped_dates_json'], true) : null,
                    'recurringSourceId' => $row['recurring_source_id'] ?? null,
                    'recurringOccurrenceDate' => $row['recurring_occurrence_date'] ?? null,
                    'recurringMaterializedThrough' => $row['recurring_materialized_through'] ?? null,
                    'projectId' => $row['project_id'],
                    'clientId' => $row['client_id'],
                    'invoiceNumber' => $row['invoice_number'],
                    'taxRate' => (float)($row['tax_rate'] ?? 20),
                    'attachments' => !empty($row['attachments_json']) ? json_decode($row['attachments_json'], true) : [],
                    'createdBy' => $row['created_by'],
                    'createdAt' => $row['created_at'],
                    'updatedAt' => $row['updated_at'],
                ];
            }
        }

        if (ccrm_can($scope, 'invoices') && $pdo->query("SHOW TABLES LIKE 'invoices_offers'")->rowCount() > 0) {
            $ioStmt = $pdo->query("SELECT * FROM `invoices_offers` ORDER BY `issued_at` DESC, `created_at` DESC");
            $allItemsStmt = $pdo->query("SELECT * FROM `invoice_offer_items`");
            $itemsByIo = [];
            while ($itemRow = $allItemsStmt->fetch()) {
                $itemsByIo[$itemRow['invoice_offer_id']][] = [
                    'id' => $itemRow['id'],
                    'warehouseItemId' => $itemRow['warehouse_item_id'],
                    'sku' => $itemRow['sku'],
                    'name' => $itemRow['name'],
                    'description' => $itemRow['description'],
                    'quantity' => (float)$itemRow['quantity'],
                    'unit' => $itemRow['unit'],
                    'unitPrice' => (float)$itemRow['unit_price'],
                    'vatRate' => (float)$itemRow['vat_rate'],
                    'discountPct' => (float)$itemRow['discount_pct'],
                    'totalPrice' => (float)$itemRow['total_price'],
                ];
            }

            while ($row = $ioStmt->fetch()) {
                $invoicesOffers[] = [
                    'id' => $row['id'],
                    'documentNumber' => $row['document_number'],
                    'type' => $row['type'],
                    'mode' => $row['mode'],
                    'externalProvider' => $row['external_provider'],
                    'externalId' => $row['external_id'],
                    'externalPdfUrl' => $row['external_pdf_url'],
                    'leadId' => $row['lead_id'],
                    'clientId' => $row['client_id'],
                    'clientName' => $row['client_name'],
                    'clientEmail' => $row['client_email'],
                    'clientPhone' => $row['client_phone'],
                    'clientStreet' => $row['client_street'],
                    'clientCity' => $row['client_city'],
                    'clientPostalCode' => $row['client_postal_code'],
                    'clientCountry' => $row['client_country'],
                    'clientIco' => $row['client_ico'],
                    'clientDic' => $row['client_dic'],
                    'clientIcdph' => $row['client_icdph'],
                    'title' => $row['title'],
                    'subject' => $row['subject'],
                    'location' => $row['location'],
                    'greetingNote' => $row['greeting_note'],
                    'introNote' => $row['intro_note'],
                    'uspCards' => !empty($row['usp_cards_json']) ? json_decode($row['usp_cards_json'], true) : [],
                    'customFields' => ($cf = ccrm_offer_custom_field_values($row['custom_fields_json'] ?? null)) ? $cf : null,
                    'reassuranceNote' => $row['reassurance_note'],
                    'items' => $itemsByIo[$row['id']] ?? [],
                    'subtotal' => (float)$row['subtotal'],
                    'vatAmount' => (float)$row['vat_amount'],
                    'totalPrice' => (float)$row['total_price'],
                    'priceRangeMin' => $row['price_range_min'] !== null ? (float)$row['price_range_min'] : null,
                    'priceRangeMax' => $row['price_range_max'] !== null ? (float)$row['price_range_max'] : null,
                    'currency' => $row['currency'] ?? 'EUR',
                    'durationText' => $row['duration_text'],
                    'startDateText' => $row['start_date_text'],
                    'warrantyText' => $row['warranty_text'],
                    'nextStepsNote' => $row['next_steps_note'],
                    'closingNote' => $row['closing_note'],
                    'signOffTeam' => $row['sign_off_team'],
                    'customTemplateId' => $row['custom_template_id'],
                    'customTemplateStyle' => !empty($row['custom_template_style_json']) ? json_decode($row['custom_template_style_json'], true) : null,
                    'categoryId' => $row['category_id'] ?? null,
                    'status' => $row['status'],
                    'statusChangedAt' => $row['status_changed_at'] ?? null,
                    'issuedAt' => $row['issued_at'],
                    'validUntil' => $row['valid_until'],
                    'dueDate' => $row['due_date'],
                    'fileName' => $row['file_name'],
                    'filePath' => $row['file_path'],
                    'createdBy' => $row['created_by'],
                    'createdAt' => $row['created_at'],
                    'updatedAt' => $row['updated_at'],
                ];
            }
        }

        if ((ccrm_can($scope, 'invoices') || ccrm_can($scope, 'general_config')) && $pdo->query("SHOW TABLES LIKE 'ai_custom_templates'")->rowCount() > 0) {
            $actStmt = $pdo->query("SELECT * FROM `ai_custom_templates` ORDER BY `created_at` DESC");
            while ($row = $actStmt->fetch()) {
                $aiCustomTemplates[] = [
                    'id' => $row['id'],
                    'name' => $row['name'],
                    'description' => $row['description'],
                    'sourcePdfUrl' => $row['source_pdf_url'],
                    'sourcePdfName' => $row['source_pdf_name'],
                    'colors' => json_decode($row['colors_json'] ?? '{}', true),
                    'typography' => json_decode($row['typography_json'] ?? '{}', true),
                    'sectionsOrder' => json_decode($row['sections_order_json'] ?? '[]', true),
                    'customBannerText' => $row['custom_banner_text'],
                    'badgeStyle' => $row['badge_style'] ?? 'rounded',
                    // NULL for a template generated before the variants existed.
                    'layout' => isset($row['layout_json']) && $row['layout_json'] !== '' ? json_decode($row['layout_json'], true) : null,
                    'document' => (isset($row['document_json']) && $row['document_json'] !== '' && ($doc = json_decode($row['document_json'], true)) && is_array($doc)) ? $doc : null,
                    'createdAt' => $row['created_at'],
                ];
            }
        }
    } catch (\Throwable $e) {
        error_log('[ccrm sync] financial/invoicing fetch error: ' . $e->getMessage());
    }

    $employees = [];
    $employeeSalaries = [];
    $employeeVacations = [];
    $employeeSettings = null;
    try {
        if (ccrm_can($scope, 'employees') && $pdo->query("SHOW TABLES LIKE 'employees'")->rowCount() > 0) {
            $empStmt = $pdo->query("SELECT * FROM `employees` ORDER BY `name` ASC");
            while ($row = $empStmt->fetch()) {
                $rawEmp = [
                    'id' => $row['id'],
                    'name' => $row['name'],
                    'firstName' => $row['first_name'] ?? null,
                    'lastName' => $row['last_name'] ?? null,
                    'kind' => $row['kind'] ?? 'employee',
                    'contractorType' => $row['contractor_type'] ?? null,
                    'companyId' => $row['company_id'] ?? null,
                    'taxId' => $row['tax_id'] ?? null,
                    'vatId' => $row['vat_id'] ?? null,
                    'position' => $row['position'] ?? null,
                    'department' => $row['department'] ?? null,
                    'pin' => $row['pin'],
                    'email' => $row['email'],
                    'phone' => $row['phone'],
                    'addressStreet' => $row['address_street'],
                    'addressCity' => $row['address_city'],
                    'addressZip' => $row['address_zip'],
                    'addressCountry' => $row['address_country'] ?? 'Slovakia',
                    'workCountry' => $row['work_country'] ?? null,
                    'hoursPerDay' => isset($row['hours_per_day']) ? (float)$row['hours_per_day'] : null,
                    'salaryType' => $row['salary_type'] ?? 'monthly',
                    'salaryAmount' => (float)($row['salary_amount'] ?? 0),
                    'salaryDueDay' => $row['salary_due_day'] !== null ? (int)$row['salary_due_day'] : null,
                    'vacationAllowances' => !empty($row['vacation_allowances_json']) ? json_decode($row['vacation_allowances_json'], true) : (object)[],
                    'timeTrackingProvider' => $row['time_tracking_provider'] ?? 'toggl',
                    'timeTrackingUserId' => $row['time_tracking_user_id'],
                    'timeTrackingUserName' => $row['time_tracking_user_name'],
                    'autoExpense' => (int)($row['auto_expense'] ?? 0) === 1,
                    'expenseCategoryId' => $row['expense_category_id'],
                    'files' => !empty($row['files_json']) ? json_decode($row['files_json'], true) : [],
                    'isActive' => (int)($row['is_active'] ?? 1) === 1,
                    'userId' => $row['user_id'] ?? null,
                    'notes' => $row['notes'],
                    'createdAt' => $row['created_at'],
                    'updatedAt' => $row['updated_at'],
                ];
                $projected = ccrm_project_employee_row($rawEmp, $scope);
                if ($projected !== null) {
                    $employees[] = $projected;
                }
            }
        }
        if (ccrm_can($scope, 'employees') && ccrm_can($scope, 'employees.salaries') && $pdo->query("SHOW TABLES LIKE 'employee_salaries'")->rowCount() > 0) {
            $salStmt = $pdo->query("SELECT * FROM `employee_salaries` ORDER BY `year` DESC, `period_number` DESC");
            while ($row = $salStmt->fetch()) {
                $employeeSalaries[] = [
                    'id' => $row['id'],
                    'employeeId' => $row['employee_id'],
                    'periodType' => $row['period_type'] ?? 'monthly',
                    'periodKey' => $row['period_key'],
                    'year' => (int)$row['year'],
                    'periodNumber' => (int)$row['period_number'],
                    'items' => !empty($row['items_json']) ? json_decode($row['items_json'], true) : [],
                    'totalSalary' => (float)($row['total_salary'] ?? 0),
                    'totalPaid' => (float)($row['total_paid'] ?? 0),
                    'laborCost' => isset($row['labor_cost']) ? (float)$row['labor_cost'] : null,
                    'netPay' => isset($row['net_pay']) ? (float)$row['net_pay'] : null,
                    'status' => $row['status'] ?? 'pending',
                    'dueDate' => $row['due_date'],
                    'paymentDate' => $row['payment_date'],
                    'paymentMethod' => $row['payment_method'] ?? 'bank_transfer',
                    'financialRecordId' => $row['financial_record_id'],
                    'note' => $row['note'],
                    // Absent (not null) before the column exists, so the client falls back to the status
                    ...(array_key_exists('closed_at', $row) ? ['closedAt' => $row['closed_at'], 'closedBy' => $row['closed_by'] ?? null] : []),
                    'createdAt' => $row['created_at'],
                    'updatedAt' => $row['updated_at'],
                ];
            }
        }
        if (ccrm_can($scope, 'employees') && ccrm_can($scope, 'employees.vacations') && $pdo->query("SHOW TABLES LIKE 'employee_vacations'")->rowCount() > 0) {
            $vacStmt = $pdo->query("SELECT * FROM `employee_vacations` ORDER BY `start_date` DESC");
            while ($row = $vacStmt->fetch()) {
                $employeeVacations[] = [
                    'id' => $row['id'],
                    'employeeId' => $row['employee_id'],
                    'vacationTypeId' => $row['vacation_type_id'],
                    'startDate' => $row['start_date'],
                    'endDate' => $row['end_date'],
                    'daysCount' => (float)($row['days_count'] ?? 1.0),
                    'status' => $row['status'] ?? 'approved',
                    'note' => $row['note'],
                    'approvedBy' => $row['approved_by'],
                    'createdAt' => $row['created_at'],
                    'updatedAt' => $row['updated_at'],
                ];
            }
        }
        if (isset($settings['EMPLOYEE_SETTINGS'])) {
            $rawEmpSettings = json_decode($settings['EMPLOYEE_SETTINGS'], true);
            $employeeSettings = ccrm_project_employee_settings($rawEmpSettings, $scope);
        }

        $orders = [];
        if (ccrm_can($scope, 'orders') && $pdo->query("SHOW TABLES LIKE 'orders'")->rowCount() > 0) {
            $orderStmt = $pdo->query("SELECT * FROM `orders` ORDER BY `order_date` DESC, `created_at` DESC");
            $itemsByOrder = [];
            if ($pdo->query("SHOW TABLES LIKE 'order_items'")->rowCount() > 0) {
                $allItemsStmt = $pdo->query("SELECT * FROM `order_items` ORDER BY `sort_order` ASC");
                while ($itemRow = $allItemsStmt->fetch()) {
                    $itemsByOrder[$itemRow['order_id']][] = [
                        'id' => $itemRow['id'],
                        'orderId' => $itemRow['order_id'],
                        'itemType' => $itemRow['item_type'] ?? 'product',
                        'itemId' => $itemRow['item_id'],
                        'sku' => $itemRow['sku'],
                        'ean' => $itemRow['ean'] ?? null,
                        'name' => $itemRow['name'],
                        'variantTitle' => $itemRow['variant_title'] ?? null,
                        'quantity' => (float)$itemRow['quantity'],
                        'unit' => $itemRow['unit'] ?? 'ks',
                        'unitPrice' => (float)$itemRow['unit_price'],
                        'discountPercent' => (float)($itemRow['discount_percent'] ?? 0.0),
                        'taxRate' => (float)($itemRow['tax_rate'] ?? 20.0),
                        'totalNetAmount' => (float)($itemRow['total_net_amount'] ?? 0.0),
                        'totalGrossAmount' => (float)($itemRow['total_gross_amount'] ?? 0.0),
                        'fulfilledQuantity' => (float)($itemRow['fulfilled_quantity'] ?? 0.0),
                        'serviceCode' => $itemRow['service_code'] ?? null,
                        'notes' => $itemRow['notes'],
                        'sortOrder' => (int)($itemRow['sort_order'] ?? 0),
                    ];
                }
            }
            while ($row = $orderStmt->fetch()) {
                $orders[] = [
                    'id' => $row['id'],
                    'orderNumber' => $row['order_number'],
                    'type' => $row['type'],
                    'status' => $row['status'],
                    'customerType' => $row['customer_type'] ?? 'client',
                    'clientId' => $row['client_id'],
                    'supplierId' => $row['supplier_id'],
                    'projectId' => $row['project_id'] ?? null,
                    'guest' => [
                        'name' => $row['guest_name'],
                        'email' => $row['guest_email'],
                        'phone' => $row['guest_phone'],
                        'company' => $row['guest_company'],
                        'ico' => $row['guest_ico'],
                        'dic' => $row['guest_dic'],
                        'icDph' => $row['guest_ic_dph'],
                    ],
                    'delivery' => [
                        'recipient' => $row['delivery_recipient'],
                        'street' => $row['delivery_street'],
                        'city' => $row['delivery_city'],
                        'zip' => $row['delivery_zip'],
                        'country' => $row['delivery_country'] ?? 'SK',
                        'phone' => $row['delivery_phone'],
                        'notes' => $row['delivery_notes'],
                    ],
                    'shippingMethod' => $row['shipping_method'],
                    'shippingPickupPointId' => $row['shipping_pickup_point_id'],
                    'shippingTrackingNumber' => $row['shipping_tracking_number'],
                    'billing' => [
                        'name' => $row['billing_name'],
                        'street' => $row['billing_street'],
                        'city' => $row['billing_city'],
                        'zip' => $row['billing_zip'],
                        'country' => $row['billing_country'] ?? 'SK',
                        'ico' => $row['billing_ico'],
                        'dic' => $row['billing_dic'],
                        'icDph' => $row['billing_ic_dph'],
                    ],
                    'paymentMethod' => $row['payment_method'],
                    'paymentStatus' => $row['payment_status'] ?? 'unpaid',
                    'paidAt' => $row['paid_at'],
                    'paymentReference' => $row['payment_reference'],
                    'currency' => $row['currency'] ?? 'EUR',
                    'itemsNetAmount' => (float)($row['items_net_amount'] ?? 0.0),
                    'servicesNetAmount' => (float)($row['services_net_amount'] ?? 0.0),
                    'totalNetAmount' => (float)($row['total_net_amount'] ?? 0.0),
                    'totalTaxAmount' => (float)($row['total_tax_amount'] ?? 0.0),
                    'totalGrossAmount' => (float)($row['total_gross_amount'] ?? 0.0),
                    'orderDate' => $row['order_date'],
                    'requestedDeliveryDate' => $row['requested_delivery_date'],
                    'confirmedDeliveryDate' => $row['confirmed_delivery_date'],
                    'warehouseId' => $row['warehouse_id'],
                    'notes' => $row['notes'],
                    'customerNote' => $row['customer_note'] ?? null,
                    'createdBy' => $row['created_by'],
                    'createdAt' => $row['created_at'],
                    'updatedAt' => $row['updated_at'],
                    'items' => $itemsByOrder[$row['id']] ?? [],
                ];
            }
        }
    } catch (\Throwable $e) {
        error_log('[ccrm sync] employees/orders fetch error: ' . $e->getMessage());
    }

    // Fetch Support Contracts & Tickets
    $supportContracts = [];
    $tickets = [];
    try {
        if ($canTickets && $pdo->query("SHOW TABLES LIKE 'support_contracts'")->rowCount() > 0) {
            $scStmt = $pdo->query("SELECT * FROM `support_contracts` ORDER BY `created_at` DESC");
            while ($row = $scStmt->fetch(PDO::FETCH_ASSOC)) {
                $clientId = $row['client_id'] ?? null;
                $supportContracts[] = [
                    'id' => $row['id'],
                    'clientId' => $clientId,
                    'leadId' => $clientId,
                    'projectId' => $row['project_id'] ?? null,
                    'name' => !empty($row['notes']) ? $row['notes'] : 'Support Contract',
                    'tier' => $row['tier'] ?? 'basic',
                    'monthlyHours' => (float)($row['monthly_hours'] ?? 0),
                    'usedHours' => 0.0,
                    'hourlyRate' => (float)($row['hourly_rate'] ?? 0),
                    'hourlyOverageRate' => (float)($row['hourly_rate'] ?? 0),
                    'slaResponseCriticalHours' => (float)($row['sla_response_critical_hours'] ?? 1),
                    'slaResponseHighHours' => (float)($row['sla_response_high_hours'] ?? 4),
                    'slaResponseNormalHours' => (float)($row['sla_response_normal_hours'] ?? 8),
                    'slaResponseLowHours' => (float)($row['sla_response_low_hours'] ?? 24),
                    'slaResolveCriticalHours' => (float)($row['sla_resolve_critical_hours'] ?? 4),
                    'slaResolveHighHours' => (float)($row['sla_resolve_high_hours'] ?? 16),
                    'slaResolveNormalHours' => (float)($row['sla_resolve_normal_hours'] ?? 40),
                    'slaResolveLowHours' => (float)($row['sla_resolve_low_hours'] ?? 120),
                    'validFrom' => $row['valid_from'] ?? null,
                    'validUntil' => $row['valid_until'] ?? null,
                    'periodStart' => $row['valid_from'] ?? '',
                    'periodEnd' => $row['valid_until'] ?? '',
                    'isActive' => true,
                    'notes' => $row['notes'] ?? null,
                    'createdAt' => $row['created_at'],
                    'updatedAt' => $row['updated_at'],
                ];
            }
        }

        if ($canTickets && $pdo->query("SHOW TABLES LIKE 'tickets'")->rowCount() > 0) {
            $msgsByTicket = [];
            if ($pdo->query("SHOW TABLES LIKE 'ticket_messages'")->rowCount() > 0) {
                $tmStmt = $pdo->query("SELECT * FROM `ticket_messages` ORDER BY `created_at` ASC");
                while ($m = $tmStmt->fetch(PDO::FETCH_ASSOC)) {
                    $isInternal = (int)($m['is_internal'] ?? 0) === 1;
                    $eventType = !empty($m['event_type']) ? $m['event_type'] : ($isInternal ? 'internal_note' : 'public_reply');
                    $msgsByTicket[$m['ticket_id']][] = [
                        'id' => $m['id'],
                        'ticketId' => $m['ticket_id'],
                        'authorType' => $m['author_type'] ?? 'agent',
                        'authorUserId' => $m['author_user_id'] ?? null,
                        'authorName' => $m['author_name'] ?? '',
                        'authorEmail' => $m['author_email'] ?? null,
                        'isInternal' => $isInternal,
                        'eventType' => $eventType,
                        'body' => $m['body'] ?? '',
                        'attachments' => (!empty($m['attachments_json'])) ? (json_decode($m['attachments_json'], true) ?: []) : [],
                        'emailMessageId' => $m['email_message_id'] ?? null,
                        'createdAt' => $m['created_at'],
                    ];
                }
            }

            $linksByTicket = [];
            if ($pdo->query("SHOW TABLES LIKE 'ticket_task_links'")->rowCount() > 0) {
                $tlStmt = $pdo->query("SELECT * FROM `ticket_task_links`");
                while ($l = $tlStmt->fetch(PDO::FETCH_ASSOC)) {
                    $linksByTicket[$l['ticket_id']][] = [
                        'id' => $l['ticket_id'] . ':' . $l['task_id'],
                        'ticketId' => $l['ticket_id'],
                        'taskId' => $l['task_id'],
                        'syncMode' => $l['sync_mode'] ?? 'auto_resolve',
                        'createdAt' => $l['created_at'],
                    ];
                }
            }

            // Ticket time lives in time_entries now. The blob no longer carries the
            // rows (a stale client must not be able to delete them). loggedMinutes
            // stays a derived total so an old client still shows a number.
            $minutesByTicket = [];
            if ($pdo->query("SHOW TABLES LIKE 'time_entries'")->rowCount() > 0) {
                $teStmt = $pdo->query("SELECT `ticket_id`, COALESCE(SUM(`duration_sec`), 0) AS `sec` FROM `time_entries` WHERE `deleted_at` IS NULL AND `ticket_id` IS NOT NULL GROUP BY `ticket_id`");
                while ($te = $teStmt->fetch(PDO::FETCH_ASSOC)) {
                    $minutesByTicket[$te['ticket_id']] = (int)round(((int)$te['sec']) / 60);
                }
            }

            $tStmt = $pdo->query("SELECT * FROM `tickets` ORDER BY `created_at` DESC, `id` DESC");
            while ($row = $tStmt->fetch(PDO::FETCH_ASSOC)) {
                $tid = $row['id'];
                // assignee_id and watcher_ids_json are the identity (api/ticket_people.php); names are labels, shown as the user's current one
                $watcherRaw = ccrm_ticket_json_list($row['watchers_json'] ?? null);
                $watcherIds = ccrm_ticket_stored_watcher_ids($pdo, $watcherRaw, $row['watcher_ids_json'] ?? null);
                $watchers = array_map(static fn($w, $id) => is_scalar($w) ? ccrm_user_ref_label($pdo, $id, (string)$w) : $w, $watcherRaw, $watcherIds);
                $ticketScopePeople[$tid] = ccrm_ticket_scope_people($pdo, $row['assignee_id'] ?? '', $row['assignee_name'] ?? '', $watcherRaw, $watcherIds);
                $assigneeId = $row['assignee_id'] ?? null;
                $assigneeName = ccrm_user_ref_exists($pdo, $assigneeId) ? ccrm_user_ref_label($pdo, $assigneeId, $row['assignee_name'] ?? null) : ($row['assignee_name'] ?? null);
                $assignedUser = $assigneeName ?: $assigneeId;
                $assignedUsers = !empty($watchers) ? $watchers : ($assignedUser ? [$assignedUser] : []);
                $loggedMins = $minutesByTicket[$tid] ?? 0;
                $isArch = (int)($row['archived'] ?? 0) === 1;
                $tckAgencyWorkerId = ($canAgency && !empty($row['agency_worker_id'])) ? (string)$row['agency_worker_id'] : null;
                if ($tckAgencyWorkerId !== null) {
                    $refAgencyWorkerIds[$tckAgencyWorkerId] = true;
                }
                $tickets[] = [
                    'id' => $tid,
                    'ticketNumber' => $row['ticket_number'],
                    'subject' => $row['title'] ?? '',
                    'title' => $row['title'] ?? '',
                    'description' => $row['description'] ?? '',
                    'status' => $row['status'] ?? 'new',
                    'priority' => $row['priority'] ?? 'normal',
                    'type' => $row['type'] ?? 'support',
                    'channel' => $row['source'] ?? 'manual',
                    'source' => $row['source'] ?? 'manual',
                    'projectId' => $row['project_id'] ?? null,
                    'leadId' => $row['client_id'] ?? null,
                    'clientId' => $row['client_id'] ?? null,
                    'agencyWorkerId' => $tckAgencyWorkerId,
                    'reporterName' => $row['reporter_name'] ?? null,
                    'reporterEmail' => $row['reporter_email'] ?? null,
                    'reporterPhone' => $row['reporter_phone'] ?? null,
                    'assignedUser' => $assignedUser,
                    'assignedUsers' => $assignedUsers,
                    'assigneeId' => $assigneeId,
                    'assigneeName' => $assigneeName,
                    'watchers' => $watchers, 'watcherIds' => $watcherIds,
                    'tags' => (!empty($row['tags_json'])) ? (json_decode($row['tags_json'], true) ?: []) : [],
                    'metadata' => (!empty($row['metadata_json'])) ? (json_decode($row['metadata_json'], true) ?: null) : null,
                    'attachments' => (!empty($row['attachments_json'])) ? (json_decode($row['attachments_json'], true) ?: []) : [],
                    'emailMessageId' => $row['email_message_id'] ?? null,
                    'slaFirstResponseDueAt' => $row['first_response_due_at'] ?? null,
                    'firstResponseDueAt' => $row['first_response_due_at'] ?? null,
                    'slaFirstRespondedAt' => $row['first_responded_at'] ?? null,
                    'firstRespondedAt' => $row['first_responded_at'] ?? null,
                    'slaResolutionDueAt' => $row['resolve_due_at'] ?? null,
                    'resolveDueAt' => $row['resolve_due_at'] ?? null,
                    'slaPausedAt' => $row['sla_paused_at'] ?? null,
                    'slaPausedTotalSeconds' => (int)($row['sla_paused_seconds'] ?? 0),
                    'slaPausedSeconds' => (int)($row['sla_paused_seconds'] ?? 0),
                    'billable' => true,
                    'loggedMinutes' => $loggedMins,
                    'resolvedAt' => $row['resolved_at'] ?? null,
                    'closedAt' => $row['closed_at'] ?? null,
                    'reopenedCount' => (int)($row['reopened_count'] ?? 0),
                    'satisfactionScore' => isset($row['satisfaction_score']) && $row['satisfaction_score'] !== null ? (int)$row['satisfaction_score'] : null,
                    'satisfactionComment' => $row['satisfaction_comment'] ?? null,
                    'isArchived' => $isArch,
                    'archived' => $isArch,
                    'createdAt' => $row['created_at'],
                    'updatedAt' => $row['updated_at'],
                    'messages' => $msgsByTicket[$tid] ?? [],
                    'taskLinks' => $linksByTicket[$tid] ?? [],
                    'timeEntries' => [],
                ];
            }
            $tickets = ccrm_filter_tickets_by_scope($tickets, $scope, $ticketScopePeople ?? []);
        }
    } catch (\Throwable $e) {
        error_log('[ccrm sync] tickets fetch error: ' . $e->getMessage());
    }

    // Construct readScope metadata for the client
    $restricted = [];
    $rowScoped = [];

    if (!ccrm_can($scope, 'leads') && !ccrm_can($scope, 'clients')) {
        $restricted[] = 'leads';
    } elseif (!ccrm_can($scope, 'leads') || !ccrm_can($scope, 'clients')) {
        $rowScoped[] = 'leads';
    }

    if (!ccrm_can($scope, 'tasks')) {
        $restricted[] = 'tasks';
        $restricted[] = 'allTags';
    } elseif (empty($scope['isAdmin']) && !ccrm_can($scope, 'tasks.view_all')) {
        $rowScoped[] = 'tasks';
    }

    if (!ccrm_can($scope, 'meetings')) {
        $restricted[] = 'meetingNotes';
    }

    if (!ccrm_can($scope, 'unified_entries')) {
        $restricted[] = 'unifiedEntries';
        $restricted[] = 'unifiedEntriesData';
    }

    if (!ccrm_can($scope, 'projects')) { $restricted[] = 'projects'; $restricted[] = 'projectTypes'; } elseif (empty($scope['isAdmin']) && !ccrm_can($scope, 'projects.view_all')) { $rowScoped[] = 'projects'; }
    if (!ccrm_can($scope, 'tickets')) { $restricted[] = 'tickets'; } elseif (empty($scope['isAdmin']) && !ccrm_can($scope, 'tickets.view_all')) { $rowScoped[] = 'tickets'; }

    if (!ccrm_can($scope, 'warehouse')) {
        $restricted[] = 'warehouses';
        $restricted[] = 'suppliers';
        $restricted[] = 'warehouseItems';
        $restricted[] = 'warehouseStock';
        $restricted[] = 'warehouseBatches';
        $restricted[] = 'warehouseMovements';
    }

    // Withheld, not deleted: the client holds [] for these and must not read that
    // as "the user emptied them". `ticketStatuses` / `ticketSettings` inside
    // `settings` travel as null, which the client turns into its defaults.
    if (!ccrm_can($scope, 'orders')) {
        $restricted[] = 'orders';
    }

    if (!ccrm_can($scope, 'tickets')) {
        $restricted[] = 'tickets';
        $restricted[] = 'supportContracts';
    }

    if (!ccrm_can($scope, 'financial')) {
        $restricted[] = 'financialRecords';
        $restricted[] = 'financialTrend';
        $restricted[] = 'financialMode';
        $restricted[] = 'financialSimplifiedTable';
    } elseif (!ccrm_can($scope, 'employees.salaries')) {
        $rowScoped[] = 'financialRecords';
    }

    if (!ccrm_can($scope, 'financial') && !ccrm_can($scope, 'employees.salaries')) {
        $restricted[] = 'financialCategories';
    }

    if (!ccrm_can($scope, 'clients') && !ccrm_can($scope, 'leads')) {
        $restricted[] = 'clientCategories';
        $restricted[] = 'clientContacts';
    }

    if (!ccrm_can($scope, 'invoices')) {
        $restricted[] = 'invoicesOffers';
        $restricted[] = 'offerCategories';
    }

    if (!ccrm_can($scope, 'invoices') && !ccrm_can($scope, 'general_config')) {
        $restricted[] = 'aiCustomTemplates';
    }

    if (!ccrm_can($scope, 'employees')) {
        $restricted[] = 'employees';
        $restricted[] = 'employeeSalaries';
        $restricted[] = 'employeeVacations';
        if ($employeeSettings === null) {
            $restricted[] = 'employeeSettings';
        }
    } else {
        if (!ccrm_can($scope, 'employees.personal') || !ccrm_can($scope, 'employees.salaries') || !ccrm_can($scope, 'employees.vacations') || !ccrm_can($scope, 'employees.files')) {
            $rowScoped[] = 'employees';
        }
        if (!ccrm_can($scope, 'employees.salaries')) {
            $restricted[] = 'employeeSalaries';
        }
        if (!ccrm_can($scope, 'employees.vacations')) {
            $restricted[] = 'employeeVacations';
        }
    }

    if (empty($scope['isAdmin']) && !ccrm_can($scope, 'pm_managers')) {
        $rowScoped[] = 'users';
        $rowScoped[] = 'roles';
    }

    // Resolve referenceNames for referenced leads and projects that the caller cannot see
    $refLeadIds = [];
    $refProjectIds = [];

    $visibleLeadIds = [];
    foreach ($leads as $l) {
        if (!empty($l['id'])) $visibleLeadIds[(string)$l['id']] = true;
    }

    $visibleProjectIds = [];
    foreach ($projects as $p) {
        if (!empty($p['id'])) $visibleProjectIds[(string)$p['id']] = true;
    }

    foreach ($tasks as $t) {
        if (!empty($t['relatedLeadId']) && !isset($visibleLeadIds[(string)$t['relatedLeadId']])) {
            $refLeadIds[(string)$t['relatedLeadId']] = true;
        }
        if (!empty($t['clientId']) && !isset($visibleLeadIds[(string)$t['clientId']])) {
            $refLeadIds[(string)$t['clientId']] = true;
        }
        if (!empty($t['relatedProjectId']) && !isset($visibleProjectIds[(string)$t['relatedProjectId']])) {
            $refProjectIds[(string)$t['relatedProjectId']] = true;
        }
        if (!empty($t['projectId']) && !isset($visibleProjectIds[(string)$t['projectId']])) {
            $refProjectIds[(string)$t['projectId']] = true;
        }
    }

    // Without the projects module the caller still needs the names of the projects they may log
    // time on (with time tracking: every active one), so task rows and entries can name them.
    if (!ccrm_can($scope, 'projects')) {
        foreach (ccrm_workable_projects($pdo, $scope) as $wpId => $wpName) {
            if (!isset($visibleProjectIds[(string)$wpId])) {
                $refProjectIds[(string)$wpId] = true;
            }
        }
    }

    foreach ($projects as $p) {
        $leadId = (string)($p['leadId'] ?? $p['client'] ?? '');
        if ($leadId !== '' && !isset($visibleLeadIds[$leadId])) {
            $refLeadIds[$leadId] = true;
        }
    }

    foreach ($invoicesOffers as $io) {
        if (!empty($io['leadId']) && !isset($visibleLeadIds[(string)$io['leadId']])) {
            $refLeadIds[(string)$io['leadId']] = true;
        }
    }

    foreach ($financialRecords as $fr) {
        if (!empty($fr['projectId']) && !isset($visibleProjectIds[(string)$fr['projectId']])) {
            $refProjectIds[(string)$fr['projectId']] = true;
        }
        if (!empty($fr['clientId']) && !isset($visibleLeadIds[(string)$fr['clientId']])) {
            $refLeadIds[(string)$fr['clientId']] = true;
        }
    }

    $refLeads = [];
    if (!empty($refLeadIds)) {
        $placeholders = implode(',', array_fill(0, count($refLeadIds), '?'));
        $refStmt = $pdo->prepare("SELECT `id`, `name` FROM `leads` WHERE `id` IN ($placeholders)");
        $refStmt->execute(array_keys($refLeadIds));
        while ($r = $refStmt->fetch(\PDO::FETCH_ASSOC)) {
            $name = trim((string)($r['name'] ?? ''));
            $refLeads[$r['id']] = $name !== '' ? $name : 'Unknown';
        }
    }

    $refProjects = [];
    if (!empty($refProjectIds)) {
        $placeholders = implode(',', array_fill(0, count($refProjectIds), '?'));
        $refStmt = $pdo->prepare("SELECT `id`, `name` FROM `projects` WHERE `id` IN ($placeholders)");
        $refStmt->execute(array_keys($refProjectIds));
        while ($r = $refStmt->fetch(\PDO::FETCH_ASSOC)) {
            $title = trim((string)($r['name'] ?? ''));
            $refProjects[$r['id']] = $title !== '' ? $title : 'Unknown';
        }
    }

    $refAgencyWorkers = [];
    if ($canAgency && !empty($refAgencyWorkerIds) && ccrm_table_exists($pdo, 'agency_workers')) {
        $placeholders = implode(',', array_fill(0, count($refAgencyWorkerIds), '?'));
        $refStmt = $pdo->prepare("SELECT `id`, `full_name` FROM `agency_workers` WHERE `id` IN ($placeholders)");
        $refStmt->execute(array_keys($refAgencyWorkerIds));
        while ($r = $refStmt->fetch(\PDO::FETCH_ASSOC)) {
            $name = trim((string)($r['full_name'] ?? ''));
            $refAgencyWorkers[$r['id']] = $name !== '' ? $name : 'Unknown';
        }
    }

    $readScope = [
        'restricted' => array_values(array_unique($restricted)),
        'rowScoped' => array_values(array_unique($rowScoped)),
        'referenceNames' => [
            'leads' => !empty($refLeads) ? (object)$refLeads : (object)[],
            'projects' => !empty($refProjects) ? (object)$refProjects : (object)[],
            'agencyWorkers' => !empty($refAgencyWorkers) ? (object)$refAgencyWorkers : (object)[],
        ],
        // Without the projects module: every active project, client and project type, names only,
        // for the time-tracking picker and its "create project" form (ccrm_time_picker_options).
        'timePicker' => ccrm_can($scope, 'projects') ? null : ccrm_time_picker_options($pdo, $scope),
    ];

    // DB clock at read time. The client echoes this back as baseSyncedAt on the
    // next POST so the server can tell "the user deleted this" apart from "the
    // client never saw this newer row" (see ccrm_delete_omitted).
    $serverTime = ccrm_db_clock($pdo);

    // Real database connection info for the Settings "Database" panel. Admins
    // only — this is infrastructure detail (host/name/user), never the password.
    // The panel used to show hardcoded placeholders (localhost / ccrm /
    // ccrm_user), which masked where the data actually lives; now it reflects
    // config.php so an operator can see the real target at a glance.
    $dbInfo = null;
    if (ccrm_is_admin($sessionUser)) {
        $dbInfo = [
            'host' => defined('DB_HOST') ? DB_HOST : '',
            'port' => defined('DB_PORT') ? (string) DB_PORT : '',
            'name' => defined('DB_NAME') ? DB_NAME : '',
            'user' => defined('DB_USER') ? DB_USER : '',
            'type' => 'MariaDB',
        ];
    }

    // WhatsApp chats WAAI has paired with clients, leads and projects, and the "is this number on
    // WhatsApp" answers (docs/WAAI-INTEGRATION.md §4.2). Read-only here: only the machine API writes
    // them. Gated by the `whatsapp` permission, so until that module exists only an administrator gets them.
    $whatsappLinks = [];
    $whatsappNumbers = [];
    if (ccrm_can($scope, 'whatsapp')) {
        try {
            $waStmt = $pdo->query("SELECT `conversation_ref`, `entity_type`, `entity_id`, `link_source`, `title`, `is_group`, `phone_digits`, `owner_user_id`, `path`, `last_message_at` FROM `whatsapp_links` ORDER BY `conversation_ref`, `entity_type`, `entity_id`");
            while ($wa = $waStmt->fetch(PDO::FETCH_ASSOC)) {
                $whatsappLinks[] = [
                    'conversationRef' => $wa['conversation_ref'],
                    'entityType' => $wa['entity_type'],
                    'entityId' => $wa['entity_id'],
                    'source' => $wa['link_source'],
                    'title' => $wa['title'],
                    'isGroup' => (int)$wa['is_group'] === 1,
                    'phone' => $wa['phone_digits'],
                    'ownerUserId' => $wa['owner_user_id'],
                    'path' => $wa['path'],
                    'lastMessageAt' => $wa['last_message_at'],
                ];
            }
            $nStmt = $pdo->query("SELECT `phone_digits`, `status`, `checked_at` FROM `whatsapp_numbers` ORDER BY `phone_digits`");
            while ($n = $nStmt->fetch(PDO::FETCH_ASSOC)) {
                $whatsappNumbers[] = ['phone' => $n['phone_digits'], 'status' => $n['status'], 'checkedAt' => $n['checked_at']];
            }
        } catch (\Throwable $e) {
            error_log('[ccrm sync] whatsapp links skipped: ' . $e->getMessage());
        }
    }

    echo json_encode([
        'installed' => true,
        // Lets the client tell a real read apart from the unauthenticated
        // demo-login payload above, which carries no CRM data.
        'authenticated' => true,
        // Who the server believes is writing. The browser keeps the logged-in
        // user in per-tab sessionStorage, while the PHP session is a cookie
        // shared by every tab: logging in as a colleague in a second tab
        // silently rebinds this tab's writes to them, with no 401 to notice.
        // Reporting the identity back lets the client stop instead of filing
        // one person's work under another's name.
        'sessionUser' => ['id' => (string)$sessionUser['id'], 'email' => $sessionEmail],
        'demoMode' => $isDemoMode,
        // Highest POST protocol this build understands. The client MUST see this
        // before it may send a delta payload: an older sync.php has no idea what
        // `deleted` means and would read every unsent record as deleted, wiping
        // the database. Absent means v1, so the client falls back to a full
        // snapshot, which every version has always understood.
        'syncProtocol' => 2,
        'dataVersion' => $dataVersion,
        'serverTime' => $serverTime,
        'db_info' => $dbInfo,
        'leads' => $leads,
        'tasks' => $tasks,
        'recurringTasks' => $recurringTasks,
        'allTags' => $allKnownTags,
        'users' => $users,
        'roles' => $roles,
        'meetingNotes' => $meetingNotes,
        'unifiedEntries' => $unifiedEntries,
        'unifiedEntriesData' => $unifiedEntriesData,
        'customDashboards' => $customDashboards,
        'projectTypes' => $projectTypes,
        'projects' => $projects,
        'whatsappLinks' => $whatsappLinks,
        'whatsappNumbers' => $whatsappNumbers,
        'warehouses' => $warehouses,
        'suppliers' => $suppliers,
        'warehouseItems' => $warehouseItems,
        'warehouseStock' => $warehouseStock,
        'warehouseBatches' => $warehouseBatches,
        'warehouseMovements' => $warehouseMovements,
        'financialCategories' => $financialCategories,
        'clientCategories' => $clientCategories,
        'clientContacts' => $clientContacts,
        'offerCategories' => $offerCategories,
        'financialRecords' => $financialRecords,
        'invoicesOffers' => $invoicesOffers,
        'aiCustomTemplates' => $aiCustomTemplates,
        'employees' => $employees,
        'employeeSalaries' => $employeeSalaries,
        'employeeVacations' => $employeeVacations,
        'employeeSettings' => $employeeSettings,
        'orders' => $orders,
        'tickets' => $tickets,
        'supportContracts' => $supportContracts,
        // Manual weekly bank-balance anchors behind the finance trend chart.
        // Shared workspace data, not a per-user setting: these anchors define
        // the shape of the projection curve, so everyone has to see the same
        // ones. They used to live in each browser's localStorage, which meant
        // the person who reconciled a week against the bank statement saw one
        // projection and every colleague saw another.
        'financialTrend' => ccrm_can($scope, 'financial') ? ccrm_normalize_financial_trend($settings['FINANCIAL_TREND'] ?? null) : (object)[],
        'financialMode' => ccrm_can($scope, 'financial') ? ($settings['FINANCIAL_MODE'] ?? 'connected') : 'connected',
        'financialSimplifiedTable' => ccrm_can($scope, 'financial') ? (json_decode($settings['FINANCIAL_SIMPLIFIED_TABLE'] ?? '{}', true) ?: (object)[]) : (object)[],
        'settings' => [
            // '' = no custom name: the client shows its default (Koperniq).
            'systemName' => $settings['SYSTEM_NAME'] ?? '',
            'systemLanguage' => $settings['SYSTEM_LANGUAGE'] ?? 'sk',
            'systemCurrency' => $settings['SYSTEM_CURRENCY'] ?? '',
            'leadStates' => $leadStates,
            'leadSources' => $leadSources,
            'leadCategories' => $leadCategories,
            'divisions' => $divisions,
            'divisionColors' => $divisionColors,
            // Empty has to travel as {} for the same reason leadStateSla does.
            'leadSourceIds' => $leadSourceIds ?: (object)[],
            'leadCategoryIds' => $leadCategoryIds ?: (object)[],
            'leadStateColors' => $leadStateColors,
            'leadSourceColors' => $leadSourceColors,
            'leadCategoryColors' => $leadCategoryColors,
            'leadStageGroups' => $leadStageGroups,
            'leadStateParents' => $leadStateParents,
            'leadStateFollowUp' => $leadStateFollowUp,
            // Empty has to travel as {} — an empty PHP array encodes as [], which
            // the client would read as a list and normalize back to {} forever.
            'leadStateSla' => $leadStateSla ?: (object)[],
            'leadAssignment' => $leadAssignment,
            'leadAttributes' => $leadAttributes,
            'projectAutoCreate' => $projectAutoCreate,
            'taskStates' => $taskStates,
            'taskStateColors' => $taskStateColors,
            'taskStateTimerActions' => $taskStateTimerActions ?: (object)[],
            'taskSettings' => $taskSettings,
            'projectStatuses' => $projectStatuses,
            'offerStatuses' => $offerStatuses,
            'invoiceStatuses' => $invoiceStatuses,
            'orderStatuses' => $orderStatuses,
            'priceLevels' => $priceLevels,
            'ticketStatuses' => $ticketStatuses,
            'ticketSettings' => $ticketSettings,
            'integrationsConfig' => $integrationsConfig,
            'clickupConnected' => ccrm_clickup_is_connected($pdo),
            'companyBillingSettings' => (ccrm_can($scope, 'invoices') || ccrm_can($scope, 'financial') || ccrm_can($scope, 'general_config')) && isset($settings['COMPANY_BILLING_SETTINGS']) ? json_decode($settings['COMPANY_BILLING_SETTINGS'], true) : null,
            'invoicingIntegrations' => (ccrm_can($scope, 'invoices') || ccrm_can($scope, 'financial') || ccrm_can($scope, 'general_config')) ? $invoicingIntegrations : (object)[],
            'customLabels' => isset($settings['CUSTOM_LABELS']) ? json_decode($settings['CUSTOM_LABELS'], true) : (object)[]
        ],
        'readScope' => $readScope
    ]);
    exit;
}

// 4. Handle POST Request: Write/Sync State to Database
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    // SECURITY: writes require an authenticated session.
    $sessionUser = ccrm_require_auth();
    // Same as the GET path: do not hold the session lock across the write.
    // A save of a lead with a huge timeline otherwise blocks the probe, and a
    // refresh in that window looks like a logout when the new page times out.
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }
    // The `createdBy` fallback for stock movements, financial records and
    // documents. It used to be read here without ever being set in this branch
    // (only GET defines it), so those rows were stored with no author.
    $sessionEmail = (string)($sessionUser['email'] ?? '');
    // Privileged writes (global settings, RBAC registry, integration secrets,
    // and management of OTHER users / roles) are admin-only. Non-admin sync
    // payloads still carry these sections (the client always sends a full
    // snapshot), so we silently ignore the privileged parts for non-admins
    // rather than reject the whole sync — otherwise ordinary editing breaks.
    $isAdmin = ccrm_is_admin($sessionUser);
    $perms = ccrm_user_permissions($pdo, $sessionUser);
    $permissionSkipped = [];
    $ccrm_skip_writes = function (string $moduleKey, string $collection) use ($perms, $isAdmin, &$permissionSkipped): bool {
        if ($isAdmin || ccrm_perm_can_edit($perms, $moduleKey)) {
            return false;
        }
        if (!in_array($collection, $permissionSkipped, true)) {
            $permissionSkipped[] = $collection;
            error_log('[ccrm] permissionSkipped: ' . $collection . ' (no edit on ' . $moduleKey . ')');
        }
        return true;
    };
    $ccrm_skip_deletes = function (string $moduleKey, string $collection) use ($perms, $isAdmin, &$permissionSkipped): bool {
        if ($isAdmin) {
            return false;
        }
        $mod = ccrm_perm_module($perms, $moduleKey);
        if (!empty($mod['delete'])) {
            return false;
        }
        $tag = $collection . ':delete';
        if (!in_array($tag, $permissionSkipped, true)) {
            $permissionSkipped[] = $tag;
            error_log('[ccrm] permissionSkipped: ' . $tag . ' (no delete on ' . $moduleKey . ')');
        }
        return true;
    };

    // Ticket data that rides on rows owned by other modules (a project's widget
    // settings, a lead's ticket e-mails, a task's ticket link, the ticket
    // workflow settings). Those rows are saved by people who may hold no `tickets`
    // right; this flag decides whether the ticket part of the payload counts.
    // Without it the stored value is kept: the client never saw the real one.
    $canEditTickets = $isAdmin || ccrm_perm_can_edit($perms, 'tickets');
    $canEditAgency = $isAdmin || ccrm_perm_can_edit($perms, 'agency');

    // Read scope of the caller: the same resolution the GET filters by, so a write
    // is limited to what the caller was allowed to read in the first place.
    $scope = ccrm_read_scope($pdo, $sessionUser);
    // A collection that sits behind an HR toggle on top of its module (payroll
    // behind employees.salaries, leave behind employees.vacations).
    $ccrm_skip_unless = function (string $toggleKey, string $collection) use ($scope, &$permissionSkipped): bool {
        if (ccrm_can($scope, $toggleKey)) {
            return false;
        }
        if (!in_array($collection, $permissionSkipped, true)) {
            $permissionSkipped[] = $collection;
            error_log('[ccrm] permissionSkipped: ' . $collection . ' (no ' . $toggleKey . ')');
        }
        return true;
    };
    // Note a row the caller may not touch because it lies outside their visible set.
    $ccrm_note_out_of_scope = function (string $tag) use (&$permissionSkipped): void {
        if (!in_array($tag, $permissionSkipped, true)) {
            $permissionSkipped[] = $tag;
            error_log('[ccrm] permissionSkipped: ' . $tag . ' (row outside the visible set of the caller)');
        }
    };

    $input = file_get_contents('php://input');
    $payload = json_decode($input, true);

    if (!$payload) {
        // A silently-empty body here is the classic cause of an optimistic change
        // (e.g. an uploaded offer) that appears and then vanishes: when the POST
        // exceeds post_max_size PHP hands us an EMPTY php://input, so decoding
        // yields null and the write never happens. Log the specifics so this is
        // diagnosable, and return a message the client can actually show.
        $contentLength = $_SERVER['CONTENT_LENGTH'] ?? 'unknown';
        $inputBytes = strlen($input);
        $jsonError = json_last_error_msg();
        error_log(
            "CCRM sync POST rejected: content_length={$contentLength} " .
            "input_bytes={$inputBytes} json_error={$jsonError} " .
            "post_max_size=" . ini_get('post_max_size')
        );
        http_response_code(400);
        echo json_encode([
            'success' => false,
            'message' => 'Empty or invalid sync payload (received ' . $inputBytes .
                ' bytes, header said ' . $contentLength . '; ' . $jsonError . ').'
        ]);
        exit;
    }

    // Snapshot the client synced from (DB clock from its last GET/POST). Used to
    // guard delete-by-omission so a stale client cannot wipe another user's
    // newer records. Null for legacy clients → unconditional delete (old behaviour).
    $baseSyncedAt = (isset($payload['baseSyncedAt']) && is_string($payload['baseSyncedAt']) && $payload['baseSyncedAt'] !== '')
        ? $payload['baseSyncedAt'] : null;

    // Records this push carried a stale copy of, and which were therefore left
    // alone (see ccrm_write_would_clobber). Reported back so a delta client can
    // tell the user its edit did not land; a full-snapshot client re-sends every
    // record it never touched, so for those this is normal and expected traffic
    // rather than anything worth surfacing.
    $conflictedIds = [];

    // leadId => owner name, for new leads the server auto-assigned (see the
    // lead loop). Reported back so the client can show the assignment straight
    // away instead of pushing its own blank owner over it on the next sync.
    $assignedOwners = [];

    // Named deletions the mass-delete circuit breaker refused (see
    // ccrm_filter_mass_delete). Reported so the client does not treat HTTP 200
    // as "the row is gone".
    $GLOBALS['ccrm_delete_blocked'] = [];

    // Projects the server created for brand-new leads (Projects → Settings →
    // automatic project creation). Reported back for the same reason as the
    // owners above: the client would otherwise not see them until the next full
    // pull, and a v1 client would push its own project list straight back over
    // them, taking them with it.
    $createdProjects = [];

    // Email addresses of accounts this push tried to CREATE beyond the licensed
    // seat count. Reported back so the client can say which ones did not land,
    // instead of the new colleague silently disappearing on the next poll.
    $seatRejections = [];

    // Protocol the client is speaking. Absent/1 = full snapshot with deletions
    // inferred from omission (every pre-1.6.27 build). 2 = delta sync: sections may
    // be omitted entirely, only changed records are sent, and deletions are stated
    // in `deleted`. The distinction is load-bearing — reading a v2 payload as v1
    // would treat every unsent record as deleted.
    $isDeltaSync = ((int) ($payload['syncProtocol'] ?? 1)) >= 2;
    $explicitDeletes = (isset($payload['deleted']) && is_array($payload['deleted']))
        ? $payload['deleted'] : [];

    // In delta mode a deletion list is authoritative, but it is still filtered to
    // rows that actually exist so the mass-delete circuit breaker measures real work
    // rather than ids the server removed on an earlier push.
    $deletionsFor = function (string $entity, array $existingIds) use ($explicitDeletes): array {
        return array_values(array_intersect(
            $existingIds,
            ccrm_explicit_deleted_ids($explicitDeletes, $entity)
        ));
    };

    // A delta client can delete records without editing any, in which case that
    // entity's list is absent from the payload entirely. Every section below only
    // runs when its key is present, so materialise an empty list for anything that
    // has deletions pending: the section then writes nothing and falls through to
    // its delete step. (Harmless in delta mode — an empty list means "no edits"
    // here, never "delete the rest", which is only how v1 reads it.)
    if ($isDeltaSync) {
        foreach ([
            'leads', 'meetingNotes', 'users', 'customDashboards', 'projects', 'projectTypes',
            'warehouses', 'suppliers', 'warehouseItems', 'warehouseStock', 'warehouseBatches',
            'warehouseMovements', 'financialCategories', 'financialRecords', 'invoicesOffers',
            'aiCustomTemplates', 'clientCategories', 'clientContacts', 'offerCategories', 'employees', 'employeeSalaries', 'employeeVacations',
            'orders', 'supportContracts', 'tickets', 'recurringTasks',
        ] as $entity) {
            if (!isset($payload[$entity]) && ccrm_explicit_deleted_ids($explicitDeletes, $entity)) {
                $payload[$entity] = [];
            }
        }
    }

    $sessionNameStmt = $pdo->prepare("SELECT `name` FROM `users` WHERE `id` = ? LIMIT 1");
    $sessionNameStmt->execute([$sessionUser['id']]);
    $sessionUserName = (string)($sessionNameStmt->fetchColumn() ?: '');

    // Identity of whoever performed the write, merged into every workflow trigger
    // payload fired from this sync so automations can address the person behind
    // the event ({{$trigger.changedBy}}) — the user who moved the lead, not the
    // lead's owner or the lead itself; the two are frequently different people.
    // Stays absent when we cannot name that user, so the variable renders empty
    // rather than crediting the action to the wrong colleague. Events fired from
    // anywhere without a CRM session (public form, cron timers) never carry it.
    $workflowActor = $sessionUserName !== ''
        ? ['changedBy' => $sessionUserName, 'changedByEmail' => (string)($sessionUser['email'] ?? '')]
        : [];

    // Dynamic tables belonging to deleted project types. DDL implicitly commits in
    // MySQL, so these are collected during the transaction and executed after it.
    $deferredTableDrops = [];
    $recurringTemplatesToProcess = [];
    // Private employee documents a save detached or whose employee it removed. Unlinked
    // only after the commit, and only if no record references them any more.
    $deferredEmployeeFileKeys = [];

    try {
        // Ensure dynamic unified-entry table schemas BEFORE opening the
        // transaction. DDL (CREATE/ALTER TABLE) triggers an implicit commit in
        // MySQL, so running it inside the transaction would silently end it and
        // make the final commit() fail with "There is no active transaction".
        // DDL cannot be rolled back anyway, so it belongs outside the transaction.
        if (isset($payload['unifiedEntries']) && is_array($payload['unifiedEntries']) && !$ccrm_skip_writes('general_config', 'unifiedEntries')) {
            // Cap dynamic-table provisioning per request so a crafted payload
            // cannot exhaust the database with unbounded CREATE/ALTER TABLE.
            $ddlBudget = 200;
            foreach ($payload['unifiedEntries'] as $ue) {
                if (!isset($ue['id'])) {
                    continue;
                }
                if (--$ddlBudget < 0) {
                    break;
                }
                $safeId = preg_replace('/[^a-z0-9_]/', '', strtolower($ue['id']));
                $tableName = "ue_" . $safeId;

                // Create the table if it does not exist with default minimal columns
                $pdo->exec("CREATE TABLE IF NOT EXISTS `{$tableName}` (
                    `id` VARCHAR(50) NOT NULL PRIMARY KEY,
                    `parent_id` VARCHAR(50) NULL,
                    `is_folder` TINYINT(1) NOT NULL DEFAULT 0,
                    `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    FOREIGN KEY (`parent_id`) REFERENCES `{$tableName}` (`id`) ON DELETE CASCADE
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

                if (!ccrm_column_exists($pdo, $tableName, 'icon')) {
                    $pdo->exec("ALTER TABLE `{$tableName}` ADD COLUMN `icon` VARCHAR(50) NULL");
                }

                // Dynamically add columns for active modules if they are missing
                $allActiveModules = array_unique(array_merge($ue['modules'] ?? [], $ue['folderModules'] ?? []));
                if (in_array('title', $allActiveModules)) {
                    if (!ccrm_column_exists($pdo, $tableName, 'title')) {
                        $pdo->exec("ALTER TABLE `{$tableName}` ADD COLUMN `title` VARCHAR(255) NULL");
                    }
                }
                if (in_array('due_date', $allActiveModules) || in_array('due date', $allActiveModules)) {
                    if (!ccrm_column_exists($pdo, $tableName, 'due_date')) {
                        $pdo->exec("ALTER TABLE `{$tableName}` ADD COLUMN `due_date` DATE NULL");
                    }
                    if (!ccrm_column_exists($pdo, $tableName, 'warning_days')) {
                        $pdo->exec("ALTER TABLE `{$tableName}` ADD COLUMN `warning_days` INT NOT NULL DEFAULT 0");
                    }
                }
                if (in_array('file', $allActiveModules)) {
                    if (!ccrm_column_exists($pdo, $tableName, 'file_name')) {
                        $pdo->exec("ALTER TABLE `{$tableName}` ADD COLUMN `file_name` VARCHAR(255) NULL, ADD COLUMN `file_size` VARCHAR(50) NULL, ADD COLUMN `file_type` VARCHAR(100) NULL, ADD COLUMN `file_path` VARCHAR(255) NULL");
                    }
                }
                if (in_array('client', $allActiveModules)) {
                    if (!ccrm_column_exists($pdo, $tableName, 'client_id')) {
                        $pdo->exec("ALTER TABLE `{$tableName}` ADD COLUMN `client_id` VARCHAR(50) NULL");
                    }
                }
                if (in_array('lead', $allActiveModules)) {
                    if (!ccrm_column_exists($pdo, $tableName, 'lead_id')) {
                        $pdo->exec("ALTER TABLE `{$tableName}` ADD COLUMN `lead_id` VARCHAR(50) NULL");
                    }
                }
                if (in_array('number', $allActiveModules)) {
                    if (!ccrm_column_exists($pdo, $tableName, 'number_value')) {
                        $pdo->exec("ALTER TABLE `{$tableName}` ADD COLUMN `number_value` DECIMAL(20,4) NULL");
                    }
                }
                if (in_array('money', $allActiveModules)) {
                    if (!ccrm_column_exists($pdo, $tableName, 'money_amount')) {
                        $pdo->exec("ALTER TABLE `{$tableName}` ADD COLUMN `money_amount` DECIMAL(20,4) NULL, ADD COLUMN `money_currency` VARCHAR(10) NULL");
                    }
                }
            }
        }

        // Project Types dynamic table generation
        if (isset($payload['projectTypes']) && is_array($payload['projectTypes']) && !$ccrm_skip_writes('general_config', 'projectTypes')) {
            require_once __DIR__ . '/api/agent_utils.php';
            // The stored, decrypted config: the pushed copy carries the masked
            // password and the raw row the encrypted one, so neither could connect.
            $ragPdo = get_rag_db_connection(ccrm_load_integrations_config($pdo));

            foreach ($payload['projectTypes'] as $pt) {
                if (!isset($pt['id'])) continue;
                ccrm_ensure_project_type_tables($pdo, $ragPdo, $pt);
            }
        }

        // A project can point at a type whose tables were never made (see
        // ccrm_heal_project_type_tables). This is DDL, so it has to run before
        // beginTransaction() below, which it would otherwise commit.
        if (isset($payload['projects']) && is_array($payload['projects']) && !$ccrm_skip_writes('projects', 'projects')) {
            ccrm_heal_project_type_tables($pdo, $payload['projects'], $ragPdo ?? null);
        }

        // Column healing for older databases. Every one of these is an ALTER TABLE,
        // i.e. DDL, which MySQL answers with an implicit COMMIT: run inside the
        // transaction below they silently committed the writes before them,
        // made a later failure impossible to roll back, and then made the final
        // commit() throw "There is no active transaction" (VULN-25). They belong here.
        if (isset($payload['projectTypes']) && is_array($payload['projectTypes']) && !$ccrm_skip_writes('general_config', 'projectTypes')) {
            if (!ccrm_column_exists($pdo, 'project_types', 'has_tickets')) {
                try { $pdo->exec("ALTER TABLE `project_types` ADD COLUMN `has_tickets` TINYINT(1) NOT NULL DEFAULT 0 AFTER `has_files`"); } catch (\Throwable $e) {}
            }
        }
        if (isset($payload['employees']) && is_array($payload['employees']) && ccrm_table_exists($pdo, 'employees') && !ccrm_column_exists($pdo, 'employees', 'hours_per_day')) {
            try { $pdo->exec("ALTER TABLE `employees` ADD COLUMN `hours_per_day` DECIMAL(4,2) NULL COMMENT 'Contracted hours per day; NULL = company hoursPerDay (time tracking settings)' AFTER `salary_due_day`"); } catch (\Throwable $e) {}
        }
        if (isset($payload['projects']) && is_array($payload['projects']) && !$ccrm_skip_writes('projects', 'projects')) {
            if (!ccrm_column_exists($pdo, 'projects', 'value')) {
                $pdo->exec("ALTER TABLE `projects` ADD COLUMN `value` DECIMAL(14,2) NULL COMMENT 'Project Contract Value / Invoicable' AFTER `budget`");
            }
            if (!ccrm_column_exists($pdo, 'projects', 'invoice_date') && ccrm_column_exists($pdo, 'projects', 'deadline')) {
                $pdo->exec("ALTER TABLE `projects` CHANGE COLUMN `deadline` `invoice_date` DATE NULL");
            }
            if (!ccrm_column_exists($pdo, 'projects', 'completion_deadline')) {
                $pdo->exec("ALTER TABLE `projects` ADD COLUMN `completion_deadline` DATE NULL AFTER `invoice_date`");
            }
            if (!ccrm_column_exists($pdo, 'projects', 'hours_budget')) {
                $pdo->exec("ALTER TABLE `projects` ADD COLUMN `hours_budget` DECIMAL(8,2) NULL COMMENT 'Hours the project is expected to take'");
            }
            if (!ccrm_column_exists($pdo, 'projects', 'billable_rate')) {
                $pdo->exec("ALTER TABLE `projects` ADD COLUMN `billable_rate` DECIMAL(10,2) NULL COMMENT 'Default billable hourly rate for time entries'");
            }
            if (!ccrm_column_exists($pdo, 'projects', 'is_internal')) {
                $pdo->exec("ALTER TABLE `projects` ADD COLUMN `is_internal` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Internal work: excluded from client billing'");
            }
            if (!ccrm_column_exists($pdo, 'projects', 'contact_phone')) {
                $pdo->exec("ALTER TABLE `projects` ADD COLUMN `contact_phone` VARCHAR(50) NULL COMMENT 'Phone of the project contact; WhatsApp chats are paired to the project by it'");
            }
            if (!ccrm_column_exists($pdo, 'projects', 'acceptance_criteria_json')) {
                $pdo->exec("ALTER TABLE `projects` ADD COLUMN `acceptance_criteria_json` TEXT NULL");
            }
            if (!ccrm_column_exists($pdo, 'projects', 'github_repo')) {
                $pdo->exec("ALTER TABLE `projects` ADD COLUMN `github_repo` VARCHAR(200) NULL COMMENT 'Paired GitHub repository, owner/name; pushes to it are stored in project_pushes'");
            }
            if (!ccrm_column_exists($pdo, 'projects', 'github_branch')) {
                $pdo->exec("ALTER TABLE `projects` ADD COLUMN `github_branch` VARCHAR(200) NULL COMMENT 'Server branch whose pushes count; NULL = the repository default branch'");
            }
            if (!ccrm_column_exists($pdo, 'projects', 'contact_email')) {
                $pdo->exec("ALTER TABLE `projects` ADD COLUMN `contact_email` VARCHAR(190) NULL COMMENT 'E-mail of the project contact; copied from the lead on conversion'");
            }
            if (!ccrm_column_exists($pdo, 'projects', 'referral_lead_id')) {
                $pdo->exec("ALTER TABLE `projects` ADD COLUMN `referral_lead_id` VARCHAR(50) NULL COMMENT 'Lead/client who referred this project; same id space and no-FK reasoning as leads.referral_lead_id'");
            }
            if (!ccrm_column_exists($pdo, 'projects', 'clickup_lists_json')) {
                $pdo->exec("ALTER TABLE `projects` ADD COLUMN `clickup_lists_json` TEXT NULL COMMENT 'JSON array of linked ClickUp lists [{id,name,folderName,spaceName}]'");
            }
            // Assigned employees: same shape as project_managers (healed here, never inside the transaction).
            $pdo->exec("CREATE TABLE IF NOT EXISTS `project_employees` (
              `project_id` VARCHAR(50) NOT NULL,
              `user_id` VARCHAR(50) NOT NULL,
              PRIMARY KEY (`project_id`, `user_id`),
              FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
        }
        if (isset($payload['tasks']) && is_array($payload['tasks']) && !$ccrm_skip_writes('tasks', 'tasks')) {
            if (!ccrm_column_exists($pdo, 'tasks', 'original_deadline')) {
                $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `original_deadline` DATE NULL COMMENT 'Deadline the task was first given; set when it is created or first postponed'");
            }
            if (!ccrm_column_exists($pdo, 'tasks', 'deadline_moves')) {
                $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `deadline_moves` INT NOT NULL DEFAULT 0 COMMENT 'How many times the deadline was pushed to a later date'");
            }
            require_once __DIR__ . '/api/task_activity_lib.php';
            ccrm_migrate_task_activities($pdo);
            require_once __DIR__ . '/api/task_files_lib.php';
            ccrm_migrate_task_files($pdo);
        }
        if ((isset($payload['tasks']) && is_array($payload['tasks'])) || (isset($payload['projects']) && is_array($payload['projects']))) {
            ccrm_heal_clickup_columns($pdo);
        }
        if ((isset($payload['tasks']) && is_array($payload['tasks'])) || (isset($payload['tickets']) && is_array($payload['tickets']))) {
            require_once __DIR__ . '/api/project_breakdown_migrations.php';
            ccrm_heal_project_breakdown_columns($pdo);
        }
        if (isset($payload['leads']) && is_array($payload['leads']) && !$ccrm_skip_writes('leads', 'leads')) {
            ccrm_ensure_timeline_written_at($pdo); // rows another writer added survive a stale lead save
            // A newer event type (e.g. 'attachment') must be in the ENUM before the INSERT below, even when a
            // stale worker stamped the schema fingerprint without running the migration.
            ccrm_migrate_timeline_event_types($pdo);
            ccrm_lead_quiet_heal($pdo); // leads.stale_snooze_until / stale_notified_sig: server-owned, never written here, but a lead row must carry them
            if (!ccrm_column_exists($pdo, 'timeline_events', 'external_url')) {
                $pdo->exec("ALTER TABLE `timeline_events` ADD COLUMN `external_url` VARCHAR(255) NULL COMMENT 'Deep link path into the external system (e.g. /c/xyz?m=abc)'");
            }
            // The task a comment note belongs to (written by the MCP add_task_comment tool, carried through every save below).
            if (!ccrm_column_exists($pdo, 'timeline_events', 'task_id')) {
                $pdo->exec("ALTER TABLE `timeline_events` ADD COLUMN `task_id` VARCHAR(50) NULL COMMENT 'The task a note comments on (written by the MCP add_task_comment tool); NULL for every other entry. No foreign key: the note stays on the client timeline when the task goes'");
            }
            // The contact person's first / last name, written right after the lead upsert below.
            if (!ccrm_column_exists($pdo, 'leads', 'contact_first_name')) {
                $pdo->exec("ALTER TABLE `leads` ADD COLUMN `contact_first_name` VARCHAR(100) NULL AFTER `contact_person`");
            }
            if (!ccrm_column_exists($pdo, 'leads', 'contact_last_name')) {
                $pdo->exec("ALTER TABLE `leads` ADD COLUMN `contact_last_name` VARCHAR(100) NULL AFTER `contact_first_name`");
            }
        }
        if (!ccrm_table_exists($pdo, 'mail_envelopes')) {
            try {
                $pdo->exec(
                    "CREATE TABLE IF NOT EXISTS `mail_envelopes` (
                      `mailbox_key` VARCHAR(100) NOT NULL COMMENT 'c:<company mailbox id> or u:<user email>',
                      `folder` VARCHAR(120) NOT NULL COMMENT 'Canonical UI folder key (INBOX, Sent, or custom folder)',
                      `uid` BIGINT NOT NULL,
                      `event_id` VARCHAR(64) NOT NULL,
                      `subject` VARCHAR(500) NOT NULL DEFAULT '',
                      `from_name` VARCHAR(255) NOT NULL DEFAULT '',
                      `from_address` VARCHAR(255) NOT NULL DEFAULT '',
                      `to_name` VARCHAR(255) NOT NULL DEFAULT '',
                      `to_address` VARCHAR(255) NOT NULL DEFAULT '',
                      `email_date` DATETIME NULL,
                      `is_outgoing` TINYINT(1) NOT NULL DEFAULT 0,
                      `seen` TINYINT(1) NOT NULL DEFAULT 0,
                      `size` INT NOT NULL DEFAULT 0,
                      `message_id` VARCHAR(255) NOT NULL DEFAULT '',
                      `in_reply_to` VARCHAR(255) NOT NULL DEFAULT '',
                      `references_hdr` TEXT NULL,
                      `preview` VARCHAR(500) NOT NULL DEFAULT '',
                      `attachment_count` INT NOT NULL DEFAULT 0,
                      `timeline_hidden` TINYINT(1) NOT NULL DEFAULT 0,
                      `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                      PRIMARY KEY (`mailbox_key`, `folder`, `uid`),
                      INDEX `idx_mail_envelopes_lookup` (`mailbox_key`, `folder`, `email_date` DESC, `uid` DESC)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
                );
            } catch (\Throwable $e) {}
        }

        if ((isset($payload['tasks']) && is_array($payload['tasks']) && !$ccrm_skip_writes('tasks', 'tasks'))
            || (isset($payload['recurringTasks']) && is_array($payload['recurringTasks']))) {
            if (!ccrm_column_exists($pdo, 'tasks', 'task_kind')) {
                $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `task_kind` VARCHAR(20) NULL COMMENT 'NULL = normal task, recurring = series template'");
            }
            if (!ccrm_column_exists($pdo, 'tasks', 'recurrence_json')) {
                $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `recurrence_json` TEXT NULL COMMENT 'Template only: recurrence schedule config and cursor'");
            }
            if (!ccrm_column_exists($pdo, 'tasks', 'recurring_source_id')) {
                $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `recurring_source_id` VARCHAR(50) NULL COMMENT 'Occurrence only: template id'");
            }
            if (!ccrm_column_exists($pdo, 'tasks', 'recurring_occurrence_date')) {
                $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `recurring_occurrence_date` DATE NULL COMMENT 'Occurrence only: the unshifted scheduled date'");
            }
            if (!ccrm_index_exists($pdo, 'tasks', 'idx_task_kind')) {
                try { $pdo->exec("ALTER TABLE `tasks` ADD INDEX `idx_task_kind` (`task_kind`)"); } catch (\Throwable $e) {}
            }
            if (!ccrm_index_exists($pdo, 'tasks', 'idx_task_recurring_source')) {
                try { $pdo->exec("ALTER TABLE `tasks` ADD INDEX `idx_task_recurring_source` (`recurring_source_id`)"); } catch (\Throwable $e) {}
            }
            if (!ccrm_index_exists($pdo, 'tasks', 'uq_recurring_occurrence')) {
                try { $pdo->exec("ALTER TABLE `tasks` ADD UNIQUE KEY `uq_recurring_occurrence` (`recurring_source_id`, `recurring_occurrence_date`)"); } catch (\Throwable $e) {}
            }
        }

        if (isset($payload['employees']) && is_array($payload['employees']) && !$ccrm_skip_writes('employees', 'employees')) {
            if (ccrm_table_exists($pdo, 'employees') && !ccrm_column_exists($pdo, 'employees', 'contractor_type')) {
                $pdo->exec("ALTER TABLE `employees` ADD COLUMN `contractor_type` VARCHAR(20) NULL COMMENT 'person | sole_trader | company (for kind = contractor)' AFTER `kind`");
            }
        }

        if (isset($payload['employeeSalaries']) && is_array($payload['employeeSalaries']) && !$ccrm_skip_writes('employees', 'employeeSalaries')) {
            if (ccrm_table_exists($pdo, 'employee_salaries') && !ccrm_column_exists($pdo, 'employee_salaries', 'labor_cost')) {
                $pdo->exec("ALTER TABLE `employee_salaries` ADD COLUMN `labor_cost` DECIMAL(12, 2) NULL COMMENT 'Cena práce from the payslip, typed by hand; employees only' AFTER `total_paid`");
            }
            if (ccrm_table_exists($pdo, 'employee_salaries') && !ccrm_column_exists($pdo, 'employee_salaries', 'net_pay')) {
                $pdo->exec("ALTER TABLE `employee_salaries` ADD COLUMN `net_pay` DECIMAL(12, 2) NULL COMMENT 'Na výplatu from the payslip, typed by hand; employees only' AFTER `labor_cost`");
            }
            if (ccrm_table_exists($pdo, 'employee_salaries') && !ccrm_column_exists($pdo, 'employee_salaries', 'closed_at')) {
                $pdo->exec("ALTER TABLE `employee_salaries` ADD COLUMN `closed_at` DATETIME NULL COMMENT 'Month closed: stamped when first paid in full; locks its time entries; cleared only by an admin reopen' AFTER `note`");
            }
            if (ccrm_table_exists($pdo, 'employee_salaries') && !ccrm_column_exists($pdo, 'employee_salaries', 'closed_by')) {
                $pdo->exec("ALTER TABLE `employee_salaries` ADD COLUMN `closed_by` VARCHAR(255) NULL COMMENT 'Who saved the record that closed the month' AFTER `closed_at`");
            }
        }

        // 4.14 writes the recurring rule's watermark (recurringRuleDeletion.ts).
        if (isset($payload['financialRecords']) && is_array($payload['financialRecords']) && !$ccrm_skip_writes('financial', 'financialRecords')) {
            if (ccrm_table_exists($pdo, 'financial_records') && !ccrm_column_exists($pdo, 'financial_records', 'recurring_materialized_through')) {
                $pdo->exec("ALTER TABLE `financial_records` ADD COLUMN `recurring_materialized_through` DATE NULL COMMENT 'Recurring rule: every charge on or before this day is stored or deliberately absent; the schedule only draws after it'");
            }
        }

        // Offer categories: the table, and the column that files an offer under one.
        // A worker still holding the previous release's schema.php can stamp the
        // schema fingerprint without having created either (see the 4-place rule).
        if (isset($payload['offerCategories']) && is_array($payload['offerCategories']) && !$ccrm_skip_writes('invoices', 'offerCategories')) {
            if (!ccrm_table_exists($pdo, 'offer_categories')) {
                $pdo->exec("CREATE TABLE IF NOT EXISTS `offer_categories` (
                  `id` VARCHAR(50) NOT NULL PRIMARY KEY,
                  `name` VARCHAR(150) NOT NULL,
                  `parent_id` VARCHAR(50) NULL,
                  `level` INT NOT NULL DEFAULT 1,
                  `sort_order` INT NOT NULL DEFAULT 0,
                  `color` VARCHAR(30) NULL,
                  `icon` VARCHAR(50) NULL,
                  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                  INDEX idx_oc_parent (`parent_id`),
                  INDEX idx_oc_level (`level`)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
            }
        }
        if (isset($payload['invoicesOffers']) && is_array($payload['invoicesOffers']) && !$ccrm_skip_writes('invoices', 'invoicesOffers')) {
            if (!ccrm_column_exists($pdo, 'invoices_offers', 'category_id')) {
                $pdo->exec("ALTER TABLE `invoices_offers` ADD COLUMN `category_id` VARCHAR(50) NULL COMMENT 'offer_categories.id - not a foreign key, the app clears it when a category is deleted' AFTER `custom_template_style_json`");
            }
        }
        // Same guard for the AI offer template columns the upsert below names: a worker
        // on a cached schema.php can stamp SCHEMA_FINGERPRINT without adding them, and
        // every save then fails with "Unknown column" until `php ccrm migrate` runs.
        if (isset($payload['aiCustomTemplates']) && is_array($payload['aiCustomTemplates']) && !$ccrm_skip_writes('general_config', 'aiCustomTemplates')) {
            if (!ccrm_column_exists($pdo, 'ai_custom_templates', 'layout_json')) {
                $pdo->exec("ALTER TABLE `ai_custom_templates` ADD COLUMN `layout_json` TEXT NULL AFTER `badge_style`");
            }
            if (!ccrm_column_exists($pdo, 'ai_custom_templates', 'document_json')) {
                $pdo->exec("ALTER TABLE `ai_custom_templates` ADD COLUMN `document_json` LONGTEXT NULL AFTER `layout_json`");
            }
        }

        // Stock tables gained `updated_at` (MCP change visibility). The upserts below do not name it,
        // but a database without it must not lag behind the migration: heal it here, outside the transaction.
        foreach (['suppliers' => 'suppliers', 'warehouseItems' => 'warehouse_items', 'warehouseBatches' => 'warehouse_batches', 'warehouseMovements' => 'warehouse_movements'] as $stockKey => $stockTable) {
            if (isset($payload[$stockKey]) && is_array($payload[$stockKey]) && !$ccrm_skip_writes('warehouse', $stockKey)) {
                if (!ccrm_column_exists($pdo, $stockTable, 'updated_at')) {
                    $pdo->exec("ALTER TABLE `{$stockTable}` ADD COLUMN `updated_at` TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)");
                }
            }
        }

        // Tombstone table (deleted_records): same rule as a column heal. Outside the transaction (DDL
        // commits); ccrm_record_deleted() is fail-soft on top, so a push never 500s over it.
        ccrm_heal_deleted_records($pdo); // table + recycle-bin columns (api/deleted_records.php)
        if (!ccrm_table_exists($pdo, 'client_contacts')) { require_once __DIR__ . '/api/client_contacts_lib.php'; ccrm_migrate_client_contacts($pdo); }

        if (isset($payload['leads']) && is_array($payload['leads']) && !$ccrm_skip_writes('leads', 'leads')) {
            if (!ccrm_column_exists($pdo, 'leads', 'company_client_id')) {
                $pdo->exec("ALTER TABLE `leads` ADD COLUMN `company_client_id` VARCHAR(50) NULL AFTER `client_category_id`");
            }
            if (!ccrm_column_exists($pdo, 'leads', 'contact_role')) {
                $pdo->exec("ALTER TABLE `leads` ADD COLUMN `contact_role` VARCHAR(120) NULL AFTER `company_client_id`");
            }
            if (!ccrm_column_exists($pdo, 'leads', 'contact_tags')) {
                $pdo->exec("ALTER TABLE `leads` ADD COLUMN `contact_tags` TEXT NULL AFTER `contact_role`");
            }
            if (!ccrm_column_exists($pdo, 'leads', 'assigned_employees')) {
                $pdo->exec("ALTER TABLE `leads` ADD COLUMN `assigned_employees` TEXT NULL COMMENT 'JSON array of user names working on the lead besides its owner' AFTER `owner`");
            }
            if (!ccrm_column_exists($pdo, 'leads', 'custom_fields_json')) {
                $pdo->exec("ALTER TABLE `leads` ADD COLUMN `custom_fields_json` LONGTEXT NULL COMMENT 'JSON map of custom lead attribute values keyed by attribute id' AFTER `ticket_allowed_emails`");
            }
            if (!ccrm_index_exists($pdo, 'leads', 'idx_lead_company_client')) {
                try { $pdo->exec("ALTER TABLE `leads` ADD INDEX `idx_lead_company_client` (`company_client_id`)"); } catch (\Throwable $e) {}
            }
        }

        if (isset($payload['orders']) && is_array($payload['orders']) && !$ccrm_skip_writes('orders', 'orders') && ccrm_table_exists($pdo, 'orders')) {
            if (!ccrm_column_exists($pdo, 'orders', 'project_id')) {
                $pdo->exec("ALTER TABLE `orders` ADD COLUMN `project_id` VARCHAR(50) NULL COMMENT 'References projects.id: the project this order belongs to' AFTER `supplier_id`");
            }
            if (!ccrm_index_exists($pdo, 'orders', 'idx_orders_project')) {
                try { $pdo->exec("ALTER TABLE `orders` ADD INDEX `idx_orders_project` (`project_id`)"); } catch (\Throwable $e) {}
            }
        }

        if ((isset($payload['tasks']) || isset($payload['recurringTasks'])) && !$ccrm_skip_writes('tasks', 'tasks')) {
            if (!ccrm_column_exists($pdo, 'tasks', 'related_agency_worker_id')) {
                $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `related_agency_worker_id` VARCHAR(64) NULL AFTER `related_ticket_id`");
            }
            if (!ccrm_index_exists($pdo, 'tasks', 'idx_task_agency_worker')) {
                try { $pdo->exec("ALTER TABLE `tasks` ADD INDEX `idx_task_agency_worker` (`related_agency_worker_id`)"); } catch (\Throwable $e) {}
            }
            if (!ccrm_column_exists($pdo, 'tasks', 'category')) {
                $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `category` VARCHAR(32) NULL");
            }
            if (!ccrm_column_exists($pdo, 'tasks', 'reopens_json')) {
                $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `reopens_json` TEXT NULL");
            }
            if (!ccrm_task_people_ready($pdo)) { require_once __DIR__ . '/api/task_people_migrations.php'; ccrm_task_people_add_columns($pdo); } // user ids beside the task names
            if (!ccrm_column_exists($pdo, 'tasks', 'conclusion_source')) { $pdo->exec("ALTER TABLE `tasks` ADD COLUMN `conclusion_source` VARCHAR(20) NULL"); } // the task upsert below names it
        }
        if (!empty($payload['tickets']) && !ccrm_column_exists($pdo, 'tickets', 'watcher_ids_json')) { require_once __DIR__ . '/api/task_people_migrations.php'; ccrm_task_people_add_columns($pdo); } // watcher user ids

        if (isset($payload['tickets']) && is_array($payload['tickets']) && !$ccrm_skip_writes('tickets', 'tickets')) {
            if (ccrm_table_exists($pdo, 'tickets')) {
                if (!ccrm_column_exists($pdo, 'tickets', 'agency_worker_id')) {
                    $pdo->exec("ALTER TABLE `tickets` ADD COLUMN `agency_worker_id` VARCHAR(64) NULL AFTER `client_id`");
                }
                if (!ccrm_index_exists($pdo, 'tickets', 'idx_tickets_agency_worker')) {
                    try { $pdo->exec("ALTER TABLE `tickets` ADD INDEX `idx_tickets_agency_worker` (`agency_worker_id`)"); } catch (\Throwable $e) {}
                }
            }
        }

        $pdo->beginTransaction();

        // 4.1. Save system settings & configurations.
        //
        // Admin writes every key. A non-admin with a settings permission writes
        // only the keys that permission covers — otherwise pipeline_stages=edit
        // looked saved in the UI and reverted on the next GET, because this
        // block used to be admin-only.
        $canSettingsGeneral = $isAdmin || ccrm_perm_can_edit($perms, 'general_config');
        $canSettingsPipeline = $isAdmin || ccrm_perm_can_edit($perms, 'pipeline_stages');
        $canSettingsSources = $isAdmin || ccrm_perm_can_edit($perms, 'traffic_sources');
        $canSettingsAi = $isAdmin || ccrm_perm_can_edit($perms, 'ai_config');
        if (isset($payload['settings']) && ($canSettingsGeneral || $canSettingsPipeline || $canSettingsSources || $canSettingsAi)) {
            $s = $payload['settings'];

            // Preserve masked secrets: merge the inbound integrations config over
            // the one already stored, keeping any secret the client left masked
            // (see ccrm_mask_secrets in the GET branch). A real inbound value —
            // including '' to clear — still overwrites the stored secret. If the
            // client omits integrationsConfig entirely, keep the stored value
            // untouched rather than wiping it.
            $existingIntegrationsRaw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'INTEGRATIONS_CONFIG'")->fetchColumn();
            $existingIntegrations = ($existingIntegrationsRaw !== false && $existingIntegrationsRaw !== null) ? json_decode($existingIntegrationsRaw, true) : [];
            if (!is_array($existingIntegrations)) { $existingIntegrations = []; }
            if (isset($s['integrationsConfig']) && is_array($s['integrationsConfig'])) {
                // A blank secret only clears the stored one when the client says the
                // user did it (`clearSecrets`); a stale blank from an old tab is ignored.
                $clearSecrets = isset($s['clearSecrets']) && is_array($s['clearSecrets'])
                    ? array_values(array_filter($s['clearSecrets'], 'is_string'))
                    : [];
                // Leave a trail in the audit log whenever a stored secret meets a blank:
                // who cleared which key, or that a blank was ignored. Key names only.
                foreach (ccrm_integration_secret_keys() as $secretKey) {
                    $inboundSecret = $s['integrationsConfig'][$secretKey] ?? null;
                    if (!empty($existingIntegrations[$secretKey]) && array_key_exists($secretKey, $s['integrationsConfig'])
                        && ($inboundSecret === null || $inboundSecret === '')) {
                        $cleared = in_array($secretKey, $clearSecrets, true);
                        ccrm_audit_log($pdo, $sessionUser, $cleared ? 'settings.secret_cleared' : 'settings.secret_blank_ignored', $secretKey);
                    }
                }
                $mergedIntegrations = ccrm_merge_secrets($s['integrationsConfig'], $existingIntegrations, ccrm_integration_secret_keys(), $clearSecrets);
                // Encrypt secrets at rest before persisting. Values preserved from
                // storage are already encrypted (encrypt is a no-op on them).
                $mergedIntegrations = ccrm_encrypt_config_secrets($mergedIntegrations, ccrm_integration_secret_keys());
                $integrationsValue = ccrm_settings_json($mergedIntegrations ?: (object)[]);
            } else {
                $integrationsValue = ($existingIntegrationsRaw !== false && $existingIntegrationsRaw !== null) ? $existingIntegrationsRaw : ccrm_settings_json((object)[]);
            }

            // Accounting connectors: same masked-secret merge, plus the same
            // "omitted means unchanged" rule. Writing NULL whenever the client
            // did not send these keys silently wiped the saved company billing
            // identity and API credentials on any unrelated settings save.
            $existingBillingRaw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'COMPANY_BILLING_SETTINGS'")->fetchColumn();
            $billingValue = ($existingBillingRaw !== false && $existingBillingRaw !== null) ? $existingBillingRaw : null;
            // The GET sends these two blobs only to roles that use them (invoices,
            // financial, general_config); everyone else holds an empty default, which
            // must never be written back over the stored company identity and keys.
            $canSeeBilling = ccrm_can($scope, 'invoices') || ccrm_can($scope, 'financial') || ccrm_can($scope, 'general_config');
            if ($canSeeBilling && array_key_exists('companyBillingSettings', $s) && is_array($s['companyBillingSettings'])) {
                $billingValue = ccrm_settings_json($s['companyBillingSettings']);
            }

            $existingInvIntRaw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'INVOICING_INTEGRATIONS'")->fetchColumn();
            $existingInvInt = ($existingInvIntRaw !== false && $existingInvIntRaw !== null) ? json_decode($existingInvIntRaw, true) : [];
            if (!is_array($existingInvInt)) { $existingInvInt = []; }
            $invIntValue = ($existingInvIntRaw !== false && $existingInvIntRaw !== null) ? $existingInvIntRaw : null;
            if ($canSeeBilling && array_key_exists('invoicingIntegrations', $s) && is_array($s['invoicingIntegrations'])) {
                $mergedInvInt = ccrm_merge_invoicing_secrets($s['invoicingIntegrations'], $existingInvInt);
                $mergedInvInt = ccrm_encrypt_invoicing_secrets($mergedInvInt);
                $invIntValue = ccrm_settings_json($mergedInvInt);
            }

            $existingTicketSettingsRaw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'TICKET_SETTINGS'")->fetchColumn();
            $existingTicketSettings = ($existingTicketSettingsRaw !== false && $existingTicketSettingsRaw !== null) ? json_decode($existingTicketSettingsRaw, true) : [];
            if (!is_array($existingTicketSettings)) { $existingTicketSettings = []; }
            $ticketSettingsValue = ($existingTicketSettingsRaw !== false && $existingTicketSettingsRaw !== null) ? $existingTicketSettingsRaw : null;
            // Settings → Tickets is gated on general_config. $canEditTickets stays
            // on the ticket columns that ride along on projects, leads and tasks,
            // so a project save cannot overwrite a mailbox the caller never saw.
            $canWriteTicketSettings = $canSettingsGeneral || $canEditTickets;
            if ($canWriteTicketSettings && array_key_exists('ticketSettings', $s) && is_array($s['ticketSettings'])) {
                $mergedTicketSettings = ccrm_merge_secrets($s['ticketSettings'], $existingTicketSettings, ['imapPassword', 'openAiKey']);
                $mergedTicketSettings = ccrm_encrypt_config_secrets($mergedTicketSettings, ['imapPassword', 'openAiKey']);
                $ticketSettingsValue = ccrm_settings_json($mergedTicketSettings);
            }

            $settingsList = [
                // Every list and map below follows one contract: a key the client
                // did not send means unchanged (null is skipped further down). It
                // used to fall back to `[]` / a default, so any save that merely
                // lacked a list (a script, an old tab, an API client) emptied the
                // pipeline stages, sources and categories for everyone.
                // '' is a real value: "no custom name, use the default". Only an omitted key means unchanged.
                'SYSTEM_NAME' => isset($s['systemName']) && is_string($s['systemName']) ? trim($s['systemName']) : null,
                'SYSTEM_LANGUAGE' => isset($s['systemLanguage']) && is_string($s['systemLanguage']) && $s['systemLanguage'] !== '' ? $s['systemLanguage'] : null,
                'SYSTEM_CURRENCY' => isset($s['systemCurrency']) && is_string($s['systemCurrency']) ? $s['systemCurrency'] : null,
                // The stage list also never saves empty: a lead has to sit in some
                // stage, and an empty list hides every lead from the pipeline.
                'LEAD_STATES' => ccrm_settings_list_value($s, 'leadStates', false),
                'LEAD_SOURCES' => ccrm_settings_list_value($s, 'leadSources', true),
                'LEAD_CATEGORIES' => ccrm_settings_list_value($s, 'leadCategories', true),
                'DIVISIONS' => ccrm_settings_list_value($s, 'divisions', true),
                'DIVISION_COLORS' => ccrm_settings_list_value($s, 'divisionColors', true),
                // Omitted (or empty) means unchanged, the same contract as the
                // SLA and auto-assignment blobs below: a client that predates
                // permanent ids must not be able to wipe the map and send every
                // web form already deployed back to positional numbering.
                'LEAD_SOURCE_IDS' => !empty($s['leadSourceIds']) && is_array($s['leadSourceIds'])
                    ? ccrm_settings_json(ccrm_normalize_list_ids($s['leadSources'] ?? [], $s['leadSourceIds']))
                    : null,
                'LEAD_CATEGORY_IDS' => !empty($s['leadCategoryIds']) && is_array($s['leadCategoryIds'])
                    ? ccrm_settings_json(ccrm_normalize_list_ids($s['leadCategories'] ?? [], $s['leadCategoryIds']))
                    : null,
                'LEAD_STATE_COLORS' => ccrm_settings_list_value($s, 'leadStateColors', true),
                'LEAD_SOURCE_COLORS' => ccrm_settings_list_value($s, 'leadSourceColors', true),
                'LEAD_CATEGORY_COLORS' => ccrm_settings_list_value($s, 'leadCategoryColors', true),
                'LEAD_STAGE_GROUPS' => ccrm_settings_list_value($s, 'leadStageGroups', true),
                'LEAD_STATE_PARENTS' => ccrm_settings_list_value($s, 'leadStateParents', true),
                'LEAD_STATE_FOLLOWUP' => ccrm_settings_list_value($s, 'leadStateFollowUp', true),
                // Omitted means unchanged (null is skipped below), the same
                // contract as the auto-assignment settings underneath: a client
                // that knows nothing about SLA limits must not clear everyone
                // else's by saving an unrelated setting.
                'LEAD_STATE_SLA' => isset($s['leadStateSla']) && is_array($s['leadStateSla'])
                    ? ccrm_settings_json((object)ccrm_normalize_lead_state_sla($s['leadStateSla']))
                    : null,
                // Omitted means unchanged (null is skipped below): an older client
                // that knows nothing about auto-assignment must not switch it off
                // for everyone else simply by saving an unrelated setting.
                'LEAD_ASSIGNMENT' => isset($s['leadAssignment']) && is_array($s['leadAssignment'])
                    ? ccrm_settings_json(ccrm_normalize_lead_assignment($s['leadAssignment']))
                    : null,
                'LEAD_ATTRIBUTES' => isset($s['leadAttributes']) && is_array($s['leadAttributes'])
                    ? ccrm_settings_json(ccrm_normalize_lead_attributes($s['leadAttributes']))
                    : null,
                // Same contract: omitted means unchanged, so an older client
                // cannot switch automatic project creation off for everyone.
                // The per-category rules get the contract one level down as
                // well: a client that predates them sends no `categoryTypes`
                // key at all, and reading that as "no rules" would wipe the
                // operator's mapping the first time such a client saved
                // anything unrelated. A client that knows about them always
                // sends the key, empty map included, so clearing the last rule
                // still works.
                'PROJECT_AUTO_CREATE' => isset($s['projectAutoCreate']) && is_array($s['projectAutoCreate'])
                    ? ccrm_settings_json(ccrm_normalize_project_auto_create(
                        array_key_exists('categoryTypes', $s['projectAutoCreate'])
                            ? $s['projectAutoCreate']
                            : array_merge(
                                $s['projectAutoCreate'],
                                ['categoryTypes' => (array)ccrm_project_auto_create_config($pdo)['categoryTypes']]
                            )
                    ))
                    : null,
                'TASK_STATES' => ccrm_settings_list_value($s, 'taskStates', false),
                'TASK_STATE_COLORS' => ccrm_settings_list_value($s, 'taskStateColors', true),
                'TASK_STATE_TIMER_ACTIONS' => ccrm_task_state_timer_actions_value($s),
                // Omitted means unchanged: a client that predates Settings → Tasks
                // must not switch the option off for everyone by saving an
                // unrelated setting.
                'TASK_SETTINGS' => isset($s['taskSettings']) && is_array($s['taskSettings'])
                    ? ccrm_settings_json(ccrm_normalize_task_settings($s['taskSettings']))
                    : null,
                // Omitted means unchanged: a client that predates the editor must
                // not reset everyone's statuses by saving an unrelated setting.
                'PROJECT_STATUSES' => isset($s['projectStatuses']) && is_array($s['projectStatuses'])
                    ? ccrm_settings_json(ccrm_normalize_project_statuses($s['projectStatuses']))
                    : null,
                // Omitted means unchanged, like the lists above.
                'PRICE_LEVELS' => isset($s['priceLevels']) && is_array($s['priceLevels'])
                    ? ccrm_settings_json(ccrm_normalize_price_levels($s['priceLevels']))
                    : null,
                // Same contract as PROJECT_STATUSES: omitted means unchanged.
                'OFFER_STATUSES' => isset($s['offerStatuses']) && is_array($s['offerStatuses'])
                    ? ccrm_settings_json(ccrm_normalize_offer_statuses($s['offerStatuses']))
                    : null,
                'INVOICE_STATUSES' => isset($s['invoiceStatuses']) && is_array($s['invoiceStatuses'])
                    ? ccrm_settings_json(ccrm_normalize_offer_statuses($s['invoiceStatuses'], ccrm_default_invoice_status_defs()))
                    : null,
                // Same contract as OFFER_STATUSES: omitted means unchanged. The
                // client normalizes the list; the server only has to keep it.
                'ORDER_STATUSES' => isset($s['orderStatuses']) && is_array($s['orderStatuses'])
                    ? ccrm_settings_json(array_values($s['orderStatuses']))
                    : null,
                'TICKET_STATUSES' => $canWriteTicketSettings && isset($s['ticketStatuses']) && is_array($s['ticketStatuses'])
                    ? ccrm_settings_json(array_values($s['ticketStatuses']))
                    : null,
                'TICKET_SETTINGS' => $ticketSettingsValue,
                'INTEGRATIONS_CONFIG' => $integrationsValue,
                'COMPANY_BILLING_SETTINGS' => $billingValue,
                'INVOICING_INTEGRATIONS' => $invIntValue,
                // Same contract: omitted means unchanged. No UI currently sends
                // `customLabels` at all, so without this an unrelated save (e.g.
                // just the system name) would wipe it for every client by writing
                // `{}` over whatever was stored. array_key_exists (not isset) so an
                // intentionally-empty-but-present value still counts as "sent".
                'CUSTOM_LABELS' => array_key_exists('customLabels', $s) ? ccrm_settings_json($s['customLabels']) : null,
            ];

            $insSet = $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)");
            $settingsAllowedKeys = [];
            if ($canSettingsGeneral) {
                $settingsAllowedKeys = array_merge($settingsAllowedKeys, [
                    'SYSTEM_NAME', 'SYSTEM_LANGUAGE', 'SYSTEM_CURRENCY',
                    'TASK_STATES', 'TASK_STATE_COLORS', 'TASK_STATE_TIMER_ACTIONS', 'CUSTOM_LABELS',
                    'COMPANY_BILLING_SETTINGS', 'INVOICING_INTEGRATIONS',
                    'PROJECT_AUTO_CREATE', 'PROJECT_STATUSES', 'OFFER_STATUSES', 'INVOICE_STATUSES', 'ORDER_STATUSES', 'PRICE_LEVELS', 'TASK_SETTINGS',
                    'TICKET_STATUSES', 'TICKET_SETTINGS',
                    'LEAD_ATTRIBUTES',
                ]);
            }
            if ($canSettingsPipeline) {
                $settingsAllowedKeys = array_merge($settingsAllowedKeys, [
                    'LEAD_STATES', 'LEAD_CATEGORIES', 'LEAD_CATEGORY_IDS',
                    'LEAD_STATE_COLORS', 'LEAD_CATEGORY_COLORS',
                    'LEAD_STAGE_GROUPS', 'LEAD_STATE_PARENTS', 'LEAD_STATE_FOLLOWUP',
                    'LEAD_STATE_SLA', 'LEAD_ASSIGNMENT', 'LEAD_ATTRIBUTES',
                ]);
            }
            if ($canSettingsSources) {
                $settingsAllowedKeys = array_merge($settingsAllowedKeys, [
                    'LEAD_SOURCES', 'LEAD_SOURCE_IDS', 'LEAD_SOURCE_COLORS',
                    // The settings screen gates the task-state list and the lead
                    // category list behind this same permission (SettingsView's
                    // getPermission("traffic_sources")). Refusing them here while the
                    // UI accepted the edit made the rename revert on the next reload
                    // with no message at all.
                    'TASK_STATES', 'TASK_STATE_COLORS', 'TASK_STATE_TIMER_ACTIONS',
                    'LEAD_CATEGORIES', 'LEAD_CATEGORY_IDS', 'LEAD_CATEGORY_COLORS',
                    // Divisions live on the same screen behind the same gate.
                    // Missing from every list, they were refused even for an
                    // admin — and silently, on an install that never stored
                    // the row, because a never-stored key counts as defaults.
                    'DIVISIONS', 'DIVISION_COLORS',
                ]);
            }
            if ($canSettingsAi) {
                $settingsAllowedKeys[] = 'INTEGRATIONS_CONFIG';
            }
            $settingsAllowed = array_flip($settingsAllowedKeys);
            $storedSettingsForSkip = fetch_system_settings($pdo);
            foreach ($settingsList as $k => $v) {
                // A null here means "nothing inbound and nothing stored" — skip it
                // rather than writing a NULL row over a value another writer may
                // have just saved.
                if ($v === null) {
                    continue;
                }
                if (!isset($settingsAllowed[$k])) {
                    // Same contract as the collections: a key this role may not
                    // write is reported, not swallowed, so the client can warn and
                    // stop treating its local copy as saved. Only a key whose value
                    // actually differs from what is stored counts — the client sends
                    // the whole settings blob on every push, and an unchanged key it
                    // may not write is not lost work.
                    // A key that was never stored is echoed defaults, not an edit.
                    // Values, not strings: see ccrm_setting_value_same (older encoders, fresh secret IVs).
                    if (!array_key_exists($k, $storedSettingsForSkip) || ccrm_setting_value_same($k, (string)$storedSettingsForSkip[$k], (string)$v)) {
                        continue;
                    }
                    $skipTag = 'settings:' . $k;
                    if (!in_array($skipTag, $permissionSkipped, true)) {
                        $permissionSkipped[] = $skipTag;
                        error_log('[ccrm] permissionSkipped: ' . $skipTag . ' (setting this role may not write differs from the stored value)');
                    }
                    continue;
                }
                $insSet->execute([$k, $v]);
            }
            ccrm_audit_log($pdo, $sessionUser, 'settings.update', 'System settings / integrations updated');
        }

        // Save Roles RBAC registry (admin-only).
        //
        // Every sync push always echoes back the client's current in-memory
        // `roles` state (see pushStateToServer in App.tsx), even for pushes that
        // have nothing to do with roles. If a client's roles state hasn't
        // finished loading yet (e.g. a push that races the initial GET), that
        // empty array would silently overwrite a populated registry here — the
        // same class of bug ccrm_delete_omitted guards against for DB rows, but
        // this blob had no such guard. Refuse to replace a non-empty registry
        // with an empty one.
        // A non-admin push echoes the roles they were shown. Writing them is
        // Admin-only (a pm_managers editor could otherwise assign Admin). When
        // the echo actually differs from the registry, say so — a silent skip
        // advances the client's baseline and the new role vanishes on reload.
        if (!$isAdmin && isset($payload['roles']) && is_array($payload['roles']) && $payload['roles']) {
            $storedRolesRaw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'ROLES_RBAC'")->fetchColumn();
            $storedRoles = ($storedRolesRaw !== false && $storedRolesRaw !== null && $storedRolesRaw !== '')
                ? json_decode($storedRolesRaw, true) : null;
            if (!is_array($storedRoles) || !$storedRoles) {
                $storedRoles = ccrm_fallback_roles();
            }
            $roleSig = function (array $role): string {
                $perms = (isset($role['permissions']) && is_array($role['permissions'])) ? $role['permissions'] : [];
                ksort($perms);
                $layout = (isset($role['defaultNavLayout']) && is_array($role['defaultNavLayout']))
                    ? array_values($role['defaultNavLayout']) : [];
                return json_encode([
                    strtolower(trim((string)($role['name'] ?? ''))),
                    $perms,
                    $layout,
                ], JSON_UNESCAPED_UNICODE);
            };
            $storedByName = [];
            foreach ($storedRoles as $er) {
                if (is_array($er) && !empty($er['name'])) {
                    $storedByName[strtolower(trim((string)$er['name']))] = $roleSig($er);
                }
            }
            $incomingNames = [];
            $rolesDiffer = false;
            foreach ($payload['roles'] as $r) {
                if (!is_array($r) || empty($r['name'])) continue;
                $key = strtolower(trim((string)$r['name']));
                $incomingNames[$key] = true;
                if (!isset($storedByName[$key]) || $storedByName[$key] !== $roleSig($r)) {
                    $rolesDiffer = true;
                    break;
                }
            }
            // Only someone who was shown the whole registry can be deleting a
            // role by leaving it out. Everyone else was handed their own role.
            if (!$rolesDiffer && ccrm_can($scope, 'pm_managers')) {
                foreach ($storedByName as $key => $_) {
                    if (!isset($incomingNames[$key])) {
                        $rolesDiffer = true;
                        break;
                    }
                }
            }
            if ($rolesDiffer) {
                $ccrm_note_out_of_scope('roles');
            }
        }
        if ($isAdmin && isset($payload['roles']) && is_array($payload['roles'])) {
            $existingRolesRaw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'ROLES_RBAC'")->fetchColumn();
            $existingRolesCount = 0;
            if ($existingRolesRaw !== false && $existingRolesRaw !== null) {
                $existingRolesDecoded = json_decode($existingRolesRaw, true);
                if (is_array($existingRolesDecoded)) {
                    $existingRolesCount = count($existingRolesDecoded);
                }
            }
            if (empty($payload['roles']) && $existingRolesCount > 0) {
                error_log(sprintf(
                    '[ccrm] BLOCKED roles.update: incoming roles array is empty but %d role(s) exist — likely an empty/stale client push; roles left untouched.',
                    $existingRolesCount
                ));
            } else {
                $incomingRoles = $payload['roles'];
                $incomingNames = [];
                foreach ($incomingRoles as $r) {
                    if (is_array($r) && !empty($r['name'])) {
                        $incomingNames[strtolower(trim((string)$r['name']))] = true;
                    }
                }
                $existingRolesMap = [];
                if (isset($existingRolesDecoded) && is_array($existingRolesDecoded)) {
                    foreach ($existingRolesDecoded as $er) {
                        if (is_array($er) && !empty($er['name'])) {
                            $existingRolesMap[strtolower(trim((string)$er['name']))] = $er;
                        }
                    }
                }
                foreach (ccrm_protected_role_names() as $pName) {
                    $pKey = strtolower($pName);
                    if (!isset($incomingNames[$pKey])) {
                        if (isset($existingRolesMap[$pKey])) {
                            $incomingRoles[] = $existingRolesMap[$pKey];
                        } else {
                            $fb = ccrm_find_role(ccrm_fallback_roles(), $pName);
                            if ($fb) {
                                $incomingRoles[] = $fb;
                            }
                        }
                    }
                }
                $insSet = $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)");
                $insSet->execute(['ROLES_RBAC', json_encode($incomingRoles)]);
                ccrm_audit_log($pdo, $sessionUser, 'roles.update', 'RBAC role registry updated');
            }
        }

        // 4.2. Synchronize Users list
        if (isset($payload['users']) && is_array($payload['users'])) {
            // Existing rows with their current password hashes so we can preserve
            // a user's password when the client does not send a new one.
            $emailToUser = [];
            $idToUser = [];
            $userRows = $pdo->query("SELECT * FROM `users`")->fetchAll(PDO::FETCH_ASSOC);
            foreach ($userRows as $r) {
                $emailToUser[strtolower(trim($r['email']))] = $r;
                $idToUser[$r['id']] = $r;
            }
            // An incoming record is "existing" by its id first, then by e-mail.
            // Resolving by e-mail alone made a changed address look like a brand
            // new account: on an install at its seat limit the edit was refused
            // as a new seat and the old address came back after a reload.
            $resolveExistingUser = function (array $pu) use ($idToUser, $emailToUser): ?array {
                if (!empty($pu['id']) && isset($idToUser[$pu['id']])) return $idToUser[$pu['id']];
                $puEmail = strtolower(trim((string)($pu['email'] ?? '')));
                return $emailToUser[$puEmail] ?? null;
            };

            $existingHashes = [];
            $existingMeta = [];
            $existingRoles = [];
            foreach ($userRows as $r) {
                $existingHashes[$r['id']] = $r['password_hash'];
                $existingMeta[$r['id']] = $r['metadata_json'];
                $existingRoles[$r['id']] = $r['role'];
            }

            // A colleague's row in a non-admin push is refused below. Tag it only
            // when the fields the users screen edits actually differ — a v1
            // client sends every account on every save, and an unchanged echo
            // is not lost work.
            $roleRegistryForUsers = $isAdmin ? [] : ccrm_load_roles($pdo);
            $userPushDiffers = function (array $stored, array $incoming) use ($roleRegistryForUsers, $existingHashes): bool {
                if (trim((string)($incoming['name'] ?? '')) !== trim((string)($stored['name'] ?? ''))) return true;
                if (strtolower(trim((string)($incoming['email'] ?? ''))) !== strtolower(trim((string)($stored['email'] ?? '')))) return true;
                $wantRole = ccrm_canonical_role_name($roleRegistryForUsers, (string)($incoming['role'] ?? ''));
                $haveRole = ccrm_canonical_role_name($roleRegistryForUsers, (string)($stored['role'] ?? ''));
                if ($wantRole !== $haveRole) return true;
                if (array_key_exists('color', $incoming)) {
                    $haveColor = (string)($stored['color'] ?? '');
                    if ($haveColor === '') $haveColor = '#3b82f6';
                    if ((string)($incoming['color'] ?? '#3b82f6') !== $haveColor) return true;
                }
                if (array_key_exists('avatar', $incoming)
                    && (string)($incoming['avatar'] ?? '') !== (string)($stored['avatar'] ?? '')) return true;
                $pwd = isset($incoming['password']) ? trim((string)$incoming['password']) : '';
                if ($pwd !== '' && !ccrm_is_hash($pwd)) {
                    $hash = (string)($existingHashes[$stored['id']] ?? '');
                    if ($hash === '' || !password_verify($pwd, $hash)) return true;
                }
                if (array_key_exists('activityLog', $incoming) && is_array($incoming['activityLog'])) {
                    $meta = json_decode((string)($stored['metadata_json'] ?? ''), true);
                    $storedLog = (is_array($meta) && isset($meta['activityLog']) && is_array($meta['activityLog']))
                        ? array_values($meta['activityLog']) : [];
                    if (json_encode(array_values($incoming['activityLog']), JSON_UNESCAPED_UNICODE) !== json_encode($storedLog, JSON_UNESCAPED_UNICODE)) return true;
                }
                return false;
            };

            $existingUserIds = array_keys($existingHashes);
            $processedUserIds = [];

            // Seat limit from the licence (null = unlimited, and null is also what
            // an unlicensed install gets — never lock anyone out of managing their
            // own team just because a licence is missing). Accounts that already
            // exist are NEVER touched by this: being over the limit after a
            // downgrade only stops the team growing further.
            //
            // The budget is measured against the state this push will LEAVE
            // BEHIND, so an admin who removes one colleague and adds another in
            // the same save is not refused for momentarily "exceeding" a limit
            // they end up respecting. Deletions are resolved the same way the
            // delete step below resolves them.
            $seatLimit = function_exists('ccrm_license_seat_limit') ? ccrm_license_seat_limit($pdo) : null;
            $seatsAfterDeletes = count($existingUserIds);
            if ($seatLimit !== null && $isAdmin) {
                $payloadUserIds = [];
                foreach ($payload['users'] as $pu) {
                    if (empty($pu['email'])) continue;
                    $puEmail = strtolower(trim($pu['email']));
                    $puExisting = $resolveExistingUser($pu);
                    $payloadUserIds[] = $puExisting
                        ? $puExisting['id']
                        : ($pu['id'] ?? ('u-' . md5($puEmail)));
                }
                $plannedDeletes = $isDeltaSync
                    ? $deletionsFor('users', $existingUserIds)
                    : array_diff($existingUserIds, $payloadUserIds);
                // The account performing the sync is never deleted, so it never
                // frees a seat either.
                $plannedDeletes = array_diff($plannedDeletes, [$sessionUser['id']]);
                $seatsAfterDeletes = max(0, count($existingUserIds) - count($plannedDeletes));
            }

            $insUser = $pdo->prepare("INSERT INTO `users` (`id`, `name`, `email`, `password_hash`, `role`, `avatar`, `color`, `metadata_json`) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `name` = VALUES(`name`), `email` = VALUES(`email`), `password_hash` = VALUES(`password_hash`), `role` = VALUES(`role`), `avatar` = VALUES(`avatar`), `color` = VALUES(`color`), `metadata_json` = VALUES(`metadata_json`)");

            foreach ($payload['users'] as $u) {
                if (empty($u['email'])) {
                    continue;
                }
                $uEmail = strtolower(trim($u['email']));
                $existingRecord = $resolveExistingUser($u);
                $userId = $existingRecord ? $existingRecord['id'] : ($u['id'] ?? ('u-' . md5($uEmail)));

                // Creating an account past the licensed seat count. Refused here
                // as well as in the UI: the settings screen is one client of this
                // endpoint, not a gate in front of it.
                if ($existingRecord === null && $seatLimit !== null && $seatsAfterDeletes >= $seatLimit) {
                    $seatRejections[] = (string) $u['email'];
                    continue;
                }

                // The row being written must BE the session user. Matching the payload's
                // e-mail alone let a payload carrying a colleague's id and the caller's
                // own e-mail pass as "self" while resolving to the colleague's row.
                $isSelf = ($sessionUser !== null) && ($sessionUser['id'] ?? '') === $userId;

                // SECURITY: a non-admin may only modify their OWN record and can
                // never change their role (prevents self-promotion to admin).
                if (!$isAdmin && !$isSelf) {
                    if ($existingRecord === null || $userPushDiffers($existingRecord, $u)) {
                        $ccrm_note_out_of_scope('users');
                    }
                    continue;
                }
                if ($isAdmin) {
                    $role = ccrm_canonical_role_name(ccrm_load_roles($pdo), $u['role'] ?? '');
                } else {
                    // Lock to the stored role, ignoring any client value.
                    $role = $existingRoles[$userId] ?? ccrm_normalize_role($sessionUser['role'] ?? '');
                }
                // Login name and e-mail of the caller's own row: changeable only with
                // self.account. Task visibility is matched by NAME, so a name another
                // user already holds is refused (case-insensitive), and e-mails stay
                // unique. The password and preferences are never gated.
                $nameToStore = $u['name'];
                $emailToStore = $u['email'];
                if (!$isAdmin && $existingRecord !== null) {
                    $storedName = (string)($existingRecord['name'] ?? '');
                    $storedEmail = (string)($existingRecord['email'] ?? '');
                    if (!ccrm_can($scope, 'self.account')) {
                        $nameToStore = $storedName;
                        $emailToStore = $storedEmail;
                        if (trim((string)$u['name']) !== trim($storedName) || trim((string)$u['email']) !== trim($storedEmail)) {
                            $ccrm_note_out_of_scope('users:account');
                        }
                    } else {
                        $nameKey = mb_strtolower(trim((string)$u['name']), 'UTF-8');
                        if ($nameKey !== mb_strtolower(trim($storedName), 'UTF-8')) {
                            $nameTaken = false;
                            foreach ($userRows as $other) {
                                if ($other['id'] !== $userId && mb_strtolower(trim((string)$other['name']), 'UTF-8') === $nameKey) {
                                    $nameTaken = true;
                                    break;
                                }
                            }
                            if ($nameTaken || $nameKey === '') {
                                $nameToStore = $storedName;
                                $ccrm_note_out_of_scope('users:nameTaken');
                            }
                        }
                        $mailKey = strtolower(trim((string)$u['email']));
                        if ($mailKey !== strtolower(trim($storedEmail))
                            && isset($emailToUser[$mailKey]) && $emailToUser[$mailKey]['id'] !== $userId) {
                            $emailToStore = $storedEmail;
                            $ccrm_note_out_of_scope('users:emailTaken');
                        }
                    }
                }

                // Audit any admin-driven role change.
                if ($isAdmin && isset($existingRoles[$userId]) && $existingRoles[$userId] !== $role) {
                    ccrm_audit_log($pdo, $sessionUser, 'user.role_change',
                        $u['email'] . ': ' . $existingRoles[$userId] . ' -> ' . $role);
                }

                $metaJson = isset($u['metadata_json']) ? (is_array($u['metadata_json']) ? json_encode($u['metadata_json']) : $u['metadata_json']) : (isset($u['metadata']) ? (is_array($u['metadata']) ? json_encode($u['metadata']) : $u['metadata']) : null);
                // A record with no metadata at all says nothing about it: keep the
                // stored blob (language, preferences, mailbox credentials) rather
                // than writing NULL over it.
                if ($metaJson === null && isset($existingMeta[$userId]) && $existingMeta[$userId] !== null) {
                    $metaJson = $existingMeta[$userId];
                }
                // The account activity log the users screen shows lives inside the
                // metadata blob — it has no column of its own, and the read side
                // used to hand back an empty list no matter what was saved.
                if (array_key_exists('activityLog', $u) && is_array($u['activityLog'])) {
                    $metaArr = json_decode((string)($metaJson ?? ''), true);
                    if (!is_array($metaArr)) $metaArr = [];
                    $metaArr['activityLog'] = array_values($u['activityLog']);
                    $metaJson = json_encode($metaArr, JSON_UNESCAPED_UNICODE);
                }
                // Keep the stored IMAP/SMTP password when the client sent it masked.
                $metaJson = ccrm_merge_user_metadata($metaJson, $existingMeta[$userId] ?? null, !$isSelf);

                // Password handling:
                //  - a new, non-empty, non-hashed password is bcrypt-hashed;
                //  - otherwise we preserve the existing hash;
                //  - brand-new users with no password get an unusable random hash
                //    (admin must set one) rather than a predictable default.
                $incoming = isset($u['password']) ? trim((string)$u['password']) : '';
                $passwordChanged = false;
                if ($incoming !== '' && !ccrm_is_hash($incoming)
                    && isset($existingHashes[$userId]) && $existingHashes[$userId] !== ''
                    && password_verify($incoming, $existingHashes[$userId])) {
                    // The same password again. The client keeps the plaintext on
                    // the record after a change and re-sends it with every push;
                    // re-hashing it produced a fresh salt each time, "changed" was
                    // true on every push, and every push logged that colleague out.
                    $hash = $existingHashes[$userId];
                } elseif ($incoming !== '') {
                    $hash = ccrm_hash_password($incoming);
                    // Only a genuinely new password counts: the client may echo back
                    // the stored hash unchanged, and that must not log anyone out.
                    $passwordChanged = isset($existingHashes[$userId])
                        && $existingHashes[$userId] !== ''
                        && $hash !== $existingHashes[$userId]
                        && !ccrm_is_hash($incoming);
                } elseif (isset($existingHashes[$userId]) && $existingHashes[$userId] !== '') {
                    $hash = $existingHashes[$userId];
                } else {
                    $hash = password_hash(bin2hex(random_bytes(16)), PASSWORD_DEFAULT);
                }

                $insUser->execute([
                    $userId,
                    $nameToStore,
                    $emailToStore,
                    $hash,
                    $role,
                    $u['avatar'] ?? null,
                    $u['color'] ?? '#3b82f6',
                    $metaJson
                ]);

                if ($existingRecord === null) {
                    $seatsAfterDeletes++;
                }

                // A new password retires every session that the old one could reach,
                // except the one making this change (which just proved it knows the
                // new password by setting it).
                if ($passwordChanged && $userId !== ($sessionUser['id'] ?? '')) {
                    ccrm_invalidate_user_sessions($pdo, $userId);
                    ccrm_audit_log($pdo, $sessionUser, 'user.password_change', (string)$u['email']);
                }

                $processedUserIds[] = $userId;
            }

            // Remove any users not in payload, but never delete the account that
            // is performing this sync (prevents accidental self-lockout).
            // Admin-only: a non-admin's payload only ever "processes" their own
            // record, so running this for them would delete every other user.
            if ($isAdmin) {
                $usersToDelete = $isDeltaSync
                    ? $deletionsFor('users', $existingUserIds)
                    : array_diff($existingUserIds, $processedUserIds);
                if (!empty($usersToDelete)) {
                    // Clean up only after accounts that are really gone. The session
                    // user is skipped and the circuit breaker may refuse the rest; acting
                    // on the requested list deleted the passkeys and remembered logins of
                    // accounts that stayed, so they could no longer sign in (2026-12-14).
                    $removedUserIds = ccrm_delete_omitted($pdo, 'users', $usersToDelete, $baseSyncedAt, [$sessionUser['id']], true, $isDeltaSync);
                    if (!empty($removedUserIds)) {
                        try {
                            $delPkStmt = $pdo->prepare("DELETE FROM `user_passkeys` WHERE `user_id` = ?");
                            foreach ($removedUserIds as $delUid) {
                                $delPkStmt->execute([$delUid]);
                            }
                        } catch (\Throwable $e) { /* ignore if table missing */ }
                        // A removed account must not be signed back in by a remembered browser.
                        foreach ($removedUserIds as $delUid) {
                            ccrm_remember_revoke_user($pdo, (string)$delUid);
                        }
                        ccrm_audit_log($pdo, $sessionUser, 'user.delete', 'Removed users: ' . implode(', ', $removedUserIds));
                    }
                    $refusedUserIds = array_values(array_diff(array_map('strval', $usersToDelete), $removedUserIds, [(string)$sessionUser['id']]));
                    if (!empty($refusedUserIds)) {
                        ccrm_audit_log($pdo, $sessionUser, 'user.delete_refused', 'Refused to remove users: ' . implode(', ', $refusedUserIds));
                    }
                }
            } elseif ($isDeltaSync) {
                $refusedUserDeletes = array_diff($deletionsFor('users', $existingUserIds), [$sessionUser['id']]);
                if ($refusedUserDeletes) {
                    $ccrm_note_out_of_scope('users:delete');
                }
            }
        }

        // 4.2.5. Synchronize Project Types & Projects
        // Project types this push deletes. Applied after the projects section,
        // once that push's own project deletions have happened.
        $ptPendingDelete = [];
        if (isset($payload['projectTypes']) && is_array($payload['projectTypes']) && !$ccrm_skip_writes('general_config', 'projectTypes')) {
            // (`has_tickets` column healing runs before the transaction opens — see above.)
            $existingPtIds = $pdo->query("SELECT `id` FROM `project_types`")->fetchAll(PDO::FETCH_COLUMN);
            $processedPtIds = [];
            $insPt = $pdo->prepare("INSERT INTO `project_types` (`id`, `name`, `description`, `icon`, `color`, `attributes_json`, `has_timeline`, `has_gantt`, `has_deadline`, `has_invoice_date`, `deadline_warning_days`, `deadline_required`, `has_files`, `has_tickets`, `file_fields_json`, `list_columns_json`, `timeline_event_types_json`, `timeline_attributes_json`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `name`=VALUES(`name`), `description`=VALUES(`description`), `icon`=VALUES(`icon`), `color`=VALUES(`color`), `attributes_json`=VALUES(`attributes_json`), `has_timeline`=VALUES(`has_timeline`), `has_gantt`=VALUES(`has_gantt`), `has_deadline`=VALUES(`has_deadline`), `has_invoice_date`=VALUES(`has_invoice_date`), `deadline_warning_days`=VALUES(`deadline_warning_days`), `deadline_required`=VALUES(`deadline_required`), `has_files`=VALUES(`has_files`), `has_tickets`=VALUES(`has_tickets`), `file_fields_json`=VALUES(`file_fields_json`), `list_columns_json`=VALUES(`list_columns_json`), `timeline_event_types_json`=VALUES(`timeline_event_types_json`), `timeline_attributes_json`=VALUES(`timeline_attributes_json`)");
            
            foreach ($payload['projectTypes'] as $pt) {
                if (!isset($pt['id'])) continue;
                $ptDeadlineRequired = !empty($pt['deadlineRequired']) ? 1 : 0;
                // A client older than the invoice-date switch sends none; keep what
                // is stored (a never-saved type follows its old deadline switch).
                if (array_key_exists('hasInvoiceDate', $pt)) {
                    $ptHasInvoiceDate = !empty($pt['hasInvoiceDate']) ? 1 : 0;
                } else {
                    $prevInv = $pdo->prepare("SELECT `has_invoice_date` FROM `project_types` WHERE `id` = ?");
                    $prevInv->execute([$pt['id']]);
                    $prevInvVal = $prevInv->fetchColumn();
                    $ptHasInvoiceDate = $prevInvVal === false ? (!empty($pt['hasDeadline']) ? 1 : 0) : (int)$prevInvVal;
                }
                $ptHasFiles = !empty($pt['hasFiles']) ? 1 : 0;
                $ptHasTickets = !empty($pt['hasTickets']) ? 1 : 0;
                $ptFileFields = json_encode(is_array($pt['fileFields'] ?? null) ? array_values($pt['fileFields']) : []);
                // A client older than these settings sends none of them; keep what
                // is stored instead of switching them off behind the user's back.
                if (!array_key_exists('fileFields', $pt) || !array_key_exists('hasTickets', $pt)) {
                    $prevPt = $pdo->prepare("SELECT `deadline_required`, `has_files`, `has_tickets`, `file_fields_json` FROM `project_types` WHERE `id` = ?");
                    $prevPt->execute([$pt['id']]);
                    if ($prevRow = $prevPt->fetch(PDO::FETCH_ASSOC)) {
                        if (!array_key_exists('fileFields', $pt)) {
                            $ptDeadlineRequired = (int)$prevRow['deadline_required'];
                            $ptHasFiles = (int)$prevRow['has_files'];
                            $ptFileFields = $prevRow['file_fields_json'] ?? '[]';
                        }
                        if (!array_key_exists('hasTickets', $pt)) {
                            $ptHasTickets = (int)($prevRow['has_tickets'] ?? 0);
                        }
                    }
                }
                // The projects-list layout, same rule as the file slots above: a
                // client that predates it sends no `listColumns` at all, and must
                // not flatten an arrangement somebody made from a newer one.
                $ptListColumns = json_encode(is_array($pt['listColumns'] ?? null) ? array_values($pt['listColumns']) : []);
                if (!array_key_exists('listColumns', $pt)) {
                    $prevCols = $pdo->prepare("SELECT `list_columns_json` FROM `project_types` WHERE `id` = ?");
                    $prevCols->execute([$pt['id']]);
                    if ($prevColsRow = $prevCols->fetch(PDO::FETCH_ASSOC)) {
                        $ptListColumns = $prevColsRow['list_columns_json'] ?? '[]';
                    }
                }
                // Attributes and timeline event types follow the same rule as the
                // pre-pass that manages their columns: absent means "unchanged",
                // never "none" — writing [] over them would orphan every value.
                $ptAttributesJson = json_encode($pt['attributes'] ?? []);
                $ptTimelineTypesJson = json_encode($pt['timelineEventTypes'] ?? []);
                if (!array_key_exists('attributes', $pt) || !array_key_exists('timelineEventTypes', $pt)) {
                    $prevLists = $pdo->prepare("SELECT `attributes_json`, `timeline_event_types_json` FROM `project_types` WHERE `id` = ?");
                    $prevLists->execute([$pt['id']]);
                    if ($prevListsRow = $prevLists->fetch(PDO::FETCH_ASSOC)) {
                        if (!array_key_exists('attributes', $pt)) $ptAttributesJson = $prevListsRow['attributes_json'] ?? '[]';
                        if (!array_key_exists('timelineEventTypes', $pt)) $ptTimelineTypesJson = $prevListsRow['timeline_event_types_json'] ?? '[]';
                    }
                }
                $insPt->execute([
                    $pt['id'],
                    $pt['name'],
                    $pt['description'] ?? '',
                    $pt['icon'],
                    $pt['color'],
                    $ptAttributesJson,
                    !empty($pt['hasTimeline']) ? 1 : 0,
                    !empty($pt['hasGantt']) ? 1 : 0,
                    !empty($pt['hasDeadline']) ? 1 : 0,
                    $ptHasInvoiceDate,
                    // Same clamp as normalizeDeadlineWarningDays on the client:
                    // a positive whole number of days, or 0 for "only once late".
                    max(0, min(365, (int)($pt['deadlineWarningDays'] ?? 0))),
                    $ptDeadlineRequired,
                    $ptHasFiles,
                    $ptHasTickets,
                    $ptFileFields,
                    $ptListColumns,
                    $ptTimelineTypesJson,
                    json_encode($pt['timelineAttributes'] ?? [])
                ]);
                $processedPtIds[] = $pt['id'];
            }
            // Deletion of Project Types.
            //
            // This is the most destructive delete-by-omission in the file: removing a
            // project type also DROPs its proj_data_/proj_timeline_/proj_gantt_ tables,
            // which is unrecoverable. It used to run straight from array_diff() with no
            // circuit breaker, so a v1 client that pushed before its state finished
            // loading (projectTypes: []) would drop every project type AND every
            // project's data tables — the same shape as the 2026-07-06 incident.
            // Gate it on the same guard every other table uses.
            $ptToDelete = $isDeltaSync
                ? $deletionsFor('projectTypes', $existingPtIds)
                : array_diff($existingPtIds, $processedPtIds);
            $ptToDelete = ccrm_filter_mass_delete($pdo, 'project_types', $ptToDelete, true, $isDeltaSync);
            if (!empty($ptToDelete) && !$ccrm_skip_deletes('general_config', 'projectTypes')) {
                // Carried out after the projects section below, so a push that
                // deletes a type's last projects and then the type lands both.
                $ptPendingDelete = array_values($ptToDelete);
            }
        }

        if (isset($payload['projects']) && is_array($payload['projects']) && !$ccrm_skip_writes('projects', 'projects')) {
            // (`value` / `invoice_date` / `completion_deadline` column healing runs
            // before the transaction opens — see above.)
            $existingProjRows = $pdo->query("SELECT `id`, `ticket_widget_enabled`, `ticket_public_hash` FROM `projects`")->fetchAll(PDO::FETCH_ASSOC);
            $existingProjIds = [];
            $existingProjMap = [];
            foreach ($existingProjRows as $epr) {
                $existingProjIds[] = $epr['id'];
                $existingProjMap[$epr['id']] = $epr;
            }
            $visibleProjIds = (!empty($scope['isAdmin']) || ccrm_can($scope, 'projects.view_all')) ? null : ccrm_visible_project_ids($pdo, $scope, $existingProjIds);
            $processedProjIds = [];

            $insProj = $pdo->prepare("INSERT INTO `projects` (`id`, `project_type_id`, `name`, `lead_id`, `client_id`, `status`, `division`, `rating`, `invoice_date`, `completion_deadline`, `delay_reason`, `start_date`, `finished_at`, `budget`, `value`, `custom_files_json`, `ticket_widget_enabled`, `ticket_allowed_domains`, `ticket_allowed_emails`, `ticket_public_hash`, `ticket_widget_config_json`, `archived`, `hours_budget`, `billable_rate`, `is_internal`, `contact_phone`, `contact_email`, `acceptance_criteria_json`, `github_repo`, `github_branch`, `clickup_lists_json`, `referral_lead_id`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `project_type_id`=VALUES(`project_type_id`), `name`=VALUES(`name`), `lead_id`=VALUES(`lead_id`), `client_id`=VALUES(`client_id`), `status`=VALUES(`status`), `division`=VALUES(`division`), `rating`=COALESCE(VALUES(`rating`), `rating`), `invoice_date`=VALUES(`invoice_date`), `completion_deadline`=VALUES(`completion_deadline`), `delay_reason`=VALUES(`delay_reason`), `start_date`=VALUES(`start_date`), `finished_at`=VALUES(`finished_at`), `budget`=VALUES(`budget`), `value`=VALUES(`value`), `custom_files_json`=COALESCE(VALUES(`custom_files_json`), `custom_files_json`), `ticket_widget_enabled`=VALUES(`ticket_widget_enabled`), `ticket_allowed_domains`=COALESCE(VALUES(`ticket_allowed_domains`), `ticket_allowed_domains`), `ticket_allowed_emails`=COALESCE(VALUES(`ticket_allowed_emails`), `ticket_allowed_emails`), `ticket_public_hash`=COALESCE(VALUES(`ticket_public_hash`), `ticket_public_hash`), `ticket_widget_config_json`=COALESCE(VALUES(`ticket_widget_config_json`), `ticket_widget_config_json`), `archived`=VALUES(`archived`), `hours_budget`=IF(? = 1, VALUES(`hours_budget`), `hours_budget`), `billable_rate`=IF(? = 1, VALUES(`billable_rate`), `billable_rate`), `is_internal`=IF(? = 1, VALUES(`is_internal`), `is_internal`), `contact_phone`=IF(? = 1, VALUES(`contact_phone`), `contact_phone`), `contact_email`=IF(? = 1, VALUES(`contact_email`), `contact_email`), `acceptance_criteria_json`=IF(? = 1, VALUES(`acceptance_criteria_json`), `acceptance_criteria_json`), `github_repo`=IF(? = 1, VALUES(`github_repo`), `github_repo`), `github_branch`=IF(? = 1, VALUES(`github_branch`), `github_branch`), `clickup_lists_json`=IF(? = 1, VALUES(`clickup_lists_json`), `clickup_lists_json`), `referral_lead_id`=IF(? = 1, VALUES(`referral_lead_id`), `referral_lead_id`)");

            // Manager assignments are replaced per project, never globally. The old
            // unconditional `DELETE FROM project_managers` assumed every push carried
            // a complete snapshot of every project — which stopped being true when the
            // delta protocol landed. A v2 client sends only the projects that changed
            // (and an empty list when none did), so that statement silently dropped the
            // managers of every project the payload did not happen to mention. Verified
            // reproducible before this change.
            $delMgr = $pdo->prepare("DELETE FROM `project_managers` WHERE `project_id` = ?");
            $insMgr = $pdo->prepare("INSERT IGNORE INTO `project_managers` (`project_id`, `user_id`) VALUES (?, ?)");
            $delEmp = $pdo->prepare("DELETE FROM `project_employees` WHERE `project_id` = ?");
            $insEmp = $pdo->prepare("INSERT IGNORE INTO `project_employees` (`project_id`, `user_id`) VALUES (?, ?)");

            foreach ($payload['projects'] as $p) {
                if (!isset($p['id']) || !isset($p['projectTypeId'])) continue;
                $projId = $p['id'];
                if ($visibleProjIds !== null && isset($existingProjMap[$projId]) && !isset($visibleProjIds[$projId])) { $processedProjIds[] = $projId; continue; }

                // A project's own name. Empty is stored as NULL rather than "",
                // so "unnamed" has one representation and the client's fallback
                // to the paired lead's name keeps working either way.
                $projName = trim((string)($p['name'] ?? ''));
                // Invoice date and deadline are calendar days. Anything that is not
                // one — "", null, a stray timestamp — clears the column instead of
                // making MySQL guess at a DATE it cannot parse.
                $projInvoiceDate = null;
                if (preg_match('/^(\d{4}-\d{2}-\d{2})/', (string)($p['invoiceDate'] ?? ''), $dm)) {
                    $projInvoiceDate = $dm[1];
                }
                // The completion deadline - a calendar day too, same rule.
                $projCompletionDeadline = preg_match('/^(\d{4}-\d{2}-\d{2})/', (string)($p['completionDeadline'] ?? ''), $cm) ? $cm[1] : null;
                // The real start and finish — calendar days too, same rule.
                $projStart = preg_match('/^(\d{4}-\d{2}-\d{2})/', (string)($p['startDate'] ?? ''), $sm) ? $sm[1] : null;
                $projFinished = preg_match('/^(\d{4}-\d{2}-\d{2})/', (string)($p['finishedAt'] ?? ''), $fm) ? $fm[1] : null;

                // Why the project is late. Required by the client once a project
                // is actually past its deadline; empty is stored as NULL so
                // "not late" and "late but unexplained" read the same way back.
                $projDelayReason = trim((string)($p['delayReason'] ?? ''));
                $projDelayReason = $projDelayReason === '' ? null : mb_substr($projDelayReason, 0, 500);

                // What the project may spend. Anything that is not a positive
                // amount — "", null, 0, garbage — means "no budget set".
                $projBudget = (isset($p['budget']) && is_numeric($p['budget']) && (float)$p['budget'] > 0)
                    ? round(min((float)$p['budget'], 999999999999.99), 2)
                    : null;

                // Total project / contract value from which invoices are billed.
                // Explicit 0 is preserved so a project sharing a lead does not fall back to lead.value.
                $projValue = (isset($p['value']) && is_numeric($p['value']) && (float)$p['value'] >= 0)
                    ? round(min((float)$p['value'], 999999999999.99), 2)
                    : null;

                // Star priority, 1-5, with 0 meaning "not rated". A client that
                // does not carry the key at all means "unchanged" — NULL, which
                // the COALESCE above turns into keeping what is stored, so a
                // client older than this field cannot wipe a rating. 0 is a real
                // value: it is how a rating is cleared again.
                $projRating = null;
                if (array_key_exists('rating', $p) && is_numeric($p['rating'])) {
                    $projRating = max(0, min(5, (int)$p['rating']));
                }

                // File slots added on this project alone. A client that sends no
                // list at all means "unchanged" — NULL, which the COALESCE above
                // turns into keeping what is stored.
                $projCustomFiles = null;
                if (array_key_exists('customFileFields', $p) && is_array($p['customFileFields'])) {
                    $cleanCustom = [];
                    foreach ($p['customFileFields'] as $cf) {
                        if (!is_array($cf) || empty($cf['id']) || trim((string)($cf['name'] ?? '')) === '') continue;
                        $cleanCustom[] = [
                            'id' => mb_substr((string)$cf['id'], 0, 100),
                            'name' => mb_substr(trim((string)$cf['name']), 0, 200),
                            'files' => is_array($cf['files'] ?? null) ? array_values($cf['files']) : [],
                        ];
                    }
                    $projCustomFiles = json_encode($cleanCustom);
                }

                $projTicketWidgetEnabled = array_key_exists('ticketWidgetEnabled', $p)
                    ? (!empty($p['ticketWidgetEnabled']) ? 1 : 0)
                    : (int)($existingProjMap[$projId]['ticket_widget_enabled'] ?? 0);
                $projTicketAllowedDomains = array_key_exists('ticketAllowedDomains', $p) && is_array($p['ticketAllowedDomains'])
                    ? json_encode(array_values(array_filter(array_map('trim', $p['ticketAllowedDomains']))), JSON_UNESCAPED_UNICODE)
                    : null;
                $projTicketAllowedEmails = array_key_exists('ticketAllowedEmails', $p) && is_array($p['ticketAllowedEmails'])
                    ? json_encode(array_values(array_filter(array_map('trim', $p['ticketAllowedEmails']))), JSON_UNESCAPED_UNICODE)
                    : null;
                $projTicketPublicHash = !empty($p['ticketPublicHash'])
                    ? trim((string)$p['ticketPublicHash'])
                    : (!empty($existingProjMap[$projId]['ticket_public_hash']) ? $existingProjMap[$projId]['ticket_public_hash'] : bin2hex(random_bytes(16)));
                $rawWidgetCfg = array_key_exists('ticketWidgetConfig', $p) && is_array($p['ticketWidgetConfig'])
                    ? $p['ticketWidgetConfig']
                    : null;
                if (array_key_exists('ticketRetainer', $p) && is_array($p['ticketRetainer'])) {
                    if (!is_array($rawWidgetCfg)) $rawWidgetCfg = [];
                    $rawWidgetCfg['retainer'] = $p['ticketRetainer'];
                }
                $projTicketWidgetConfig = is_array($rawWidgetCfg)
                    ? json_encode($rawWidgetCfg, JSON_UNESCAPED_UNICODE)
                    : null;
                if (!$canEditTickets) {
                    // Saving a project is not a ticket edit: keep the stored widget
                    // setup (NULL falls through the COALESCE in the upsert).
                    $projTicketWidgetEnabled = (int)($existingProjMap[$projId]['ticket_widget_enabled'] ?? 0);
                    $projTicketAllowedDomains = null;
                    $projTicketAllowedEmails = null;
                    $projTicketPublicHash = !empty($existingProjMap[$projId]['ticket_public_hash']) ? $existingProjMap[$projId]['ticket_public_hash'] : bin2hex(random_bytes(16));
                    $projTicketWidgetConfig = null;
                }

                // Archived state: column is NOT NULL DEFAULT 0, so never pass null into VALUES.
                $projArchived = !empty($p['archived']) ? 1 : 0;

                // Hours budget, billable rate and the internal flag. A client that
                // does not send the key leaves the stored value alone.
                $hoursSent = array_key_exists('hoursBudget', $p) ? 1 : 0;
                $projHours = ($hoursSent && is_numeric($p['hoursBudget']) && (float)$p['hoursBudget'] > 0)
                    ? round(min((float)$p['hoursBudget'], 999999.99), 2) : null;
                $rateSent = array_key_exists('billableRate', $p) ? 1 : 0;
                $projBillableRate = ($rateSent && is_numeric($p['billableRate']) && (float)$p['billableRate'] >= 0)
                    ? round(min((float)$p['billableRate'], 99999999.99), 2) : null;
                $internalSent = array_key_exists('isInternal', $p) ? 1 : 0;
                $projInternal = $internalSent ? (!empty($p['isInternal']) ? 1 : 0) : 0;

                // The phone WAAI pairs a WhatsApp chat to this project by. Free text like leads.phone;
                // a client that does not send the key leaves the stored value alone, "" clears it.
                $contactPhoneSent = array_key_exists('contactPhone', $p) ? 1 : 0;
                $projContactPhone = null;
                if ($contactPhoneSent) {
                    $projContactPhone = trim((string)preg_replace('/[\x00-\x1F\x7F]/u', '', (string)$p['contactPhone']));
                    $projContactPhone = $projContactPhone === '' ? null : mb_substr($projContactPhone, 0, 50);
                }

                // The contact's e-mail, same rules as the phone: key omitted = unchanged, "" clears.
                $contactEmailSent = array_key_exists('contactEmail', $p) ? 1 : 0;
                $projContactEmail = null;
                if ($contactEmailSent) {
                    $projContactEmail = trim((string)preg_replace('/[\x00-\x1F\x7F]/u', '', (string)$p['contactEmail']));
                    $projContactEmail = $projContactEmail === '' ? null : mb_substr($projContactEmail, 0, 190);
                }

                // Acceptance criteria: merged into the stored list, stamped by the server (api/project_scope.php).
                // A key the client omits leaves the stored list alone. The scope approval never rides on a save:
                // `scopeApprovedAt` / `scopeApprovedBy` in the payload are ignored (api/project_scope_action.php).
                $scope = ccrm_scope_resolve_write($pdo, (string)$projId, $p, $sessionUserName !== '' ? $sessionUserName : null);

                // GitHub pairing (api/github_pushes.php): a key the client omits leaves the stored value alone,
                // "" or an invalid value clears it. The repository is normalised to owner/name.
                $githubRepoSent = array_key_exists('githubRepo', $p) ? 1 : 0;
                $githubBranchSent = array_key_exists('githubBranch', $p) ? 1 : 0;
                $projGithubRepo = $githubRepoSent ? ccrm_github_normalize_repo($p['githubRepo']) : null;
                $projGithubBranch = $githubBranchSent ? ccrm_github_normalize_branch($p['githubBranch']) : null;
                $clickupListsSent = array_key_exists('clickupLists', $p) ? 1 : 0;
                $projClickupLists = $clickupListsSent ? ccrm_encode_clickup_lists($p['clickupLists']) : null;
                // Referral: an omitted key (an older client) leaves the stored value alone.
                $referralSent = array_key_exists('referralLeadId', $p) ? 1 : 0;

                $insProj->execute([
                    $projId,
                    $p['projectTypeId'],
                    $projName === '' ? null : mb_substr($projName, 0, 200),
                    empty($p['leadId']) ? null : $p['leadId'],
                    empty($p['clientId']) ? null : $p['clientId'],
                    $p['status'] ?? 'active',
                    !empty($p['division']) ? trim((string)$p['division']) : null,
                    $projRating,
                    $projInvoiceDate,
                    $projCompletionDeadline,
                    $projDelayReason,
                    $projStart,
                    $projFinished,
                    $projBudget,
                    $projValue,
                    $projCustomFiles,
                    $projTicketWidgetEnabled,
                    $projTicketAllowedDomains,
                    $projTicketAllowedEmails,
                    $projTicketPublicHash,
                    $projTicketWidgetConfig,
                    $projArchived,
                    $projHours,
                    $projBillableRate,
                    $projInternal,
                    $projContactPhone,
                    $projContactEmail,
                    $scope['criteria'],
                    $projGithubRepo,
                    $projGithubBranch,
                    $projClickupLists,
                    $referralSent && !empty($p['referralLeadId']) ? mb_substr((string)$p['referralLeadId'], 0, 50) : null,
                    $hoursSent,
                    $rateSent,
                    $internalSent,
                    $contactPhoneSent,
                    $contactEmailSent,
                    $scope['criteriaSent'],
                    $githubRepoSent,
                    $githubBranchSent,
                    $clickupListsSent,
                    $referralSent,
                ]);
                if ($clickupListsSent && $projClickupLists === null) {
                    ccrm_clickup_prune_project_tasks($pdo, (string)$projId);
                }

                // Only rewrite this project's managers when the payload actually carries
                // the list. An omitted `managers` key means "unchanged", not "none".
                if (array_key_exists('managers', $p) && is_array($p['managers'])) {
                    $mgrBefore = ccrm_child_snapshot($pdo, 'managers', $projId);
                    $delMgr->execute([$projId]);
                    foreach ($p['managers'] as $uid) {
                        $insMgr->execute([$projId, $uid]);
                    }
                    ccrm_child_bump($pdo, 'managers', $projId, $mgrBefore); // only on a real change
                }
                // Assigned employees: same rule, an omitted `employees` key means "unchanged".
                if (array_key_exists('employees', $p) && is_array($p['employees'])) {
                    $empBefore = ccrm_child_snapshot($pdo, 'employees', $projId);
                    $delEmp->execute([$projId]);
                    foreach ($p['employees'] as $uid) {
                        $insEmp->execute([$projId, (string)$uid]);
                    }
                    ccrm_child_bump($pdo, 'employees', $projId, $empBefore);
                }

                $processedProjIds[] = $projId;

                $safeId = preg_replace('/[^a-z0-9_]/', '', strtolower($p['projectTypeId']));
                
                // Save dynamic data
                if (isset($p['data']) && is_array($p['data'])) {
                    $dataTable = "proj_data_" . $safeId;
                    try {
                        $cols = ['id', 'project_id'];
                        $vals = [$projId, $projId]; 
                        $updParts = [];
                        foreach ($p['data'] as $k => $v) {
                            $colName = ccrm_attr_column($k);
                            // Verify column exists
                            if (ccrm_column_exists($pdo, $dataTable, $colName)) {
                                $cols[] = $colName;
                                // Lists/objects as JSON, booleans as words, text verbatim —
                                // the exact inverse of ccrm_decode_attr_value() on read.
                                $vals[] = ccrm_encode_attr_value($v);
                                $updParts[] = "`{$colName}`=VALUES(`{$colName}`)";
                            }
                        }
                        if (!empty($updParts)) {
                            $colsStr = implode(', ', array_map(function($c){return "`$c`";}, $cols));
                            $placeholders = implode(', ', array_fill(0, count($cols), '?'));
                            $updStr = implode(', ', $updParts);
                            $insData = "INSERT INTO `{$dataTable}` ({$colsStr}) VALUES ({$placeholders}) ON DUPLICATE KEY UPDATE {$updStr}";
                            $pdo->prepare($insData)->execute($vals);
                            if (isset($ragPdo) && $ragPdo) {
                                try { $ragPdo->prepare($insData)->execute($vals); } catch(\Exception $e) {}
                            }
                        } else {
                            // At least insert the basic row
                            $insData = "INSERT INTO `{$dataTable}` (`id`, `project_id`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `project_id`=VALUES(`project_id`)";
                            $pdo->prepare($insData)->execute([$projId, $projId]);
                            if (isset($ragPdo) && $ragPdo) {
                                try { $ragPdo->prepare($insData)->execute([$projId, $projId]); } catch(\Exception $e) {}
                            }
                        }
                    } catch (\Throwable $e) {
                        if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
                    }
                }

                // Save Timeline
                if (isset($p['timeline']) && is_array($p['timeline'])) {
                    $timelineTable = "proj_timeline_" . $safeId;
                    // The rows are replaced by delete-then-insert. If an insert throws
                    // (a bad value, a missing table), the delete must not stand: the
                    // swallowed error would otherwise commit an emptied timeline.
                    $pdo->exec("SAVEPOINT ccrm_proj_timeline");
                    try {
                        $pdo->prepare("DELETE FROM `{$timelineTable}` WHERE `project_id` = ?")->execute([$projId]);
                        if (isset($ragPdo) && $ragPdo) {
                            try { $ragPdo->prepare("DELETE FROM `{$timelineTable}` WHERE `project_id` = ?")->execute([$projId]); } catch(\Exception $e) {}
                        }

                        foreach ($p['timeline'] as $te) {
                            $cols = ['id', 'project_id', 'type', 'event_type', 'timestamp', 'title', 'content'];
                            $vals = [$te['id'], $projId, $te['type'], $te['eventType'] ?? null, $te['timestamp'], $te['title'], $te['content'] ?? null];

                            if (isset($te['data']) && is_array($te['data'])) {
                                foreach ($te['data'] as $k => $v) {
                                    $colName = ccrm_attr_column($k);
                                    if (ccrm_column_exists($pdo, $timelineTable, $colName)) {
                                        $cols[] = $colName;
                                        $vals[] = ccrm_encode_attr_value($v);
                                    }
                                }
                            }

                            $colsStr = implode(', ', array_map(function($c){return "`$c`";}, $cols));
                            $placeholders = implode(', ', array_fill(0, count($cols), '?'));
                            $insTime = "INSERT INTO `{$timelineTable}` ({$colsStr}) VALUES ({$placeholders})";
                            $pdo->prepare($insTime)->execute($vals);
                            if (isset($ragPdo) && $ragPdo) {
                                try { $ragPdo->prepare($insTime)->execute($vals); } catch(\Exception $e) {}
                            }
                        }
                    } catch (\Throwable $e) {
                        try { $pdo->exec("ROLLBACK TO SAVEPOINT ccrm_proj_timeline"); } catch (\Throwable $_) {}
                        if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
                    }
                }

                // Save Gantt
                if (isset($p['gantt']) && is_array($p['gantt'])) {
                    $ganttTable = "proj_gantt_" . $safeId;
                    // Same rule as the timeline above: a failed insert keeps the old rows.
                    $pdo->exec("SAVEPOINT ccrm_proj_gantt");
                    try {
                        $ganttBefore = ccrm_child_snapshot($pdo, 'gantt', $projId, $ganttTable);
                        $pdo->prepare("DELETE FROM `{$ganttTable}` WHERE `project_id` = ?")->execute([$projId]);
                        if (isset($ragPdo) && $ragPdo) {
                            try { $ragPdo->prepare("DELETE FROM `{$ganttTable}` WHERE `project_id` = ?")->execute([$projId]); } catch(\Exception $e) {}
                        }

                        $insGantt = $pdo->prepare("INSERT INTO `{$ganttTable}` (`id`, `project_id`, `title`, `contact_id`, `start_date`, `end_date`, `progress`) VALUES (?, ?, ?, ?, ?, ?, ?)");
                        $ragInsGantt = (isset($ragPdo) && $ragPdo) ? $ragPdo->prepare("INSERT INTO `{$ganttTable}` (`id`, `project_id`, `title`, `contact_id`, `start_date`, `end_date`, `progress`) VALUES (?, ?, ?, ?, ?, ?, ?)") : null;

                        foreach ($p['gantt'] as $ge) {
                            $args = [$ge['id'], $projId, $ge['title'], empty($ge['contactId']) ? null : $ge['contactId'], empty($ge['startDate']) ? null : $ge['startDate'], empty($ge['endDate']) ? null : $ge['endDate'], $ge['progress'] ?? 0];
                            $insGantt->execute($args);
                            if ($ragInsGantt) try { $ragInsGantt->execute($args); } catch(\Exception $e) {}
                        }
                        ccrm_child_bump($pdo, 'gantt', $projId, $ganttBefore, $ganttTable); // only on a real change
                    } catch (\Throwable $e) {
                        try { $pdo->exec("ROLLBACK TO SAVEPOINT ccrm_proj_gantt"); } catch (\Throwable $_) {}
                        if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
                    }
                }
            }

            // Deletion of Projects. Cascades to every proj_data_/proj_timeline_/
            // proj_gantt_ row for the project, so it gets the same circuit breaker
            // as the other tables rather than deleting straight from array_diff().
            $projToDelete = $isDeltaSync
                ? $deletionsFor('projects', $existingProjIds)
                : array_diff($existingProjIds, $processedProjIds);
            $projToDelete = ccrm_filter_mass_delete($pdo, 'projects', $projToDelete, false, $isDeltaSync);
            if ($visibleProjIds !== null) $projToDelete = array_values(array_filter($projToDelete, fn($id) => isset($visibleProjIds[(string)$id])));
            if (!empty($projToDelete) && !$ccrm_skip_deletes('projects', 'projects')) {
                // Tasks stay on the board, unlinked (record_delete_lib.php, shared with MCP).
                ccrm_delete_project_rows($pdo, $projToDelete);
            }
        }

        // Deletion of Project Types (queued above).
        //
        // A project type is a template. Deleting it used to CASCADE to every
        // project of that type and DROP their data, timeline and Gantt tables, so
        // removing an "obsolete" template erased the projects made from it. A type
        // that still has projects (archived ones included) is now refused and
        // reported in `deleteBlocked`: its projects have to be moved to another
        // type or deleted first. The FK is ON DELETE RESTRICT as a backstop.
        if (!empty($ptPendingDelete)) {
            $ptInUse = $pdo->prepare("SELECT 1 FROM `projects` WHERE `project_type_id` = ? LIMIT 1");
            $delPt = $pdo->prepare("DELETE FROM `project_types` WHERE `id` = ?");
            $ptRefused = [];
            foreach ($ptPendingDelete as $ptId) {
                $ptInUse->execute([$ptId]);
                $hasProjects = $ptInUse->fetchColumn() !== false;
                $ptInUse->closeCursor();
                if ($hasProjects) {
                    $ptRefused[] = $ptId;
                    continue;
                }
                $delPt->execute([$ptId]);
                // Queue the dynamic-table DROPs for AFTER the commit. Running DDL
                // here implicitly commits the transaction in MySQL, so the final
                // commit() then threw "There is no active transaction" and the whole
                // push reported a 500 even though the rows had been written — and
                // every earlier write in the request lost its rollback. Deferring
                // keeps the transaction intact; the tables are orphaned rather than
                // dropped if the transaction is rolled back, which is recoverable
                // (dropping them is not). The type has no projects left, so the
                // tables hold no project's data.
                $safeId = preg_replace('/[^a-z0-9_]/', '', strtolower($ptId));
                $deferredTableDrops[] = "proj_data_{$safeId}";
                $deferredTableDrops[] = "proj_timeline_{$safeId}";
                $deferredTableDrops[] = "proj_gantt_{$safeId}";
            }
            if ($ptRefused) {
                error_log('[ccrm] REFUSED project type delete, projects still use it: ' . implode(', ', $ptRefused));
                $GLOBALS['ccrm_delete_blocked'] = $GLOBALS['ccrm_delete_blocked'] ?? [];
                $GLOBALS['ccrm_delete_blocked']['project_types'] = array_values(array_unique(array_merge(
                    $GLOBALS['ccrm_delete_blocked']['project_types'] ?? [],
                    $ptRefused
                )));
            }
        }

        // 4.3. Synchronize Leads, Categories & Timelines (same table as clients)
        $canWriteLead = $isAdmin || ccrm_perm_can_edit($perms, 'leads');
        $canWriteClient = $isAdmin || ccrm_perm_can_edit($perms, 'clients');
        $leadDeletePerm = ccrm_perm_module($perms, 'leads');
        $clientDeletePerm = ccrm_perm_module($perms, 'clients');
        $canDeleteLead = $isAdmin || !empty($leadDeletePerm['delete']);
        $canDeleteClient = $isAdmin || !empty($clientDeletePerm['delete']);
        if (isset($payload['leads']) && is_array($payload['leads']) && ($canWriteLead || $canWriteClient || $canDeleteLead || $canDeleteClient)) {
            $stmt = $pdo->query("SELECT * FROM `leads`");
            $dbLeads = [];
            while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
                $dbLeads[$row['id']] = $row;
                $dbLeads[$row['id']]['categories'] = [];
                $dbLeads[$row['id']]['timeline'] = [];
            }

            // Fetch all categories
            $stmt = $pdo->query("SELECT * FROM `lead_categories`");
            while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
                if (isset($dbLeads[$row['lead_id']])) {
                    $dbLeads[$row['lead_id']]['categories'][] = $row['category_name'];
                }
            }

            // Fetch all timeline events
            $stmt = $pdo->query("SELECT * FROM `timeline_events`");
            while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
                if (isset($dbLeads[$row['lead_id']])) {
                    $dbLeads[$row['lead_id']]['timeline'][] = $row;
                }
            }

            $existingLeadIds = array_keys($dbLeads);
            $processedLeadIds = [];

            // Fallback owner for leads synced without an explicit owner. Resolved
            // from the real user table, never a hardcoded demo name.
            $defaultOwner = ccrm_default_owner($pdo);

            // Track every timeline event id written during this sync to prevent duplicates
            // within the same payload from violating the primary key constraint.
            $seenTimelineIds = [];

            $insLead = $pdo->prepare("INSERT INTO `leads` (
              `id`, `name`, `city`, `client_type`, `status`, `source`, `owner`, `division`, `value`, `adjustment`, `rating`, `phone`, `email`, 
              `company_id`, `tax_id`, `vat_id`, `contact_person`, `website`, `street`, `postal_code`, `country`, 
              `ai_summary`, `ai_summary_fingerprint`, `interest_note`, `referral_lead_id`, `client_id`,
              `establishment_date`, `legal_form`, `sk_nace`, `organization_size`, `ownership_type`, `data_source`, `dissolution_date`, `region`, `district`, `financial_summary`,
              `vat_validation_result`,
              `created_at`,
              `follow_ups`,
              `client_category_id`, `ticket_allowed_emails`, `archived`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              `name` = VALUES(`name`), `city` = VALUES(`city`), `client_type` = VALUES(`client_type`), `status` = VALUES(`status`), `source` = VALUES(`source`), `owner` = VALUES(`owner`), `division` = VALUES(`division`), `value` = VALUES(`value`), `adjustment` = VALUES(`adjustment`), `rating` = VALUES(`rating`), `phone` = VALUES(`phone`), `email` = VALUES(`email`), `company_id` = VALUES(`company_id`), `tax_id` = VALUES(`tax_id`), `vat_id` = VALUES(`vat_id`), `contact_person` = VALUES(`contact_person`), `website` = VALUES(`website`), `street` = VALUES(`street`), `postal_code` = VALUES(`postal_code`), `country` = VALUES(`country`), `ai_summary` = VALUES(`ai_summary`), `ai_summary_fingerprint` = VALUES(`ai_summary_fingerprint`), `interest_note` = VALUES(`interest_note`), `referral_lead_id` = VALUES(`referral_lead_id`), `client_id` = COALESCE(VALUES(`client_id`), `client_id`),
              `establishment_date` = VALUES(`establishment_date`), `legal_form` = VALUES(`legal_form`), `sk_nace` = VALUES(`sk_nace`), `organization_size` = VALUES(`organization_size`), `ownership_type` = VALUES(`ownership_type`), `data_source` = VALUES(`data_source`), `dissolution_date` = VALUES(`dissolution_date`), `region` = VALUES(`region`), `district` = VALUES(`district`),
              `vat_validation_result` = VALUES(`vat_validation_result`),
              `follow_ups` = VALUES(`follow_ups`),
              `client_category_id` = VALUES(`client_category_id`),
              `ticket_allowed_emails` = COALESCE(VALUES(`ticket_allowed_emails`), `ticket_allowed_emails`),
              `archived` = VALUES(`archived`),
              `created_at` = COALESCE(?, `created_at`)");
              // `created_at` is user-editable (the lead editor exposes the creation
              // date), so it has to be updated here too — otherwise the next pull
              // hands the old date back and the edit "disappears after a while".
              // COALESCE keeps the stored date when a payload omits createdAt,
              // instead of stamping today's date on it the way the INSERT fallback does.
              // NOTE: `financial_summary` is intentionally NOT updated here. It is
              // server-owned — generated by api/generate_report.php in the
              // background and written directly to the row. Letting the client's
              // (usually empty) copy overwrite it caused a wipe/regenerate loop
              // that burned OpenAI credits. It is still set on INSERT for new leads.

            foreach ($payload['leads'] as $l) {
                // Skip malformed items rather than letting a NULL id/name abort
                // the whole sync transaction mid-loop with a 500.
                if (!is_array($l) || empty($l['id']) || !isset($l['name']) || $l['name'] === '') {
                    continue;
                }
                $leadId = $l['id'];
                $processedLeadIds[] = $leadId;

                // A row the caller was never sent (a client while they only hold
                // leads, or the reverse) is not theirs to overwrite, whatever the
                // payload claims about its type.
                if (isset($dbLeads[$leadId]) && !ccrm_lead_row_visible($dbLeads[$leadId], $scope)) {
                    $ccrm_note_out_of_scope('leads:outside-scope');
                    continue;
                }

                // Clients live in the same table. A role with clients.edit but not
                // leads.edit (or the reverse) must still persist the rows it is
                // allowed to touch, instead of skip_writes('leads') no-op'ing the
                // whole collection with HTTP 200.
                // Contact first / last name and the full name composed from them (C18, contact_name.php).
                $contactName = ccrm_contact_name_for_sync($l, $dbLeads[$leadId] ?? null);
                if ($contactName !== null) $l['contactPerson'] = $contactName[2];

                // Optimization: Skip if the lead is identical to what we have in the DB.
                // Checked before the permission refusal below: an unchanged row is not a
                // refused write, and reporting it warned view-only roles about nothing.
                if (isset($dbLeads[$leadId]) && ccrm_leads_are_identical($l, $dbLeads[$leadId], $defaultOwner)) {
                    continue;
                }

                $isClientRow = (($l['clientType'] ?? 'person') !== 'person');
                if ($isClientRow ? !$canWriteClient : !$canWriteLead) {
                    $skipTag = $isClientRow ? 'leads:clients' : 'leads';
                    if (!in_array($skipTag, $permissionSkipped, true)) {
                        $permissionSkipped[] = $skipTag;
                    }
                    continue;
                }

                // Conflict guard: the stored lead moved on after this client's snapshot,
                // so what we hold is newer than what is being pushed. Keep the newer row.
                // $processedLeadIds already lists this id, so skipping the write here can
                // never make the lead look omitted and get deleted below.
                if (ccrm_write_would_clobber($dbLeads[$leadId] ?? null, $baseSyncedAt)) {
                    $conflictedIds['leads'][] = $leadId;
                    continue;
                }

                ccrm_apply_rename_links($pdo, $l, $dbLeads[$leadId] ?? null, $dbLeads); // a rename keeps the lead on its client
                $address = $l['address'] ?? [];

                $isNew = !isset($dbLeads[$leadId]);

                // Auto-assignment: a brand-new lead that nobody was put on goes to
                // the next project manager in the configured rotation (Settings →
                // Users). Deliberately limited to inserts — re-running it on every
                // sync would re-stamp an owner the moment somebody cleared one by
                // hand, and would keep re-rotating leads that are already assigned.
                // ccrm_auto_assign_owner() returns '' when the feature is off, so
                // the fallback below stays exactly what it always was.
                if ($isNew && trim((string)($l['owner'] ?? '')) === '') {
                    $autoOwner = ccrm_auto_assign_owner($pdo);
                    if ($autoOwner !== '') {
                        $l['owner'] = $autoOwner;
                        $assignedOwners[$leadId] = $autoOwner;
                    }
                }

                // A lead pushed without an owner is stored under the fallback one,
                // so the trigger payload has to carry that same name — otherwise
                // {{$trigger.owner}} resolves to empty for exactly the leads that
                // do have an owner in the database.
                $l['owner'] = $l['owner'] ?? $defaultOwner;

                $oldStatus = $isNew ? null : ($dbLeads[$leadId]['status'] ?? null);
                $leadTicketAllowedEmails = $canEditTickets && array_key_exists('ticketAllowedEmails', $l) && is_array($l['ticketAllowedEmails'])
                    ? json_encode(array_values(array_filter(array_map('trim', $l['ticketAllowedEmails']))), JSON_UNESCAPED_UNICODE)
                    : null;

                $insLead->execute([
                    $leadId,
                    $l['name'],
                    $l['city'] ?? '',
                    $l['clientType'] ?? 'person',
                    $l['status'] ?? 'new',
                    $l['source'] ?? 'website',
                    $l['owner'],
                    !empty($l['division']) ? trim((string)$l['division']) : null,
                    $l['value'] ?? 0.00,
                    $l['adjustment'] ?? 0.00,
                    $l['rating'] ?? 3,
                    $l['phone'] ?? null,
                    $l['email'] ?? null,
                    $l['companyId'] ?? null,
                    $l['taxId'] ?? null,
                    $l['vatId'] ?? null,
                    $l['contactPerson'] ?? null,
                    $l['website'] ?? null,
                    $address['street'] ?? null,
                    $address['postalCode'] ?? null,
                    $address['country'] ?? 'Slovakia',
                    $l['aiSummary'] ?? null,
                    $l['aiSummaryFingerprint'] ?? null,
                    $l['interestNote'] ?? null,
                    $l['referralLeadId'] ?? null,
                    ($l['clientId'] ?? '') !== '' ? $l['clientId'] : null,
                    $l['establishmentDate'] ?? null,
                    $l['legalForm'] ?? null,
                    $l['skNace'] ?? null,
                    $l['organizationSize'] ?? null,
                    $l['ownershipType'] ?? null,
                    $l['dataSource'] ?? null,
                    $l['dissolutionDate'] ?? null,
                    $l['region'] ?? null,
                    $l['district'] ?? null,
                    $l['financialSummary'] ?? null,
                    isset($l['vatValidationResult']) ? json_encode($l['vatValidationResult']) : null,
                    ccrm_date_only($l['createdAt'] ?? null) ?? date('Y-m-d'),
                    (isset($l['followUps']) && !empty($l['followUps'])) ? json_encode($l['followUps']) : null,
                    !empty($l['clientCategoryId']) ? (string)$l['clientCategoryId'] : null,
                    $leadTicketAllowedEmails,
                    !empty($l['archived']) ? 1 : 0,
                    // ON DUPLICATE KEY UPDATE created_at (null = keep the stored date)
                    ccrm_date_only($l['createdAt'] ?? null)
                ]);

                if ($contactName !== null) {
                    $pdo->prepare("UPDATE `leads` SET `contact_first_name` = ?, `contact_last_name` = ? WHERE `id` = ?")
                        ->execute([$contactName[0], $contactName[1], $leadId]);
                }

                // The client's price level. Written on its own and only when the payload
                // names it: a bundle that predates price levels must not clear it.
                if (array_key_exists('priceLevelId', $l)) {
                    $pdo->prepare("UPDATE `leads` SET `price_level_id` = ? WHERE `id` = ?")
                        ->execute([($l['priceLevelId'] ?? '') !== '' ? (string)$l['priceLevelId'] : null, $leadId]);
                }
                // Person contact-to-company attachment (`leads.company_client_id`, `leads.contact_role`).
                if (array_key_exists('companyClientId', $l)) {
                    $pdo->prepare("UPDATE `leads` SET `company_client_id` = ? WHERE `id` = ?")
                        ->execute([($l['companyClientId'] ?? '') !== '' ? (string)$l['companyClientId'] : null, $leadId]);
                }
                if (array_key_exists('contactRole', $l)) {
                    $pdo->prepare("UPDATE `leads` SET `contact_role` = ? WHERE `id` = ?")
                        ->execute([($l['contactRole'] ?? '') !== '' ? trim((string)$l['contactRole']) : null, $leadId]);
                }
                if (array_key_exists('contactTags', $l)) {
                    $cleanTags = is_array($l['contactTags'])
                        ? array_values(array_unique(array_filter(array_map(fn($x) => trim((string)$x), $l['contactTags']))))
                        : [];
                    $pdo->prepare("UPDATE `leads` SET `contact_tags` = ? WHERE `id` = ?")
                        ->execute([$cleanTags ? json_encode($cleanTags, JSON_UNESCAPED_UNICODE) : null, $leadId]);
                }
                // Assigned employees besides the owner (`leads.assigned_employees`); only when sent.
                if (array_key_exists('assignedEmployees', $l)) {
                    $cleanEmp = is_array($l['assignedEmployees'])
                        ? array_values(array_unique(array_filter(array_map(fn($x) => trim((string)$x), $l['assignedEmployees']))))
                        : [];
                    $pdo->prepare("UPDATE `leads` SET `assigned_employees` = ? WHERE `id` = ?")
                        ->execute([$cleanEmp ? json_encode($cleanEmp, JSON_UNESCAPED_UNICODE) : null, $leadId]);
                }
                // Custom Lead fields (`leads.custom_fields_json`): only touch when `data` is supplied
                // so partial callers (`ClientsView`, legacy bundles) never clear stored values.
                if (array_key_exists('data', $l)) {
                    $cfJson = (is_array($l['data']) && !empty($l['data']))
                        ? json_encode($l['data'], JSON_UNESCAPED_UNICODE)
                        : null;
                    $pdo->prepare("UPDATE `leads` SET `custom_fields_json` = ? WHERE `id` = ?")
                        ->execute([$cfJson, $leadId]);
                }

                // Automatic project creation (Projects → Settings). Runs before
                // the workflow triggers below on purpose, so an automation
                // reacting to `lead_created` already finds the project it may
                // want to move. Returns an empty list whenever the feature is
                // off, no rule matches, the configured types are gone, or this
                // lead already has a project of each of them.
                //
                // The lead's categories are handed over rather than read back:
                // `lead_categories` is only written further down, so the table
                // still holds nothing for a lead that arrived in this payload.
                //
                // PROJECT-AUTO-CREATE-DISABLED (v1.9.29): switched off app-wide.
                // To bring it back, uncomment the block below. Manual pairing of
                // lead <-> project <-> client is unaffected.
                // if ($isNew) {
                //     $leadCategoryNames = [];
                //     if (isset($l['categories']) && is_array($l['categories'])) {
                //         foreach ($l['categories'] as $catName) {
                //             $catName = trim((string)$catName);
                //             if ($catName !== '') {
                //                 $leadCategoryNames[] = $catName;
                //             }
                //         }
                //     }
                //     foreach (ccrm_auto_create_project_for_lead($pdo, $leadId, (string)($l['owner'] ?? ''), $leadCategoryNames) as $autoProject) {
                //         $createdProjects[] = $autoProject;
                //     }
                // }

                // Workflow Triggers
                require_once __DIR__ . '/api/workflows_engine.php';
                if ($isNew) {
                    ccrm_trigger_workflow('lead_created', array_merge($l, $workflowActor), $pdo);
                    if (($l['clientType'] ?? 'person') !== 'person') {
                        ccrm_trigger_workflow('client_created', array_merge($l, $workflowActor), $pdo);
                    }
                } else {
                    $newStatus = $l['status'] ?? null;
                    if ($oldStatus !== null && $newStatus !== null && $oldStatus !== $newStatus) {
                        $triggerPayload = array_merge($l, $workflowActor, [
                            'oldStatus' => $oldStatus,
                            'newStatus' => $newStatus
                        ]);
                        ccrm_trigger_workflow('lead_status_changed', $triggerPayload, $pdo);
                    }
                }

                // Check if we need to generate financial report in the background
                $companyId = $l['companyId'] ?? null;
                $clientType = $l['clientType'] ?? 'person';
                
                if (!empty($companyId) && $clientType !== 'person') {
                    $checkStmt = $pdo->prepare("SELECT `company_id`, `financial_summary` FROM `leads` WHERE `id` = ?");
                    $checkStmt->execute([$leadId]);
                    $existingLead = $checkStmt->fetch(PDO::FETCH_ASSOC);
                    
                    $oldCompanyId = $existingLead['company_id'] ?? '';
                    $oldSummary = $existingLead['financial_summary'] ?? '';
                    
                    if ($oldCompanyId !== $companyId || empty($oldSummary)) {
                        $sysLang = $payload['systemLanguage'] ?? 'sk';
                        // Fully detach the background report worker. Under PHP-FPM, fd 0/1/2 are
                        // the FastCGI socket; if the spawned child inherits any of them, Apache keeps
                        // the connection open and the worker dies with "Failed to read FastCGI header",
                        // rolling back the entire sync transaction so no client is ever saved.
                        // Redirecting stdin from /dev/null (in addition to stdout/stderr) plus setsid
                        // detaches it so the parent returns immediately. Report generation is best-effort.
                        $cmd = "setsid php " . escapeshellarg(__DIR__ . "/api/generate_report.php") . " " . escapeshellarg($companyId) . " " . escapeshellarg($sysLang) . " < /dev/null > /dev/null 2>&1 &";
                        if (function_exists('exec') && !in_array('exec', array_map('trim', explode(',', ini_get('disable_functions'))))) {
                            try {
                                @exec($cmd);
                            } catch (\Throwable $e) {
                                // Never let background report generation block the sync.
                            }
                        }
                    }
                }

                $processedLeadIds[] = $leadId;

                // Sync interested stone categories (Delete & Insert list)
                $delCat = $pdo->prepare("DELETE FROM `lead_categories` WHERE `lead_id` = ?");
                $delCat->execute([$leadId]);

                if (isset($l['categories']) && is_array($l['categories'])) {
                    $insCat = $pdo->prepare("INSERT INTO `lead_categories` (`lead_id`, `category_name`) VALUES (?, ?)");
                    foreach ($l['categories'] as $catName) {
                        $insCat->execute([$leadId, $catName]);
                    }
                }

                // Sync lead chronological event logs timeline
                $existingExtUrls = [];
                $extUrlStmt = $pdo->prepare("SELECT `id`, `external_url` FROM `timeline_events` WHERE `lead_id` = ? AND `external_url` IS NOT NULL");
                $extUrlStmt->execute([$leadId]);
                while ($r = $extUrlStmt->fetch(PDO::FETCH_ASSOC)) {
                    $existingExtUrls[$r['id']] = $r['external_url'];
                }
                // The client never sees task_id, so the delete-and-reinsert below would drop it: carry it over by event id.
                $existingTaskLinks = [];
                $taskLinkStmt = $pdo->prepare("SELECT `id`, `task_id` FROM `timeline_events` WHERE `lead_id` = ? AND `task_id` IS NOT NULL");
                $taskLinkStmt->execute([$leadId]);
                while ($r = $taskLinkStmt->fetch(PDO::FETCH_ASSOC)) {
                    $existingTaskLinks[$r['id']] = $r['task_id'];
                }
                $oldTimelineTexts = ccrm_notif_old_timeline($pdo, (string)$leadId);
                ccrm_timeline_prune_for_save($pdo, (string)$leadId, $baseSyncedAt); // keeps rows written after this browser's snapshot

                if (isset($l['timeline']) && is_array($l['timeline'])) {
                    $insTimeline = $pdo->prepare("INSERT INTO `timeline_events` (`id`, `lead_id`, `type`, `timestamp`, `title`, `content`, `amount`, `file_name`, `file_size`, `file_type`, `attachments_json`, `extra_time`, `is_outgoing`, `author`, `audio_file`, `transcription`, `external_url`, `task_id`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
                    // Editing an entry the mail importer owns: only these columns
                    // are the user's to change. Everything else belongs to the
                    // message and is rewritten from IMAP on the next read.
                    $updMailTe = $pdo->prepare("UPDATE `timeline_events` SET `timestamp` = ?, `title` = ?, `content` = ? WHERE `id` = ? AND `lead_id` = ?");
                    // ...and removing one. Omitting it from the payload cannot mean
                    // "delete": the client may simply never have loaded it. So the
                    // client sends it flagged `hidden`, and the row stays behind as
                    // a tombstone — deleting it would let the next mailbox read
                    // file the message again.
                    $allowedEventTypes = ['phone', 'email', 'note', 'offer', 'appointment', 'order', 'proforma_invoice', 'advance_receipt', 'invoice', 'delivery_note', 'status_change', 'whatsapp', 'note_activity', 'attachment', 'attachment_deleted'];
                    foreach ($l['timeline'] as $te) {
                        $teId = $te['id'] ?? ('ev-' . uniqid());
                        if (strpos($teId, 'email-') === 0) {
                            // Importer-owned. It is never INSERTed from here: the
                            // client also carries live IMAP entries that have no row
                            // yet, and writing those would duplicate whatever the
                            // next mailbox read stores. But an edit to one that DOES
                            // exist used to be dropped without a word — the date you
                            // corrected simply reappeared wrong. Apply it.
                            try {
                                if (!empty($te['hidden'])) {
                                    $hideMailTe = $pdo->prepare("UPDATE `timeline_events` SET `hidden` = 1 WHERE `id` = ? AND `lead_id` = ?");
                                    $hideMailTe->execute([$teId, $leadId]);
                                    // A removed message keeps only its tombstone: the stored body and
                                    // the attachment files go with it.
                                    if ($hideMailTe->rowCount() > 0) {
                                        require_once __DIR__ . '/api/mail_attachments.php';
                                        ccrm_mail_purge_filed($pdo, $teId);
                                    }
                                    continue;
                                }
                                $updMailTe->execute([
                                    isset($te['timestamp']) ? date('Y-m-d H:i:s', strtotime($te['timestamp'])) : date('Y-m-d H:i:s'),
                                    mb_substr((string) ccrm_sanitize_db_text($te['title'] ?? '', 1020), 0, 255, 'UTF-8'),
                                    ccrm_sanitize_db_text($te['content'] ?? null, 63000),
                                    $teId,
                                    $leadId
                                ]);
                            } catch (\PDOException $mailEx) {
                                // Never let a mail entry abort the lead's own save.
                                error_log('CCRM sync: could not update mail event ' . $teId . ': ' . $mailEx->getMessage());
                            }
                            continue;
                        }
                        // If this id was already used by another lead in this same payload,
                        // mint a fresh unique one so the duplicate cannot break the sync.
                        if (isset($seenTimelineIds[$teId])) {
                            do {
                                $teId = 'ev-' . bin2hex(random_bytes(8));
                            } while (isset($seenTimelineIds[$teId]));
                        }
                        $seenTimelineIds[$teId] = true;

                        $timestamp = isset($te['timestamp']) ? date('Y-m-d H:i:s', strtotime($te['timestamp'])) : date('Y-m-d H:i:s');

                        // Scrub free-text so an out-of-range or invalid-UTF-8 value
                        // (typically PDF-extracted content) can never abort the sync.
                        // title = VARCHAR(255), content = TEXT (65535 bytes).
                        $teTitle = ccrm_sanitize_db_text($te['title'] ?? '', 1020);
                        if (function_exists('mb_substr')) { $teTitle = mb_substr($teTitle, 0, 255, 'UTF-8'); }
                        $teContent = ccrm_sanitize_db_text($te['content'] ?? null, 63000);

                        // author = VARCHAR(100). An empty one is stored as NULL, not
                        // '': "nobody in the CRM triggered this" has to stay
                        // indistinguishable from an event predating the column.
                        $teAuthor = trim((string) ccrm_sanitize_db_text($te['author'] ?? '', 400));
                        if (function_exists('mb_substr')) { $teAuthor = mb_substr($teAuthor, 0, 100, 'UTF-8'); }
                        if ($teAuthor === '') { $teAuthor = null; }

                        // Voice note attached to the entry. audio_file = VARCHAR(255)
                        // and holds a server path; transcription = TEXT and holds free
                        // text, so both get the same scrubbing as the fields above.
                        $teAudioFile = trim((string) ccrm_sanitize_db_text($te['audioFile'] ?? $te['audio_file'] ?? '', 1020));
                        if (function_exists('mb_substr')) { $teAudioFile = mb_substr($teAudioFile, 0, 255, 'UTF-8'); }
                        if ($teAudioFile === '') { $teAudioFile = null; }

                        $teTranscription = ccrm_sanitize_db_text($te['transcription'] ?? null, 63000);
                        if ($teTranscription === '') { $teTranscription = null; }

                        // An unknown type would be truncated to '' by MySQL (or abort
                        // the whole transaction under strict mode), so anything not in
                        // the ENUM is filed as a plain note rather than killing the sync.
                        $teType = $te['type'] ?? 'note';
                        if (!in_array($teType, $allowedEventTypes, true)) {
                            $teType = 'note';
                        }

                        $teParams = [
                            $teId,
                            $leadId,
                            $teType,
                            $timestamp,
                            $teTitle,
                            $teContent,
                            $te['amount'] ?? null,
                            $te['fileName'] ?? null,
                            $te['fileSize'] ?? null,
                            $te['fileType'] ?? null,
                            ccrm_encode_attachments($te['attachments'] ?? null),
                            $te['extraTime'] ?? $te['extra_time'] ?? null,
                            // Direction of a mail event. The column was simply
                            // absent from this statement, so every hand-logged
                            // "Direct Email Sent" fell back to the DEFAULT 0 and
                            // came back from the server marked as Incoming.
                            !empty($te['isOutgoing']) ? 1 : 0,
                            $teAuthor,
                            $teAudioFile,
                            $teTranscription,
                            $existingExtUrls[$teId] ?? null,
                            $existingTaskLinks[$teId] ?? null
                        ];

                        $isNewTe = true;
                        if (isset($dbLeads[$leadId]['timeline']) && is_array($dbLeads[$leadId]['timeline'])) {
                            foreach ($dbLeads[$leadId]['timeline'] as $oldTe) {
                                if ($oldTe['id'] === $teId) {
                                    $isNewTe = false;
                                    break;
                                }
                            }
                        }

                        try {
                            $insTimeline->execute($teParams);
                            if ($isNewTe) {
                                require_once __DIR__ . '/api/workflows_engine.php';
                                ccrm_trigger_workflow('lead_timeline_event', array_merge($te, $workflowActor, ['lead_id' => $leadId]), $pdo);
                            }
                        } catch (\PDOException $pdoEx) {
                            // Duplicate primary key. Minting a fresh id here inserted a
                            // second copy of the same event on every collision, which
                            // multiplied a handful of imported notes into thousands of
                            // identical timeline rows. If this lead already has the row,
                            // keep that one. A new id is only for the rare case where a
                            // different lead owns this id, so this lead does not lose
                            // an event that is actually its own.
                            if ($pdoEx->getCode() == 23000 || strpos($pdoEx->getMessage(), '1062') !== false) {
                                $ownerLead = false;
                                try {
                                    $ownerStmt = $pdo->prepare("SELECT `lead_id` FROM `timeline_events` WHERE `id` = ?");
                                    $ownerStmt->execute([$teId]);
                                    $ownerLead = $ownerStmt->fetchColumn();
                                } catch (\Throwable $e) {
                                    $ownerLead = false;
                                }
                                if ($ownerLead === $leadId) {
                                    continue;
                                }
                                $teParams[0] = 'ev-' . bin2hex(random_bytes(8));
                                try {
                                    $insTimeline->execute($teParams);
                                } catch (\PDOException $pdoEx2) {
                                    // Skip this one event rather than rolling back the
                                    // entire push (which would lose the document upload).
                                    if (function_exists('ccrm_log_exception')) { ccrm_log_exception($pdoEx2); }
                                }
                            } else {
                                // A single bad event must never abort the whole
                                // transaction — log it and keep going.
                                if (function_exists('ccrm_log_exception')) { ccrm_log_exception($pdoEx); }
                            }
                        }
                    }
                    ccrm_notif_sync_lead_timeline($pdo, (string)$leadId, (string)($l['name'] ?? $leadId), $oldTimelineTexts, $l['timeline'], $sessionUserName);
                }
            }

            // Perform deletions for removed leads
            $leadsToDelete = $isDeltaSync
                ? $deletionsFor('leads', $existingLeadIds)
                : array_diff($existingLeadIds, $processedLeadIds);
            $filteredLeadDeletes = [];
            foreach ($leadsToDelete as $delId) {
                $row = $dbLeads[$delId] ?? null;
                // Never delete what the caller could not see: a full snapshot omits
                // every row that was filtered out of their GET.
                if ($row && !ccrm_lead_row_visible($row, $scope)) {
                    $ccrm_note_out_of_scope('leads:outside-scope');
                    continue;
                }
                // The same classifier as the visibility check above: client_type is person/company.
                $isClientRow = $row && ccrm_is_client_record($row);
                if ($isClientRow ? $canDeleteClient : $canDeleteLead) {
                    $filteredLeadDeletes[] = $delId;
                } else {
                    $skipTag = $isClientRow ? 'leads:clients:delete' : 'leads:delete';
                    if (!in_array($skipTag, $permissionSkipped, true)) {
                        $permissionSkipped[] = $skipTag;
                    }
                }
            }
            if (!empty($filteredLeadDeletes)) {
                ccrm_delete_omitted($pdo, 'leads', $filteredLeadDeletes, $baseSyncedAt, [], false, $isDeltaSync);
            }
        }

        // 4.4. Synchronize Tasks
        if (isset($payload['tasks']) && is_array($payload['tasks']) && !$ccrm_skip_writes('tasks', 'tasks')) {
            // updated_at comes along so the conflict guard below can tell a stale
            // re-send apart from a genuine edit.
            $dbTasks = []; ccrm_user_ref_forget(); // users saved earlier in this request resolve by their new names
            $stmt = $pdo->query("SELECT `id`, `updated_at` FROM `tasks` WHERE " . ccrm_sql_real_tasks());
            while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
                $dbTasks[$row['id']] = $row;
            }
            $existingTaskIds = array_keys($dbTasks);
            $processedTaskIds = [];

            // Without tasks.view_all the caller only ever received their own, created
            // and assigned tasks; an edit to any other existing task is ignored.
            // Judged on the STORED row, so a forged owner or assignee list in the
            // payload cannot grant reach.
            $visibleTaskIds = null;
            if (empty($scope['isAdmin']) && !ccrm_can($scope, 'tasks.view_all')) {
                $payloadTaskIds = [];
                foreach ($payload['tasks'] as $pt0) {
                    if (is_array($pt0) && !empty($pt0['id']) && isset($dbTasks[$pt0['id']])) {
                        $payloadTaskIds[] = (string)$pt0['id'];
                    }
                }
                $visibleTaskIds = ccrm_visible_task_ids($pdo, $scope, $payloadTaskIds);
            }

            // completed_by/completed_at are in the UPDATE list on purpose: reopening a
            // task ("Restore" in the archive) sends them back as null and must clear
            // the stored attribution, not keep the stale one.
            // Deadline history is kept here, not trusted from the client: the two assignments before
            // `deadline = VALUES(deadline)` run first (MySQL evaluates SET left to right), so they still
            // see the stored date. A later date counts as one postponement and pins the original.
                        $insTask = $pdo->prepare("/* recurring-template: sync creates or updates normal tasks */ INSERT INTO `tasks` (`id`, `title`, `description`, `priority`, `start_date`, `deadline`, `deadline_time`, `status`, `owner`, `created_by`, `related_lead_id`, `related_project_id`, `related_ticket_id`, `related_agency_worker_id`, `is_locking`, `archived`, `completed_by`, `completed_at`, `email_reminders_json`, `requires_conclusion`, `conclusion`, `estimate_minutes`, `original_deadline`, `category`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `title` = VALUES(`title`), `description` = VALUES(`description`), `priority` = VALUES(`priority`), `start_date` = VALUES(`start_date`), `original_deadline` = IF(VALUES(`deadline`) > `deadline` AND `original_deadline` IS NULL, `deadline`, `original_deadline`), `deadline_moves` = `deadline_moves` + IF(VALUES(`deadline`) > `deadline`, 1, 0), `deadline` = VALUES(`deadline`), `deadline_time` = VALUES(`deadline_time`), `status` = VALUES(`status`), `owner` = VALUES(`owner`), `related_lead_id` = VALUES(`related_lead_id`), `related_project_id` = VALUES(`related_project_id`), `related_ticket_id` = VALUES(`related_ticket_id`), `related_agency_worker_id` = VALUES(`related_agency_worker_id`), `is_locking` = VALUES(`is_locking`), `archived` = VALUES(`archived`), `completed_by` = VALUES(`completed_by`), `completed_at` = VALUES(`completed_at`), `email_reminders_json` = VALUES(`email_reminders_json`), `requires_conclusion` = VALUES(`requires_conclusion`), `conclusion_source` = IF(BINARY VALUES(`conclusion`) <=> BINARY `conclusion`, `conclusion_source`, NULL), `conclusion` = VALUES(`conclusion`), `estimate_minutes` = IF(? = 1, VALUES(`estimate_minutes`), `estimate_minutes`), `category` = IF(? = 1, VALUES(`category`), `category`)"); /* recurring-template: sync creates or updates normal tasks */

            // Which states finish a task: the "requires conclusion" guard, the
            // recurring trigger, completion notifications and ticket auto-resolve
            // below all ask the one rule in api/task_done.php.
            require_once __DIR__ . '/api/task_done.php';
            $conclusionTaskStates = ccrm_task_states_setting($pdo);
            $conclusionIsDone = function ($status) use ($conclusionTaskStates) {
                return ccrm_task_status_is_done($status, $conclusionTaskStates);
            };

            foreach ($payload['tasks'] as $t) {
                // Skip malformed items rather than aborting the whole sync — but
                // tell the client: an id that is neither processed nor conflicted
                // is adopted as "saved" by its delta baseline, and the next pull
                // silently replaces the edit with the stored row.
                if (!is_array($t) || empty($t['id']) || !isset($t['title']) || $t['title'] === '' || empty($t['deadline'])) {
                    if (is_array($t) && !empty($t['id'])) $conflictedIds['tasks'][] = (string)$t['id'];
                    continue;
                }
                $taskId = $t['id'];

                // Write guard: tasks collection cannot touch recurring templates or read-only ClickUp mirrors
                $chkKind = $pdo->prepare("SELECT `task_kind`, `external_source` FROM `tasks` WHERE `id` = ? LIMIT 1"); /* recurring-template: template & clickup check */
                $chkKind->execute([$taskId]);
                $kindRow = $chkKind->fetch(PDO::FETCH_ASSOC);
                if ($kindRow && ($kindRow['task_kind'] ?? null) === 'recurring') {
                    if (is_array($t) && !empty($t['id'])) $conflictedIds['tasks'][] = (string)$t['id'];
                    $processedTaskIds[] = $taskId;
                    continue;
                }
                if (($kindRow && ($kindRow['external_source'] ?? null) === 'clickup') || (($t['externalSource'] ?? null) === 'clickup')) {
                    $processedTaskIds[] = $taskId;
                    continue;
                }

                if ($visibleTaskIds !== null && isset($dbTasks[$taskId]) && !isset($visibleTaskIds[(string)$taskId])) {
                    $ccrm_note_out_of_scope('tasks:outside-scope');
                    $processedTaskIds[] = $taskId;
                    continue;
                }

                // Conflict guard: keep the newer stored row rather than letting a stale
                // re-send revert it. The id must be marked processed before skipping,
                // otherwise the task looks omitted and gets deleted further down.
                if (ccrm_write_would_clobber($dbTasks[$taskId] ?? null, $baseSyncedAt)) {
                    $processedTaskIds[] = $taskId;
                    $conflictedIds['tasks'][] = $taskId;
                    continue;
                }

                $isNewTask = !isset($dbTasks[$taskId]);
                $oldTaskStatus = null;
                $oldTaskPriority = null;
                $oldTaskDeadline = null;
                $oldTaskArchived = false;
                $oldTaskConclusion = null;
                $oldRequiresConclusion = false;
                $oldRelatedTicketId = null;
                $oldRelatedAgencyWorkerId = null;
                if (!$isNewTask) {
                    $oldStatusStmt = $pdo->prepare("SELECT `status`, `owner`, " . (ccrm_task_people_ready($pdo) ? "`owner_id`, " : "") . "`priority`, `deadline`, `archived`, `conclusion`, `requires_conclusion`, `related_ticket_id`, `related_agency_worker_id`, `completed_at`, `title`, `description`, `start_date`, `deadline_time` FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1 FOR UPDATE");
                    $oldStatusStmt->execute([$taskId]);
                    $oldRow = $oldStatusStmt->fetch(PDO::FETCH_ASSOC);
                    if ($oldRow) {
                        $oldTaskStatus = $oldRow['status'] ?? null;
                        $oldTaskPriority = $oldRow['priority'] ?? null;
                        $oldTaskDeadline = $oldRow['deadline'] ?? null;
                        $oldTaskArchived = intval($oldRow['archived'] ?? 0) === 1;
                        $oldTaskConclusion = $oldRow['conclusion'] ?? null;
                        $oldRequiresConclusion = intval($oldRow['requires_conclusion'] ?? 0) === 1;
                        $oldRelatedTicketId = (isset($oldRow['related_ticket_id']) && $oldRow['related_ticket_id'] !== '') ? $oldRow['related_ticket_id'] : null;
                        $oldRelatedAgencyWorkerId = (isset($oldRow['related_agency_worker_id']) && $oldRow['related_agency_worker_id'] !== '') ? (string)$oldRow['related_agency_worker_id'] : null;
                    }
                }

                // A task that asked for a conclusion cannot be finished without one.
                // The app blocks this before it gets here; this catches an outdated
                // client or a hand-made request. The stored flag counts as well as
                // the incoming one, so clearing the flag and finishing in a single
                // save does not slip through. Rejected the same way as a stale
                // write: kept as stored, and reported back as a conflict.
                $incomingConclusion = isset($t['conclusion']) ? trim((string)$t['conclusion']) : '';
                $wantsConclusion = !empty($t['requiresConclusion']) || !empty($oldRequiresConclusion);
                if (!$isNewTask && $wantsConclusion && $incomingConclusion === ''
                    && $conclusionIsDone($t['status'] ?? '') && !$conclusionIsDone($oldTaskStatus ?? '')) {
                    $processedTaskIds[] = $taskId;
                    $conflictedIds['tasks'][] = $taskId;
                    continue;
                }

                // Linking a task to a ticket is a ticket edit. Someone who can edit
                // tasks but not tickets (or who cannot even see them, and so was
                // sent null) keeps the link exactly as stored: they can neither
                // add, change nor erase it, and no ticket_task_links row is made.
                $relTicketIdVal = (isset($t['relatedTicketId']) && $t['relatedTicketId'] !== '') ? $t['relatedTicketId'] : null;
                $ticketLinkAllowed = $canEditTickets;
                if (!$ticketLinkAllowed) {
                    $relTicketIdVal = $oldRelatedTicketId;
                }
                $relAgencyWorkerIdVal = (isset($t['relatedAgencyWorkerId']) && $t['relatedAgencyWorkerId'] !== '') ? (string)$t['relatedAgencyWorkerId'] : null;
                if (!$canEditAgency) {
                    $relAgencyWorkerIdVal = $oldRelatedAgencyWorkerId;
                }

                [$catVal, $catFlag] = ccrm_task_category_write($t); // api/recurring_tasks.php
                $prevPeople = $isNewTask ? [] : ccrm_task_people_previous($pdo, $taskId); // ids already stored, trusted for their names (api/task_people.php)
                $insTask->execute([
                    $taskId,
                    $t['title'],
                    $t['description'] ?? '',
                    $t['priority'] ?? 'medium',
                    (isset($t['startDate']) && $t['startDate'] !== '') ? $t['startDate'] : null,
                    $t['deadline'],
                    (isset($t['deadlineTime']) && $t['deadlineTime'] !== '') ? $t['deadlineTime'] : null,
                    $t['status'] ?? 'todo',
                    $t['owner'],
                    $sessionUserName !== '' ? $sessionUserName : null,
                    $t['relatedLeadId'] ?? null,
                    (isset($t['relatedProjectId']) && $t['relatedProjectId'] !== '') ? $t['relatedProjectId'] : null,
                    $relTicketIdVal,
                    $relAgencyWorkerIdVal,
                    ($t['isLocking'] ?? false) ? 1 : 0,
                    ($t['archived'] ?? false) ? 1 : 0,
                    (isset($t['completedBy']) && $t['completedBy'] !== '') ? $t['completedBy'] : null,
                    (isset($t['completedAt']) && $t['completedAt'] !== '') ? substr($t['completedAt'], 0, 16) : null,
                    ccrm_task_reminders_to_store($pdo, json_decode((string)ccrm_encode_task_reminders($t['emailReminders'] ?? null), true), $prevPeople['email_reminders_json'] ?? null),
                    !empty($t['requiresConclusion']) ? 1 : 0,
                    $incomingConclusion !== '' ? mb_substr($incomingConclusion, 0, 5000) : null,
                    (array_key_exists('estimateMinutes', $t) && is_numeric($t['estimateMinutes'])) ? max(0, (int)$t['estimateMinutes']) : null,
                    $t['deadline'],
                    $catVal,
                    array_key_exists('estimateMinutes', $t) ? 1 : 0,
                    $catFlag,
                ]);
                if ($relTicketIdVal !== null && $ticketLinkAllowed) {
                    try {
                        $pdo->prepare("INSERT IGNORE INTO `ticket_task_links` (`ticket_id`, `task_id`, `sync_mode`, `created_at`) VALUES (?, ?, 'auto_resolve', NOW())")->execute([$relTicketIdVal, $taskId]);
                    } catch (\Throwable $e) {}
                }
                $processedTaskIds[] = $taskId;

                $isClosedNow = $conclusionIsDone($t['status'] ?? '') || !empty($t['completedAt']);
                $wasClosedBefore = $oldTaskStatus !== null && ($conclusionIsDone($oldTaskStatus) || !empty($oldRow['completed_at']));
                require_once __DIR__ . '/api/project_breakdown_migrations.php';
                // Also logs a reopening (finished task saved as unfinished: who and when) through ccrm_task_record_reopen(), the one writer.
                ccrm_stamp_task_breakdown_transition($pdo, (string)$taskId, (string)($t['status'] ?? ''), $isNewTask ? null : $oldTaskStatus, $isClosedNow, $wasClosedBefore, $conclusionTaskStates, $sessionUserName !== '' ? $sessionUserName : null);
                if ($isClosedNow && !$wasClosedBefore) {
                    $srcStmt = $pdo->prepare("SELECT `recurring_source_id` FROM `tasks` WHERE `id` = ?"); /* recurring-template: check occurrence source */
                    $srcStmt->execute([$taskId]);
                    $recSrc = $srcStmt->fetchColumn();
                    if ($recSrc) {
                        $recurringTemplatesToProcess[(string)$recSrc] = true;
                    }
                }

                // Workflow triggers (notifications are sent once, after the tags below)
                require_once __DIR__ . '/api/workflows_engine.php';
                if ($isNewTask) {
                    ccrm_trigger_workflow('task_created', array_merge($t, $workflowActor), $pdo);
                } else {
                    $newTaskStatus = $t['status'] ?? null;
                    if ($oldTaskStatus !== null && $newTaskStatus !== null && $oldTaskStatus !== $newTaskStatus) {
                        $triggerPayload = array_merge($t, $workflowActor, [
                            'oldStatus' => $oldTaskStatus,
                            'newStatus' => $newTaskStatus
                        ]);
                        ccrm_trigger_workflow('task_status_changed', $triggerPayload, $pdo);

                        // Configured done state (e.g. "Hotovo", "Kész"), not just the
                        // literal 'done': the old check called a helper that was never
                        // defined, so SK/HU installs sent no completion mail or push and
                        // never auto-resolved linked tickets.
                        if ($conclusionIsDone($newTaskStatus) && !$conclusionIsDone($oldTaskStatus)) {
                            // Auto-resolve linked tickets where sync_mode = 'auto_resolve' and all linked tasks are done
                            try {
                                $tckLinkStmt = $pdo->prepare("SELECT `ticket_id` FROM `ticket_task_links` WHERE `task_id` = ? AND `sync_mode` = 'auto_resolve'");
                                $tckLinkStmt->execute([$taskId]);
                                $linkedTicketIds = $tckLinkStmt->fetchAll(PDO::FETCH_COLUMN) ?: [];
                                foreach ($linkedTicketIds as $linkedTckId) {
                                    $otherTasksStmt = $pdo->prepare("
                                        SELECT t.`status`
                                        FROM `ticket_task_links` l
                                        JOIN `tasks` t ON t.`id` = l.`task_id` AND " . ccrm_sql_real_tasks('t') . "
                                        WHERE l.`ticket_id` = ?
                                    ");
                                    $otherTasksStmt->execute([$linkedTckId]);
                                    $allDone = true;
                                    foreach ($otherTasksStmt->fetchAll(PDO::FETCH_COLUMN) ?: [] as $linkedSt) {
                                        if (!$conclusionIsDone((string)$linkedSt)) {
                                            $allDone = false;
                                            break;
                                        }
                                    }
                                    if ($allDone) {
                                        // The resolved status and the terminal set come from the
                                        // configured TICKET_STATUSES, not a hardcoded 'resolved'.
                                        $resolvedKey = null;
                                        $firstTerminalKey = null;
                                        $terminalKeys = ['resolved', 'closed'];
                                        $statusDefs = [];
                                        $sysLang = 'sk';
                                        try {
                                            $cfgStmt = $pdo->query("SELECT `key`, `value` FROM `system_settings` WHERE `key` IN ('TICKET_STATUSES', 'SYSTEM_LANGUAGE')");
                                            $cfg = $cfgStmt ? ($cfgStmt->fetchAll(PDO::FETCH_KEY_PAIR) ?: []) : [];
                                            if (!empty($cfg['SYSTEM_LANGUAGE'])) $sysLang = strtolower(trim((string)$cfg['SYSTEM_LANGUAGE'], "\" \t"));
                                            $defs = !empty($cfg['TICKET_STATUSES']) ? json_decode((string)$cfg['TICKET_STATUSES'], true) : null;
                                            if (is_array($defs)) {
                                                foreach ($defs as $d) {
                                                    if (!is_array($d)) continue;
                                                    $k = (string)($d['key'] ?? ($d['id'] ?? ''));
                                                    if ($k === '') continue;
                                                    $statusDefs[$k] = $d;
                                                    $cat = (string)($d['category'] ?? ($d['group'] ?? ''));
                                                    if (!empty($d['isTerminal']) || $cat === 'resolved' || $cat === 'closed') {
                                                        $terminalKeys[] = $k;
                                                        if ($firstTerminalKey === null) $firstTerminalKey = $k;
                                                    }
                                                    if ($resolvedKey === null && $cat === 'resolved') $resolvedKey = $k;
                                                }
                                            }
                                        } catch (\Throwable $e) {}
                                        $resolvedKey = $resolvedKey ?? $firstTerminalKey ?? 'resolved';
                                        $terminalKeys = array_values(array_unique($terminalKeys));

                                        $oldStStmt = $pdo->prepare("SELECT `status` FROM `tickets` WHERE `id` = ?");
                                        $oldStStmt->execute([$linkedTckId]);
                                        $oldTicketStatus = $oldStStmt->fetchColumn();
                                        if ($oldTicketStatus !== false && !in_array((string)$oldTicketStatus, $terminalKeys, true)) {
                                            $termPh = implode(',', array_fill(0, count($terminalKeys), '?'));
                                            $resolveStmt = $pdo->prepare("UPDATE `tickets` SET `status` = ?, `resolved_at` = COALESCE(`resolved_at`, NOW()), `updated_at` = NOW() WHERE `id` = ? AND `status` NOT IN ($termPh)");
                                            $resolveStmt->execute(array_merge([$resolvedKey, $linkedTckId], $terminalKeys));
                                            if ($resolveStmt->rowCount() > 0) {
                                                // Leave the same trace in the thread as a manual status change
                                                // (TicketsView createStatusChangeMessage). The guarded UPDATE
                                                // above makes this run once per resolution; INSERT IGNORE on a
                                                // deterministic id covers a retried request.
                                                $labelOf = function (string $key) use ($statusDefs, $sysLang): string {
                                                    $d = $statusDefs[$key] ?? null;
                                                    if (!is_array($d)) return $key;
                                                    $field = 'label' . ucfirst($sysLang);
                                                    foreach ([$field, 'labelSk', 'labelEn', 'label', 'name'] as $f) {
                                                        if (!empty($d[$f])) return (string)$d[$f];
                                                    }
                                                    return $key;
                                                };
                                                $reasons = ['sk' => 'všetky prepojené úlohy sú hotové', 'en' => 'all linked tasks are done', 'hu' => 'minden kapcsolódó feladat kész'];
                                                $reason = $reasons[$sysLang] ?? $reasons['en'];
                                                $autoNow = date('Y-m-d H:i:s');
                                                $autoMsgId = 'tmsg-auto-' . substr(sha1($linkedTckId . '|' . $taskId . '|' . $autoNow), 0, 24);
                                                $pdo->prepare("INSERT IGNORE INTO `ticket_messages` (`id`, `ticket_id`, `author_type`, `author_name`, `is_internal`, `event_type`, `body`, `attachments_json`, `created_at`) VALUES (?, ?, 'system', 'System', 0, 'status_changed', ?, '[]', ?)")
                                                    ->execute([$autoMsgId, $linkedTckId, $labelOf((string)$oldTicketStatus) . ' → ' . $labelOf($resolvedKey) . ' (' . $reason . ')', $autoNow]);
                                            }
                                        }
                                    }
                                }
                            } catch (\Throwable $e) {
                                // Ignore if ticket tables are not yet migrated
                            }
                        }
                    }
                }

                // Sync assignees (Delete & Insert list) and the owner/creator/completer ids, by users.id with
                // the names as labels (api/task_people.php). Both lists are current names, so a renamed
                // user does not look unassigned and reassigned.
                $oldAssignees = $isNewTask ? [] : ccrm_task_assignee_labels($pdo, $taskId);
                $t['assignedUsers'] = ccrm_task_people_save_from_client($pdo, $taskId, $t, $isNewTask, $sessionUserName, isset($sessionUser['id']) ? (string)$sessionUser['id'] : null, $prevPeople);

                // Record task creation or field diffs into the lightweight ClickUp-style activity timeline
                require_once __DIR__ . '/api/task_activity_lib.php';
                if ($isNewTask) {
                    ccrm_record_task_created($pdo, $taskId, $sessionUserName);
                } else {
                    ccrm_record_task_changes($pdo, $taskId, [
                        'status' => $oldTaskStatus,
                        'priority' => $oldTaskPriority,
                        'deadline' => $oldTaskDeadline,
                        'archived' => $oldTaskArchived,
                        'conclusion' => $oldTaskConclusion,
                        'assignees' => $oldAssignees,
                    ], [
                        'status' => $t['status'] ?? 'todo',
                        'priority' => $t['priority'] ?? 'medium',
                        'deadline' => $t['deadline'],
                        'archived' => !empty($t['archived']),
                        'conclusion' => $incomingConclusion !== '' ? $incomingConclusion : null,
                        'assignees' => isset($t['assignedUsers']) && is_array($t['assignedUsers']) ? $t['assignedUsers'] : [],
                    ], $sessionUserName);
                }

                // Sync task tags (Delete & Insert list)
                $oldTags = [];
                $newTags = [];
                try {
                    if (!$isNewTask) {
                        $oldTagStmt = $pdo->prepare("SELECT `tag_name` FROM `task_tags` WHERE `task_id` = ?");
                        $oldTagStmt->execute([$taskId]);
                        $oldTags = $oldTagStmt->fetchAll(PDO::FETCH_COLUMN) ?: [];
                    }

                    $delTaskTags = $pdo->prepare("DELETE FROM `task_tags` WHERE `task_id` = ?");
                    $delTaskTags->execute([$taskId]);

                    if (isset($t['tags']) && is_array($t['tags'])) {
                        $insTagDef = $pdo->prepare("INSERT IGNORE INTO `tags` (`id`, `name`) VALUES (?, ?)");
                        $insTaskTag = $pdo->prepare("INSERT IGNORE INTO `task_tags` (`task_id`, `tag_name`) VALUES (?, ?)");
                        foreach ($t['tags'] as $tagName) {
                            $cleanTag = trim((string)$tagName);
                            if ($cleanTag !== '') {
                                $cleanTag = ltrim($cleanTag, '#');
                                $tagId = 'tag-' . substr(md5(strtolower($cleanTag)), 0, 16);
                                $insTagDef->execute([$tagId, $cleanTag]);
                                $insTaskTag->execute([$taskId, $cleanTag]);
                                $newTags[] = $cleanTag;
                            }
                        }
                    }
                } catch (\Throwable $e) {
                    ccrm_log_exception($e);
                }
                // Every task notification (mentions, assigned/unassigned, status, completed, priority, dates, tags), per user prefs.
                ccrm_task_notify_after_save($pdo, $t, $isNewTask, $isNewTask ? null : ($oldRow ?? null), $oldAssignees, $oldTags, $newTags, $incomingConclusion, $sessionUserName);

                // Assignees and tags live in their own tables, so changing only them
                // leaves tasks.updated_at untouched and the task never shows up as
                // "changed since" (MCP list_tasks updated_from). Bump it, but only on
                // a real change: an unchanged re-send must not look like an edit.
                if (!$isNewTask) {
                    $newAssigneeList = isset($t['assignedUsers']) && is_array($t['assignedUsers']) ? $t['assignedUsers'] : [];
                    if (!ccrm_same_name_set($oldAssignees, $newAssigneeList) || !ccrm_same_name_set($oldTags, $newTags)) {
                        $pdo->prepare("UPDATE `tasks` SET `updated_at` = CURRENT_TIMESTAMP(3) WHERE `id` = ?")->execute([$taskId]); /* recurring-template: by-id touch, any task kind */
                    }
                }
            }

            // Task deletion is intentionally not inferred from an omitted snapshot.
            // It uses api/task.php so permission checks and server confirmation
            // cannot be bypassed by a stale or incomplete client payload.
        }

        // 4.4b. Synchronize Recurring Task Templates
        if (isset($payload['recurringTasks']) && is_array($payload['recurringTasks']) && !$ccrm_skip_writes('tasks', 'tasks')) {
            $dbTemplates = [];
            $stmt = $pdo->query("SELECT `id`, `updated_at`, `recurrence_json`, `related_agency_worker_id` FROM `tasks` WHERE `task_kind` = 'recurring'"); /* recurring-template: sync existing templates */
            while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
                $dbTemplates[$row['id']] = $row;
            }
            $existingTemplateIds = array_keys($dbTemplates);
            $processedTemplateIds = [];

            $insRecTemplate = $pdo->prepare("/* recurring-template: sync recurring task template */ INSERT INTO `tasks` (`id`, `title`, `description`, `priority`, `start_date`, `deadline`, `deadline_time`, `status`, `owner`, `created_by`, `related_lead_id`, `related_project_id`, `related_ticket_id`, `related_agency_worker_id`, `is_locking`, `archived`, `email_reminders_json`, `requires_conclusion`, `estimate_minutes`, `task_kind`, `recurrence_json`, `category`) VALUES (?, ?, ?, ?, ?, ?, ?, 'New', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'recurring', ?, ?) ON DUPLICATE KEY UPDATE `title` = VALUES(`title`), `description` = VALUES(`description`), `priority` = VALUES(`priority`), `start_date` = VALUES(`start_date`), `deadline` = VALUES(`deadline`), `deadline_time` = VALUES(`deadline_time`), `owner` = VALUES(`owner`), `related_lead_id` = VALUES(`related_lead_id`), `related_project_id` = VALUES(`related_project_id`), `related_ticket_id` = VALUES(`related_ticket_id`), `related_agency_worker_id` = VALUES(`related_agency_worker_id`), `is_locking` = VALUES(`is_locking`), `email_reminders_json` = VALUES(`email_reminders_json`), `requires_conclusion` = VALUES(`requires_conclusion`), `estimate_minutes` = VALUES(`estimate_minutes`), `recurrence_json` = VALUES(`recurrence_json`), `category` = IF(? = 1, VALUES(`category`), `category`)");

            foreach ($payload['recurringTasks'] as $rt) {
                if (!is_array($rt) || empty($rt['id']) || !isset($rt['title']) || $rt['title'] === '') {
                    if (is_array($rt) && !empty($rt['id'])) $conflictedIds['recurringTasks'][] = (string)$rt['id'];
                    continue;
                }
                $templateId = (string)$rt['id'];

                if (ccrm_write_would_clobber($dbTemplates[$templateId] ?? null, $baseSyncedAt)) {
                    $processedTemplateIds[] = $templateId;
                    $conflictedIds['recurringTasks'][] = $templateId;
                    continue;
                }

                $chkReal = $pdo->prepare("SELECT `id` FROM `tasks` WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " LIMIT 1");
                $chkReal->execute([$templateId]);
                if ($chkReal->fetchColumn()) {
                    $conflictedIds['recurringTasks'][] = $templateId;
                    $processedTemplateIds[] = $templateId;
                    continue;
                }

                $storedRow = $dbTemplates[$templateId] ?? null;
                $storedRec = $storedRow ? (json_decode($storedRow['recurrence_json'] ?? '[]', true) ?: []) : null;

                $incomingRec = is_array($rt['recurrence'] ?? null) ? $rt['recurrence'] : [];
                $cleanRec = ccrm_recurring_validate_json($incomingRec, $storedRec);

                if ($storedRec && !empty($storedRec['paused']) && empty($cleanRec['paused'])) {
                    $today = date('Y-m-d');
                    $cleanRec['lastOccurrence'] = ccrm_recurring_shift_cursor_on_resume($cleanRec, $today);
                }

                $recJson = json_encode($cleanRec, JSON_UNESCAPED_UNICODE);

                $nextScheduled = ccrm_recurring_next_occurrence($cleanRec, $cleanRec['lastOccurrence'] ?? null);
                $nextDeadline = $nextScheduled ? ccrm_recurring_shift_deadline($nextScheduled, $cleanRec['weekendRule'] ?? 'keep', $cleanRec['frequency'] ?? 'monthly') : null;
                $nextStartDate = $nextDeadline ? ccrm_recurring_start_date($nextDeadline, (int)($cleanRec['leadDays'] ?? 0)) : null;

                $recAgencyWorkerVal = $canEditAgency
                    ? (!empty($rt['relatedAgencyWorkerId']) ? (string)$rt['relatedAgencyWorkerId'] : null)
                    : (!empty($storedRow['related_agency_worker_id']) ? (string)$storedRow['related_agency_worker_id'] : null);

                [$catVal, $catFlag] = ccrm_task_category_write($rt);
                $prevTplPeople = ccrm_task_people_previous($pdo, $templateId); // [] for a new template
                $insRecTemplate->execute([
                    $templateId,
                    $rt['title'],
                    $rt['description'] ?? '',
                    $rt['priority'] ?? 'medium',
                    $nextStartDate,
                    $nextDeadline,
                    $rt['deadlineTime'] ?? null,
                    $rt['owner'] ?? '',
                    $rt['createdBy'] ?? null,
                    !empty($rt['relatedLeadId']) ? $rt['relatedLeadId'] : null,
                    !empty($rt['relatedProjectId']) ? $rt['relatedProjectId'] : null,
                    !empty($rt['relatedTicketId']) ? $rt['relatedTicketId'] : null,
                    $recAgencyWorkerVal,
                    !empty($rt['isLocking']) ? 1 : 0,
                    !empty($rt['emailReminders']) ? ccrm_task_reminders_to_store($pdo, $rt['emailReminders'], $prevTplPeople['email_reminders_json'] ?? null) : null,
                    !empty($rt['requiresConclusion']) ? 1 : 0,
                    isset($rt['estimateMinutes']) ? (int)$rt['estimateMinutes'] : null,
                    $recJson,
                    $catVal,
                    $catFlag,
                ]);

                $rtNames = isset($rt['assignedUsers']) && is_array($rt['assignedUsers']) ? array_values($rt['assignedUsers']) : [];
                ccrm_task_assignees_replace($pdo, $templateId, $rtNames, is_array($rt['assigneeIds'] ?? null) && count($rt['assigneeIds']) === count($rtNames) ? array_values($rt['assigneeIds']) : []);
                ccrm_task_people_stamp($pdo, $templateId, ['owner' => $rt['owner'] ?? ''] + ($prevTplPeople ? [] : ['created_by' => $rt['createdBy'] ?? null]), ['owner' => $rt['ownerId'] ?? null, 'created_by' => $rt['createdById'] ?? null], $prevTplPeople);

                try {
                    $delTags = $pdo->prepare("DELETE FROM `task_tags` WHERE `task_id` = ?");
                    $delTags->execute([$templateId]);
                    if (isset($rt['tags']) && is_array($rt['tags'])) {
                        $insTagDef = $pdo->prepare("INSERT IGNORE INTO `tags` (`id`, `name`) VALUES (?, ?)");
                        $insTaskTag = $pdo->prepare("INSERT IGNORE INTO `task_tags` (`task_id`, `tag_name`) VALUES (?, ?)");
                        foreach ($rt['tags'] as $tagName) {
                            $cleanTag = trim((string)$tagName);
                            if ($cleanTag !== '') {
                                $cleanTag = ltrim($cleanTag, '#');
                                $tagId = 'tag-' . substr(md5(strtolower($cleanTag)), 0, 16);
                                $insTagDef->execute([$tagId, $cleanTag]);
                                $insTaskTag->execute([$templateId, $cleanTag]);
                            }
                        }
                    }
                } catch (\Throwable $e) {}

                $processedTemplateIds[] = $templateId;
                $recurringTemplatesToProcess[$templateId] = true;
            }

            $templatesToDelete = $isDeltaSync
                ? $deletionsFor('recurringTasks', $existingTemplateIds)
                : array_values(array_diff($existingTemplateIds, $processedTemplateIds));

            if (!empty($templatesToDelete) && !$ccrm_skip_deletes('tasks', 'recurringTasks')) { // the Delete button needs tasks.delete too
                ccrm_delete_omitted($pdo, 'tasks', $templatesToDelete, $baseSyncedAt, [], false, $isDeltaSync, 'recurring');
            }
        }

        // 4.5. Synchronize Meeting Notes & meeting_tasks
        if (isset($payload['meetingNotes']) && is_array($payload['meetingNotes']) && !$ccrm_skip_writes('meetings', 'meetingNotes')) {
            // Fetch existing ids to delete
            // updated_at comes along so the conflict guard below can tell a stale
            // re-send apart from a genuine edit.
            $dbMeetings = [];
            $stmt = $pdo->query("SELECT `id`, `updated_at`, `notes` FROM `meeting_notes`");
            while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
                $dbMeetings[$row['id']] = $row;
            }
            $existingMeetingIds = array_keys($dbMeetings);
            $processedMeetingIds = [];

            $insMeeting = $pdo->prepare("INSERT INTO `meeting_notes` (`id`, `title`, `date`, `lead_id`, `lead_name`, `duration`, `notes`, `ai_summary_json`, `summary_generated`, `attached_leads_json`, `attached_clients_json`, `attached_users_json`, `archived`, `audio_file`, `transcription`, `automated_notes`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `title` = VALUES(`title`), `date` = VALUES(`date`), `lead_id` = VALUES(`lead_id`), `lead_name` = VALUES(`lead_name`), `duration` = VALUES(`duration`), `notes` = VALUES(`notes`), `ai_summary_json` = VALUES(`ai_summary_json`), `summary_generated` = VALUES(`summary_generated`), `attached_leads_json` = VALUES(`attached_leads_json`), `attached_clients_json` = VALUES(`attached_clients_json`), `attached_users_json` = VALUES(`attached_users_json`), `archived` = VALUES(`archived`), `audio_file` = VALUES(`audio_file`), `transcription` = VALUES(`transcription`), `automated_notes` = VALUES(`automated_notes`)");

            foreach ($payload['meetingNotes'] as $mn) {
                $meetingId = $mn['id'];

                // Conflict guard: keep the newer stored row rather than letting a stale
                // re-send revert it. The id must be marked processed before skipping,
                // otherwise the note looks omitted and gets deleted further down.
                if (ccrm_write_would_clobber($dbMeetings[$meetingId] ?? null, $baseSyncedAt)) {
                    $processedMeetingIds[] = $meetingId;
                    $conflictedIds['meetingNotes'][] = $meetingId;
                    continue;
                }

                $isNewMeeting = !isset($dbMeetings[$meetingId]);

                $insMeeting->execute([
                    $meetingId,
                    $mn['title'] ?? '',
                    $mn['date'] ?? date('Y-m-d'),
                    (isset($mn['leadId']) && $mn['leadId'] !== '') ? $mn['leadId'] : null,
                    (isset($mn['leadName']) && $mn['leadName'] !== '') ? $mn['leadName'] : null,
                    $mn['duration'] ?? 0,
                    $mn['notes'] ?? '[]',
                    json_encode($mn['aiSummary'] ?? (object)[]),
                    ($mn['summaryGenerated'] ?? false) ? 1 : 0,
                    json_encode($mn['attachedLeads'] ?? []),
                    json_encode($mn['attachedClients'] ?? []),
                    json_encode($mn['attachedUsers'] ?? []),
                    ($mn['archived'] ?? false) ? 1 : 0,
                    $mn['audioFile'] ?? null,
                    $mn['transcription'] ?? null,
                    $mn['automatedNotes'] ?? null
                ]);
                $processedMeetingIds[] = $meetingId;
                ccrm_notify_mentions($pdo, 'meeting', (string)$meetingId, (string)($mn['title'] ?? 'Meeting'), '/#meetings/' . rawurlencode((string)$meetingId), $sessionUserName, (string)($dbMeetings[$meetingId]['notes'] ?? ''), (string)($mn['notes'] ?? ''), 'mention');

                // Workflow Triggers
                require_once __DIR__ . '/api/workflows_engine.php';
                if ($isNewMeeting) {
                    ccrm_trigger_workflow('note_created', array_merge($mn, $workflowActor), $pdo);
                } else {
                    ccrm_trigger_workflow('note_updated', array_merge($mn, $workflowActor), $pdo);
                }

                // Sync meeting_tasks (Delete & Insert list)
                $actionsBefore = ccrm_child_snapshot($pdo, 'meeting_tasks', $meetingId);
                $delTasks = $pdo->prepare("DELETE FROM `meeting_tasks` WHERE `meeting_id` = ?");
                $delTasks->execute([$meetingId]);

                if (isset($mn['automatedTasks']) && is_array($mn['automatedTasks'])) {
                    $insTask = $pdo->prepare("INSERT INTO `meeting_tasks` (`id`, `meeting_id`, `title`, `description`, `start_date`, `assigned_user`, `due_date`, `priority`, `status`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
                    foreach ($mn['automatedTasks'] as $task) {
                        $insTask->execute([
                            $task['id'],
                            $meetingId,
                            $task['title'] ?? '',
                            $task['description'] ?? '',
                            (isset($task['startDate']) && $task['startDate'] !== '') ? $task['startDate'] : null,
                            (isset($task['assignedUser']) && $task['assignedUser'] !== '') ? $task['assignedUser'] : null,
                            (isset($task['dueDate']) && $task['dueDate'] !== '') ? $task['dueDate'] : null,
                            $task['priority'] ?? 'medium',
                            $task['status'] ?? 'todo'
                        ]);
                    }
                }
                ccrm_child_bump($pdo, 'meeting_tasks', $meetingId, $actionsBefore); // only on a real change
            }

            // Delete any meeting notes not present in payload
            $meetingsToDelete = $isDeltaSync
                ? $deletionsFor('meetingNotes', $existingMeetingIds)
                : array_diff($existingMeetingIds, $processedMeetingIds);
            if (!$ccrm_skip_deletes('meetings', 'meetingNotes')) {
                ccrm_delete_omitted($pdo, 'meeting_notes', $meetingsToDelete, $baseSyncedAt, [], false, $isDeltaSync);
            }
        }

        // 4.6. Synchronize Unified Universal Entries (Registry & Dynamic Tables)
        if (isset($payload['unifiedEntries']) && is_array($payload['unifiedEntries'])) {
            $skipUeRegistry = $ccrm_skip_writes('general_config', 'unifiedEntries');
            $skipUeData = $ccrm_skip_writes('unified_entries', 'unifiedEntriesData');
            if ($skipUeRegistry && $skipUeData) {
                // nothing to do
            } else {
            $stmt = $pdo->query("SELECT `id` FROM `unified_entries`");
            $existingRegistryIds = $stmt->fetchAll(PDO::FETCH_COLUMN);
            $processedRegistryIds = [];

            $insRegistry = $pdo->prepare("INSERT INTO `unified_entries` (`id`, `name`, `entry_name`, `folder_name`, `icon`, `color`, `modules_json`, `folder_modules_json`, `folders_enabled`, `show_folder_summary`, `warning_days`, `archived`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `name` = VALUES(`name`), `entry_name` = VALUES(`entry_name`), `folder_name` = VALUES(`folder_name`), `icon` = VALUES(`icon`), `color` = VALUES(`color`), `modules_json` = VALUES(`modules_json`), `folder_modules_json` = VALUES(`folder_modules_json`), `folders_enabled` = VALUES(`folders_enabled`), `show_folder_summary` = VALUES(`show_folder_summary`), `warning_days` = VALUES(`warning_days`), `archived` = VALUES(`archived`)");

            foreach ($payload['unifiedEntries'] as $ue) {
                $ueId = $ue['id'];
                $modules = $ue['modules'] ?? [];
                $folderModules = $ue['folderModules'] ?? [];
                if (!$skipUeRegistry) {
                $insRegistry->execute([
                    $ueId,
                    $ue['name'],
                    $ue['entryName'] ?? 'Entry',
                    $ue['folderName'] ?? 'Folder',
                    $ue['icon'],
                    $ue['color'],
                    json_encode($modules),
                    json_encode($folderModules),
                    ($ue['foldersEnabled'] ?? false) ? 1 : 0,
                    ($ue['showFolderSummary'] ?? false) ? 1 : 0,
                    (int)($ue['warningDays'] ?? 0),
                    ($ue['archived'] ?? false) ? 1 : 0
                ]);
                $processedRegistryIds[] = $ueId;
                }

                // Dynamically spawn or migrate table for this entry
                $safeId = preg_replace('/[^a-z0-9_]/', '', strtolower($ueId));
                $tableName = "ue_" . $safeId;
                
                // Table schema (CREATE/ALTER) for this dynamic table is ensured by
                // the schema pre-pass above, before the transaction was opened. DDL
                // must stay out of the transaction because it triggers an implicit
                // commit in MySQL.

                // If rows data is supplied, synchronize it to this dynamic table
                if (!$skipUeData && isset($payload['unifiedEntriesData'][$ueId]) && is_array($payload['unifiedEntriesData'][$ueId])) {
                    $rows = $payload['unifiedEntriesData'][$ueId];
                    $stmtRows = $pdo->query("SELECT `id` FROM `{$tableName}`");
                    $existingRowIds = $stmtRows->fetchAll(PDO::FETCH_COLUMN);
                    $processedRowIds = [];

                    // Build dynamic INSERT query based on existing columns in the table
                    foreach ($rows as $row) {
                        $rowId = $row['id'];
                        $processedRowIds[] = $rowId;

                        // Check if row already exists
                        $checkStmt = $pdo->prepare("SELECT COUNT(*) FROM `{$tableName}` WHERE `id` = ?");
                        $checkStmt->execute([$rowId]);
                        $rowExists = (int)$checkStmt->fetchColumn() > 0;

                        // Determine which modules are active for this row type
                        $rowModules = ($row['isFolder'] ?? false) ? $folderModules : $modules;

                        if ($rowExists) {
                            // UPDATE query
                            $updates = [
                                "`parent_id` = ?",
                                "`is_folder` = ?"
                            ];
                            $params = [
                                (isset($row['parentId']) && $row['parentId'] !== '') ? $row['parentId'] : null,
                                ($row['isFolder'] ?? false) ? 1 : 0
                            ];
                            if (ccrm_column_exists($pdo, $tableName, 'icon')) {
                                $updates[] = "`icon` = ?";
                                $params[] = $row['icon'] ?? null;
                            }
                            if ((in_array('title', $rowModules) || ($row['isFolder'] ?? false)) && ccrm_column_exists($pdo, $tableName, 'title')) {
                                $updates[] = "`title` = ?";
                                $params[] = $row['title'] ?? null;
                            }
                            if ((in_array('due_date', $rowModules) || in_array('due date', $rowModules)) && ccrm_column_exists($pdo, $tableName, 'due_date')) {
                                $updates[] = "`due_date` = ?";
                                $params[] = (isset($row['dueDate']) && $row['dueDate'] !== '') ? $row['dueDate'] : null;
                                if (ccrm_column_exists($pdo, $tableName, 'warning_days')) {
                                    $updates[] = "`warning_days` = ?";
                                    $params[] = isset($row['warningDays']) ? (int)$row['warningDays'] : 0;
                                }
                            }
                            if (in_array('file', $rowModules) && ccrm_column_exists($pdo, $tableName, 'file_name')) {
                                $updates[] = "`file_name` = ?";
                                $updates[] = "`file_size` = ?";
                                $updates[] = "`file_type` = ?";
                                $updates[] = "`file_path` = ?";
                                $params[] = $row['fileName'] ?? null;
                                $params[] = $row['fileSize'] ?? null;
                                $params[] = $row['fileType'] ?? null;
                                $params[] = $row['filePath'] ?? null;
                            }
                            if (in_array('client', $rowModules) && ccrm_column_exists($pdo, $tableName, 'client_id')) {
                                $updates[] = "`client_id` = ?";
                                $params[] = $row['clientId'] ?? null;
                            }
                            if (in_array('lead', $rowModules) && ccrm_column_exists($pdo, $tableName, 'lead_id')) {
                                $updates[] = "`lead_id` = ?";
                                $params[] = $row['leadId'] ?? null;
                            }
                            if (in_array('number', $rowModules) && ccrm_column_exists($pdo, $tableName, 'number_value')) {
                                $updates[] = "`number_value` = ?";
                                $params[] = (isset($row['numberValue']) && $row['numberValue'] !== '') ? (float)$row['numberValue'] : null;
                            }
                            if (in_array('money', $rowModules) && ccrm_column_exists($pdo, $tableName, 'money_amount')) {
                                $updates[] = "`money_amount` = ?";
                                $updates[] = "`money_currency` = ?";
                                $params[] = (isset($row['moneyAmount']) && $row['moneyAmount'] !== '') ? (float)$row['moneyAmount'] : null;
                                $params[] = $row['moneyCurrency'] ?? null;
                            }
                            $params[] = $rowId; // for WHERE id = ?
                            $updateSql = "UPDATE `{$tableName}` SET " . implode(", ", $updates) . " WHERE `id` = ?";
                            $pdo->prepare($updateSql)->execute($params);
                        } else {
                            // INSERT query
                            $fields = ["`id`", "`parent_id`", "`is_folder`"];
                            $placeholders = ["?", "?", "?"];
                            $params = [
                                $rowId,
                                (isset($row['parentId']) && $row['parentId'] !== '') ? $row['parentId'] : null,
                                ($row['isFolder'] ?? false) ? 1 : 0
                            ];
                            if (ccrm_column_exists($pdo, $tableName, 'icon')) {
                                $fields[] = "`icon`";
                                $placeholders[] = "?";
                                $params[] = $row['icon'] ?? null;
                            }
                            if ((in_array('title', $rowModules) || ($row['isFolder'] ?? false)) && ccrm_column_exists($pdo, $tableName, 'title')) {
                                $fields[] = "`title`";
                                $placeholders[] = "?";
                                $params[] = $row['title'] ?? null;
                            }
                            if ((in_array('due_date', $rowModules) || in_array('due date', $rowModules)) && ccrm_column_exists($pdo, $tableName, 'due_date')) {
                                $fields[] = "`due_date`";
                                $placeholders[] = "?";
                                $params[] = (isset($row['dueDate']) && $row['dueDate'] !== '') ? $row['dueDate'] : null;
                                if (ccrm_column_exists($pdo, $tableName, 'warning_days')) {
                                    $fields[] = "`warning_days`";
                                    $placeholders[] = "?";
                                    $params[] = isset($row['warningDays']) ? (int)$row['warningDays'] : 0;
                                }
                            }
                            if (in_array('file', $rowModules) && ccrm_column_exists($pdo, $tableName, 'file_name')) {
                                $fields[] = "`file_name`";
                                $fields[] = "`file_size`";
                                $fields[] = "`file_type`";
                                $fields[] = "`file_path`";
                                $placeholders[] = "?";
                                $placeholders[] = "?";
                                $placeholders[] = "?";
                                $placeholders[] = "?";
                                $params[] = $row['fileName'] ?? null;
                                $params[] = $row['fileSize'] ?? null;
                                $params[] = $row['fileType'] ?? null;
                                $params[] = $row['filePath'] ?? null;
                            }
                            if (in_array('client', $rowModules) && ccrm_column_exists($pdo, $tableName, 'client_id')) {
                                $fields[] = "`client_id`";
                                $placeholders[] = "?";
                                $params[] = $row['clientId'] ?? null;
                            }
                            if (in_array('lead', $rowModules) && ccrm_column_exists($pdo, $tableName, 'lead_id')) {
                                $fields[] = "`lead_id`";
                                $placeholders[] = "?";
                                $params[] = $row['leadId'] ?? null;
                            }
                            if (in_array('number', $rowModules) && ccrm_column_exists($pdo, $tableName, 'number_value')) {
                                $fields[] = "`number_value`";
                                $placeholders[] = "?";
                                $params[] = (isset($row['numberValue']) && $row['numberValue'] !== '') ? (float)$row['numberValue'] : null;
                            }
                            if (in_array('money', $rowModules) && ccrm_column_exists($pdo, $tableName, 'money_amount')) {
                                $fields[] = "`money_amount`";
                                $fields[] = "`money_currency`";
                                $placeholders[] = "?";
                                $placeholders[] = "?";
                                $params[] = (isset($row['moneyAmount']) && $row['moneyAmount'] !== '') ? (float)$row['moneyAmount'] : null;
                                $params[] = $row['moneyCurrency'] ?? null;
                            }
                            $insertSql = "INSERT INTO `{$tableName}` (" . implode(", ", $fields) . ") VALUES (" . implode(", ", $placeholders) . ")";
                            $pdo->prepare($insertSql)->execute($params);
                        }
                    }

                    // Delete rows that are not in the payload (guarded against
                    // deleting rows a concurrent client added after this snapshot).
                    // Row deletions for a dynamic entry table are nested one level:
                    // deleted.unifiedEntriesData = { "<entryId>": ["<rowId>", ...] }.
                    $rowsToDelete = $isDeltaSync
                        ? array_values(array_intersect($existingRowIds, ccrm_explicit_deleted_ids(
                            (isset($explicitDeletes['unifiedEntriesData']) && is_array($explicitDeletes['unifiedEntriesData']))
                                ? $explicitDeletes['unifiedEntriesData'] : [],
                            $ueId
                        )))
                        : array_diff($existingRowIds, $processedRowIds);
                    if (!$ccrm_skip_deletes('unified_entries', 'unifiedEntriesData')) {
                        ccrm_delete_omitted($pdo, $tableName, $rowsToDelete, $baseSyncedAt, [], false, $isDeltaSync);
                    }
                }
            }
            }
        }

        // 4.7. Synchronize Custom Dynamic Dashboards
        if (isset($payload['customDashboards']) && is_array($payload['customDashboards'])) {
            $stmt = $pdo->query("SELECT `id` FROM `custom_dashboards`");
            $existingDashIds = $stmt->fetchAll(PDO::FETCH_COLUMN);
            $processedDashIds = [];

            $insDash = $pdo->prepare("INSERT INTO `custom_dashboards` (`id`, `name`, `icon`, `color`, `prompts_json`, `layout_json`, `active_model`, `archived`) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `name` = VALUES(`name`), `icon` = VALUES(`icon`), `color` = VALUES(`color`), `prompts_json` = VALUES(`prompts_json`), `layout_json` = VALUES(`layout_json`), `active_model` = VALUES(`active_model`), `archived` = VALUES(`archived`)");

            foreach ($payload['customDashboards'] as $dash) {
                $dashId = $dash['id'];
                $dashMod = ($dashId === CCRM_HOME_DASHBOARD_ID) ? 'dashboard' : 'dashboard.custom';
                $dashColl = ($dashId === CCRM_HOME_DASHBOARD_ID) ? 'customDashboards:home' : 'customDashboards';
                if ($ccrm_skip_writes($dashMod, $dashColl)) {
                    continue;
                }
                $prompts = $dash['prompts'] ?? [];
                $layout = $dash['layout'] ?? [];
                $insDash->execute([
                    $dashId,
                    $dash['name'],
                    $dash['icon'],
                    $dash['color'],
                    json_encode($prompts),
                    json_encode($layout),
                    $dash['activeModel'] ?? 'gpt-6.1-terra',
                    ($dash['archived'] ?? false) ? 1 : 0
                ]);
                $processedDashIds[] = $dashId;
            }

            $dashesToDelete = $isDeltaSync
                ? $deletionsFor('customDashboards', $existingDashIds)
                : array_diff($existingDashIds, $processedDashIds);
            $dashesToDelete = array_values(array_filter($dashesToDelete, function ($id) use ($ccrm_skip_deletes) {
                $mod = ($id === CCRM_HOME_DASHBOARD_ID) ? 'dashboard' : 'dashboard.custom';
                $coll = ($id === CCRM_HOME_DASHBOARD_ID) ? 'customDashboards:home' : 'customDashboards';
                return !$ccrm_skip_deletes($mod, $coll);
            }));
            if (!empty($dashesToDelete)) {
                ccrm_delete_omitted($pdo, 'custom_dashboards', $dashesToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.8. Synchronize Warehouses
        if (isset($payload['warehouses']) && is_array($payload['warehouses']) && !$ccrm_skip_writes('warehouse', 'warehouses')) {
            $stmt = $pdo->query("SELECT `id` FROM `warehouses`");
            $existingWhIds = $stmt->fetchAll(PDO::FETCH_COLUMN);
            $processedWhIds = [];

            $insWh = $pdo->prepare("INSERT INTO `warehouses` (`id`, `name`, `code`, `address`, `manager_user_id`, `is_default`) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `name` = VALUES(`name`), `code` = VALUES(`code`), `address` = VALUES(`address`), `manager_user_id` = VALUES(`manager_user_id`), `is_default` = VALUES(`is_default`)");

            foreach ($payload['warehouses'] as $wh) {
                $whId = $wh['id'];
                $insWh->execute([
                    $whId,
                    $wh['name'] ?? '',
                    $wh['code'] ?? $whId,
                    $wh['address'] ?? null,
                    $wh['managerUserId'] ?? null,
                    ($wh['isDefault'] ?? false) ? 1 : 0
                ]);
                $processedWhIds[] = $whId;
            }

            $whToDelete = $isDeltaSync ? $deletionsFor('warehouses', $existingWhIds) : array_diff($existingWhIds, $processedWhIds);
            if (!empty($whToDelete) && !$ccrm_skip_deletes('warehouse', 'warehouses')) {
                ccrm_delete_omitted($pdo, 'warehouses', $whToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.9. Synchronize Suppliers
        if (isset($payload['suppliers']) && is_array($payload['suppliers']) && !$ccrm_skip_writes('warehouse', 'suppliers')) {
            $stmt = $pdo->query("SELECT `id` FROM `suppliers`");
            $existingSupIds = $stmt->fetchAll(PDO::FETCH_COLUMN);
            $processedSupIds = [];

            $insSup = $pdo->prepare("INSERT INTO `suppliers` (`id`, `name`, `company_id`, `tax_id`, `vat_id`, `street`, `city`, `postal_code`, `country`, `email`, `phone`, `website`, `iban`, `swift`, `payment_due_days`, `notes`, `contacts_json`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `name` = VALUES(`name`), `company_id` = VALUES(`company_id`), `tax_id` = VALUES(`tax_id`), `vat_id` = VALUES(`vat_id`), `street` = VALUES(`street`), `city` = VALUES(`city`), `postal_code` = VALUES(`postal_code`), `country` = VALUES(`country`), `email` = VALUES(`email`), `phone` = VALUES(`phone`), `website` = VALUES(`website`), `iban` = VALUES(`iban`), `swift` = VALUES(`swift`), `payment_due_days` = VALUES(`payment_due_days`), `notes` = VALUES(`notes`), `contacts_json` = VALUES(`contacts_json`)");

            foreach ($payload['suppliers'] as $sup) {
                $supId = $sup['id'];
                $insSup->execute([
                    $supId,
                    $sup['name'] ?? '',
                    $sup['companyId'] ?? null,
                    $sup['taxId'] ?? null,
                    $sup['vatId'] ?? null,
                    $sup['street'] ?? null,
                    $sup['city'] ?? null,
                    $sup['postalCode'] ?? null,
                    $sup['country'] ?? 'Slovakia',
                    $sup['email'] ?? null,
                    $sup['phone'] ?? null,
                    $sup['website'] ?? null,
                    $sup['iban'] ?? null,
                    $sup['swift'] ?? null,
                    (int)($sup['paymentDueDays'] ?? 14),
                    $sup['notes'] ?? null,
                    json_encode($sup['contacts'] ?? [])
                ]);
                $processedSupIds[] = $supId;
            }

            $supToDelete = $isDeltaSync ? $deletionsFor('suppliers', $existingSupIds) : array_diff($existingSupIds, $processedSupIds);
            if (!empty($supToDelete) && !$ccrm_skip_deletes('warehouse', 'suppliers')) {
                ccrm_delete_omitted($pdo, 'suppliers', $supToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.10. Synchronize Warehouse Items
        if (isset($payload['warehouseItems']) && is_array($payload['warehouseItems']) && !$ccrm_skip_writes('warehouse', 'warehouseItems')) {
            $stmt = $pdo->query("SELECT `id` FROM `warehouse_items`");
            $existingItemIds = $stmt->fetchAll(PDO::FETCH_COLUMN);
            $processedItemIds = [];

            $insItem = $pdo->prepare("INSERT INTO `warehouse_items` (`id`, `sku`, `barcode`, `name`, `description`, `category`, `unit`, `min_stock`, `optimal_stock`, `default_location`, `has_expiration`, `image_url`, `default_sell_price`, `avg_purchase_price`, `last_purchase_price`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `sku` = VALUES(`sku`), `barcode` = VALUES(`barcode`), `name` = VALUES(`name`), `description` = VALUES(`description`), `category` = VALUES(`category`), `unit` = VALUES(`unit`), `min_stock` = VALUES(`min_stock`), `optimal_stock` = VALUES(`optimal_stock`), `default_location` = VALUES(`default_location`), `has_expiration` = VALUES(`has_expiration`), `image_url` = VALUES(`image_url`), `default_sell_price` = VALUES(`default_sell_price`), `avg_purchase_price` = VALUES(`avg_purchase_price`), `last_purchase_price` = VALUES(`last_purchase_price`)");

            foreach ($payload['warehouseItems'] as $item) {
                $itemId = $item['id'];
                $insItem->execute([
                    $itemId,
                    $item['sku'] ?? $itemId,
                    $item['barcode'] ?? null,
                    $item['name'] ?? '',
                    $item['description'] ?? null,
                    $item['category'] ?? null,
                    $item['unit'] ?? 'ks',
                    (float)($item['minStock'] ?? 0),
                    (float)($item['optimalStock'] ?? 0),
                    $item['defaultLocation'] ?? null,
                    ($item['hasExpiration'] ?? false) ? 1 : 0,
                    $item['imageUrl'] ?? null,
                    (float)($item['defaultSellPrice'] ?? 0),
                    (float)($item['avgPurchasePrice'] ?? 0),
                    (float)($item['lastPurchasePrice'] ?? 0)
                ]);
                ccrm_write_warehouse_item_extras($pdo, $itemId, $item);
                $processedItemIds[] = $itemId;
            }

            $itemsToDelete = $isDeltaSync ? $deletionsFor('warehouseItems', $existingItemIds) : array_diff($existingItemIds, $processedItemIds);
            if (!empty($itemsToDelete) && !$ccrm_skip_deletes('warehouse', 'warehouseItems')) {
                // The price table cascades from the item; this covers a table created without that key.
                ccrm_delete_item_prices($pdo, $itemsToDelete);
                ccrm_delete_omitted($pdo, 'warehouse_items', $itemsToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.11. Synchronize Warehouse Stock & Batches
        if (isset($payload['warehouseStock']) && is_array($payload['warehouseStock']) && !$ccrm_skip_writes('warehouse', 'warehouseStock')) {
            $insStock = $pdo->prepare("INSERT INTO `warehouse_stock` (`warehouse_id`, `item_id`, `quantity`, `reserved_quantity`, `location`) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `quantity` = VALUES(`quantity`), `reserved_quantity` = VALUES(`reserved_quantity`), `location` = VALUES(`location`)");
            foreach ($payload['warehouseStock'] as $stk) {
                if (!empty($stk['warehouseId']) && !empty($stk['itemId'])) {
                    try {
                        $insStock->execute([
                            $stk['warehouseId'],
                            $stk['itemId'],
                            (float)($stk['quantity'] ?? 0),
                            (float)($stk['reservedQuantity'] ?? 0),
                            $stk['location'] ?? null
                        ]);
                    } catch (\Throwable $stockErr) {
                        error_log('[ccrm sync] warehouse_stock insert skipped: ' . $stockErr->getMessage());
                    }
                }
            }
        }

        if (isset($payload['warehouseBatches']) && is_array($payload['warehouseBatches']) && !$ccrm_skip_writes('warehouse', 'warehouseBatches')) {
            $stmt = $pdo->query("SELECT `id` FROM `warehouse_batches`");
            $existingBatchIds = $stmt->fetchAll(PDO::FETCH_COLUMN);
            $processedBatchIds = [];

            $insBatch = $pdo->prepare("INSERT INTO `warehouse_batches` (`id`, `item_id`, `warehouse_id`, `batch_number`, `expiration_date`, `initial_quantity`, `current_quantity`, `purchase_price`) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `item_id` = VALUES(`item_id`), `warehouse_id` = VALUES(`warehouse_id`), `batch_number` = VALUES(`batch_number`), `expiration_date` = VALUES(`expiration_date`), `initial_quantity` = VALUES(`initial_quantity`), `current_quantity` = VALUES(`current_quantity`), `purchase_price` = VALUES(`purchase_price`)");

            foreach ($payload['warehouseBatches'] as $batch) {
                $batchId = $batch['id'];
                try {
                    $insBatch->execute([
                        $batchId,
                        $batch['itemId'],
                        $batch['warehouseId'],
                        $batch['batchNumber'],
                        $batch['expirationDate'],
                        (float)($batch['initialQuantity'] ?? 0),
                        (float)($batch['currentQuantity'] ?? 0),
                        (float)($batch['purchasePrice'] ?? 0)
                    ]);
                    $processedBatchIds[] = $batchId;
                } catch (\Throwable $batchErr) {
                    error_log('[ccrm sync] warehouse_batches insert skipped: ' . $batchErr->getMessage());
                }
            }

            $batchesToDelete = $isDeltaSync ? $deletionsFor('warehouseBatches', $existingBatchIds) : array_diff($existingBatchIds, $processedBatchIds);
            if (!empty($batchesToDelete) && !$ccrm_skip_deletes('warehouse', 'warehouseBatches')) {
                ccrm_delete_omitted($pdo, 'warehouse_batches', $batchesToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.12. Synchronize Warehouse Movements
        if (isset($payload['warehouseMovements']) && is_array($payload['warehouseMovements']) && !$ccrm_skip_writes('warehouse', 'warehouseMovements')) {
            $stmt = $pdo->query("SELECT `id` FROM `warehouse_movements`");
            $existingMovIds = $stmt->fetchAll(PDO::FETCH_COLUMN);
            $processedMovIds = [];

            $insMov = $pdo->prepare("INSERT INTO `warehouse_movements` (`id`, `document_number`, `type`, `status`, `warehouse_id`, `target_warehouse_id`, `supplier_id`, `lead_id`, `total_cost_value`, `total_sell_value`, `total_profit_value`, `created_by`, `note`, `file_name`, `file_path`, `issued_at`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `document_number` = VALUES(`document_number`), `type` = VALUES(`type`), `status` = VALUES(`status`), `warehouse_id` = VALUES(`warehouse_id`), `target_warehouse_id` = VALUES(`target_warehouse_id`), `supplier_id` = VALUES(`supplier_id`), `lead_id` = VALUES(`lead_id`), `total_cost_value` = VALUES(`total_cost_value`), `total_sell_value` = VALUES(`total_sell_value`), `total_profit_value` = VALUES(`total_profit_value`), `created_by` = VALUES(`created_by`), `note` = VALUES(`note`), `file_name` = VALUES(`file_name`), `file_path` = VALUES(`file_path`), `issued_at` = VALUES(`issued_at`)");

            $insMovItem = $pdo->prepare("INSERT INTO `warehouse_movement_items` (`id`, `movement_id`, `item_id`, `batch_id`, `quantity`, `unit_purchase_price`, `unit_sell_price`, `total_price`, `expiration_date`, `note`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `quantity` = VALUES(`quantity`), `unit_purchase_price` = VALUES(`unit_purchase_price`), `unit_sell_price` = VALUES(`unit_sell_price`), `total_price` = VALUES(`total_price`), `expiration_date` = VALUES(`expiration_date`), `note` = VALUES(`note`)");

            $delMovItems = $pdo->prepare("DELETE FROM `warehouse_movement_items` WHERE `movement_id` = ?");

            foreach ($payload['warehouseMovements'] as $mov) {
                $movId = $mov['id'];
                $insMov->execute([
                    $movId,
                    $mov['documentNumber'] ?? $movId,
                    $mov['type'] ?? 'inward',
                    $mov['status'] ?? 'confirmed',
                    $mov['warehouseId'],
                    $mov['targetWarehouseId'] ?? null,
                    $mov['supplierId'] ?? null,
                    $mov['leadId'] ?? null,
                    (float)($mov['totalCostValue'] ?? 0),
                    (float)($mov['totalSellValue'] ?? 0),
                    (float)($mov['totalProfitValue'] ?? 0),
                    $mov['createdBy'] ?? $sessionEmail,
                    $mov['note'] ?? null,
                    $mov['fileName'] ?? null,
                    $mov['filePath'] ?? null,
                    $mov['issuedAt'] ?? date('Y-m-d H:i:s')
                ]);
                $processedMovIds[] = $movId;

                // Sync items of this movement
                if (isset($mov['items']) && is_array($mov['items'])) {
                    $linesBefore = ccrm_child_snapshot($pdo, 'movement_items', $movId);
                    $delMovItems->execute([$movId]);
                    foreach ($mov['items'] as $mItem) {
                        $itemId = $mItem['id'] ?? ('mi-' . bin2hex(random_bytes(8)));
                        $insMovItem->execute([
                            $itemId,
                            $movId,
                            $mItem['itemId'],
                            $mItem['batchId'] ?? null,
                            (float)($mItem['quantity'] ?? 0),
                            (float)($mItem['unitPurchasePrice'] ?? 0),
                            (float)($mItem['unitSellPrice'] ?? 0),
                            (float)($mItem['totalPrice'] ?? 0),
                            !empty($mItem['expirationDate']) ? $mItem['expirationDate'] : null,
                            $mItem['note'] ?? null
                        ]);
                    }
                    ccrm_child_bump($pdo, 'movement_items', $movId, $linesBefore); // only on a real change
                }
            }

            $movToDelete = $isDeltaSync ? $deletionsFor('warehouseMovements', $existingMovIds) : array_diff($existingMovIds, $processedMovIds);
            if (!empty($movToDelete) && !$ccrm_skip_deletes('warehouse', 'warehouseMovements')) {
                ccrm_delete_omitted($pdo, 'warehouse_movements', $movToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.13. Synchronize Financial Categories
        if (isset($payload['financialCategories']) && is_array($payload['financialCategories']) && !$ccrm_skip_writes('financial', 'financialCategories')) {
            $stmt = $pdo->query("SELECT `id` FROM `financial_categories`");
            $existingFcIds = $stmt->fetchAll(PDO::FETCH_COLUMN);
            $processedFcIds = [];

            $insFc = $pdo->prepare("INSERT INTO `financial_categories` (`id`, `type`, `name`, `parent_id`, `level`, `sort_order`, `color`, `icon`) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `type` = VALUES(`type`), `name` = VALUES(`name`), `parent_id` = VALUES(`parent_id`), `level` = VALUES(`level`), `sort_order` = VALUES(`sort_order`), `color` = VALUES(`color`), `icon` = VALUES(`icon`)");

            foreach ($payload['financialCategories'] as $fc) {
                $fcId = $fc['id'];
                $insFc->execute([
                    $fcId,
                    $fc['type'] ?? 'expense',
                    mb_substr((string) ccrm_sanitize_db_text($fc['name'] ?? '', 600), 0, 150, 'UTF-8'),
                    !empty($fc['parentId']) ? $fc['parentId'] : null,
                    (int)($fc['level'] ?? 1),
                    (int)($fc['sortOrder'] ?? 0),
                    $fc['color'] ?? null,
                    $fc['icon'] ?? null
                ]);
                $processedFcIds[] = $fcId;
            }

            $fcToDelete = $isDeltaSync ? $deletionsFor('financialCategories', $existingFcIds) : array_diff($existingFcIds, $processedFcIds);
            if (!empty($fcToDelete) && !$ccrm_skip_deletes('financial', 'financialCategories')) {
                ccrm_delete_omitted($pdo, 'financial_categories', $fcToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.13b. Synchronize Client Categories — same rules as the finance tree
        // above, minus the income/expense type. Deleting a category does not
        // touch the clients filed under it here: the app clears their
        // clientCategoryId itself and pushes those leads alongside.
        if (isset($payload['clientCategories']) && is_array($payload['clientCategories']) && !$ccrm_skip_writes('clients', 'clientCategories')) {
            $stmt = $pdo->query("SELECT `id` FROM `client_categories`");
            $existingCcIds = $stmt->fetchAll(PDO::FETCH_COLUMN);
            $processedCcIds = [];

            $insCc = $pdo->prepare("INSERT INTO `client_categories` (`id`, `name`, `parent_id`, `level`, `sort_order`, `color`, `icon`) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `name` = VALUES(`name`), `parent_id` = VALUES(`parent_id`), `level` = VALUES(`level`), `sort_order` = VALUES(`sort_order`), `color` = VALUES(`color`), `icon` = VALUES(`icon`)");

            foreach ($payload['clientCategories'] as $cc) {
                if (!is_array($cc) || empty($cc['id'])) {
                    continue;
                }
                $insCc->execute([
                    (string)$cc['id'],
                    $cc['name'] ?? '',
                    !empty($cc['parentId']) ? $cc['parentId'] : null,
                    max(1, min(3, (int)($cc['level'] ?? 1))),
                    (int)($cc['sortOrder'] ?? 0),
                    $cc['color'] ?? null,
                    $cc['icon'] ?? null
                ]);
                $processedCcIds[] = (string)$cc['id'];
            }

            $ccToDelete = $isDeltaSync ? $deletionsFor('clientCategories', $existingCcIds) : array_diff($existingCcIds, $processedCcIds);
            if (!empty($ccToDelete) && !$ccrm_skip_deletes('clients', 'clientCategories')) {
                ccrm_delete_omitted($pdo, 'client_categories', $ccToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.13d. Synchronize Client Contacts (company contact persons + standalone personal contacts).
        if (isset($payload['clientContacts']) && is_array($payload['clientContacts']) && !$ccrm_skip_writes('clients', 'clientContacts')) {
            require_once __DIR__ . '/api/client_contacts_lib.php';
            ccrm_sync_save_client_contacts($pdo, $payload['clientContacts'], $isDeltaSync, $deletionsFor, $ccrm_skip_deletes('clients', 'clientContacts'));
        }

        // 4.13c. Synchronize Offer Categories — the same rules again, gated like the
        // offers they file (`invoices`). Deleting a category does not touch the offers
        // filed under it here: the app clears their categoryId itself and pushes those
        // offers alongside.
        if (isset($payload['offerCategories']) && is_array($payload['offerCategories']) && !$ccrm_skip_writes('invoices', 'offerCategories')) {
            $stmt = $pdo->query("SELECT `id` FROM `offer_categories`");
            $existingOcIds = $stmt->fetchAll(PDO::FETCH_COLUMN);
            $processedOcIds = [];

            $insOc = $pdo->prepare("INSERT INTO `offer_categories` (`id`, `name`, `parent_id`, `level`, `sort_order`, `color`, `icon`) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `name` = VALUES(`name`), `parent_id` = VALUES(`parent_id`), `level` = VALUES(`level`), `sort_order` = VALUES(`sort_order`), `color` = VALUES(`color`), `icon` = VALUES(`icon`)");

            foreach ($payload['offerCategories'] as $oc) {
                if (!is_array($oc) || empty($oc['id'])) {
                    continue;
                }
                $insOc->execute([
                    (string)$oc['id'],
                    $oc['name'] ?? '',
                    !empty($oc['parentId']) ? $oc['parentId'] : null,
                    max(1, min(3, (int)($oc['level'] ?? 1))),
                    (int)($oc['sortOrder'] ?? 0),
                    $oc['color'] ?? null,
                    $oc['icon'] ?? null
                ]);
                $processedOcIds[] = (string)$oc['id'];
            }

            $ocToDelete = $isDeltaSync ? $deletionsFor('offerCategories', $existingOcIds) : array_diff($existingOcIds, $processedOcIds);
            if (!empty($ocToDelete) && !$ccrm_skip_deletes('invoices', 'offerCategories')) {
                ccrm_delete_omitted($pdo, 'offer_categories', $ocToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.14. Synchronize Financial Records
        if (isset($payload['financialRecords']) && is_array($payload['financialRecords']) && !$ccrm_skip_writes('financial', 'financialRecords')) {
            $storedFr = [];
            $stmt = $pdo->query("SELECT `id`, `subtype`, `title`, `description` FROM `financial_records`");
            while ($frRow0 = $stmt->fetch(PDO::FETCH_ASSOC)) {
                $storedFr[$frRow0['id']] = $frRow0;
            }
            $existingFrIds = array_keys($storedFr);
            $processedFrIds = [];
            $canSeeSalaryRows = ccrm_can($scope, 'employees.salaries');

            $insFr = $pdo->prepare("INSERT INTO `financial_records` (`id`, `type`, `subtype`, `title`, `description`, `category_id`, `category_path`, `amount_planned`, `amount_real`, `currency`, `status`, `issue_date`, `due_date`, `paid_date`, `payment_method`, `is_recurring`, `recurring_frequency`, `recurring_config_json`, `recurring_start_date`, `recurring_end_date`, `recurring_planned_end_date`, `recurring_amount_history_json`, `recurring_skipped_dates_json`, `recurring_source_id`, `recurring_occurrence_date`, `recurring_materialized_through`, `project_id`, `client_id`, `invoice_number`, `tax_rate`, `attachments_json`, `created_by`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `type` = VALUES(`type`), `subtype` = VALUES(`subtype`), `title` = VALUES(`title`), `description` = VALUES(`description`), `category_id` = VALUES(`category_id`), `category_path` = VALUES(`category_path`), `amount_planned` = VALUES(`amount_planned`), `amount_real` = VALUES(`amount_real`), `currency` = VALUES(`currency`), `status` = VALUES(`status`), `issue_date` = VALUES(`issue_date`), `due_date` = VALUES(`due_date`), `paid_date` = VALUES(`paid_date`), `payment_method` = VALUES(`payment_method`), `is_recurring` = VALUES(`is_recurring`), `recurring_frequency` = VALUES(`recurring_frequency`), `recurring_config_json` = VALUES(`recurring_config_json`), `recurring_start_date` = VALUES(`recurring_start_date`), `recurring_end_date` = VALUES(`recurring_end_date`), `recurring_planned_end_date` = VALUES(`recurring_planned_end_date`), `recurring_amount_history_json` = VALUES(`recurring_amount_history_json`), `recurring_skipped_dates_json` = VALUES(`recurring_skipped_dates_json`), `recurring_source_id` = VALUES(`recurring_source_id`), `recurring_occurrence_date` = VALUES(`recurring_occurrence_date`), `recurring_materialized_through` = IF(VALUES(`is_recurring`) = 1, GREATEST(COALESCE(`recurring_materialized_through`, VALUES(`recurring_materialized_through`)), COALESCE(VALUES(`recurring_materialized_through`), `recurring_materialized_through`)), NULL), `project_id` = VALUES(`project_id`), `client_id` = VALUES(`client_id`), `invoice_number` = VALUES(`invoice_number`), `tax_rate` = VALUES(`tax_rate`), `attachments_json` = VALUES(`attachments_json`), `created_by` = VALUES(`created_by`)");

            foreach ($payload['financialRecords'] as $fr) {
                $frId = $fr['id'];
                $frTitle = mb_substr((string) ccrm_sanitize_db_text($fr['title'] ?? '', 1020), 0, 255, 'UTF-8');
                $frDescription = $fr['description'] ?? null;
                $frSubtype = $fr['subtype'] ?? 'regular';
                // The GET shows a salary row as "Payroll (<period>)" to callers without
                // employees.salaries. What they send back is that placeholder, so the
                // stored name-bearing title, description and subtype stay as they are.
                if (!$canSeeSalaryRows && isset($storedFr[$frId])
                    && (($storedFr[$frId]['subtype'] ?? '') === 'salary' || str_starts_with((string)$frId, 'fr-sal-'))) {
                    $frTitle = (string)$storedFr[$frId]['title'];
                    $frDescription = $storedFr[$frId]['description'];
                    $frSubtype = $storedFr[$frId]['subtype'];
                }
                $frCategoryPathSanitized = ccrm_sanitize_db_text($fr['categoryPath'] ?? null, 1020);
                $frCategoryPath = $frCategoryPathSanitized !== null ? mb_substr($frCategoryPathSanitized, 0, 255, 'UTF-8') : null;
                $frClientId = !empty($fr['clientId']) ? mb_substr((string) ccrm_sanitize_db_text($fr['clientId'], 200), 0, 50, 'UTF-8') : null;
                // Narrow to bare Y-m-d so a datetime string (e.g. "…T00:00:00.000Z")
                // doesn't raise SQLSTATE 22007 and roll back the whole sync.
                $frIssueDate = ccrm_date_only($fr['issueDate'] ?? null) ?: date('Y-m-d');
                $frDueDate = ccrm_date_only($fr['dueDate'] ?? null);
                $frPaidDate = ccrm_date_only($fr['paidDate'] ?? null);
                $frRecurringStartDate = ccrm_date_only($fr['recurringStartDate'] ?? null);
                $frRecurringEndDate = ccrm_date_only($fr['recurringEndDate'] ?? null);
                $frRecurringPlannedEndDate = ccrm_date_only($fr['recurringPlannedEndDate'] ?? null);
                $frRecurringOccurrenceDate = ccrm_date_only($fr['recurringOccurrenceDate'] ?? null);
                $frMaterializedThrough = !empty($fr['isRecurring']) ? ccrm_date_only($fr['recurringMaterializedThrough'] ?? null) : null;
                // Only well-formed days make it into the skipped list — the schedule
                // compares them as strings, so a stray datetime would never match.
                $frSkippedDates = [];
                foreach ((array) ($fr['recurringSkippedDates'] ?? []) as $skippedDay) {
                    $skippedDayOnly = ccrm_date_only(is_string($skippedDay) ? $skippedDay : null);
                    if ($skippedDayOnly) $frSkippedDates[] = $skippedDayOnly;
                }
                $frSkippedDates = array_values(array_unique($frSkippedDates));
                sort($frSkippedDates);
                $insFr->execute([
                    $frId,
                    $fr['type'] ?? 'expense',
                    $frSubtype,
                    $frTitle,
                    $frDescription,
                    !empty($fr['categoryId']) ? $fr['categoryId'] : null,
                    $frCategoryPath,
                    round((float)($fr['amountPlanned'] ?? 0), 2),
                    round((float)($fr['amountReal'] ?? 0), 2),
                    $fr['currency'] ?? 'EUR',
                    $fr['status'] ?? 'planned',
                    $frIssueDate,
                    $frDueDate,
                    $frPaidDate,
                    $fr['paymentMethod'] ?? null,
                    !empty($fr['isRecurring']) ? 1 : 0,
                    $fr['recurringFrequency'] ?? null,
                    !empty($fr['recurringConfig']) ? json_encode($fr['recurringConfig'], JSON_UNESCAPED_UNICODE) : null,
                    $frRecurringStartDate,
                    $frRecurringEndDate,
                    $frRecurringPlannedEndDate,
                    !empty($fr['recurringAmountHistory']) ? json_encode($fr['recurringAmountHistory'], JSON_UNESCAPED_UNICODE) : null,
                    !empty($frSkippedDates) ? json_encode($frSkippedDates) : null,
                    !empty($fr['recurringSourceId']) ? mb_substr((string) $fr['recurringSourceId'], 0, 50, 'UTF-8') : null,
                    $frRecurringOccurrenceDate,
                    $frMaterializedThrough,
                    !empty($fr['projectId']) ? $fr['projectId'] : null,
                    $frClientId,
                    $fr['invoiceNumber'] ?? null,
                    (float)($fr['taxRate'] ?? 20),
                    !empty($fr['attachments']) ? json_encode($fr['attachments'], JSON_UNESCAPED_UNICODE) : null,
                    $fr['createdBy'] ?? $sessionEmail
                ]);
                $processedFrIds[] = $frId;
            }

            $frToDelete = $isDeltaSync ? $deletionsFor('financialRecords', $existingFrIds) : array_diff($existingFrIds, $processedFrIds);
            if (!empty($frToDelete) && !$ccrm_skip_deletes('financial', 'financialRecords')) {
                ccrm_delete_omitted($pdo, 'financial_records', $frToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.14b. Manual weekly bank-balance anchors for the trend chart.
        //
        // Gated on the FINANCIAL module rather than on a settings permission:
        // reconciling a week against the bank statement is finance work, and
        // whoever may edit the movements may state the balance they produced.
        //
        // Omitted means unchanged, the same contract as the settings blobs
        // below — a client that predates this key must not wipe the operator's
        // anchors simply by saving a movement.
        if (isset($payload['financialTrend']) && is_array($payload['financialTrend'])
            && !$ccrm_skip_writes('financial', 'financialTrend')) {
            $trend = ccrm_normalize_financial_trend($payload['financialTrend']);
            $insTrend = $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('FINANCIAL_TREND', ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)");
            $insTrend->execute([json_encode($trend)]);
        }

        // 4.14c. Financial mode and simplified table matrix
        if (isset($payload['financialMode']) && is_string($payload['financialMode'])
            && !$ccrm_skip_writes('financial', 'financialMode')) {
            $fMode = in_array($payload['financialMode'], ['connected', 'simplified'], true) ? $payload['financialMode'] : 'connected';
            $insFMode = $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('FINANCIAL_MODE', ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)");
            $insFMode->execute([$fMode]);
        }
        if (isset($payload['financialSimplifiedTable']) && is_array($payload['financialSimplifiedTable'])
            && !$ccrm_skip_writes('financial', 'financialSimplifiedTable')) {
            $insFSimp = $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('FINANCIAL_SIMPLIFIED_TABLE', ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)");
            $insFSimp->execute([json_encode($payload['financialSimplifiedTable'])]);
        }

        // 4.15. Synchronize Invoices & Price Offers
        if (isset($payload['invoicesOffers']) && is_array($payload['invoicesOffers']) && !$ccrm_skip_writes('invoices', 'invoicesOffers')) {
            $stmt = $pdo->query("SELECT `id` FROM `invoices_offers`");
            $existingIoIds = $stmt->fetchAll(PDO::FETCH_COLUMN);
            $processedIoIds = [];

            $insIo = $pdo->prepare("INSERT INTO `invoices_offers` (
                `id`, `document_number`, `type`, `mode`, `external_provider`, `external_id`, `external_pdf_url`,
                `lead_id`, `client_id`, `client_name`, `client_email`, `client_phone`, `client_street`, `client_city`, `client_postal_code`, `client_country`, `client_ico`, `client_dic`, `client_icdph`,
                `title`, `subject`, `location`, `greeting_note`, `intro_note`, `usp_cards_json`, `reassurance_note`,
                `subtotal`, `vat_amount`, `total_price`, `price_range_min`, `price_range_max`, `currency`,
                `duration_text`, `start_date_text`, `warranty_text`, `next_steps_note`, `closing_note`, `sign_off_team`,
                `custom_template_id`, `custom_template_style_json`, `status`, `status_changed_at`, `issued_at`, `valid_until`, `due_date`,
                `file_name`, `file_path`, `created_by`, `custom_fields_json`, `category_id`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
                `document_number` = VALUES(`document_number`), `type` = VALUES(`type`), `mode` = VALUES(`mode`),
                `external_provider` = VALUES(`external_provider`), `external_id` = VALUES(`external_id`), `external_pdf_url` = VALUES(`external_pdf_url`),
                `lead_id` = VALUES(`lead_id`), `client_id` = VALUES(`client_id`), `client_name` = VALUES(`client_name`),
                `client_email` = VALUES(`client_email`), `client_phone` = VALUES(`client_phone`), `client_street` = VALUES(`client_street`),
                `client_city` = VALUES(`client_city`), `client_postal_code` = VALUES(`client_postal_code`), `client_country` = VALUES(`client_country`),
                `client_ico` = VALUES(`client_ico`), `client_dic` = VALUES(`client_dic`), `client_icdph` = VALUES(`client_icdph`),
                `title` = VALUES(`title`), `subject` = VALUES(`subject`), `location` = VALUES(`location`),
                `greeting_note` = VALUES(`greeting_note`), `intro_note` = VALUES(`intro_note`), `usp_cards_json` = VALUES(`usp_cards_json`), `reassurance_note` = VALUES(`reassurance_note`),
                `subtotal` = VALUES(`subtotal`), `vat_amount` = VALUES(`vat_amount`), `total_price` = VALUES(`total_price`),
                `price_range_min` = VALUES(`price_range_min`), `price_range_max` = VALUES(`price_range_max`), `currency` = VALUES(`currency`),
                `duration_text` = VALUES(`duration_text`), `start_date_text` = VALUES(`start_date_text`), `warranty_text` = VALUES(`warranty_text`),
                `next_steps_note` = VALUES(`next_steps_note`), `closing_note` = VALUES(`closing_note`), `sign_off_team` = VALUES(`sign_off_team`),
                `custom_template_id` = VALUES(`custom_template_id`), `custom_template_style_json` = VALUES(`custom_template_style_json`),
                `status` = VALUES(`status`), `status_changed_at` = VALUES(`status_changed_at`), `issued_at` = VALUES(`issued_at`), `valid_until` = VALUES(`valid_until`), `due_date` = VALUES(`due_date`),
                `file_name` = VALUES(`file_name`), `file_path` = VALUES(`file_path`), `created_by` = VALUES(`created_by`),
                `custom_fields_json` = VALUES(`custom_fields_json`),
                `category_id` = IF(? = 1, `category_id`, VALUES(`category_id`))");

            $delIoItems = $pdo->prepare("DELETE FROM `invoice_offer_items` WHERE `invoice_offer_id` = ?");
            $insIoItem = $pdo->prepare("INSERT INTO `invoice_offer_items` (
                `id`, `invoice_offer_id`, `warehouse_item_id`, `sku`, `name`, `description`,
                `quantity`, `unit`, `unit_price`, `vat_rate`, `discount_pct`, `total_price`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");

            foreach ($payload['invoicesOffers'] as $io) {
                $ioId = $io['id'];
                $insIo->execute([
                    $ioId,
                    $io['documentNumber'] ?? '',
                    $io['type'] ?? 'price_offer',
                    $io['mode'] ?? 'default',
                    $io['externalProvider'] ?? null,
                    $io['externalId'] ?? null,
                    $io['externalPdfUrl'] ?? null,
                    $io['leadId'] ?? '',
                    $io['clientId'] ?? null,
                    $io['clientName'] ?? '',
                    $io['clientEmail'] ?? null,
                    $io['clientPhone'] ?? null,
                    $io['clientStreet'] ?? null,
                    $io['clientCity'] ?? null,
                    $io['clientPostalCode'] ?? null,
                    $io['clientCountry'] ?? 'Slovakia',
                    $io['clientIco'] ?? null,
                    $io['clientDic'] ?? null,
                    $io['clientIcdph'] ?? null,
                    $io['title'] ?? '',
                    $io['subject'] ?? '',
                    $io['location'] ?? null,
                    $io['greetingNote'] ?? null,
                    $io['introNote'] ?? null,
                    !empty($io['uspCards']) ? json_encode($io['uspCards'], JSON_UNESCAPED_UNICODE) : null,
                    $io['reassuranceNote'] ?? null,
                    (float)($io['subtotal'] ?? 0),
                    (float)($io['vatAmount'] ?? 0),
                    (float)($io['totalPrice'] ?? 0),
                    isset($io['priceRangeMin']) && $io['priceRangeMin'] !== null ? (float)$io['priceRangeMin'] : null,
                    isset($io['priceRangeMax']) && $io['priceRangeMax'] !== null ? (float)$io['priceRangeMax'] : null,
                    $io['currency'] ?? 'EUR',
                    $io['durationText'] ?? null,
                    $io['startDateText'] ?? null,
                    $io['warrantyText'] ?? null,
                    $io['nextStepsNote'] ?? null,
                    $io['closingNote'] ?? null,
                    $io['signOffTeam'] ?? null,
                    $io['customTemplateId'] ?? null,
                    !empty($io['customTemplateStyle']) ? json_encode($io['customTemplateStyle'], JSON_UNESCAPED_UNICODE) : null,
                    $io['status'] ?? 'draft',
                    ccrm_date_only($io['statusChangedAt'] ?? null),
                    !empty($io['issuedAt']) ? $io['issuedAt'] : date('Y-m-d'),
                    !empty($io['validUntil']) ? $io['validUntil'] : null,
                    !empty($io['dueDate']) ? $io['dueDate'] : null,
                    $io['fileName'] ?? null,
                    $io['filePath'] ?? null,
                    $io['createdBy'] ?? $sessionEmail,
                    ($cf = ccrm_offer_custom_field_values($io['customFields'] ?? null))
                        ? json_encode($cf, JSON_UNESCAPED_UNICODE)
                        : null,
                    !empty($io['categoryId']) ? (string)$io['categoryId'] : null,
                    // A client that predates categories sends no categoryId at all: keep the stored one.
                    array_key_exists('categoryId', $io) ? 0 : 1
                ]);
                $processedIoIds[] = $ioId;

                if (isset($io['items']) && is_array($io['items'])) {
                    $itemsBefore = ccrm_child_snapshot($pdo, 'invoice_items', $ioId);
                    $delIoItems->execute([$ioId]);
                    foreach ($io['items'] as $item) {
                        $itemId = $item['id'] ?? ('ioi-' . bin2hex(random_bytes(8)));
                        $insIoItem->execute([
                            $itemId,
                            $ioId,
                            $item['warehouseItemId'] ?? null,
                            $item['sku'] ?? null,
                            $item['name'] ?? '',
                            $item['description'] ?? null,
                            (float)($item['quantity'] ?? 1),
                            $item['unit'] ?? 'ks',
                            (float)($item['unitPrice'] ?? 0),
                            (float)($item['vatRate'] ?? 20),
                            (float)($item['discountPct'] ?? 0),
                            (float)($item['totalPrice'] ?? 0)
                        ]);
                    }
                    ccrm_child_bump($pdo, 'invoice_items', $ioId, $itemsBefore); // only on a real change
                }
            }

            $ioToDelete = $isDeltaSync ? $deletionsFor('invoicesOffers', $existingIoIds) : array_diff($existingIoIds, $processedIoIds);
            if (!empty($ioToDelete) && !$ccrm_skip_deletes('invoices', 'invoicesOffers')) {
                ccrm_delete_omitted($pdo, 'invoices_offers', $ioToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.16. Synchronize AI Custom PDF Templates
        if (isset($payload['aiCustomTemplates']) && is_array($payload['aiCustomTemplates']) && !$ccrm_skip_writes('general_config', 'aiCustomTemplates')) {
            $stmt = $pdo->query("SELECT `id` FROM `ai_custom_templates`");
            $existingActIds = $stmt->fetchAll(PDO::FETCH_COLUMN);
            $processedActIds = [];

            $insAct = $pdo->prepare("INSERT INTO `ai_custom_templates` (
                `id`, `name`, `description`, `source_pdf_url`, `source_pdf_name`,
                `colors_json`, `typography_json`, `sections_order_json`, `custom_banner_text`, `badge_style`, `layout_json`, `document_json`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
                `name` = VALUES(`name`), `description` = VALUES(`description`),
                `source_pdf_url` = VALUES(`source_pdf_url`), `source_pdf_name` = VALUES(`source_pdf_name`),
                `colors_json` = VALUES(`colors_json`), `typography_json` = VALUES(`typography_json`),
                `sections_order_json` = VALUES(`sections_order_json`), `custom_banner_text` = VALUES(`custom_banner_text`),
                `badge_style` = VALUES(`badge_style`), `layout_json` = VALUES(`layout_json`),
                `document_json` = VALUES(`document_json`)");

            foreach ($payload['aiCustomTemplates'] as $act) {
                $actId = $act['id'];
                $insAct->execute([
                    $actId,
                    $act['name'] ?? 'Template',
                    $act['description'] ?? null,
                    $act['sourcePdfUrl'] ?? null,
                    $act['sourcePdfName'] ?? null,
                    json_encode($act['colors'] ?? (object)[], JSON_UNESCAPED_UNICODE),
                    json_encode($act['typography'] ?? (object)[], JSON_UNESCAPED_UNICODE),
                    json_encode($act['sectionsOrder'] ?? [], JSON_UNESCAPED_UNICODE),
                    $act['customBannerText'] ?? null,
                    $act['badgeStyle'] ?? 'rounded',
                    // A handful of enum values and three short headings; the renderer
                    // validates them again, so this only bounds what a client can park here.
                    isset($act['layout']) && is_array($act['layout']) && strlen((string)json_encode($act['layout'])) <= 4000
                        ? json_encode($act['layout'], JSON_UNESCAPED_UNICODE)
                        : null,
                    // The block document. Anything that is not an object, or that
                    // encodes past 100_000 characters, is stored as NULL.
                    (isset($act['document']) && is_array($act['document'])
                        && ($docJson = json_encode($act['document'], JSON_UNESCAPED_UNICODE))
                        && mb_strlen($docJson) <= 100000)
                        ? $docJson
                        : null
                ]);
                $processedActIds[] = $actId;
            }

            $actToDelete = $isDeltaSync ? $deletionsFor('aiCustomTemplates', $existingActIds) : array_diff($existingActIds, $processedActIds);
            if (!empty($actToDelete) && !$ccrm_skip_deletes('general_config', 'aiCustomTemplates')) {
                ccrm_delete_omitted($pdo, 'ai_custom_templates', $actToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.17. Synchronize Employees
        if (isset($payload['employees']) && is_array($payload['employees']) && !$ccrm_skip_writes('employees', 'employees')) {
            // Stored rows, for the field-group merge below. A caller sees only the
            // groups their toggles allow (see ccrm_project_employee_row), so the row
            // they push back is missing the rest. Writing the missing fields with
            // their defaults would wipe the salary, PIN and documents of everyone.
            $storedEmp = [];
            $storedEmpStmt = $pdo->query("SELECT * FROM `employees`");
            while ($sRow = $storedEmpStmt->fetch(PDO::FETCH_ASSOC)) {
                $storedEmp[$sRow['id']] = $sRow;
            }
            $existingEmpIds = array_keys($storedEmp);
            $processedEmpIds = [];
            $empRights = ccrm_employee_group_rights($scope);
            $canLinkEmpUsers = ccrm_can_link_employee_user($scope) && ccrm_column_exists($pdo, 'employees', 'user_id');

            $insEmp = $pdo->prepare("INSERT INTO `employees` (
                `id`, `name`, `first_name`, `last_name`, `kind`, `contractor_type`, `company_id`, `tax_id`, `vat_id`, `position`, `department`, `pin`, `email`, `phone`, `address_street`, `address_city`,
                `address_zip`, `address_country`, `salary_type`, `salary_amount`, `salary_due_day`,
                `vacation_allowances_json`, `time_tracking_provider`, `time_tracking_user_id`,
                `time_tracking_user_name`, `auto_expense`, `expense_category_id`, `files_json`,
                `is_active`, `notes`, `work_country`, `hours_per_day`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
                `name` = VALUES(`name`), `first_name` = VALUES(`first_name`), `last_name` = VALUES(`last_name`),
                `kind` = VALUES(`kind`), `contractor_type` = VALUES(`contractor_type`),
                `company_id` = VALUES(`company_id`), `tax_id` = VALUES(`tax_id`), `vat_id` = VALUES(`vat_id`),
                `position` = VALUES(`position`), `department` = VALUES(`department`),
                `pin` = VALUES(`pin`), `email` = VALUES(`email`), `phone` = VALUES(`phone`),
                `address_street` = VALUES(`address_street`), `address_city` = VALUES(`address_city`),
                `address_zip` = VALUES(`address_zip`), `address_country` = VALUES(`address_country`),
                `salary_type` = VALUES(`salary_type`), `salary_amount` = VALUES(`salary_amount`),
                `salary_due_day` = VALUES(`salary_due_day`), `vacation_allowances_json` = VALUES(`vacation_allowances_json`),
                `time_tracking_provider` = VALUES(`time_tracking_provider`), `time_tracking_user_id` = VALUES(`time_tracking_user_id`),
                `time_tracking_user_name` = VALUES(`time_tracking_user_name`), `auto_expense` = VALUES(`auto_expense`),
                `expense_category_id` = VALUES(`expense_category_id`), `files_json` = VALUES(`files_json`),
                `is_active` = VALUES(`is_active`), `notes` = VALUES(`notes`), `work_country` = VALUES(`work_country`), `hours_per_day` = VALUES(`hours_per_day`)");

            foreach ($payload['employees'] as $emp) {
                if (!is_array($emp) || empty($emp['id'])) {
                    continue;
                }
                $empId = $emp['id'];
                $stored = $storedEmp[$empId] ?? null;
                // A group the caller may not write keeps its stored columns; a brand
                // new row gets the column defaults.
                $keep = function (string $col, $default) use ($stored) {
                    return $stored !== null ? $stored[$col] : $default;
                };
                $personal = $empRights['personal'];
                $pay = $empRights['pay'];
                // Identity fields: a client that does not send one (an older cached app) leaves
                // the stored value alone. `name` is always the composed display name.
                $idField = function (string $key, string $col) use ($emp, $keep) {
                    if (!array_key_exists($key, $emp)) return $keep($col, null);
                    $v = trim((string)$emp[$key]);
                    return $v === '' ? null : $v;
                };
                $kind = array_key_exists('kind', $emp) ? (string)$emp['kind'] : (string)$keep('kind', 'employee');
                if (!in_array($kind, CCRM_EMPLOYEE_KINDS, true)) $kind = 'employee';
                $rawContractorType = array_key_exists('contractorType', $emp)
                    ? (string)$emp['contractorType']
                    : (string)$keep('contractor_type', 'company');
                $contractorType = $kind === 'contractor'
                    ? (in_array($rawContractorType, CCRM_CONTRACTOR_TYPES, true) ? $rawContractorType : 'company')
                    : null;
                // A contractor keeps its contact person's name (or freelancer person's own name); a ledger item has none.
                $firstName = $kind !== 'ledger' ? $idField('firstName', 'first_name') : null;
                $lastName = $kind !== 'ledger' ? $idField('lastName', 'last_name') : null;
                // IČO / DIČ / IČ DPH belong to a business external supplier (sole trader or company) only.
                $hasCompanyIds = $kind === 'contractor' && $contractorType !== 'person';
                $companyId = $hasCompanyIds ? $idField('companyId', 'company_id') : null;
                $taxId = $hasCompanyIds ? $idField('taxId', 'tax_id') : null;
                $vatId = $hasCompanyIds ? $idField('vatId', 'vat_id') : null;
                $displayName = ccrm_compose_employee_name($kind, $firstName, $lastName, (string)($emp['name'] ?? $keep('name', 'Unnamed Employee')), $contractorType);
                $insEmp->execute([
                    $empId,
                    $displayName !== '' ? $displayName : 'Unnamed Employee',
                    $firstName,
                    $lastName,
                    $kind,
                    $contractorType,
                    $companyId,
                    $taxId,
                    $vatId,
                    $idField('position', 'position'),
                    $idField('department', 'department'),
                    $personal ? ($emp['pin'] ?? null) : $keep('pin', null),
                    $emp['email'] ?? null,
                    $personal ? ($emp['phone'] ?? null) : $keep('phone', null),
                    $personal ? ($emp['addressStreet'] ?? null) : $keep('address_street', null),
                    $personal ? ($emp['addressCity'] ?? null) : $keep('address_city', null),
                    $personal ? ($emp['addressZip'] ?? null) : $keep('address_zip', null),
                    $personal ? ($emp['addressCountry'] ?? 'Slovakia') : $keep('address_country', 'Slovakia'),
                    $pay ? ($emp['salaryType'] ?? 'monthly') : $keep('salary_type', 'monthly'),
                    $pay ? (float)($emp['salaryAmount'] ?? 0) : (float)$keep('salary_amount', 0),
                    $pay
                        ? (isset($emp['salaryDueDay']) && $emp['salaryDueDay'] !== null ? (int)$emp['salaryDueDay'] : null)
                        : $keep('salary_due_day', null),
                    $empRights['leave']
                        ? json_encode($emp['vacationAllowances'] ?? (object)[], JSON_UNESCAPED_UNICODE)
                        : $keep('vacation_allowances_json', json_encode((object)[])),
                    $emp['timeTrackingProvider'] ?? 'toggl',
                    $emp['timeTrackingUserId'] ?? null,
                    $emp['timeTrackingUserName'] ?? null,
                    $pay ? (!empty($emp['autoExpense']) ? 1 : 0) : (int)$keep('auto_expense', 0),
                    $pay ? ($emp['expenseCategoryId'] ?? null) : $keep('expense_category_id', null),
                    $empRights['documents']
                        ? json_encode($emp['files'] ?? [], JSON_UNESCAPED_UNICODE)
                        : $keep('files_json', json_encode([])),
                    isset($emp['isActive']) ? ((bool)$emp['isActive'] ? 1 : 0) : 1,
                    $personal ? ($emp['notes'] ?? null) : $keep('notes', null),
                    // Whose public-holiday calendar the person works by (time tracking cost rate). It
                    // follows pay: it changes what a month's salary divides by. A client that does not
                    // send it (an older cached app) leaves the stored value alone.
                    ($pay && array_key_exists('workCountry', $emp))
                        ? (in_array(strtoupper((string)$emp['workCountry']), ['SK', 'HU'], true) ? strtoupper((string)$emp['workCountry']) : null)
                        : $keep('work_country', null),
                    // Contracted hours per day (part-time); follows pay. Only 0 < h <= 24 is kept.
                    ($pay && array_key_exists('hoursPerDay', $emp))
                        ? ((is_numeric($emp['hoursPerDay']) && (float)$emp['hoursPerDay'] > 0 && (float)$emp['hoursPerDay'] <= 24) ? round((float)$emp['hoursPerDay'], 2) : null)
                        : $keep('hours_per_day', null)
                ]);
                $processedEmpIds[] = $empId;

                // A document detached from the record is deleted from disk after the commit.
                if ($empRights['documents'] && $stored !== null) {
                    $oldFiles = json_decode((string)($stored['files_json'] ?? ''), true);
                    $keptKeys = [];
                    foreach ((array)($emp['files'] ?? []) as $nf) {
                        $k = is_array($nf) ? ccrm_employee_file_key($nf) : null;
                        if ($k !== null) {
                            $keptKeys[$k] = true;
                        }
                    }
                    foreach ((array)$oldFiles as $of) {
                        $k = is_array($of) ? ccrm_employee_file_key($of) : null;
                        if ($k !== null && !isset($keptKeys[$k])) {
                            $deferredEmployeeFileKeys[] = $k;
                        }
                    }
                }

                // Link to a login (§3.1). Only Admin, or employees = edit together with
                // pm_managers = edit, may set or clear it; for anyone else the field is
                // ignored. One login maps to at most one employee, and the link is never
                // derived from an e-mail address.
                if ($canLinkEmpUsers && array_key_exists('userId', $emp)) {
                    $wantUserId = ($emp['userId'] === null || $emp['userId'] === '') ? null : (string)$emp['userId'];
                    $haveUserId = $stored !== null && $stored['user_id'] !== null ? (string)$stored['user_id'] : null;
                    if ($wantUserId !== $haveUserId) {
                        $linkOk = true;
                        if ($wantUserId !== null) {
                            $uChk = $pdo->prepare("SELECT 1 FROM `users` WHERE `id` = ? LIMIT 1");
                            $uChk->execute([$wantUserId]);
                            $dupChk = $pdo->prepare("SELECT 1 FROM `employees` WHERE `user_id` = ? AND `id` <> ? LIMIT 1");
                            $dupChk->execute([$wantUserId, $empId]);
                            $linkOk = $uChk->fetchColumn() !== false && $dupChk->fetchColumn() === false;
                        }
                        if ($linkOk) {
                            $pdo->prepare("UPDATE `employees` SET `user_id` = ? WHERE `id` = ?")->execute([$wantUserId, $empId]);
                            ccrm_audit_log($pdo, $sessionUser, 'employee.user_link', $empId . ' -> ' . ($wantUserId ?? 'none'));
                        } else {
                            $ccrm_note_out_of_scope('employees:userId');
                        }
                    }
                }
            }

            $empToDelete = $isDeltaSync ? $deletionsFor('employees', $existingEmpIds) : array_diff($existingEmpIds, $processedEmpIds);
            if (!empty($empToDelete) && !$ccrm_skip_deletes('employees', 'employees')) {
                ccrm_delete_omitted($pdo, 'employees', $empToDelete, null, [], false, $isDeltaSync);
                foreach ($empToDelete as $delEmpId) {
                    foreach ((array)json_decode((string)($storedEmp[$delEmpId]['files_json'] ?? ''), true) as $df) {
                        $k = is_array($df) ? ccrm_employee_file_key($df) : null;
                        if ($k !== null) {
                            $deferredEmployeeFileKeys[] = $k;
                        }
                    }
                }
            }
        }

        // 4.18. Synchronize Employee Salaries & Auto-Expense Linkage
        if (isset($payload['employeeSalaries']) && is_array($payload['employeeSalaries']) && !$ccrm_skip_writes('employees', 'employeeSalaries') && !$ccrm_skip_unless('employees.salaries', 'employeeSalaries')) {
            // Stored status and close stamp per id: `closed_at` is server-owned (stamped when the month
            // first becomes paid, cleared only by an admin reopen), so the payload never sets it.
            $storedSalById = [];
            $stmt = $pdo->query("SELECT `id`, `status`, `closed_at`, `closed_by` FROM `employee_salaries`");
            while ($sRow = $stmt->fetch(PDO::FETCH_ASSOC)) {
                $storedSalById[$sRow['id']] = $sRow;
            }
            $existingSalIds = array_keys($storedSalById);
            $processedSalIds = [];
            // Another record already holding this employee's month (unique key uk_emp_period)
            $findSalClash = $pdo->prepare("SELECT * FROM `employee_salaries` WHERE `employee_id` = ? AND `period_key` = ? AND `id` <> ?");

            // Load employee lookup for auto-expense checks
            $empLookup = [];
            $empQuery = $pdo->query("SELECT `id`, `name`, `auto_expense`, `expense_category_id`, `salary_due_day` FROM `employees`");
            while ($eRow = $empQuery->fetch(PDO::FETCH_ASSOC)) {
                $empLookup[$eRow['id']] = $eRow;
            }

            // Load employee settings for defaults
            $empSettingsRaw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'EMPLOYEE_SETTINGS'")->fetchColumn();
            $empSettings = $empSettingsRaw ? json_decode($empSettingsRaw, true) : [];
            $defaultAutoExpense = (bool)($empSettings['defaultAutoExpense'] ?? false);
            $defaultExpenseCatId = $empSettings['defaultExpenseCategoryId'] ?? 'fc-exp-payroll';
            $defaultDueDay = (int)($empSettings['defaultSalaryDueDay'] ?? 15);

            $insSal = $pdo->prepare("INSERT INTO `employee_salaries` (
                `id`, `employee_id`, `period_type`, `period_key`, `year`, `period_number`,
                `items_json`, `total_salary`, `total_paid`, `labor_cost`, `net_pay`, `status`, `due_date`, `payment_date`,
                `payment_method`, `financial_record_id`, `note`, `closed_at`, `closed_by`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
                `closed_at` = VALUES(`closed_at`),
                `closed_by` = VALUES(`closed_by`),
                `employee_id` = VALUES(`employee_id`),
                `period_type` = VALUES(`period_type`),
                `period_key` = VALUES(`period_key`),
                `year` = VALUES(`year`),
                `period_number` = VALUES(`period_number`),
                `items_json` = VALUES(`items_json`),
                `total_salary` = VALUES(`total_salary`),
                `total_paid` = VALUES(`total_paid`),
                `labor_cost` = VALUES(`labor_cost`),
                `net_pay` = VALUES(`net_pay`),
                `status` = VALUES(`status`),
                `due_date` = VALUES(`due_date`),
                `payment_date` = VALUES(`payment_date`),
                `payment_method` = VALUES(`payment_method`),
                `financial_record_id` = VALUES(`financial_record_id`),
                `note` = VALUES(`note`)");

            // Prepared statement for financial_records upsert. The payroll month is the source of
            // truth for amounts, status and dates; title, description and category are set when the
            // expense is created only, so re-saving an old month does not move it to today's
            // category or employee name, nor revert a category chosen in Finance.
            $upsertFr = $pdo->prepare("INSERT INTO `financial_records` (
                `id`, `type`, `subtype`, `title`, `description`, `category_id`,
                `amount_planned`, `amount_real`, `currency`, `status`, `issue_date`,
                `due_date`, `paid_date`, `payment_method`, `created_by`
            ) VALUES (?, 'expense', 'salary', ?, ?, ?, ?, ?, 'EUR', ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
                `amount_planned` = VALUES(`amount_planned`),
                `amount_real` = VALUES(`amount_real`),
                `status` = VALUES(`status`),
                `due_date` = VALUES(`due_date`),
                `paid_date` = VALUES(`paid_date`),
                `payment_method` = VALUES(`payment_method`),
                `issue_date` = VALUES(`issue_date`)");

            foreach ($payload['employeeSalaries'] as $sal) {
                $salId = $sal['id'];
                $empId = $sal['employeeId'];
                $empInfo = $empLookup[$empId] ?? null;

                // The month's identity is year + month. A key without its year (`M05`, written by an
                // older client) is rebuilt from the record, or May of two years would collide.
                $salPeriodKey = ccrm_salary_period_key($sal);

                // A different id already holds this employee's month: the unique key would make this
                // upsert overwrite that row in place. Keep one (more paid out, then newer edit); the
                // other is logged in full to the audit log.
                $findSalClash->execute([$empId, $salPeriodKey, $salId]);
                $salClash = $findSalClash->fetch(PDO::FETCH_ASSOC);
                if ($salClash) {
                    if (ccrm_salary_keep_first($salClash, $sal)) {
                        ccrm_payroll_audit($pdo, $sessionUser, 'salary.duplicate_rejected',
                            "Payroll month {$salPeriodKey} of employee {$empId} already stored as {$salClash['id']}; dropped incoming {$salId}: "
                            . json_encode($sal, JSON_UNESCAPED_UNICODE));
                        $processedSalIds[] = $salId;
                        continue;
                    }
                    ccrm_salary_retire_duplicate($pdo, $salClash, (string)$salId, $sessionUser);
                }

                $totalSalary = (float)($sal['totalSalary'] ?? 0);
                $totalPaid = (float)($sal['totalPaid'] ?? 0);
                $salLaborCost = isset($sal['laborCost']) && is_numeric($sal['laborCost']) ? (float)$sal['laborCost'] : null;
                // What the month costs the company: Cena práce once the payslip is in, otherwise the
                // gross. Vyplatené is measured against it, and it is the amount the expense books.
                $salDue = ccrm_salary_due(['laborCost' => $salLaborCost, 'totalSalary' => $totalSalary]);
                $salStatus = ccrm_salary_status($salDue, $totalPaid);

                // Closing the month is an event, recorded once: the first time it becomes paid in full.
                // A later edit that makes it partially paid again (Cena práce typed in above the gross)
                // does not reopen it; only an admin's explicit reopen does.
                $storedSal = $storedSalById[$salId] ?? null;
                $salClosedAt = $storedSal['closed_at'] ?? null;
                $salClosedBy = $storedSal['closed_by'] ?? null;
                $salReopened = false;
                // The request names the stamp it reopens, so a stale copy cannot undo a newer close
                if ($salClosedAt !== null && isset($sal['reopenClosedAt']) && (string)$sal['reopenClosedAt'] === (string)$salClosedAt) {
                    if (ccrm_is_admin($sessionUser)) {
                        ccrm_payroll_audit($pdo, $sessionUser, 'salary.reopen',
                            "Reopened payroll month {$salPeriodKey} of employee {$empId} ({$salId}), closed {$salClosedAt}");
                        $salClosedAt = null;
                        $salClosedBy = null;
                        $salReopened = true;
                    }
                }
                if ($salClosedAt === null && !$salReopened && $salStatus === 'paid' && ($storedSal['status'] ?? null) !== 'paid') {
                    $salClosedAt = date('Y-m-d H:i:s');
                    $salClosedBy = $sessionEmail;
                }

                // Compute due date if not provided
                $dueDate = !empty($sal['dueDate']) ? $sal['dueDate'] : null;
                if (!$dueDate) {
                    $dueDay = (int)($empInfo['salary_due_day'] ?? $defaultDueDay);
                    if ($dueDay < 1 || $dueDay > 31) $dueDay = 15;
                    $yearNum = (int)($sal['year'] ?? date('Y'));
                    $periodNum = (int)($sal['periodNumber'] ?? date('n'));
                    $nextMonthTimestamp = mktime(0, 0, 0, $periodNum + 1, min($dueDay, 28), $yearNum);
                    $dueDate = date('Y-m-d', $nextMonthTimestamp);
                }

                $finRecordId = $sal['financialRecordId'] ?? null;

                // Auto-Expense linkage
                $empAutoExp = isset($empInfo['auto_expense']) ? ((int)$empInfo['auto_expense'] === 1) : $defaultAutoExpense;
                if ($empAutoExp && ($salDue > 0 || $totalPaid > 0)) {
                    $targetCatId = !empty($empInfo['expense_category_id']) ? $empInfo['expense_category_id'] : $defaultExpenseCatId;
                    $empDisplayName = $empInfo['name'] ?? ('Employee ' . $empId);
                    $frTitle = "Salary: {$empDisplayName} ({$salPeriodKey})";
                    $frStatus = ($totalPaid >= $salDue && $salDue > 0) ? 'paid' : ($totalPaid > 0 ? 'partially_paid' : 'planned');
                    $paidDate = ($totalPaid > 0) ? (!empty($sal['paymentDate']) ? $sal['paymentDate'] : date('Y-m-d')) : null;
                    $issueDate = sprintf('%04d-%02d-01', (int)($sal['year'] ?? date('Y')), (int)($sal['periodNumber'] ?? date('n')));

                    if (!$finRecordId) {
                        $finRecordId = 'fr-sal-' . $salId;
                    }

                    $upsertFr->execute([
                        $finRecordId,
                        $frTitle,
                        "Monthly payroll salary payout for {$empDisplayName}",
                        $targetCatId,
                        $salDue,
                        $totalPaid,
                        $frStatus,
                        $issueDate,
                        $dueDate,
                        $paidDate,
                        $sal['paymentMethod'] ?? 'bank_transfer',
                        $sessionEmail
                    ]);
                }

                $insSal->execute([
                    $salId,
                    $empId,
                    $sal['periodType'] ?? 'monthly',
                    $salPeriodKey,
                    (int)$sal['year'],
                    (int)$sal['periodNumber'],
                    json_encode($sal['items'] ?? [], JSON_UNESCAPED_UNICODE),
                    $totalSalary,
                    $totalPaid,
                    $salLaborCost,
                    isset($sal['netPay']) && is_numeric($sal['netPay']) ? (float)$sal['netPay'] : null,
                    $salStatus,
                    $dueDate,
                    !empty($sal['paymentDate']) ? $sal['paymentDate'] : null,
                    $sal['paymentMethod'] ?? 'bank_transfer',
                    $finRecordId,
                    $sal['note'] ?? null,
                    $salClosedAt,
                    $salClosedBy
                ]);
                $processedSalIds[] = $salId;
            }

            $salToDelete = $isDeltaSync ? $deletionsFor('employeeSalaries', $existingSalIds) : array_diff($existingSalIds, $processedSalIds);
            if (!empty($salToDelete) && !$ccrm_skip_deletes('employees', 'employeeSalaries')) {
                ccrm_delete_omitted($pdo, 'employee_salaries', $salToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.19. Synchronize Employee Vacations
        if (isset($payload['employeeVacations']) && is_array($payload['employeeVacations']) && !$ccrm_skip_writes('employees', 'employeeVacations') && !$ccrm_skip_unless('employees.vacations', 'employeeVacations')) {
            $storedVac = [];
            $stmt = $pdo->query("SELECT `id`, `status`, `approved_by` FROM `employee_vacations`");
            while ($vRow = $stmt->fetch(PDO::FETCH_ASSOC)) {
                $storedVac[$vRow['id']] = $vRow;
            }
            $existingVacIds = array_keys($storedVac);
            $processedVacIds = [];

            $insVac = $pdo->prepare("INSERT INTO `employee_vacations` (
                `id`, `employee_id`, `vacation_type_id`, `start_date`, `end_date`,
                `days_count`, `status`, `note`, `approved_by`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
                `employee_id` = VALUES(`employee_id`),
                `vacation_type_id` = VALUES(`vacation_type_id`),
                `start_date` = VALUES(`start_date`),
                `end_date` = VALUES(`end_date`),
                `days_count` = VALUES(`days_count`),
                `status` = VALUES(`status`),
                `note` = VALUES(`note`),
                `approved_by` = VALUES(`approved_by`)");

            foreach ($payload['employeeVacations'] as $vac) {
                $vacId = $vac['id'];
                $vacStatus = $vac['status'] ?? 'approved';
                // Who approved is the server's call, never the client's: it is the
                // session user at the moment the status BECOMES approved or rejected,
                // and the stored value while it stays that way. Leave that was approved
                // and is now taken keeps its approver: taking it does not undo who
                // approved it. Any other status has nobody who decided it.
                $prevVac = $storedVac[$vacId] ?? null;
                if (in_array($vacStatus, ['approved', 'rejected'], true)) {
                    $vacApprovedBy = ($prevVac !== null && $prevVac['status'] === $vacStatus && ($prevVac['approved_by'] ?? '') !== '')
                        ? $prevVac['approved_by']
                        : $sessionEmail;
                } elseif ($vacStatus === 'taken' && $prevVac !== null && in_array($prevVac['status'], ['approved', 'taken'], true) && ($prevVac['approved_by'] ?? '') !== '') {
                    $vacApprovedBy = $prevVac['approved_by'];
                } else {
                    $vacApprovedBy = null;
                }
                $insVac->execute([
                    $vacId,
                    $vac['employeeId'],
                    $vac['vacationTypeId'] ?? 'annual',
                    $vac['startDate'],
                    $vac['endDate'],
                    (float)($vac['daysCount'] ?? 1.0),
                    $vacStatus,
                    $vac['note'] ?? null,
                    $vacApprovedBy
                ]);
                $processedVacIds[] = $vacId;
            }

            $vacToDelete = $isDeltaSync ? $deletionsFor('employeeVacations', $existingVacIds) : array_diff($existingVacIds, $processedVacIds);
            if (!empty($vacToDelete) && !$ccrm_skip_deletes('employees', 'employeeVacations')) {
                ccrm_delete_omitted($pdo, 'employee_vacations', $vacToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 4.20. Synchronize Employee Settings
        //
        // The client sends this blob on every push. A role that can see People but
        // cannot edit general_config is handed a projection (salary and leave
        // types, no API tokens) and echoes it back. Recording that echo as
        // permissionSkipped makes the app warn "some changes were not saved" on
        // any save — a theme change, a login — even though nothing was edited.
        // Only an incoming value that differs from the projection this caller was
        // shown is a refused write.
        if (isset($payload['employeeSettings']) && is_array($payload['employeeSettings'])) {
            $canWriteEmployeeSettings = $isAdmin || ccrm_perm_can_edit($perms, 'general_config');
            if (!$canWriteEmployeeSettings) {
                $storedEmpSettingsRaw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'EMPLOYEE_SETTINGS'")->fetchColumn();
                $storedEmpSettings = ($storedEmpSettingsRaw !== false && $storedEmpSettingsRaw !== null && $storedEmpSettingsRaw !== '')
                    ? json_decode($storedEmpSettingsRaw, true) : null;
                $visibleEmpSettings = ccrm_project_employee_settings(is_array($storedEmpSettings) ? $storedEmpSettings : null, $scope);
                if (!ccrm_json_same($payload['employeeSettings'], $visibleEmpSettings ?? [])) {
                    $ccrm_note_out_of_scope('employeeSettings');
                }
            } else {
            // The GET masks the Toggl / Clockify credentials, so what comes back is
            // the mask: keep the stored secret (the integrations pattern above).
            $incomingEmpSettings = $payload['employeeSettings'];
            $storedEmpSettingsRaw = $pdo->query("SELECT `value` FROM `system_settings` WHERE `key` = 'EMPLOYEE_SETTINGS'")->fetchColumn();
            $storedEmpSettings = ($storedEmpSettingsRaw !== false && $storedEmpSettingsRaw !== null) ? json_decode($storedEmpSettingsRaw, true) : [];
            $storedTimeTracking = (is_array($storedEmpSettings) && isset($storedEmpSettings['timeTracking']) && is_array($storedEmpSettings['timeTracking']))
                ? $storedEmpSettings['timeTracking'] : [];
            if (isset($incomingEmpSettings['timeTracking']) && is_array($incomingEmpSettings['timeTracking'])) {
                $incomingEmpSettings['timeTracking'] = ccrm_merge_secrets(
                    $incomingEmpSettings['timeTracking'],
                    $storedTimeTracking,
                    ccrm_employee_settings_secret_keys()
                );
            } elseif ($storedTimeTracking) {
                $incomingEmpSettings['timeTracking'] = $storedTimeTracking;
            }
            $empSettingsVal = json_encode($incomingEmpSettings, JSON_UNESCAPED_UNICODE);
            $insSet = $pdo->prepare("INSERT INTO `system_settings` (`key`, `value`) VALUES ('EMPLOYEE_SETTINGS', ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)");
            $insSet->execute([$empSettingsVal]);
            }
        }

        // 4.21. Synchronize Orders & Order Items
        if (isset($payload['orders']) && is_array($payload['orders']) && !$ccrm_skip_writes('orders', 'orders')) {
            $stmt = $pdo->query("SELECT `id` FROM `orders`");
            $existingOrderIds = $stmt->fetchAll(PDO::FETCH_COLUMN);
            $processedOrderIds = [];

            $insOrder = $pdo->prepare("
                INSERT INTO `orders` (
                    `id`, `order_number`, `type`, `status`, `customer_type`, `client_id`, `supplier_id`, `project_id`,
                    `guest_name`, `guest_email`, `guest_phone`, `guest_company`, `guest_ico`, `guest_dic`, `guest_ic_dph`,
                    `delivery_recipient`, `delivery_street`, `delivery_city`, `delivery_zip`, `delivery_country`, `delivery_phone`, `delivery_notes`,
                    `shipping_method`, `shipping_pickup_point_id`, `shipping_tracking_number`,
                    `billing_name`, `billing_street`, `billing_city`, `billing_zip`, `billing_country`, `billing_ico`, `billing_dic`, `billing_ic_dph`,
                    `payment_method`, `payment_status`, `paid_at`, `payment_reference`,
                    `currency`, `items_net_amount`, `services_net_amount`, `total_net_amount`, `total_tax_amount`, `total_gross_amount`,
                    `order_date`, `requested_delivery_date`, `confirmed_delivery_date`, `warehouse_id`, `notes`, `customer_note`, `created_by`
                ) VALUES (
                    ?, ?, ?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, ?, ?, ?,
                    ?, ?, ?,
                    ?, ?, ?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?,
                    ?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, ?, ?, ?
                )
                ON DUPLICATE KEY UPDATE
                    `order_number` = VALUES(`order_number`),
                    `type` = VALUES(`type`),
                    `status` = VALUES(`status`),
                    `customer_type` = VALUES(`customer_type`),
                    `client_id` = VALUES(`client_id`),
                    `supplier_id` = VALUES(`supplier_id`),
                    `project_id` = VALUES(`project_id`),
                    `guest_name` = VALUES(`guest_name`),
                    `guest_email` = VALUES(`guest_email`),
                    `guest_phone` = VALUES(`guest_phone`),
                    `guest_company` = VALUES(`guest_company`),
                    `guest_ico` = VALUES(`guest_ico`),
                    `guest_dic` = VALUES(`guest_dic`),
                    `guest_ic_dph` = VALUES(`guest_ic_dph`),
                    `delivery_recipient` = VALUES(`delivery_recipient`),
                    `delivery_street` = VALUES(`delivery_street`),
                    `delivery_city` = VALUES(`delivery_city`),
                    `delivery_zip` = VALUES(`delivery_zip`),
                    `delivery_country` = VALUES(`delivery_country`),
                    `delivery_phone` = VALUES(`delivery_phone`),
                    `delivery_notes` = VALUES(`delivery_notes`),
                    `shipping_method` = VALUES(`shipping_method`),
                    `shipping_pickup_point_id` = VALUES(`shipping_pickup_point_id`),
                    `shipping_tracking_number` = VALUES(`shipping_tracking_number`),
                    `billing_name` = VALUES(`billing_name`),
                    `billing_street` = VALUES(`billing_street`),
                    `billing_city` = VALUES(`billing_city`),
                    `billing_zip` = VALUES(`billing_zip`),
                    `billing_country` = VALUES(`billing_country`),
                    `billing_ico` = VALUES(`billing_ico`),
                    `billing_dic` = VALUES(`billing_dic`),
                    `billing_ic_dph` = VALUES(`billing_ic_dph`),
                    `payment_method` = VALUES(`payment_method`),
                    `payment_status` = VALUES(`payment_status`),
                    `paid_at` = VALUES(`paid_at`),
                    `payment_reference` = VALUES(`payment_reference`),
                    `currency` = VALUES(`currency`),
                    `items_net_amount` = VALUES(`items_net_amount`),
                    `services_net_amount` = VALUES(`services_net_amount`),
                    `total_net_amount` = VALUES(`total_net_amount`),
                    `total_tax_amount` = VALUES(`total_tax_amount`),
                    `total_gross_amount` = VALUES(`total_gross_amount`),
                    `order_date` = VALUES(`order_date`),
                    `requested_delivery_date` = VALUES(`requested_delivery_date`),
                    `confirmed_delivery_date` = VALUES(`confirmed_delivery_date`),
                    `warehouse_id` = VALUES(`warehouse_id`),
                    `notes` = VALUES(`notes`),
                    `customer_note` = VALUES(`customer_note`)
            ");

            $delItems = $pdo->prepare("DELETE FROM `order_items` WHERE `order_id` = ?");
            $insItem = $pdo->prepare("
                INSERT INTO `order_items` (
                    `id`, `order_id`, `item_type`, `item_id`, `sku`, `ean`, `name`, `variant_title`,
                    `quantity`, `unit`, `unit_price`, `discount_percent`, `tax_rate`,
                    `total_net_amount`, `total_gross_amount`, `fulfilled_quantity`, `service_code`, `notes`, `sort_order`
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ");

            foreach ($payload['orders'] as $ord) {
                $orderId = $ord['id'];
                $guest = $ord['guest'] ?? [];
                $delivery = $ord['delivery'] ?? [];
                $billing = $ord['billing'] ?? [];
                $insOrder->execute([
                    $orderId,
                    $ord['orderNumber'] ?? ('OBJ-' . date('Ymd') . '-' . substr(bin2hex(random_bytes(3)), 0, 4)),
                    $ord['type'] ?? 'sales',
                    $ord['status'] ?? 'new',
                    $ord['customerType'] ?? 'client',
                    $ord['clientId'] ?? null,
                    $ord['supplierId'] ?? null,
                    $ord['projectId'] ?? null,
                    $guest['name'] ?? null,
                    $guest['email'] ?? null,
                    $guest['phone'] ?? null,
                    $guest['company'] ?? null,
                    $guest['ico'] ?? null,
                    $guest['dic'] ?? null,
                    $guest['icDph'] ?? null,
                    $delivery['recipient'] ?? null,
                    $delivery['street'] ?? null,
                    $delivery['city'] ?? null,
                    $delivery['zip'] ?? null,
                    $delivery['country'] ?? 'SK',
                    $delivery['phone'] ?? null,
                    $delivery['notes'] ?? null,
                    $ord['shippingMethod'] ?? null,
                    $ord['shippingPickupPointId'] ?? null,
                    $ord['shippingTrackingNumber'] ?? null,
                    $billing['name'] ?? null,
                    $billing['street'] ?? null,
                    $billing['city'] ?? null,
                    $billing['zip'] ?? null,
                    $billing['country'] ?? 'SK',
                    $billing['ico'] ?? null,
                    $billing['dic'] ?? null,
                    $billing['icDph'] ?? null,
                    $ord['paymentMethod'] ?? null,
                    $ord['paymentStatus'] ?? 'unpaid',
                    $ord['paidAt'] ?? null,
                    $ord['paymentReference'] ?? null,
                    $ord['currency'] ?? 'EUR',
                    (float)($ord['itemsNetAmount'] ?? 0.0),
                    (float)($ord['servicesNetAmount'] ?? 0.0),
                    (float)($ord['totalNetAmount'] ?? 0.0),
                    (float)($ord['totalTaxAmount'] ?? 0.0),
                    (float)($ord['totalGrossAmount'] ?? 0.0),
                    $ord['orderDate'] ?? date('Y-m-d'),
                    $ord['requestedDeliveryDate'] ?? null,
                    $ord['confirmedDeliveryDate'] ?? null,
                    $ord['warehouseId'] ?? null,
                    $ord['notes'] ?? null,
                    $ord['customerNote'] ?? null,
                    $ord['createdBy'] ?? $sessionEmail
                ]);
                $processedOrderIds[] = $orderId;

                if (isset($ord['items']) && is_array($ord['items'])) {
                    $delItems->execute([$orderId]);
                    $sortOrder = 0;
                    foreach ($ord['items'] as $item) {
                        $itemId = $item['id'] ?? ('item_' . bin2hex(random_bytes(10)));
                        $insItem->execute([
                            $itemId,
                            $orderId,
                            $item['itemType'] ?? 'product',
                            $item['itemId'] ?? null,
                            $item['sku'] ?? null,
                            $item['ean'] ?? null,
                            $item['name'] ?? '',
                            $item['variantTitle'] ?? null,
                            (float)($item['quantity'] ?? 1.0),
                            $item['unit'] ?? 'ks',
                            (float)($item['unitPrice'] ?? 0.0),
                            (float)($item['discountPercent'] ?? 0.0),
                            (float)($item['taxRate'] ?? 20.0),
                            (float)($item['totalNetAmount'] ?? 0.0),
                            (float)($item['totalGrossAmount'] ?? 0.0),
                            (float)($item['fulfilledQuantity'] ?? 0.0),
                            $item['serviceCode'] ?? null,
                            $item['notes'] ?? null,
                            $sortOrder++
                        ]);
                    }
                }
            }

            $ordersToDelete = $isDeltaSync ? $deletionsFor('orders', $existingOrderIds) : array_diff($existingOrderIds, $processedOrderIds);
            if (!empty($ordersToDelete) && !$ccrm_skip_deletes('orders', 'orders')) {
                ccrm_delete_omitted($pdo, 'orders', $ordersToDelete, null, [], false, $isDeltaSync);
            }
        }

        // 19. Support Contracts
        if (isset($payload['supportContracts']) && is_array($payload['supportContracts']) && !$ccrm_skip_writes('tickets', 'supportContracts')) {
            try {
                if ($pdo->query("SHOW TABLES LIKE 'support_contracts'")->rowCount() > 0) {
                    $existingContractIds = $pdo->query("SELECT `id` FROM `support_contracts`")->fetchAll(PDO::FETCH_COLUMN) ?: [];
                    $processedContractIds = [];

                    $upsertContract = $pdo->prepare("
                        INSERT INTO `support_contracts` (
                            `id`, `client_id`, `project_id`, `tier`, `monthly_hours`, `hourly_rate`,
                            `sla_response_critical_hours`, `sla_response_high_hours`, `sla_response_normal_hours`, `sla_response_low_hours`,
                            `sla_resolve_critical_hours`, `sla_resolve_high_hours`, `sla_resolve_normal_hours`, `sla_resolve_low_hours`,
                            `valid_from`, `valid_until`, `notes`
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON DUPLICATE KEY UPDATE
                            `client_id` = VALUES(`client_id`),
                            `project_id` = VALUES(`project_id`),
                            `tier` = VALUES(`tier`),
                            `monthly_hours` = VALUES(`monthly_hours`),
                            `hourly_rate` = VALUES(`hourly_rate`),
                            `sla_response_critical_hours` = VALUES(`sla_response_critical_hours`),
                            `sla_response_high_hours` = VALUES(`sla_response_high_hours`),
                            `sla_response_normal_hours` = VALUES(`sla_response_normal_hours`),
                            `sla_response_low_hours` = VALUES(`sla_response_low_hours`),
                            `sla_resolve_critical_hours` = VALUES(`sla_resolve_critical_hours`),
                            `sla_resolve_high_hours` = VALUES(`sla_resolve_high_hours`),
                            `sla_resolve_normal_hours` = VALUES(`sla_resolve_normal_hours`),
                            `sla_resolve_low_hours` = VALUES(`sla_resolve_low_hours`),
                            `valid_from` = VALUES(`valid_from`),
                            `valid_until` = VALUES(`valid_until`),
                            `notes` = VALUES(`notes`),
                            `updated_at` = NOW()
                    ");

                    foreach ($payload['supportContracts'] as $sc) {
                        $scId = (string)($sc['id'] ?? '');
                        if ($scId === '') continue;
                        $rawTier = strtolower((string)($sc['tier'] ?? 'basic'));
                        if ($rawTier === 'standard') $rawTier = 'basic';
                        elseif ($rawTier === 'premium') $rawTier = 'pro';
                        elseif (!in_array($rawTier, ['basic', 'pro', 'enterprise', 'project_only'], true)) $rawTier = 'basic';

                        $clientId = !empty($sc['clientId']) ? (string)$sc['clientId'] : (!empty($sc['leadId']) ? (string)$sc['leadId'] : null);
                        // The Tickets view used to send `overageRate` / `monthlyHoursIncluded` only,
                        // which this block did not read: the contract came back with 10 h and rate 0.
                        // Accept every spelling the client types carry.
                        $hourlyRate = 0.0;
                        foreach (['hourlyRate', 'hourlyOverageRate', 'overageRate'] as $rateKey) {
                            if (isset($sc[$rateKey]) && $sc[$rateKey] !== '' && $sc[$rateKey] !== null) { $hourlyRate = (float)$sc[$rateKey]; break; }
                        }
                        $monthlyHours = 10.0;
                        foreach (['monthlyHours', 'monthlyHoursIncluded'] as $hoursKey) {
                            if (isset($sc[$hoursKey]) && $sc[$hoursKey] !== '' && $sc[$hoursKey] !== null) { $monthlyHours = (float)$sc[$hoursKey]; break; }
                        }
                        $validFrom = !empty($sc['validFrom']) ? substr((string)$sc['validFrom'], 0, 10) : (!empty($sc['periodStart']) ? substr((string)$sc['periodStart'], 0, 10) : null);
                        $validUntil = !empty($sc['validUntil']) ? substr((string)$sc['validUntil'], 0, 10) : (!empty($sc['periodEnd']) ? substr((string)$sc['periodEnd'], 0, 10) : null);
                        $notes = isset($sc['notes']) && $sc['notes'] !== '' ? (string)$sc['notes'] : (isset($sc['name']) ? (string)$sc['name'] : null);

                        $upsertContract->execute([
                            $scId,
                            $clientId,
                            !empty($sc['projectId']) ? (string)$sc['projectId'] : null,
                            $rawTier,
                            $monthlyHours,
                            $hourlyRate,
                            (float)($sc['slaResponseCriticalHours'] ?? 1),
                            (float)($sc['slaResponseHighHours'] ?? 4),
                            (float)($sc['slaResponseNormalHours'] ?? 8),
                            (float)($sc['slaResponseLowHours'] ?? 24),
                            (float)($sc['slaResolveCriticalHours'] ?? 4),
                            (float)($sc['slaResolveHighHours'] ?? 16),
                            (float)($sc['slaResolveNormalHours'] ?? 40),
                            (float)($sc['slaResolveLowHours'] ?? 120),
                            $validFrom,
                            $validUntil,
                            $notes,
                        ]);
                        $processedContractIds[] = $scId;
                    }

                    $contractsToDelete = $isDeltaSync ? $deletionsFor('supportContracts', $existingContractIds) : array_diff($existingContractIds, $processedContractIds);
                    if (!empty($contractsToDelete) && !$ccrm_skip_deletes('tickets', 'supportContracts')) {
                        ccrm_delete_omitted($pdo, 'support_contracts', $contractsToDelete, null, [], false, $isDeltaSync);
                    }
                }
            } catch (\Throwable $e) {
                error_log('[ccrm sync] support_contracts sync error: ' . $e->getMessage());
            }
        }

        // 20. Tickets (with nested messages, taskLinks, timeEntries)
        if (isset($payload['tickets']) && is_array($payload['tickets']) && !$ccrm_skip_writes('tickets', 'tickets')) {
            try {
                if ($pdo->query("SHOW TABLES LIKE 'tickets'")->rowCount() > 0) {
                    $existingTicketWorkers = [];
                    $existingTicketStatuses = [];
                    $tckWStmt = $pdo->query("SELECT `id`, `agency_worker_id`, `status` FROM `tickets`");
                    while ($tw = $tckWStmt->fetch(PDO::FETCH_ASSOC)) {
                        $existingTicketWorkers[(string)$tw['id']] = !empty($tw['agency_worker_id']) ? (string)$tw['agency_worker_id'] : null;
                        $existingTicketStatuses[(string)$tw['id']] = (string)($tw['status'] ?? 'new');
                    }
                    require_once __DIR__ . '/api/project_breakdown_migrations.php';
                    $terminalTicketKeys = ccrm_ticket_terminal_keys($pdo);
                    $existingTicketIds = array_keys($existingTicketWorkers);
                    $visibleTckIds = (!empty($scope['isAdmin']) || ccrm_can($scope, 'tickets.view_all')) ? null : ccrm_visible_ticket_ids($pdo, $scope, $existingTicketIds);
                    $processedTicketIds = [];

                    // SLA due dates are set once at creation. COALESCE keeps them when a push
                    // lacks them (an older tab, a key spelling it does not know) instead of
                    // erasing the commitment.
                    $upsertTicket = $pdo->prepare("
                        INSERT INTO `tickets` (
                            `id`, `ticket_number`, `title`, `description`, `status`, `priority`, `type`, `source`,
                            `project_id`, `client_id`, `agency_worker_id`, `reporter_name`, `reporter_email`, `reporter_phone`,
                            `assignee_id`, `assignee_name`, `watchers_json`, `tags_json`,
                            `metadata_json`, `attachments_json`, `email_message_id`,
                            `first_response_due_at`, `first_responded_at`, `resolve_due_at`, `sla_paused_at`, `sla_paused_seconds`,
                            `resolved_at`, `closed_at`, `satisfaction_score`, `satisfaction_comment`, `archived`,
                            `created_at`, `updated_at`
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON DUPLICATE KEY UPDATE
                            `ticket_number` = VALUES(`ticket_number`),
                            `title` = VALUES(`title`),
                            `description` = VALUES(`description`),
                            `status` = VALUES(`status`),
                            `priority` = VALUES(`priority`),
                            `type` = VALUES(`type`),
                            `source` = VALUES(`source`),
                            `project_id` = VALUES(`project_id`),
                            `client_id` = VALUES(`client_id`),
                            `agency_worker_id` = VALUES(`agency_worker_id`),
                            `reporter_name` = VALUES(`reporter_name`),
                            `reporter_email` = VALUES(`reporter_email`),
                            `reporter_phone` = VALUES(`reporter_phone`),
                            `assignee_id` = VALUES(`assignee_id`),
                            `assignee_name` = VALUES(`assignee_name`),
                            `watchers_json` = VALUES(`watchers_json`),
                            `tags_json` = VALUES(`tags_json`),
                            `metadata_json` = VALUES(`metadata_json`),
                            `attachments_json` = VALUES(`attachments_json`),
                            `email_message_id` = COALESCE(`tickets`.`email_message_id`, VALUES(`email_message_id`)),
                            `first_response_due_at` = COALESCE(VALUES(`first_response_due_at`), `tickets`.`first_response_due_at`),
                            `first_responded_at` = VALUES(`first_responded_at`),
                            `resolve_due_at` = COALESCE(VALUES(`resolve_due_at`), `tickets`.`resolve_due_at`),
                            `sla_paused_at` = VALUES(`sla_paused_at`),
                            `sla_paused_seconds` = VALUES(`sla_paused_seconds`),
                            `resolved_at` = VALUES(`resolved_at`),
                            `closed_at` = VALUES(`closed_at`),
                            `satisfaction_score` = VALUES(`satisfaction_score`),
                            `satisfaction_comment` = VALUES(`satisfaction_comment`),
                            `archived` = VALUES(`archived`),
                            `updated_at` = NOW()
                    ");

                    $upsertMsg = $pdo->prepare("
                        INSERT INTO `ticket_messages` (
                            `id`, `ticket_id`, `author_type`, `author_user_id`, `author_name`, `author_email`,
                            `is_internal`, `event_type`, `body`, `attachments_json`, `email_message_id`, `created_at`
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON DUPLICATE KEY UPDATE
                            `author_name` = VALUES(`author_name`),
                            `is_internal` = VALUES(`is_internal`),
                            `event_type` = VALUES(`event_type`),
                            `body` = VALUES(`body`),
                            `attachments_json` = VALUES(`attachments_json`),
                            `created_at` = VALUES(`created_at`)
                    ");

                    $upsertTaskLink = $pdo->prepare("
                        INSERT INTO `ticket_task_links` (`ticket_id`, `task_id`, `sync_mode`, `created_at`)
                        VALUES (?, ?, ?, ?)
                        ON DUPLICATE KEY UPDATE `sync_mode` = VALUES(`sync_mode`)
                    ");

                    $prevTicketWatchers = []; // what each ticket's watchers were, so a renamed watcher keeps their id
                    if ($hasWatcherIds = ccrm_column_exists($pdo, 'tickets', 'watcher_ids_json')) {
                        foreach ($pdo->query("SELECT `id`, `watchers_json`, `watcher_ids_json` FROM `tickets`")->fetchAll(PDO::FETCH_ASSOC) as $pw) $prevTicketWatchers[(string)$pw['id']] = $pw;
                    }
                    foreach ($payload['tickets'] as $tck) {
                        $tckId = (string)($tck['id'] ?? '');
                        if ($tckId === '') continue;
                        if ($visibleTckIds !== null && isset($existingTicketWorkers[$tckId]) && !isset($visibleTckIds[$tckId])) { $processedTicketIds[] = $tckId; continue; }
                        $tckNum = !empty($tck['ticketNumber']) ? (string)$tck['ticketNumber'] : ('TCK-' . strtoupper(substr($tckId, -4)));
                        $createdAt = !empty($tck['createdAt']) ? substr(str_replace('T', ' ', (string)$tck['createdAt']), 0, 19) : date('Y-m-d H:i:s');
                        $updatedAt = !empty($tck['updatedAt']) ? substr(str_replace('T', ' ', (string)$tck['updatedAt']), 0, 19) : date('Y-m-d H:i:s');

                        $titleVal = !empty($tck['subject']) ? (string)$tck['subject'] : (string)($tck['title'] ?? '');
                        $sourceVal = !empty($tck['channel']) ? (string)$tck['channel'] : (string)($tck['source'] ?? 'manual');
                        $clientIdVal = !empty($tck['leadId']) ? (string)$tck['leadId'] : (!empty($tck['clientId']) ? (string)$tck['clientId'] : null);
                        $assigneeNameVal = !empty($tck['assignedUser']) ? (string)$tck['assignedUser'] : (!empty($tck['assigneeName']) ? (string)$tck['assigneeName'] : null);
                        // The id that goes with the name (a stale id left on the ticket by a name-only picker is not trusted); unresolved: as before.
                        $assigneeIdVal = ccrm_user_ref_resolve($pdo, $assigneeNameVal, [], [is_string($tck['assigneeId'] ?? null) ? $tck['assigneeId'] : '']) ?? (!empty($tck['assigneeId']) ? (string)$tck['assigneeId'] : $assigneeNameVal);
                        $watchersArr = isset($tck['assignedUsers']) && is_array($tck['assignedUsers'])
                            ? array_values($tck['assignedUsers'])
                            : (isset($tck['watchers']) && is_array($tck['watchers']) ? array_values($tck['watchers']) : ($assigneeNameVal ? [$assigneeNameVal] : []));

                        $firstRespDue = !empty($tck['slaFirstResponseDueAt']) ? $tck['slaFirstResponseDueAt'] : ($tck['firstResponseDueAt'] ?? null);
                        $firstRespAt = !empty($tck['slaFirstRespondedAt']) ? $tck['slaFirstRespondedAt'] : ($tck['firstRespondedAt'] ?? null);
                        // Three spellings reach this point: `slaResolutionDueAt` (what we return),
                        // `resolveDueAt` (older clients) and `resolutionDueAt` (TicketsView before
                        // the fix, and what computeTicketSlaDueDates() returns). Missing the last one
                        // stored NULL and lost the resolution SLA of every manual ticket.
                        $resolveDue = !empty($tck['slaResolutionDueAt']) ? $tck['slaResolutionDueAt']
                            : (!empty($tck['resolutionDueAt']) ? $tck['resolutionDueAt'] : ($tck['resolveDueAt'] ?? null));
                        $pausedSecs = isset($tck['slaPausedTotalSeconds']) ? (int)$tck['slaPausedTotalSeconds'] : (int)($tck['slaPausedSeconds'] ?? 0);
                        $isArchivedVal = (!empty($tck['isArchived']) || !empty($tck['archived'])) ? 1 : 0;

                        $tckAgencyWorkerVal = $canEditAgency
                            ? (!empty($tck['agencyWorkerId']) ? (string)$tck['agencyWorkerId'] : null)
                            : ($existingTicketWorkers[$tckId] ?? null);

                        $upsertTicket->execute([
                            $tckId,
                            $tckNum,
                            $titleVal,
                            isset($tck['description']) ? (string)$tck['description'] : null,
                            (string)($tck['status'] ?? 'new'),
                            (string)($tck['priority'] ?? 'normal'),
                            (string)($tck['type'] ?? 'support'),
                            $sourceVal,
                            !empty($tck['projectId']) ? (string)$tck['projectId'] : null,
                            $clientIdVal,
                            $tckAgencyWorkerVal,
                            isset($tck['reporterName']) ? (string)$tck['reporterName'] : null,
                            isset($tck['reporterEmail']) ? (string)$tck['reporterEmail'] : null,
                            isset($tck['reporterPhone']) ? (string)$tck['reporterPhone'] : null,
                            $assigneeIdVal,
                            $assigneeNameVal,
                            json_encode($watchersArr, JSON_UNESCAPED_UNICODE),
                            isset($tck['tags']) && is_array($tck['tags']) ? json_encode(array_values($tck['tags']), JSON_UNESCAPED_UNICODE) : '[]',
                            isset($tck['metadata']) && is_array($tck['metadata']) ? json_encode($tck['metadata'], JSON_UNESCAPED_UNICODE) : null,
                            isset($tck['attachments']) && is_array($tck['attachments']) ? json_encode($tck['attachments'], JSON_UNESCAPED_UNICODE) : '[]',
                            !empty($tck['emailMessageId']) ? (string)$tck['emailMessageId'] : null,
                            !empty($firstRespDue) ? substr(str_replace('T', ' ', (string)$firstRespDue), 0, 19) : null,
                            !empty($firstRespAt) ? substr(str_replace('T', ' ', (string)$firstRespAt), 0, 19) : null,
                            !empty($resolveDue) ? substr(str_replace('T', ' ', (string)$resolveDue), 0, 19) : null,
                            !empty($tck['slaPausedAt']) ? substr(str_replace('T', ' ', (string)$tck['slaPausedAt']), 0, 19) : null,
                            $pausedSecs,
                            !empty($tck['resolvedAt']) ? substr(str_replace('T', ' ', (string)$tck['resolvedAt']), 0, 19) : null,
                            !empty($tck['closedAt']) ? substr(str_replace('T', ' ', (string)$tck['closedAt']), 0, 19) : null,
                            isset($tck['satisfactionScore']) && $tck['satisfactionScore'] !== null && $tck['satisfactionScore'] !== '' ? (int)$tck['satisfactionScore'] : null,
                            isset($tck['satisfactionComment']) ? (string)$tck['satisfactionComment'] : null,
                            $isArchivedVal,
                            $createdAt,
                            $updatedAt,
                        ]);
                        $processedTicketIds[] = $tckId;
                        if ($hasWatcherIds) { // the watchers' user ids beside their names (api/ticket_people.php)
                            $prevW = $prevTicketWatchers[$tckId] ?? ['watchers_json' => null, 'watcher_ids_json' => null];
                            $pdo->prepare("UPDATE `tickets` SET `watcher_ids_json` = ? WHERE `id` = ?")->execute([json_encode(ccrm_ticket_watcher_ids($pdo, $watchersArr,
                                ccrm_ticket_json_list($prevW['watchers_json']), ccrm_ticket_json_list($prevW['watcher_ids_json']))), $tckId]);
                        }
                        $nextTicketStatus = (string)($tck['status'] ?? 'new');
                        $prevTicketStatus = $existingTicketStatuses[$tckId] ?? null;
                        if ($prevTicketStatus !== null && in_array($prevTicketStatus, $terminalTicketKeys, true) && !in_array($nextTicketStatus, $terminalTicketKeys, true)) {
                            $pdo->prepare("UPDATE `tickets` SET `reopened_count` = `reopened_count` + 1 WHERE `id` = ?")->execute([$tckId]);
                        }

                        if (isset($tck['messages']) && is_array($tck['messages'])) {
                            $oldMsgBodies = ccrm_notif_old_ticket_msgs($pdo, $tckId);
                            $keepMsgIds = [];
                            foreach ($tck['messages'] as $msg) {
                                $mId = (string)($msg['id'] ?? '');
                                if ($mId === '') continue;
                                $mCreated = !empty($msg['createdAt']) ? substr(str_replace('T', ' ', (string)$msg['createdAt']), 0, 19) : date('Y-m-d H:i:s');
                                $isInt = !empty($msg['isInternal']) ? 1 : 0;
                                $evType = !empty($msg['eventType']) ? (string)$msg['eventType'] : ($isInt ? 'internal_note' : 'public_reply');
                                $upsertMsg->execute([
                                    $mId,
                                    $tckId,
                                    (string)($msg['authorType'] ?? 'agent'),
                                    !empty($msg['authorUserId']) ? (string)$msg['authorUserId'] : null,
                                    isset($msg['authorName']) ? (string)$msg['authorName'] : null,
                                    isset($msg['authorEmail']) ? (string)$msg['authorEmail'] : null,
                                    $isInt,
                                    $evType,
                                    (string)($msg['body'] ?? ''),
                                    isset($msg['attachments']) && is_array($msg['attachments']) ? json_encode($msg['attachments'], JSON_UNESCAPED_UNICODE) : '[]',
                                    !empty($msg['emailMessageId']) ? (string)$msg['emailMessageId'] : null,
                                    $mCreated,
                                ]);
                                $keepMsgIds[] = $mId;
                            }
                            ccrm_notif_sync_ticket_messages($pdo, $tckId, $titleVal, $oldMsgBodies, $tck['messages'], $sessionUserName);
                            if (empty($keepMsgIds)) {
                                if ($isDeltaSync && $baseSyncedAt !== null) {
                                    $pdo->prepare("DELETE FROM `ticket_messages` WHERE `ticket_id` = ? AND NOT (`author_type` IN ('client', 'system') AND `created_at` > ?)")->execute([$tckId, $baseSyncedAt]);
                                } else {
                                    $pdo->prepare("DELETE FROM `ticket_messages` WHERE `ticket_id` = ?")->execute([$tckId]);
                                }
                            } else {
                                $ph = implode(',', array_fill(0, count($keepMsgIds), '?'));
                                if ($isDeltaSync && $baseSyncedAt !== null) {
                                    $pdo->prepare("DELETE FROM `ticket_messages` WHERE `ticket_id` = ? AND `id` NOT IN ($ph) AND NOT (`author_type` IN ('client', 'system') AND `created_at` > ?)")->execute(array_merge([$tckId], $keepMsgIds, [$baseSyncedAt]));
                                } else {
                                    $pdo->prepare("DELETE FROM `ticket_messages` WHERE `ticket_id` = ? AND `id` NOT IN ($ph)")->execute(array_merge([$tckId], $keepMsgIds));
                                }
                            }
                        }

                        if (isset($tck['taskLinks']) && is_array($tck['taskLinks'])) {
                            $keepTaskIds = [];
                            foreach ($tck['taskLinks'] as $lnk) {
                                $lTaskId = (string)($lnk['taskId'] ?? '');
                                if ($lTaskId === '') continue;
                                $lCreated = !empty($lnk['createdAt']) ? substr(str_replace('T', ' ', (string)$lnk['createdAt']), 0, 19) : date('Y-m-d H:i:s');
                                $upsertTaskLink->execute([
                                    $tckId,
                                    $lTaskId,
                                    (string)($lnk['syncMode'] ?? 'auto_resolve'),
                                    $lCreated,
                                ]);
                                try {
                                    $pdo->prepare("UPDATE `tasks` SET `related_ticket_id` = ? WHERE `id` = ? AND " . ccrm_sql_real_tasks() . " AND (`related_ticket_id` IS NULL OR `related_ticket_id` = '')")->execute([$tckId, $lTaskId]);
                                } catch (\Throwable $e) {}
                                $keepTaskIds[] = $lTaskId;
                            }
                            if (empty($keepTaskIds)) {
                                $pdo->prepare("DELETE FROM `ticket_task_links` WHERE `ticket_id` = ?")->execute([$tckId]);
                            } else {
                                $ph = implode(',', array_fill(0, count($keepTaskIds), '?'));
                                $pdo->prepare("DELETE FROM `ticket_task_links` WHERE `ticket_id` = ? AND `task_id` NOT IN ($ph)")->execute(array_merge([$tckId], $keepTaskIds));
                            }
                        }

                        // Incoming timeEntries are ignored. Native entries are written
                        // through api/time_entries.php; a stale client must not delete them.
                    }

                    $ticketsToDelete = $isDeltaSync ? $deletionsFor('tickets', $existingTicketIds) : array_diff($existingTicketIds, $processedTicketIds);
                    if ($visibleTckIds !== null) $ticketsToDelete = array_values(array_filter($ticketsToDelete, fn($id) => isset($visibleTckIds[(string)$id])));
                    if (!empty($ticketsToDelete) && !$ccrm_skip_deletes('tickets', 'tickets')) {
                        ccrm_delete_ticket_rows($pdo, array_values($ticketsToDelete), $isDeltaSync);
                    }
                }
            } catch (\Throwable $e) {
                error_log('[ccrm sync] tickets sync error: ' . $e->getMessage());
            }
        }

        // Defensive: a statement that sneaks DDL back into the block would have ended
        // the transaction already; committing nothing must not turn into a 500.
        if ($pdo->inTransaction()) {
            $pdo->commit(); ccrm_task_notify_mark_committed(); // deferred task pushes may go out at shutdown
        }

        // Immediately process pending workflow queue items
        try {
            require_once __DIR__ . '/api/workflows_engine.php';
            ccrm_process_workflow_queue($pdo);
        } catch (\Throwable $e) {
            if (function_exists('ccrm_log_exception')) { ccrm_log_exception($e); }
        }

        if ($deferredEmployeeFileKeys) {
            ccrm_employee_private_gc($pdo, $deferredEmployeeFileKeys);
        }

        foreach (array_keys($recurringTemplatesToProcess) as $tmplId) {
            try {
                ccrm_process_recurring_tasks($pdo, (string)$tmplId);
            } catch (\Throwable $e) {
                error_log('[ccrm recurring_tasks post-sync] ' . $e->getMessage());
            }
        }

        // Now that the transaction is closed, drop the dynamic tables of any project
        // type this push deleted. Best-effort: an orphaned table is harmless, and a
        // failure here must not turn a committed sync into an error for the client.
        foreach ($deferredTableDrops as $dropTable) {
            try { $pdo->exec("DROP TABLE IF EXISTS `{$dropTable}`"); } catch (\Throwable $e) {
                error_log('[ccrm sync] could not drop `' . $dropTable . '`: ' . $e->getMessage());
            }
            if (isset($ragPdo) && $ragPdo) {
                try { $ragPdo->exec("DROP TABLE IF EXISTS `{$dropTable}`"); } catch (\Throwable $e) {}
            }
        }

        // Report the post-commit content version so the client can immediately
        // sync its local `dataVersion` and avoid an extra full pull on the next
        // probe. Computed after commit so it reflects what we just wrote.
        //
        // Also return the post-commit DB clock so the client advances its
        // baseSyncedAt and can safely delete rows it just created/edited on a
        // later sync.
        $serverTime = ccrm_db_clock($pdo);
        echo json_encode([
            'success' => true,
            'message' => (KOPERNIQ_PRODUCT_NAME . ' Database Synced Successfully!'),
            'dataVersion' => ccrm_compute_data_version($pdo),
            'serverTime' => $serverTime,
            // Ids whose stored row was newer than this client's snapshot and were
            // therefore left as-is. Always reported; only a delta client can treat
            // them as a real conflict (see ccrm_write_would_clobber).
            'conflicts' => (object) $conflictedIds,
            // Accounts refused by the licensed seat count, if any.
            'seatRejections' => array_values($seatRejections),
            // New leads the server put an owner on, so the client can adopt the
            // assignment rather than pushing its blank owner back over it.
            'assignedOwners' => (object) $assignedOwners,
            // Projects the server paired with brand-new leads, so the client can
            // show them straight away instead of after the next full pull.
            'createdProjects' => array_values($createdProjects),
            'permissionSkipped' => array_values($permissionSkipped),
            'deleteBlocked' => (object) ($GLOBALS['ccrm_delete_blocked'] ?? []),
        ]);
    } catch (\Throwable $e) {
        if (isset($pdo) && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        if (function_exists('ccrm_log_exception')) {
            ccrm_log_exception($e);
        }
        http_response_code(500);
        // The raw PDO message names tables, columns and sometimes the offending
        // value. It is captured in error_logs (admin-only) above; the client gets
        // a generic message.
        $failMessage = 'Failed database synchronization.';
        // An admin can read error_logs anyway; showing the cause here saves the
        // trip when the failure is reproducible from the screen they are on.
        if (!empty($isAdmin)) {
            $failMessage .= ' (' . $e->getMessage() . ')';
        }
        echo json_encode(['success' => false, 'message' => $failMessage]);
    }
    exit;
}
