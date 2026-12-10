import assert from "node:assert/strict";
import test from "node:test";
import { meetingStatusStates, meetingStatusToTaskState, taskStateToMeetingStatus } from "./meetingTaskStatus.ts";

const DEFAULT = ["New", "In progress", "Blocked", "Done"];
const CUSTOM = ["Backlog", "Doing", "Review", "Shipped"];

test("the three stored statuses map to the first, in-progress and done states", () => {
  assert.equal(meetingStatusToTaskState("todo", DEFAULT), "New");
  assert.equal(meetingStatusToTaskState("in_progress", DEFAULT), "In progress");
  assert.equal(meetingStatusToTaskState("done", DEFAULT), "Done");
});

test("custom states: in progress falls back to the second state, done to the last", () => {
  assert.equal(meetingStatusToTaskState("todo", CUSTOM), "Backlog");
  assert.equal(meetingStatusToTaskState("in_progress", CUSTOM), "Doing");
  assert.equal(meetingStatusToTaskState("done", CUSTOM), "Shipped");
});

test("an empty state list still gives the built-in names", () => {
  assert.equal(meetingStatusToTaskState("todo", []), "New");
  assert.equal(meetingStatusToTaskState("in_progress", []), "In progress");
  assert.equal(meetingStatusToTaskState("done", []), "Done");
});

test("the control offers exactly the three mapped states", () => {
  assert.deepEqual(meetingStatusStates(DEFAULT), ["New", "In progress", "Done"]);
  assert.deepEqual(meetingStatusStates(CUSTOM), ["Backlog", "Doing", "Shipped"]);
});

test("a one-state list offers no repeated entry", () => {
  assert.deepEqual(meetingStatusStates(["Open"]), ["Open", "In progress"]);
});

test("reading the control back gives the stored status", () => {
  assert.equal(taskStateToMeetingStatus("New", DEFAULT), "todo");
  assert.equal(taskStateToMeetingStatus("In progress", DEFAULT), "in_progress");
  assert.equal(taskStateToMeetingStatus("Done", DEFAULT), "done");
  assert.equal(taskStateToMeetingStatus("Doing", CUSTOM), "in_progress");
  assert.equal(taskStateToMeetingStatus("Shipped", CUSTOM), "done");
});

test("every stored status survives the round trip", () => {
  for (const states of [DEFAULT, CUSTOM]) {
    for (const status of ["todo", "in_progress", "done"] as const) {
      assert.equal(taskStateToMeetingStatus(meetingStatusToTaskState(status, states), states), status);
    }
  }
});

test("a state the control does not offer counts as todo", () => {
  assert.equal(taskStateToMeetingStatus("Blocked", DEFAULT), "todo");
});
