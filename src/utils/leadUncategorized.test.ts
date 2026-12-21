import assert from "node:assert/strict";
import test from "node:test";
import {
  UNCATEGORIZED_STATE,
  configuredStageSet,
  isUncategorizedLead,
  leadFilingKey,
} from "./leadUncategorized.ts";

// The Villatesta case: the stage was spelled "závzne objednaná" in Settings while 62 leads held
// "záväzne objednaná", and three more held "akceptovaná" (a stage that no longer exists).
const configured = configuredStageSet(["Nový", "Cenová ponuka", "závzne objednaná"]);

test("a lead on a configured stage is categorized, whatever its case or spacing", () => {
  assert.equal(isUncategorizedLead({ status: "Nový" }, configured), false);
  assert.equal(isUncategorizedLead({ status: "nový" }, configured), false);
  assert.equal(isUncategorizedLead({ status: "  Cenová ponuka " }, configured), false);
});

test("a lead whose stage matches no configured stage is uncategorized", () => {
  assert.equal(isUncategorizedLead({ status: "záväzne objednaná" }, configured), true);
  assert.equal(isUncategorizedLead({ status: "akceptovaná" }, configured), true);
});

test("an empty or missing stage is uncategorized", () => {
  assert.equal(isUncategorizedLead({ status: "" }, configured), true);
  assert.equal(isUncategorizedLead({ status: null }, configured), true);
  assert.equal(isUncategorizedLead({}, configured), true);
});

test("the filing key is the lower-cased stage, or the bucket", () => {
  assert.equal(leadFilingKey({ status: "Nový" }, configured), "nový");
  assert.equal(leadFilingKey({ status: "akceptovaná" }, configured), UNCATEGORIZED_STATE);
});

test("with no stages configured every lead is uncategorized", () => {
  assert.equal(isUncategorizedLead({ status: "Nový" }, configuredStageSet([])), true);
});
