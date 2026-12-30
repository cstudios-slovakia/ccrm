/**
 * Probe group "deletes_tasks": MCP delete tools of the tasks area (docs/MCP-DELETES.md): time entries,
 * task comments and files, weekly plan cards, recurring task templates, custom calendars and events.
 * Same context object as deletes.mjs. Each tool goes through a function of
 * public/api/record_delete_tasks_lib.php, which the app endpoints call too.
 */
import { readFileSync } from 'node:fs';

export async function deleteChecksTasks({ tokens, call, listTools, check, section, sql, cell, rows, sq, isErr, forbidden, apiDir }) {
  section('MCP deletes: tasks');
  const A = tokens.admin, E = tokens.editor, V = tokens.viewer;
  const gone = (table, id) => cell(`SELECT COUNT(*) FROM ${table} WHERE id=${sq(id)}`) === '0';
  const tomb = (table, id) => cell(`SELECT COUNT(*) FROM deleted_records WHERE entity=${sq(table)} AND entity_id=${sq(id)}`) === '1';
  const audit = (action, like) => cell(`SELECT COUNT(*) FROM audit_log WHERE action=${sq(action)} AND detail LIKE ${sq('%' + like + '%')} AND detail LIKE '[via %'`) === '1';
  const setPerm = (key, level) => sql(`UPDATE system_settings SET value = JSON_SET(value, '$[3].permissions."${key}"', '${level}') WHERE \`key\` = 'ROLES_RBAC';`);

  // Source: thin wrappers over the app's own functions; no DELETE of their own.
  const src = readFileSync(apiDir + 'mcp_ext_deletes_tasks.php', 'utf8');
  check('the tasks delete tools call the shared app functions', ['ccrm_delete_time_entry_for_user', 'ccrm_delete_task_comment_for_user', 'ccrm_delete_task_file_for_user', 'ccrm_delete_weekly_plan_card_for_user', 'ccrm_delete_recurring_task_for_user', 'ccrm_delete_custom_calendar_for_user', 'ccrm_delete_calendar_event_for_user'].every((f) => src.includes(f + '(')), '');
  for (const [file, fn] of [['time_entries.php', 'ccrm_delete_time_entry_for_user'], ['task_activity.php', 'ccrm_delete_task_comment_for_user'], ['task_files.php', 'ccrm_delete_task_file_for_user'], ['weekly_plan.php', 'ccrm_delete_weekly_plan_card_for_user'], ['custom_calendars.php', 'ccrm_delete_custom_calendar_for_user']]) {
    check(`the app endpoint ${file} uses ${fn}`, readFileSync(apiDir + file, 'utf8').includes(fn + '('), '');
  }

  // Listing follows the role.
  const eTools = await listTools(E);
  const names = ['delete_time_entry', 'delete_task_comment', 'delete_task_file', 'delete_weekly_plan_card', 'delete_custom_calendar', 'delete_calendar_event'];
  check('the editor (edit, no delete toggles) sees the edit-gated tools', names.every((t) => eTools.includes(t)), '');
  check('delete_recurring_task is hidden without tasks.delete', !eTools.includes('delete_recurring_task'), '');
  const vTools = await listTools(V);
  check('a viewer sees none of the tasks delete tools', ![...names, 'delete_recurring_task'].some((t) => vTools.includes(t)), '');
  const aTools = await listTools(A);
  check('an Admin sees all seven', [...names, 'delete_recurring_task'].every((t) => aTools.includes(t)), '');
  { const rv = await call(V, 'delete_time_entry', { id: 'x' }); check('a viewer is refused a call', forbidden(rv), JSON.stringify(rv)); }

  // ---- time entries
  const teDate = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
  let r = await call(E, 'log_time_entry', { entry_date: teDate, duration_minutes: 20, description: 'D editor entry' });
  const te1 = r.entry?.id;
  check('setup: the editor logs a time entry', Boolean(te1), JSON.stringify(r).slice(0, 200));
  r = await call(A, 'log_time_entry', { entry_date: teDate, duration_minutes: 10, description: 'D admin entry' });
  const te2 = r.entry?.id;
  r = await call(E, 'delete_time_entry', { id: te2 });
  check("the editor cannot delete someone else's entry (no time_tracking_team)", isErr(r, /time_tracking_team/) && cell(`SELECT deleted_at IS NULL FROM time_entries WHERE id=${sq(te2)}`) === '1', JSON.stringify(r));
  check('an unknown entry is not found', isErr(await call(E, 'delete_time_entry', { id: 'no-such-entry' }), /not found/i), '');
  sql(`UPDATE time_entries SET approval_status='approved' WHERE id=${sq(te1)};`);
  r = await call(E, 'delete_time_entry', { id: te1 });
  check('an approved (locked) entry is refused for a non-admin', isErr(r, /locked/i) && cell(`SELECT deleted_at IS NULL FROM time_entries WHERE id=${sq(te1)}`) === '1', JSON.stringify(r));
  sql(`UPDATE time_entries SET approval_status=NULL WHERE id=${sq(te1)};`);
  r = await call(E, 'delete_time_entry', { id: te1 });
  check('the owner deletes their own entry (soft delete)', r.success === true && cell(`SELECT deleted_at IS NOT NULL FROM time_entries WHERE id=${sq(te1)}`) === '1', JSON.stringify(r));
  check('…and an audit line names the MCP key', audit('time_entry.delete', te1), '');
  check('…the entry is gone from list_time_entries', !(await call(A, 'list_time_entries', { from: teDate, to: teDate })).some?.((x) => x.id === te1), '');
  // Admin: the locked override goes through and is audited; another user's entry is audited.
  sql(`UPDATE time_entries SET approval_status='approved' WHERE id=${sq(te2)};`);
  r = await call(A, 'delete_time_entry', { id: te2 });
  check('an Admin deletes a locked entry', r.success === true && cell(`SELECT deleted_at IS NOT NULL FROM time_entries WHERE id=${sq(te2)}`) === '1', JSON.stringify(r));
  check('…the lock override is audited', cell(`SELECT COUNT(*) FROM audit_log WHERE action='time_entry.lock_override' AND detail LIKE ${sq('%' + te2 + '%')}`) === '1', '');
  const teDate2 = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);
  r = await call(E, 'log_time_entry', { entry_date: teDate2, duration_minutes: 5, description: 'D editor entry 2' });
  const te3 = r.entry?.id;
  r = await call(A, 'delete_time_entry', { id: te3 });
  check("an Admin deleting another user's entry is audited with who it belonged to", r.success === true && audit('time_entry.delete', 'of user'), JSON.stringify(r));

  // ---- task comments
  r = await call(A, 'create_task', { title: 'D comment task', deadline: '2031-01-01', owner: 'Probe Editor' });
  const t1 = r.id;
  r = await call(A, 'add_task_comment', { task_id: t1, comment: 'D admin comment' });
  r = await call(E, 'add_task_comment', { task_id: t1, comment: 'D editor comment' });
  const comments = rows(`SELECT id, author_name FROM task_activities WHERE task_id=${sq(t1)} AND kind='comment' ORDER BY id`);
  const cAdmin = comments.find((x) => x[1] === 'Probe Admin')?.[0];
  const cEditor = comments.find((x) => x[1] === 'Probe Editor')?.[0];
  check('setup: two comments on the task', Boolean(cAdmin && cEditor), JSON.stringify(comments));
  const count = () => cell(`SELECT comment_count FROM tasks WHERE id=${sq(t1)}`);
  const before = count();
  r = await call(E, 'delete_task_comment', { task_id: t1, comment_id: Number(cAdmin) });
  check("a comment of someone else is refused for the editor (author or Admin only)", isErr(r, /author/i) && cell(`SELECT deleted_at IS NULL FROM task_activities WHERE id=${cAdmin}`) === '1', JSON.stringify(r));
  check('a comment id that is not a number is refused', isErr(await call(E, 'delete_task_comment', { task_id: t1, comment_id: 'abc' }), /numeric/), '');
  check('an unknown comment is not found', isErr(await call(E, 'delete_task_comment', { task_id: t1, comment_id: 999999 }), /not found/i), '');
  r = await call(E, 'delete_task_comment', { task_id: t1, comment_id: Number(cEditor) });
  check('the author deletes their own comment (soft)', r.success === true && cell(`SELECT deleted_at IS NOT NULL FROM task_activities WHERE id=${cEditor}`) === '1', JSON.stringify(r));
  check('…the comment count goes down', Number(count()) === Number(before) - 1, `${before} -> ${count()}`);
  check('…an audit line names the MCP key', audit('task_comment.delete', t1), '');
  r = await call(A, 'delete_task_comment', { task_id: t1, comment_id: Number(cAdmin) });
  check("an Admin deletes the other comment", r.success === true && cell(`SELECT deleted_at IS NOT NULL FROM task_activities WHERE id=${cAdmin}`) === '1', JSON.stringify(r));
  r = await call(A, 'create_task', { title: 'D hidden task', deadline: '2031-01-01' });
  const tHidden = r.id;
  await call(A, 'add_task_comment', { task_id: tHidden, comment: 'D hidden comment' });
  const cHidden = cell(`SELECT id FROM task_activities WHERE task_id=${sq(tHidden)} AND kind='comment' LIMIT 1`);
  r = await call(E, 'delete_task_comment', { task_id: tHidden, comment_id: Number(cHidden) });
  check('a task the editor cannot see is refused', isErr(r, /permission/i) && cell(`SELECT deleted_at IS NULL FROM task_activities WHERE id=${cHidden}`) === '1', JSON.stringify(r));

  // ---- task files (rows only: the stored file is optional, the app unlinks it when present)
  const addFile = (id, by) => sql(`INSERT INTO task_files (id, task_id, file_name, mime_type, size_bytes, storage_name, uploaded_by) VALUES (${sq(id)}, ${sq(t1)}, ${sq(id + '.txt')}, 'text/plain', 3, ${sq('tf_' + '0'.repeat(24 - id.length) + id + '.bin')}, ${sq(by)});
    UPDATE tasks SET file_count = (SELECT COUNT(*) FROM task_files WHERE task_id=${sq(t1)} AND deleted_at IS NULL) WHERE id=${sq(t1)};`);
  addFile('dfa1', 'Probe Admin');
  addFile('dfe1', 'Probe Editor');
  r = await call(E, 'delete_task_file', { task_id: t1, file_id: 'dfa1' });
  check('a file of someone else is refused for the editor (uploader or Admin only)', isErr(r, /uploader/i) && cell(`SELECT deleted_at IS NULL FROM task_files WHERE id='dfa1'`) === '1', JSON.stringify(r));
  check('an unknown file is not found', isErr(await call(E, 'delete_task_file', { task_id: t1, file_id: 'nope' }), /not found/i), '');
  r = await call(E, 'delete_task_file', { task_id: t1, file_id: 'dfe1' });
  check('the uploader deletes their own file (soft)', r.success === true && cell(`SELECT deleted_at IS NOT NULL FROM task_files WHERE id='dfe1'`) === '1', JSON.stringify(r));
  check('…the file count is recomputed', cell(`SELECT file_count FROM tasks WHERE id=${sq(t1)}`) === '1', cell(`SELECT file_count FROM tasks WHERE id=${sq(t1)}`));
  check('…an activity row records it', cell(`SELECT COUNT(*) FROM task_activities WHERE task_id=${sq(t1)} AND event_type='file_deleted'`) === '1', '');
  check('…an audit line names the MCP key', audit('task_file.delete', 'dfe1'), '');
  r = await call(A, 'delete_task_file', { task_id: t1, file_id: 'dfa1' });
  check('an Admin deletes the other file', r.success === true && cell(`SELECT file_count FROM tasks WHERE id=${sq(t1)}`) === '0', JSON.stringify(r));

  // ---- weekly plan cards
  r = await call(E, 'create_weekly_plan_card', { date: '2026-12-07', content: 'D weekly card', color: 'blue' });
  const card = r.id;
  setPerm('tasks.weekly_plan', 'view');
  try {
    check('the weekly plan tool is hidden at view level', !(await listTools(E)).includes('delete_weekly_plan_card'), '');
    check('…and refused', forbidden(await call(E, 'delete_weekly_plan_card', { id: card })) && !gone('weekly_plan_cards', card), '');
  } finally {
    setPerm('tasks.weekly_plan', 'edit');
  }
  r = await call(E, 'delete_weekly_plan_card', { id: card });
  check('with tasks.weekly_plan edit the card is deleted (hard)', r.success === true && gone('weekly_plan_cards', card), JSON.stringify(r));
  check('…a tombstone is written and an audit line names the key', tomb('weekly_plan_cards', card) && audit('weekly_plan_card.delete', card), '');
  check('an unknown card is not found', isErr(await call(E, 'delete_weekly_plan_card', { id: 'no-card' }), /not found/i), '');

  // ---- recurring task templates
  r = await call(E, 'create_recurring_task', { title: 'D recurring', frequency: 'weekly', start_date: '2031-01-06', owner: 'Probe Editor' });
  const rec = r.id;
  check('setup: the editor creates a recurring template', Boolean(rec), JSON.stringify(r).slice(0, 200));
  r = await call(E, 'delete_recurring_task', { id: rec });
  check('delete_recurring_task needs the tasks.delete toggle on top of edit', forbidden(r) && cell(`SELECT COUNT(*) FROM tasks WHERE id=${sq(rec)}`) === '1', JSON.stringify(r));
  setPerm('tasks.delete', 'edit');
  try {
    check('with tasks.delete the tool is listed', (await listTools(E)).includes('delete_recurring_task'), '');
    r = await call(A, 'create_recurring_task', { title: 'D recurring admin', frequency: 'weekly', start_date: '2031-01-06', owner: 'Probe Admin' });
    const recA = r.id;
    check("a template the editor cannot see is not found", isErr(await call(E, 'delete_recurring_task', { id: recA }), /not found/i) && gone('tasks', recA) === false, '');
    check('a normal task id is not a recurring template', isErr(await call(E, 'delete_recurring_task', { id: t1 }), /not found/i), '');
    r = await call(E, 'delete_recurring_task', { id: rec });
    check('the template is deleted', r.success === true && gone('tasks', rec), JSON.stringify(r));
    check('…a tombstone is written and an audit line names the key', tomb('tasks', rec) && audit('recurring_task.delete', rec), '');
    check('Admin deletes the other template', (await call(A, 'delete_recurring_task', { id: recA })).success === true && gone('tasks', recA), '');
  } finally {
    setPerm('tasks.delete', 'nothing');
  }

  // ---- custom calendars and events (rows are made directly: no tool creates them)
  const mkCal = (id) => sql(`INSERT INTO custom_calendars (id, name, color) VALUES (${sq(id)}, ${sq('D cal ' + id)}, '#6366f1');
    INSERT INTO custom_calendar_events (id, calendar_id, title, start_date, end_date) VALUES (${sq(id + '-e1')}, ${sq(id)}, 'D event 1', '2031-01-01', '2031-01-01'), (${sq(id + '-e2')}, ${sq(id)}, 'D event 2', '2031-01-02', '2031-01-02');`);
  mkCal('dcal1');
  {
    const cals = await call(V, 'list_custom_calendars', {});
    check('list_custom_calendars: a viewer lists calendars with their event count', Array.isArray(cals) && cals.find((c) => c.id === 'dcal1')?.event_count === 2, JSON.stringify(cals).slice(0, 300));
    let ev = await call(V, 'list_calendar_events', { calendar_id: 'dcal1' });
    check('list_calendar_events: events of one calendar in date order', Array.isArray(ev) && ev.map((e) => e.id).join(',') === 'dcal1-e1,dcal1-e2' && ev[0].calendar_name === 'D cal dcal1', JSON.stringify(ev).slice(0, 300));
    ev = await call(V, 'list_calendar_events', { calendar_id: 'dcal1', from: '2031-01-02', to: '2031-01-31' });
    check('list_calendar_events: a date range keeps only overlapping events', Array.isArray(ev) && ev.map((e) => e.id).join(',') === 'dcal1-e2', JSON.stringify(ev).slice(0, 300));
    ev = await call(V, 'list_calendar_events', { query: 'D event 1' });
    check('list_calendar_events: query searches the title', Array.isArray(ev) && ev.some((e) => e.id === 'dcal1-e1') && !ev.some((e) => e.id === 'dcal1-e2'), '');
  }
  setPerm('tasks', 'view');
  try {
    check('calendar delete tools are hidden at view level', !(await listTools(E)).some((t) => /^delete_(custom_calendar|calendar_event)$/.test(t)), '');
    check('…and refused', forbidden(await call(E, 'delete_calendar_event', { id: 'dcal1-e1' })) && cell(`SELECT deleted_at IS NULL FROM custom_calendar_events WHERE id='dcal1-e1'`) === '1', '');
  } finally {
    setPerm('tasks', 'edit');
  }
  r = await call(E, 'delete_calendar_event', { id: 'dcal1-e1' });
  check('an event is soft-deleted', r.success === true && cell(`SELECT deleted_at IS NOT NULL FROM custom_calendar_events WHERE id='dcal1-e1'`) === '1' && cell(`SELECT deleted_at IS NULL FROM custom_calendar_events WHERE id='dcal1-e2'`) === '1', JSON.stringify(r));
  check('…a tombstone and an audit line are written (the old 500 is fixed)', tomb('custom_calendar_events', 'dcal1-e1') && audit('custom_calendar_event.delete', 'dcal1-e1'), '');
  check('an unknown event is not found', isErr(await call(E, 'delete_calendar_event', { id: 'dcal1-e1' }), /not found/i), '');
  r = await call(E, 'delete_custom_calendar', { id: 'dcal1' });
  check('deleted events and calendars are not listed', !(await call(E, 'list_calendar_events', { calendar_id: 'dcal1' })).some?.((e) => e.id === 'dcal1-e1'), '');
  check('a calendar is soft-deleted with all its events', r.success === true
    && cell(`SELECT deleted_at IS NOT NULL FROM custom_calendars WHERE id='dcal1'`) === '1'
    && cell(`SELECT COUNT(*) FROM custom_calendar_events WHERE calendar_id='dcal1' AND deleted_at IS NULL`) === '0', JSON.stringify(r));
  check('…a tombstone and an audit line are written', tomb('custom_calendars', 'dcal1') && audit('custom_calendar.delete', 'dcal1'), '');
  check('an unknown calendar is not found', isErr(await call(E, 'delete_custom_calendar', { id: 'dcal1' }), /not found/i), '');
}
