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
  check('no tool deletes what the never-list names', !aTools.some((t) => /^delete_(invoice|offer|salary|employee|user|stock|batch|movement|order)/.test(t)), aTools.filter((t) => /^delete_/.test(t)).join());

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

  // Assignees and tags: the opposite of set_task_*; the owner always stays.
  await call(A, 'set_task_assignees', { task_id: other, assignees: ['Probe Admin', 'Probe Viewer'] });
  check('the owner cannot be removed', isErr(await call(A, 'remove_task_assignees', { task_id: other, assignees: ['Probe Editor'] }), /owns this task/), '');
  check('a non-user is refused', isErr(await call(A, 'remove_task_assignees', { task_id: other, assignees: ['Ghost'] }), /not a registered user/), '');
  r = await call(A, 'remove_task_assignees', { task_id: other, assignees: ['probe viewer'] });
  check('remove_task_assignees takes a person off (case-insensitive)', r.success && r.removed?.join() === 'Probe Viewer'
    && rows(`SELECT user_name FROM task_assignees WHERE task_id=${sq(other)} ORDER BY 1`).map((x) => x[0]).join() === 'Probe Admin,Probe Editor', JSON.stringify(r));
  await call(A, 'set_task_tags', { task_id: other, tags: ['dkeep', 'dgone'] });
  r = await call(A, 'remove_task_tags', { task_id: other, tags: ['#DGONE'] });
  check('remove_task_tags takes a tag off and keeps the rest', r.success && rows(`SELECT tag_name FROM task_tags WHERE task_id=${sq(other)} ORDER BY 1`).map((x) => x[0]).join() === 'dkeep', JSON.stringify(r));
  check('Admin deletes the task', (await call(A, 'delete_task', { id: other })).success === true && gone('tasks', other), '');
}
