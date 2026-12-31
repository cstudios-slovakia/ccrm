import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("TimeTrackingProvider splits ClockCtx and memoizes primary Ctx without nowMs/presenceView deps", () => {
  const src = read("hooks/useTimeTracking.tsx");

  assert.match(src, /const ClockCtx = createContext<TimeTrackingClockValue>/);
  assert.match(src, /export const useTimeTrackingClock = \(\): TimeTrackingClockValue => useContext\(ClockCtx\);/);
  assert.match(src, /<ClockCtx\.Provider value=\{clockValue\}>/);

  // Extract the dependency array of `const value = useMemo<TimeTrackingContextValue>(..., [...])`
  const memoMatch = src.match(/const value = useMemo<TimeTrackingContextValue>\([\s\S]*?\n\s*\}\),\n\s*\[([\s\S]*?)\],\n\s*\);/);
  assert.ok(memoMatch, "primary Ctx value must be wrapped in useMemo");
  const deps = memoMatch[1]
    .split(",")
    .map((d) => d.trim())
    .filter(Boolean);

  assert.ok(!deps.includes("nowMs"), "primary Ctx useMemo must NOT depend on nowMs");
  assert.ok(!deps.includes("presenceView"), "primary Ctx useMemo must NOT depend on presenceView");
  assert.ok(!deps.includes("clockValue"), "primary Ctx useMemo must NOT depend on clockValue");

  // Backwards-compatible fields still populated via snapshot refs
  assert.match(src, /presenceView:\s*snapshotPresenceViewRef\.current/);
  assert.match(src, /nowMs:\s*snapshotNowRef\.current/);

  // document.title live timer update still runs on nowMs and presenceView
  assert.match(src, /document\.title !== next[\s\S]*?\}, \[primaryRunning, running, nowMs, presenceView, t\]\);/);
});

const CLOCK_LEAF_COMPONENTS: Array<{ file: string; expectFields: Array<"nowMs" | "presenceView"> }> = [
  { file: "components/tasks/detail/TaskTimerCell.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/CalendarTaskRail.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/ClientTimeTab.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/CycleRing.tsx", expectFields: ["presenceView"] },
  { file: "components/timeTracking/EntryDrawer.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/EntryRow.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/HeaderTeamTimers.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/HeaderTimerPill.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/MobileRunningCard.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/PresenceDialog.tsx", expectFields: ["presenceView"] },
  { file: "components/timeTracking/ProjectTimeTab.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/StartTimeButton.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TaskCardTimePill.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TaskTimeBreakdown.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TaskTimeControls.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TaskTimeTiles.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TimeCalendarView.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TimeDayView.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TimeListView.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TimeReportsView.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TimeSalaryReport.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TimeTeamView.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TimeTimesheetView.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TimeTrackingMobileBar.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TimerBar.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/TimerContainer.tsx", expectFields: ["nowMs"] },
  { file: "components/timeTracking/WorkedLine.tsx", expectFields: ["nowMs"] },
];

for (const { file, expectFields } of CLOCK_LEAF_COMPONENTS) {
  test(`${file} reads live clock fields from useTimeTrackingClock()`, () => {
    const src = read(file);
    assert.match(src, /useTimeTrackingClock/, `${file} must use useTimeTrackingClock`);

    const primaryCalls = [...src.matchAll(/const\s*\{([^}]*)\}\s*=\s*useTimeTracking\(\)/g)];
    for (const m of primaryCalls) {
      for (const field of expectFields) {
        assert.ok(!new RegExp(`\\b${field}\\b`).test(m[1]), `${file} must not destructure ${field} from useTimeTracking()`);
      }
    }

    const clockCalls = [...src.matchAll(/const\s*\{([^}]*)\}\s*=\s*useTimeTrackingClock\(\)/g)];
    assert.ok(clockCalls.length > 0, `${file} must destructure from useTimeTrackingClock()`);
    const combined = clockCalls.map((m) => m[1]).join(", ");
    for (const field of expectFields) {
      assert.ok(new RegExp(`\\b${field}\\b`).test(combined), `${file} must read ${field} from useTimeTrackingClock()`);
    }
  });
}
