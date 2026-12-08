import { test } from "node:test";
import assert from "node:assert/strict";
import { isNavItemActive } from "./navActive.ts";
import { shouldResetWorkspaceScroll } from "./workspaceScroll.ts";

test("a client detail lights up the clients entry", () => {
  assert.equal(isNavItemActive("clients", "client-Spr%C3%A1va%20bytov"), true);
  assert.equal(isNavItemActive("clients", "clients/abc"), true);
  assert.equal(isNavItemActive("clients", "clients?tab=all"), true);
  assert.equal(isNavItemActive("leads", "client-Silvia"), false);
});

test("module ids that share a prefix stay apart", () => {
  assert.equal(isNavItemActive("tasks", "tasks"), true);
  assert.equal(isNavItemActive("tasks", "task-123"), true);
  assert.equal(isNavItemActive("task", "tasks"), false);
  assert.equal(isNavItemActive("dash_novy", "dash_novy_2"), false);
  assert.equal(isNavItemActive("", "dashboard"), false);
});

test("workspace scroll resets for another page, not for a sub-tab or a query", () => {
  assert.equal(shouldResetWorkspaceScroll("#warehouse", "#clients"), true);
  assert.equal(shouldResetWorkspaceScroll("#warehouse", "#warehouse/demo-warehouse-105"), true);
  assert.equal(shouldResetWorkspaceScroll("#warehouse/demo-warehouse-105", "#warehouse"), true);
  assert.equal(shouldResetWorkspaceScroll("#employees/demo-1", "#employees/demo-2"), true);
  assert.equal(shouldResetWorkspaceScroll("#clients", "#client-Spr%C3%A1va"), true);
  assert.equal(shouldResetWorkspaceScroll("#agency/workers", "#agency/schedule"), false);
  assert.equal(shouldResetWorkspaceScroll("#leads?stage=new", "#leads?stage=won"), false);
  assert.equal(shouldResetWorkspaceScroll("#leads", "#leads"), false);
});
