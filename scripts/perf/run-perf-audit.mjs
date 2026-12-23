#!/usr/bin/env node
/**
 * High-volume Playwright + CDP Framerate & Bottleneck Profiler for Koperniq.
 *
 * Profiles all 8 core modules across 5 interactions + scaling slope + 4 A/B ablations
 * on a 1920x1080 @ 2x DPR (4K pixel buffer) + 4x CPU throttle laptop profile.
 *
 * Usage:
 *   npm run perf:audit
 *   node scripts/perf/run-perf-audit.mjs --tier=target --cpu-throttle=4 --views=leads,projects
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { buildHighVolumeDataset, buildRunningTimerEntry } from "./highVolumeSeed.mjs";
import { buildInitProbeScript, diffCdpMetrics, readCdpMetrics, summarizeFrameDeltas } from "./perfProbes.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const RESULTS_DIR = path.join(ROOT, "test-results");
const REPORT_MD = path.join(RESULTS_DIR, "perf-bottleneck-report.md");
const REPORT_JSON = path.join(RESULTS_DIR, "perf-bottleneck-report.json");

const argVal = (prefix, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
};

const PORT = Number(argVal("--port=", "5279"));
const BASE_URL = `http://localhost:${PORT}`;
const CPU_THROTTLE = Number(argVal("--cpu-throttle=", "4"));
const TIER_ARG = argVal("--tier=", "all");
const VIEWS_ARG = argVal("--views=", "");

const ALL_VIEWS = [
  { id: "leads", hash: "#leads", label: "Leads" },
  { id: "projects", hash: "#projects", label: "Projects" },
  { id: "tasks", hash: "#tasks", label: "Tasks" },
  { id: "clients", hash: "#clients", label: "Clients" },
  { id: "financial", hash: "#financial", label: "Financial" },
  { id: "tickets", hash: "#tickets", label: "Tickets" },
  { id: "warehouse", hash: "#warehouse", label: "Warehouse" },
  { id: "dashboard", hash: "#dashboard", label: "Dashboard" },
];

const SELECTED_VIEWS = VIEWS_ARG
  ? ALL_VIEWS.filter((v) => VIEWS_ARG.split(",").map((s) => s.trim()).includes(v.id))
  : ALL_VIEWS;

const DEFAULT_TT_SETTINGS = {
  hoursBasis: "workingDays",
  fixedHoursPerMonth: 168,
  hoursPerDay: 8,
  employerMultiplier: 1.352,
  holidayOverrides: {},
  requireProjectToStop: false,
  requireTask: false,
  billableByDefault: true,
  autoStopAt: "23:59",
  longEntryWarnHours: 10,
  idleReminderMinutes: 15,
  lockAfterDays: 14,
  weeklyApproval: false,
  rounding: { minutes: 0, mode: "nearest" },
  extension: { enabled: true, activityCaptureAllowed: true, unsortedRetentionDays: 30 },
  parallel: { enabled: true, maxParallel: 4, sameProject: "differentTasks" },
  presence: { enabled: true, promptAfterMinutes: 50, confirmWindowMinutes: 10, resumeWindowMinutes: 10, trimTo: "prompt" },
  ticketTimeVisibleToClients: false,
};

async function waitForServer(url, timeoutMs = 120_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* not ready */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for preview server at ${url}`);
}

async function startServer() {
  const proc = spawn(process.execPath, [path.join(ROOT, "scripts/qa/qa-server.mjs"), "--port", String(PORT)], {
    cwd: ROOT,
    env: { ...process.env, QA_BUILD_MODE: "production" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.on("data", (d) => process.stdout.write(String(d)));
  proc.stderr.on("data", (d) => process.stderr.write(String(d)));
  await waitForServer(BASE_URL);
  return proc;
}

async function installMocks(page, dataset, { timerRunning = true } = {}) {
  const syncBody = JSON.stringify(dataset.syncPayload);
  const runningEntry = timerRunning ? [buildRunningTimerEntry()] : [];

  await page.route("**/sync.php**", (route) => {
    const req = route.request();
    const url = req.url();
    if (req.method() === "GET") {
      if (url.includes("probe=1")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ installed: true, authenticated: true, dataVersion: 1 }),
        });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: syncBody });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, serverTime: new Date().toISOString(), dataVersion: 2 }),
    });
  });

  await page.route("**/api/time_entries.php**", (route) => {
    const url = new URL(route.request().url());
    const action = url.searchParams.get("action") || "";
    if (url.searchParams.get("running") === "1") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          running: runningEntry,
          paused: [],
          presence: timerRunning
            ? {
                enabled: true,
                anchorAt: runningEntry[0].startAt,
                promptAt: new Date(Date.now() + 38 * 60_000).toISOString(),
                deadlineAt: new Date(Date.now() + 48 * 60_000).toISOString(),
                phase: "tracking",
                autoPausedAt: null,
                resumeUntil: null,
              }
            : { enabled: true, anchorAt: null, promptAt: null, deadlineAt: null, phase: "idle", autoPausedAt: null, resumeUntil: null },
          serverNow: new Date().toISOString(),
        }),
      });
    }
    if (action === "settings") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          settings: DEFAULT_TT_SETTINGS,
          defaultCountry: "SK",
          me: { userId: "user-erik", employeeId: null, workCountry: "SK", startWhileRunning: "ask" },
          viewer: { userId: "user-erik", canEdit: true, canTeam: true, canCosts: true },
        }),
      });
    }
    if (url.searchParams.get("totals") === "1") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, todaySec: 7200, weekSec: 36000, monthSec: 120000 }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        entries: dataset.timeEntries.slice(0, 500),
        viewer: { userId: "user-erik", canEdit: true, canTeam: true, canCosts: true },
      }),
    });
  });

  await page.route("**/api/holidays.php**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ country: "SK", year: 2026, days: [] }) })
  );
  await page.route("**/api/license.php**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        license: { configured: true, status: "active", valid: true, keyMasked: "CCRM-****PERF", expiresAt: "2099-12-31", daysRemaining: 3650, maxUsers: 50, seatsUsed: 4, updatesAllowed: true },
      }),
    })
  );
  await page.route("**/api/notifications.php**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, items: [], unreadCount: 0, latestId: 0 }) })
  );
  await page.route("**/api/rooms.php**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, rooms: [], reservations: [], settings: { openMinute: 480, closeMinute: 1080 } }) })
  );
  await page.route("**/api/mail_broker.php**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, emails: [], total: 0, folders: { INBOX: 0, Sent: 0, Trash: 0 } }) })
  );
  await page.route("**/api/agency.php**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, workers: [], workplaces: [], placements: [], shifts: [], payments: [] }) })
  );
  await page.route("**/api/notes.php**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ notes: [] }) })
  );
  await page.route("**/api/devices.php**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, devices: [], screens: [], pairings: [], caps: { view: true, edit: true, delete: true } }) })
  );
  await page.route("https://api.open-meteo.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ current: { temperature_2m: 14, weather_code: 2, is_day: 1 } }) })
  );
  await page.route((u) => u.pathname.startsWith("/api/") && !["/api/time_entries.php", "/api/holidays.php", "/api/license.php", "/api/notifications.php", "/api/rooms.php", "/api/mail_broker.php", "/api/agency.php", "/api/notes.php", "/api/devices.php"].includes(u.pathname), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true }) })
  );

  await page.addInitScript((userJson) => {
    try {
      window.sessionStorage.setItem("crm_current_user_rbac", userJson);
      window.sessionStorage.setItem("crm_session_token", "perf-audit-token");
    } catch {}
  }, JSON.stringify(dataset.signedInUser));
}

async function waitQuiescent(page, timeoutMs = 15_000) {
  await page.waitForTimeout(350);
  await page.waitForFunction(() => !document.querySelector(".animate-spin"), { timeout: timeoutMs }).catch(() => {});
  await page.waitForTimeout(450);
}

async function runScrollSweep(page, durationMs = 2600) {
  await page.evaluate(async (ms) => {
    const findScrollTarget = () => {
      const cands = [document.querySelector("main.workspace"), ...document.querySelectorAll("main.workspace .overflow-y-auto, main.workspace .overflow-auto")].filter(Boolean);
      cands.sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight));
      return cands[0] || document.scrollingElement || document.documentElement;
    };
    const el = findScrollTarget();
    const maxScroll = Math.max(400, el.scrollHeight - el.clientHeight);
    const stepMs = 40;
    const steps = Math.max(10, Math.floor(ms / stepMs));
    for (let i = 0; i < steps; i++) {
      const half = steps / 2;
      const frac = i < half ? i / half : 1 - (i - half) / half;
      el.scrollTop = Math.round(maxScroll * frac * 0.65);
      await new Promise((r) => setTimeout(r, stepMs));
    }
    el.scrollTop = 0;
  }, durationMs);
}

async function profileView(browser, dataset, view, opts = {}) {
  const {
    cpuThrottle = CPU_THROTTLE,
    timerRunning = true,
    disableGpuEffects = false,
    disableWorkspaceObserver = false,
    fullInteractions = true,
  } = opts;

  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.addInitScript(buildInitProbeScript({ disableWorkspaceObserver }));
  await installMocks(page, dataset, { timerRunning });

  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  if (cpuThrottle > 1) {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle });
  }

  // Initial load straight onto target hash
  const mountStart = Date.now();
  await page.goto(`${BASE_URL}/${view.hash}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.waitForSelector("main.workspace", { timeout: 35_000 });
  await waitQuiescent(page, 20_000);
  if (disableGpuEffects) {
    await page.addStyleTag({
      content:
        "* { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; } .aurora-blob, .aurora-blob-layer { animation-play-state: paused !important; display: none !important; }",
    });
    await page.waitForTimeout(250);
  }
  const mountMs = Date.now() - mountStart;
  const mountCdp = await readCdpMetrics(cdp);
  const mountProbe = await page.evaluate(() => window.__CCRM_PERF__.snapshot());

  // 1) Idle 3.5s (measures 1Hz timer cascade & ambient GPU cost)
  await page.evaluate(() => window.__CCRM_PERF__.reset());
  const idleBefore = await readCdpMetrics(cdp);
  await page.waitForTimeout(3500);
  const idleProbe = await page.evaluate(() => window.__CCRM_PERF__.snapshot());
  const idleCdp = diffCdpMetrics(idleBefore, await readCdpMetrics(cdp));

  // 2) Sustained Scroll Sweep
  await page.evaluate(() => window.__CCRM_PERF__.reset());
  const scrollBefore = await readCdpMetrics(cdp);
  await runScrollSweep(page, 2600);
  const scrollProbe = await page.evaluate(() => window.__CCRM_PERF__.snapshot());
  const scrollCdp = diffCdpMetrics(scrollBefore, await readCdpMetrics(cdp));

  let typing = null;
  let syncPull = null;
  if (fullInteractions) {
    // 3) Search Typing (6 chars)
    const searchSel = 'main.workspace input[type="search"], main.workspace input[placeholder*="Search" i], main.workspace input[placeholder*="Hľad" i], main.workspace input[placeholder*="Vyhľad" i]';
    const hasSearch = await page.locator(searchSel).first().isVisible().catch(() => false);
    if (hasSearch) {
      await page.evaluate(() => window.__CCRM_PERF__.reset());
      const typeBefore = await readCdpMetrics(cdp);
      const input = page.locator(searchSel).first();
      await input.click({ timeout: 5000 }).catch(() => {});
      await page.keyboard.type("studio", { delay: 80 });
      await page.waitForTimeout(500);
      const typeProbe = await page.evaluate(() => window.__CCRM_PERF__.snapshot());
      const typeCdp = diffCdpMetrics(typeBefore, await readCdpMetrics(cdp));
      await input.fill("").catch(() => {});
      await page.waitForTimeout(300);
      typing = { frames: summarizeFrameDeltas(typeProbe.deltas), probe: typeProbe, cdp: typeCdp };
    }

    // 4) Forced Full /sync.php Pull during scroll
    await page.evaluate(() => window.__CCRM_PERF__.reset());
    const syncBefore = await readCdpMetrics(cdp);
    await page.evaluate(() => window.dispatchEvent(new Event("ccrm:reload-data")));
    await runScrollSweep(page, 1800);
    const syncProbe = await page.evaluate(() => window.__CCRM_PERF__.snapshot());
    const syncCdp = diffCdpMetrics(syncBefore, await readCdpMetrics(cdp));
    syncPull = { frames: summarizeFrameDeltas(syncProbe.deltas), probe: syncProbe, cdp: syncCdp };
  }

  await context.close();

  return {
    view: view.id,
    label: view.label,
    tier: dataset.tier,
    opts: { cpuThrottle, timerRunning, disableGpuEffects, disableWorkspaceObserver },
    mountMs,
    mountDomNodes: mountCdp.nodes,
    mountListeners: mountCdp.listeners,
    mountHeapMb: mountCdp.heapMb,
    mountLoafs: mountProbe.worstLoafs.slice(0, 3),
    idle: {
      frames: summarizeFrameDeltas(idleProbe.deltas),
      commitsPerSec: idleProbe.commitsPerSec,
      fibersMutated: idleProbe.fibersMutated,
      topComponents: idleProbe.topComponents,
      totalBlockingMs: idleProbe.totalBlockingMs,
      cdp: idleCdp,
    },
    scroll: {
      frames: summarizeFrameDeltas(scrollProbe.deltas),
      commits: scrollProbe.commits,
      loafCount: scrollProbe.loafCount,
      totalBlockingMs: scrollProbe.totalBlockingMs,
      totalStyleLayoutMs: scrollProbe.totalStyleLayoutMs,
      worstLoafs: scrollProbe.worstLoafs.slice(0, 3),
      cdp: scrollCdp,
    },
    typing: typing
      ? {
          frames: typing.frames,
          commits: typing.probe.commits,
          totalBlockingMs: typing.probe.totalBlockingMs,
          totalStyleLayoutMs: typing.probe.totalStyleLayoutMs,
          worstLoafs: typing.probe.worstLoafs.slice(0, 3),
          cdp: typing.cdp,
        }
      : null,
    syncPull: syncPull
      ? {
          frames: syncPull.frames,
          commits: syncPull.probe.commits,
          totalBlockingMs: syncPull.probe.totalBlockingMs,
          worstLoafs: syncPull.probe.worstLoafs.slice(0, 3),
          cdp: syncPull.cdp,
        }
      : null,
    errors,
  };
}

