// The eight scenarios of the two-tab test (docs/TESTING.md, "Two-tab end-to-end test"). Tab A is always a real
// browser page driving the real client; tab B is a second browser context (its own session) whose edits are made
// through the UI where that is a stable flow (the project rename) and through its session's own requests otherwise.
// Every assertion looks at the database (SQL, or a pull of the server), not only at the screen.
import { ticketRecord, leadRecord, projectRecord, PASSWORD, USERS } from './seed.mjs';

const NOT_SAVED = /Some changes were not saved|Niektoré zmeny sa na serveri neuložili|Néhány módosítás nem került/;
const RENAME_BUTTON = /Rename project|Premenovať projekt|Projekt átnevezése/;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(fn, { timeout = 30_000, interval = 250, what = 'condition' } = {}) {
  const t0 = Date.now();
  let last;
  for (;;) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    if (Date.now() - t0 > timeout) throw new Error(`timed out waiting for ${what}${last instanceof Error ? ` (${last.message})` : ''}`);
    await sleep(interval);
  }
}

const assert = (cond, message) => { if (!cond) throw new Error(message); };

/** One scenario's world: the stack, the two API clients, a way to open tabs. */
export function makeWorld({ stack, browser, admin, editor, tag, headed }) {
  const tabs = [];
  let counter = 0;
  const uniq = (label) => `${label}-${tag}-${++counter}-${Date.now().toString(36)}`;

  /** A browser context signed in as this user (the session cookie comes from the login API, the app adopts it), with a toast counter and request log. */
  async function openTab(user, startHash) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    const login = await context.request.post(`${stack.appUrl}/api/login.php`, { data: { email: user.email, password: PASSWORD } });
    assert(login.ok(), `browser login of ${user.email} failed (${login.status()})`);
    await context.addInitScript((source) => {
      window.__notSaved = 0;
      // Count the message where the app raises it too: a toast that reuses a node is invisible to addedNodes.
      Object.defineProperty(window, 'showToast', { configurable: true, get() { return window.__showToast; }, set(fn) { window.__showToast = (...args) => { try { if (new RegExp(source).test(String(args[0]))) window.__notSaved++; } catch {} return fn(...args); }; } });
      const re = new RegExp(source);
      new MutationObserver((muts) => {
        for (const m of muts) for (const n of m.addedNodes) if (re.test(n.textContent || '')) window.__notSaved++;
      }).observe(document, { childList: true, subtree: true });
    }, NOT_SAVED.source);
    const page = await context.newPage();
    const tab = { user, context, page, blockGets: false, abortNextSave: false, saves: [], consoleErrors: [] };
    page.on('pageerror', (e) => tab.consoleErrors.push(String(e.message)));
    page.on('response', async (res) => {
      const req = res.request();
      if (req.method() !== 'POST' || !new URL(res.url()).pathname.endsWith('/sync.php')) return;
      let body = null;
      try { body = await res.json(); } catch { /* aborted or not JSON */ }
      tab.saves.push({ status: res.status(), conflicts: body?.conflicts || {}, hadBase: /"recordBase"/.test(req.postData() || ''), at: Date.now() });
    });
    await page.route((url) => url.pathname.endsWith('/sync.php'), async (route) => {
      const method = route.request().method();
      if (method === 'GET' && tab.blockGets) return route.abort('failed'); // this tab does not see the other one's edit (no poll, no pull)
      if (method === 'POST' && tab.abortNextSave) {
        tab.abortNextSave = false;
        await route.fetch(); // the request reaches the server and is committed ...
        return route.abort('failed'); // ... and the tab never reads the answer
      }
      return route.fallback();
    });
    await page.goto(`${stack.appUrl}/#${startHash}`);
    tabs.push(tab);
    return tab;
  }

  const toasts = (tab) => tab.page.evaluate(() => window.__notSaved || 0);
  const dbProject = (id) => stack.sql(`SELECT name FROM projects WHERE id = '${id}'`);
  const pulledProject = async (id) => (await admin.pull()).projects?.find((p) => p.id === id);
  const areaOf = async (id) => { const v = (await pulledProject(id))?.data?.['attr-area']; return v == null ? null : Number(v); };

  /** A project of this scenario's own (so scenarios never share a record), made by the admin. */
  async function makeProject(label, over = {}) {
    const id = `e2e-${uniq(label)}`;
    const name = `Project ${label} ${tag}`;
    const first = await admin.pull();
    const r = await admin.post({ baseSyncedAt: first.serverTime, projects: [projectRecord(id, name, over)] });
    assert(r.body?.success === true, `could not create the project: ${JSON.stringify(r.body)?.slice(0, 200)}`);
    return { id, name };
  }

  async function openProject(tab, project) {
    await tab.page.goto(`${stack.appUrl}/#projects`);
    await dismissOverlays(tab.page);
    await tab.page.getByText(project.name).first().click({ timeout: 30_000 });
    await tab.page.getByTestId('project-save-state').waitFor({ timeout: 30_000 });
  }

  const rename = async (tab, name) => {
    await tab.page.getByRole('button', { name: RENAME_BUTTON }).click();
    const input = tab.page.locator('h2 input');
    await input.fill(name);
    await input.press('Enter');
  };
  const setArea = async (tab, value) => {
    const input = tab.page.locator('input[type="number"]').first();
    await input.fill(String(value));
    await input.press('Tab');
  };
  const nextSave = (tab) => tab.page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/sync.php'), { timeout: 30_000 }).catch(() => null);

  async function closeAll() {
    for (const tab of tabs.splice(0)) await tab.context.close().catch(() => {});
  }

  return { openTab, toasts, dbProject, pulledProject, areaOf, makeProject, openProject, rename, setArea, nextSave, closeAll, uniq, tabs, admin, editor, stack, headed };
}

