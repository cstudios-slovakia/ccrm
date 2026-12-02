import assert from "node:assert/strict";
import test from "node:test";
import type { TaskReminderSpec } from "../types";
import {
  firstCustomTaskReminder,
  isSystemMailConfigured,
  normalizeTaskReminderSpec,
  taskReminderSendAt,
  taskReminderSpecKey,
  taskReminderSpecSchedule,
  taskReminderSpecs,
  taskReminderState,
  toggleTaskReminderSpec,
  withTaskReminder,
} from "./taskReminders.ts";

const stamp = (d: Date | null | undefined) =>
  d
    ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ` +
      `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
    : null;

const local = (s: string) => {
  const [date, time] = s.split(" ");
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  return new Date(y, m - 1, d, h, min);
};

// Same cases as the PHP side (api/task_reminders.php) — the card promises the
// time the server will actually send at.
test("taskReminderSendAt: legacy presets match the server schedule", () => {
  const cases: [string, string | undefined, "morning" | "1h" | "1d", string][] = [
    ["2026-09-22", "14:00", "morning", "2026-09-22 08:00"],
    ["2026-09-22", "14:00", "1h", "2026-09-22 13:00"],
    ["2026-09-22", "14:00", "1d", "2026-09-21 14:00"],
    ["2026-09-22", undefined, "1h", "2026-09-22 08:00"],
    ["2026-09-22", undefined, "1d", "2026-09-21 08:00"],
    ["2026-09-22", "07:30", "morning", "2026-09-22 06:30"],
    ["2026-09-22", "", "morning", "2026-09-22 08:00"],
    ["2026-10-01", "00:30", "1d", "2026-09-30 00:30"],
  ];
  for (const [deadline, deadlineTime, when, expected] of cases) {
    assert.equal(stamp(taskReminderSendAt({ deadline, deadlineTime }, when)), expected, `${deadline} ${deadlineTime} ${when}`);
  }
});

test("taskReminderSendAt: no date, no reminder", () => {
  assert.equal(taskReminderSendAt({ deadline: "" }, "morning"), null);
});

const task = { deadline: "2026-09-22", deadlineTime: "14:00", startDate: "2026-09-15" };
const timeless = { deadline: "2026-09-22", deadlineTime: "", startDate: "2026-09-15" };

test("presets on the start date: timeless anchor rules from 08:00", () => {
  assert.equal(stamp(taskReminderSpecSchedule(task, { kind: "morning", anchor: "start" })?.at), "2026-09-15 08:00");
  assert.equal(stamp(taskReminderSpecSchedule(task, { kind: "1h", anchor: "start" })?.at), "2026-09-15 08:00");
  assert.equal(stamp(taskReminderSpecSchedule(task, { kind: "1d", anchor: "start" })?.at), "2026-09-14 08:00");
  // A start date is over at the end of its day, like a timeless deadline.
  assert.equal(stamp(taskReminderSpecSchedule(task, { kind: "morning", anchor: "start" })?.until), "2026-09-15 23:59");
});

test("start-anchored spec without a start date has no schedule", () => {
  assert.equal(taskReminderSpecSchedule({ deadline: "2026-09-22" }, { kind: "1d", anchor: "start" }), null);
  assert.deepEqual(taskReminderState({ deadline: "2026-09-22" }, { kind: "1d", anchor: "start" }), { state: "no-date", anchor: "start" });
});

