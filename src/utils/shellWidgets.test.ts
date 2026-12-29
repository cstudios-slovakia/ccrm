import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_MOBILE_NAV_ITEMS,
  DEFAULT_TOP_BAR_ITEMS,
  isShellWidgetId,
  normalizeMobileNavItems,
  normalizeTopBarEntries,
  normalizeTopBarItems,
  removeMobileNavItem,
  removeTopBarItem,
  reorderMobileNavItems,
  reorderTopBarItems,
  setTopBarItemDisplay,
  upsertMobileNavItem,
  upsertTopBarItem,
} from "./shellWidgets.ts";
import { normalizeSidebarGroups } from "./sidebarLayout.ts";

test("isShellWidgetId distinguishes widget ids from nav module ids", () => {
  assert.equal(isShellWidgetId("widget:favorites"), true);
  assert.equal(isShellWidgetId("widget:security_health"), true);
  assert.equal(isShellWidgetId("widget:team_timers"), true);
  assert.equal(isShellWidgetId("tasks"), false);
  assert.equal(isShellWidgetId("dash_custom"), false);
  assert.equal(isShellWidgetId("widget:unknown"), false);
});

test("normalizeTopBarItems returns defaults for null/undefined and preserves empty array", () => {
  const fromNull = normalizeTopBarItems(null, () => true);
  assert.deepEqual(fromNull, [...DEFAULT_TOP_BAR_ITEMS]);

  const fromUndefined = normalizeTopBarItems(undefined, () => true);
  assert.deepEqual(fromUndefined, [...DEFAULT_TOP_BAR_ITEMS]);

  const fromEmpty = normalizeTopBarItems([], () => true);
  assert.deepEqual(fromEmpty, []);
});

test("normalizeTopBarEntries migrates strings, deduplicates and respects visibility", () => {
  const entries = normalizeTopBarEntries([
    "widget:favorites",
    { id: "tasks", display: "icon" },
    { id: "widget:favorites", display: "icon-label" },
    { id: "widget:timer" },
    { id: "" },
  ]);
  assert.deepEqual(entries, [
    { id: "widget:favorites", display: "icon" },
    { id: "tasks", display: "icon" },
    { id: "widget:timer", display: "icon-label" },
  ]);

  const visible = normalizeTopBarItems(entries, (id) => id !== "tasks");
  assert.deepEqual(visible, [
    { id: "widget:favorites", display: "icon" },
    { id: "widget:timer", display: "icon-label" },
  ]);
});

test("upsertTopBarItem inserts at index, deduplicates and keeps existing display", () => {
  const base = [
    { id: "widget:favorites", display: "icon" as const },
    { id: "widget:notifications", display: "icon" as const },
  ];
  const added = upsertTopBarItem(base, "tasks", 1);
  assert.deepEqual(added, [
    { id: "widget:favorites", display: "icon" },
    { id: "tasks", display: "icon-label" },
    { id: "widget:notifications", display: "icon" },
  ]);

  const moved = upsertTopBarItem(added, "widget:notifications", 0);
  assert.deepEqual(moved, [
    { id: "widget:notifications", display: "icon" },
    { id: "widget:favorites", display: "icon" },
    { id: "tasks", display: "icon-label" },
  ]);

  const forced = upsertTopBarItem(moved, "tasks", 0, "icon");
  assert.deepEqual(forced[0], { id: "tasks", display: "icon" });
  assert.equal(forced.length, 3);
});

test("removeTopBarItem, reorderTopBarItems and setTopBarItemDisplay behave purely", () => {
  const base = [
    { id: "a", display: "icon" as const },
    { id: "b", display: "icon-label" as const },
    { id: "c", display: "icon" as const },
  ];
  assert.deepEqual(removeTopBarItem(base, "b"), [
    { id: "a", display: "icon" },
    { id: "c", display: "icon" },
  ]);
  assert.deepEqual(reorderTopBarItems(base, 0, 2), [
    { id: "b", display: "icon-label" },
    { id: "c", display: "icon" },
    { id: "a", display: "icon" },
  ]);
  assert.deepEqual(setTopBarItemDisplay(base, "b", "icon"), [
    { id: "a", display: "icon" },
    { id: "b", display: "icon" },
    { id: "c", display: "icon" },
  ]);
  // Original untouched
  assert.equal(base[1].display, "icon-label");
});

test("normalizeSidebarGroups keeps allowed widget ids in their group without forcing unplaced widgets", () => {
  const groups = [
    { id: "g1", title: "Work", items: ["dashboard", "widget:timer", "widget:hidden"] },
    { id: "g2", title: "CRM", items: ["leads"] },
  ];
  const result = normalizeSidebarGroups(
    groups,
    ["dashboard", "leads", "tasks"],
    ["widget:timer", "widget:favorites"]
  );
  assert.deepEqual(result, [
    { id: "g1", title: "Work", items: ["dashboard", "widget:timer", "tasks"] },
    { id: "g2", title: "CRM", items: ["leads"] },
  ]);
});

test("normalizeMobileNavItems handles defaults, role fallback, empty array and rejects widgets", () => {
  assert.deepEqual(
    normalizeMobileNavItems(null, () => true),
    [...DEFAULT_MOBILE_NAV_ITEMS]
  );
  // Restricted role where none of the 5 defaults are visible
  assert.deepEqual(
    normalizeMobileNavItems(null, (id) => ["employees", "updates"].includes(id), [
      "widget:favorites",
      "employees",
      "updates",
    ]),
    ["employees", "updates"]
  );
  // Explicit empty array stays empty (Start-only pill)
  assert.deepEqual(normalizeMobileNavItems([], () => true, ["tasks"]), []);
  // Strips widget ids and deduplicates
  assert.deepEqual(
    normalizeMobileNavItems(["tasks", "widget:favorites", "leads", "tasks"], () => true),
    ["tasks", "leads"]
  );
});

test("upsertMobileNavItem, removeMobileNavItem and reorderMobileNavItems behave purely and reject widgets", () => {
  const base = ["dashboard", "tasks", "leads"];
  assert.deepEqual(upsertMobileNavItem(base, "widget:timer", 0), base);
  assert.deepEqual(upsertMobileNavItem(base, "clients", 1), [
    "dashboard",
    "clients",
    "tasks",
    "leads",
  ]);
  assert.deepEqual(upsertMobileNavItem(base, "leads", 0), [
    "leads",
    "dashboard",
    "tasks",
  ]);
  assert.deepEqual(removeMobileNavItem(base, "tasks"), ["dashboard", "leads"]);
  assert.deepEqual(reorderMobileNavItems(base, 0, 2), ["tasks", "leads", "dashboard"]);
  assert.deepEqual(base, ["dashboard", "tasks", "leads"]);
});
