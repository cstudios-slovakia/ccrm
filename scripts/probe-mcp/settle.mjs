/**
 * Probe group "settle": settle_financial_movement (public/api/mcp_ext_settle.php) marks an existing
 * planned/pending movement paid or partially paid, by movement id (fin_*) or by invoice id (inv_*,
 * its linked fr-inv-* movement), and the derived payment state of the invoice and the project's
 * billing follow. Same context object as deletes.mjs.
 */
export async function settleChecks({ tokens, call, listTools, check, section, sql, cell, rows, sq, isErr, forbidden }) {
  section('MCP settle_financial_movement');
  const A = tokens.admin, V = tokens.viewer;
  const today = (await call(A, 'get_financial_overview', { year: 2026 })).as_of;   // the app's date
  const fr = (id) => rows(`SELECT status, amount_real, paid_date, payment_method FROM financial_records WHERE id=${sq(id)}`)[0] || [];
  const billing = async (pid) => ((await call(A, 'get_project_billing_summary', { project_id: pid })).projects || [])[0] || {};
  const inv = async (id) => { const g = await call(A, 'get_invoice', { id }); return g.invoice ?? g; };

  // Own client and projects, so the group runs alone (--only=settle) as well as after the others.
  const leadId = (await call(A, 'create_lead', { name: 'STL Client', status: 'New' })).id;
  const P1 = (await call(A, 'create_project', { name: 'STL Project 1', client_id: leadId, value: 1000 })).id;
  const P3 = (await call(A, 'create_project', { name: 'STL Project 3', client_id: leadId, value: 1000 })).id;
  check('setup: a client and two projects', Boolean(leadId && P1 && P3), JSON.stringify([leadId, P1, P3]));

  // ---- listing and permissions
  check('an Admin sees settle_financial_movement', (await listTools(A)).includes('settle_financial_movement'), '');
  check('a viewer does not see settle_financial_movement', !(await listTools(V)).includes('settle_financial_movement'), '');
  check('a viewer is refused a call', forbidden(await call(V, 'settle_financial_movement', { id: 'x' })), '');
  check('id and invoice_id together are refused', isErr(await call(A, 'settle_financial_movement', { id: 'a', invoice_id: 'b' }), /exactly one/), '');
  check('neither id nor invoice_id is refused', isErr(await call(A, 'settle_financial_movement', {}), /exactly one/), '');
  check('an unknown movement is refused', isErr(await call(A, 'settle_financial_movement', { id: 'fin_nope' }), /not found/), '');

  // ---- a standalone income movement (fin_*) on a project
  const before = await billing(P1);
  const inc = await call(A, 'record_income_movement', { title: 'STL pending income', amount: 120, issue_date: today, status: 'pending', project_id: P1 });
  check('setup: a pending income movement on a project', inc.success === true && /^fin_/.test(inc.id), JSON.stringify(inc));
  const mid = await billing(P1);
  check('setup: the pending movement counts as invoiced_open', Math.abs((mid.invoiced_open ?? 0) - (before.invoiced_open ?? 0) - 120) < 0.01, JSON.stringify([before, mid]));
  check('partially_paid without amount_real is refused', isErr(await call(A, 'settle_financial_movement', { id: inc.id, status: 'partially_paid' }), /needs amount_real/), '');
  check('partially_paid covering the planned amount is refused', isErr(await call(A, 'settle_financial_movement', { id: inc.id, status: 'partially_paid', amount_real: 120 }), /use status=paid/), '');
  let r = await call(A, 'settle_financial_movement', { id: inc.id, status: 'partially_paid', amount_real: 50, paid_date: '2026-12-01' });
  check('a partial payment is recorded', r.success === true && r.status === 'partially_paid' && r.amount_real === 50 && r.open === 70, JSON.stringify(r));
  check('the row is partially_paid with amount_real and paid_date', JSON.stringify(fr(inc.id).slice(0, 3)) === JSON.stringify(['partially_paid', '50.00', '2026-12-01']), JSON.stringify(fr(inc.id)));
  check('amount_real cannot drop below what was already recorded', isErr(await call(A, 'settle_financial_movement', { id: inc.id, amount_real: 40 }), /cannot drop below/), '');
  r = await call(A, 'settle_financial_movement', { id: inc.id, payment_method: 'cash' });
  check('paid without amount_real settles the planned amount and keeps the paid date already on the movement', r.success === true && r.status === 'paid' && r.amount_real === 120 && r.open === 0 && r.paid_date === '2026-12-01' && r.payment_method === 'cash', JSON.stringify(r));
  check('the row is paid, 120, cash', JSON.stringify(fr(inc.id)) === JSON.stringify(['paid', '120.00', '2026-12-01', 'cash']), JSON.stringify(fr(inc.id)));
  const after = await billing(P1);
  check('project billing: the payment moved from invoiced_open to received', Math.abs((after.received ?? 0) - (before.received ?? 0) - 120) < 0.01 && Math.abs((after.invoiced_open ?? 0) - (before.invoiced_open ?? 0)) < 0.01, JSON.stringify([before, after]));
  check('a paid movement cannot be settled again', isErr(await call(A, 'settle_financial_movement', { id: inc.id }), /already paid/), '');
  check('update_financial_movement still refuses a settled movement and points at the settle tool', isErr(await call(A, 'update_financial_movement', { id: inc.id, title: 'x' }), /settle_financial_movement/), '');
  check('the settlement is audited', Number(cell(`SELECT COUNT(*) FROM audit_log WHERE action='financial_movement_settle' AND detail LIKE ${sq('%' + inc.id + '%')}`)) >= 2, '');

  // ---- a planned expense, paid at a different amount; paid_date defaults to today
  const exp = await call(A, 'record_expense', { title: 'STL planned expense', amount: 90, issue_date: today });
  r = await call(A, 'settle_financial_movement', { id: exp.id, amount_real: 87.5 });
  check('a planned expense is settled at the amount actually paid, dated today', r.success === true && r.type === 'expense' && r.amount_real === 87.5 && r.paid_date === today, JSON.stringify(r));

  // ---- refusals: cancelled movements and recurring rules
  const canc = await call(A, 'record_income_movement', { title: 'STL cancelled', amount: 10, issue_date: today, status: 'pending' });
  await call(A, 'update_financial_movement', { id: canc.id, status: 'cancelled' });
  check('a cancelled movement is refused', isErr(await call(A, 'settle_financial_movement', { id: canc.id }), /cancelled/), '');
  const rule = await call(A, 'create_recurring_movement', { type: 'expense', title: 'STL rule', amount_planned: 5, frequency: 'monthly', start_date: today });
  check('a recurring rule is refused', isErr(await call(A, 'settle_financial_movement', { id: rule.id }), /recurring rule/), JSON.stringify(rule));

  // ---- a CRM invoice by invoice_id: its fr-inv-* movement, and the invoice's derived payment state
  const items = [{ title: 'Work', quantity: 1, unit_price: 100, vat_rate: 20 }];
  const i1 = await call(A, 'create_invoice', { client_id: leadId, title: 'STL invoice', project_id: P3, items });
  check('setup: an invoice with its pending movement', i1.success === true && fr('fr-inv-' + i1.id)[0] === 'pending', JSON.stringify(i1));
  const bBefore = await billing(P3);
  r = await call(A, 'settle_financial_movement', { invoice_id: i1.id, paid_date: '2026-12-05' });
  check('settling by invoice_id settles fr-inv-<id> at the invoice total', r.success === true && r.id === 'fr-inv-' + i1.id && r.amount_real === 120 && r.document_number === i1.document_number, JSON.stringify(r));
  let g = await inv(i1.id);
  check('get_invoice: payment_status paid, paid 120, open 0, paid_date', g.payment_status === 'paid' && Number(g.paid) === 120 && Number(g.open) === 0 && g.paid_date === '2026-12-05', JSON.stringify({ s: g.payment_status, p: g.paid, o: g.open, d: g.paid_date }));
  const bAfter = await billing(P3);
  check('project billing of the invoice\'s project: received grew by the invoice total', Math.abs((bAfter.received ?? 0) - (bBefore.received ?? 0) - 120) < 0.01 && Math.abs((bAfter.invoiced ?? 0) - (bBefore.invoiced ?? 0)) < 0.01, JSON.stringify([bBefore, bAfter]));
  check('a paid invoice cannot be settled again', isErr(await call(A, 'settle_financial_movement', { invoice_id: i1.id }), /already paid/), '');

  const i2 = await call(A, 'create_invoice', { client_id: leadId, title: 'STL invoice partial', items });
  r = await call(A, 'settle_financial_movement', { invoice_id: i2.id, status: 'partially_paid', amount_real: 20 });
  g = await inv(i2.id);
  check('a partial payment of an invoice: payment_status partially_paid, open 100', r.success === true && g.payment_status === 'partially_paid' && Number(g.paid) === 20 && Number(g.open) === 100, JSON.stringify({ r, s: g.payment_status, p: g.paid, o: g.open }));

  // An invoice whose linked movement is missing (an old one): the movement is created, then settled.
  const i3 = await call(A, 'create_invoice', { client_id: leadId, title: 'STL invoice no movement', items });
  sql(`DELETE FROM financial_records WHERE id=${sq('fr-inv-' + i3.id)}`);
  r = await call(A, 'settle_financial_movement', { invoice_id: i3.id });
  check('an invoice without a movement gets its linked movement, settled', r.success === true && r.id === 'fr-inv-' + i3.id && /was created/.test(r.note || '') && fr('fr-inv-' + i3.id)[0] === 'paid', JSON.stringify(r));
  check('the created movement is an invoice income at the invoice total', JSON.stringify(rows(`SELECT type, subtype, amount_planned, invoice_number FROM financial_records WHERE id=${sq('fr-inv-' + i3.id)}`)[0]) === JSON.stringify(['income', 'invoice', '120.00', i3.document_number]), '');

  const i4 = await call(A, 'create_invoice', { client_id: leadId, title: 'STL invoice cancelled', items });
  await call(A, 'update_invoice_status', { id: i4.id, status: 'cancelled' });
  check('a cancelled invoice is refused', isErr(await call(A, 'settle_financial_movement', { invoice_id: i4.id }), /not expected income/), '');
  check('an unknown invoice is refused', isErr(await call(A, 'settle_financial_movement', { invoice_id: 'inv_nope' }), /not found/), '');
  sql(`UPDATE invoices_offers SET type='proforma' WHERE id=${sq(i4.id)}`);
  check('a proforma is refused', isErr(await call(A, 'settle_financial_movement', { invoice_id: i4.id }), /only an invoice/), '');

  // ---- clean up the rows this group made
  const ids = [inc.id, exp.id, canc.id, rule.id, ...[i1, i2, i3, i4].map((i) => 'fr-inv-' + i.id)].filter(Boolean);
  sql(`DELETE FROM financial_records WHERE id IN (${ids.map(sq).join(',')});
       DELETE FROM invoice_offer_items WHERE invoice_offer_id IN (${[i1, i2, i3, i4].map((i) => sq(i.id)).join(',')});
       DELETE FROM invoices_offers WHERE id IN (${[i1, i2, i3, i4].map((i) => sq(i.id)).join(',')});
       DELETE FROM projects WHERE id IN (${[P1, P3].map(sq).join(',')});
       DELETE FROM leads WHERE id = ${sq(leadId)};`);
}