test("custom minutes/hours count from the anchor's time, or 08:00 when it has none", () => {
  const c = (anchorTask: typeof task, amount: number, unit: "minutes" | "hours", direction: "before" | "after", anchor: "start" | "deadline" = "deadline") =>
    stamp(taskReminderSpecSchedule(anchorTask, { kind: "custom", anchor, amount, unit, direction })?.at);
  assert.equal(c(task, 30, "minutes", "before"), "2026-09-22 13:30");
  assert.equal(c(task, 2, "hours", "before"), "2026-09-22 12:00");
  assert.equal(c(task, 3, "hours", "after"), "2026-09-22 17:00");
  assert.equal(c(timeless, 2, "hours", "before"), "2026-09-22 06:00");
  assert.equal(c(timeless, 2, "hours", "after"), "2026-09-22 10:00");
  assert.equal(c(task, 90, "minutes", "after", "start"), "2026-09-15 09:30");
  // Crosses midnight backwards.
  assert.equal(c(task, 15, "hours", "before"), "2026-09-21 23:00");
});

test("custom days/weeks go out at their time, else the anchor's time, else 08:00", () => {
  const c = (spec: Partial<Extract<TaskReminderSpec, { kind: "custom" }>>, on = task) =>
    stamp(
      taskReminderSpecSchedule(on, { kind: "custom", anchor: "deadline", amount: 1, unit: "days", direction: "before", ...spec } as TaskReminderSpec)
        ?.at,
    );
  assert.equal(c({}), "2026-09-21 14:00");
  assert.equal(c({ time: "09:15" }), "2026-09-21 09:15");
  assert.equal(c({}, timeless), "2026-09-21 08:00");
  assert.equal(c({ amount: 2, unit: "weeks" }), "2026-09-08 14:00");
  assert.equal(c({ amount: 1, unit: "weeks", direction: "after", time: "10:00" }), "2026-09-29 10:00");
  assert.equal(c({ anchor: "start", amount: 3 }), "2026-09-12 08:00");
});

test("before reminders stop at the anchor; after reminders stop 24 h late", () => {
  const before: TaskReminderSpec = { kind: "custom", anchor: "deadline", amount: 2, unit: "hours", direction: "before" };
  assert.equal(stamp(taskReminderSpecSchedule(task, before)?.until), "2026-09-22 14:00");
  assert.equal(stamp(taskReminderSpecSchedule(timeless, before)?.until), "2026-09-22 23:59");
  const after: TaskReminderSpec = { kind: "custom", anchor: "deadline", amount: 1, unit: "days", direction: "after" };
  assert.equal(stamp(taskReminderSpecSchedule(task, after)?.until), "2026-09-24 14:00");
});

test("taskReminderState: scheduled, due now, missed", () => {
  const spec: TaskReminderSpec = { kind: "1h", anchor: "deadline" }; // 13:00, until 14:00
  assert.equal(taskReminderState(task, spec, local("2026-09-22 12:00")).state, "scheduled");
  assert.equal(taskReminderState(task, spec, local("2026-09-22 13:30")).state, "due-now");
  assert.equal(taskReminderState(task, spec, local("2026-09-22 14:00")).state, "missed");
  const after: TaskReminderSpec = { kind: "custom", anchor: "deadline", amount: 1, unit: "hours", direction: "after" }; // 15:00
  assert.equal(taskReminderState(task, after, local("2026-09-23 14:59")).state, "due-now");
  assert.equal(taskReminderState(task, after, local("2026-09-23 15:00")).state, "missed");
});

test("taskReminderSpecs: legacy string, lists, junk and duplicates", () => {
  assert.deepEqual(taskReminderSpecs("1h"), [{ kind: "1h", anchor: "deadline" }]);
  assert.deepEqual(taskReminderSpecs(undefined), []);
  assert.deepEqual(taskReminderSpecs("soon"), []);
  assert.deepEqual(
    taskReminderSpecs([
      { kind: "morning", anchor: "start" },
      { kind: "morning", anchor: "start" },
      { kind: "custom", anchor: "deadline", amount: 0, unit: "hours", direction: "before" },
      { kind: "custom", anchor: "deadline", amount: 100, unit: "hours", direction: "before" },
      { kind: "custom", anchor: "deadline", amount: 2, unit: "years", direction: "before" },
      { kind: "custom", anchor: "deadline", amount: 2, unit: "hours", direction: "before", time: "09:00" },
      { kind: "custom", anchor: "elsewhere", amount: 2, unit: "days", direction: "after", time: "09:00" },
      "1d",
    ]),
    [
      { kind: "morning", anchor: "start" },
      // time only applies to days/weeks
      { kind: "custom", anchor: "deadline", amount: 2, unit: "hours", direction: "before" },
      // unknown anchor falls back to the deadline
      { kind: "custom", anchor: "deadline", amount: 2, unit: "days", direction: "after", time: "09:00" },
      { kind: "1d", anchor: "deadline" },
    ],
  );
  assert.equal(normalizeTaskReminderSpec({ kind: "custom", amount: 1.5, unit: "days" }), null);
});

