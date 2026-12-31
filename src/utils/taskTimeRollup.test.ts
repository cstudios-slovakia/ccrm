import assert from "node:assert/strict";
import test from "node:test";
import { computeLiveTaskTime, hasRunningTaskOrRelatedTimer } from "./taskTimeRollup.ts";

const START_ISO = "2026-12-31T10:00:00Z";
const NOW_MS = Date.parse("2026-12-31T10:05:00Z"); // +300s

test("computeLiveTaskTime falls back to direct byTask when task has no rollup", () => {
  const s = computeLiveTaskTime(
    { id: "t-solo", estimateMinutes: 60 },
    { byTask: { "t-solo": 1200 }, taskRollups: {} },
    [{ taskId: "t-solo", startAt: START_ISO }],
    NOW_MS,
  );
  assert.equal(s.totalSeconds, 1500);
  assert.equal(s.directSeconds, 1500);
  assert.equal(s.subtasksSeconds, 0);
  assert.equal(s.hasRelatedTime, false);
  assert.equal(s.hasRollup, false);
  assert.equal(s.hasRunning, true);
  assert.equal(s.runningDirectSeconds, 300);
  assert.equal(s.runningRelatedSeconds, 0);
  assert.equal(s.effectiveEstimateSec, 3600);
  assert.equal(s.estimateFromRelated, false);
});

test("computeLiveTaskTime sums closed buckets + live running timers across subtasks, prereqs, and followups", () => {
  const totals = {
    byTask: { "t-root": 600 },
    taskRollups: {
      "t-root": {
        totalSeconds: 600 + 1800 + 900 + 1200,
        directSeconds: 600,
        subtasksSeconds: 1800,
        prerequisitesSeconds: 900,
        followupsSeconds: 1200,
        relatedTaskIds: {
          subtasks: ["t-sub"],
          prerequisites: ["t-pre"],
          followups: ["t-fol"],
        },
        relatedEstimateMinutes: 120,
      },
    },
  };
  const running = [
    { taskId: "t-root", startAt: START_ISO }, // +300s direct
    { taskId: "t-sub", startAt: START_ISO }, // +300s subtask
    { taskId: "t-pre", startAt: START_ISO }, // +300s prereq
    { taskId: "t-fol", startAt: START_ISO }, // +300s followup
    { taskId: "t-other", startAt: START_ISO }, // ignored
  ];

  const s = computeLiveTaskTime({ id: "t-root", estimateMinutes: null }, totals, running, NOW_MS);
  assert.equal(s.directSeconds, 900);
  assert.equal(s.subtasksSeconds, 2100);
  assert.equal(s.prerequisitesSeconds, 1200);
  assert.equal(s.followupsSeconds, 1500);
  assert.equal(s.totalSeconds, 5700);
  assert.equal(s.runningDirectSeconds, 300);
  assert.equal(s.runningRelatedSeconds, 900);
  assert.equal(s.hasRelatedTime, true);
  assert.equal(s.hasRunning, true);
  assert.equal(s.ownEstimateSec, null);
  assert.equal(s.relatedEstimateSec, 7200);
  assert.equal(s.effectiveEstimateSec, 7200);
  assert.equal(s.estimateFromRelated, true);
  assert.deepEqual(s.allTaskIds, ["t-root", "t-sub", "t-pre", "t-fol"]);
});

test("computeLiveTaskTime prefers own estimate over related estimate while exposing relatedEstimateSec", () => {
  const s = computeLiveTaskTime(
    { id: "t-root", estimateMinutes: 90 },
    {
      byTask: {},
      taskRollups: {
        "t-root": {
          totalSeconds: 0,
          directSeconds: 0,
          subtasksSeconds: 0,
          prerequisitesSeconds: 0,
          followupsSeconds: 0,
          relatedTaskIds: { subtasks: ["t-sub"], prerequisites: [], followups: [] },
          relatedEstimateMinutes: 45,
        },
      },
    },
    [],
    NOW_MS,
  );
  assert.equal(s.ownEstimateSec, 5400);
  assert.equal(s.relatedEstimateSec, 2700);
  assert.equal(s.effectiveEstimateSec, 5400);
  assert.equal(s.estimateFromRelated, false);
});

test("hasRunningTaskOrRelatedTimer detects running timer on related task without nowMs", () => {
  const totals = {
    taskRollups: {
      "t-root": {
        totalSeconds: 0,
        directSeconds: 0,
        subtasksSeconds: 0,
        prerequisitesSeconds: 0,
        followupsSeconds: 0,
        relatedTaskIds: { subtasks: ["t-sub"], prerequisites: [], followups: ["t-fol"] },
        relatedEstimateMinutes: 0,
      },
    },
  };
  assert.equal(hasRunningTaskOrRelatedTimer("t-root", totals, [{ taskId: "t-sub" }]), true);
  assert.equal(hasRunningTaskOrRelatedTimer("t-root", totals, [{ taskId: "t-fol" }]), true);
  assert.equal(hasRunningTaskOrRelatedTimer("t-root", totals, [{ taskId: "t-unrelated" }]), false);
});
