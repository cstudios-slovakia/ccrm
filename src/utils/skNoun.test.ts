import { test } from "node:test";
import assert from "node:assert/strict";
import { skAccusative, skAdj, skGender, skGenitive } from "./skNoun.ts";

test("gender from the ending", () => {
  assert.equal(skGender("Licencia"), "f");
  assert.equal(skGender("Servisná zmluva"), "f");
  assert.equal(skGender("Priečinok"), "m");
  assert.equal(skGender("záznam"), "m");
  assert.equal(skGender("Zariadenie"), "n");
  assert.equal(skGender("Auto"), "n");
  assert.equal(skGender("Udalosť"), "f");
});

test("agreeing adjective and cases", () => {
  assert.equal(skAdj("licencia", "Nový", "Nová", "Nové"), "Nová");
  assert.equal(skAdj("záznam", "Nový", "Nová", "Nové"), "Nový");
  assert.equal(skAccusative("licencia"), "licenciu");
  assert.equal(skAccusative("servisná zmluva"), "servisnú zmluvu");
  assert.equal(skAccusative("záznam"), "záznam");
  assert.equal(skAccusative("udalosť"), "udalosť");
  assert.equal(skGenitive("priečinok"), "priečinka");
  assert.equal(skGenitive("zložka"), "zložky");
  assert.equal(skGenitive("licencia"), "licencie");
  assert.equal(skGenitive("zariadenie"), "zariadenia");
});
