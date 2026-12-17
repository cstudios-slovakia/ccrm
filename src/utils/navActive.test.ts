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

test("every module's list and detail routes light up its own entry", () => {
  const cases: Array<[string, string]> = [
    ["leads", "lead-42"], ["leads", "leads/42"], ["leads", "leads?stage=won"],
    ["clients", "client-Acme"], ["clients", "clients/Acme"],
    ["projects", "project-7"], ["projects", "projects/7"],
    ["tasks", "task-9"], ["tasks", "tasks?task=9"], ["tasks", "tasks/9"],
    ["tickets", "ticket-3"], ["tickets", "tickets/3"],
    ["orders", "order-5"], ["orders", "orders/5"], ["orders", "orders/new?customer=x"],
    ["employees", "employee-1"], ["employees", "employees/1"], ["employees", "employees/me"],
    ["warehouse", "warehouse/demo-warehouse-105"], ["financial", "financial/overview"],
    ["agency", "agency/worker/w1"], ["meetings", "meetings/m1"], ["rooms", "rooms/r/r1"],
    ["newsletter", "newsletter/c1"], ["devices", "devices/displays"], ["devices", "devices/dev-123"], ["whatsapp", "whatsapp/c/123"], ["automation", "automation/editor?id=1"],
    ["sai", "sai/report?id=1"], ["social_media", "social_media/post/1"], ["invoices", "invoices/settings"],
    ["ue_abc", "ue_abc/edit"], ["dash_x", "dash_x"],
    ["settings", "settings/access/users"], ["settings", "user-Peter%20N"],
  ];
  for (const [item, route] of cases) assert.equal(isNavItemActive(item, route), true, `${item} ← ${route}`);
});

test("a typed hash with capitals still lights up its module", () => {
  assert.equal(isNavItemActive("tickets", "Tickets/5"), true);
  assert.equal(isNavItemActive("clients", "Client-Acme"), true);
});

test("a detail route lights up only its own module", () => {
  assert.equal(isNavItemActive("settings", "lead-1"), false);
  assert.equal(isNavItemActive("personal-settings", "settings/access"), false);
  assert.equal(isNavItemActive("projects", "project_timeline"), false);
  assert.equal(isNavItemActive("employees", "user-Peter"), false);
});
