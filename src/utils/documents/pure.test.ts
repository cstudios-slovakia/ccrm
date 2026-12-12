import assert from "node:assert/strict";
import test from "node:test";
import { chain, folderChecklist, stageOfKind } from "./chain.ts";
import { sentState } from "./sent.ts";
import { validityState } from "./validity.ts";
import { identityT, daysBetween, addDays, formatOfFileName, parseSizeLabel } from "./meta.ts";
import { doc } from "./testFixtures.ts";

const DEAL = [
  doc({ key: "inv", kind: "invoice", clientId: "c1", addedAt: "2026-12-10" }),
  doc({ key: "off", kind: "price_offer", clientId: "c1", addedAt: "2026-12-01" }),
  doc({ key: "con", kind: "contract", clientId: "c1", addedAt: "2026-12-03", projectId: "p1" }),
  doc({ key: "adv", kind: "advance_receipt", clientId: "c1", addedAt: "2026-12-05" }),
  doc({ key: "pro", kind: "proforma", clientId: "c1", addedAt: "2026-12-04" }),
  doc({ key: "other", kind: "invoice", clientId: "c2", addedAt: "2026-12-01" }),
  doc({ key: "proj2", kind: "order", clientId: "c1", projectId: "p2", addedAt: "2026-12-02" }),
  doc({ key: "att", kind: "attachment", clientId: "c1" }),
  doc({ key: "lead-off", kind: "price_offer", leadId: "l9" }),
];

test("chain orders one client's deal by stage then date, and respects the project", () => {
  assert.deepEqual(chain(DEAL[2], DEAL).map(d => d.key), ["off", "con", "pro", "adv", "inv"]);
  assert.deepEqual(chain(DEAL[1], DEAL).map(d => d.key), ["off", "con", "proj2", "pro", "adv", "inv"]);
  assert.deepEqual(chain(DEAL[7], DEAL), []);
  assert.deepEqual(chain(DEAL[8], DEAL).map(d => d.key), ["lead-off"]);
});

test("folderChecklist lists every stage with its newest document", () => {
  const list = folderChecklist("c1", [...DEAL, doc({ key: "inv2", kind: "invoice", clientId: "c1", addedAt: "2026-12-11" })], identityT);
  assert.deepEqual(list.map(i => i.stage), ["offer", "contract", "order", "advance", "delivery_note", "invoice"]);
  assert.equal(list[0].doc?.key, "off");
  assert.equal(list[3].doc?.key, "adv");
  assert.equal(list[4].doc, undefined);
  assert.equal(list[5].doc?.key, "inv2");
  assert.equal(stageOfKind("attachment"), null);
});

test("sentState: draft not sent, sent/approved/invoiced sent, date from the status date", () => {
  assert.deepEqual(sentState({ type: "invoice", status: "draft" }), { sent: false, at: null });
  assert.deepEqual(sentState({ type: "invoice", status: "sent", statusChangedAt: "2026-12-02" }), { sent: true, at: "2026-12-02" });
  assert.equal(sentState({ type: "price_offer", status: "approved" }).sent, true);
  assert.equal(sentState({ type: "invoice", status: "invoiced" }).sent, true);
  assert.equal(sentState({ type: "invoice", status: "cancelled" }).sent, false);
  assert.equal(sentState({ type: "invoice", status: "custom-x" }).sent, true);
});

test("validityState: none, ok, expiring (default 30 days), expired", () => {
  const today = "2026-12-12";
  assert.deepEqual(validityState({}, today), { daysLeft: null, state: "none", tone: "neutral", label: "" });
  assert.equal(validityState({ validUntil: "2027-03-01" }, today).state, "ok");
  const soon = validityState({ validUntil: "2027-01-05" }, today);
  assert.equal(soon.state, "expiring");
  assert.equal(soon.daysLeft, 24);
  assert.equal(soon.label, "Ends in 24 d");
  assert.equal(validityState({ validUntil: "2027-01-05", remindDays: 10 }, today).state, "ok");
  const sk = (_en: string, s: string) => s;
  assert.equal(validityState({ validUntil: "2026-12-14" }, today, sk).label, "Končí o 2 dni");
  assert.equal(validityState({ validUntil: "2026-12-13" }, today, sk).label, "Končí o 1 deň");
  assert.equal(validityState({ validUntil: "2026-12-12" }, today).daysLeft, 0);
  const gone = validityState({ validUntil: "2026-12-01" }, today, sk);
  assert.deepEqual([gone.state, gone.tone, gone.label], ["expired", "bad", "Platnosť skončila"]);
});

test("meta helpers", () => {
  assert.equal(daysBetween("2026-12-12", "2027-01-01"), 20);
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(formatOfFileName("A.PDF"), "pdf");
  assert.equal(formatOfFileName("x.jpeg"), "image");
  assert.equal(formatOfFileName("x.xlsx"), "office");
  assert.equal(formatOfFileName("x.zip"), "zip");
  assert.equal(formatOfFileName("noext"), "other");
  assert.equal(parseSizeLabel("1.5 MB"), 1572864);
  assert.equal(parseSizeLabel("Unknown"), undefined);
});

test("utcStampToLocal shifts database UTC time, leaves bare dates", async () => {
  const { utcStampToLocal } = await import("./meta.ts");
  assert.equal(utcStampToLocal("2026-12-10 23:30:00", 60), "2026-12-11 00:30");
  assert.equal(utcStampToLocal("2026-12-10", 60), "2026-12-10");
});

test("isoInstantToLocal converts instants with Z or an offset, leaves zone-less stamps", async () => {
  const { isoInstantToLocal } = await import("./meta.ts");
  const d = new Date("2026-12-10T23:30:00.000Z");
  const p = (n: number) => String(n).padStart(2, "0");
  const local = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  assert.equal(isoInstantToLocal("2026-12-10T23:30:00.000Z"), local);
  assert.equal(isoInstantToLocal("2026-12-10T23:30:00+00:00"), local);
  assert.equal(isoInstantToLocal("2026-12-10T08:15:00"), "2026-12-10 08:15");
  assert.equal(isoInstantToLocal(""), "");
});