test("taskReminderSpecKey: same reminder, same key", () => {
  assert.equal(taskReminderSpecKey({ kind: "1h", anchor: "start" }), "1h@start");
  assert.equal(
    taskReminderSpecKey({ kind: "custom", anchor: "deadline", amount: 2, unit: "days", direction: "after", time: "09:00" }),
    "custom:2d:after@deadline@09:00",
  );
  assert.notEqual(taskReminderSpecKey({ kind: "1h", anchor: "start" }), taskReminderSpecKey({ kind: "1h", anchor: "deadline" }));
});

test("withTaskReminder: sets and clears one user's value, leaves others alone", () => {
  const both = withTaskReminder({ Jana: "1d" }, "Peter", "1h");
  assert.deepEqual(both, { Jana: "1d", Peter: "1h" });
  assert.deepEqual(withTaskReminder(both, "Peter", null), { Jana: "1d" });
  assert.equal(withTaskReminder({ Peter: "1h" }, "Peter", null), undefined);
  const list: TaskReminderSpec[] = [{ kind: "morning", anchor: "start" }];
  assert.deepEqual(withTaskReminder({ Jana: "1d" }, "Peter", list), { Jana: "1d", Peter: list });
  assert.deepEqual(withTaskReminder({ Jana: "1d", Peter: list }, "Peter", []), { Jana: "1d" });
});

test("toggleTaskReminderSpec adds and removes by key", () => {
  const a: TaskReminderSpec = { kind: "1h", anchor: "deadline" };
  const once = toggleTaskReminderSpec([], a);
  assert.deepEqual(once, [a]);
  assert.deepEqual(toggleTaskReminderSpec(once, { kind: "1h", anchor: "deadline" }), []);
});

test("firstCustomTaskReminder finds the user's custom spec on any task", () => {
  const custom: TaskReminderSpec = { kind: "custom", anchor: "start", amount: 3, unit: "days", direction: "before" };
  const tasks = [{ emailReminders: { Peter: "1h" as const } }, { emailReminders: { Jana: [custom] } }, { emailReminders: { Peter: [custom] } }];
  assert.deepEqual(firstCustomTaskReminder(tasks, "Peter"), custom);
  assert.equal(firstCustomTaskReminder(tasks, "Erik"), null);
  assert.equal(firstCustomTaskReminder(undefined, "Peter"), null);
});

// Mirrors ccrm_system_mail_configured(): without a mail server the server skips
// every reminder mail, so the card must not promise one.
test("isSystemMailConfigured: needs a host and port, or an Exchange mailbox", () => {
  assert.equal(isSystemMailConfigured(null), false);
  assert.equal(isSystemMailConfigured({ emailProvider: "smtp", smtpHost: "", smtpPort: "465" }), false);
  assert.equal(isSystemMailConfigured({ emailProvider: "smtp", smtpHost: "smtp.example.com", smtpPort: "465" }), true);
  assert.equal(isSystemMailConfigured({ emailProvider: "exchange", exchMailbox: "a@b.sk", exchPassword: "" }), false);
  assert.equal(isSystemMailConfigured({ emailProvider: "exchange", exchMailbox: "a@b.sk", exchPassword: "********" }), true);
});
