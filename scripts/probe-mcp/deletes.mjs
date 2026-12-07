/**
 * Probe group "deletes": the MCP delete and remove tools (docs/MCP-DELETES.md).
 *
 * The connector deletes as the app does: only with the role's `<module>.delete` permission (or as
 * Admin), only what the key owner can see, with the app's side effects, a deleted_records tombstone
 * and an audit line; and never what the never-list names. Every delete goes through
 * public/api/record_delete_lib.php, so no MCP file holds a DELETE of its own (checked in
 * authorizationChecks, and here that the tools call the shared functions).
 */
import { readFileSync } from 'node:fs';

export async function deleteChecks({ tokens, call, listTools, check, section, sql, cell, rows, sq, isErr, forbidden, apiDir }) {
  section('MCP deletes');
  const A = tokens.admin, E = tokens.editor, V = tokens.viewer;
  const tomb = (table, id) => cell(`SELECT COUNT(*) FROM deleted_records WHERE entity=${sq(table)} AND entity_id=${sq(id)}`) === '1';
  const gone = (table, id) => cell(`SELECT COUNT(*) FROM ${table} WHERE id=${sq(id)}`) === '0';

  // Source: the tools are thin wrappers over the app's own delete functions.
  const src = readFileSync(apiDir + 'mcp_ext_deletes.php', 'utf8');
  check('the delete tools call the shared app functions', ['ccrm_delete_record_for_user', 'ccrm_delete_task_for_user', 'ccrm_remove_task_assignees', 'ccrm_remove_task_tags'].every((f) => src.includes(f + '(')), '');
  const lib = readFileSync(apiDir + 'record_delete_lib.php', 'utf8');
  const never = ['invoices_offers', 'employee_salaries', 'employees', 'warehouse_movements', 'warehouse_batches', 'users', 'mcp_keys', 'system_settings', 'project_types'];
  const reg = lib.slice(lib.indexOf('function ccrm_record_delete_entities'), lib.indexOf('function ccrm_delete_record_for_user'));
  check('no never-list table is registered for deleting', never.every((t) => !reg.includes(`'table' => '${t}'`)), never.filter((t) => reg.includes(`'table' => '${t}'`)).join());

  // Listing follows the role: the probe editor has edit everywhere but no delete toggle.
  const eTools = await listTools(E);
  check('without a delete permission the delete tools are not listed', !eTools.includes('delete_lead') && !eTools.includes('delete_project'), '');
  check('task tools that need only edit are listed (creator rule inside)', ['delete_task', 'remove_task_assignees', 'remove_task_tags'].every((t) => eTools.includes(t)), '');
  check('a viewer sees no delete or remove tool', !(await listTools(V)).some((t) => /^(delete|remove)_/.test(t)), '');
  const aTools = await listTools(A);
  check('an Admin sees every delete tool', ['delete_lead', 'delete_client', 'delete_project', 'delete_meeting', 'delete_ticket', 'delete_financial_movement', 'delete_vacation', 'delete_inventory_item', 'delete_supplier', 'delete_warehouse', 'delete_support_contract'].every((t) => aTools.includes(t)), '');
  check('no tool deletes what the never-list names', !aTools.some((t) => /^delete_(invoice|offer|price_offer|salar(y|ies)|payroll|employee|user|role|stock_movement|batch|warehouse_movement|order|mcp_key|setting|project_type)s?$/.test(t)), aTools.filter((t) => /^delete_/.test(t)).join());

  // Leads: refusal without the permission, then with it, then as Admin.
  let r = await call(A, 'create_lead', { name: 'D Lead One', status: 'New' });
  const lead1 = r.id;
  r = await call(E, 'delete_lead', { id: lead1 });
  check('delete_lead without leads.delete is refused and names the permission', forbidden(r) && /leads\.delete/.test(r.__rpc.message), JSON.stringify(r));
  check('…and the lead is still there', !gone('leads', lead1), '');
  sql(`UPDATE system_settings SET value = JSON_SET(value, '$[3].permissions."leads.delete"', 'edit') WHERE \`key\` = 'ROLES_RBAC';`);
  try {
    r = await call(E, 'delete_lead', { id: lead1 });
    check('with leads.delete the editor deletes the lead', r.success === true && gone('leads', lead1), JSON.stringify(r));
    check('a tombstone is written', tomb('leads', lead1), '');
    check('an audit line names the MCP key', cell(`SELECT COUNT(*) FROM audit_log WHERE action='leads.delete' AND detail LIKE ${sq('%' + lead1 + '%')} AND detail LIKE '[via %'`) === '1', '');
  } finally {
    sql(`UPDATE system_settings SET value = JSON_SET(value, '$[3].permissions."leads.delete"', 'nothing') WHERE \`key\` = 'ROLES_RBAC';`);
  }
  r = await call(A, 'create_client', { name: 'D Client One' });
  const client1 = r.id;
  check('delete_lead refuses a client record and points to delete_client', isErr(await call(A, 'delete_lead', { id: client1 }), /delete_client/), '');
  check('delete_client deletes it', (await call(A, 'delete_client', { id: client1 })).success === true && gone('leads', client1), '');
  check('an unknown id is reported as not found', isErr(await call(A, 'delete_lead', { id: 'no-such-lead' }), /not found/i), '');

  // Project: its tasks stay, unlinked.
  r = await call(A, 'create_project', { name: 'D Project' });
  const proj = r.id;
  r = await call(A, 'create_task', { title: 'D task in project', deadline: '2031-01-01' });
  const projTask = r.id;
  sql(`UPDATE tasks SET related_project_id=${sq(proj)} WHERE id=${sq(projTask)};`);
  check('delete_project deletes the project', (await call(A, 'delete_project', { id: proj })).success === true && gone('projects', proj) && tomb('projects', proj), '');
  check('…its task stays, without the link', cell(`SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(related_project_id), '-')) FROM tasks WHERE id=${sq(projTask)}`) === '1:-', '');

  // Financial movement: ordinary ones go, invoice and salary ones never on their own.
  r = await call(A, 'record_expense', { title: 'D Paper', amount: 12, issue_date: '2026-10-01' });
  const fr = r.id;
  sql(`UPDATE financial_records SET subtype='salary' WHERE id=${sq(fr)};`);
  check('a salary movement cannot be deleted on its own', isErr(r = await call(A, 'delete_financial_movement', { id: fr }), /invoice or a salary/) && !gone('financial_records', fr), JSON.stringify(r) + ' id=' + fr);
  sql(`UPDATE financial_records SET subtype='regular' WHERE id=${sq(fr)};`);
  check('an ordinary expense is deleted', (await call(A, 'delete_financial_movement', { id: fr })).success === true && gone('financial_records', fr), '');

  // Tasks: the creator may delete their own; someone else's needs tasks.delete.
  r = await call(E, 'create_task', { title: 'D editor own', deadline: '2031-01-01' });
  const own = r.id;
  check('the creator deletes their own task without tasks.delete', (await call(E, 'delete_task', { id: own })).success === true && gone('tasks', own) && tomb('tasks', own), '');
  r = await call(A, 'create_task', { title: 'D admin task', deadline: '2031-01-01', owner: 'Probe Editor' });
  const other = r.id;
  check("someone else's task needs tasks.delete", isErr(await call(E, 'delete_task', { id: other }), /permission/) && !gone('tasks', other), '');

  // Assignees and tags: the opposite of set_task_*. Removing the owner is the app's "Unassigned" pick.
  await call(A, 'set_task_assignees', { task_id: other, assignees: ['Probe Admin', 'Probe Viewer'] });
  check('a non-user is refused', isErr(await call(A, 'remove_task_assignees', { task_id: other, assignees: ['Ghost'] }), /not a registered user/), '');
  r = await call(A, 'remove_task_assignees', { task_id: other, assignees: ['probe viewer'] });
  check('remove_task_assignees takes a person off (case-insensitive)', r.success && r.removed?.join() === 'Probe Viewer'
    && rows(`SELECT user_name FROM task_assignees WHERE task_id=${sq(other)} ORDER BY 1`).map((x) => x[0]).join() === 'Probe Admin,Probe Editor', JSON.stringify(r));
  r = await call(A, 'remove_task_assignees', { task_id: other, assignees: ['Probe Editor'] });
  check('removing the owner hands the task to the next assignee', r.success && r.removed?.join() === 'Probe Editor' && r.owner === 'Probe Admin'
    && cell(`SELECT owner FROM tasks WHERE id=${sq(other)}`) === 'Probe Admin', JSON.stringify(r));
  r = await call(A, 'update_task', { id: other, owner: '' });
  check('update_task owner "" leaves the task unassigned', r.success !== false && !isErr(r)
    && cell(`SELECT CONCAT(COALESCE(owner, ''), ':', (SELECT COUNT(*) FROM task_assignees WHERE task_id=${sq(other)}))  FROM tasks WHERE id=${sq(other)}`) === ':0', JSON.stringify(r));
  await call(A, 'set_task_tags', { task_id: other, tags: ['dkeep', 'dgone'] });
  r = await call(A, 'remove_task_tags', { task_id: other, tags: ['#DGONE'] });
  check('remove_task_tags takes a tag off and keeps the rest', r.success && rows(`SELECT tag_name FROM task_tags WHERE task_id=${sq(other)} ORDER BY 1`).map((x) => x[0]).join() === 'dkeep', JSON.stringify(r));
  check('Admin deletes the task', (await call(A, 'delete_task', { id: other })).success === true && gone('tasks', other), '');

  // Contacts, categories, dashboards and document templates (sync-style records in the registry).
  const idOf = (x) => x?.id ?? x?.contact?.id ?? x?.category?.id ?? x?.record?.id ?? x?.data?.id;
  r = await call(A, 'create_contact', { name: 'D Contact' });
  const contact = idOf(r);
  check('delete_contact without clients.delete is refused', forbidden(await call(E, 'delete_contact', { id: contact })) && !gone('client_contacts', contact), JSON.stringify(r));
  r = await call(A, 'delete_contact', { id: contact });
  check('delete_contact deletes it with a tombstone', r.success === true && gone('client_contacts', contact) && tomb('client_contacts', contact), JSON.stringify(r) + ' id=' + contact);

  r = await call(A, 'create_financial_category', { type: 'expense', name: 'D FinParent' });
  const fcParent = idOf(r);
  r = await call(A, 'create_financial_category', { type: 'expense', name: 'D FinChild', parent_id: fcParent });
  const fcChild = idOf(r) ?? 'd-fc-child';
  if (cell(`SELECT COUNT(*) FROM financial_categories WHERE id=${sq(fcChild)}`) === '0') {
    sql(`INSERT INTO financial_categories (id, type, name, parent_id, level, sort_order) VALUES (${sq(fcChild)}, 'expense', 'D FinChild', ${sq(fcParent)}, 2, 0);`);
  }
  check('a category with sub-categories is refused', isErr(await call(A, 'delete_financial_category', { id: fcParent }), /sub-categories/) && !gone('financial_categories', fcParent), 'parent=' + fcParent);
  r = await call(A, 'record_expense', { title: 'D filed', amount: 3, issue_date: '2026-10-02' });
  const filed = r.id;
  sql(`UPDATE financial_records SET category_id=${sq(fcChild)} WHERE id=${sq(filed)};`);
  check('a category still used by movements is refused', isErr(await call(A, 'delete_financial_category', { id: fcChild }), /still used by 1 financial movements/) && !gone('financial_categories', fcChild), '');
  sql(`UPDATE financial_records SET category_id=NULL WHERE id=${sq(filed)};`);
  check('an unused leaf category is deleted, then its parent', (await call(A, 'delete_financial_category', { id: fcChild })).success === true
    && (await call(A, 'delete_financial_category', { id: fcParent })).success === true && gone('financial_categories', fcParent) && tomb('financial_categories', fcChild), '');
  await call(A, 'delete_financial_movement', { id: filed });

  r = await call(A, 'create_client_category', { name: 'D ClientCat' });
  const cc = idOf(r);
  const ccClient = (await call(A, 'create_client', { name: 'D Filed Client' })).id;
  sql(`UPDATE leads SET client_category_id=${sq(cc)} WHERE id=${sq(ccClient)};`);
  check('a client category in use is refused', isErr(await call(A, 'delete_client_category', { id: cc }), /still used by 1 clients/), JSON.stringify(r));
  sql(`UPDATE leads SET client_category_id=NULL WHERE id=${sq(ccClient)};`);
  check('an unused client category is deleted', (await call(A, 'delete_client_category', { id: cc })).success === true && gone('client_categories', cc), '');
  await call(A, 'delete_client', { id: ccClient });

  r = await call(A, 'create_offer_category', { name: 'D OfferCat' });
  const oc = idOf(r);
  check('an unused offer category is deleted', (await call(A, 'delete_offer_category', { id: oc })).success === true && gone('offer_categories', oc), JSON.stringify(r));

  sql(`INSERT INTO custom_dashboards (id, name, icon, color, prompts_json, layout_json, active_model) VALUES ('d-dash', 'D Dash', 'x', 'blue', '[]', '[]', 'm');`);
  check('delete_custom_dashboard deletes a custom dashboard', (await call(A, 'delete_custom_dashboard', { id: 'd-dash' })).success === true && gone('custom_dashboards', 'd-dash'), '');

  sql(`INSERT INTO ai_custom_templates (id, name, colors_json, typography_json, sections_order_json) VALUES ('d-tpl', 'D Tpl', '{}', '{}', '[]');`);
  sql(`INSERT INTO invoices_offers (id, document_number, type, lead_id, client_name, title, subject, issued_at, custom_template_id) VALUES ('d-io-tpl', 'D-TPL-1', 'price_offer', 'd-none', 'D', 'D', 'D', '2026-10-01', 'd-tpl');`);
  check('a template an issued document uses is refused', isErr(await call(A, 'delete_offer_template', { id: 'd-tpl' }), /invoices or offers/) && !gone('ai_custom_templates', 'd-tpl'), '');
  sql(`UPDATE invoices_offers SET custom_template_id=NULL WHERE id='d-io-tpl';`);
  check('an unused template is deleted', (await call(A, 'delete_offer_template', { id: 'd-tpl' })).success === true && gone('ai_custom_templates', 'd-tpl'), '');
  check('…and the offer itself is untouched', !gone('invoices_offers', 'd-io-tpl'), '');

  // Custom registry rows (ue_<registry>): the unified_entries delete toggle; a folder with rows is refused.
  sql(`INSERT INTO unified_entries (id, name, icon, color, modules_json) VALUES ('dreg', 'D Registry', 'x', 'blue', '[]');
       CREATE TABLE IF NOT EXISTS ue_dreg (id VARCHAR(50) PRIMARY KEY, parent_id VARCHAR(50) NULL, title VARCHAR(255) NULL);
       INSERT INTO ue_dreg (id, parent_id, title) VALUES ('dfold', NULL, 'D Folder'), ('drow', 'dfold', 'D Row');`);
  check('delete_unified_entry_row without unified_entries.delete is not listed', !eTools.includes('delete_unified_entry_row'), '');
  check('a folder that holds rows is refused', isErr(await call(A, 'delete_unified_entry_row', { registry_id: 'dreg', row_id: 'dfold' }), /folder/) && !gone('ue_dreg', 'dfold'), '');
  r = await call(A, 'delete_unified_entry_row', { registry_id: 'dreg', row_id: 'drow' });
  check('a row is deleted, then its empty folder', r.success === true && r.deleted?.name === 'D Row' && gone('ue_dreg', 'drow')
    && (await call(A, 'delete_unified_entry_row', { registry_id: 'dreg', row_id: 'dfold' })).success === true && gone('ue_dreg', 'dfold'), JSON.stringify(r));
}
