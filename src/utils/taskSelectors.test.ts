import assert from "node:assert/strict";
import test from "node:test";
import type { Task, UserProfile } from "../types";
import {
  canArchiveTask,
  canDeleteTask,
  canEditTask,
  canViewTask,
  isActiveTask,
  isOnPersonalDashboard,
  isTaskAssignedTo,
  resolveAssigneeName,
  keepTaskPeopleIds,
  resolveTaskViewAll,
} from "./taskSelectors.ts";

const admin: UserProfile = { name: "Ada", email: "ada@example.com", role: "Admin", color: "#000" };
const alex: UserProfile = { name: "Alex", email: "alex@example.com", role: "Project Manager", color: "#111" };
const sam: UserProfile = { name: "Sam", email: "sam@example.com", role: "Project Manager", color: "#222" };
const task: Task = {
  id: "task-1",
  title: "Follow up",
  description: "",
  status: "New",
  priority: "medium",
  deadline: "2026-07-24",
  owner: "Sam",
  createdBy: "Alex",
  assignedUsers: ["Sam"],
};
const fullAccess = { view: true, create: true, edit: true, delete: true, viewAll: true };
const normalAccess = { view: true, create: true, edit: true, delete: false, viewAll: true };

test("assignment decides who a task belongs to", () => {
  assert.equal(isTaskAssignedTo(task, "Sam"), true);
  assert.equal(isTaskAssignedTo(task, "Alex"), false);
  assert.equal(canViewTask(task, alex, false), false);
  assert.equal(canViewTask(task, sam, false), true);
  assert.equal(canViewTask(task, admin, true), true);
});

test("the personal dashboard holds assigned tasks and ones you created", () => {
  // Assigned to Sam, created by Alex: on both their calendars, nobody else's.
  assert.equal(isOnPersonalDashboard(task, "Sam"), true);
  assert.equal(isOnPersonalDashboard(task, "Alex"), true);
  assert.equal(isOnPersonalDashboard(task, "Ada"), false);
  // Legacy rows predate createdBy, so assignment is all there is to go on.
  assert.equal(
    isOnPersonalDashboard({ ...task, createdBy: undefined }, "Alex"),
    false,
  );
  // An empty name must never match a task with no creator or no assignees.
  assert.equal(
    isOnPersonalDashboard({ ...task, createdBy: "", assignedUsers: [] }, ""),
    false,
  );
});

test("active tasks exclude done and manually archived tasks", () => {
  const isDone = (status: string) => status === "Done";
  assert.equal(isActiveTask(task, isDone), true);
  assert.equal(isActiveTask({ ...task, status: "Done" }, isDone), false);
  assert.equal(isActiveTask({ ...task, archived: true }, isDone), false);
});

test("edit access is scoped to administrators, assignees, and creators", () => {
  assert.equal(canEditTask(task, admin, fullAccess), true);
  assert.equal(canEditTask(task, sam, normalAccess), true);
  assert.equal(canEditTask(task, alex, normalAccess), true);
  assert.equal(canEditTask(task, sam, { ...normalAccess, edit: false }), false);
});

test("delete access allows admins, explicit permission, or the creator", () => {
  assert.equal(canDeleteTask(task, admin, normalAccess), true);
  assert.equal(canDeleteTask(task, alex, normalAccess), true);
  assert.equal(canDeleteTask(task, sam, normalAccess), false);
  assert.equal(canDeleteTask(task, sam, fullAccess), true);
});

test("legacy tasks without createdBy remain deletable by their assignee", () => {
  assert.equal(canDeleteTask({ ...task, createdBy: undefined }, sam, normalAccess), true);
});

test("only the creator may archive a task — not an assignee, not an admin", () => {
  assert.equal(canArchiveTask(task, alex), true);
  assert.equal(canArchiveTask(task, sam), false);
  assert.equal(canArchiveTask(task, admin), false);
  assert.equal(canArchiveTask(task, undefined), false);
  // A legacy task has no creator to ask, so its assignees stand in.
  assert.equal(canArchiveTask({ ...task, createdBy: undefined }, sam), true);
  assert.equal(canArchiveTask({ ...task, createdBy: undefined }, alex), false);
});

test("the team-wide task board is on for every role until it is revoked", () => {
  // No RBAC record at all, or one that never mentions the slug: everyone sees
  // the team's workload. This is the whole point of the 1.6.48 change — before
  // it, only the Admin role did.
  assert.equal(resolveTaskViewAll(undefined, false), true);
  assert.equal(resolveTaskViewAll({}, false), true);
  assert.equal(resolveTaskViewAll({ "tasks.view": "view" }, false), true);
  // Granted explicitly, in either of the two "allowed" states.
  assert.equal(resolveTaskViewAll({ "tasks.view_all": "view" }, false), true);
  assert.equal(resolveTaskViewAll({ "tasks.view_all": "edit" }, false), true);
  // Revoked: the board narrows back to the user's own tasks.
  assert.equal(resolveTaskViewAll({ "tasks.view_all": "nothing" }, false), false);
  // An administrator keeps the board whatever the record says.
  assert.equal(resolveTaskViewAll({ "tasks.view_all": "nothing" }, true), true);
});

