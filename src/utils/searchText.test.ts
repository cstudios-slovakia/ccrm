import assert from "node:assert/strict";
import test from "node:test";
import { foldQuery, foldSearch, foldText, includesFolded, matchesSearch, searchWords } from "./searchText.ts";

test("foldSearch drops Slovak, Czech and Hungarian diacritics and lower-cases", () => {
  assert.equal(foldText("Šťastný Ľudovít Ďurčo"), "stastny ludovit durco");
  assert.equal(foldText("Győri Ödön Űrhajó"), "gyori odon urhajo");
  assert.equal(foldText("Łukasz Øster Straße"), "lukasz oster strasse");
  assert.equal(foldSearch("Šťastný Ľudovít Ďurčo"), "stastnyludovitdurco");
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
  assert.equal(foldQuery("Nové Mesto-n/V "), "novemestonv");
  assert.ok(includesFolded("zilina", "Mesto Žilina"));
});

test("matchesSearch ignores spaces and punctuation in the query and the text", () => {
  // A trailing space once found nothing on the leads list.
  assert.ok(matchesSearch("Martin Stefkovic ", "Martin Štefkovič"));
  assert.ok(matchesSearch("martin-stefkovic", "Martin Štefkovič"));
  assert.ok(matchesSearch("martin_stefkovic", "Martin Štefkovič"));
  assert.ok(matchesSearch("martinstefkovic", "Martin Štefkovič"));
  assert.ok(matchesSearch("Martin  Štefkovič", "martin.stefkovic@example.sk"));
  assert.ok(matchesSearch("905 123 456", "+421 905-123-456"));
  assert.ok(matchesSearch("INV-2026/12", "inv 2026 12"));
  assert.ok(matchesSearch(" - _ ", "anything"));
  assert.ok(!matchesSearch("martin kovac", "Martin Štefkovič"));
});

test("searchWords splits on any separator and folds each word", () => {
  assert.deepEqual(searchWords("  Novák   e-mail_Ž "), ["novak", "e", "mail", "z"]);
  assert.deepEqual(searchWords(" -  "), []);
});
