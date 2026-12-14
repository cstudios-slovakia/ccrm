import assert from "node:assert/strict";
import test from "node:test";
import {
  FALLBACK_STATE_COLOR,
  assigneeOptions,
  completeCheckTexts,
  selectCheckboxName,
  taskPriorityFlagName,
  taskStatusChipName,
  taskStatusOptions,
} from "./taskControlModel.ts";

const sk = (_en: string, s: string) => s;
const en = (e: string) => e;

test("status options use taskStateLabel and the Settings colours, custom states keep their name", () => {
  const options = taskStatusOptions(["New", "In Progress", "Waiting for client"], { New: "#111111" }, sk);
  assert.deepEqual(
    options.map((o) => [o.value, o.label, o.color]),
    [
      ["New", "Nová", "#111111"],
      ["In Progress", "Prebieha", FALLBACK_STATE_COLOR],
      ["Waiting for client", "Waiting for client", FALLBACK_STATE_COLOR],
    ],
  );
});

test("the chip and the priority flag name the state and priority the way the list announces them", () => {
  assert.equal(taskStatusChipName("In Progress", en), "Task status: In progress");
  assert.equal(taskStatusChipName("Blocked", sk), "Stav úlohy: Blokovaná");
  assert.equal(taskPriorityFlagName("high", en), "Priority: High");
  assert.equal(taskPriorityFlagName("medium", sk), "Priorita: Stredná");
});

const users = [
  { name: "Ada", role: "Developer" },
  { name: "Bob", role: "Sales" },
  { name: "Cy", role: "Project Manager" },
];

test("the assignee list offers every user whatever the role, in the given order", () => {
  const options = assigneeOptions({ users, value: "Ada", t: en });
  assert.deepEqual(options.map((o) => o.value), ["Ada", "Bob", "Cy"]);
  assert.equal(options[2].searchText, "Cy Project Manager");
});

test("the unassigned entry is optional and comes first", () => {
  assert.equal(assigneeOptions({ users, value: "", t: en })[0].value, "Ada");
  const withEmpty = assigneeOptions({ users, value: "", allowEmpty: true, t: en });
  assert.deepEqual(withEmpty[0], { value: "", label: "Unassigned" });
  assert.equal(withEmpty.length, 4);
});

test("me goes first with a suffix, the other users keep their order", () => {
  const options = assigneeOptions({ users, value: "", me: "Bob", allowEmpty: true, t: en });
  assert.deepEqual(options.map((o) => o.label), ["Unassigned", "Bob (me)", "Ada", "Cy"]);
  assert.equal(options[1].value, "Bob");
});

test("an assignee who is not in the user list stays selectable", () => {
  const options = assigneeOptions({ users, value: "Former Employee", t: en });
  assert.deepEqual(options.at(-1), { value: "Former Employee", label: "Former Employee (deleted user)" });
});

test("the complete check explains why it is disabled", () => {
  assert.equal(completeCheckTexts({ done: false, canEdit: true }, en).label, "Mark as done");
  assert.equal(completeCheckTexts({ done: true, canEdit: true }, en).label, "Mark as open");
  assert.equal(completeCheckTexts({ done: true, canEdit: true }, en).title, "Reopen task");
  assert.match(completeCheckTexts({ done: false, canEdit: false }, en).title, /Read-only access/);
  assert.match(completeCheckTexts({ done: false, canEdit: true, isClickUp: true }, en).title, /ClickUp/);
  // ClickUp wins over the generic read-only text
  assert.match(completeCheckTexts({ done: false, canEdit: false, isClickUp: true }, en).title, /ClickUp/);
});

test("the select checkbox is named after the task", () => {
  assert.equal(selectCheckboxName("Call Müller", en), "Select: Call Müller");
  assert.equal(selectCheckboxName("Zavolať", sk), "Vybrať: Zavolať");
});
