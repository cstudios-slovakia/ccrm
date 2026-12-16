<?php
/**
 * CCRM MCP Gateway — settle_financial_movement: record that money for an existing ledger movement
 * was received or paid, e.g. while matching bank statements.
 *
 * Two ways in:
 * - `id`: any one-off movement (income or expense, planned or pending), a standalone one (fin_*, fr-*)
 *   or the one the app keeps for an invoice (fr-inv-<invoice id>);
 * - `invoice_id`: a CRM invoice (inv_*); the tool settles its linked movement fr-inv-<id>.
 *
 * It writes what the finance tabs' inline status picker writes (FinancialManagementView,
 * handleConfirmStatusAmount): status paid / partially_paid, amount_real (the total received so far),
 * paid_date and, when given, payment_method. Nothing else is touched: an invoice's payment state
 * (payment_status, paid, open, paid_date in list_invoices / get_invoice / get_client_invoices) and
 * project billing (get_project_billing_summary) are derived from this movement, so the movement is
 * the one place a payment is recorded, as in the app (invoiceFinanceBridge.ts).
 *
 * Included by mcp_ext_commercial.php. Contains no destructive SQL.
 */
require_once __DIR__ . '/record_versions.php';

function mcp_ext_settle_permissions(): array {
    return ['settle_financial_movement' => ['edit' => ['financial']]];
}

function mcp_ext_settle_tool_definitions(): array {
    return [[
        'name' => 'settle_financial_movement',
        'description' => 'Mark an existing planned or pending financial movement (income or expense) as paid or partially paid, as the app\'s finance tabs do. '
            . 'Give id (a movement from list_financial_movements: fin_*, or fr-inv-* for an invoice) or invoice_id (a CRM invoice inv_*; its linked movement fr-inv-<id> is settled, created first if the invoice has none). '
            . 'amount_real is the total received or paid so far (default: the planned amount for status=paid; required for partially_paid), paid_date defaults to the date already on the movement, else today. '
            . 'The invoice\'s payment_status, paid, open and paid_date, and the project\'s billing summary follow from the movement. '
            . 'Refused for cancelled movements, recurring rules (settle the charge itself) and movements already fully paid; corrections of settled money stay in the app.',
        'inputSchema' => [
            'type' => 'object',
            'properties' => [
                'id' => ['type' => 'string', 'description' => 'Financial movement ID (fin_*, fr-inv-*, ...). Give this or invoice_id.'],
                'invoice_id' => ['type' => 'string', 'description' => 'CRM invoice ID (inv_*). Give this or id.'],
                'status' => ['type' => 'string', 'enum' => ['paid', 'partially_paid'], 'description' => 'Default paid'],
                'amount_real' => ['type' => 'number', 'description' => 'Total amount actually received/paid so far (default for paid: amount_planned)'],
                'paid_date' => ['type' => 'string', 'description' => 'YYYY-MM-DD (default: the movement\'s paid date, else today)'],
                'payment_method' => ['type' => 'string', 'description' => 'e.g. bank_transfer, cash, card (default: keep the current one)'],
            ],
        ],
    ]];
}

function mcp_ext_settle_execute(\PDO $pdo, array $user, string $tool, array $args) {
    if ($tool !== 'settle_financial_movement') return MCP_NOT_MINE;
    return mcp_settle_financial_movement($pdo, $user, $args);
}

/**
 * The movement an invoice's payment lands on: its linked fr-inv-<id> row, else an income movement
 * entered by hand with the same invoice number (the app's double-entry guard then skipped the linked
 * one), else null.
 */
function mcp_settle_invoice_movement_id(\PDO $pdo, array $inv): ?string {
    $st = $pdo->prepare("SELECT id FROM financial_records WHERE id = ? LIMIT 1");
    $st->execute(['fr-inv-' . $inv['id']]);
    if ($st->fetchColumn() !== false) return 'fr-inv-' . $inv['id'];
    if (trim((string)$inv['document_number']) === '') return null;
    $hand = $pdo->prepare(
        "SELECT id FROM financial_records WHERE type = 'income' AND id NOT LIKE 'fr-inv-%' AND (is_recurring = 0 OR is_recurring IS NULL)
           AND LOWER(TRIM(invoice_number)) = LOWER(TRIM(?)) ORDER BY created_at ASC LIMIT 1"
    );
    $hand->execute([$inv['document_number']]);
    $id = $hand->fetchColumn();
    return $id === false ? null : (string)$id;
}