async function verifyPerfHud(browser, dataset) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await installMocks(page, dataset, { timerRunning: true });
  await page.goto(`${BASE_URL}/?perf=1#leads`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="perf-diagnostics-hud"]', { timeout: 20_000 });
  await page.waitForTimeout(1300);
  const hudText = await page.locator('[data-testid="perf-diagnostics-hud"]').innerText();
  await page.click('[data-testid="perf-hud-gpu-toggle"]');
  const styleActive = await page.evaluate(() => !!document.getElementById("ccrm-perf-gpu-ablation"));
  await page.click('[data-testid="perf-diagnostics-hud"] button[title="Close Perf HUD"]');
  const hudGone = (await page.locator('[data-testid="perf-diagnostics-hud"]').count()) === 0;
  await context.close();
  return { appeared: true, styleActive, hudGone, sampleText: hudText.replace(/\n+/g, " | ").slice(0, 140) };
}

function fmtLoafScripts(loafs) {
  const hits = new Map();
  for (const l of loafs ?? []) {
    for (const s of l.scripts ?? []) {
      const key = `${s.source}:${s.fn}`;
      hits.set(key, (hits.get(key) || 0) + s.durationMs);
    }
  }
  return [...hits.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `\`${k}\` (${Math.round(v)}ms)`)
    .join(", ");
}

