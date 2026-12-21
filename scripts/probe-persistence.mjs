#!/usr/bin/env node
/**
 * Prove sync.php mutations actually land in MySQL (GET after POST).
 * Uses a throwaway Admin on the local Docker backend. Cleans up after itself.
 *
 * Env overrides (same names as the other probes):
 *   CCRM_PROBE_URL            default http://127.0.0.1:8085
 *   CCRM_PROBE_WEB_CONTAINER  default crm  (the web container, runs the PHP helpers)
 */
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordVersionReplays } from "./probe-record-versions.mjs";

const BASE = (process.env.CCRM_PROBE_URL || "http://127.0.0.1:8085").replace(/\/$/, "");
const WEB = process.env.CCRM_PROBE_WEB_CONTAINER || "crm";
const EMAIL = "ccrm-del-probe@local.test";
const PASS = "probe-pass-9f3K";
const PREFIX = "ccrm-del-probe-";
// Throwaway project type for the custom-attribute round-trip. Its dynamic
// tables are named after the id with everything outside [a-z0-9_] stripped.
const PT_ID = `${PREFIX}pt-${Date.now()}`;
const PT_TABLE_STEM = PT_ID.toLowerCase().replace(/[^a-z0-9_]/g, "").replace(/\d+$/, "");

const cookies = new Map();

const storeCookies = (res) => {
  const raw = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  for (const line of raw) {
    const [pair] = line.split(";");
    const eq = pair.indexOf("=");
    if (eq > 0) cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
};

const cookieHeader = () =>
  [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");

const json = async (path, opts = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      Cookie: cookieHeader(),
      ...(opts.headers || {}),
    },
  });
  storeCookies(res);
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { _raw: text.slice(0, 400) }; }
  return { status: res.status, body, text, headers: res.headers };
};

// A deletion is a request of its own (docs/SYNC-SAFETY.md, phase 4): a save never deletes.
const del = (items) => json("/api/record_delete.php", { method: "POST", body: JSON.stringify({ items }) });
const deletedOk = (r, n = 1) => r.status === 200 && r.body?.success === true && (r.body?.results || []).length === n && r.body.results.every((x) => x.status === "deleted");

const findings = [];
const ok = [];
const check = (name, cond, detail) => {
  if (cond) ok.push(name);
  else findings.push({ name, detail });
  console.log(cond ? `PASS  ${name}` : `FAIL  ${name} — ${detail}`);
};

const phpFile = (name, code) => {
  const tmp = join(tmpdir(), name);
  writeFileSync(tmp, code);
  execSync(`docker cp ${JSON.stringify(tmp)} ${WEB}:/tmp/${name}`);
  return execSync(`docker exec ${WEB} php /tmp/${name}`, { encoding: "utf8" }).trim();
};

const hash = phpFile("ccrm-hash.php", `<?php echo password_hash(${JSON.stringify(PASS)}, PASSWORD_DEFAULT);`);

phpFile("ccrm-seed-probe.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$hash = <<<'H'
${hash}
H;
$pdo->prepare('DELETE FROM users WHERE email=?')->execute([${JSON.stringify(EMAIL)}]);
$pdo->prepare('INSERT INTO users (id, name, email, password_hash, role) VALUES (?,?,?,?,?)')
    ->execute(['u-ccrm-del-probe','Probe',${JSON.stringify(EMAIL)},$hash,'Admin']);
echo 'seeded';
`);

const colType = phpFile("ccrm-col.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$st = $pdo->query("SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='leads' AND COLUMN_NAME='updated_at'");
echo (string)$st->fetchColumn();
`);
console.log(`leads.updated_at column type: ${colType || "(missing)"}`);