/** The pending movement the app keeps for every live invoice (as create_invoice books it), for an invoice without one. */
function mcp_settle_create_invoice_movement(\PDO $pdo, array $user, array $inv): string {
    $id = 'fr-inv-' . $inv['id'];
    $subtotal = (float)$inv['subtotal'];
    $pdo->prepare(
        "INSERT INTO financial_records (id, type, subtype, title, description, amount_planned, amount_real, currency, status, issue_date, due_date, client_id, invoice_number, tax_rate, payment_method, created_by)
         VALUES (?, 'income', 'invoice', ?, ?, ?, 0, ?, 'pending', ?, ?, ?, ?, ?, 'bank_transfer', ?)"
    )->execute([
        $id,
        implode(' — ', array_filter([(string)$inv['document_number'], (string)$inv['client_name']], fn($s) => $s !== '')) ?: (string)$inv['title'],
        trim((string)$inv['subject']) !== '' ? trim((string)$inv['subject']) : null,
        round((float)$inv['total_price'], 2),
        $inv['currency'] ?: 'EUR',
        substr((string)$inv['issued_at'], 0, 10) ?: mcp_today(),
        $inv['due_date'] ? substr((string)$inv['due_date'], 0, 10) : null,
        ($inv['client_id'] ?: $inv['lead_id']) ?: null,
        $inv['document_number'] ?: null,
        $subtotal > 0 ? round((float)$inv['vat_amount'] / $subtotal * 100) : 0,
        $user['name'],
    ]);
    return $id;
}

