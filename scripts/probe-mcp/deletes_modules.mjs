/**
 * Probe group "deletes_modules": MCP delete tools of the modules area (docs/MCP-DELETES.md):
 * newsletter campaigns and suppressions, agency workers / files / workplaces / shifts, workflows,
 * notes and uploaded files. Same context object as deletes.mjs.
 *
 * Each tool is a thin wrapper over a function in record_delete_modules_lib.php that the app endpoint
 * calls too; this checks the permission, each refusal rule and the side effects.
 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const WEB = process.env.CCRM_PROBE_WEB_CONTAINER || 'crm';
// The scratch folder of this run (run.mjs: CCRM_PROBE_SCRATCH gives it a name of its own).
const TAG = (process.env.CCRM_PROBE_SCRATCH || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16);
const UP = `/var/www/html/mcpprobe${TAG}/uploads`;
const dk = (...a) => execFileSync('docker', a, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
// Made as root, then handed to www-data, the user PHP runs as (the scratch folder itself belongs to root).
const mkfile = (rel) => dk('exec', WEB, 'sh', '-c', `mkdir -p $(dirname ${UP}/${rel}) && echo x > ${UP}/${rel} && chown -R www-data:www-data ${UP}`);
const onDisk = (rel) => dk('exec', WEB, 'sh', '-c', `test -f ${UP}/${rel} && echo yes || echo no`).trim() === 'yes';

export async function deleteChecksModules({ tokens, call, listTools, check, section, sql, cell, rows, sq, isErr, forbidden, apiDir }) {
  section('MCP deletes: modules');
  const A = tokens.admin, E = tokens.editor, V = tokens.viewer;
  const count = (table, where) => Number(cell(`SELECT COUNT(*) FROM ${table} WHERE ${where}`));
  const gone = (table, id) => count(table, `id=${sq(id)}`) === 0;
  const audit = (action, like) => count('audit_log', `action=${sq(action)} AND detail LIKE ${sq('%' + like + '%')} AND detail LIKE '[via %'`);
  const toggle = (key, level) => sql(`UPDATE system_settings SET value = JSON_SET(value, '$[3].permissions."${key}"', '${level}') WHERE \`key\` = 'ROLES_RBAC';`);
  const withToggle = async (key, fn) => { toggle(key, 'edit'); try { return await fn(); } finally { toggle(key, 'nothing'); } };

  // Source: tools are wrappers; the lib is shared with the app endpoints.
  const src = readFileSync(apiDir + 'mcp_ext_deletes_modules.php', 'utf8');
  const lib = ['ccrm_delete_newsletter_campaign_for_user', 'ccrm_delete_newsletter_suppression_for_user', 'ccrm_delete_agency_worker_for_user', 'ccrm_delete_agency_worker_file_for_user', 'ccrm_delete_agency_workplace_for_user', 'ccrm_delete_agency_shift_for_user', 'ccrm_delete_workflow_for_user', 'ccrm_delete_note_for_user', 'ccrm_delete_lead_event_file_for_user', 'ccrm_delete_project_file_for_user'];
  check('the module delete tools call the shared lib functions', lib.every((f) => src.includes(f + '(')), lib.filter((f) => !src.includes(f + '(')).join());
  const endpoints = { 'newsletter.php': ['ccrm_delete_newsletter_campaign_for_user', 'ccrm_delete_newsletter_suppression_for_user'], 'agency.php': ['ccrm_delete_agency_worker_for_user', 'ccrm_delete_agency_worker_file_for_user', 'ccrm_delete_agency_workplace_for_user', 'ccrm_delete_agency_shift_for_user'], 'workflows.php': ['ccrm_delete_workflow_for_user'], 'notes.php': ['ccrm_delete_note_for_user'], 'delete_file.php': ['ccrm_delete_upload_for_user'] };
  for (const [file, fns] of Object.entries(endpoints)) {
    const text = readFileSync(apiDir + file, 'utf8');
    check(`${file} deletes through the shared lib`, fns.every((f) => text.includes(f + '(')) && !/DELETE FROM/.test(text.replace(/--.*$/gm, '')), fns.join());
  }

  // Tool listing follows the role (the probe editor has edit everywhere, no delete toggles).
  const eTools = await listTools(E), aTools = await listTools(A), vTools = await listTools(V);
  const editOnly = ['delete_newsletter_campaign', 'remove_newsletter_suppression', 'delete_agency_worker_file', 'delete_agency_workplace', 'delete_agency_shift', 'delete_workflow', 'delete_note'];
  check('tools whose app rule needs only edit are listed for the editor', editOnly.every((t) => eTools.includes(t)), editOnly.filter((t) => !eTools.includes(t)).join());
  check('delete_agency_worker and delete_file are hidden without their delete toggle', !eTools.includes('delete_agency_worker') && !eTools.includes('delete_file'), '');
  check('an Admin sees every module delete tool', [...editOnly, 'delete_agency_worker', 'delete_file'].every((t) => aTools.includes(t)), '');
  check('a viewer sees none of them', ![...editOnly, 'delete_agency_worker', 'delete_file'].some((t) => vTools.includes(t)), '');

  // ---------------------------------------------------------------- newsletter campaign
  let r = await call(A, 'create_newsletter_campaign', { name: 'DM campaign one', subject: 'Hi' });
  const camp = r.campaign?.id || r.id;
  check('a campaign was created for the probe', !!camp, JSON.stringify(r));
  check('delete_newsletter_campaign is refused to a viewer', forbidden(await call(V, 'delete_newsletter_campaign', { id: camp })), '');
  sql(`UPDATE newsletter_campaigns SET status='sending' WHERE id=${sq(camp)}`);
  r = await call(E, 'delete_newsletter_campaign', { id: camp });
  check('a campaign that is sending is refused', isErr(r, /sending/i), JSON.stringify(r));
  check('…and it is still there', count('newsletter_campaigns', `id=${sq(camp)} AND deleted_at IS NULL`) === 1, '');
  sql(`UPDATE newsletter_campaigns SET status='draft' WHERE id=${sq(camp)}`);
  r = await call(E, 'delete_newsletter_campaign', { id: camp });
  check('the editor deletes a draft campaign (newsletter edit is all the app needs)', r.success === true && r.deleted?.id === camp && r.deleted?.name === 'DM campaign one', JSON.stringify(r));
  check('…it is soft-deleted, not removed', count('newsletter_campaigns', `id=${sq(camp)} AND deleted_at IS NOT NULL`) === 1, '');
  check('…and an audit line names the MCP key', audit('newsletter.delete', camp) === 1, '');
  check('a deleted campaign is reported as not found', isErr(await call(E, 'delete_newsletter_campaign', { id: camp }), /not found/i), '');

  // ---------------------------------------------------------------- newsletter suppression
  await call(E, 'add_newsletter_suppression', { emails: ['dm-one@probe.test', 'dm-two@probe.test'] });
  check('remove_newsletter_suppression is refused to a viewer', forbidden(await call(V, 'remove_newsletter_suppression', { emails: ['dm-one@probe.test'] })), '');
  r = await call(E, 'remove_newsletter_suppression', { emails: ['DM-One@probe.test', 'dm-nobody@probe.test'] });
  check('the editor removes an address (case-insensitive) and the unknown one is reported', r.success === true && r.removed?.[0] === 'dm-one@probe.test' && r.not_on_list?.length === 1, JSON.stringify(r));
  check('…only that address is gone', count('newsletter_suppressions', `email='dm-one@probe.test'`) === 0 && count('newsletter_suppressions', `email='dm-two@probe.test'`) === 1, '');
  check('…with an audit line', audit('newsletter.suppression_remove', 'dm-one@probe.test') === 1, '');
  check('nothing on the list is an error', isErr(await call(E, 'remove_newsletter_suppression', { emails: ['dm-nobody@probe.test'] }), /suppression list/i), '');
  await call(E, 'remove_newsletter_suppression', { emails: ['dm-two@probe.test'] });

  // ---------------------------------------------------------------- agency
  // The agency tools answer only while the module is on in the workspace settings.
  sql(`UPDATE system_settings SET value = JSON_SET(IFNULL(value,'{}'), '$.disabledModules', JSON_ARRAY()) WHERE \`key\` = 'INTEGRATIONS_CONFIG'`);
  const cl = (await call(A, 'create_client', { name: 'DM Agency Client' })).id;
  const w = (await call(A, 'create_agency_worker', { fullName: 'DM Worker One' }));
  const worker = w.worker?.id || w.id;
  check('an agency worker was created for the probe', !!worker, JSON.stringify(w));
  const sName = 'dmw' + Date.now().toString(16) + '.pdf';
  const fileId = 'agf-dm1', fileId2 = 'agf-dm2';
  mkfile(`private/agency/${sName}`);
  mkfile(`private/agency/x${sName}`);
  sql(`INSERT INTO agency_worker_files (id, worker_id, category, file_name, storage_name) VALUES (${sq(fileId)}, ${sq(worker)}, 'other', 'passport.pdf', ${sq(sName)}), (${sq(fileId2)}, ${sq(worker)}, 'other', 'other.pdf', ${sq('x' + sName)});`);
  const chk = cell(`SELECT id FROM agency_worker_checklists WHERE worker_id=${sq(worker)} LIMIT 1`);
  if (chk) sql(`UPDATE agency_worker_checklists SET file_id=${sq(fileId2)} WHERE id=${sq(chk)}`);

  // file
  check('delete_agency_worker_file is refused to a viewer', forbidden(await call(V, 'delete_agency_worker_file', { id: fileId2 })), '');
  r = await call(E, 'delete_agency_worker_file', { id: fileId2 });
  check('the editor deletes a worker file (agency edit is all the app needs)', r.success === true && r.deleted?.name === 'other.pdf', JSON.stringify(r));
  check('…the row and the file on disk are gone', gone('agency_worker_files', fileId2) && !onDisk(`private/agency/x${sName}`), '');
  check('…the checklist item lost its file link', !chk || cell(`SELECT IFNULL(file_id,'NULL') FROM agency_worker_checklists WHERE id=${sq(chk)}`) === 'NULL', '');
  check('…and an audit line names the MCP key', audit('agency.file_delete', fileId2) === 1, '');
  check('an unknown file is not found', isErr(await call(E, 'delete_agency_worker_file', { id: 'agf-none' }), /not found/i), '');

  // workplace + shift
  r = await call(A, 'upsert_agency_workplace', { companyClientId: cl, name: 'DM Plant' });
  const wp = r.workplace?.id || r.id;
  check('a workplace was created for the probe', !!wp, JSON.stringify(r));
  r = await call(A, 'log_agency_shifts', { shifts: [{ workerId: worker, companyClientId: cl, workplaceId: wp, workDate: '2031-03-10', status: 'worked', hours: 8 }, { workerId: worker, companyClientId: cl, workDate: '2031-04-10', status: 'worked', hours: 8 }] });
  const shifts = rows(`SELECT id, work_date FROM agency_shifts WHERE worker_id=${sq(worker)} ORDER BY work_date`);
  check('two shifts were logged', shifts.length === 2, JSON.stringify(r));
  const [shMar, shApr] = [shifts[0]?.[0], shifts[1]?.[0]];
  sql(`INSERT INTO agency_payments (id, worker_id, period_ym, status) VALUES ('agp-dm1', ${sq(worker)}, '2031-04', 'paid')`);
  check('delete_agency_shift is refused to a viewer', forbidden(await call(V, 'delete_agency_shift', { id: shMar })), '');
  r = await call(E, 'delete_agency_shift', { id: shApr });
  check('a non-admin may not delete a shift in a paid period (Period locked)', isErr(r, /Period locked/), JSON.stringify(r));
  check('…and the shift is still there', !gone('agency_shifts', shApr), '');
  r = await call(A, 'delete_agency_shift', { id: shApr });
  check('an Admin deletes a shift in a paid period', r.success === true && gone('agency_shifts', shApr), JSON.stringify(r));
  r = await call(E, 'delete_agency_shift', { id: shMar });
  check('the editor deletes a shift in an open period', r.success === true && gone('agency_shifts', shMar), JSON.stringify(r));
  check('…with an audit line', audit('agency.shift_delete', shMar) === 1, '');
  check('an unknown shift is not found', isErr(await call(E, 'delete_agency_shift', { id: 'ags-none' }), /not found/i), '');

  sql(`INSERT INTO agency_placements (id, worker_id, company_client_id, workplace_id, status, start_date) VALUES ('agpl-dm1', ${sq(worker)}, ${sq(cl)}, ${sq(wp)}, 'planned', '2031-01-01')`);
  check('delete_agency_workplace is refused to a viewer', forbidden(await call(V, 'delete_agency_workplace', { id: wp })), '');
  r = await call(E, 'delete_agency_workplace', { id: wp });
  check('the editor deletes a workplace (agency edit is all the app needs)', r.success === true && r.deleted?.name === 'DM Plant' && gone('agency_workplaces', wp), JSON.stringify(r));
  check('…the placement that used it is kept', count('agency_placements', `id='agpl-dm1'`) === 1, '');
  check('…with an audit line', audit('agency.workplace_delete', wp) === 1, '');
  check('an unknown workplace is not found', isErr(await call(E, 'delete_agency_workplace', { id: wp }), /not found/i), '');

  // worker
  check('delete_agency_worker needs agency.delete: refused for the editor, naming it', forbidden(await call(E, 'delete_agency_worker', { id: worker })) , '');
  check('…and the worker is still there', !gone('agency_workers', worker), '');
  await withToggle('agency.delete', async () => {
    r = await call(E, 'delete_agency_worker', { id: worker });
    check('with agency.delete the editor deletes the worker', r.success === true && r.deleted?.name === 'DM Worker One' && gone('agency_workers', worker), JSON.stringify(r));
  });
  check('…files on disk and in the table are gone', !onDisk(`private/agency/${sName}`) && count('agency_worker_files', `worker_id=${sq(worker)}`) === 0, '');
  check('…checklist, timeline, placements and payments went with it', ['agency_worker_checklists', 'agency_timeline_events', 'agency_placements', 'agency_payments', 'agency_shifts'].every((t) => count(t, `worker_id=${sq(worker)}`) === 0), '');
  check('…a tombstone is written', count('deleted_records', `entity='agency_workers' AND entity_id=${sq(worker)}`) === 1, '');
  check('…and an audit line names the MCP key', audit('agency.worker_delete', worker) === 1, '');
  check('an unknown worker is not found', isErr(await call(A, 'delete_agency_worker', { id: worker }), /not found/i), '');

  // ---------------------------------------------------------------- workflow
  sql(`INSERT INTO workflows (id, name, trigger_type, nodes_json, edges_json) VALUES ('wf-dm1', 'DM Flow', 'manual', '[]', '[]')`);
  sql(`INSERT INTO workflow_queue (workflow_id, trigger_event_type, payload_json) VALUES ('wf-dm1', 'manual', '{}')`);
  sql(`INSERT INTO workflow_logs (id, workflow_id, execution_log_json) VALUES ('wfl-dm1', 'wf-dm1', '[]')`);
  check('delete_workflow is refused to a viewer', forbidden(await call(V, 'delete_workflow', { id: 'wf-dm1' })), '');
  r = await call(E, 'delete_workflow', { id: 'wf-dm1' });
  check('the editor deletes a workflow (automation edit is all the app needs)', r.success === true && r.deleted?.name === 'DM Flow' && gone('workflows', 'wf-dm1'), JSON.stringify(r));
  check('…its queue and logs went with it', count('workflow_queue', `workflow_id='wf-dm1'`) === 0 && count('workflow_logs', `workflow_id='wf-dm1'`) === 0, '');
  check('…the audit line says how much history went', audit('workflow.delete', 'wf-dm1') === 1 && count('audit_log', `action='workflow.delete' AND detail LIKE '%run logs deleted: 1%' AND detail LIKE '%queued runs dropped: 1%'`) === 1, '');
  check('an unknown workflow is not found', isErr(await call(E, 'delete_workflow', { id: 'wf-dm1' }), /not found/i), '');

  // ---------------------------------------------------------------- note
  const lead = (await call(A, 'create_lead', { name: 'DM Note Lead', status: 'New' })).id;
  sql(`INSERT INTO notes (id, entity_type, entity_id, content, author, created_at, updated_at) VALUES ('note-dm1', 'lead', ${sq(lead)}, 'probe note text', 'x', NOW(), NOW()), ('note-dm2', 'lead', ${sq(lead)}, 'second', 'x', NOW(), NOW())`);
  check('delete_note is refused to a viewer', forbidden(await call(V, 'delete_note', { id: 'note-dm1' })), '');
  // list_notes: the read side, so the AI can find a note by itself.
  const ids = (x) => (Array.isArray(x) ? x.map((n) => n.id) : []);
  r = await call(V, 'list_notes', { entity_type: 'lead', entity_id: lead });
  check('list_notes: a viewer lists the notes of a lead', ids(r).includes('note-dm1') && ids(r).includes('note-dm2') && r.find((n) => n.id === 'note-dm1')?.record_name === 'DM Note Lead' && r[0]?.record_type === 'lead', JSON.stringify(r).slice(0, 300));
  r = await call(E, 'list_notes', { query: 'probe note' });
  check('list_notes: query searches across records', ids(r).includes('note-dm1') && !ids(r).includes('note-dm2'), JSON.stringify(r).slice(0, 300));
  check('list_notes: entity_type without entity_id is refused', isErr(await call(E, 'list_notes', { entity_type: 'lead' }), /together/), '');
  {
    const nproj = (await call(A, 'create_project', { name: 'DM Note Project' })).id;
    sql(`INSERT INTO notes (id, entity_type, entity_id, content, author, created_at, updated_at) VALUES ('note-dm3', 'project', ${sq(nproj)}, 'hidden project note', 'x', NOW(), NOW())`);
    const savedRoles = cell("SELECT value FROM system_settings WHERE `key` = 'ROLES_RBAC'");
    toggle('projects.view_all', 'nothing');
    try {
      check('list_notes: without projects.view_all the note of a project the caller is not on stays hidden', !ids(await call(E, 'list_notes', { query: 'hidden project note' })).includes('note-dm3')
        && !ids(await call(E, 'list_notes', { entity_type: 'project', entity_id: nproj })).includes('note-dm3'), '');
      await withToggle('projects.delete', async () => {
        check('…and delete_note cannot reach it (not found)', isErr(await call(E, 'delete_note', { id: 'note-dm3' }), /not found/i) && !gone('notes', 'note-dm3'), '');
      });
    } finally {
      sql(`UPDATE system_settings SET value = ${sq(savedRoles)} WHERE \`key\` = 'ROLES_RBAC'`);
    }
    check('list_notes: with projects.view_all the project note is listed', ids(await call(E, 'list_notes', { entity_type: 'project', entity_id: nproj })).includes('note-dm3'), '');
    sql(`DELETE FROM notes WHERE id = 'note-dm3'`);
  }
  r = await call(E, 'delete_note', { id: 'note-dm1' });
  check('without leads.delete the editor may not delete a lead note', isErr(r, /leads\.delete/), JSON.stringify(r));
  check('…and the note is still there', !gone('notes', 'note-dm1'), '');
  await withToggle('leads.delete', async () => {
    r = await call(E, 'delete_note', { id: 'note-dm1' });
    check('with leads.delete the editor deletes the note', r.success === true && gone('notes', 'note-dm1') && r.deleted?.name === 'probe note text', JSON.stringify(r));
  });
  check('…with an audit line', audit('note.delete', 'note-dm1') === 1, '');
  check('an Admin deletes a note without any toggle', (await call(A, 'delete_note', { id: 'note-dm2' })).success === true && gone('notes', 'note-dm2'), '');
  check('a missing note is not found for MCP', isErr(await call(A, 'delete_note', { id: 'note-dm2' }), /not found/i), '');

  // ---------------------------------------------------------------- file
  const att = (n) => JSON.stringify([{ name: n, size: '1 KB', path: '/uploads/' + n }]);
  mkfile('dm_offer.pdf');
  mkfile('dm_extra.pdf');
  sql(`INSERT INTO timeline_events (id, lead_id, type, timestamp, title, file_name, file_size, file_type, attachments_json) VALUES ('te-dm1', ${sq(lead)}, 'offer', NOW(), 'Offer', 'dm_offer.pdf', '1 KB', 'offer', ${sq(JSON.stringify([{ name: 'dm_offer.pdf', size: '1 KB', path: '/uploads/dm_offer.pdf' }, { name: 'dm_extra.pdf', size: '2 KB', path: '/uploads/dm_extra.pdf' }]))})`);
  const fileArgs = { source: 'lead', id: lead, event_id: 'te-dm1', file_name: 'dm_offer.pdf' };
  r = await call(E, 'delete_file', fileArgs);
  check('delete_file needs files.delete: refused for the editor', forbidden(r), JSON.stringify(r));
  check('…and the file is still on disk', onDisk('dm_offer.pdf'), '');
  await withToggle('files.delete', async () => {
    r = await call(E, 'delete_file', { ...fileArgs, file_name: 'dm_nothing.pdf' });
    check('a name the entry does not carry is not found', isErr(r, /no file with this name/i), JSON.stringify(r));
    r = await call(E, 'delete_file', fileArgs);
    check('with files.delete the editor deletes a timeline file', r.success === true && r.deleted?.name === 'dm_offer.pdf', JSON.stringify(r));
    check('…it is gone from disk, the other file stays', !onDisk('dm_offer.pdf') && onDisk('dm_extra.pdf'), '');
    check('…the entry stays and its file fields follow the remaining file', cell(`SELECT CONCAT(file_name,'|',JSON_LENGTH(attachments_json),'|',JSON_UNQUOTE(JSON_EXTRACT(attachments_json,'$[0].name')))`.replace('CONCAT(', 'CONCAT(') + ` FROM timeline_events WHERE id='te-dm1'`) === 'dm_extra.pdf|1|dm_extra.pdf', '');
    check('…an audit line names the MCP key', audit('file.delete', 'dm_offer.pdf') === 1, '');
    r = await call(E, 'delete_file', { ...fileArgs, file_name: 'dm_extra.pdf' });
    check('deleting the last file leaves the entry with no file', r.success === true && cell(`SELECT CONCAT(IFNULL(file_name,'NULL'),'|',IFNULL(attachments_json,'NULL')) FROM timeline_events WHERE id='te-dm1'`) === 'NULL|NULL' && count('timeline_events', `id='te-dm1'`) === 1, JSON.stringify(r));
    check('a lead that does not exist is not found', isErr(await call(E, 'delete_file', { ...fileArgs, id: 'no-such-lead' }), /not found/i), '');
    check('employee documents are refused', isErr(await call(E, 'delete_file', { source: 'employee', id: 'x', file_name: 'y' }), /source/), '');
    // The module split: a client record needs clients view (the probe editor has it), so use a role-less check via source rules only.
    // Path traversal: the stored name is never trusted, only its base name reaches the disk.
    mkfile('dm_victim.txt'); // inside uploads/: reached by its base name, as the endpoint always did
    dk('exec', WEB, 'sh', '-c', `echo x > ${UP}/../dm_outside.txt`); // outside uploads/: must survive
    sql(`INSERT INTO timeline_events (id, lead_id, type, timestamp, title, attachments_json) VALUES ('te-dm2', ${sq(lead)}, 'note', NOW(), 'Trick', ${sq(JSON.stringify([{ name: 'trick.pdf', size: '1', path: '/uploads/../../dm_victim.txt' }]))})`);
    r = await call(E, 'delete_file', { source: 'lead', id: lead, event_id: 'te-dm2', file_name: 'trick.pdf' });
    check('a stored path with ../ only ever reaches a file inside uploads/', r.success === true && !onDisk('dm_victim.txt') && onDisk('../dm_outside.txt'), JSON.stringify(r));
    mkfile('emp_contract_1_dm.pdf');
    sql(`INSERT INTO timeline_events (id, lead_id, type, timestamp, title, attachments_json) VALUES ('te-dm3', ${sq(lead)}, 'note', NOW(), 'Contract', ${sq(att('emp_contract_1_dm.pdf'))})`);
    r = await call(E, 'delete_file', { source: 'lead', id: lead, event_id: 'te-dm3', file_name: 'emp_contract_1_dm.pdf' });
    check('an emp_contract_* file needs employees.files too (refused), and nothing is detached', isErr(r, /permission/i) && onDisk('emp_contract_1_dm.pdf') && count('timeline_events', `id='te-dm3' AND attachments_json IS NOT NULL`) === 1, JSON.stringify(r));
  });
  const proj = (await call(A, 'create_project', { name: 'DM File Project' })).id;
  mkfile('dm_proj.pdf');
  sql(`UPDATE projects SET custom_files_json=${sq(JSON.stringify([{ id: 'slot1', label: 'Contracts', files: [{ name: 'dm_proj.pdf', size: '1 KB', path: '/uploads/dm_proj.pdf' }] }]))} WHERE id=${sq(proj)}`);
  r = await call(A, 'delete_file', { source: 'project', id: proj, file_name: 'dm_proj.pdf', slot: 'Contracts' });
  check('an Admin deletes a project file; it leaves disk and the slot', r.success === true && !onDisk('dm_proj.pdf') && cell(`SELECT JSON_LENGTH(custom_files_json, '$[0].files') FROM projects WHERE id=${sq(proj)}`) === '0', JSON.stringify(r));
}
