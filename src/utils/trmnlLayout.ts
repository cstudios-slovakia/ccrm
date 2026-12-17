/**
 * Pure TRMNL dashboard layout model & sector grid math (no React/DOM imports).
 * Shared between the interactive Screen Editor and the 1:1 HTML renderer.
 */

export type TrmnlBarPosition = "top" | "bottom" | "disabled";

export type TrmnlWidgetType = "meeting_room_occupancy" | "text";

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

export type TrmnlWidgetSettings = TrmnlRoomWidgetSettings | TrmnlTextWidgetSettings;

export interface TrmnlWidget {
  id: string;
  type: TrmnlWidgetType;
  row: number;
  col: number;
  colSpan: 1 | 2 | 3;
  rowSpan: 1 | 2;
  settings: TrmnlWidgetSettings;
}

export interface TrmnlDashboardConfig {
  version: 1;
  bar: {
    position: TrmnlBarPosition;
  };
  widgets: TrmnlWidget[];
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
  };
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
      w.type === "meeting_room_occupancy" || w.type === "text" ? w.type : null;
    if (!type) continue;

    const colSpan = clampInt(w.colSpan, 1, spec.cols, 1) as 1 | 2 | 3;
    const rowSpan = clampInt(w.rowSpan, 1, spec.rows, 1) as 1 | 2;
    const row = clampInt(w.row, 0, spec.rows - rowSpan, 0);
    const col = clampInt(w.col, 0, spec.cols - colSpan, 0);
    if (!canPlaceWidget(accepted, { row, col, colSpan, rowSpan }, spec)) continue;

    const id = typeof w.id === "string" && w.id.trim() ? w.id.trim() : `w-${i + 1}`;
    const rawSettings = (w.settings && typeof w.settings === "object" ? w.settings : {}) as Record<string, unknown>;
    const settings: TrmnlWidgetSettings =
      type === "meeting_room_occupancy"
        ? {
            roomId: typeof rawSettings.roomId === "string" ? rawSettings.roomId : "",
            showRoomName: rawSettings.showRoomName !== false,
          }
        : {
            title: typeof rawSettings.title === "string" ? rawSettings.title : "",
            body: typeof rawSettings.body === "string" ? rawSettings.body : "",
            size:
              rawSettings.size === "sm" || rawSettings.size === "lg" ? rawSettings.size : "md",
            align:
              rawSettings.align === "center" || rawSettings.align === "right" ? rawSettings.align : "left",
            invert: rawSettings.invert === true,
          };

    accepted.push({ id, type, row, col, colSpan, rowSpan, settings });
  }

  return {
    version: 1,
    bar: { position: pos },
    widgets: accepted,
  };
}
