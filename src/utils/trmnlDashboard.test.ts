import assert from "node:assert/strict";
import test from "node:test";
import {
  createDefaultWidget,
  evaluateTrmnlSchedule,
  findFirstOpenSlot,
  getTrmnlGridSpec,
  moveWidgetToCell,
  normalizeTrmnlConfig,
  resizeWidget,
  resolveTrmnlDeadlines,
  type TrmnlDeadlineWidgetSettings,
  type TrmnlProjectsDeadlinesData,
} from "./trmnlLayout.ts";
import { renderTrmnlHtml, TRMNL_OG_PALETTE, type TrmnlRoomsTodayData } from "./trmnlRenderer.ts";

test("TRMNL grid math supports OG (1x3) and X (2x3) placement, resize-shift, and swap", () => {
  const og = getTrmnlGridSpec("trmnl_og");
  assert.equal(og.cols, 3);
  assert.equal(og.rows, 1);
  assert.equal(og.width, 800);
  assert.equal(og.height, 480);

  const w1 = createDefaultWidget("meeting_room_occupancy", 0, 0, "r1", "w1");
  const w2 = createDefaultWidget("text", 0, 2, "", "w2");
  const slot = findFirstOpenSlot([w1, w2], og);
  assert.deepEqual(slot, { row: 0, col: 1 });

  // Widening w2 at col 2 to 2/3 shifts it left into col 1 when col 1 is free
  const widened = resizeWidget([w1, w2], "w2", 2, 1, og);
  assert.ok(widened);
  assert.equal(widened[1].col, 1);
  assert.equal(widened[1].colSpan, 2);

  // Full width fails when another widget occupies col 0
  assert.equal(resizeWidget([w1, w2], "w2", 3, 1, og), null);

  // Swapping two 1x1 widgets
  const swapped = moveWidgetToCell([w1, w2], "w1", 0, 2, og);
  assert.ok(swapped);
  assert.equal(swapped.find((w) => w.id === "w1")!.col, 2);
  assert.equal(swapped.find((w) => w.id === "w2")!.col, 0);

  // TRMNL X supports 2x3 grid with rowSpan 2
  const x = getTrmnlGridSpec("trmnl_x");
  assert.equal(x.rows, 2);
  assert.equal(x.width, 1872);
  assert.equal(x.height, 1404);
  const wx = createDefaultWidget("text", 0, 1, "", "wx");
  const tall = resizeWidget([wx], "wx", 2, 2, x);
  assert.ok(tall);
  assert.equal(tall[0].colSpan, 2);
  assert.equal(tall[0].rowSpan, 2);
});

test("normalizeTrmnlConfig clamps out-of-bounds and drops overlapping widgets", () => {
  const norm = normalizeTrmnlConfig(
    {
      bar: { position: "bottom" },
      widgets: [
        { id: "a", type: "text", row: 1, col: 2, colSpan: 2, rowSpan: 1, settings: { title: "A" } },
        { id: "b", type: "text", row: 0, col: 1, colSpan: 1, rowSpan: 1, settings: { title: "B" } }, // overlaps a (clamped to row 0, col 1..2)
      ],
    },
    "trmnl_og"
  );
  assert.equal(norm.bar.position, "bottom");
  assert.equal(norm.widgets.length, 1);
  assert.equal(norm.widgets[0].row, 0);
  assert.equal(norm.widgets[0].col, 1);
});

