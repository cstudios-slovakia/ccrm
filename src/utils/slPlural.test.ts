import { test } from "node:test";
import assert from "node:assert/strict";
import { singleLangName, slDays, slPlural } from "./slPlural.ts";

test("Slovak 1 / 2-4 / 5+ and 0", () => {
  const f = (n: number) => slPlural(n, "položka", "položky", "položiek");
  assert.deepEqual([0, 1, 2, 4, 5, 11, 22].map(f), ["položiek", "položka", "položky", "položky", "položiek", "položiek", "položiek"]);
  assert.equal(slDays(1), "1 deň");
  assert.equal(slDays(3), "3 dni");
  assert.equal(slDays(26), "26 dní");
});

test("only a bilingual name is split", () => {
  assert.equal(singleLangName("Annual leave (Dovolenka)", "sk"), "Dovolenka");
  assert.equal(singleLangName("Annual leave (Dovolenka)", "en"), "Annual leave");
  assert.equal(singleLangName("Leave for days worked (Náhradné voľno)", "sk"), "Náhradné voľno");
  assert.equal(singleLangName("Unpaid leave (max 5 days)", "sk"), "Unpaid leave (max 5 days)");
  assert.equal(singleLangName("Sick leave", "sk"), "Sick leave");
  assert.equal(singleLangName("Sick leave (PN / OČR)", "sk"), "PN / OČR");
  assert.equal(singleLangName("Sick leave (PN / OČR)", "en"), "Sick leave");
});
