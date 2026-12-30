// HTTP client with a cookie jar, and the seed of the scratch install: two users, a project type, and one record of each
// kind the scenarios touch. Users are inserted with SQL (the way the probes do it), everything else goes through
// sync.php as the admin, the way the app saves it.

export class Client {
  constructor(base) { this.base = base.replace(/\/$/, ''); this.cookies = new Map(); }
  header() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '); }
  async json(path, opts = {}) {
    const res = await fetch(`${this.base}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', Cookie: this.header(), ...(opts.headers || {}) } });
    for (const line of typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []) {
      const [pair] = line.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = { _raw: text.slice(0, 300) }; }
    return { status: res.status, body, headers: res.headers };
  }
  pull() { return this.json(`/sync.php?t=${Date.now()}`).then((r) => r.body || {}); }
  post(payload) { return this.json('/sync.php', { method: 'POST', body: JSON.stringify(payload) }); }
  async login(email, password) {
    const r = await this.json('/api/login.php', { method: 'POST', body: JSON.stringify({ email, password }) });
    if (!(r.status === 200 && r.body?.success === true)) throw new Error(`login of ${email} failed: ${r.status} ${JSON.stringify(r.body)?.slice(0, 200)}`);
    return r;
  }
}

export const PASSWORD = 'E2e-pass-1234';
export const USERS = {
  admin: { id: 'u-e2e-admin', name: 'E2E Admin', email: 'e2e-admin@e2e.test', role: 'Admin' },
  editor: { id: 'u-e2e-editor', name: 'E2E Editor', email: 'e2e-editor@e2e.test', role: 'Admin' },
};

const PTYPE = {
  id: 'ptype-e2e', name: 'E2E project', description: 'Throwaway type of the two-tab test', icon: 'Home', color: '#4f46e5',
  hasTimeline: true, hasGantt: false, hasFiles: false,
  attributes: [{ id: 'attr-area', name: 'Area', type: 'number', required: false }],
  timelineEventTypes: [],
};

export const projectRecord = (id, name, over = {}) => ({ id, name, projectTypeId: PTYPE.id, status: 'active', managers: [], data: {}, timeline: [], gantt: [], ...over });
export const leadRecord = (id, name, over = {}) => ({ id, name, clientType: 'person', status: 'new', source: 'website', owner: USERS.admin.name, value: 0, rating: 3, city: 'Test', createdAt: '2026-12-01', timeline: [], categories: [], ...over });
export const ticketRecord = (id, subject, over = {}) => ({ id, ticketNumber: `E2E-${id.slice(-6).toUpperCase()}`, subject, title: subject, status: 'open', priority: 'normal', type: 'question', channel: 'manual', createdAt: '2026-12-01T09:00:00', messages: [], ...over });

/** Creates the users, installs the schema (the first request does) and seeds one record of each kind. Returns the clients and the ids. */
export async function seed(stack, log) {
  const hash = stack.php('e2e-hash.php', `<?php echo password_hash(${JSON.stringify(PASSWORD)}, PASSWORD_DEFAULT);`);
  const adminMeta = JSON.stringify({ preferences: { themeMode: 'system', theme: 'basic', moduleWizardCompletedAt: '2026-01-01T00:00:00.000Z' } }).replace(/'/g, "''");
  const rows = Object.values(USERS).map((u) => `('${u.id}', '${u.name}', '${u.email}', '${hash.replace(/'/g, "''")}', '${u.role}', '${adminMeta}')`).join(',');
  stack.sql(`INSERT INTO users (id, name, email, password_hash, role, metadata_json) VALUES ${rows}`);
  // No outgoing mail from a scratch install (the same rule as the probes).
  stack.sql(`UPDATE system_settings SET \`value\` = JSON_SET(\`value\`, '$.smtpHost', '', '$.exchMailbox', '', '$.exchPassword', '') WHERE \`key\` IN ('INTEGRATIONS_CONFIG', 'TICKET_SETTINGS') AND JSON_VALID(\`value\`)`);

  const admin = new Client(stack.webUrl);
  const editor = new Client(stack.webUrl);
  await admin.login(USERS.admin.email, PASSWORD);
  await editor.login(USERS.editor.email, PASSWORD);

  const first = await admin.pull();
  const ids = { project: 'e2e-seed-project', lead: 'e2e-seed-lead', invoice: 'e2e-seed-invoice', ticket: 'e2e-seed-ticket', order: 'e2e-seed-order', employee: 'e2e-seed-employee' };
  const saved = await admin.post({
    baseSyncedAt: first.serverTime,
    projectTypes: [PTYPE],
    projects: [projectRecord(ids.project, 'E2E seed project')],
    leads: [leadRecord(ids.lead, 'E2E seed lead')],
    invoicesOffers: [{ id: ids.invoice, type: 'price_offer', documentNumber: 'E2E-0001', clientName: 'E2E seed client', title: 'E2E seed offer', status: 'draft',
      items: [{ id: `${ids.invoice}-i1`, name: 'Line 1', quantity: 1, unitPrice: 10, vatRate: 0, totalPrice: 10 }, { id: `${ids.invoice}-i2`, name: 'Line 2', quantity: 2, unitPrice: 5, vatRate: 0, totalPrice: 10 }] }],
    tickets: [ticketRecord(ids.ticket, 'E2E seed ticket', { messages: [{ id: `${ids.ticket}-m1`, authorType: 'agent', body: 'First reply', createdAt: '2026-12-01T09:05:00' }] })],
    orders: [{ id: ids.order, orderNumber: 'E2E-ORD-1', type: 'sales', status: 'new', guest: { name: 'E2E guest' }, items: [] }],
    employees: [{ id: ids.employee, firstName: 'E2E', lastName: 'Employee', name: 'E2E Employee', position: 'Tester' }],
  });
  if (saved.status !== 200 || saved.body?.success !== true) throw new Error(`seeding the records failed: ${saved.status} ${JSON.stringify(saved.body)?.slice(0, 400)}`);
  log('seeded: users, a project type, a project, a lead, an invoice with lines, a ticket, an order, an employee');
  return { admin, editor, ids };
}

/** What the database holds for the seed (the non-browser verification of the harness). */
export function seedCounts(stack, ids) {
  const n = (table, id) => Number(stack.sql(`SELECT COUNT(*) FROM \`${table}\` WHERE id = '${id}'`));
  return {
    users: Number(stack.sql(`SELECT COUNT(*) FROM users WHERE id IN ('${USERS.admin.id}', '${USERS.editor.id}')`)),
    project: n('projects', ids.project), lead: n('leads', ids.lead), invoice: n('invoices_offers', ids.invoice),
    invoiceLines: Number(stack.sql(`SELECT COUNT(*) FROM invoice_offer_items WHERE invoice_offer_id = '${ids.invoice}'`)),
    ticket: n('tickets', ids.ticket), order: n('orders', ids.order), employee: n('employees', ids.employee),
  };
}