test("OG 1:1 HTML uses strictly the 4-shade monochrome palette and exact 800x480 size", () => {
  const now = new Date(2026, 11, 17, 10, 15, 0); // local 10:15
  const startBusy = new Date(2026, 11, 17, 10, 0, 0).toISOString();
  const endBusy = new Date(2026, 11, 17, 11, 0, 0).toISOString();
  const startNext = new Date(2026, 11, 17, 13, 30, 0).toISOString();
  const endNext = new Date(2026, 11, 17, 14, 30, 0).toISOString();

  const roomsData: TrmnlRoomsTodayData = {
    systemName: "Koperniq",
    settings: { openMinute: 480, closeMinute: 1080, stepMinutes: 30, maxDaysAhead: 30, allowWeekends: false },
    rooms: [
      { id: "room-1", name: "Boardroom", capacity: 8 },
      { id: "room-2", name: "Focus Pod", capacity: 2 },
    ],
    reservations: [
      { id: "res-1", roomId: "room-1", title: "Weekly Sync", start: startBusy, end: endBusy },
      { id: "res-2", roomId: "room-1", title: "Client Demo", start: startNext, end: endNext },
    ],
  };

  const wRoom = {
    ...createDefaultWidget("meeting_room_occupancy", 0, 0, "room-1", "w-room"),
    colSpan: 2 as const,
  };
  const wText = {
    ...createDefaultWidget("text", 0, 2, "", "w-text"),
    settings: {
      title: "Info <script>alert(1)</script>",
      body: "**Bold** and *italic*\n- Item one",
      size: "md" as const,
      align: "left" as const,
      invert: true,
    },
  };

  const html = renderTrmnlHtml({
    modelKey: "trmnl_og",
    config: { version: 1, bar: { position: "top" }, widgets: [wRoom, wText] },
    systemName: "Cstudios",
    deviceName: "Lobby OG",
    roomsData,
    lang: "en",
    nowMs: now.getTime(),
  });

  // Exact dimensions
  assert.ok(html.includes("width: 800px;"));
  assert.ok(html.includes("height: 480px;"));

  // Strict 4-shade monochrome check
  const allowed = new Set<string>(Object.values(TRMNL_OG_PALETTE));
  const hexes = html.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
  for (const hex of hexes) {
    assert.ok(allowed.has(hex.toLowerCase()), `Disallowed non-4-shade color in OG HTML: ${hex}`);
  }
  assert.equal(/\brgba?\(/i.test(html), false, "No rgb/rgba allowed in OG HTML");
  assert.equal(/\bhsla?\(/i.test(html), false, "No hsl/hsla allowed in OG HTML");
  assert.equal(/box-shadow|linear-gradient/i.test(html), false, "No gradients or shadows in OG HTML");

  // Localization bar + widgets + occupied black header box + XSS safety
  assert.ok(html.includes("Cstudios"));
  assert.ok(html.includes("Lobby OG"));
  assert.ok(html.includes("OCCUPIED"));
  assert.ok(html.includes('<div class="cell-inner rm-wrap rm-wrap-occupied">'));
  assert.ok(html.includes('<div class="rm-occupied-top">'));
  assert.ok(html.includes("Weekly Sync"));
  assert.ok(html.includes("Client Demo"));
  assert.ok(html.includes("<strong>Bold</strong>"));
  assert.ok(html.includes("<em>italic</em>"));
  assert.ok(html.includes("<li>Item one</li>"));
  assert.equal(html.includes("<script>alert(1)</script>"), false);
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("Localization bar respects bottom/disabled and room occupancy shows free states", () => {
  const nowFree = new Date(2026, 11, 17, 15, 0, 0); // 15:00 local
  const nextStart = new Date(2026, 11, 17, 15, 45, 0).toISOString();
  const nextEnd = new Date(2026, 11, 17, 16, 15, 0).toISOString();

  const roomsData: TrmnlRoomsTodayData = {
    settings: { openMinute: 480, closeMinute: 1080, stepMinutes: 30, maxDaysAhead: 30, allowWeekends: false },
    rooms: [
      { id: "r1", name: "Alpha" },
      { id: "r2", name: "Beta" },
    ],
    reservations: [{ id: "b1", roomId: "r1", title: "Standup", start: nextStart, end: nextEnd }],
  };

  const htmlDisabledBar = renderTrmnlHtml({
    modelKey: "trmnl_x",
    config: {
      version: 1,
      bar: { position: "disabled" },
      widgets: [
        createDefaultWidget("meeting_room_occupancy", 0, 0, "r1", "w1"),
        createDefaultWidget("meeting_room_occupancy", 0, 1, "r2", "w2"),
      ],
    },
    systemName: "Sys",
    deviceName: "X-Wall",
    roomsData,
    lang: "en",
    nowMs: nowFree.getTime(),
  });

  assert.ok(htmlDisabledBar.includes("width: 1872px;"));
  assert.ok(htmlDisabledBar.includes("height: 1404px;"));
  assert.equal(htmlDisabledBar.includes("<header class=\"loc-bar"), false);
  assert.equal(htmlDisabledBar.includes('<div class="cell-inner rm-wrap rm-wrap-occupied">'), false);
  assert.equal(htmlDisabledBar.includes('<div class="rm-occupied-top">'), false);
  assert.ok(htmlDisabledBar.includes("Free for 45 min"));
  assert.ok(htmlDisabledBar.includes("Free until end of day"));
});

test("evaluateTrmnlSchedule handles work hours, weekend alternate screen, overnight rules, and boundary clamping", () => {
  const cfg = normalizeTrmnlConfig(
    {
      bar: { position: "top" },
      widgets: [],
      schedule: {
        defaultRefreshSeconds: 1800,
        rules: [
          {
            id: "work",
            label: "Work",
            days: [1, 2, 3, 4, 5],
            fromMinute: 480, // 08:00
            toMinute: 1080, // 18:00
            refreshSeconds: 300,
            screenId: null,
          },
          {
            id: "night",
            label: "Night",
            days: [1, 2, 3, 4, 5],
            fromMinute: 1080, // 18:00
            toMinute: 480, // 08:00
            refreshSeconds: 7200,
            screenId: "scr-night",
          },
          {
            id: "weekend",
            label: "Weekend",
            days: [6, 7],
            fromMinute: 0,
            toMinute: 1440,
            refreshSeconds: 14400,
            screenId: "scr-weekend",
          },
        ],
      },
    },
    "trmnl_og"
  );

  // Thursday 2026-12-17 10:00 -> work hours (300s)
  const workRes = evaluateTrmnlSchedule(cfg.schedule, new Date(2026, 11, 17, 10, 0, 0).getTime());
  assert.equal(workRes.refreshSeconds, 300);
  assert.equal(workRes.screenId, null);
  assert.equal(workRes.matchedRuleId, "work");

  // Thursday 2026-12-17 17:57 -> clamped to 18:00 boundary (180s)
  const boundaryRes = evaluateTrmnlSchedule(cfg.schedule, new Date(2026, 11, 17, 17, 57, 0).getTime());
  assert.equal(boundaryRes.refreshSeconds, 180);
  assert.equal(boundaryRes.matchedRuleId, "work");

  // Friday 2026-12-18 06:30 -> overnight rule from Thursday (clamped to 08:00 = 5400s)
  const nightRes = evaluateTrmnlSchedule(cfg.schedule, new Date(2026, 11, 18, 6, 30, 0).getTime());
  assert.equal(nightRes.screenId, "scr-night");
  assert.equal(nightRes.refreshSeconds, 5400);

  // Saturday 2026-12-19 12:00 -> weekend rule + alternate screen
  const wkndRes = evaluateTrmnlSchedule(cfg.schedule, new Date(2026, 11, 19, 12, 0, 0).getTime());
  assert.equal(wkndRes.screenId, "scr-weekend");
  assert.equal(wkndRes.matchedRuleId, "weekend");
  assert.equal(wkndRes.refreshSeconds, 14400);
});

test("resolveTrmnlDeadlines and renderTrmnlHtml support CRM filters, individual picks, custom date, and solid-black overdue highlights", () => {
  const nowMs = new Date(2026, 11, 18, 10, 0, 0).getTime(); // 2026-12-18
  const projectsData: TrmnlProjectsDeadlinesData = {
    today: "2026-12-18",
    projectTypes: [
      { id: "pt-web", name: "Website" },
      { id: "pt-crm", name: "CRM Rollout" },
    ],
    statuses: [
      { key: "active", label: "Active", group: "in_progress" },
      { key: "completed", label: "Completed", group: "completed" },
    ],
    divisions: ["HQ", "Branch"],
    users: [
      { id: "u-ana", name: "Ana" },
      { id: "u-bob", name: "Bob" },
    ],
    projects: [
      {
        id: "p1",
        name: "Alpha Launch <script>",
        clientName: "Acme s.r.o.",
        projectTypeId: "pt-web",
        projectTypeName: "Website",
        division: "HQ",
        status: "active",
        statusGroup: "in_progress",
        completionDeadline: "2026-12-15", // -3d overdue
        startDate: "2026-12-01",
        warningDays: 5,
        managerIds: ["u-ana"],
        employeeIds: ["u-bob"],
      },
      {
        id: "p2",
        name: "Beta Migration",
        clientName: "Beta Corp",
        projectTypeId: "pt-crm",
        projectTypeName: "CRM Rollout",
        division: "Branch",
        status: "active",
        statusGroup: "in_progress",
        completionDeadline: "2026-12-18", // 0d today
        startDate: "2026-12-05",
        warningDays: 7,
        managerIds: ["u-bob"],
        employeeIds: ["u-ana"],
      },
      {
        id: "p3",
        name: "Gamma Portal",
        clientName: "",
        projectTypeId: "pt-web",
        projectTypeName: "Website",
        division: "HQ",
        status: "active",
        statusGroup: "in_progress",
        completionDeadline: "2026-12-22", // +4d soon
        startDate: "2026-12-10",
        warningDays: 5,
        managerIds: ["u-ana"],
        employeeIds: ["u-ana"],
      },
      {
        id: "p4",
        name: "Delta Archive",
        clientName: "Old Co",
        projectTypeId: "pt-web",
        projectTypeName: "Website",
        division: "HQ",
        status: "completed",
        statusGroup: "completed",
        completionDeadline: "2026-12-20",
        startDate: "",
        warningDays: 5,
        managerIds: ["u-ana"],
        employeeIds: [],
      },
    ],
  };

  const base = createDefaultWidget("project_deadlines", 0, 0).settings as TrmnlDeadlineWidgetSettings;

  // 1. All open excludes closed status "completed" and sorts soonest first
  const allOpen = resolveTrmnlDeadlines(base, projectsData, nowMs);
  assert.deepEqual(
    allOpen.map((x) => [x.id, x.daysLeft, x.tone]),
    [
      ["p1", -3, "overdue"],
      ["p2", 0, "today"],
      ["p3", 4, "soon"],
    ]
  );

  // 2. includeOverdue: false skips overdue project
  assert.deepEqual(
    resolveTrmnlDeadlines({ ...base, includeOverdue: false }, projectsData, nowMs).map((x) => x.id),
    ["p2", "p3"]
  );

  // 3. Filtered by type + division + manager + employee
  const filtered = resolveTrmnlDeadlines(
    {
      ...base,
      selection: "filtered",
      projectTypeIds: ["pt-web"],
      divisions: ["HQ"],
      managerIds: ["u-ana"],
      employeeIds: ["u-ana"],
    },
    projectsData,
    nowMs
  );
  assert.deepEqual(filtered.map((x) => x.id), ["p3"]);

  // 4. Filtered by explicit closed status includes completed project
  const closedOnly = resolveTrmnlDeadlines(
    { ...base, selection: "filtered", statuses: ["completed"] },
    projectsData,
    nowMs
  );
  assert.deepEqual(closedOnly.map((x) => x.id), ["p4"]);

  // 5. Individual pick & Custom date
  const picked = resolveTrmnlDeadlines(
    { ...base, selection: "selected", projectIds: ["p1", "p4"] },
    projectsData,
    nowMs
  );
  assert.deepEqual(picked.map((x) => x.id), ["p1", "p4"]);

  const customDue = resolveTrmnlDeadlines(
    { ...base, mode: "custom", customLabel: "Release 1.15", customDate: "2026-12-25" },
    projectsData,
    nowMs
  );
  assert.equal(customDue.length, 1);
  assert.equal(customDue[0].daysLeft, 7);
  assert.equal(customDue[0].tone, "soon");

  // 6. Normalization & 1:1 HTML rendering (both single-hero overdue black box + list solid pills + strict 4-shade monochrome)
  const wCustom = {
    ...createDefaultWidget("project_deadlines", 0, 0, "", "wd-hero"),
    settings: { ...base, mode: "custom" as const, customLabel: "Overdue Launch", customDate: "2026-12-16" },
  };
  const wList = {
    ...createDefaultWidget("project_deadlines", 0, 1, "", "wd-list"),
    colSpan: 2 as const,
    settings: { ...base, title: "Deadlines" },
  };
  const norm = normalizeTrmnlConfig(
    { bar: { position: "top" }, widgets: [wCustom, wList] },
    "trmnl_og"
  );
  assert.equal(norm.widgets.length, 2);

  const html = renderTrmnlHtml({
    modelKey: "trmnl_og",
    config: norm,
    systemName: "Koperniq",
    deviceName: "Office OG",
    projectsData,
    lang: "en",
    nowMs,
  });

  // Strict 4-shade monochrome check
  const allowed = new Set<string>(Object.values(TRMNL_OG_PALETTE));
  for (const hex of html.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []) {
    assert.ok(allowed.has(hex.toLowerCase()), `Disallowed color in deadlines OG HTML: ${hex}`);
  }
  assert.ok(html.includes('<div class="dl-hero-urgent">'));
  assert.ok(html.includes("OVERDUE"));
  assert.ok(html.includes('<span class="dl-pill dl-pill-solid"'));
  assert.ok(html.includes("TODAY"));
  assert.ok(html.includes("Alpha Launch &lt;script&gt;"));
  assert.equal(html.includes("Alpha Launch <script>"), false);
});