test("an assignee is resolved to a real user so a task never lands in nobody's calendar", () => {
  const users = ["Ada", "Alex", "Sam"];
  // A registered preference wins, whoever asked for it.
  assert.equal(resolveAssigneeName("Sam", "Alex", users), "Sam");
  // A lead owner who is no longer a user (renamed, removed) falls back to the
  // creator instead of hiding the task from every calendar in the app.
  assert.equal(resolveAssigneeName("Old Owner", "Alex", users), "Alex");
  assert.equal(resolveAssigneeName("", "Alex", users), "Alex");
  assert.equal(resolveAssigneeName(undefined, "Alex", users), "Alex");
  // Nothing usable on either side: the first registered user beats an empty
  // assignee list, which no view can surface.
  assert.equal(resolveAssigneeName("Old Owner", "", users), "Ada");
  assert.equal(resolveAssigneeName("Old Owner", undefined, []), "");
});

// identify-by-id (.agents/rules/identify-by-id.md): the incident on 2026-12-02. A task assigned to
// "David" by name; the same account was renamed "Dávid" and could see the task but not edit it.
const david: UserProfile = { id: "u-44f", name: "Dávid", email: "david@example.com", role: "Account manager", color: "#333" };
const byIdTask: Task = {
  ...task,
  owner: "David",
  ownerId: "u-44f",
  createdBy: "Roli",
  createdById: "u-roli",
  assignedUsers: ["David"],
  assigneeIds: ["u-44f"],
};
const noViewAll = { ...normalAccess, viewAll: false };

test("a renamed user keeps their tasks: ids decide, not the name label", () => {
  assert.equal(isTaskAssignedTo(byIdTask, david), true);
  assert.equal(canEditTask(byIdTask, david, noViewAll), true);
  assert.equal(canViewTask(byIdTask, david, false), true);
  assert.equal(isOnPersonalDashboard(byIdTask, david), true);
  // Renamed again: still one field, still theirs.
  assert.equal(canEditTask(byIdTask, { ...david, name: "Dave" }, noViewAll), true);
});

test("a namesake inherits nothing once ids are known", () => {
  const newDavid: UserProfile = { id: "u-new", name: "David", email: "new@example.com", role: "Employee", color: "#444" };
  assert.equal(isTaskAssignedTo(byIdTask, newDavid), false);
  assert.equal(canEditTask(byIdTask, newDavid, noViewAll), false);
  assert.equal(canArchiveTask(byIdTask, { ...newDavid, name: "Roli" }), false);
  assert.equal(canArchiveTask(byIdTask, { id: "u-roli", name: "Roland", email: "r@x", role: "Employee", color: "#555" }), true);
});

test("without ids (an older backend, a task not yet saved) names still decide", () => {
  const legacy: Task = { ...task, assignedUsers: ["Sam"], assigneeIds: undefined, ownerId: undefined };
  assert.equal(isTaskAssignedTo(legacy, sam), true);
  assert.equal(isTaskAssignedTo(legacy, { ...sam, id: "u-sam" }), true);
  // A null id (a name that matched no single user) falls back to the name.
  assert.equal(isTaskAssignedTo({ ...legacy, assigneeIds: [null] }, { ...sam, id: "u-sam" }), true);
  // Ids out of step with the names are ignored rather than misattributed.
  assert.equal(isTaskAssignedTo({ ...legacy, assignedUsers: ["Sam", "Alex"], assigneeIds: ["u-x"] }, { ...alex, id: "u-x" }), true);
});

test("keepTaskPeopleIds re-derives ids when an editor changed only the names", () => {
  const users = [{ id: "u-44f", name: "Dávid" }, { id: "u-erik", name: "Erik" }, { id: "u-a", name: "Twin" }, { id: "u-b", name: "Twin" }];
  const before: Task = { ...byIdTask, assignedUsers: ["Dávid"], assigneeIds: ["u-44f"], owner: "Dávid", ownerId: "u-44f" };
  // Replace the main person by name (the picker), keep a co-assignee by name.
  const edited: Task = { ...before, assignedUsers: ["Erik", "Dávid", "Twin", "Ghost"], owner: "Erik" };
  const [out] = keepTaskPeopleIds([before], [edited], users);
  assert.deepEqual(out.assigneeIds, ["u-erik", "u-44f", null, null]);
  assert.equal(out.ownerId, "u-erik");
  assert.equal(canEditTask(out, { ...david, name: "Dávid" }, noViewAll), true);
  // Untouched lists come back as the same array (no re-render, no spurious save).
  const same = [before];
  assert.equal(keepTaskPeopleIds([before], same, users), same);
  // An editor that set the ids itself is trusted.
  const explicit: Task = { ...before, assignedUsers: ["Twin"], assigneeIds: ["u-b"], owner: "Twin", ownerId: "u-b" };
  assert.deepEqual(keepTaskPeopleIds([before], [explicit], users)[0].assigneeIds, ["u-b"]);
});
