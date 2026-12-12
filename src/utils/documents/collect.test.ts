import assert from "node:assert/strict";
import test from "node:test";
import type { FinancialRecord, InvoiceOffer, Lead, Project, ProjectType, Ticket } from "../../types/index.ts";
import type { ExtraRow } from "../../types/documents.ts";
import { collectAllDocuments, makePartyResolver, mergeExtras } from "./collect.ts";
import { identityT, utcStampToLocal } from "./meta.ts";

const lead = (over: Record<string, unknown>): Lead => ({ id: "l", name: "L", ...over }) as unknown as Lead;

const LEADS: Lead[] = [
  lead({ id: "client-1", name: "Acme", timeline: [
    { id: "e1", type: "offer", timestamp: "2026-12-04 10:30", title: "Zmluva podpísaná", content: "", amount: 500, fileType: "contract",
      author: "Peter", attachments: [{ name: "zmluva.pdf", size: "1.5 MB", path: "/uploads/e1_zmluva.pdf" }, { name: "foto.jpg", path: "/uploads/e1_foto.jpg" }] },
    { id: "e2", type: "offer", timestamp: "2026-12-05 09:00", title: "Ponuka", content: "", amount: 900, fileName: "ponuka.pdf" },
    { id: "e3", type: "email", timestamp: "2026-12-06 09:00", title: "Mail", content: "", fileName: "m.pdf", hidden: true },
    { id: "e4", type: "delivery_note", timestamp: "2026-12-07 09:00", title: "DL", content: "", fileName: "dl.pdf" },
    { id: "e5", type: "note", timestamp: "2026-12-07 09:00", title: "Pozn", content: "", fileName: "x.pdf", amount: 77 },
  ] }),
  lead({ id: "lead-2", name: "Beta", clientId: "client-1", timeline: [
    { id: "e6", type: "invoice", timestamp: "2026-11-01 08:00", title: "FA", content: "", fileName: "fa.pdf" },
  ] }),
  lead({ id: "lead-3", name: "Gamma", timeline: [] }),
  lead({ id: "unassigned-docs", name: "Unassigned", timeline: [
    { id: "e7", type: "attachment", timestamp: "2026-10-01 08:00", title: "Scan", content: "", fileName: "scan.pdf" },
  ] }),
];

const issued = (over: Partial<InvoiceOffer>): InvoiceOffer => ({
  id: "i1", documentNumber: "FA-1", type: "invoice", mode: "internal", leadId: "lead-2", clientId: null, clientName: "Beta",
  title: "Faktúra", subject: "Strecha", totalPrice: 1000, currency: "EUR", status: "sent", issuedAt: "2026-12-02",
  dueDate: "2026-12-10", items: [], uspCards: [], subtotal: 0, vatAmount: 0, ...over,
}) as unknown as InvoiceOffer;

const TYPE = { id: "pt", name: "Roof", fileFields: [{ id: "f_contract", name: "Zmluva" }], attributes: [], timelineEventTypes: [
  { id: "visit", name: "Visit", attributes: [{ id: "photos", name: "Fotky", type: "files" }] },
] } as unknown as ProjectType;

const PROJECT = { id: "p1", projectTypeId: "pt", name: "Strecha Acme", leadId: "lead-2", createdAt: "2026-11-20T08:00:00",
  data: { f_contract: [{ name: "pz.pdf", size: "2 KB", path: "/uploads/p1_pz.pdf" }] },
  timeline: [{ id: "pe1", type: "visit", eventType: "visit", title: "Obhliadka", timestamp: "2026-11-25T09:00:00",
    data: { photos: [{ name: "a.jpg", path: "/uploads/pe1_a.jpg" }] } }] } as unknown as Project;

const FIN = [
  { id: "f1", type: "expense", title: "Materiál", status: "paid", amountReal: 50, amountPlanned: 50, currency: "EUR", issueDate: "2026-12-03",
    clientId: null, projectId: "p1", attachments: [{ name: "pf.pdf", path: "/uploads/f1_pf.pdf" }, { name: "nopath.pdf" }] },
  { id: "f2", type: "income", title: "Platba", status: "paid", amountReal: 1, amountPlanned: 1, issueDate: "2026-12-03", attachments: [{ name: "pr.pdf", path: "/uploads/f2_pr.pdf" }] },
] as unknown as FinancialRecord[];

