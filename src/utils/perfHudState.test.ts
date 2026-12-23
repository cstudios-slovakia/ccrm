import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeRouteForDiagnostics,
  PERF_HUD_STORAGE_KEY,
  readPerfQueryFlag,
  resolvePerfHudEnabled,
  sanitizeScriptUrl,
  summarizeFrameDeltas,
} from "./perfHudState.ts";

test("readPerfQueryFlag parses search and hash query flags", () => {
  assert.equal(readPerfQueryFlag("?perf=1", "#leads"), true);
  assert.equal(readPerfQueryFlag("", "#leads?perf=1"), true);
  assert.equal(readPerfQueryFlag("?perf=0", "#leads"), false);
  assert.equal(readPerfQueryFlag("", "#projects/proj-123"), null);
});

test("resolvePerfHudEnabled persists activation and clears on perf=0", () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  assert.equal(resolvePerfHudEnabled("", "#leads", mockStorage), false);
  assert.equal(resolvePerfHudEnabled("?perf=1", "#leads", mockStorage), true);
  assert.equal(store.get(PERF_HUD_STORAGE_KEY), "1");
  assert.equal(resolvePerfHudEnabled("", "#projects", mockStorage), true);
  assert.equal(resolvePerfHudEnabled("?perf=0", "#projects", mockStorage), false);
  assert.equal(store.has(PERF_HUD_STORAGE_KEY), false);
});

test("normalizeRouteForDiagnostics scrubs PII record IDs and query strings", () => {
  assert.equal(normalizeRouteForDiagnostics("#leads/lead-abc-123?search=JanNovak"), "leads/:id");
  assert.equal(normalizeRouteForDiagnostics("#devices/screens/scr-987"), "devices/screens/:id");
  assert.equal(normalizeRouteForDiagnostics("#financial/ledger"), "financial/ledger");
  assert.equal(normalizeRouteForDiagnostics(""), "dashboard");
});

test("sanitizeScriptUrl strips origin and query tokens", () => {
  assert.equal(sanitizeScriptUrl("https://crm.cstudios.sk/assets/LeadsDatagrid-abc.js?token=secret"), "assets/LeadsDatagrid-abc.js");
  assert.equal(sanitizeScriptUrl(null), "inline");
});

test("summarizeFrameDeltas computes FPS, 1% low, and jank counters", () => {
  const deltas = [...Array(95).fill(16.67), 25, 30, 45, 80, 120];
  const stats = summarizeFrameDeltas(deltas);
  assert.equal(stats.frames, 100);
  assert.equal(stats.framesOver20ms, 5);
  assert.equal(stats.framesOver50ms, 2);
  assert.equal(stats.maxFrameMs, 120);
  assert.ok(stats.avgFps > 45 && stats.avgFps < 60);
  assert.ok(stats.p1LowFps < 15);
});
