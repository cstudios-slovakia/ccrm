import assert from "node:assert/strict";
import test from "node:test";
import { foldQuery, foldSearch, includesFolded, matchesSearch } from "./searchText.ts";

test("foldSearch drops Slovak, Czech and Hungarian diacritics and lower-cases", () => {
  assert.equal(foldSearch("Šťastný Ľudovít Ďurčo"), "stastny ludovit durco");
  assert.equal(foldSearch("Győri Ödön Űrhajó"), "gyori odon urhajo");
  assert.equal(foldSearch("Łukasz Øster Straße"), "lukasz oster strasse");
  assert.equal(foldSearch(null), "");
  assert.equal(foldSearch(42), "42");
});

test("matchesSearch finds a name typed without its accents, and the reverse", () => {
  assert.ok(matchesSearch("david", "Dávid Novák"));
  assert.ok(matchesSearch("Dávid", "David Novak"));
  assert.ok(matchesSearch("  NOVAK ", "Dávid Novák"));
  assert.ok(matchesSearch("cerny", null, undefined, ["Peter", "Čierny", "Černý"]));
  assert.ok(!matchesSearch("kovac", "Dávid Novák"));
  assert.ok(matchesSearch("", "anything"));
  assert.equal(foldQuery("  Žilina "), "zilina");
  assert.ok(includesFolded("zilina", "Mesto Žilina"));
});
