// The server half of every scenario, over plain HTTP (no browser): if one of these fails the scenario could not mean
// anything, whatever the client does. Runs before the browser scenarios, and alone with --no-browser.
import { leadRecord, projectRecord, ticketRecord } from './seed.mjs';

export async function preflight({ stack, admin, editor, check }) {
  const id = (label) => `e2e-pre-${label}-${Date.now().toString(36)}`;

  // A stale save of a record is refused, a fresh one is accepted, and a timeline event of another tab survives (scenarios 1, 2).
  const pid = id('project');
  let pull = await admin.pull();
  await admin.post({ baseSyncedAt: pull.serverTime, projects: [projectRecord(pid, 'Preflight project')] });
  pull = await admin.pull();
  const version = pull.recordVersions?.projects?.[pid];
  const rec = pull.projects.find((p) => p.id === pid);
  const ev = { id: `${pid}-te1`, type: 'note', timestamp: '2026-12-01 10:00:00', title: 'Written by B', content: '', data: {} };
  const b = await editor.post({ baseSyncedAt: pull.serverTime, recordBase: { projects: { [pid]: version } }, projects: [{ ...rec, timeline: [ev] }] });
  check('a save carrying the pulled version is accepted and answers the next version', b.body?.success === true && b.body?.recordVersions?.projects?.[pid] > version, JSON.stringify(b.body)?.slice(0, 200));
  const stale = await admin.post({ baseSyncedAt: pull.serverTime, recordBase: { projects: { [pid]: version } }, projects: [{ ...rec, name: 'Stale rename' }] });
  const after = (await admin.pull()).projects.find((p) => p.id === pid);
  check('the same save with the old version is refused and changes nothing', (stale.body?.conflicts?.projects || []).includes(pid) && after.name === 'Preflight project' && (after.timeline || []).some((e) => e.id === ev.id), JSON.stringify(stale.body?.conflicts));

  // An api/* call bumps the record and says so in a header (scenario 4).
  const scope = await admin.json('/api/project_scope_action.php', { method: 'POST', body: JSON.stringify({ projectId: pid, action: 'approve' }) });
  const announced = scope.headers.get('x-record-versions') || '';
  check('the scope action answers 200 and announces the bumped project in X-Record-Versions', scope.status === 200 && announced.includes(pid), `status=${scope.status} header=${announced}`);

  // The public widget accepts a customer follow-up (scenario 6).
  const tid = id('ticket');
  const key = `e2ekey${Date.now().toString(36)}`;
  pull = await admin.pull();
  await admin.post({ baseSyncedAt: pull.serverTime, tickets: [ticketRecord(tid, 'Preflight ticket', { projectId: pid })] });
  stack.sql(`UPDATE projects SET ticket_widget_enabled = 1, ticket_public_hash = '${key}', ticket_allowed_domains = '["localhost"]' WHERE id = '${pid}'`);
  const res = await fetch(`${stack.webUrl}/api/ticket_widget.php`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
    body: JSON.stringify({ action: 'followup', projectId: pid, key, ticketId: tid, body: 'Customer follow-up', authorName: 'Customer', authorEmail: 'customer@e2e.test' }),
  });
  const widget = await res.json().catch(() => ({}));
  check('the public widget stores a customer follow-up on the ticket', res.ok && widget.success !== false && stack.sql(`SELECT COUNT(*) FROM ticket_messages WHERE ticket_id = '${tid}' AND author_type = 'client'`) === '1', `${res.status} ${JSON.stringify(widget)?.slice(0, 200)}`);
  // ... and an agent's later save, whose list lacks it and whose clock is newer than it, keeps it (the fix of review item 4).
  const clock = (await admin.pull()).serverTime;
  const keep = await admin.post({ baseSyncedAt: clock, syncProtocol: 2, tickets: [ticketRecord(tid, 'Preflight ticket, edited', { projectId: pid })] });
  check('a save whose ticket list lacks the customer message does not delete it', keep.body?.success === true && stack.sql(`SELECT COUNT(*) FROM ticket_messages WHERE ticket_id = '${tid}' AND author_type = 'client'`) === '1', JSON.stringify(keep.body)?.slice(0, 200));

  // Two creators at the same moment (scenario 7).
  const [a, c] = [id('lead-a'), id('lead-b')];
  const base = (await admin.pull()).serverTime;
  const [ra, rc] = await Promise.all([admin.post({ baseSyncedAt: base, leads: [leadRecord(a, 'Lead A')] }), editor.post({ baseSyncedAt: base, leads: [leadRecord(c, 'Lead B')] })]);
  check('two saves that create a record at the same moment both succeed', ra.body?.success === true && rc.body?.success === true && stack.sql(`SELECT COUNT(*) FROM leads WHERE id IN ('${a}', '${c}')`) === '2', JSON.stringify([ra.status, rc.status]));

  // A request with no recordBase still saves (scenario 8).
  pull = await admin.pull();
  const old = await admin.post({ baseSyncedAt: pull.serverTime, projects: [{ ...pull.projects.find((p) => p.id === pid), name: 'Old-style rename' }] });
  check('a request without recordBase is not refused', old.body?.success === true && !(old.body?.conflicts?.projects || []).length && stack.sql(`SELECT name FROM projects WHERE id = '${pid}'`) === 'Old-style rename', JSON.stringify(old.body)?.slice(0, 200));
}