try {
  const login = await json("/api/login.php", { method: "POST", body: JSON.stringify({ email: EMAIL, password: PASS }) });
  check("login", login.status === 200 && login.body?.success === true, `status=${login.status} body=${JSON.stringify(login.body)}`);
  if (!login.body?.success) throw new Error("login failed");

  const get0 = await json("/sync.php");
  check("GET sync authenticated", get0.status === 200 && get0.body?.syncProtocol >= 2, `status=${get0.status} protocol=${get0.body?.syncProtocol}`);
  const serverTime = get0.body?.serverTime;
  check("serverTime is a string", typeof serverTime === "string" && serverTime.length > 8, `serverTime=${JSON.stringify(serverTime)}`);
  console.log(`  syncProtocol=${get0.body?.syncProtocol} serverTime=${serverTime} dataVersion=${get0.body?.dataVersion}`);

  const leadId = `${PREFIX}lead-${Date.now()}`;
  const lead = {
    id: leadId,
    name: `${PREFIX}Lead`,
    clientType: "person",
    status: "new",
    source: "website",
    owner: "Probe",
    value: 0,
    rating: 3,
    city: "Probe",
    createdAt: new Date().toISOString().slice(0, 10),
    timeline: [],
    categories: [],
  };

  const create = await json("/sync.php", {
    method: "POST",
    body: JSON.stringify({
      syncProtocol: 2,
      baseSyncedAt: serverTime,
      leads: [lead],
    }),
  });
  check(
    "POST create lead 200",
    create.status === 200 && create.body?.success === true,
    `status=${create.status} body=${JSON.stringify(create.body)?.slice(0, 300)}`,
  );
  check("POST create returns string serverTime", typeof create.body?.serverTime === "string", `serverTime=${JSON.stringify(create.body?.serverTime)}`);
  const afterCreate = create.body?.serverTime || serverTime;

  const get1 = await json("/sync.php");
  const found1 = (get1.body?.leads || []).some((l) => l.id === leadId);
  check("GET after create contains lead", found1, `ids=${(get1.body?.leads || []).map((l) => l.id).filter((id) => String(id).startsWith(PREFIX)).join(",") || "(none)"}`);

  const edit = await json("/sync.php", {
    method: "POST",
    body: JSON.stringify({
      syncProtocol: 2,
      baseSyncedAt: afterCreate,
      leads: [{ ...lead, name: `${PREFIX}Lead-edited` }],
    }),
  });
  check("POST edit lead 200", edit.status === 200 && edit.body?.success === true, `status=${edit.status}`);
  const get2 = await json("/sync.php");
  const edited = (get2.body?.leads || []).find((l) => l.id === leadId);
  check("GET after edit shows new name", edited?.name === `${PREFIX}Lead-edited`, `name=${edited?.name}`);

  // A save naming the lead deleted does not delete it, and says so (phase 4): an old tab pulls instead.
  const ignored = await json("/sync.php", {
    method: "POST",
    body: JSON.stringify({
      syncProtocol: 2,
      baseSyncedAt: edit.body?.serverTime || afterCreate,
      leads: [],
      deleted: { leads: [leadId] },
    }),
  });
  const stillThere = ((await json("/sync.php")).body?.leads || []).some((l) => l.id === leadId);
  check(
    "a save naming a lead deleted does not delete it, and tells the tab",
    ignored.status === 200 && stillThere && ignored.body?.deletesIgnored === true && ignored.body?.reloadRequired === true && (ignored.body?.deleteBlocked?.leads || []).includes(leadId),
    `status=${ignored.status} present=${stillThere} deletesIgnored=${ignored.body?.deletesIgnored} deleteBlocked=${JSON.stringify(ignored.body?.deleteBlocked)}`,
  );
  const delLead = await del([{ entity: "lead", id: leadId }]);
  check("POST /api/record_delete.php deletes the lead by name", deletedOk(delLead), `status=${delLead.status} body=${JSON.stringify(delLead.body)?.slice(0, 300)}`);

  const get3 = await json("/sync.php");
  const found3 = (get3.body?.leads || []).some((l) => l.id === leadId);
  check("GET after named delete does not contain lead", !found3, `still present`);

  // Immediate create → delete (the TIMESTAMP(3) race).
  const raceId = `${PREFIX}race-${Date.now()}`;
  const raceLead = { ...lead, id: raceId, name: `${PREFIX}Race` };
  const c2 = await json("/sync.php", {
    method: "POST",
    body: JSON.stringify({ syncProtocol: 2, baseSyncedAt: get3.body?.serverTime, leads: [raceLead] }),
  });
  const d2 = await del([{ entity: "lead", id: raceId }]);
  const get4 = await json("/sync.php");
  const raced = (get4.body?.leads || []).some((l) => l.id === raceId);
  check("create-then-immediate-delete stays gone", !raced && deletedOk(d2), `present=${raced} body=${JSON.stringify(d2.body)?.slice(0, 200)}`);

  // Last remaining warehouse (empty-table breaker).
  const existingWh = get4.body?.warehouses || [];
  const whId = `${PREFIX}wh-${Date.now()}`;
  const wCreate = await json("/sync.php", {
    method: "POST",
    body: JSON.stringify({
      syncProtocol: 2,
      baseSyncedAt: get4.body?.serverTime,
      warehouses: [{ id: whId, name: `${PREFIX}Warehouse`, code: "PROBE" }],
    }),
  });
  const wDel = await del([{ entity: "warehouse", id: whId }]);
  const get5 = await json("/sync.php");
  const whGone = !(get5.body?.warehouses || []).some((w) => w.id === whId);
  check(
    "named delete of a warehouse persists (incl. last-item case)",
    deletedOk(wDel) && whGone,
    `gone=${whGone} body=${JSON.stringify(wDel.body)?.slice(0, 200)} existingBefore=${existingWh.length}`,
  );

  // Last remaining project via dedicated filter (not ccrm_delete_omitted).
  const existingProj = get5.body?.projects || [];
  const types = get5.body?.projectTypes || [];
  const typeId = types[0]?.id;
  if (typeId) {
    const projId = `${PREFIX}proj-${Date.now()}`;
    const pCreate = await json("/sync.php", {
      method: "POST",
      body: JSON.stringify({
        syncProtocol: 2,
        baseSyncedAt: get5.body?.serverTime,
        projects: [{
          id: projId,
          name: `${PREFIX}Project`,
          projectTypeId: typeId,
          status: "active",
          clientId: null,
          managers: [],
          data: {},
          timeline: [],
          gantt: [],
        }],
      }),
    });
    const pDel = await del([{ entity: "project", id: projId }]);
    const get6 = await json("/sync.php");
    const projGone = !(get6.body?.projects || []).some((p) => p.id === projId);
    check(
      "named delete of a project persists (incl. last-item case)",
      deletedOk(pDel) && projGone,
      `gone=${projGone} body=${JSON.stringify(pDel.body)?.slice(0, 200)} existingBefore=${existingProj.length} createOk=${pCreate.body?.success}`,
    );
  } else {
    console.log("SKIP  project delete — no project type on this install");
  }

  // Custom attributes must read back under the very ids the client knows.
  // The client mints ids that already start with "attr_" / "file_" / "tattr_";
  // the column is "attr_" + id, and a reader that stripped every "attr_" turned
  // column attr_attr_1726_1 into key "1726_1" — the value sat in MySQL and still
  // showed as empty after a hard refresh (fixed 1.9.83). A throwaway type keeps
  // this independent of what the install has.
  {
    const stamp = Date.now();
    const attrId = `attr_${stamp}_1`;
    const fileId = `file_${stamp}_2`;
    const tlAttrId = `tattr_${stamp}_3`;
    const files = [{ id: `f-${stamp}`, name: "contract.pdf", size: "1 KB", type: "application/pdf", path: "uploads/probe.pdf" }];
    const ptCreate = await json("/sync.php", {
      method: "POST",
      body: JSON.stringify({
        syncProtocol: 2,
        baseSyncedAt: get5.body?.serverTime,
        projectTypes: [{
          id: PT_ID, name: `${PREFIX}Type`, description: "", icon: "Briefcase", color: "#a855f7",
          attributes: [{ id: attrId, name: "Investor", type: "textfield" }],
          hasTimeline: true, hasGantt: false, hasDeadline: false, deadlineWarningDays: 0, deadlineRequired: false,
          hasFiles: true, fileFields: [{ id: fileId, name: "Contract" }], listColumns: [],
          timelineEventTypes: [{ id: `tet_${stamp}`, name: "Note", attributes: [{ id: tlAttrId, name: "Remark", type: "textfield" }] }],
          timelineAttributes: [],
        }],
      }),
    });
    check("POST create project type 200", ptCreate.status === 200 && ptCreate.body?.success === true, `status=${ptCreate.status} body=${JSON.stringify(ptCreate.body)?.slice(0, 300)}`);

    const apId = `${PREFIX}attrproj-${stamp}`;
    const apCreate = await json("/sync.php", {
      method: "POST",
      body: JSON.stringify({
        syncProtocol: 2,
        baseSyncedAt: ptCreate.body?.serverTime,
        projects: [{
          id: apId, name: `${PREFIX}AttrProject`, projectTypeId: PT_ID, status: "active", clientId: null, managers: [],
          data: { [attrId]: "Ing. Novak", [fileId]: files },
          timeline: [{ id: `te-${stamp}`, type: "note", timestamp: "2026-01-01 10:00:00", title: "Kickoff", content: "", data: { [tlAttrId]: "first note" } }],
          gantt: [],
        }],
      }),
    });
    check("POST create project with attribute values 200", apCreate.status === 200 && apCreate.body?.success === true, `status=${apCreate.status} body=${JSON.stringify(apCreate.body)?.slice(0, 300)}`);

    const getA = await json("/sync.php");
    const ap = (getA.body?.projects || []).find((p) => p.id === apId);
    const keys = Object.keys(ap?.data || {});
    check("project attribute reads back under its own id (attr_ prefix kept)", ap?.data?.[attrId] === "Ing. Novak", `data=${JSON.stringify(ap?.data)}`);
    let filesBack = null;
    try { filesBack = typeof ap?.data?.[fileId] === "string" ? JSON.parse(ap.data[fileId]) : ap?.data?.[fileId]; } catch { /* not JSON */ }
    check("project file slot reads back under its own id", JSON.stringify(filesBack) === JSON.stringify(files), `value=${JSON.stringify(ap?.data?.[fileId])}`);
    check("no data key lost its prefix", keys.every((k) => k === attrId || k === fileId), `keys=${keys.join(",")}`);
    check("timeline attribute reads back under its own id", ap?.timeline?.[0]?.data?.[tlAttrId] === "first note", `timeline=${JSON.stringify(ap?.timeline)}`);
  }

  // Invoice last-item (already explicit before this audit).
  const ioId = `${PREFIX}io-${Date.now()}`;
  const ioCreate = await json("/sync.php", {
    method: "POST",
    body: JSON.stringify({
      syncProtocol: 2,
      baseSyncedAt: (await json("/sync.php")).body?.serverTime,
      invoicesOffers: [{
        id: ioId,
        type: "price_offer",
        documentNumber: `PROBE-${Date.now()}`,
        clientName: `${PREFIX}Offer`,
        title: `${PREFIX}Offer`,
        status: "draft",
        items: [{ id: `${ioId}-i1`, name: "Probe", quantity: 1, unitPrice: 1, vatRate: 0, totalPrice: 1 }],
      }],
    }),
  });
  const ioDel = await del([{ entity: "invoice_offer", id: ioId }]);
  const get7 = await json("/sync.php");
  const ioGone = !(get7.body?.invoicesOffers || []).some((o) => o.id === ioId);
  check(
    "named delete of a price offer persists",
    deletedOk(ioDel) && ioGone,
    `gone=${ioGone} body=${JSON.stringify(ioDel.body)?.slice(0, 200)} createOk=${ioCreate.body?.success}`,
  );

  // ---------------------------------------------------------------------------
  // Field-complete round-trips (persistence audit, 2026-09-19). Every check
  // below POSTs a record with each field set to a distinctive value, GETs, and
  // compares under the same keys. See docs/PERSISTENCE-AUDIT.md.
  // ---------------------------------------------------------------------------
  const t0 = Date.now();
  const deepEq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const clock = async () => (await json("/sync.php")).body?.serverTime;
  const post = (body) => json("/sync.php", { method: "POST", body: JSON.stringify({ syncProtocol: 2, ...body }) });
  const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj?.[k]]));
  const diffKeys = (a, b, keys) => keys.filter((k) => !deepEq(a?.[k], b?.[k]));

  // Lead: every scalar, the address, JSON blobs, categories and one timeline
  // entry of every shape (note with voice memo, offer with attachments,
  // appointment, business document, note carrying a sale amount).
  const fullLeadId = `${PREFIX}full-${t0}`;
  {
    const stamp = "2026-03-04 09:15";
    const files = [{ name: "zmluva č. 1.pdf", size: "2 KB", path: `/uploads/ev-${t0}_zmluva.pdf` }];
    const lead = {
      id: fullLeadId, name: `${PREFIX}Ľudovít "Quote" O'Brien`, city: "Žilina", clientType: "business", status: "new",
      source: "Facebook Ads", owner: "Probe", value: 1234.5, rating: 4, createdAt: "2026-02-01",
      phone: "+421 900 123 456", email: "probe@example.test",
      address: { street: "Hlavná 1", city: "Žilina", postalCode: "010 01", country: "Slovakia" },
      companyId: "12345678", taxId: "2020202020", vatId: "SK2020202020", contactPerson: "Mgr. Anna Nováková", contactFirstName: "Mgr. Anna", contactLastName: "Nováková",
      website: "https://example.test", establishmentDate: "2001-05-06", legalForm: "s.r.o.", skNace: "62010",
      organizationSize: "10-19", ownershipType: "private", dataSource: "registeruz", dissolutionDate: "",
      region: "Žilinský", district: "Žilina",
      vatValidationResult: { valid: true, name: "X s.r.o.", address: "Y", checkedAt: "2026-02-02" },
      categories: ["Strechy", "Okná"], interestNote: "Záujem o šindeľ – 'urgent'", referralLeadId: "", clientId: `${PREFIX}client-link`,
      followUps: { new: "2026-02-03" }, aiSummary: "sum", aiSummaryFingerprint: "fp", clientCategoryId: null, archived: false,
      timeline: [
        { id: `ev-${t0}-1`, type: "note", timestamp: stamp, title: "Poznámka", content: "Text s diakritikou: ľščťžýáíé", author: "Probe", audioFile: "/uploads/a.webm", transcription: "prepis" },
        { id: `ev-${t0}-2`, type: "offer", timestamp: stamp, title: "Ponuka", content: "", amount: 99.9, fileName: files[0].name, fileSize: files[0].size, fileType: "offer", attachments: files },
        { id: `ev-${t0}-3`, type: "appointment", timestamp: stamp, title: "Stretnutie", content: "", extraTime: "10:30" },
        { id: `ev-${t0}-4`, type: "invoice", timestamp: stamp, title: "Faktúra", content: "", fileName: files[0].name, fileSize: files[0].size, fileType: "invoice", attachments: files },
        { id: `ev-${t0}-5`, type: "note", timestamp: stamp, title: "Predaj a výdaj tovaru", content: "sale", amount: 250.25, author: "Probe" },
      ],
    };
    const r = await post({ baseSyncedAt: await clock(), leads: [lead] });
    check("POST field-complete lead 200", r.status === 200 && r.body?.success === true, `status=${r.status} body=${JSON.stringify(r.body)?.slice(0, 300)}`);
    const back = ((await json("/sync.php")).body?.leads || []).find((l) => l.id === fullLeadId);
    const scalar = ["name", "city", "clientType", "status", "source", "owner", "value", "rating", "createdAt", "phone", "email",
      "companyId", "taxId", "vatId", "contactPerson", "contactFirstName", "contactLastName", "website", "establishmentDate", "legalForm", "skNace", "organizationSize",
      "ownershipType", "dataSource", "dissolutionDate", "region", "district", "interestNote", "referralLeadId", "clientId", "aiSummary",
      "aiSummaryFingerprint", "clientCategoryId", "archived", "address", "vatValidationResult", "followUps"];
    const d = diffKeys(back, lead, scalar);
    check("lead: every field reads back unchanged", !!back && d.length === 0, `diffs=${d.map((k) => `${k}=${JSON.stringify(back?.[k])}`).join(" ")}`);
    check("lead: categories read back", deepEq([...(back?.categories || [])].sort(), [...lead.categories].sort()), `categories=${JSON.stringify(back?.categories)}`);
    // An older browser bundle has no `clientId` and never sends one. Its edit of the
    // lead must change the lead and leave the link to the client alone.
    const stale = { ...back, city: "Žilina (stale bundle)" };
    delete stale.clientId;
    const rStale = await post({ baseSyncedAt: await clock(), leads: [stale] });
    const afterStale = ((await json("/sync.php")).body?.leads || []).find((l) => l.id === fullLeadId);
    check("lead: an edit from a bundle without clientId keeps the client link", rStale.status === 200 && afterStale?.city === stale.city && afterStale?.clientId === lead.clientId, `status=${rStale.status} city=${afterStale?.city} clientId=${JSON.stringify(afterStale?.clientId)}`);
    const byId = Object.fromEntries((back?.timeline || []).map((e) => [e.id, e]));
    const teKeys = ["type", "timestamp", "title", "content", "amount", "extraTime", "fileName", "fileSize", "fileType", "attachments", "author", "audioFile", "transcription"];
    const teDiffs = lead.timeline.flatMap((e) => diffKeys(byId[e.id], e, teKeys.filter((k) => k in e)).map((k) => `${e.type}.${k}=${JSON.stringify(byId[e.id]?.[k])}`));
    check("lead: every timeline entry shape reads back unchanged", teDiffs.length === 0, teDiffs.join(" "));
    check("lead: a note that logged a sale keeps its amount", byId[`ev-${t0}-5`]?.amount === 250.25, `amount=${JSON.stringify(byId[`ev-${t0}-5`]?.amount)}`);

    // A person record stores its OWN first and last name in the contact parts; the
    // display name keeps the user's order and contactPerson stays empty (B1.7).
    const personLeadId = `${PREFIX}person-${t0}`;
    const personLead = {
      id: personLeadId, name: `${PREFIX}Kovács Péter`, city: "Komárno", clientType: "person", status: "new",
      source: "Web", owner: "Probe", value: 0, rating: 0, createdAt: "2026-02-01",
      contactFirstName: "Péter", contactLastName: "Kovács", timeline: [],
    };
    const rPerson = await post({ baseSyncedAt: await clock(), leads: [personLead] });
    const personBack = ((await json("/sync.php")).body?.leads || []).find((l) => l.id === personLeadId);
    check("person lead: POST 200", rPerson.status === 200 && rPerson.body?.success === true, `status=${rPerson.status} body=${JSON.stringify(rPerson.body)?.slice(0, 300)}`);
    check("person lead: own first and last name read back", personBack?.contactFirstName === "Péter" && personBack?.contactLastName === "Kovács", `first=${JSON.stringify(personBack?.contactFirstName)} last=${JSON.stringify(personBack?.contactLastName)}`);
    check("person lead: contactPerson stays empty, name unchanged", !personBack?.contactPerson && personBack?.name === personLead.name, `contactPerson=${JSON.stringify(personBack?.contactPerson)} name=${JSON.stringify(personBack?.name)}`);

    // Hiding an imported mail entry as the ONLY change to the lead. The row is
    // inserted the way api/mail_broker.php does (with seconds); the lead is
    // pushed once unchanged first so the timestamps are already normalised —
    // that is the state in which the hide used to be dropped as "identical".
    const mailId = `email-${t0}-probe`;
    phpFile("ccrm-mail-row.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$pdo->prepare("INSERT INTO timeline_events (id, lead_id, type, timestamp, title, content, is_outgoing) VALUES (?,?,?,?,?,?,?)")
    ->execute([${JSON.stringify(mailId)}, ${JSON.stringify(fullLeadId)}, 'email', '2026-03-05 08:00:37', 'Re: ponuka', 'body', 0]);
echo 'ok';`);
    const g2 = await json("/sync.php");
    const l2 = (g2.body?.leads || []).find((l) => l.id === fullLeadId);
    check("lead: imported mail entry is served", !!l2?.timeline?.some((e) => e.id === mailId), `timeline=${(l2?.timeline || []).map((e) => e.id).join(",")}`);
    await post({ baseSyncedAt: g2.body?.serverTime, leads: [l2] });
    const g3 = await json("/sync.php");
    const l3 = (g3.body?.leads || []).find((l) => l.id === fullLeadId);
    const hidden = { ...l3, timeline: (l3?.timeline || []).map((e) => (e.id === mailId ? { ...e, hidden: true } : e)) };
    const r3 = await post({ baseSyncedAt: g3.body?.serverTime, leads: [hidden] });
    const l4 = ((await json("/sync.php")).body?.leads || []).find((l) => l.id === fullLeadId);
    check("lead: hiding a mail entry as the only change persists", r3.body?.success === true && !l4?.timeline?.some((e) => e.id === mailId), `stillServed=${!!l4?.timeline?.some((e) => e.id === mailId)}`);
    check("lead: hiding a mail entry leaves the other entries alone", (l4?.timeline || []).length === lead.timeline.length, `count=${(l4?.timeline || []).length}`);
  }

  // Project attribute values must come back with the type they were saved
  // with, in both dynamic tables; and a project-type record that omits its
  // attribute lists must not drop the columns behind them.
  {
    const s = t0;
    const ptId = `${PT_ID}-b`;
    const aText = `attr_${s}_t`, aBool = `attr_${s}_b`, aMulti = `attr_${s}_m`, aMoney = `attr_${s}_money`, aOne = `attr_${s}_one`;
    const tText = `tattr_${s}_t`, tBool = `tattr_${s}_b`, tOne = `tattr_${s}_one`, tOff = `tattr_${s}_off`;
    const attrs = [
      { id: aText, name: "Text", type: "textfield" }, { id: aBool, name: "Bool", type: "checkbox" },
      { id: aMulti, name: "Multi", type: "checkbox", options: ["A", "B", "C"] }, { id: aMoney, name: "Money", type: "money" },
      { id: aOne, name: "Radio", type: "radio", options: ["1", "2"] },
    ];
    const tet = [{ id: `tet_${s}`, name: "Note", attributes: [
      { id: tText, name: "T", type: "textfield" }, { id: tBool, name: "B", type: "checkbox" },
      { id: tOne, name: "One", type: "radio", options: ["1", "2"] }, { id: tOff, name: "Off", type: "checkbox" },
    ] }];
    const ptCreate = await post({ baseSyncedAt: await clock(), projectTypes: [{
      id: ptId, name: `${PREFIX}TypeB`, description: "", icon: "Briefcase", color: "#0ea5e9", attributes: attrs,
      hasTimeline: true, hasGantt: false, hasDeadline: false, deadlineWarningDays: 0, deadlineRequired: false,
      hasFiles: false, fileFields: [], listColumns: [], timelineEventTypes: tet, timelineAttributes: [],
    }] });
    const projId = `${PREFIX}typed-${s}`;
    const data = { [aText]: "42", [aBool]: true, [aMulti]: ["A", "B"], [aMoney]: { amount: 12.5, currency: "EUR" }, [aOne]: "1" };
    const teData = { [tText]: "42", [tBool]: true, [tOne]: "1", [tOff]: false };
    const pCreate = await post({ baseSyncedAt: ptCreate.body?.serverTime, projects: [{
      id: projId, name: `${PREFIX}Typed`, projectTypeId: ptId, status: "active", clientId: null, managers: [], data,
      timeline: [{ id: `te-${s}`, type: "note", eventType: `tet_${s}`, timestamp: "2026-01-01 10:00:00", title: "Kickoff", content: "", data: teData }],
      gantt: [],
    }] });
    check("POST typed project 200", pCreate.status === 200 && pCreate.body?.success === true, `status=${pCreate.status} body=${JSON.stringify(pCreate.body)?.slice(0, 300)}`);
    let p = ((await json("/sync.php")).body?.projects || []).find((x) => x.id === projId);
    check("project data: text \"42\" stays a string", p?.data?.[aText] === "42", `value=${JSON.stringify(p?.data?.[aText])}`);
    check("project data: checkbox true stays a boolean", p?.data?.[aBool] === true, `value=${JSON.stringify(p?.data?.[aBool])}`);
    check("project data: multi-select reads back as a list", deepEq(p?.data?.[aMulti], ["A", "B"]), `value=${JSON.stringify(p?.data?.[aMulti])}`);
    check("project data: money reads back as {amount,currency}", deepEq(p?.data?.[aMoney], { amount: 12.5, currency: "EUR" }), `value=${JSON.stringify(p?.data?.[aMoney])}`);
    check("project data: option \"1\" stays a string", p?.data?.[aOne] === "1", `value=${JSON.stringify(p?.data?.[aOne])}`);
    let te = p?.timeline?.[0]?.data;
    check("project timeline attr: text \"42\" stays a string", te?.[tText] === "42", `value=${JSON.stringify(te?.[tText])}`);
    check("project timeline attr: checkbox true stays a boolean", te?.[tBool] === true, `value=${JSON.stringify(te?.[tBool])}`);
    check("project timeline attr: option \"1\" stays a string", te?.[tOne] === "1", `value=${JSON.stringify(te?.[tOne])}`);
    check("project timeline attr: checkbox false stays a boolean", te?.[tOff] === false, `value=${JSON.stringify(te?.[tOff])}`);

    // Partial type record: rename only.
    const rename = await post({ baseSyncedAt: await clock(), projectTypes: [{ id: ptId, name: `${PREFIX}TypeB renamed`, icon: "Briefcase", color: "#0ea5e9", hasTimeline: true }] });
    const g = await json("/sync.php");
    const pt = (g.body?.projectTypes || []).find((x) => x.id === ptId);
    p = (g.body?.projects || []).find((x) => x.id === projId);
    te = p?.timeline?.[0]?.data;
    check("project type: a record without `attributes` keeps the stored attributes", rename.body?.success === true && (pt?.attributes || []).length === attrs.length, `attributes=${(pt?.attributes || []).length} name=${pt?.name}`);
    check("project type: a record without `timelineEventTypes` keeps them", (pt?.timelineEventTypes || []).length === 1, `types=${(pt?.timelineEventTypes || []).length}`);
    check("project type: the partial record keeps every attribute value", p?.data?.[aText] === "42" && deepEq(p?.data?.[aMulti], ["A", "B"]) && te?.[tText] === "42", `data=${JSON.stringify(p?.data)} te=${JSON.stringify(te)}`);
  }

  // Unified entry row: currency chosen, amount left blank.
  const ueId = `${PREFIX}ue-${t0}`;
  {
    const r = await post({ baseSyncedAt: await clock(),
      unifiedEntries: [{ id: ueId, name: `${PREFIX}Register`, entryName: "Entry", folderName: "Folder", icon: "Box", color: "#111111",
        modules: ["title", "money"], folderModules: [], foldersEnabled: false, showFolderSummary: false, warningDays: 0, archived: false }],
      unifiedEntriesData: { [ueId]: [{ id: `${ueId}-r1`, title: "Row", moneyCurrency: "USD", isFolder: false, parentId: null }] },
    });
    check("POST unified entry with a currency-only money row 200", r.status === 200 && r.body?.success === true, `status=${r.status} body=${JSON.stringify(r.body)?.slice(0, 300)}`);
    const rows = (await json("/sync.php")).body?.unifiedEntriesData?.[ueId] || [];
    const row = rows.find((x) => x.id === `${ueId}-r1`);
    check("unified entry: currency reads back when the amount is blank", row?.moneyCurrency === "USD", `row=${JSON.stringify(row)}`);
  }

  // Invoice / offer: status date, and line precision beyond two decimals.
  const ioId2 = `${PREFIX}io2-${t0}`;
  {
    const r = await post({ baseSyncedAt: await clock(), invoicesOffers: [{
      id: ioId2, type: "price_offer", documentNumber: `PROBE2-${t0}`, clientName: `${PREFIX}Offer2`, title: `${PREFIX}Offer2`,
      status: "sent", statusChangedAt: "2026-09-19", issuedAt: "2026-09-19",
      items: [{ id: `${ioId2}-i1`, name: "Lišta", quantity: 2.345, unit: "m", unitPrice: 0.125, vatRate: 0, discountPct: 0, totalPrice: 0.29 }],
    }] });
    check("POST offer with statusChangedAt and 3-decimal line 200", r.status === 200 && r.body?.success === true, `status=${r.status}`);
    const io = ((await json("/sync.php")).body?.invoicesOffers || []).find((x) => x.id === ioId2);
    check("offer: statusChangedAt reads back", io?.statusChangedAt === "2026-09-19", `value=${JSON.stringify(io?.statusChangedAt)}`);
    check("offer item: quantity 2.345 reads back exactly", io?.items?.[0]?.quantity === 2.345, `quantity=${JSON.stringify(io?.items?.[0]?.quantity)}`);
    check("offer item: unit price 0.125 reads back exactly", io?.items?.[0]?.unitPrice === 0.125, `unitPrice=${JSON.stringify(io?.items?.[0]?.unitPrice)}`);
  }

  // Financial records: the recurring-rule bookkeeping fields.
  const frId = `${PREFIX}fr-${t0}`;
  {
    const r = await post({ baseSyncedAt: await clock(), financialRecords: [
      { id: frId, type: "expense", subtype: "regular", title: "Nájom", amountPlanned: 500, amountReal: 0, currency: "EUR", status: "planned",
        issueDate: "2026-01-01", isRecurring: true, recurringFrequency: "monthly", recurringStartDate: "2026-01-01", recurringEndDate: "2026-09-19",
        recurringPlannedEndDate: "2027-12-31", recurringSkippedDates: ["2026-09-01", "2026-03-01"], recurringMaterializedThrough: "2026-09-19", recurringAmountHistory: [], attachments: [] },
      { id: `${frId}-one`, type: "expense", subtype: "regular", title: "Nájom – september", amountPlanned: 520, amountReal: 520, currency: "EUR",
        status: "paid", issueDate: "2026-09-01", paidDate: "2026-09-01", recurringSourceId: frId, recurringOccurrenceDate: "2026-09-01", attachments: [] },
    ] });
    check("POST recurring rule + stand-in movement 200", r.status === 200 && r.body?.success === true, `status=${r.status} body=${JSON.stringify(r.body)?.slice(0, 300)}`);
    const frs = (await json("/sync.php")).body?.financialRecords || [];
    const rule = frs.find((x) => x.id === frId);
    const one = frs.find((x) => x.id === `${frId}-one`);
    check("financial record: recurringPlannedEndDate reads back", rule?.recurringPlannedEndDate === "2027-12-31", `value=${JSON.stringify(rule?.recurringPlannedEndDate)}`);
    check("financial record: recurringSkippedDates read back (sorted)", deepEq(rule?.recurringSkippedDates, ["2026-03-01", "2026-09-01"]), `value=${JSON.stringify(rule?.recurringSkippedDates)}`);
    check("financial record: recurringMaterializedThrough reads back", rule?.recurringMaterializedThrough === "2026-09-19", `value=${JSON.stringify(rule?.recurringMaterializedThrough)}`);
    check("financial record: recurringSourceId / recurringOccurrenceDate read back", one?.recurringSourceId === frId && one?.recurringOccurrenceDate === "2026-09-01", `value=${JSON.stringify(pick(one, ["recurringSourceId", "recurringOccurrenceDate"]))}`);
  }

  // Users: activity log, metadata kept when omitted, e-mail change keeps the id.
  const probeUserId = `u-${PREFIX}${t0}`;
  {
    const emailA = `${PREFIX}${t0}@local.test`;
    const emailB = `${PREFIX}${t0}-renamed@local.test`;
    const act = [{ id: "a1", action: "Account provisioned", timestamp: "2026-09-19 10:00", type: "system" }];
    const r1 = await post({ baseSyncedAt: await clock(), users: [{ id: probeUserId, name: "Probe User", email: emailA, role: "Viewer", color: "#123456", metadata_json: { language: "sk" }, activityLog: act }] });
    check("POST user with activity log 200", r1.status === 200 && r1.body?.success === true, `status=${r1.status} body=${JSON.stringify(r1.body)?.slice(0, 300)}`);
    let u = ((await json("/sync.php")).body?.users || []).find((x) => x.id === probeUserId);
    check("user: activity log reads back", deepEq(u?.activityLog, act), `activityLog=${JSON.stringify(u?.activityLog)}`);
    const r2 = await post({ baseSyncedAt: await clock(), users: [{ id: probeUserId, name: "Probe User", email: emailB, role: "Viewer", color: "#123456" }] });
    const users = (await json("/sync.php")).body?.users || [];
    u = users.find((x) => x.id === probeUserId);
    const meta = typeof u?.metadata_json === "string" ? u.metadata_json : JSON.stringify(u?.metadata_json ?? null);
    check("user: e-mail change keeps the same record", r2.body?.success === true && u?.email === emailB && !users.some((x) => x.email === emailA), `email=${u?.email} seatRejections=${JSON.stringify(r2.body?.seatRejections)}`);
    check("user: metadata survives a record that omits it", /language/.test(meta || ""), `metadata=${meta}`);
    check("user: activity log survives a record that omits it", deepEq(u?.activityLog, act), `activityLog=${JSON.stringify(u?.activityLog)}`);
  }

  // Tasks: a field-complete round-trip, and a refused row is reported.
  {
    const taskId = `${PREFIX}task-${t0}`;
    const task = { id: taskId, title: "Úloha", description: "popis", priority: "high", startDate: "2026-09-01", deadline: "2026-09-30", deadlineTime: "14:30",
      status: "todo", owner: "Probe", assignedUsers: ["Probe"], relatedLeadId: fullLeadId, isLocking: true, archived: false,
      emailReminders: { Probe: "1h", "Ján Kováč": "morning" } };
    const r = await post({ baseSyncedAt: await clock(), tasks: [task, { id: `${taskId}-bad`, title: "x", deadline: "", owner: "", assignedUsers: [] }] });
    check("POST tasks 200", r.status === 200 && r.body?.success === true, `status=${r.status} body=${JSON.stringify(r.body)?.slice(0, 300)}`);
    check("task: a row the server refuses is reported as a conflict", (r.body?.conflicts?.tasks || []).includes(`${taskId}-bad`), `conflicts=${JSON.stringify(r.body?.conflicts)}`);
    const back = ((await json("/sync.php")).body?.tasks || []).find((x) => x.id === taskId);
    const keys = ["title", "description", "priority", "startDate", "deadline", "deadlineTime", "status", "owner", "assignedUsers", "relatedLeadId", "isLocking", "archived", "emailReminders"];
    const d = diffKeys(back, task, keys);
    check("task: every field reads back unchanged", !!back && d.length === 0, `diffs=${d.map((k) => `${k}=${JSON.stringify(back?.[k])}`).join(" ")}`);
  }

  // Warehouse: quantities and prices beyond two decimals.
  const whId2 = `${PREFIX}wh2-${t0}`;
  const itemId = `${PREFIX}item-${t0}`;
  {
    const r = await post({ baseSyncedAt: await clock(),
      warehouses: [{ id: whId2, name: `${PREFIX}Warehouse2`, code: "PRB2" }],
      warehouseItems: [{ id: itemId, sku: `PRB-${t0}`, name: "Probe item", unit: "m", minStock: 0, optimalStock: 0, hasExpiration: false, defaultSellPrice: 0.125, avgPurchasePrice: 0, lastPurchasePrice: 0.125 }],
      warehouseStock: [{ warehouseId: whId2, itemId, quantity: 2.345, reservedQuantity: 0, location: "" }],
    });
    check("POST warehouse item + stock 200", r.status === 200 && r.body?.success === true, `status=${r.status} body=${JSON.stringify(r.body)?.slice(0, 300)}`);
    const g = (await json("/sync.php")).body || {};
    const stock = (g.warehouseStock || []).find((s) => s.itemId === itemId && s.warehouseId === whId2);
    const item = (g.warehouseItems || []).find((i) => i.id === itemId);
    check("warehouse stock: quantity 2.345 reads back exactly", stock?.quantity === 2.345, `stock=${JSON.stringify(stock)}`);
    check("warehouse item: sell price 0.125 reads back exactly", item?.defaultSellPrice === 0.125, `defaultSellPrice=${JSON.stringify(item?.defaultSellPrice)}`);
  }

  // Voice note on a timeline entry must not file a phantom meeting.
  const noteEventId = `note_event_${t0}`;
  {
    const fd = new FormData();
    fd.append("meetingId", noteEventId);
    fd.append("audio", new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: "audio/webm" }), "note.webm");
    const res = await fetch(`${BASE}/api/upload_audio.php`, { method: "POST", body: fd, headers: { Cookie: cookieHeader() } });
    let up = null;
    try { up = await res.json(); } catch { /* keep null */ }
    check("upload_audio: timeline voice note accepted", res.status === 200 && up?.success === true, `status=${res.status} body=${JSON.stringify(up)?.slice(0, 200)}`);
    const meetings = (await json("/sync.php")).body?.meetingNotes || [];
    check("upload_audio: no phantom \"Untitled Note\" meeting is created", !meetings.some((m) => m.id === noteEventId), `meeting=${JSON.stringify(meetings.find((m) => m.id === noteEventId))}`);
  }

  // Settings: every name-keyed map must travel as an object, even when empty.
  {
    const s = (await json("/sync.php")).body?.settings || {};
    const bad = ["leadStateColors", "leadSourceColors", "leadCategoryColors", "leadStageGroups", "leadStateParents", "leadStateFollowUp"]
      .filter((k) => Array.isArray(s[k]));
    check("settings: name-keyed maps are objects, never arrays", bad.length === 0, `arrays=${bad.join(",")}`);
  }

  // Child rows move their parent's updated_at, and only on a real change.
  await changeVisibilityChecks({ post, clock, check, phpFile, json, del, deletedOk, types: (await json("/sync.php")).body?.projectTypes || [] });

  await incidentReplays({ json, post, clock, check, phpFile, del });

  await recordVersionReplays({ json, post, check, phpFile, types: (await json("/sync.php")).body?.projectTypes || [] });

  phpFile("ccrm-cleanup-rows.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$pdo->exec("DELETE FROM tasks WHERE id LIKE '${PREFIX}%'");
$pdo->exec("DELETE FROM warehouse_movements WHERE id LIKE '${PREFIX}%'");
$pdo->exec("DELETE FROM deleted_records WHERE entity_id LIKE '${PREFIX}%' OR entity_id LIKE 'client-${PREFIX}%'");
$pdo->exec("DELETE FROM leads WHERE id LIKE 'client-${PREFIX}%'");
$pdo->exec("DELETE FROM meeting_notes WHERE id LIKE '${PREFIX}%'");
$pdo->exec("DELETE FROM timeline_events WHERE lead_id LIKE '${PREFIX}%'");
$pdo->exec("DELETE FROM leads WHERE id LIKE '${PREFIX}%'");
$pdo->exec("DELETE FROM warehouse_items WHERE id LIKE '${PREFIX}%'");
$pdo->exec("DELETE FROM warehouses WHERE id LIKE '${PREFIX}%'");
$pdo->exec("DELETE FROM projects WHERE id LIKE '${PREFIX}%'");
$pdo->exec("DELETE FROM invoices_offers WHERE id LIKE '${PREFIX}%'");
$pdo->exec("DELETE FROM tickets WHERE id LIKE '${PREFIX}%'");
$pdo->exec("DELETE FROM financial_records WHERE id LIKE '${PREFIX}%'");
$pdo->exec("DELETE FROM project_types WHERE id LIKE '${PREFIX}%'");
$pdo->exec("DELETE FROM unified_entries WHERE id LIKE '${PREFIX}%'");
$pdo->exec("DELETE FROM meeting_notes WHERE id LIKE 'note_event_%' AND title = 'Untitled Note' AND notes = '[]'");
$pdo->exec("DELETE FROM users WHERE email LIKE '${PREFIX}%' AND email <> " . $pdo->quote(${JSON.stringify(EMAIL)}));
@array_map('unlink', glob('/var/www/html/uploads/meeting_audio_note_event_*'));
// The throwaway type's dynamic tables — this run's and any earlier run that died.
$tbls = $pdo->query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND (TABLE_NAME LIKE 'proj%${PT_TABLE_STEM}%' OR TABLE_NAME LIKE 'ue_ccrmdelprobeue%')")->fetchAll(PDO::FETCH_COLUMN);
foreach ($tbls as $t) { $pdo->exec("DROP TABLE IF EXISTS " . $t); }
`);
} finally {
  phpFile("ccrm-cleanup-user.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$pdo->prepare('DELETE FROM users WHERE email=?')->execute([${JSON.stringify(EMAIL)}]);
echo 'cleaned';
`);
}

console.log("\n---");
console.log(`passed: ${ok.length}  failed: ${findings.length}`);
if (findings.length) {
  for (const f of findings) console.log(`  - ${f.name}: ${f.detail}`);
  process.exit(1);
}

/**
 * Change visibility through sync.php (docs/audits/mcp-change-visibility-audit.md).
 * RC3a, child bumps: a changed project manager, Gantt row,
 * invoice line item, meeting action item or movement line moves the parent's updated_at; an unchanged
 * re-save does not. Needs the Docker backend this script already uses (DB access through phpFile()).
 * The parent is aged with UPDATE ... updated_at = FROM_UNIXTIME(1590998400) before each push, so a bump
 * is any later value and "unchanged" is exactly the aged one.
 * RC7b, tombstones: a named delete leaves one deleted_records row (name, who, client flag), a child rewrite none.
 */
async function changeVisibilityChecks({ post, clock, check, phpFile, json, del, deletedOk, types }) {
  const AGED = 1590998400;
  const t = Date.now();
  const stamp = (table, id) => Number(phpFile("ccrm-child-ts.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$st = $pdo->prepare('SELECT UNIX_TIMESTAMP(updated_at) FROM ${table} WHERE id = ?');
$st->execute([${JSON.stringify(id)}]);
echo (string)$st->fetchColumn();
`));
  const age = (table, id) => phpFile("ccrm-child-age.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$pdo->prepare('UPDATE ${table} SET updated_at = FROM_UNIXTIME(${AGED}) WHERE id = ?')->execute([${JSON.stringify(id)}]);
echo 'aged';
`);
  // Push `body` for a record aged first; "moved" is true when its updated_at left the aged value.
  const bumped = async (table, id, body) => {
    age(table, id);
    const r = await post({ baseSyncedAt: await clock(), ...body });
    const ts = stamp(table, id);
    return { ok: r.status === 200 && r.body?.success === true, moved: ts > AGED + 3600, detail: `status=${r.status} ts=${ts}` };
  };
  const expectMoved = (name, res, moved) => check(name, res.ok && res.moved === moved, `${res.detail} moved=${res.moved}`);

  const admin = ((await json("/sync.php")).body?.users || [])[0]?.id;
  const typeId = types[0]?.id;
  const pid = `ccrm-del-probe-bump-proj-${t}`;
  if (typeId && admin) {
    const proj = (managers, gantt) => ({ projects: [{ id: pid, name: "ccrm-del-probe bump project", projectTypeId: typeId, status: "active", managers, data: {}, timeline: [], gantt }] });
    const g1 = [{ id: `${pid}-g1`, title: "Milestone 1", startDate: "2026-01-01", endDate: "2026-01-05", progress: 0 }];
    const made = await post({ baseSyncedAt: await clock(), ...proj([admin], g1) });
    check("bump: project with a manager and a Gantt row created", made.status === 200 && made.body?.success === true, `status=${made.status}`);
    expectMoved("bump: re-saving the same managers and Gantt rows leaves updated_at alone", await bumped("projects", pid, proj([admin], g1)), false);
    expectMoved("bump: a fresh Gantt row id with the same content is not a change", await bumped("projects", pid, proj([admin], [{ ...g1[0], id: `${pid}-g1b` }])), false);
    expectMoved("bump: removing the project manager moves updated_at", await bumped("projects", pid, proj([], g1)), true);
    expectMoved("bump: changing a Gantt row moves updated_at", await bumped("projects", pid, proj([], [{ ...g1[0], title: "Milestone 1 (moved)", endDate: "2026-01-09" }])), true);
  } else {
    console.log("SKIP  project child bumps — no project type or user on this install");
  }

  const ioId = `ccrm-del-probe-bump-io-${t}`;
  const io = (items) => ({ invoicesOffers: [{ id: ioId, type: "price_offer", documentNumber: `PROBE-BUMP-${t}`, clientName: "ccrm-del-probe bump", title: "ccrm-del-probe bump", status: "draft", items }] });
  const line = { id: `${ioId}-i1`, name: "Probe line", quantity: 2, unitPrice: 10, vatRate: 20, totalPrice: 20 };
  await post({ baseSyncedAt: await clock(), ...io([line]) });
  expectMoved("bump: re-saving the same invoice line items leaves updated_at alone", await bumped("invoices_offers", ioId, io([line])), false);
  expectMoved("bump: line items re-sent under fresh ids with the same content are not a change", await bumped("invoices_offers", ioId, io([{ ...line, id: `${ioId}-i9` }])), false);
  expectMoved("bump: changing a line item quantity moves updated_at", await bumped("invoices_offers", ioId, io([{ ...line, quantity: 3, totalPrice: 30 }])), true);

  const mid = `ccrm-del-probe-bump-meet-${t}`;
  const meet = (status) => ({ meetingNotes: [{ id: mid, title: "ccrm-del-probe bump meeting", date: "2026-01-02", automatedTasks: [{ id: `${mid}-t1`, title: "Action", priority: "medium", status }] }] });
  await post({ baseSyncedAt: await clock(), ...meet("todo") });
  expectMoved("bump: re-saving the same action items leaves the meeting's updated_at alone", await bumped("meeting_notes", mid, meet("todo")), false);
  expectMoved("bump: changing an action item moves the meeting's updated_at", await bumped("meeting_notes", mid, meet("done")), true);

  const whId = `ccrm-del-probe-bump-wh-${t}`;
  const itemId = `ccrm-del-probe-bump-item-${t}`;
  const movId = `ccrm-del-probe-bump-mov-${t}`;
  const mov = (quantity) => ({ warehouseMovements: [{ id: movId, documentNumber: `PROBE-MOV-${t}`, type: "inward", status: "confirmed", warehouseId: whId, issuedAt: "2026-01-02 10:00:00", items: [{ id: `${movId}-l1`, itemId, quantity, unitPurchasePrice: 1, unitSellPrice: 2, totalPrice: quantity }] }] });
  const stock = await post({ baseSyncedAt: await clock(),
    warehouses: [{ id: whId, name: "ccrm-del-probe bump warehouse", code: `PB${String(t).slice(-6)}` }],
    warehouseItems: [{ id: itemId, sku: `PRB-BUMP-${t}`, name: "Probe bump item", unit: "ks", minStock: 0, optimalStock: 0, hasExpiration: false, defaultSellPrice: 0, avgPurchasePrice: 0, lastPurchasePrice: 0 }],
    ...mov(1),
  });
  check("bump: stock fixture created", stock.status === 200 && stock.body?.success === true, `status=${stock.status}`);
  expectMoved("bump: re-saving the same movement lines leaves updated_at alone", await bumped("warehouse_movements", movId, mov(1)), false);
  expectMoved("bump: changing a movement line quantity moves updated_at", await bumped("warehouse_movements", movId, mov(5)), true);

  // ---- Deletions leave tombstones (deleted_records, RC7b). Child rewrites above (managers, Gantt rows, line
  // items, action items, movement lines) are not deletions of a record: nothing may be logged for them.
  const tomb = (entityId) => JSON.parse(phpFile("ccrm-tomb-q.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$st = $pdo->prepare('SELECT id, entity, entity_id, label, deleted_by, extra, batch_id, deleted_by_id, (snapshot IS NOT NULL) AS has_snapshot FROM deleted_records WHERE entity_id LIKE ? ORDER BY id');
$st->execute([${JSON.stringify(entityId)}]);
echo json_encode($st->fetchAll(PDO::FETCH_ASSOC));
`));
  check("tombstone: rewriting child rows logged nothing", tomb(`ccrm-del-probe-bump-%`).length === 0, JSON.stringify(tomb(`ccrm-del-probe-bump-%`)));

  const personId = `ccrm-del-probe-tomb-lead-${t}`;
  const clientId = `client-ccrm-del-probe-tomb-${t}`;
  const leadRec = (id, clientType) => ({ id, name: `ccrm-del-probe tomb ${clientType}`, clientType, status: "new", source: "website", owner: "Probe", value: 0, rating: 3, city: "Probe", createdAt: "2026-01-01", timeline: [], categories: [] });
  await post({ baseSyncedAt: await clock(), leads: [leadRec(personId, "person"), leadRec(clientId, "business")] });
  const delBoth = await del([{ entity: "lead", id: personId }, { entity: "lead", id: clientId }]);
  check("tombstone: named lead and client delete accepted", deletedOk(delBoth, 2), `status=${delBoth.status} body=${JSON.stringify(delBoth.body)?.slice(0, 300)}`);
  const lt = tomb(personId)[0];
  check("tombstone: a deleted lead is logged with its name, who deleted it and client:false", lt?.entity === "leads" && lt.label === "ccrm-del-probe tomb person" && lt.deleted_by === "Probe" && lt.extra === '{"client":false}', JSON.stringify(lt));
  const ct = tomb(clientId)[0];
  check("tombstone: a deleted client record is logged with client:true", ct?.entity === "leads" && ct.extra === '{"client":true}', JSON.stringify(ct));

  // Recycle bin (docs/SYNC-SAFETY.md phase 2): the same request keeps a snapshot and one batch id for everything it deleted.
  check("tombstone: a deleted lead keeps a snapshot, and one request shares one batch id", Number(lt?.has_snapshot) === 1 && !!lt.batch_id && lt.batch_id === ct?.batch_id, JSON.stringify([lt, ct]));
  const gone = await del([{ entity: "meeting", id: mid }, { entity: "invoice_offer", id: ioId }, { entity: "warehouse_movement", id: movId }, ...(typeId && admin ? [{ entity: "project", id: pid }] : [])]);
  check("tombstone: named delete of a meeting, invoice, movement and project accepted", deletedOk(gone, typeId && admin ? 4 : 3), `status=${gone.status} body=${JSON.stringify(gone.body)?.slice(0, 300)}`);
  const mt = tomb(mid)[0];
  check("tombstone: a deleted meeting is logged with its title", mt?.entity === "meeting_notes" && mt.label === "ccrm-del-probe bump meeting", JSON.stringify(mt));
  const it = tomb(ioId)[0];
  check("tombstone: a deleted invoice is logged by its document number", it?.entity === "invoices_offers" && it.label === `PROBE-BUMP-${t}`, JSON.stringify(it));
  const vt = tomb(movId)[0];
  check("tombstone: a deleted stock movement is logged", vt?.entity === "warehouse_movements" && vt.label === `PROBE-MOV-${t}`, JSON.stringify(vt));
  if (typeId && admin) {
    const pt = tomb(pid)[0];
    check("tombstone: a deleted project is logged with its name", pt?.entity === "projects" && pt.label === "ccrm-del-probe bump project", JSON.stringify(pt));
  }
  check("tombstone: deleting a record logs the record only, not its child rows", tomb(`ccrm-del-probe-bump-%`).every((r) => ["meeting_notes", "invoices_offers", "warehouse_movements", "projects"].includes(r.entity)), JSON.stringify(tomb(`ccrm-del-probe-bump-%`)));
  const again = tomb(personId).length;
  const twice = await del([{ entity: "lead", id: personId }]);
  check("a record that is already gone is answered not_found", twice.body?.results?.[0]?.status === "not_found", JSON.stringify(twice.body));
  check("tombstone: deleting a record that is already gone logs nothing more", tomb(personId).length === again, `before=${again} after=${tomb(personId).length}`);
  // Restore from the recycle bin: the lead comes back, the tombstone is marked, a second restore is refused.
  const restoreOut = JSON.parse(phpFile("ccrm-restore-q.php", `<?php
require '/var/www/html/config.php';
require_once '/var/www/html/api/deleted_records_restore.php';
$pdo = get_db_connection();
$tid = (int)$pdo->query("SELECT MIN(id) FROM deleted_records WHERE entity = 'leads' AND entity_id = " . $pdo->quote(${JSON.stringify(personId)}))->fetchColumn();
$first = ccrm_restore_deleted($pdo, $tid, null);
$second = ccrm_restore_deleted($pdo, $tid, null);
$back = (int)$pdo->query("SELECT COUNT(*) FROM leads WHERE id = " . $pdo->quote(${JSON.stringify(personId)}))->fetchColumn();
$pdo->exec("DELETE FROM leads WHERE id = " . $pdo->quote(${JSON.stringify(personId)})); // leave nothing behind
echo json_encode(['first' => $first['ok'], 'second' => $second['code'], 'back' => $back]);
`));
  check("recycle bin: a deleted lead is restored once; a second restore is refused", restoreOut.first === true && restoreOut.second === "already_restored" && restoreOut.back === 1, JSON.stringify(restoreOut));
}

