/**
 * Pure TRMNL dashboard layout model & sector grid math (no React/DOM imports).
 * Shared between the interactive Screen Editor and the 1:1 HTML renderer.
 */

export type TrmnlBarPosition = "top" | "bottom" | "disabled";

export type TrmnlWidgetType = "meeting_room_occupancy" | "text" | "project_deadlines";

export interface TrmnlRoomWidgetSettings {
  roomId: string;
  showRoomName: boolean;
}

export interface TrmnlTextWidgetSettings {
  title: string;
  body: string;
  size: "sm" | "md" | "lg";
  align: "left" | "center" | "right";
  invert: boolean;
}

export type TrmnlDeadlineMode = "projects" | "custom";
export type TrmnlDeadlineSelection = "all" | "filtered" | "selected";

export interface TrmnlDeadlineWidgetSettings {
  title: string;
  mode: TrmnlDeadlineMode;
  customLabel: string;
  customDate: string; // YYYY-MM-DD
  selection: TrmnlDeadlineSelection;
  projectIds: string[];
  projectTypeIds: string[];
  divisions: string[];
  statuses: string[];
  employeeIds: string[];
  managerIds: string[];
  includeOverdue: boolean;
  showClient: boolean;
}

export type TrmnlWidgetSettings =
  | TrmnlRoomWidgetSettings
  | TrmnlTextWidgetSettings
  | TrmnlDeadlineWidgetSettings;

export interface TrmnlProjectDeadlineSnapshot {
  id: string;
  name: string;
  clientName: string;
  projectTypeId: string;
  projectTypeName: string;
  division: string;
  status: string;
  statusGroup: string;
  completionDeadline: string; // YYYY-MM-DD
  startDate: string; // YYYY-MM-DD or ""
  warningDays: number;
  managerIds: string[];
  employeeIds: string[];
}

export interface TrmnlProjectsDeadlinesData {
  today: string; // YYYY-MM-DD
  projects: TrmnlProjectDeadlineSnapshot[];
  projectTypes: Array<{ id: string; name: string }>;
  statuses: Array<{ key: string; label: string; group: string }>;
  divisions: string[];
  users: Array<{ id: string; name: string }>;
}

export type TrmnlDeadlineTone = "overdue" | "today" | "soon" | "ok";

export interface TrmnlResolvedDeadline {
  id: string;
  title: string;
  clientName: string;
  projectTypeName: string;
  deadline: string; // YYYY-MM-DD
  startDate: string; // YYYY-MM-DD or ""
  daysLeft: number;
  tone: TrmnlDeadlineTone;
}

export interface TrmnlWidget {
  id: string;
  type: TrmnlWidgetType;
  row: number;
  col: number;
  colSpan: 1 | 2 | 3;
  rowSpan: 1 | 2;
  settings: TrmnlWidgetSettings;
}

export interface TrmnlScheduleRule {
  id: string;
  label: string;
  /** ISO weekdays: 1 = Monday .. 7 = Sunday */
  days: number[];
  /** Minute of day 0..1439 */
  fromMinute: number;
  /** Minute of day 1..1440 (can be < fromMinute for overnight rules) */
  toMinute: number;
  refreshSeconds: number;
  /** Optional alternate screen ID (same modelKey); null/empty = keep this screen */
  screenId: string | null;
}

export interface TrmnlRefreshSchedule {
  defaultRefreshSeconds: number;
  rules: TrmnlScheduleRule[];
}

export interface TrmnlDashboardConfig {
  version: 1;
  bar: {
    position: TrmnlBarPosition;
  };
  widgets: TrmnlWidget[];
  schedule?: TrmnlRefreshSchedule;
}

