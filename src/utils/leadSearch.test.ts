import assert from "node:assert/strict";
import test from "node:test";
import type { Lead } from "../types";
import { leadMatchesSearch } from "./leadSearch.ts";

const ctx = { leadAttributes: [], resolveContactName: () => "" };
const lead = (over: Partial<Lead>): Lead =>
  ({ id: "lead-1", name: "", city: "", status: "", owner: "", ...over }) as Lead;

const balog = lead({ id: "lead-vt-648", name: "Ákos Balog", city: "Šamorín", phone: "+421 905 123 456" });
// The imported lead is named after its company; the person is the contact (the Stano ticket).
const stano = lead({ id: "lead-vt-769", name: "Tamás Bartha", contactPerson: "Ľubomír Stano", email: "lubostano@gmail.com" });

test("an empty query matches every lead", () => {
  assert.equal(leadMatchesSearch(balog, "  ", ctx), true);
});

test("the name matches without diacritics and in any word order", () => {
  assert.equal(leadMatchesSearch(balog, "Ákos Balog", ctx), true);
  assert.equal(leadMatchesSearch(balog, "akos balog", ctx), true);
  assert.equal(leadMatchesSearch(balog, "Balog Ákos", ctx), true);
  assert.equal(leadMatchesSearch(balog, "balog", ctx), true);
});

test("the words may sit in different fields", () => {
  assert.equal(leadMatchesSearch(balog, "Balog Šamorín", ctx), true);
  assert.equal(leadMatchesSearch(balog, "Balog Komárno", ctx), false);
});

test("the lead id is searchable", () => {
  assert.equal(leadMatchesSearch(stano, "lead-vt-769", ctx), true);
  assert.equal(leadMatchesSearch(stano, "LEAD-VT-769", ctx), true);
  assert.equal(leadMatchesSearch(stano, "lead-vt-770", ctx), false);
});

test("the contact person is searchable", () => {
  assert.equal(leadMatchesSearch(stano, "Stano", ctx), true);
  assert.equal(leadMatchesSearch(stano, "Ľubomír Stano", ctx), true);
  assert.equal(leadMatchesSearch(stano, "Bartha Stano", ctx), true);
});

test("a phone number matches whatever its spacing", () => {
  assert.equal(leadMatchesSearch(balog, "905 123 456", ctx), true);
  assert.equal(leadMatchesSearch(balog, "905-123-456", ctx), true);
});

test("a word that is nowhere rules the lead out", () => {
  assert.equal(leadMatchesSearch(balog, "Balog Novák", ctx), false);
});
