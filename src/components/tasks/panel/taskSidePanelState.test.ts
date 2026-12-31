import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  activityCountLabel,
  isPopupOpen,
  panelWidthClass,
  parseCreatedStamp,
  resolveInitialTab,
  shouldCloseOnEscape,
  TASK_PANEL_CLOSE_ANIMATION_MS,
  trapFocusTarget,
} from "./taskSidePanelState.ts";

describe("task side panel: tab state", () => {
  it("opens on the details tab unless the activity tab is asked for", () => {
    assert.equal(resolveInitialTab(undefined, true), "details");
    assert.equal(resolveInitialTab("details", true), "details");
    assert.equal(resolveInitialTab("activity", true), "activity");
  });

  it("never opens on the activity tab when there is no aside", () => {
    assert.equal(resolveInitialTab("activity", false), "details");
    assert.equal(resolveInitialTab(undefined, false), "details");
  });
});

describe("task side panel: width", () => {
  it("is 1024 px from lg up with an aside, capped at the viewport", () => {
    const cls = panelWidthClass(true);
    assert.match(cls, /lg:w-\[1024px\]/);
    assert.match(cls, /max-w-full/);
    assert.doesNotMatch(cls, /max-w-xl/);
  });

  it("is a single max-w-xl column without an aside", () => {
    const cls = panelWidthClass(false);
    assert.match(cls, /max-w-xl/);
    assert.doesNotMatch(cls, /1024/);
  });

  it("widens when a leading subtask tree rail is shown", () => {
    assert.match(panelWidthClass(true, true), /xl:w-\[1260px\]/);
    assert.match(panelWidthClass(false, true), /max-w-3xl/);
  });
});

describe("task side panel: activity count", () => {
  it("shows nothing for zero or junk and caps at 99+", () => {
    assert.equal(activityCountLabel(0), "");
    assert.equal(activityCountLabel(undefined), "");
    assert.equal(activityCountLabel(null), "");
    assert.equal(activityCountLabel(-3), "");
    assert.equal(activityCountLabel(4), "4");
    assert.equal(activityCountLabel(99), "99");
    assert.equal(activityCountLabel(100), "99+");
  });
});

describe("task side panel: Escape", () => {
  const esc = { key: "Escape", defaultPrevented: false };

  it("closes on a plain Escape", () => {
    assert.equal(shouldCloseOnEscape(esc), true);
  });

  it("ignores other keys and keys somebody already handled", () => {
    assert.equal(shouldCloseOnEscape({ key: "Enter", defaultPrevented: false }), false);
    assert.equal(shouldCloseOnEscape({ key: "Escape", defaultPrevented: true }), false);
  });

  it("leaves Escape to an open popup or to a dialog on top", () => {
    assert.equal(shouldCloseOnEscape(esc, { popupOpen: true }), false);
    assert.equal(shouldCloseOnEscape(esc, { blocked: true }), false);
  });

  it("detects an open menu or dropdown in the document", () => {
    assert.equal(isPopupOpen({ querySelector: () => ({}) as Element }), true);
    assert.equal(isPopupOpen({ querySelector: () => null }), false);
    assert.equal(isPopupOpen(undefined), false);
    // The deadline and followers popovers are role="dialog"; they are found by their own marker.
    let asked = "";
    isPopupOpen({ querySelector: (sel: string) => ((asked = sel), null) });
    assert.ok(asked.includes("[data-anchored-popover]"));
  });
});

describe("task side panel: focus trap", () => {
  it("wraps from the last element to the first and back", () => {
    assert.equal(trapFocusTarget(2, 3, false), 0);
    assert.equal(trapFocusTarget(0, 3, true), 2);
  });

  it("lets the browser move focus inside the panel", () => {
    assert.equal(trapFocusTarget(1, 3, false), null);
    assert.equal(trapFocusTarget(1, 3, true), null);
  });

  it("pulls focus in when it sits outside the panel", () => {
    assert.equal(trapFocusTarget(-1, 3, false), 0);
    assert.equal(trapFocusTarget(-1, 3, true), 2);
    assert.equal(trapFocusTarget(0, 0, false), null);
  });
});

describe("task side panel: created stamp", () => {
  it("splits date and time", () => {
    assert.deepEqual(parseCreatedStamp("2026-10-27 14:20:05"), { date: "2026-10-27", time: "14:20" });
    assert.deepEqual(parseCreatedStamp("2026-10-27T14:20:00Z"), { date: "2026-10-27", time: "14:20" });
  });

  it("accepts a bare date and rejects the rest", () => {
    assert.deepEqual(parseCreatedStamp("2026-10-27"), { date: "2026-10-27", time: "" });
    assert.equal(parseCreatedStamp(""), null);
    assert.equal(parseCreatedStamp(undefined), null);
    assert.equal(parseCreatedStamp("yesterday"), null);
  });
});

describe("task side panel: close animation", () => {
  it("waits for the slide-out animation", () => {
    assert.equal(TASK_PANEL_CLOSE_ANIMATION_MS, 350);
  });
});
