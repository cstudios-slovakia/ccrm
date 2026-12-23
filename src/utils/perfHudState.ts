/**
 * Pure helpers for the opt-in `?perf=1` Performance Diagnostics HUD.
 * Keeps route scrubbing (zero PII), URL/storage activation, and frame-rate math
 * isolated and unit-testable.
 */

export const PERF_HUD_STORAGE_KEY = "ccrm_perf_hud";

export function readPerfQueryFlag(search: string, hash: string): boolean | null {
  const fromQuery = (raw: string): boolean | null => {
    const qIdx = raw.indexOf("?");
    if (qIdx < 0) return null;
    const params = new URLSearchParams(raw.slice(qIdx + 1));
    const val = params.get("perf");
    if (val === "1" || val === "true") return true;
    if (val === "0" || val === "false") return false;
    return null;
  };
  return fromQuery(search) ?? fromQuery(hash);
}

export function resolvePerfHudEnabled(
  search: string,
  hash: string,
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null
): boolean {
  const flag = readPerfQueryFlag(search, hash);
  if (flag === true) {
    try {
      storage?.setItem(PERF_HUD_STORAGE_KEY, "1");
    } catch {
      /* private mode / quota */
    }
    return true;
  }
  if (flag === false) {
    try {
      storage?.removeItem(PERF_HUD_STORAGE_KEY);
    } catch {
      /* ignore */
    }
    return false;
  }
  try {
    return storage?.getItem(PERF_HUD_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

const KNOWN_STATIC_SEGMENTS = new Set([
  "dashboard",
  "leads",
  "clients",
  "projects",
  "tasks",
  "tickets",
  "financial",
  "invoices",
  "warehouse",
  "employees",
  "agency",
  "email",
  "meetings",
  "rooms",
  "files",
  "orders",
  "devices",
  "displays",
  "other",
  "screens",
  "settings",
  "modules",
  "time_tracking",
  "weekly_plan",
  "whatsapp",
  "newsletter",
  "automation",
  "social_media",
  "rag_ai",
  "sai",
  "overview",
  "ledger",
  "forecast",
  "kanban",
  "table",
  "board",
  "grid",
  "list",
  "calendar",
  "reports",
  "timesheet",
]);

/**
 * Scrubs record IDs and query strings from a hash route so exported diagnostics
 * never leak customer record identifiers or search queries.
 */
export function normalizeRouteForDiagnostics(rawHash: string): string {
  const withoutHash = rawHash.replace(/^#\/?/, "");
  const pathOnly = withoutHash.split("?")[0] || "dashboard";
  const parts = pathOnly
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return "dashboard";
  return parts
    .map((seg, idx) => {
      const lower = seg.toLowerCase();
      if (idx === 0) return lower.replace(/[^a-z0-9_-]/g, "");
      if (KNOWN_STATIC_SEGMENTS.has(lower)) return lower;
      return ":id";
    })
    .join("/");
}

/** Strips query strings and hostnames from LoAF script URLs so only bundle/source paths remain. */
export function sanitizeScriptUrl(url: string | null | undefined): string {
  if (!url) return "inline";
  try {
    const parsed = new URL(url, "http://local.invalid");
    return parsed.pathname.replace(/^\/+/, "") || "inline";
  } catch {
    return String(url).split("?")[0];
  }
}

export interface FrameStats {
  frames: number;
  avgFps: number;
  p1LowFps: number;
  p95FrameMs: number;
  maxFrameMs: number;
  framesOver20ms: number;
  framesOver50ms: number;
}

export function summarizeFrameDeltas(deltasMs: readonly number[]): FrameStats {
  const valid = deltasMs.filter((d) => Number.isFinite(d) && d > 0 && d < 10_000);
  if (valid.length === 0) {
    return {
      frames: 0,
      avgFps: 0,
      p1LowFps: 0,
      p95FrameMs: 0,
      maxFrameMs: 0,
      framesOver20ms: 0,
      framesOver50ms: 0,
    };
  }
  const sorted = [...valid].sort((a, b) => a - b);
  const totalMs = valid.reduce((sum, d) => sum + d, 0);
  const avgFrameMs = totalMs / valid.length;
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  const p99Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99));
  const p95FrameMs = sorted[p95Idx];
  const p99FrameMs = sorted[p99Idx];
  const maxFrameMs = sorted[sorted.length - 1];
  let framesOver20ms = 0;
  let framesOver50ms = 0;
  for (const d of valid) {
    if (d > 20) framesOver20ms++;
    if (d > 50) framesOver50ms++;
  }
  return {
    frames: valid.length,
    avgFps: Math.round((1000 / avgFrameMs) * 10) / 10,
    p1LowFps: Math.round((1000 / p99FrameMs) * 10) / 10,
    p95FrameMs: Math.round(p95FrameMs * 10) / 10,
    maxFrameMs: Math.round(maxFrameMs * 10) / 10,
    framesOver20ms,
    framesOver50ms,
  };
}
