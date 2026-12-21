/**
 * Record versions end to end (docs/SYNC-SAFETY.md, phase 6), called by probe-persistence.mjs.
 * Two tabs are two sequences of requests that each keep their own pull: tab B edits a child list of a
 * record and saves; tab A, which pulled before, saves a different field of the same record. The stale
 * save must be refused (answered in `conflicts`), the row and the child list must stay as B left them.
 * An old-style request (no `recordBase`) keeps working as before.
 */
const PREFIX = "ccrm-del-probe-";

export async function recordVersionReplays({ json, post, check, phpFile, types }) {
  const t = Date.now();
  const pull = async () => (await json("/sync.php")).body || {};
  const verOf = (pulled, key, id) => pulled.recordVersions?.[key]?.[id];
  const find = (pulled, key, id) => (pulled[key] || []).find((r) => r.id === id);

  const first = await pull();
  check("versions: a pull carries recordVersions", first.recordVersions && typeof first.recordVersions === "object", JSON.stringify(first.recordVersions)?.slice(0, 200));

  // ---- Lead: categories (child list) against a stale save of the name.
  const leadId = `${PREFIX}rv-lead-${t}`;
  const lead = (over) => ({ id: leadId, name: `${PREFIX}rv lead`, clientType: "person", status: "new", source: "website", owner: "Probe", value: 0, rating: 3, city: "Probe", createdAt: "2026-01-01", timeline: [], categories: [], ...over });
  const made = await post({ baseSyncedAt: first.serverTime, leads: [lead({})] });
  check("versions: a new record is created without a base", made.status === 200 && made.body?.success === true && !(made.body?.conflicts?.leads || []).length, JSON.stringify(made.body)?.slice(0, 300));
  const v1 = made.body?.recordVersions?.leads?.[leadId];
  check("versions: the answer to a save carries the version of what it wrote", Number.isInteger(v1), JSON.stringify(made.body?.recordVersions));

  const tabA = await pull(); // tab A holds this
  const vA = verOf(tabA, "leads", leadId);
  check("versions: a later pull returns the same version the save answered", vA === v1, `pulled=${vA} answered=${v1}`);

  const b = await post({ baseSyncedAt: tabA.serverTime, recordBase: { leads: { [leadId]: vA } }, leads: [lead({ categories: ["VIP", "Retail"] })] });
  const vB = b.body?.recordVersions?.leads?.[leadId];
  check("versions: tab B saves the categories, the version moves on", b.body?.success === true && Number.isInteger(vB) && vB > vA && !(b.body?.conflicts?.leads || []).length, JSON.stringify(b.body)?.slice(0, 300));
  const b2 = await post({ baseSyncedAt: tabA.serverTime, recordBase: { leads: { [leadId]: vB } }, leads: [lead({ categories: ["VIP", "Retail", "Gold"] })] });
  check("versions: tab B saves again with the version it adopted, no conflict with itself", b2.body?.success === true && !(b2.body?.conflicts?.leads || []).length && b2.body?.recordVersions?.leads?.[leadId] > vB, JSON.stringify(b2.body)?.slice(0, 300));

  const stale = await post({ baseSyncedAt: tabA.serverTime, recordBase: { leads: { [leadId]: vA } }, leads: [lead({ name: `${PREFIX}rv lead renamed by A`, categories: [] })] });
  const after = find(await pull(), "leads", leadId);
  check("versions: the stale save is answered as a conflict", stale.status === 200 && (stale.body?.conflicts?.leads || []).includes(leadId), JSON.stringify(stale.body)?.slice(0, 300));
  check("versions: ...the name is still B's and the categories survived", after?.name === `${PREFIX}rv lead` && (after?.categories || []).length === 3, JSON.stringify({ name: after?.name, categories: after?.categories }));

  const old = await post({ baseSyncedAt: (await pull()).serverTime, leads: [lead({ name: `${PREFIX}rv lead by an old bundle`, categories: ["VIP", "Retail", "Gold"] })] });
  const afterOld = find(await pull(), "leads", leadId);
  check("versions: an old-style request (no recordBase) is not refused by the version", old.status === 200 && old.body?.success === true && !(old.body?.conflicts?.leads || []).length && afterOld?.name === `${PREFIX}rv lead by an old bundle`, JSON.stringify(old.body)?.slice(0, 300));

  // ---- Invoice: line items against a stale save of the title.
  const ioId = `${PREFIX}rv-io-${t}`;
  const io = (over) => ({ id: ioId, type: "price_offer", documentNumber: `PROBE-RV-${t}`, clientName: `${PREFIX}rv offer`, title: `${PREFIX}rv offer`, status: "draft", items: [{ id: `${ioId}-i1`, name: "Line 1", quantity: 1, unitPrice: 10, vatRate: 0, totalPrice: 10 }], ...over });
  const ioMade = await post({ baseSyncedAt: (await pull()).serverTime, invoicesOffers: [io({})] });
  const ioPull = await pull();
  const ioA = verOf(ioPull, "invoicesOffers", ioId);
  check("versions: an invoice has a version after its first save", ioMade.body?.success === true && Number.isInteger(ioA), JSON.stringify(ioMade.body)?.slice(0, 200));
  const twoLines = [io({}).items[0], { id: `${ioId}-i2`, name: "Line 2", quantity: 2, unitPrice: 5, vatRate: 0, totalPrice: 10 }];
  const ioB = await post({ baseSyncedAt: ioPull.serverTime, recordBase: { invoicesOffers: { [ioId]: ioA } }, invoicesOffers: [io({ items: twoLines })] });
  const ioStale = await post({ baseSyncedAt: ioPull.serverTime, recordBase: { invoicesOffers: { [ioId]: ioA } }, invoicesOffers: [io({ title: `${PREFIX}rv offer retitled by A` })] });
  const ioAfter = find(await pull(), "invoicesOffers", ioId);
  check("versions: a stale save of an invoice is refused and B's line items survive",
    ioB.body?.success === true && (ioStale.body?.conflicts?.invoicesOffers || []).includes(ioId) && (ioAfter?.items || []).length === 2 && ioAfter?.title === `${PREFIX}rv offer`,
    JSON.stringify({ stale: ioStale.body?.conflicts, items: (ioAfter?.items || []).length, title: ioAfter?.title }));

  // ---- Ticket messages: a save never deletes a message that is merely missing from the tab's list (a customer message that arrived
  // after the tab's last pull but BEFORE the clock the save carries), and deletes exactly the ids the tab names.
  const tkId = `${PREFIX}rv-tck-${t}`;
  const tck = (over) => ({ id: tkId, ticketNumber: `PROBE-${t}`, subject: `${PREFIX}rv ticket`, status: "new", priority: "normal", type: "question", channel: "manual", createdAt: "2026-12-01T09:00:00", messages: [{ id: `${tkId}-m1`, authorType: "agent", body: "first reply", createdAt: "2026-12-01T09:05:00" }], ...over });
  const tkMade = await post({ baseSyncedAt: (await pull()).serverTime, syncProtocol: 2, tickets: [tck({})] });
  check("tickets: a ticket with a message is saved", tkMade.body?.success === true, JSON.stringify(tkMade.body)?.slice(0, 200));
  phpFile("ccrm-rv-client-msg.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$pdo->prepare("INSERT INTO ticket_messages (id, ticket_id, author_type, author_name, is_internal, body, attachments_json, created_at) VALUES (?, ?, 'client', 'Customer', 0, 'customer wrote after the tab pulled', '[]', NOW())")->execute(['${tkId}-c1', '${tkId}']);
echo 'ok';
`);
  const afterClient = await pull(); // the clock a later save carries is newer than the customer's message
  const tkSave = await post({ baseSyncedAt: afterClient.serverTime, syncProtocol: 2, tickets: [tck({ subject: `${PREFIX}rv ticket, agent edit` })] });
  let msgs = (find(await pull(), "tickets", tkId)?.messages || []).map((m) => m.id);
  check("tickets: a save whose list lacks a customer message that is older than its clock does not delete it", tkSave.body?.success === true && msgs.includes(`${tkId}-c1`) && msgs.includes(`${tkId}-m1`), JSON.stringify(msgs));
  const tkLegacy = await post({ tickets: [tck({ subject: `${PREFIX}rv ticket, legacy save` })] });
  msgs = (find(await pull(), "tickets", tkId)?.messages || []).map((m) => m.id);
  check("tickets: a legacy save (no clock, no protocol) deletes nothing either", tkLegacy.body?.success === true && msgs.length === 2, JSON.stringify(msgs));
  const tkRemove = await post({ baseSyncedAt: (await pull()).serverTime, syncProtocol: 2, tickets: [tck({ messages: [], removedMessageIds: [`${tkId}-m1`] })] });
  msgs = (find(await pull(), "tickets", tkId)?.messages || []).map((m) => m.id);
  check("tickets: a message the tab names in removedMessageIds is deleted, the customer's stays", tkRemove.body?.success === true && msgs.length === 1 && msgs[0] === `${tkId}-c1`, JSON.stringify(msgs));

  // ---- Project: timeline (rewritten wholesale from the tab) against a stale save of the title.
  const typeId = types?.[0]?.id;
  if (!typeId) {
    console.log("SKIP  record versions on projects: no project type on this install");
    return;
  }
  const pid = `${PREFIX}rv-proj-${t}`;
  const proj = (over) => ({ id: pid, name: `${PREFIX}rv project`, projectTypeId: typeId, status: "active", managers: [], data: {}, timeline: [], gantt: [], ...over });
  await post({ baseSyncedAt: (await pull()).serverTime, projects: [proj({})] });
  const pPull = await pull();
  const pA = verOf(pPull, "projects", pid);
  check("versions: a project has a version after its first save", Number.isInteger(pA), JSON.stringify(pPull.recordVersions?.projects)?.slice(0, 120));
  const ev = { id: `${pid}-te1`, type: "note", timestamp: "2026-01-01 10:00:00", title: "Written by B", content: "", data: {} };
  const pB = await post({ baseSyncedAt: pPull.serverTime, recordBase: { projects: { [pid]: pA } }, projects: [proj({ timeline: [ev] })] });
  const pStale = await post({ baseSyncedAt: pPull.serverTime, recordBase: { projects: { [pid]: pA } }, projects: [proj({ name: `${PREFIX}rv project retitled by A`, timeline: [] })] });
  const pAfter = find(await pull(), "projects", pid);
  check("versions: a stale save of a project is refused, B's timeline event survives, A is told",
    pB.body?.success === true && (pStale.body?.conflicts?.projects || []).includes(pid) && (pAfter?.timeline || []).some((e) => e.id === ev.id) && pAfter?.name === `${PREFIX}rv project`,
    JSON.stringify({ conflicts: pStale.body?.conflicts, timeline: (pAfter?.timeline || []).length, name: pAfter?.name }));
  const pOk = await post({ baseSyncedAt: (await pull()).serverTime, recordBase: { projects: { [pid]: pB.body?.recordVersions?.projects?.[pid] } }, projects: [proj({ name: `${PREFIX}rv project, second edit`, timeline: [ev] })] });
  check("versions: the tab that adopted B's answer saves again without a conflict", pOk.body?.success === true && !(pOk.body?.conflicts?.projects || []).length && find(await pull(), "projects", pid)?.name === `${PREFIX}rv project, second edit`, JSON.stringify(pOk.body)?.slice(0, 300));

  // ---- False refusals: the retry after a lost answer, and the tab's own request to another endpoint.
  const pid2 = `${PREFIX}rv-proj2-${t}`;
  await post({ baseSyncedAt: (await pull()).serverTime, projects: [proj({ id: pid2, name: `${PREFIX}rv project 2` })] });
  const p2Pull = await pull();
  const p2v = verOf(p2Pull, "projects", pid2);
  const firstTry = await post({ baseSyncedAt: p2Pull.serverTime, recordBase: { projects: { [pid2]: p2v } }, projects: [proj({ id: pid2, name: `${PREFIX}rv typed once` })] });
  // The tab never read that answer (timeout / dropped connection). With its old base the retry is refused ...
  const retryOldBase = await post({ baseSyncedAt: p2Pull.serverTime, recordBase: { projects: { [pid2]: p2v } }, projects: [proj({ id: pid2, name: `${PREFIX}rv typed twice` })] });
  check("versions: a retry that still carries the base of a lost answer is refused (why the tab drops it)", firstTry.body?.success === true && (retryOldBase.body?.conflicts?.projects || []).includes(pid2), JSON.stringify(retryOldBase.body?.conflicts));
  // ... and with the base dropped (what the tab now sends) it lands, and the answer brings the fresh version.
  const retry = await post({ baseSyncedAt: p2Pull.serverTime, projects: [proj({ id: pid2, name: `${PREFIX}rv typed twice` })] });
  check("versions: the retry without a base lands and answers the fresh version", retry.body?.success === true && !(retry.body?.conflicts?.projects || []).length && Number.isInteger(retry.body?.recordVersions?.projects?.[pid2]) && find(await pull(), "projects", pid2)?.name === `${PREFIX}rv typed twice`, JSON.stringify(retry.body)?.slice(0, 300));
  const mixed = await post({ baseSyncedAt: (await pull()).serverTime, recordBase: { projects: { [pid]: (await pull()).recordVersions?.projects?.[pid] } }, projects: [proj({ name: `${PREFIX}rv mixed 1` }), proj({ id: pid2, name: `${PREFIX}rv mixed 2` })] });
  check("versions: a request with a base for one record and none for the other writes both", mixed.body?.success === true && !(mixed.body?.conflicts?.projects || []).length && find(await pull(), "projects", pid2)?.name === `${PREFIX}rv mixed 2`, JSON.stringify(mixed.body)?.slice(0, 300));

  // The tab's own request to another endpoint (approve the scope) bumps the project and announces it in a header.
  const beforeScope = await pull();
  const approve = await json("/api/project_scope_action.php", { method: "POST", body: JSON.stringify({ projectId: pid2, action: "approve" }) });
  const announced = approve.headers?.get?.("x-record-versions");
  let named = [];
  try { named = JSON.parse(announced || "{}").projects || []; } catch { /* checked below */ }
  check("versions: an endpoint that bumps a project announces it in X-Record-Versions", approve.status === 200 && approve.body?.success === true && named.includes(pid2), `status=${approve.status} header=${announced}`);
  const afterScope = await pull();
  check("versions: the bump really moved the version the tab held", verOf(afterScope, "projects", pid2) > verOf(beforeScope, "projects", pid2), `${verOf(beforeScope, "projects", pid2)} -> ${verOf(afterScope, "projects", pid2)}`);
  const staleAfterOwn = await post({ baseSyncedAt: afterScope.serverTime, recordBase: { projects: { [pid2]: verOf(beforeScope, "projects", pid2) } }, projects: [proj({ id: pid2, name: `${PREFIX}rv after scope, old base` })] });
  const noBaseAfterOwn = await post({ baseSyncedAt: afterScope.serverTime, projects: [proj({ id: pid2, name: `${PREFIX}rv after scope, no base` })] });
  check("versions: a save after the tab's own bump is refused with the old base, accepted without (what the tab now sends)", (staleAfterOwn.body?.conflicts?.projects || []).includes(pid2) && noBaseAfterOwn.body?.success === true && !(noBaseAfterOwn.body?.conflicts?.projects || []).length, JSON.stringify([staleAfterOwn.body?.conflicts, noBaseAfterOwn.body?.conflicts]));
}