async function dismissOverlays(page) {
  // A first-run tip or news dialog would cover the page; close what looks like one, once.
  for (const name of [/^(Skip|Close|Got it|Later|Dismiss|Not now|Preskočiť|Zavrieť|Rozumiem|Neskôr|Bezárás|Értem|Később)$/i]) {
    const btn = page.getByRole('button', { name }).first();
    if (await btn.isVisible({ timeout: 800 }).catch(() => false)) await btn.click().catch(() => {});
  }
  await page.keyboard.press('Escape').catch(() => {});
}

// ---------------------------------------------------------------------------------------------------------------
export const scenarios = [
  {
    id: 1, title: 'edit vs edit: the stale tab is refused, told, re-pulled, and then saves',
    async run(w) {
      const p = await w.makeProject('s1');
      const A = await w.openTab(USERS.admin, 'projects');
      const B = await w.openTab(USERS.editor, 'projects');
      await w.openProject(A, p); await w.openProject(B, p);
      A.blockGets = true; // A neither polls nor pulls: it still holds the version it loaded
      const bTitle = `${p.name} (renamed by B)`;
      await w.rename(B, bTitle);
      await until(async () => (await w.dbProject(p.id)) === bTitle, { what: "B's title in the database" });
      const answer = w.nextSave(A);
      await w.setArea(A, 111);
      const resp = await answer;
      const body = await resp?.json().catch(() => null);
      await until(async () => (await w.toasts(A)) > 0, { what: 'the "not saved" toast on A' });
      A.blockGets = false;
      await until(async () => (await w.pulledProject(p.id))?.name === bTitle && (await w.areaOf(p.id)) !== 111, { what: "B's title kept and A's refused edit not written" });
      await A.page.getByRole('heading', { name: bTitle }).waitFor({ timeout: 30_000 }); // A re-pulled: it shows B's title
      await w.setArea(A, 222);
      await until(async () => (await w.areaOf(p.id)) === 222, { what: "A's second edit saved" });
      assert((await w.dbProject(p.id)) === bTitle, "B's title was overwritten");
    },
  },
  {
    id: 2, title: 'child list: a stale save of the title does not erase the timeline event another tab wrote',
    async run(w) {
      const p = await w.makeProject('s2');
      const A = await w.openTab(USERS.admin, 'projects');
      await w.openProject(A, p);
      A.blockGets = true;
      // B adds a timeline event (a save of its session carrying the version it pulled).
      const pull = await w.editor.pull();
      const rec = pull.projects.find((x) => x.id === p.id);
      const ev = { id: `${p.id}-te1`, type: 'note', timestamp: '2026-12-01 10:00:00', title: 'Written by B', content: '', data: {} };
      const saved = await w.editor.post({ baseSyncedAt: pull.serverTime, recordBase: { projects: { [p.id]: pull.recordVersions.projects[p.id] } }, projects: [{ ...rec, timeline: [...(rec.timeline || []), ev] }] });
      assert(saved.body?.success === true && !(saved.body?.conflicts?.projects || []).length, `B's save failed: ${JSON.stringify(saved.body)?.slice(0, 200)}`);
      const answer = w.nextSave(A);
      await w.setArea(A, 333);
      await answer;
      await until(async () => (await w.toasts(A)) > 0, { what: 'the "not saved" toast on A' });
      const after = await w.pulledProject(p.id);
      assert((after.timeline || []).some((e) => e.id === ev.id), "B's timeline event was erased by A's stale save");
      assert((await w.areaOf(p.id)) !== 333, "A's stale edit was written");
    },
  },
  {
    id: 3, title: 'quick edits by one tab of one record are all saved, with no toast',
    async run(w) {
      const p = await w.makeProject('s3');
      const A = await w.openTab(USERS.admin, 'projects');
      await w.openProject(A, p);
      const title = `${p.name} (quick)`;
      await w.setArea(A, 11);
      await w.setArea(A, 22);
      await w.rename(A, title);
      await until(async () => (await w.areaOf(p.id)) === 22 && (await w.dbProject(p.id)) === title, { what: 'both edits in the database' });
      await sleep(2500);
      assert((await w.toasts(A)) === 0, 'the "not saved" toast appeared on a tab that only saw its own edits');
      assert(!A.saves.some((s) => Object.values(s.conflicts).some((ids) => ids.length)), `a save was answered with conflicts: ${JSON.stringify(A.saves)}`);
    },
  },
  {
    id: 4, title: 'own action then edit: an api/* call of the tab bumps the record, the edit right after it is saved',
    async run(w) {
      const p = await w.makeProject('s4');
      const A = await w.openTab(USERS.admin, 'projects');
      await w.openProject(A, p);
      const status = await A.page.evaluate((id) => fetch('/api/project_scope_action.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: id, action: 'approve' }) }).then((r) => r.status), p.id);
      assert(status === 200, `the scope action answered ${status}`);
      await sleep(300); // "within 2 s": no pull in between
      await w.setArea(A, 444);
      await until(async () => (await w.areaOf(p.id)) === 444, { what: 'the edit made right after the action' });
      await sleep(2500);
      assert((await w.toasts(A)) === 0, 'the "not saved" toast appeared after the tab\'s own action');
    },
  },
  {
    id: 5, title: 'lost answer: the server committed, the tab never read the answer, it keeps typing and loses nothing',
    async run(w) {
      const p = await w.makeProject('s5');
      const A = await w.openTab(USERS.admin, 'projects');
      await w.openProject(A, p);
      await sleep(1500); // the page's own start-up saves are over
      A.abortNextSave = true;
      await w.setArea(A, 555);
      await until(async () => (await w.areaOf(p.id)) === 555, { what: 'the first (answer-less) save committed' });
      await w.setArea(A, 666);
      await until(async () => (await w.areaOf(p.id)) === 666, { what: 'the text typed after the lost answer' });
      await sleep(2500);
      assert((await w.toasts(A)) === 0, 'the "not saved" toast appeared after a lost answer');
    },
  },
  {
    id: 6, title: 'customer reply: a message that arrives through the public widget survives the agent\'s next saves',
    async run(w) {
      const p = await w.makeProject('s6');
      const ticketId = `e2e-${w.uniq('tck')}`;
      const first = await w.admin.pull();
      const t = await w.admin.post({ baseSyncedAt: first.serverTime, tickets: [ticketRecord(ticketId, `Ticket ${w.uniq('s6')}`, { projectId: p.id })] });
      assert(t.body?.success === true, `ticket not created: ${JSON.stringify(t.body)?.slice(0, 200)}`);
      const key = `e2ekey${Date.now().toString(36)}`;
      w.stack.sql(`UPDATE projects SET ticket_widget_enabled = 1, ticket_public_hash = '${key}', ticket_allowed_domains = '["localhost"]' WHERE id = '${p.id}'`);
      const num = w.stack.sql(`SELECT ticket_number FROM tickets WHERE id = '${ticketId}'`);

      const A = await w.openTab(USERS.admin, 'tickets');
      await dismissOverlays(A.page);
      await A.page.getByTestId(`ticket-row-${ticketId}`).click({ timeout: 30_000 });
      // The composer closes after each reply is sent, so it is opened again for every reply.
      const openComposer = () => A.page.getByRole('button', { name: /Public Reply|Verejná odpoveď|Nyilvános válasz/ }).first().click();
      await openComposer();
      const editor = A.page.locator('[contenteditable="true"]').last();
      const send = A.page.getByRole('button', { name: /Send Public Reply|Odoslať verejnú odpoveď|Nyilvános válasz küldése/ });
      A.blockGets = true; // A does not learn of the customer's message by a pull

      // The customer writes through the public widget endpoint.
      const res = await fetch(`${w.stack.webUrl}/api/ticket_widget.php`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
        body: JSON.stringify({ action: 'followup', projectId: p.id, key, ticketId, body: 'Customer follow-up', authorName: 'Customer', authorEmail: 'customer@e2e.test' }),
      });
      const widget = await res.json().catch(() => ({}));
      assert(res.ok && widget.success !== false, `the widget refused the follow-up: ${res.status} ${JSON.stringify(widget)?.slice(0, 200)}`);

      for (const text of ['Agent reply one', 'Agent reply two']) {
        if (!(await send.isVisible().catch(() => false))) await openComposer();
        await editor.click();
        await A.page.keyboard.type(text);
        const answer = w.nextSave(A);
        await send.click();
        await answer;
        await sleep(400);
      }
      const rows = w.stack.sql(`SELECT author_type, body FROM ticket_messages WHERE ticket_id = '${ticketId}' ORDER BY created_at, id`);
      assert(/client\s+Customer follow-up/.test(rows), `the customer's message is gone:\n${rows}`);
      assert(/Agent reply one/.test(rows) && /Agent reply two/.test(rows), `an agent reply is missing:\n${rows}`);
      assert((await w.toasts(A)) === 0, `the "not saved" toast appeared (ticket ${num})`);
    },
  },
  {
    id: 7, title: 'two creators at the same moment: both leads exist, no error toast',
    async run(w) {
      const A = await w.openTab(USERS.admin, 'leads');
      const B = await w.openTab(USERS.editor, 'leads');
      const a = `e2e-${w.uniq('lead-a')}`; const b = `e2e-${w.uniq('lead-b')}`;
      const send = (tab, rec) => tab.page.evaluate(async (lead) => {
        const pull = await fetch(`/sync.php?t=${Date.now()}`).then((r) => r.json());
        const r = await fetch('/sync.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ baseSyncedAt: pull.serverTime, leads: [lead] }) });
        return { status: r.status, body: await r.json().catch(() => null) };
      }, rec);
      const [ra, rb] = await Promise.all([send(A, leadRecord(a, `Lead A ${a}`)), send(B, leadRecord(b, `Lead B ${b}`))]);
      assert(ra.status === 200 && ra.body?.success === true, `A's creation failed: ${JSON.stringify(ra)?.slice(0, 200)}`);
      assert(rb.status === 200 && rb.body?.success === true, `B's creation failed: ${JSON.stringify(rb)?.slice(0, 200)}`);
      const n = Number(w.stack.sql(`SELECT COUNT(*) FROM leads WHERE id IN ('${a}', '${b}')`));
      assert(n === 2, `expected both leads in the database, found ${n}`);
      assert((await w.toasts(A)) === 0 && (await w.toasts(B)) === 0, 'a "not saved" toast appeared');
    },
  },
  {
    id: 8, title: 'an old-style request (no recordBase) still saves',
    async run(w) {
      const p = await w.makeProject('s8');
      const A = await w.openTab(USERS.admin, 'projects');
      await w.openProject(A, p);
      const title = `${p.name} (old style)`;
      const out = await A.page.evaluate(async ({ id, name }) => {
        const pull = await fetch(`/sync.php?t=${Date.now()}`).then((r) => r.json());
        const rec = pull.projects.find((x) => x.id === id);
        const r = await fetch('/sync.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ baseSyncedAt: pull.serverTime, projects: [{ ...rec, name }] }) });
        return { status: r.status, body: await r.json().catch(() => null) };
      }, { id: p.id, name: title });
      assert(out.status === 200 && out.body?.success === true && !(out.body?.conflicts?.projects || []).length, `refused: ${JSON.stringify(out)?.slice(0, 300)}`);
      assert((await w.dbProject(p.id)) === title, 'the new name is not in the database');
    },
  },
];