const TICKETS = [
  { id: "t1", ticketNumber: "T-1", subject: "Chyba", leadId: "lead-2", createdAt: "2026-12-08T10:00:00", attachments: [{ name: "s.png", path: "/uploads/t1_s.png" }, { name: "inline.png", dataUrl: "data:x" }],
    messages: [{ id: "m1", createdAt: "2026-12-09T10:00:00", authorName: "Jan", attachments: [{ name: "l.txt", url: "/uploads/m1_l.txt" }] }] },
] as unknown as Ticket[];

const all = () => collectAllDocuments({
  leads: LEADS, invoicesOffers: [issued({}), issued({ id: "i2", documentNumber: "CP-1", type: "price_offer", status: "draft", validUntil: "2026-12-31" })],
  projects: [PROJECT], projectTypes: [TYPE], financialRecords: FIN, tickets: TICKETS,
}, { t: identityT, today: "2026-12-12" });

test("timeline files: one row per file, hidden mail skipped, kinds from the entry", () => {
  const rows = all().filter(d => d.key.startsWith("tl:"));
  assert.deepEqual(rows.map(r => r.key).sort(), ["tl:e1:0", "tl:e1:1", "tl:e2:0", "tl:e4:0", "tl:e5:0", "tl:e6:0", "tl:e7:0"]);
  const byKey = Object.fromEntries(rows.map(r => [r.key, r]));
  assert.equal(byKey["tl:e1:0"].kind, "contract");
  assert.equal(byKey["tl:e2:0"].kind, "price_offer");
  assert.equal(byKey["tl:e4:0"].kind, "delivery_note");
  assert.equal(byKey["tl:e6:0"].kind, "invoice");
  assert.equal(byKey["tl:e5:0"].kind, "attachment");
  assert.equal(byKey["tl:e1:0"].group, "business");
  assert.equal(byKey["tl:e1:1"].format, "image");
  assert.equal(byKey["tl:e1:0"].addedBy, "Peter");
  assert.equal(byKey["tl:e1:0"].originLabel, "Client timeline · Zmluva podpísaná, 04. 12.");
  assert.equal(byKey["tl:e1:0"].sizeBytes, 1536 * 1024);
});

test("offer value only on offers", () => {
  const byKey = Object.fromEntries(all().map(r => [r.key, r]));
  assert.equal(byKey["tl:e2:0"].amount, 900);
  assert.equal(byKey["tl:e5:0"].amount, null);
});

test("a lead linked to a client carries both ids; the unassigned pseudo-lead is unlinked", () => {
  const byKey = Object.fromEntries(all().map(r => [r.key, r]));
  const linked = byKey["tl:e6:0"];
  assert.equal(linked.clientId, "client-1");
  assert.equal(linked.leadId, "lead-2");
  assert.equal(linked.isLead, false);
  assert.equal(linked.origin, "lead_timeline");
  assert.equal(byKey["tl:e1:0"].origin, "client_timeline");
  const un = byKey["tl:e7:0"];
  assert.equal(un.clientId, null);
  assert.equal(un.leadId, null);
  assert.equal(un.clientName, undefined);
});

test("unlinked lead resolves as a lead", () => {
  const resolve = makePartyResolver(LEADS);
  assert.deepEqual(resolve("lead-3"), { clientId: null, clientName: "Gamma", leadId: "lead-3", isLead: true });
  assert.equal(resolve("missing").clientId, null);
});

test("issued documents: proforma vs invoice kind, status, sent, overdue, read-only", () => {
  const rows = collectAllDocuments({
    leads: LEADS,
    invoicesOffers: [issued({}), issued({ id: "p", type: "proforma", documentNumber: "ZF-1", status: "draft", dueDate: null })],
  }, { t: identityT, today: "2026-12-12" });
  const inv = rows.find(r => r.key === "doc:i1")!;
  assert.equal(inv.kind, "invoice");
  assert.equal(inv.title, "FA-1");
  assert.equal(inv.readOnly, true);
  assert.equal(inv.status?.tone, "bad"); // open and past due
  assert.equal(inv.status?.group, "open");
  assert.equal(inv.sent?.sent, true);
  assert.equal(inv.amount, 1000);
  assert.equal(inv.clientId, "client-1");
  const pf = rows.find(r => r.key === "doc:p")!;
  assert.equal(pf.kind, "proforma");
  assert.equal(pf.sent?.sent, false);
  assert.equal(pf.status?.tone, "neutral");
});

test("price offers are listed with their validity", () => {
  const offer = all().find(r => r.key === "doc:i2")!;
  assert.equal(offer.kind, "price_offer");
  assert.equal(offer.origin, "price_offers");
  assert.equal(offer.validUntil, "2026-12-31");
});

