import assert from "node:assert/strict";
import test from "node:test";
import { selectedCountLabel } from "./selectedCountLabel.ts";

test("Slovak: 1 vybraná, 2-4 vybrané, 5 and more vybraných", () => {
  assert.equal(selectedCountLabel(1, "sk"), "1 vybraná");
  assert.equal(selectedCountLabel(2, "sk"), "2 vybrané");
  assert.equal(selectedCountLabel(4, "sk"), "4 vybrané");
  assert.equal(selectedCountLabel(5, "sk"), "5 vybraných");
  assert.equal(selectedCountLabel(12, "sk"), "12 vybraných");
});

test("Hungarian and English do not decline", () => {
  assert.equal(selectedCountLabel(1, "hu"), "1 kiválasztva");
  assert.equal(selectedCountLabel(3, "hu"), "3 kiválasztva");
  assert.equal(selectedCountLabel(1, "en"), "1 selected");
  assert.equal(selectedCountLabel(7, "en"), "7 selected");
});
