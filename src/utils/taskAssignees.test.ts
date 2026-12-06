import assert from "node:assert/strict";
import test from "node:test";
import { replacePrimaryAssignee } from "./taskAssignees.ts";

test("changing the main person keeps the co-assignees", () => {
  assert.deepEqual(replacePrimaryAssignee(["Dávid", "Peter"], "Erik"), { assignedUsers: ["Erik", "Peter"], owner: "Erik" });
});

test("picking a co-assignee as main person does not list them twice", () => {
  assert.deepEqual(replacePrimaryAssignee(["Dávid", "Peter"], "Peter"), { assignedUsers: ["Peter"], owner: "Peter" });
});

test("clearing the main person promotes the next co-assignee", () => {
  assert.deepEqual(replacePrimaryAssignee(["Dávid", "Peter"], ""), { assignedUsers: ["Peter"], owner: "Peter" });
  assert.deepEqual(replacePrimaryAssignee(["Dávid"], ""), { assignedUsers: [], owner: "" });
});

test("a task with no assignees takes the pick", () => {
  assert.deepEqual(replacePrimaryAssignee(undefined, "Erik"), { assignedUsers: ["Erik"], owner: "Erik" });
});