export interface DeviceScreen {
  id: string;
  name: string;
  modelKey: string;
  manufacturer: string;
  modelName: string;
  deviceType: string;
  layout: TrmnlDashboardConfig | null;
  assignedDeviceCount: number;
  createdById: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TrmnlGridSpec {
  width: number;
  height: number;
  cols: 3;
  rows: 1 | 2;
  barHeight: number;
  monochrome4: boolean;
  label: string;
}

export function getTrmnlGridSpec(modelKey: string | null | undefined): TrmnlGridSpec {
  if (modelKey === "trmnl_x") {
    return {
      width: 1872,
      height: 1404,
      cols: 3,
      rows: 2,
      barHeight: 62,
      monochrome4: false,
      label: "1872 × 1404 · 16-level ePaper",
    };
  }
  return {
    width: 800,
    height: 480,
    cols: 3,
    rows: 1,
    barHeight: 38,
    monochrome4: true,
    label: "800 × 480 · 4-shade monochrome",
  };
}

export function createEmptyTrmnlConfig(): TrmnlDashboardConfig {
  return {
    version: 1,
    bar: { position: "top" },
    widgets: [],
    schedule: {
      defaultRefreshSeconds: 900,
      rules: [],
    },
  };
}

export function clampRefreshSeconds(val: unknown, fallback = 900): number {
  const n = typeof val === "number" ? Math.round(val) : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(60, Math.min(86400, n));
}

export function ruleMatchesAt(rule: TrmnlScheduleRule, isoDay: number, minute: number): boolean {
  if (!rule.days.length) return false;
  const from = Math.max(0, Math.min(1439, rule.fromMinute));
  const to = Math.max(0, Math.min(1440, rule.toMinute));
  if (from === to || (from === 0 && to === 1440)) {
    return rule.days.includes(isoDay);
  }
  if (from < to) {
    return rule.days.includes(isoDay) && minute >= from && minute < to;
  }
  if (minute >= from && rule.days.includes(isoDay)) return true;
  const yesterday = isoDay === 1 ? 7 : isoDay - 1;
  return minute < to && rule.days.includes(yesterday);
}

/**
 * Pure TypeScript mirror of ccrm_trmnl_resolve_schedule() for schedule testing & UI preview.
 */
export function evaluateTrmnlSchedule(
  schedule: TrmnlRefreshSchedule | undefined,
  nowMs: number
): { refreshSeconds: number; screenId: string | null; matchedRuleId: string | null } {
  const defaultRefresh = clampRefreshSeconds(schedule?.defaultRefreshSeconds, 900);
  const rules = schedule?.rules ?? [];
  const d = new Date(nowMs);
  const isoDay = d.getDay() === 0 ? 7 : d.getDay();
  const minute = d.getHours() * 60 + d.getMinutes();

  let refreshSeconds = defaultRefresh;
  let screenId: string | null = null;
  let matchedRuleId: string | null = null;

  for (const rule of rules) {
    if (!ruleMatchesAt(rule, isoDay, minute)) continue;
    refreshSeconds = clampRefreshSeconds(rule.refreshSeconds, defaultRefresh);
    screenId = rule.screenId || null;
    matchedRuleId = rule.id;
    break;
  }

  // Clamp to the next rule boundary so the device wakes up right when a rule begins/ends.
  if (rules.length > 0) {
    const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
    let bestDiffSec: number | null = null;
    for (let offset = 0; offset <= 1; offset++) {
      const base = dayStart + offset * 86400000;
      const bd = new Date(base);
      const bIso = bd.getDay() === 0 ? 7 : bd.getDay();
      for (const rule of rules) {
        if (!rule.days.includes(bIso)) continue;
        for (const m of [rule.fromMinute, rule.toMinute]) {
          const ts = base + m * 60000;
          const diffSec = Math.floor((ts - nowMs) / 1000);
          if (diffSec > 60 && (bestDiffSec === null || diffSec < bestDiffSec)) {
            bestDiffSec = diffSec;
          }
        }
      }
    }
    if (bestDiffSec !== null && bestDiffSec < refreshSeconds) {
      refreshSeconds = Math.max(60, bestDiffSec);
    }
  }

  return { refreshSeconds, screenId, matchedRuleId };
}

export function parseYmdDay(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const utc = Date.UTC(y, mo - 1, d);
  const dt = new Date(utc);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return Math.floor(utc / 86400000);
}

export function localYmd(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function resolveTrmnlDeadlines(
  settings: TrmnlDeadlineWidgetSettings,
  data: TrmnlProjectsDeadlinesData | null | undefined,
  nowMs?: number
): TrmnlResolvedDeadline[] {
  const todayStr = nowMs !== undefined ? localYmd(nowMs) : data?.today || localYmd(Date.now());
  const todayDay = parseYmdDay(todayStr);
  if (todayDay === null) return [];

  if (settings.mode === "custom") {
    const targetDay = parseYmdDay(settings.customDate);
    if (targetDay === null) return [];
    const daysLeft = targetDay - todayDay;
    const tone: TrmnlDeadlineTone =
      daysLeft < 0 ? "overdue" : daysLeft === 0 ? "today" : daysLeft <= 7 ? "soon" : "ok";
    return [
      {
        id: "custom",
        title: settings.customLabel.trim() || settings.title.trim() || "Deadline",
        clientName: "",
        projectTypeName: "",
        deadline: settings.customDate.slice(0, 10),
        startDate: "",
        daysLeft,
        tone,
      },
    ];
  }

  const projects = data?.projects ?? [];
  const out: TrmnlResolvedDeadline[] = [];

  for (const p of projects) {
    if (settings.selection === "selected") {
      if (!settings.projectIds.includes(p.id)) continue;
    } else {
      const closed = p.statusGroup === "completed" || p.statusGroup === "cancelled";
      if ((settings.selection === "all" || settings.statuses.length === 0) && closed) continue;

      if (settings.selection === "filtered") {
        if (settings.projectTypeIds.length > 0 && !settings.projectTypeIds.includes(p.projectTypeId)) continue;
        if (settings.divisions.length > 0 && !settings.divisions.includes(p.division)) continue;
        if (settings.statuses.length > 0 && !settings.statuses.includes(p.status)) continue;
        if (
          settings.managerIds.length > 0 &&
          !p.managerIds.some((id) => settings.managerIds.includes(id))
        ) {
          continue;
        }
        if (
          settings.employeeIds.length > 0 &&
          !p.employeeIds.some((id) => settings.employeeIds.includes(id))
        ) {
          continue;
        }
      }
    }

    const targetDay = parseYmdDay(p.completionDeadline);
    if (targetDay === null) continue;
    const daysLeft = targetDay - todayDay;
    if (!settings.includeOverdue && daysLeft < 0) continue;

    const tone: TrmnlDeadlineTone =
      daysLeft < 0
        ? "overdue"
        : daysLeft === 0
          ? "today"
          : p.warningDays > 0 && daysLeft <= p.warningDays
            ? "soon"
            : "ok";

    out.push({
      id: p.id,
      title: p.name,
      clientName: p.clientName,
      projectTypeName: p.projectTypeName,
      deadline: p.completionDeadline.slice(0, 10),
      startDate: p.startDate ? p.startDate.slice(0, 10) : "",
      daysLeft,
      tone,
    });
  }

  out.sort((a, b) => a.daysLeft - b.daysLeft || a.title.localeCompare(b.title));
  return out;
}

export function createDefaultWidget(
  type: TrmnlWidgetType,
  row: number,
  col: number,
  defaultRoomId = "",
  id = `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
): TrmnlWidget {
  if (type === "meeting_room_occupancy") {
    return {
      id,
      type,
      row,
      col,
      colSpan: 1,
      rowSpan: 1,
      settings: {
        roomId: defaultRoomId,
        showRoomName: true,
      },
    };
  }
  if (type === "project_deadlines") {
    return {
      id,
      type,
      row,
      col,
      colSpan: 1,
      rowSpan: 1,
      settings: {
        title: "",
        mode: "projects",
        customLabel: "",
        customDate: "",
        selection: "all",
        projectIds: [],
        projectTypeIds: [],
        divisions: [],
        statuses: [],
        employeeIds: [],
        managerIds: [],
        includeOverdue: true,
        showClient: true,
      },
    };
  }
  return {
    id,
    type: "text",
    row,
    col,
    colSpan: 1,
    rowSpan: 1,
    settings: {
      title: "",
      body: "",
      size: "md",
      align: "left",
      invert: false,
    },
  };
}

export function widgetsOverlap(a: Pick<TrmnlWidget, "row" | "col" | "colSpan" | "rowSpan">, b: Pick<TrmnlWidget, "row" | "col" | "colSpan" | "rowSpan">): boolean {
  const aColEnd = a.col + a.colSpan;
  const bColEnd = b.col + b.colSpan;
  const aRowEnd = a.row + a.rowSpan;
  const bRowEnd = b.row + b.rowSpan;
  return a.col < bColEnd && aColEnd > b.col && a.row < bRowEnd && aRowEnd > b.row;
}

export function canPlaceWidget(
  widgets: readonly TrmnlWidget[],
  candidate: Pick<TrmnlWidget, "row" | "col" | "colSpan" | "rowSpan">,
  spec: Pick<TrmnlGridSpec, "cols" | "rows">,
  ignoreId?: string
): boolean {
  if (candidate.row < 0 || candidate.col < 0) return false;
  if (candidate.colSpan < 1 || candidate.rowSpan < 1) return false;
  if (candidate.col + candidate.colSpan > spec.cols) return false;
  if (candidate.row + candidate.rowSpan > spec.rows) return false;
  for (const w of widgets) {
    if (ignoreId && w.id === ignoreId) continue;
    if (widgetsOverlap(w, candidate)) return false;
  }
  return true;
}

export function findFirstOpenSlot(
  widgets: readonly TrmnlWidget[],
  spec: Pick<TrmnlGridSpec, "cols" | "rows">,
  colSpan: 1 | 2 | 3 = 1,
  rowSpan: 1 | 2 = 1
): { row: number; col: number } | null {
  for (let r = 0; r < spec.rows; r++) {
    for (let c = 0; c < spec.cols; c++) {
      if (canPlaceWidget(widgets, { row: r, col: c, colSpan, rowSpan }, spec)) {
        return { row: r, col: c };
      }
    }
  }
  return null;
}

export function widgetAtCell(widgets: readonly TrmnlWidget[], row: number, col: number): TrmnlWidget | null {
  for (const w of widgets) {
    if (row >= w.row && row < w.row + w.rowSpan && col >= w.col && col < w.col + w.colSpan) {
      return w;
    }
  }
  return null;
}

/**
 * Move a widget to `(targetRow, targetCol)`, clamping near edges when possible or
 * swapping places with an identically sized widget occupying the target cell.
 */
export function moveWidgetToCell(
  widgets: readonly TrmnlWidget[],
  widgetId: string,
  targetRow: number,
  targetCol: number,
  spec: Pick<TrmnlGridSpec, "cols" | "rows">
): TrmnlWidget[] | null {
  const moving = widgets.find((w) => w.id === widgetId);
  if (!moving) return null;

  const clampedRow = Math.max(0, Math.min(targetRow, spec.rows - moving.rowSpan));
  const clampedCol = Math.max(0, Math.min(targetCol, spec.cols - moving.colSpan));
  if (clampedRow === moving.row && clampedCol === moving.col) return null;

  const direct = { row: clampedRow, col: clampedCol, colSpan: moving.colSpan, rowSpan: moving.rowSpan };
  if (canPlaceWidget(widgets, direct, spec, moving.id)) {
    return widgets.map((w) => (w.id === moving.id ? { ...w, row: clampedRow, col: clampedCol } : w));
  }

  // Allow swapping with a single target widget of matching footprint.
  const target = widgetAtCell(widgets, targetRow, targetCol);
  if (
    target &&
    target.id !== moving.id &&
    target.colSpan === moving.colSpan &&
    target.rowSpan === moving.rowSpan
  ) {
    return widgets.map((w) => {
      if (w.id === moving.id) return { ...w, row: target.row, col: target.col };
      if (w.id === target.id) return { ...w, row: moving.row, col: moving.col };
      return w;
    });
  }

  return null;
}

/**
 * Change a widget's span, shifting left/up if needed when expanding from a rightmost/bottom cell.
 */
export function resizeWidget(
  widgets: readonly TrmnlWidget[],
  widgetId: string,
  nextColSpan: 1 | 2 | 3,
  nextRowSpan: 1 | 2,
  spec: Pick<TrmnlGridSpec, "cols" | "rows">
): TrmnlWidget[] | null {
  const current = widgets.find((w) => w.id === widgetId);
  if (!current) return null;
  const colSpan = Math.min(nextColSpan, spec.cols) as 1 | 2 | 3;
  const rowSpan = Math.min(nextRowSpan, spec.rows) as 1 | 2;
  const col = Math.max(0, Math.min(current.col, spec.cols - colSpan));
  const row = Math.max(0, Math.min(current.row, spec.rows - rowSpan));
  const candidate = { row, col, colSpan, rowSpan };
  if (!canPlaceWidget(widgets, candidate, spec, current.id)) return null;
  return widgets.map((w) => (w.id === current.id ? { ...w, row, col, colSpan, rowSpan } : w));
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === "number" ? Math.trunc(val) : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function cleanStringList(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of val) {
    if (typeof item !== "string") continue;
    const t = item.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

export function normalizeTrmnlConfig(raw: unknown, modelKey: string | null | undefined): TrmnlDashboardConfig {
  const spec = getTrmnlGridSpec(modelKey);
  if (!raw || typeof raw !== "object") return createEmptyTrmnlConfig();

  const obj = raw as Record<string, unknown>;
  const rawBar = (obj.bar && typeof obj.bar === "object" ? obj.bar : {}) as Record<string, unknown>;
  const pos: TrmnlBarPosition =
    rawBar.position === "bottom" || rawBar.position === "disabled" ? rawBar.position : "top";

  const rawWidgets = Array.isArray(obj.widgets) ? obj.widgets : [];
  const accepted: TrmnlWidget[] = [];

  for (let i = 0; i < rawWidgets.length; i++) {
    const item = rawWidgets[i];
    if (!item || typeof item !== "object") continue;
    const w = item as Record<string, unknown>;
    const type: TrmnlWidgetType | null =
      w.type === "meeting_room_occupancy" || w.type === "text" || w.type === "project_deadlines"
        ? w.type
        : null;
    if (!type) continue;

    const colSpan = clampInt(w.colSpan, 1, spec.cols, 1) as 1 | 2 | 3;
    const rowSpan = clampInt(w.rowSpan, 1, spec.rows, 1) as 1 | 2;
    const row = clampInt(w.row, 0, spec.rows - rowSpan, 0);
    const col = clampInt(w.col, 0, spec.cols - colSpan, 0);
    if (!canPlaceWidget(accepted, { row, col, colSpan, rowSpan }, spec)) continue;

    const id = typeof w.id === "string" && w.id.trim() ? w.id.trim() : `w-${i + 1}`;
    const rawSettings = (w.settings && typeof w.settings === "object" ? w.settings : {}) as Record<string, unknown>;
    let settings: TrmnlWidgetSettings;
    if (type === "meeting_room_occupancy") {
      settings = {
        roomId: typeof rawSettings.roomId === "string" ? rawSettings.roomId : "",
        showRoomName: rawSettings.showRoomName !== false,
      };
    } else if (type === "project_deadlines") {
      const mode: TrmnlDeadlineMode = rawSettings.mode === "custom" ? "custom" : "projects";
      const selection: TrmnlDeadlineSelection =
        rawSettings.selection === "filtered" || rawSettings.selection === "selected"
          ? rawSettings.selection
          : "all";
      const rawDate = typeof rawSettings.customDate === "string" ? rawSettings.customDate.trim().slice(0, 10) : "";
      settings = {
        title: typeof rawSettings.title === "string" ? rawSettings.title.slice(0, 120) : "",
        mode,
        customLabel: typeof rawSettings.customLabel === "string" ? rawSettings.customLabel.slice(0, 120) : "",
        customDate: parseYmdDay(rawDate) !== null ? rawDate : "",
        selection,
        projectIds: cleanStringList(rawSettings.projectIds),
        projectTypeIds: cleanStringList(rawSettings.projectTypeIds),
        divisions: cleanStringList(rawSettings.divisions),
        statuses: cleanStringList(rawSettings.statuses),
        employeeIds: cleanStringList(rawSettings.employeeIds),
        managerIds: cleanStringList(rawSettings.managerIds),
        includeOverdue: rawSettings.includeOverdue !== false,
        showClient: rawSettings.showClient !== false,
      };
    } else {
      settings = {
        title: typeof rawSettings.title === "string" ? rawSettings.title : "",
        body: typeof rawSettings.body === "string" ? rawSettings.body : "",
        size: rawSettings.size === "sm" || rawSettings.size === "lg" ? rawSettings.size : "md",
        align:
          rawSettings.align === "center" || rawSettings.align === "right" ? rawSettings.align : "left",
        invert: rawSettings.invert === true,
      };
    }

    accepted.push({ id, type, row, col, colSpan, rowSpan, settings });
  }

  const rawSched = (obj.schedule && typeof obj.schedule === "object" ? obj.schedule : {}) as Record<string, unknown>;
  const defaultRefreshSeconds = clampRefreshSeconds(rawSched.defaultRefreshSeconds, 900);
  const rawRules = Array.isArray(rawSched.rules) ? rawSched.rules : [];
  const rules: TrmnlScheduleRule[] = [];
  for (let i = 0; i < rawRules.length; i++) {
    const rr = rawRules[i];
    if (!rr || typeof rr !== "object") continue;
    const r = rr as Record<string, unknown>;
    const days = Array.isArray(r.days)
      ? Array.from(new Set(r.days.map((d) => clampInt(d, 1, 7, 1)))).sort((a, b) => a - b)
      : [1, 2, 3, 4, 5];
    rules.push({
      id: typeof r.id === "string" && r.id.trim() ? r.id.trim() : `rule-${i + 1}`,
      label: typeof r.label === "string" ? r.label.slice(0, 80) : "",
      days,
      fromMinute: clampInt(r.fromMinute, 0, 1439, 480),
      toMinute: clampInt(r.toMinute, 1, 1440, 1080),
      refreshSeconds: clampRefreshSeconds(r.refreshSeconds, defaultRefreshSeconds),
      screenId: typeof r.screenId === "string" && r.screenId.trim() ? r.screenId.trim() : null,
    });
  }

  return {
    version: 1,
    bar: { position: pos },
    widgets: accepted,
    schedule: {
      defaultRefreshSeconds,
      rules,
    },
  };
}