/**
 * Incident replays (docs/SYNC-SAFETY.md, phase 5). Each one is a save that, before phase 4, deleted
 * business records or reset stored settings. After it: zero rows deleted, zero passkeys / remembered
 * logins lost, nothing stored changed, and the answer tells the tab (deletesIgnored / reloadRequired).
 *
 * Safety first: this script runs against whatever backend CCRM_PROBE_URL serves. A sentinel save naming one
 * probe lead deleted runs first; if that lead is gone afterwards the server still deletes through
 * sync.php, and no replay runs (they would wipe the install they are pointed at).
 */
async function incidentReplays({ json, post, clock, check, phpFile, del }) {
  const stamp = Date.now();
  const sentinelId = `ccrm-del-probe-sentinel-${stamp}`;
  const lead = { id: sentinelId, name: "ccrm-del-probe sentinel", clientType: "person", status: "new", source: "website", owner: "Probe", value: 0, rating: 3, city: "Probe", createdAt: "2026-01-01", timeline: [], categories: [] };
  await post({ baseSyncedAt: await clock(), leads: [lead] });
  const sentinel = await post({ baseSyncedAt: await clock(), leads: [], deleted: { leads: [sentinelId] } });
  const survived = ((await json("/sync.php")).body?.leads || []).some((l) => l.id === sentinelId);
  if (!survived) {
    check("replays: this server no longer deletes through sync.php (sentinel)", false, `the probe lead was deleted by a save: status=${sentinel.status}. Replays NOT run.`);
    return;
  }
  check("replays: a save naming a probe lead deleted leaves it (sentinel)", sentinel.body?.deletesIgnored === true, JSON.stringify(sentinel.body)?.slice(0, 200));
  await del([{ entity: "lead", id: sentinelId }]);

  const COUNT_TABLES = ["leads", "projects", "tasks", "employees", "warehouses", "warehouse_items", "financial_records", "invoices_offers", "orders", "tickets", "users", "user_passkeys", "user_remember_tokens", "custom_dashboards", "meeting_notes", "client_contacts", "project_types"];
  const counts = () => JSON.parse(phpFile("ccrm-replay-counts.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$out = [];
foreach (${JSON.stringify(COUNT_TABLES)} as $t) {
    try { $out[$t] = (int)$pdo->query("SELECT COUNT(*) FROM \`$t\`")->fetchColumn(); } catch (\\Throwable $e) { $out[$t] = -1; }
}
echo json_encode($out);
`));
  const unchanged = (before, after) => COUNT_TABLES.filter((t) => before[t] !== after[t]).map((t) => `${t}:${before[t]}->${after[t]}`);
  const idsOf = (body, key) => (body?.[key] || []).map((r) => r?.id).filter(Boolean);
  const everyId = async () => {
    const g = (await json("/sync.php")).body || {};
    const deleted = {};
    for (const key of ["leads", "projects", "tasks", "meetingNotes", "users", "employees", "warehouses", "warehouseItems", "financialRecords", "invoicesOffers", "orders", "tickets", "clientContacts", "customDashboards", "projectTypes"]) {
      const ids = idsOf(g, key);
      if (ids.length) deleted[key] = ids;
    }
    return { deleted, serverTime: g.serverTime };
  };
  const replay = async (name, makeBody, legacy = false) => {
    const before = counts();
    const { deleted, serverTime } = await everyId();
    const body = makeBody({ deleted, serverTime });
    const res = await json("/sync.php", { method: "POST", body: JSON.stringify(legacy ? body : { syncProtocol: 2, ...body }) });
    const after = counts();
    const changed = unchanged(before, after);
    check(`replay ${name}: zero rows deleted (counts of ${COUNT_TABLES.length} tables)`, res.status === 200 && changed.length === 0, `status=${res.status} changed=${changed.join(",") || "(none)"} body=${JSON.stringify(res.body)?.slice(0, 200)}`);
    check(`replay ${name}: zero passkeys and remembered logins lost`, before.user_passkeys === after.user_passkeys && before.user_remember_tokens === after.user_remember_tokens, `passkeys ${before.user_passkeys}->${after.user_passkeys} tokens ${before.user_remember_tokens}->${after.user_remember_tokens}`);
    return res;
  };
  const empty = { leads: [], tasks: [], recurringTasks: [], projects: [], projectTypes: [], meetingNotes: [], customDashboards: [], warehouses: [], suppliers: [], warehouseItems: [], warehouseStock: [], warehouseBatches: [], warehouseMovements: [], financialCategories: [], financialRecords: [], invoicesOffers: [], aiCustomTemplates: [], clientCategories: [], clientContacts: [], offerCategories: [], employees: [], employeeSalaries: [], employeeVacations: [], orders: [], tickets: [], supportContracts: [], unifiedEntriesData: {} };

  // (a) the 2026-12-15 shape: an empty v2 state naming every record deleted.
  const a = await replay("(a) empty state naming every record", ({ deleted, serverTime }) => ({ baseSyncedAt: serverTime, ...empty, deleted }));
  check("replay (a): the answer tells the tab to pull", a.body?.deletesIgnored === true && a.body?.reloadRequired === true, JSON.stringify({ d: a.body?.deletesIgnored, r: a.body?.reloadRequired }));

  // (b) a legacy (v1) full snapshot with empty collections: omission used to mean deletion.
  const b = await replay("(b) legacy full snapshot with empty collections", ({ serverTime }) => ({ baseSyncedAt: serverTime, ...empty, users: [] }), true);
  check("replay (b): the answer tells the tab to pull", b.body?.deletesIgnored === true && b.body?.reloadRequired === true, JSON.stringify({ d: b.body?.deletesIgnored, r: b.body?.reloadRequired }));

  // (c) a users block naming every account (and a full snapshot omitting them).
  const c = await replay("(c) users block naming every account", ({ deleted, serverTime }) => ({ baseSyncedAt: serverTime, users: [], deleted: { users: deleted.users || [] } }));
  check("replay (c): the answer tells the tab to pull", c.body?.deletesIgnored === true, JSON.stringify(c.body?.deletesIgnored));
  const c2 = await replay("(c2) legacy snapshot with an empty users list", ({ serverTime }) => ({ baseSyncedAt: serverTime, users: [] }), true);
  check("replay (c2): the answer tells the tab to pull", c2.body?.deletesIgnored === true, JSON.stringify(c2.body?.deletesIgnored));

  // (d) a signed-in tab pushing right after login: empty refs, default settings, empty finance blobs.
  const defaults = { leadStates: ["nový", "kontaktovaný", "ponuka odoslaná", "prijatý", "zamietnutý"], leadSources: ["showroom", "facebook", "instagram", "web"], leadCategories: ["Produkty", "Služby"], divisions: [], divisionColors: {}, leadStateColors: {}, leadStageGroups: {}, leadStateFollowUp: {}, integrationsConfig: {}, clearSecrets: [] };
  // The install must hold values worth losing first: a fresh one stores the defaults already, and defaults over
  // defaults prove nothing. The originals are restored afterwards.
  const SEED = {
    LEAD_STATES: ["ccrm-del-probe nový", "ccrm-del-probe rozpracovaný", "ccrm-del-probe hotový", "ccrm-del-probe stratený"],
    LEAD_SOURCES: ["ccrm-del-probe web", "ccrm-del-probe odporúčanie", "ccrm-del-probe veľtrh", "ccrm-del-probe telefón"],
    DIVISIONS: ["ccrm-del-probe A", "ccrm-del-probe B", "ccrm-del-probe C"],
    FINANCIAL_MODE: "simplified",
    FINANCIAL_TREND: { weeklyBankBalances: { "2026-W50": 1200, "2026-W51": 1500 }, currentBankBalance: 1500 },
    INTEGRATIONS_CONFIG: { disabledModules: ["agency"], smtpHost: "ccrm-del-probe.example.test", smtpUser: "probe", smtpFrom: "probe@example.test", imapHost: "x", imapUser: "y" },
  };
  const readSettings = () => JSON.parse(phpFile("ccrm-replay-settings.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$rows = $pdo->query("SELECT \`key\`, \`value\` FROM system_settings WHERE \`key\` IN (${Object.keys(SEED).map((k) => `'${k}'`).join(",")})")->fetchAll(PDO::FETCH_KEY_PAIR);
echo json_encode($rows);
`));
  const writeSettings = (rows) => phpFile("ccrm-replay-settings-set.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
foreach (json_decode(${JSON.stringify(JSON.stringify(rows))}, true) as $k => $v) {
    if ($v === null) $pdo->prepare("DELETE FROM system_settings WHERE \`key\` = ?")->execute([$k]);
    else $pdo->prepare("INSERT INTO system_settings (\`key\`, \`value\`) VALUES (?, ?) ON DUPLICATE KEY UPDATE \`value\` = VALUES(\`value\`)")->execute([$k, $v]);
}
echo 'ok';
`);
  const originals = readSettings();
  writeSettings(Object.fromEntries(Object.entries(SEED).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])));
  try {
    const sBefore = readSettings();
    const d = await replay("(d) tab pushing right after login with empty refs", ({ serverTime }) => ({
      baseSyncedAt: serverTime, ...empty, settings: defaults,
      financialTrend: { weeklyBankBalances: {}, currentBankBalance: null }, financialMode: "connected", financialSimplifiedTable: [],
    }));
    const sAfter = readSettings();
    const settingsMoved = Object.keys(SEED).filter((k) => sBefore[k] !== sAfter[k]);
    check("replay (d): no stored setting changed (lists, finance mode, bank balances, integrations kept)", settingsMoved.length === 0, `changed=${settingsMoved.join(",")}`);
    check("replay (d): the answer names the refused settings", (d.body?.permissionSkipped || []).some((t) => String(t).startsWith("settings:")) && Object.keys(d.body?.conflicts?.settings || d.body?.conflicts || {}).length > 0, JSON.stringify({ skipped: d.body?.permissionSkipped, conflicts: d.body?.conflicts })?.slice(0, 300));
  } finally {
    writeSettings(Object.fromEntries(Object.keys(SEED).map((k) => [k, originals[k] ?? null])));
  }

  // (e) install defaults over a stored, filled-in setting, with and without the proof of load.
  const probeKey = "CUSTOM_LABELS"; // omitted means unchanged; a real key a client can send; a probe-only value is seeded
  const original = phpFile("ccrm-replay-labels-get.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$v = $pdo->query("SELECT \`value\` FROM system_settings WHERE \`key\` = 'CUSTOM_LABELS'")->fetchColumn();
echo $v === false ? '__none__' : $v;
`);
  const seeded = JSON.stringify({ "ccrm-del-probe": "x", a: "1", b: "2", c: "3", d: "4", e: "5", f: "6" });
  phpFile("ccrm-replay-labels-set.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$pdo->prepare("INSERT INTO system_settings (\`key\`, \`value\`) VALUES ('CUSTOM_LABELS', ?) ON DUPLICATE KEY UPDATE \`value\` = VALUES(\`value\`)")->execute([${JSON.stringify(seeded)}]);
echo 'seeded';
`);
  try {
    const g = (await json("/sync.php")).body || {};
    check("settings: the pull carries the stored versions (settingsVersions)", typeof g.settingsVersions === "object" && typeof g.settingsVersions?.CUSTOM_LABELS === "string", JSON.stringify(Object.keys(g.settingsVersions || {})).slice(0, 120));
    const noProof = await post({ baseSyncedAt: g.serverTime, settings: { customLabels: {} } });
    const stored = () => phpFile("ccrm-replay-labels-get2.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
echo $pdo->query("SELECT \`value\` FROM system_settings WHERE \`key\` = 'CUSTOM_LABELS'")->fetchColumn();
`);
    check("settings: an empty value over a stored one without the proof of load is skipped", stored() === seeded && (noProof.body?.permissionSkipped || []).includes("settings:CUSTOM_LABELS") && (noProof.body?.conflicts?.settings || []).includes("CUSTOM_LABELS"), `stored=${stored()} skipped=${JSON.stringify(noProof.body?.permissionSkipped)} conflicts=${JSON.stringify(noProof.body?.conflicts)}`);
    const wrong = await post({ baseSyncedAt: g.serverTime, settingsBase: { CUSTOM_LABELS: "0".repeat(40) }, settings: { customLabels: {} } });
    check("settings: a stale proof (another version) is skipped too", stored() === seeded && (wrong.body?.permissionSkipped || []).includes("settings:CUSTOM_LABELS"), `stored=${stored()}`);
    const proven = await post({ baseSyncedAt: g.serverTime, settingsBase: g.settingsVersions, settings: { customLabels: {} } });
    check("settings: with the stored version the same write is applied (the user emptied it on purpose)", proven.status === 200 && stored() === "[]" || stored() === "{}", `stored=${stored()} body=${JSON.stringify(proven.body)?.slice(0, 200)}`);
  } finally {
    phpFile("ccrm-replay-labels-restore.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$orig = ${JSON.stringify(original)};
if ($orig === '__none__') $pdo->exec("DELETE FROM system_settings WHERE \`key\` = 'CUSTOM_LABELS'");
else $pdo->prepare("INSERT INTO system_settings (\`key\`, \`value\`) VALUES ('CUSTOM_LABELS', ?) ON DUPLICATE KEY UPDATE \`value\` = VALUES(\`value\`)")->execute([$orig]);
echo 'restored';
`);
  }

  await settingsGuardReplays({ json, post, check, phpFile });
}

/**
 * The settings guard and the version echo, end to end (docs/SYNC-SAFETY.md, phase 4):
 *  - a save from an older bundle (no `settingsBase`) changes nothing, even a value that looks like no reset;
 *  - every guarded key can be edited twice in a row by a tab that adopts `settingsWritten`, emptying included;
 *  - a stale tab's roles are refused, a current tab's roles are written twice in a row;
 *  - the pull hands out versions of the keys the person may write and of no secret-bearing row.
 */
async function settingsGuardReplays({ json, post, check, phpFile }) {
  const KEYS = ["CUSTOM_LABELS", "FINANCIAL_MODE", "FINANCIAL_TREND", "FINANCIAL_SIMPLIFIED_TABLE", "EMPLOYEE_SETTINGS", "ROLES_RBAC", "VAPID_KEYS", "GITHUB_WEBHOOK_SECRET"];
  const read = () => JSON.parse(phpFile("ccrm-guard-read.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
$rows = $pdo->query("SELECT \`key\`, \`value\` FROM system_settings WHERE \`key\` IN (${KEYS.map((k) => `'${k}'`).join(",")})")->fetchAll(PDO::FETCH_KEY_PAIR);
echo json_encode($rows);
`));
  const write = (rows) => phpFile("ccrm-guard-write.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
foreach (json_decode(${JSON.stringify(JSON.stringify(rows))}, true) as $k => $v) {
    if ($v === null) $pdo->prepare("DELETE FROM system_settings WHERE \`key\` = ?")->execute([$k]);
    else $pdo->prepare("INSERT INTO system_settings (\`key\`, \`value\`) VALUES (?, ?) ON DUPLICATE KEY UPDATE \`value\` = VALUES(\`value\`)")->execute([$k, $v]);
}
echo 'ok';
`);
  const originals = read();
  try {
    let g = (await json("/sync.php")).body || {};
    // The roles must be stored for them to have a version: seed what the pull shows.
    write({ ROLES_RBAC: JSON.stringify(g.roles || []), VAPID_KEYS: JSON.stringify({ private: "ccrm-del-probe-secret" }), GITHUB_WEBHOOK_SECRET: "ccrm-del-probe-secret",
      CUSTOM_LABELS: JSON.stringify({ "ccrm-del-probe": "x", a: "1", b: "2", c: "3", d: "4", e: "5", f: "6" }) });
    g = (await json("/sync.php")).body || {};
    const vs = g.settingsVersions || {};
    check("versions: the pull hands out the versions of the keys an administrator writes, none of a secret-bearing row", typeof vs.CUSTOM_LABELS === "string" && typeof vs.ROLES_RBAC === "string" && !("VAPID_KEYS" in vs) && !("GITHUB_WEBHOOK_SECRET" in vs), JSON.stringify(Object.keys(vs)));
    check("versions: a version is not the plain SHA-1 of the stored text", vs.CUSTOM_LABELS !== undefined && !/^[0-9a-f]{40}$/.test(vs.CUSTOM_LABELS), vs.CUSTOM_LABELS);

    // An older bundle: no settingsBase. A change that looks like no reset is refused all the same.
    const stored = () => read();
    const before = stored().CUSTOM_LABELS;
    const old = await post({ baseSyncedAt: g.serverTime, settings: { customLabels: { "ccrm-del-probe": "changed", a: "1", b: "2", c: "3", d: "4", e: "5", f: "6" } } });
    check("old bundle: a changed setting without settingsBase is refused and the tab is told", stored().CUSTOM_LABELS === before && (old.body?.permissionSkipped || []).includes("settings:CUSTOM_LABELS") && (old.body?.conflicts?.settings || []).includes("CUSTOM_LABELS"), JSON.stringify(old.body)?.slice(0, 300));
    const same = await post({ baseSyncedAt: g.serverTime, settings: { customLabels: JSON.parse(before) } });
    check("old bundle: the value the key already holds is no change and raises nothing", same.status === 200 && !(same.body?.permissionSkipped || []).includes("settings:CUSTOM_LABELS"), JSON.stringify(same.body)?.slice(0, 300));
    const oldRoles = await post({ baseSyncedAt: g.serverTime, roles: [...(g.roles || []), { name: "ccrm-del-probe-old", permissions: {} }] });
    check("old bundle: roles without settingsBase are refused", !stored().ROLES_RBAC.includes("ccrm-del-probe-old") && (oldRoles.body?.permissionSkipped || []).includes("settings:ROLES_RBAC"), JSON.stringify(oldRoles.body)?.slice(0, 300));

    // A current tab: two consecutive edits of every guarded key, emptying one deliberately, adopting settingsWritten.
    let base = { ...vs };
    const adopt = (res) => { base = { ...base, ...(res.body?.settingsWritten || {}) }; };
    const send = async (name, key, body, expectStored) => {
      const res = await post({ baseSyncedAt: (await json("/sync.php")).body?.serverTime, settingsBase: base, ...body });
      const now = stored()[key];
      const skipped = (res.body?.permissionSkipped || []).includes(`settings:${key}`);
      check(`two edits in a row: ${name}`, res.status === 200 && !skipped && expectStored(now), `stored=${String(now).slice(0, 120)} skipped=${JSON.stringify(res.body?.permissionSkipped)}`);
      adopt(res);
      return res;
    };
    await send("labels, filled", "CUSTOM_LABELS", { settings: { customLabels: { x: "1", y: "2" } } }, (s) => s.includes('"x"'));
    await send("labels, emptied on purpose", "CUSTOM_LABELS", { settings: { customLabels: {} } }, (s) => s === "[]" || s === "{}");
    await send("labels, filled again", "CUSTOM_LABELS", { settings: { customLabels: { z: "3" } } }, (s) => s.includes('"z"'));
    await send("finance mode, simplified", "FINANCIAL_MODE", { financialMode: "simplified" }, (s) => s === "simplified");
    await send("finance mode, back to the default", "FINANCIAL_MODE", { financialMode: "connected" }, (s) => s === "connected");
    await send("finance table, filled", "FINANCIAL_SIMPLIFIED_TABLE", { financialSimplifiedTable: { rows: [{ a: 5 }] } }, (s) => s.includes("rows"));
    await send("finance table, a row deleted (emptied)", "FINANCIAL_SIMPLIFIED_TABLE", { financialSimplifiedTable: {} }, (s) => s === "[]" || s === "{}");
    await send("finance table, filled again", "FINANCIAL_SIMPLIFIED_TABLE", { financialSimplifiedTable: { rows: [{ b: 6 }] } }, (s) => s.includes('"b"'));
    await send("bank balances, filled", "FINANCIAL_TREND", { financialTrend: { weeklyBankBalances: { "2026-W50": 1200 }, currentBankBalance: 1200 } }, (s) => s.includes("1200"));
    await send("bank balances, anchors cleared", "FINANCIAL_TREND", { financialTrend: { weeklyBankBalances: {}, currentBankBalance: null } }, (s) => !s.includes("1200"));
    await send("bank balances, filled again", "FINANCIAL_TREND", { financialTrend: { weeklyBankBalances: { "2026-W51": 900 }, currentBankBalance: 900 } }, (s) => s.includes("900"));
    await send("employee settings, filled", "EMPLOYEE_SETTINGS", { employeeSettings: { probeFlag: "one", other: 1 } }, (s) => s.includes("probeFlag"));
    await send("employee settings, emptied on purpose", "EMPLOYEE_SETTINGS", { employeeSettings: {} }, (s) => !s.includes("probeFlag"));
    await send("employee settings, filled again", "EMPLOYEE_SETTINGS", { employeeSettings: { probeFlag: "two", other: 2 } }, (s) => s.includes("two"));

    // A tab that never pulled the stored value cannot reset it (the finance blobs and the employee settings are guarded too).
    const frozen = stored();
    const blind = await post({ baseSyncedAt: (await json("/sync.php")).body?.serverTime, settingsBase: {}, financialSimplifiedTable: {}, employeeSettings: {}, financialMode: "connected" });
    const after = stored();
    check("a stale tab cannot reset the finance table, the employee settings or the mode", after.FINANCIAL_SIMPLIFIED_TABLE === frozen.FINANCIAL_SIMPLIFIED_TABLE && after.EMPLOYEE_SETTINGS === frozen.EMPLOYEE_SETTINGS
      && (blind.body?.permissionSkipped || []).includes("settings:FINANCIAL_SIMPLIFIED_TABLE") && (blind.body?.permissionSkipped || []).includes("settings:EMPLOYEE_SETTINGS"), JSON.stringify({ s: blind.body?.permissionSkipped, c: blind.body?.conflicts, a: after.FINANCIAL_SIMPLIFIED_TABLE === frozen.FINANCIAL_SIMPLIFIED_TABLE, b: after.EMPLOYEE_SETTINGS === frozen.EMPLOYEE_SETTINGS, fz: String(frozen.EMPLOYEE_SETTINGS).slice(0, 150), af: String(after.EMPLOYEE_SETTINGS).slice(0, 150) }));

    // Roles: two edits in a row with the adopted version, a stale base and a missing base refused.
    const rolesNow = (await json("/sync.php")).body?.roles || [];
    const staleBase = { ...base };
    const roleA = [...rolesNow.filter((r) => !String(r.name).startsWith("ccrm-del-probe")), { name: "ccrm-del-probe-A", permissions: { leads: "view" } }];
    await send("roles, first edit", "ROLES_RBAC", { roles: roleA }, (s) => s.includes("ccrm-del-probe-A"));
    const roleB = roleA.map((r) => (r.name === "ccrm-del-probe-A" ? { ...r, permissions: { leads: "edit" } } : r));
    await send("roles, second edit in a row", "ROLES_RBAC", { roles: roleB }, (s) => s.includes('"edit"') && s.includes("ccrm-del-probe-A"));
    const rolesStored = stored().ROLES_RBAC;
    const stale = await post({ baseSyncedAt: (await json("/sync.php")).body?.serverTime, settingsBase: staleBase, roles: roleA });
    check("roles: a tab holding an older version of the registry is refused and told to pull", stored().ROLES_RBAC === rolesStored && (stale.body?.permissionSkipped || []).includes("settings:ROLES_RBAC") && (stale.body?.conflicts?.settings || []).includes("ROLES_RBAC"), JSON.stringify(stale.body)?.slice(0, 300));
    const echo = await post({ baseSyncedAt: (await json("/sync.php")).body?.serverTime, settingsBase: base, roles: (await json("/sync.php")).body?.roles });
    check("roles: the registry echoed unchanged by a current tab raises nothing", echo.status === 200 && !(echo.body?.permissionSkipped || []).includes("settings:ROLES_RBAC"), JSON.stringify(echo.body)?.slice(0, 300));

    // Review round 2. (1) An administrator who did not touch roles, whose copy of the registry has since moved on (a colleague saved, a
    // deploy migrated it), saves something else: the roles echo of an old bundle build is no conflict and writes nothing. A real edit of
    // the moved registry is still refused visibly.
    const loaded = (await json("/sync.php")).body || {};
    write({ ROLES_RBAC: JSON.stringify([...(loaded.roles || []), { name: "ccrm-del-probe-F", permissions: { leads: "view" } }]) }); // a colleague saved
    const movedStored = stored().ROLES_RBAC;
    const quiet = await post({ baseSyncedAt: loaded.serverTime, settingsBase: loaded.settingsVersions, roles: loaded.roles, settings: {} });
    check("roles: an unchanged echo of a registry that has since moved on raises no conflict and writes nothing",
      quiet.status === 200 && !(quiet.body?.permissionSkipped || []).includes("settings:ROLES_RBAC") && !(quiet.body?.conflicts?.settings || []).includes("ROLES_RBAC") && stored().ROLES_RBAC === movedStored,
      JSON.stringify(quiet.body)?.slice(0, 300));
    const edit = await post({ baseSyncedAt: loaded.serverTime, settingsBase: loaded.settingsVersions, roles: [...(loaded.roles || []), { name: "ccrm-del-probe-G", permissions: {} }] });
    check("roles: a real edit against the moved registry is still refused, visibly", stored().ROLES_RBAC === movedStored && (edit.body?.permissionSkipped || []).includes("settings:ROLES_RBAC") && (edit.body?.conflicts?.settings || []).includes("ROLES_RBAC"), JSON.stringify(edit.body)?.slice(0, 300));

    // (2) An older bundle echoes the install defaults of keys the install never stored: no conflict, nothing written.
    write({ CUSTOM_LABELS: null });
    const g2 = (await json("/sync.php")).body || {};
    const dflt = await post({ baseSyncedAt: g2.serverTime, settings: { customLabels: {} } });
    check("old bundle: the default of a never-stored key is skipped quietly (no conflict, nothing stored)",
      dflt.status === 200 && !(dflt.body?.permissionSkipped || []).some((t) => t.startsWith("settings:")) && !(dflt.body?.conflicts?.settings || []).length && stored().CUSTOM_LABELS === undefined,
      JSON.stringify(dflt.body)?.slice(0, 300) + " stored=" + stored().CUSTOM_LABELS);
    const real = await post({ baseSyncedAt: g2.serverTime, settings: { customLabels: { k: "v" } } });
    check("old bundle: a real value for a never-stored key is still refused", (real.body?.permissionSkipped || []).includes("settings:CUSTOM_LABELS") && stored().CUSTOM_LABELS === undefined, JSON.stringify(real.body)?.slice(0, 300));

    // (3) The ledger entry of a cancelled invoice is asked for by a stale tab, but money was recorded meanwhile: kept, not deleted.
    const ledgerId = "fr-inv-ccrm-del-probe-ledger";
    const ledger = (sql) => phpFile("ccrm-guard-ledger.php", `<?php
require '/var/www/html/config.php';
$pdo = get_db_connection();
${sql}`);
    ledger(`$pdo->prepare("INSERT INTO financial_records (id, type, subtype, title, issue_date, status, amount_real) VALUES (?, 'income', 'invoice', 'probe', CURDATE(), 'paid', 50) ON DUPLICATE KEY UPDATE status = 'paid', amount_real = 50")->execute(['${ledgerId}']); echo 'ok';`);
    try {
      const kept = await json("/api/record_delete.php", { method: "POST", body: JSON.stringify({ items: [{ entity: "financial_movement", id: ledgerId, onlyIfUnsettled: true }] }) });
      const stillThere = ledger(`$s = $pdo->prepare("SELECT COUNT(*) FROM financial_records WHERE id = ?"); $s->execute(['${ledgerId}']); echo $s->fetchColumn();`);
      check("ledger: a settled entry asked for with onlyIfUnsettled is kept and answered as such", kept.status === 200 && kept.body?.results?.[0]?.status === "kept" && kept.body?.results?.[0]?.code === "settled" && stillThere === "1", JSON.stringify(kept.body)?.slice(0, 300));
    } finally {
      ledger(`$pdo->prepare("DELETE FROM financial_records WHERE id = ?")->execute(['${ledgerId}']); $pdo->prepare("DELETE FROM deleted_records WHERE entity_id = ?")->execute(['${ledgerId}']); echo 'ok';`);
    }
  } finally {
    write(Object.fromEntries(KEYS.map((k) => [k, originals[k] ?? null])));
  }
}
