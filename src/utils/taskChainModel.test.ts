import assert from "node:assert/strict";
import test from "node:test";
import {
  appendNextStepToChain,
  countAllChainSteps,
  createEmptyChainStep,
  findStepInChains,
  flattenChainTrack,
  removeStepFromChain,
  updateStepInChain,
} from "./taskChainModel.ts";

test("sequential chaining builds 3-step track and counts steps", () => {
  const s1 = createEmptyChainStep({ trigger_task_id: "root-1", title: "Step 1", prerequisite_task_ids: ["root-1"] });
  const s2 = createEmptyChainStep({ title: "Step 2", deadline_offset_days: 2 });
  const s3 = createEmptyChainStep({ title: "Step 3", deadline_offset_days: 5 });

  let chain = appendNextStepToChain(s1, s2);
  chain = appendNextStepToChain(chain, s3);

  const track = flattenChainTrack(chain);
  assert.equal(track.length, 3);
  assert.deepEqual(track.map((x) => x.title), ["Step 1", "Step 2", "Step 3"]);
  assert.equal(countAllChainSteps([chain]), 3);
});

test("parallel chains stay completely independent and findStepInChains locates every step", () => {
  let chainA = createEmptyChainStep({ trigger_task_id: "root-1", title: "A1", prerequisite_task_ids: ["root-1", "pre-x"] });
  const a2 = createEmptyChainStep({ title: "A2" });
  chainA = appendNextStepToChain(chainA, a2);

  const chainB = createEmptyChainStep({ trigger_task_id: "root-1", title: "B1", prerequisite_task_ids: ["root-1"] });
  const rules = [chainA, chainB];

  assert.equal(countAllChainSteps(rules), 3);

  const foundA2 = findStepInChains(rules, a2.id);
  assert.ok(foundA2);
  assert.equal(foundA2.chainIndex, 0);
  assert.equal(foundA2.stepIndex, 1);
  assert.equal(foundA2.isHead, false);

  const foundB1 = findStepInChains(rules, chainB.id);
  assert.ok(foundB1);
  assert.equal(foundB1.chainIndex, 1);
  assert.equal(foundB1.stepIndex, 0);
  assert.equal(foundB1.isHead, true);
});

test("updateStepInChain updates nested step without mutating siblings or head", () => {
  const s1 = createEmptyChainStep({ trigger_task_id: "root-1", title: "S1" });
  const s2 = createEmptyChainStep({ title: "S2", description: "old" });
  const s3 = createEmptyChainStep({ title: "S3" });
  const chain = appendNextStepToChain(appendNextStepToChain(s1, s2), s3);

  const updated = updateStepInChain(chain, s2.id, { title: "S2 Edited", description: "new desc", deadline_offset_days: 7 });
  const track = flattenChainTrack(updated);
  assert.equal(track[0].title, "S1");
  assert.equal(track[1].title, "S2 Edited");
  assert.equal(track[1].description, "new desc");
  assert.equal(track[1].deadline_offset_days, 7);
  assert.equal(track[2].title, "S3");
  assert.equal(flattenChainTrack(chain)[1].title, "S2");
});

test("removeStepFromChain splices middle step, promotes head, and returns null for sole step", () => {
  const s1 = createEmptyChainStep({ trigger_task_id: "root-1", title: "S1", prerequisite_task_ids: ["root-1", "pre-1"] });
  const s2 = createEmptyChainStep({ title: "S2" });
  const s3 = createEmptyChainStep({ title: "S3" });
  const chain = appendNextStepToChain(appendNextStepToChain(s1, s2), s3);

  // Splice middle step S2 -> S1 links directly to S3
  const afterMiddle = removeStepFromChain(chain, s2.id);
  assert.ok(afterMiddle);
  assert.deepEqual(flattenChainTrack(afterMiddle).map((x) => x.title), ["S1", "S3"]);

  // Promote S3 to head (inherits root trigger_task_id & fan-in prerequisites!)
  const afterHead = removeStepFromChain(afterMiddle, s1.id);
  assert.ok(afterHead);
  assert.equal(afterHead.title, "S3");
  assert.equal(afterHead.trigger_task_id, "root-1");
  assert.deepEqual(afterHead.prerequisite_task_ids, ["root-1", "pre-1"]);

  // Removing sole remaining step returns null
  assert.equal(removeStepFromChain(afterHead, s3.id), null);
});
