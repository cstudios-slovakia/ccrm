import { doneTaskState, isDoneTaskState } from "../../utils/projectTasks.ts";

/*
  A meeting's task suggestion stores one of three statuses (`meeting_tasks.status`, the MCP tools
  `create_meeting_task` / `update_meeting_task`), while the panel shows the task statuses of the
  install (C6 of docs/TASK-VIEWS-REDESIGN.md). This is the one mapping between the two, used for the
  control, for the task `createTaskFromSuggestion` makes, and for reading the control back. The stored
  value never changes shape, so saved meetings and the MCP contract are untouched.
*/

export type MeetingTaskStatus = "todo" | "in_progress" | "done";

/** The task state a stored suggestion status stands for. */
export const meetingStatusToTaskState = (status: MeetingTaskStatus, taskStates: string[]): string => {
  if (status === "done") return doneTaskState(taskStates);
  if (status === "in_progress") {
    const found = taskStates.find((s) => s.toLowerCase() === "in progress" || s.toLowerCase() === "in_progress");
    return found || taskStates[1] || "In progress";
  }
  return taskStates[0] || "New";
};

/** The three states the suggestion control offers, in order, without repeats (a short state list can map two to one). */
export const meetingStatusStates = (taskStates: string[]): string[] => {
  const all = (["todo", "in_progress", "done"] as const).map((s) => meetingStatusToTaskState(s, taskStates));
  return all.filter((state, i) => all.indexOf(state) === i);
};

/** The stored status of a state picked in the control; a state outside the three counts as "todo". */
export const taskStateToMeetingStatus = (state: string, taskStates: string[]): MeetingTaskStatus => {
  if (isDoneTaskState(state, taskStates)) return "done";
  const todo = meetingStatusToTaskState("todo", taskStates);
  if (state !== todo && state === meetingStatusToTaskState("in_progress", taskStates)) return "in_progress";
  return "todo";
};
