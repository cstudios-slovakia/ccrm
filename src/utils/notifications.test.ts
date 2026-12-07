import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatRelativeNotificationTime,
  mergeNotificationDelta,
  notificationEntityLabel,
  notificationKindLabel,
  type NotificationItem,
} from "./notifications.ts";
import { entityAccentStyle, resolveEntityHex } from "./entityAccent.ts";

const makeItem = (id: number, overrides: Partial<NotificationItem> = {}): NotificationItem => ({
  id,
  actorName: "Erik",
  kind: "task_comment",
  entityType: "task",
  entityId: "t-1",
  title: `Notification ${id}`,
  body: "Preview text",
  url: "/#task-t-1",
  isRead: false,
  createdAt: "2026-11-30 07:00:00.000",
  ...overrides,
});

describe("notifications utils", () => {
  it("merges delta items without duplicates sorted newest-first", () => {
    const merged = mergeNotificationDelta(
      [makeItem(2, { title: "Old" }), makeItem(1)],
      [makeItem(2, { title: "Updated", isRead: true }), makeItem(3)],
      10
    );
    assert.deepEqual(
      merged.map((i) => i.id),
      [3, 2, 1]
    );
    assert.equal(merged[1].title, "Updated");
    assert.equal(merged[1].isRead, true);
  });

  it("caps merged list to maxItems", () => {
    const merged = mergeNotificationDelta([makeItem(1), makeItem(2)], [makeItem(3), makeItem(4)], 3);
    assert.deepEqual(
      merged.map((i) => i.id),
      [4, 3, 2]
    );
  });

  it("formats localized labels for every notification kind and entity", () => {
    assert.match(notificationKindLabel("task_assigned", "Anna", "en"), /Anna assigned a task/);
    assert.match(notificationKindLabel("task_completed", "Anna", "sk"), /Anna uzavrel\(a\) túto úlohu/);
    assert.match(notificationKindLabel("chat_mention", "Anna", "hu"), /Anna megjelölt a csevegésben/);
    assert.match(notificationKindLabel("task_comment", "Anna", "en"), /Anna commented/);
    assert.match(notificationKindLabel("mention", "", "en"), /Someone mentioned you/);
    assert.equal(notificationKindLabel("app_update", "", "sk"), "Nová verzia je pripravená");
    assert.equal(notificationEntityLabel("updates", "en"), "Updates");
    assert.equal(notificationEntityLabel("something_new", "sk"), "Koperniq");

    assert.equal(notificationEntityLabel("task", "sk"), "Úloha");
    assert.equal(notificationEntityLabel("ticket", "en"), "Ticket");
    assert.equal(notificationEntityLabel("project", "hu"), "Projekt");
  });

  it("formats relative notification timestamps cleanly", () => {
    const base = Date.parse("2026-11-30T08:00:00");
    assert.equal(formatRelativeNotificationTime("2026-11-30 07:59:40", "en", base), "now");
    assert.equal(formatRelativeNotificationTime("2026-11-30 07:45:00", "sk", base), "15m");
    assert.equal(formatRelativeNotificationTime("2026-11-30 05:00:00", "hu", base), "3h");
    assert.equal(formatRelativeNotificationTime("2026-11-28 08:00:00", "en", base), "2d");
    assert.equal(formatRelativeNotificationTime("2026-11-01 08:00:00", "en", base), "01/11/2026");
    assert.equal(formatRelativeNotificationTime("2026-11-01 08:00:00", "sk", base), "1. 11. 2026");
    assert.equal(formatRelativeNotificationTime("2026-11-01 08:00:00", "hu", base), "2026. 11. 01.");
    // The API sends UTC with a "Z": a minute-old item must read "1m" in any browser timezone.
    const utcNow = Date.parse("2026-12-02T11:25:30Z");
    assert.equal(formatRelativeNotificationTime("2026-12-02T11:24:30Z", "en", utcNow), "1m");
  });

  it("maps each notification entity type and task- route to distinct entity accent colors", () => {
    const taskHex = resolveEntityHex("task");
    const taskRouteHex = resolveEntityHex("task-123");
    const leadHex = resolveEntityHex("lead");
    const clientHex = resolveEntityHex("client");
    const projectHex = resolveEntityHex("project");
    const ticketHex = resolveEntityHex("ticket");
    const meetingHex = resolveEntityHex("meeting");
    const workerHex = resolveEntityHex("agency_worker");

    assert.equal(taskRouteHex, taskHex);
    assert.equal(new Set([taskHex, leadHex, clientHex, projectHex, ticketHex, meetingHex, workerHex]).size, 7);
    assert.equal(entityAccentStyle("ticket")["--entity-accent"], ticketHex);
  });
});
