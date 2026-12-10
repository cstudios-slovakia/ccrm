import test from "node:test";
import assert from "node:assert/strict";
import {
  addDaysYmd,
  computeQuietLeads,
  isLeadUnowned,
  leadLastActivity,
  normalizeQuietDays,
} from "./quietLeads.ts";
import type { Lead } from "../types";

const TODAY = "2026-12-10";

const lead = (over: Partial<Lead> = {}): Lead =>
  ({
    id: "lead-1",
    name: "Acme",
    city: "",
    clientType: "business",
    status: "new",
    source: "web",
    owner: "Eva",
    value: 0,
    createdAt: "2026-11-01",
    ...over,
  }) as Lead;

const run = (leads: Lead[], over: Partial<Parameters<typeof computeQuietLeads>[0]> = {}) =>
  computeQuietLeads({ leads, thresholdDays: 14, today: TODAY, userName: "Eva", ...over });

test("the creation date is the fallback when nothing ever happened", () => {
  const [q] = run([lead()]);
  assert.equal(q.lastActivity.kind, "created");
  assert.equal(q.daysQuiet, 39);
});

test("the newest timeline event of any type is the movement", () => {
  const l = lead({
    timeline: [
      { id: "a", type: "phone", timestamp: "2026-11-20 09:00", title: "", content: "" },
      { id: "b", type: "note_activity", timestamp: "2026-11-25 16:30", title: "", content: "" },
    ],
  });
  assert.deepEqual(leadLastActivity(l), { at: "2026-11-25 16:30", kind: "note_activity" });
  assert.equal(run([l])[0].daysQuiet, 15);
});

test("a recent timeline event keeps the lead out of the list", () => {
  const l = lead({ timeline: [{ id: "a", type: "email", timestamp: "2026-12-05 10:00", title: "", content: "" }] });
  assert.deepEqual(run([l]), []);
});

test("a note or task linked to the lead counts as movement", () => {
  const l = lead({ linkedActivity: { at: "2026-12-08 08:00:00", kind: "task" } });
  assert.deepEqual(run([l]), []);
  const older = lead({ linkedActivity: { at: "2026-11-10 08:00:00", kind: "note" } });
  assert.equal(run([older])[0].lastActivity.kind, "note");
});

test("leads.updatedAt is not movement", () => {
  const l = { ...lead(), updatedAt: "2026-12-09 10:00" } as Lead;
  assert.equal(run([l]).length, 1);
});

test("the threshold is inclusive and 0 turns the feature off", () => {
  const l = lead({ createdAt: "2026-11-26" }); // exactly 14 days
  assert.equal(run([l]).length, 1);
  assert.equal(run([l], { thresholdDays: 15 }).length, 0);
  assert.equal(run([l], { thresholdDays: 0 }).length, 0);
});

test("closed stages are left out, in-progress stages are not", () => {
  assert.equal(run([lead({ status: "lost" })]).length, 0);
  assert.equal(run([lead({ status: "negotiation" })], { leadStageGroups: { negotiation: "in_progress" } }).length, 1);
  assert.equal(run([lead({ status: "signed" })], { leadStageGroups: { signed: "closed" } }).length, 0);
  assert.equal(run([lead({ status: "sub" })], { leadStateParents: { sub: "won" } }).length, 0);
});

test("clients are never listed", () => {
  assert.equal(run([lead({ id: "client-9" })]).length, 0);
  assert.equal(run([lead({ adjustment: 100 })]).length, 0);
});

test("a snoozed lead is hidden until the day the snooze ends", () => {
  assert.equal(run([lead({ quietSnoozeUntil: "2026-12-11" })]).length, 0);
  assert.equal(run([lead({ quietSnoozeUntil: TODAY })]).length, 1);
  assert.equal(run([lead({ quietSnoozeUntil: "2026-12-01" })]).length, 1);
});

test("owner and assignees see their leads, others do not", () => {
  const l = lead({ owner: "Eva", assignedEmployees: ["Tomas"] });
  assert.equal(run([l], { userName: "Eva" }).length, 1);
  assert.equal(run([l], { userName: " tomas " }).length, 1);
  assert.equal(run([l], { userName: "Jana" }).length, 0);
});

test("a lead with nobody on it shows to everyone, flagged as having no owner", () => {
  const l = lead({ owner: "", assignedEmployees: [] });
  assert.equal(isLeadUnowned(l), true);
  const [q] = run([l], { userName: "Jana" });
  assert.equal(q.noOwner, true);
  assert.equal(run([lead({ owner: "Eva" })], { userName: "Jana" }).length, 0);
});

test("a lead with only assignees is not unowned", () => {
  const l = lead({ owner: "", assignedEmployees: ["Tomas"] });
  assert.equal(isLeadUnowned(l), false);
  assert.equal(run([l], { userName: "Jana" }).length, 0);
  assert.equal(run([l], { userName: "Tomas" }).length, 1);
});

test("most quiet first", () => {
  const out = run([lead({ id: "a", name: "A", createdAt: "2026-11-20" }), lead({ id: "b", name: "B", createdAt: "2026-10-01" })]);
  assert.deepEqual(out.map((q) => q.lead.id), ["b", "a"]);
});

test("helpers", () => {
  assert.equal(normalizeQuietDays(" 14 "), 14);
  assert.equal(normalizeQuietDays("-3"), 0);
  assert.equal(normalizeQuietDays(""), 0);
  assert.equal(normalizeQuietDays(99999), 3650);
  assert.equal(addDaysYmd("2026-12-10", 28), "2027-01-07");
});