function mcp_settle_financial_movement(\PDO $pdo, array $user, array $args): array {
    $movementId = trim((string)($args['id'] ?? ''));
    $invoiceId = trim((string)($args['invoice_id'] ?? ''));
    if (($movementId === '') === ($invoiceId === '')) {
        throw new \InvalidArgumentException("Give exactly one of 'id' (financial movement) or 'invoice_id' (CRM invoice).");
    }
    $status = mcp_enum($args, 'status', ['paid', 'partially_paid'], 'paid');
    $amountArg = array_key_exists('amount_real', $args) && $args['amount_real'] !== null && $args['amount_real'] !== ''
        ? mcp_number($args, 'amount_real', true, 0.01, 1000000000) : null;
    $paidDateArg = mcp_optional_date($args, 'paid_date');
    $method = array_key_exists('payment_method', $args) ? trim((string)$args['payment_method']) : '';

    $inv = null;
    if ($invoiceId !== '') {
        if (!mcp_can('invoices')) throw new \Exception("Settling an invoice by invoice_id requires the 'invoices' permission; settle its movement by id instead.");
        $st = $pdo->prepare("SELECT id, document_number, type, status, title, subject, client_id, lead_id, client_name, subtotal, vat_amount, total_price, currency, issued_at, due_date FROM invoices_offers WHERE id = ? LIMIT 1");
        $st->execute([$invoiceId]);
        $inv = $st->fetch(\PDO::FETCH_ASSOC);
        if (!$inv) throw new \InvalidArgumentException("Invoice not found: {$invoiceId}");
        if ($inv['type'] !== 'invoice') {
            throw new \InvalidArgumentException("Document {$inv['document_number']} is a {$inv['type']}: only an invoice is a receivable that can be paid.");
        }
        $group = ccrm_invoice_status_group((string)$inv['status'], $pdo);
        if ($group === 'cancelled' || $group === 'lost') {
            throw new \InvalidArgumentException("Invoice {$inv['document_number']} is {$inv['status']}: a withdrawn invoice is not expected income.");
        }
    }

    $result = mcp_tx($pdo, function () use ($pdo, $user, $movementId, $inv, $status, $amountArg, $paidDateArg, $method) {
        $created = false;
        $id = $movementId;
        if ($inv !== null) {
            $id = mcp_settle_invoice_movement_id($pdo, $inv);
            if ($id === null) { $id = mcp_settle_create_invoice_movement($pdo, $user, $inv); $created = true; }
        }
        $st = $pdo->prepare("SELECT * FROM financial_records WHERE id = ? LIMIT 1 FOR UPDATE");
        $st->execute([$id]);
        $row = $st->fetch(\PDO::FETCH_ASSOC);
        if (!$row) throw new \InvalidArgumentException("Financial movement not found: {$id}");
        if (!empty($row['is_recurring'])) {
            throw new \InvalidArgumentException("{$id} is a recurring rule, not a payment: settle the charge itself (list_financial_movements), or the rule in the app.");
        }
        if ($row['status'] === 'cancelled') throw new \InvalidArgumentException("Movement {$id} is cancelled; it cannot be paid.");
        if ($row['status'] === 'paid') {
            throw new \InvalidArgumentException("Movement {$id} is already paid (" . (float)$row['amount_real'] . " {$row['currency']} on {$row['paid_date']}). Corrections of settled money are made in the app.");
        }
        $planned = round((float)$row['amount_planned'], 2);
        $prevReal = round((float)$row['amount_real'], 2);
        if ($status === 'paid') {
            $real = $amountArg ?? ($planned > 0 ? $planned : null);
            if ($real === null) throw new \InvalidArgumentException("Movement {$id} has no planned amount; give amount_real.");
        } else {
            if ($amountArg === null) throw new \InvalidArgumentException("status=partially_paid needs amount_real: the total received so far.");
            if ($planned > 0 && $amountArg >= $planned) throw new \InvalidArgumentException("amount_real {$amountArg} covers the planned {$planned}: use status=paid.");
            $real = $amountArg;
        }
        if ($real < $prevReal) {
            throw new \InvalidArgumentException("amount_real is the total received so far and cannot drop below the {$prevReal} already recorded.");
        }
        $real = round($real, 2);
        // A settlement without a date would drop out of every month bucket (the app's rule).
        $paidDate = $paidDateArg ?? ($row['paid_date'] ? substr((string)$row['paid_date'], 0, 10) : mcp_today());
        $sets = ['status = ?', 'amount_real = ?', 'paid_date = ?'];
        $params = [$status, $real, $paidDate];
        if ($method !== '') { $sets[] = 'payment_method = ?'; $params[] = $method; }
        $params[] = $id;
        $pdo->prepare("UPDATE financial_records SET " . implode(', ', $sets) . " WHERE id = ?")->execute($params);
        ccrm_bump_version($pdo, 'financial_records', $id);
        return ['row' => $row, 'id' => $id, 'real' => $real, 'paid_date' => $paidDate, 'created' => $created, 'planned' => $planned];
    });

    $row = $result['row'];
    $what = $inv !== null ? "invoice {$inv['document_number']} ({$result['id']})" : "movement {$result['id']}";
    mcp_audit($pdo, $user, 'financial_movement_settle', "Settled {$what} as {$status}: {$result['real']} {$row['currency']} on {$result['paid_date']}");
    $out = [
        'success' => true,
        'id' => $result['id'],
        'type' => $row['type'],
        'status' => $status,
        'amount_planned' => $result['planned'],
        'amount_real' => $result['real'],
        'open' => round(max(0.0, $result['planned'] - $result['real']), 2),
        'currency' => $row['currency'],
        'paid_date' => $result['paid_date'],
        'payment_method' => $method !== '' ? $method : $row['payment_method'],
    ];
    if ($inv !== null) {
        $out['invoice_id'] = $inv['id'];
        $out['document_number'] = $inv['document_number'];
        if ($result['created']) $out['note'] = 'The invoice had no ledger movement; its linked movement was created and settled.';
        elseif (!str_starts_with($result['id'], 'fr-inv-')) $out['note'] = 'Settled the movement entered by hand for this invoice number (the invoice has no linked movement of its own).';
    }
    return $out;
}