test("project slot and timeline files", () => {
  const rows = all();
  const slot = rows.find(r => r.key === "proj:p1:f_contract:0")!;
  assert.equal(slot.kind, "project_file");
  assert.equal(slot.projectName, "Strecha Acme");
  assert.equal(slot.clientId, "client-1");
  assert.equal(slot.addedAt, "2026-11-20 08:00");
  assert.deepEqual(slot.ref, { projectId: "p1", slotId: "f_contract", slotCustom: false });
  const tl = rows.find(r => r.key === "ptl:p1:pe1:photos:0")!;
  assert.equal(tl.origin, "project_timeline");
  assert.equal(tl.ref.eventId, "pe1");
  assert.equal(tl.format, "image");
});

test("financial records: expense is a received invoice, files without a path are skipped", () => {
  const rows = all();
  const fin = rows.filter(r => r.key.startsWith("fin:"));
  assert.deepEqual(fin.map(r => r.key).sort(), ["fin:f1:0", "fin:f2:0"]);
  const exp = fin.find(r => r.key === "fin:f1:0")!;
  assert.equal(exp.kind, "received_invoice");
  assert.equal(exp.group, "received");
  assert.equal(exp.projectName, "Strecha Acme");
  assert.equal(fin.find(r => r.key === "fin:f2:0")!.kind, "attachment");
});

test("tickets: read-only, message attachments, inline data skipped", () => {
  const rows = all().filter(r => r.key.startsWith("tk:"));
  assert.deepEqual(rows.map(r => r.key).sort(), ["tk:t1:m1:0", "tk:t1:root:0"]);
  assert.ok(rows.every(r => r.readOnly && r.kind === "ticket_file" && r.group === "work"));
  assert.equal(rows[0].ticketLabel, "T-1 · Chyba");
});

test("canEdit false makes every file row read-only", () => {
  const rows = collectAllDocuments({ leads: LEADS }, { t: identityT, canEdit: false });
  assert.ok(rows.length > 0 && rows.every(r => r.readOnly));
});

test("mergeExtras adds extra rows once and applies index metadata", () => {
  const base = all();
  const extra: ExtraRow[] = [
    { key: "task:5", source: "task", fileName: "plan.pdf", sizeBytes: 2048, addedAt: "2026-12-10 08:00:00", taskId: "5", taskTitle: "Plán" },
    { key: "employee:1:9", source: "employee", fileName: "zmluva.pdf", addedAt: "2026-12-01", personName: "Jana" },
    { key: "tk:t1:root:0", source: "ticket", fileName: "dup.png", addedAt: "2026-12-08" },
  ];
  const merged = mergeExtras(base, extra, {
    "e1_zmluva.pdf": { sizeBytes: 1258291, pageCount: 14, validUntil: "2027-01-01", remindDays: 10, uploadedBy: "X", docKind: "order" },
    "p1_pz.pdf": { uploadedAt: "2026-11-30 12:00:00", docKind: "bogus" },
    "task:5": { docKind: "contract" },
  }, { t: identityT });
  assert.equal(merged.length, base.length + 2);
  const task = merged.find(r => r.key === "task:5")!;
  assert.equal(task.group, "business"); // kind override moved it
  assert.equal(task.kind, "contract");
  assert.equal(task.taskTitle, "Plán");
  assert.equal(merged.find(r => r.key === "employee:1:9")!.group, "hr");
  const c = merged.find(r => r.key === "tl:e1:0")!;
  assert.equal(c.kind, "order");
  assert.equal(c.subtitle, "1.2 MB · 14 pages");
  assert.equal(c.validUntil, "2027-01-01");
  assert.equal(c.remindDays, 10);
  assert.equal(c.addedBy, "Peter"); // own value wins over the indexed uploader
  assert.equal(merged.find(r => r.key === "proj:p1:f_contract:0")!.addedAt, utcStampToLocal("2026-11-30 12:00:00"));
  assert.equal(merged.find(r => r.key === "proj:p1:f_contract:0")!.kind, "project_file");
  assert.equal(merged.filter(r => r.key === "tk:t1:root:0").length, 1);
});

test("index never re-types an issued document", () => {
  const base = all();
  const merged = mergeExtras(base, [], { "doc:i1": { docKind: "contract" } }, { t: identityT });
  assert.equal(merged.find(r => r.key === "doc:i1")!.kind, "invoice");
});
