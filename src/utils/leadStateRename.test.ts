import assert from "node:assert/strict";
import test from "node:test";
import { renameInLead, renameInStageList, renameInStageParents, renameStageMapKey } from "./leadStateRename.ts";

// The Villatesta case: the stage is "Akceptovaná" in the list, its settings are keyed "akceptovaná",
// and the leads hold "Akceptovaná" or "akceptovaná".
const NEXT = "záväzne objednaná";

test("the stage list is renamed whatever the case of the entry", () => {
  assert.deepEqual(renameInStageList(["Nový", "Akceptovaná"], "Akceptovaná", NEXT), ["Nový", NEXT]);
  assert.deepEqual(renameInStageList(["Nový", "akceptovaná"], "Akceptovaná", NEXT), ["Nový", NEXT]);
});

test("a map keyed by the lower-cased name follows a rename of the displayed name", () => {
  const colors = { "akceptovaná": "#10b981", "nový": "#3b82f6" };
  assert.deepEqual(renameStageMapKey(colors, "Akceptovaná", NEXT), { "nový": "#3b82f6", [NEXT]: "#10b981" });
});

test("a map without the stage is returned untouched", () => {
  const colors = { "nový": "#3b82f6" };
  assert.equal(renameStageMapKey(colors, "Akceptovaná", NEXT), colors);
});

test("a stage whose entry already has the new key is left alone", () => {
  const colors = { [NEXT]: "#10b981" };
  assert.equal(renameStageMapKey(colors, NEXT.toUpperCase(), NEXT), colors);
});

test("parents are renamed as a child and as a parent", () => {
  const parents = { "obhliadka": "cenová ponuka", "akceptovaná": "uzavreté", "podstav": "akceptovaná" };
  assert.deepEqual(renameInStageParents(parents, "Akceptovaná", NEXT), {
    "obhliadka": "cenová ponuka",
    [NEXT]: "uzavreté",
    "podstav": NEXT,
  });
});

test("every spelling of the old stage on a lead moves to the new name", () => {
  for (const status of ["Akceptovaná", "akceptovaná", "  akceptovaná "]) {
    assert.equal(renameInLead({ status }, "Akceptovaná", NEXT).status, NEXT, status);
  }
});

test("a lead on another stage is returned untouched", () => {
  const lead = { status: "Nový" };
  assert.equal(renameInLead(lead, "Akceptovaná", NEXT), lead);
});

test("a lead's follow-up ticks move with the stage", () => {
  const lead = { status: "akceptovaná", followUps: { "akceptovaná": { done: true }, "nový": { done: false } } };
  assert.deepEqual(renameInLead(lead, "Akceptovaná", NEXT), {
    status: NEXT,
    followUps: { "nový": { done: false }, [NEXT]: { done: true } },
  });
});