function renderMarkdown(report) {
  const lines = [];
  lines.push("# High-Data Framerate & Bottleneck Report");
  lines.push("");
  lines.push(`- **Generated:** ${report.generatedAt}`);
  lines.push(`- **Profile:** \`1920×1080 @ 2x DPR\` (3840×2160 buffer), CDP \`${CPU_THROTTLE}×\` CPU throttle, active 1 Hz timer ON`);
  lines.push(`- **Target tier counts:** ${JSON.stringify(report.targetCounts)}`);
  lines.push(`- **?perf=1 HUD check:** ${JSON.stringify(report.hudCheck)}`);
  lines.push("");

  lines.push("## 1. Target Tier (~2,000 rows) — Ranked Worst-First by Scroll P95 Frame Time");
  lines.push("");
  lines.push("| Rank | View | Mount (ms) | DOM Nodes | Idle FPS | Idle Commits/s | Scroll FPS | Scroll 1% Low | Scroll P95 (ms) | Max (ms) | >50ms | Layout/Style (ms) | Script (ms) | Sync Max (ms) |");
  lines.push("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  const ranked = [...report.targetResults].sort((a, b) => b.scroll.frames.p95FrameMs - a.scroll.frames.p95FrameMs);
  ranked.forEach((r, idx) => {
    lines.push(
      `| ${idx + 1} | **${r.label}** | ${r.mountMs} | ${r.mountDomNodes.toLocaleString()} | ${r.idle.frames.avgFps} | ${r.idle.commitsPerSec} | ${r.scroll.frames.avgFps} | ${r.scroll.frames.p1LowFps} | **${r.scroll.frames.p95FrameMs}** | ${r.scroll.frames.maxFrameMs} | ${r.scroll.frames.framesOver50ms} | ${r.scroll.cdp.layoutMs}/${r.scroll.cdp.recalcStyleMs} | ${r.scroll.cdp.scriptMs} | ${r.syncPull?.frames.maxFrameMs ?? "—"} |`
    );
  });
  lines.push("");

  lines.push("## 2. Typing Latency (6 chars) & Top Script / Component Attribution");
  lines.push("");
  lines.push("| View | Typing FPS | Typing P95 (ms) | Typing Max (ms) | Top Idle Components | Top Scroll LoAF Scripts |");
  lines.push("|---|---:|---:|---:|---|---|");
  for (const r of ranked) {
    const comps = r.idle.topComponents.slice(0, 4).map((c) => `\`${c.name}\`(${c.count})`).join(", ") || "—";
    const scripts = fmtLoafScripts(r.scroll.worstLoafs) || fmtLoafScripts(r.typing?.worstLoafs) || "—";
    lines.push(
      `| **${r.label}** | ${r.typing ? r.typing.frames.avgFps : "n/a"} | ${r.typing ? r.typing.frames.p95FrameMs : "n/a"} | ${r.typing ? r.typing.frames.maxFrameMs : "n/a"} | ${comps} | ${scripts} |`
    );
  }
  lines.push("");

  if (report.scaling.length > 0) {
    lines.push("## 3. Scaling Slope (500 → 2,000 → 5,000 rows)");
    lines.push("");
    lines.push("| View | Tier | DOM Nodes | Mount (ms) | Scroll FPS | Scroll P95 (ms) | Scroll Max (ms) | Layout (ms) | Script (ms) |");
    lines.push("|---|---|---:|---:|---:|---:|---:|---:|---:|");
    for (const s of report.scaling) {
      lines.push(
        `| **${s.label}** | \`${s.tier}\` | ${s.mountDomNodes.toLocaleString()} | ${s.mountMs} | ${s.scroll.frames.avgFps} | ${s.scroll.frames.p95FrameMs} | ${s.scroll.frames.maxFrameMs} | ${s.scroll.cdp.layoutMs} | ${s.scroll.cdp.scriptMs} |`
      );
    }
    lines.push("");
  }

  if (report.ablations.length > 0) {
    lines.push("## 4. A/B Ablation Proof (Top 3 Worst Views @ Target Tier)");
    lines.push("");
    lines.push("| View | Variant | Idle Commits/s | Scroll FPS | Scroll 1% Low | Scroll P95 (ms) | Scroll Max (ms) | Layout/Style (ms) | Script (ms) |");
    lines.push("|---|---|---:|---:|---:|---:|---:|---:|---:|");
    for (const a of report.ablations) {
      lines.push(
        `| **${a.label}** | \`${a.variant}\` | ${a.idle.commitsPerSec} | ${a.scroll.frames.avgFps} | ${a.scroll.frames.p1LowFps} | ${a.scroll.frames.p95FrameMs} | ${a.scroll.frames.maxFrameMs} | ${a.scroll.cdp.layoutMs}/${a.scroll.cdp.recalcStyleMs} | ${a.scroll.cdp.scriptMs} |`
      );
    }
    lines.push("");
  }

  const anyErrors = [...report.targetResults, ...report.scaling, ...report.ablations].filter((r) => r.errors?.length);
  if (anyErrors.length > 0) {
    lines.push("## Page Errors Observed");
    for (const e of anyErrors) {
      lines.push(`- **${e.view} (${e.tier})**: ${e.errors.slice(0, 2).join(" | ")}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function findChromiumExecutable() {
  const defaultPath = chromium.executablePath();
  if (defaultPath && fs.existsSync(defaultPath)) return undefined;
  const cacheDir = path.join(process.env.HOME || "", "Library/Caches/ms-playwright");
  if (fs.existsSync(cacheDir)) {
    const dirs = fs.readdirSync(cacheDir).filter((d) => d.startsWith("chromium_headless_shell-")).sort().reverse();
    for (const d of dirs) {
      const cand = path.join(cacheDir, d, "chrome-headless-shell-mac-arm64/chrome-headless-shell");
      if (fs.existsSync(cand)) return cand;
      const candX64 = path.join(cacheDir, d, "chrome-headless-shell-mac-x64/chrome-headless-shell");
      if (fs.existsSync(candX64)) return candX64;
    }
  }
  const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (fs.existsSync(macChrome)) return macChrome;
  return undefined;
}

async function main() {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  let serverProc = null;
  let browser = null;
  try {
    console.log(`[perf] starting production preview server on port ${PORT}...`);
    serverProc = await startServer();

    const executablePath = findChromiumExecutable();
    if (executablePath) console.log(`[perf] using existing browser: ${executablePath}`);
    browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
      args: ["--disable-dev-shm-usage", "--enable-precise-memory-info"],
    });

    const targetDataset = buildHighVolumeDataset("target");
    console.log(`[perf] verifying ?perf=1 HUD...`);
    const hudCheck = await verifyPerfHud(browser, targetDataset);
    console.log(`[perf] HUD check:`, hudCheck);

    const targetResults = [];
    for (const view of SELECTED_VIEWS) {
      console.log(`[perf] target ${view.id}...`);
      const res = await profileView(browser, targetDataset, view, {
        cpuThrottle: CPU_THROTTLE,
        timerRunning: true,
        fullInteractions: true,
      });
      targetResults.push(res);
      console.log(
        `  -> nodes=${res.mountDomNodes} mount=${res.mountMs}ms idleFPS=${res.idle.frames.avgFps} commits/s=${res.idle.commitsPerSec} scrollFPS=${res.scroll.frames.avgFps} p95=${res.scroll.frames.p95FrameMs}ms max=${res.scroll.frames.maxFrameMs}ms`
      );
    }

    const scaling = [];
    const ablations = [];
    const flushReport = () => {
      const report = {
        generatedAt: new Date().toISOString(),
        targetCounts: targetDataset.counts,
        hudCheck,
        targetResults,
        scaling,
        ablations,
      };
      fs.writeFileSync(REPORT_JSON, JSON.stringify(report, null, 2));
      fs.writeFileSync(REPORT_MD, renderMarkdown(report));
    };
    flushReport();

    if (TIER_ARG === "all") {
      const controlDataset = buildHighVolumeDataset("control");
      const headroomDataset = buildHighVolumeDataset("headroom");
      const scaleViews = ALL_VIEWS.filter((v) => ["leads", "projects", "tasks", "tickets"].includes(v.id));
      for (const view of scaleViews) {
        console.log(`[perf] scaling control ${view.id}...`);
        const cRes = await profileView(browser, controlDataset, view, { fullInteractions: false });
        scaling.push(cRes);
        console.log(`  -> control nodes=${cRes.mountDomNodes} mount=${cRes.mountMs}ms scrollFPS=${cRes.scroll.frames.avgFps} p95=${cRes.scroll.frames.p95FrameMs}ms`);
        const tHit = targetResults.find((r) => r.view === view.id);
        if (tHit) scaling.push(tHit);
        if (tHit && tHit.scroll.frames.avgFps < 10) {
          console.log(`  -> skipping headroom ${view.id} (target already ${tHit.scroll.frames.avgFps} FPS)`);
        } else {
          console.log(`[perf] scaling headroom ${view.id}...`);
          const hRes = await profileView(browser, headroomDataset, view, { fullInteractions: false });
          scaling.push(hRes);
          console.log(`  -> headroom nodes=${hRes.mountDomNodes} mount=${hRes.mountMs}ms scrollFPS=${hRes.scroll.frames.avgFps} p95=${hRes.scroll.frames.p95FrameMs}ms`);
        }
        flushReport();
      }

      const worst3 = [...targetResults]
        .sort((a, b) => b.scroll.frames.p95FrameMs - a.scroll.frames.p95FrameMs)
        .slice(0, 3)
        .map((r) => ALL_VIEWS.find((v) => v.id === r.view))
        .filter(Boolean);

      for (const view of worst3) {
        const base = targetResults.find((r) => r.view === view.id);
        if (base) ablations.push({ variant: "baseline", ...base });
        const variants = [
          { variant: "no-gpu-blur-aurora", disableGpuEffects: true },
          { variant: "timer-stopped", timerRunning: false },
          { variant: "no-table-observer", disableWorkspaceObserver: true },
          { variant: "cpu-1x-unthrottled", cpuThrottle: 1 },
        ];
        for (const v of variants) {
          console.log(`[perf] ablation ${view.id} / ${v.variant}...`);
          const res = await profileView(browser, targetDataset, view, { ...v, fullInteractions: false });
          ablations.push({ variant: v.variant, ...res });
          console.log(`  -> ${v.variant}: idleFPS=${res.idle.frames.avgFps} commits/s=${res.idle.commitsPerSec} scrollFPS=${res.scroll.frames.avgFps} p95=${res.scroll.frames.p95FrameMs}ms max=${res.scroll.frames.maxFrameMs}ms`);
        }
        flushReport();
      }
    }

    flushReport();
    console.log(`[perf] wrote ${REPORT_MD}`);
  } finally {
    await browser?.close().catch(() => {});
    serverProc?.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error("[perf] failed:", err);
  process.exit(1);
});
