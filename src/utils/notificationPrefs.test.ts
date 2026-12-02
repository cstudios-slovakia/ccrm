import assert from "node:assert/strict";
import test from "node:test";
import {
  applyPreset,
  detectPreset,
  diffEvents,
  isValidDigestTime,
  setChannel,
  type NotificationEventDef,
} from "./notificationPrefs.ts";

const events: NotificationEventDef[] = [
  { id: "task_assigned", group: "me", channels: ["inapp", "push", "email"] },
  { id: "task_status", group: "watching", channels: ["inapp", "push", "email"] },
  { id: "daily_digest", group: "digest", channels: ["email"] },
];
const presets = {
  recommended: {
    task_assigned: { inapp: true, push: true, email: true },
    task_status: { inapp: true, push: false, email: false },
    daily_digest: { email: true },
  },
  focused: {
    task_assigned: { inapp: true, push: true, email: true },
    task_status: { inapp: true, push: false, email: false },
    daily_digest: { email: false },
  },
  all: {
    task_assigned: { inapp: true, push: true, email: true },
    task_status: { inapp: true, push: true, email: true },
    daily_digest: { email: true },
  },
  minimal: {
    task_assigned: { inapp: true, push: false, email: false },
    task_status: { inapp: true, push: false, email: false },
    daily_digest: { email: false },
  },
};

test("detectPreset finds the matching preset", () => {
  assert.equal(detectPreset(presets.all, presets, events), "all");
  assert.equal(detectPreset(presets.minimal, presets, events), "minimal");
  assert.equal(detectPreset(presets.recommended, presets, events), "recommended");
  assert.equal(detectPreset(presets.focused, presets, events), "focused");
});

test("detectPreset returns custom after an edit, and back after reverting", () => {
  const edited = setChannel(presets.recommended, "task_status", "push", true);
  assert.equal(detectPreset(edited, presets, events), "custom");
  assert.equal(detectPreset(setChannel(edited, "task_status", "push", false), presets, events), "recommended");
});

test("channels an event does not support are ignored", () => {
  const m = setChannel(presets.recommended, "daily_digest", "push", true);
  assert.equal(detectPreset(m, presets, events), "recommended");
});

test("setChannel does not mutate", () => {
  setChannel(presets.all, "task_status", "email", false);
  assert.equal(presets.all.task_status.email, true);
});

test("applyPreset keeps only supported channels; diffEvents lists changed cells", () => {
  const m = applyPreset(presets.all, events);
  assert.deepEqual(Object.keys(m.daily_digest), ["email"]);
  assert.deepEqual(diffEvents(presets.all, presets.minimal, events), [
    "task_assigned:push", "task_assigned:email", "task_status:push", "task_status:email", "daily_digest:email",
  ]);
});

test("isValidDigestTime", () => {
  assert.ok(isValidDigestTime("08:00"));
  assert.ok(!isValidDigestTime("8:00"));
  assert.ok(!isValidDigestTime("24:00"));
});
