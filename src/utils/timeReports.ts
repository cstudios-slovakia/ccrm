/**
 * Reports and the salary allocation, from the same entry list as the Team matrix.
 *
 * Rounding (`settings.rounding`) is applied here and in the client PDF only.
 * Cost of other people is dropped unless the viewer has `time_tracking_costs`.
 * Salary figures are base pay — never an EmployeeSalary total, which mixes base
 * pay with bonuses. In the salary allocation a month's rate and base pay come
 * from the rate frozen on that month's entries (the salary valid then), and
 * only a person with no priced entry falls back to today's
 * `Employee.salaryAmount` (flagged `rateBasis: "contract"`).
 */

import { computeCostRate, round2, type CostRate } from "./timeCost.ts";
import { addDays } from "./holidays.ts";
import { hoursOf, weekStart } from "./timeTracking.ts";
import { entryWorkedSeconds, liveWorkedShares, showsWorkedAndDelivered } from "./timeWorked.ts";
import {
  addMoney,
  frozenCostRate,
  sumMoney,
  visibleEntryCost,
  type MoneyByCurrency,
} from "./timeTeam.ts";

export type ReportGroupBy = "title" | "project" | "person" | "client" | "day";
export type BillableFilter = "all" | "yes" | "no";

export interface ReportRounding {
  minutes: number;
  mode: "nearest" | "up";
}

export interface ReportEntry {
  id: string;
  userId: string;
  projectId: string | null;
  clientId: string | null;
  entryDate: string;
  title: string;
  durationSec: number;
  /** Worked seconds (D1). Missing = project time (nothing parallel known). */
  workedSec?: number | null;
  billable: boolean;
  cost?: number | null;
  currency?: string;
  /** Hourly rate the entry bills at; absent when the viewer may not see rates. */
  billableRate?: number | null;
  /** The entry's project is flagged internal. */
  internal?: boolean;
}

export interface ReportFilters {
  from: string;
  to: string;
  userId: string | null;
  projectId: string | null;
  clientId: string | null;
  billable: BillableFilter;
  groupBy: ReportGroupBy;
  /** Keep only entries that overlapped another entry of the same person (worked < project time). */
  parallelOnly?: boolean;
}

export interface ReportLine {
  id: string;
  userId: string;
  projectId: string | null;
  clientId: string | null;
  entryDate: string;
  title: string;
  /** Rounded seconds. */
  seconds: number;
  /** Worked seconds (D1), not rounded. */
  workedSeconds: number;
  billable: boolean;
  cost: MoneyByCurrency;
  /** Rounded billable hours x the entry's billable rate. Null when not billable, no rate, or no cost permission. */
  billableValue: number | null;
  currency: string;
  internal: boolean;
  /** Billable hours (unrounded) x rate. Null without a rate or without cost permission. */
  marginValue: number | null;
  /** True when the entry has a cost and its worked time equals its project time, so value and cost are comparable. */
  marginOk: boolean;
}

/** Margin over the comparable lines only. `partial` is true when some lines were left out. */
export interface Margin {
  amount: MoneyByCurrency;
  partial: boolean;
}

export interface ReportGroup {
  key: string;
  seconds: number;
  workedSeconds: number;
  billableSeconds: number;
  cost: MoneyByCurrency;
  billableValue: MoneyByCurrency;
  margin: Margin | null;
}

/** Labour cost split by where the time went: client projects, internal projects, no project. */
export interface CostSplit {
  client: MoneyByCurrency;
  internal: MoneyByCurrency;
  unallocated: MoneyByCurrency;
}

export interface BuiltReport {
  lines: ReportLine[];
  groups: ReportGroup[];
  totals: { seconds: number; workedSeconds: number; billableSeconds: number; cost: MoneyByCurrency; billableValue: MoneyByCurrency; costSplit: CostSplit; margin: Margin | null };
  /** Project time ÷ worked time over the lines (×1 = nothing parallel). Null when nothing was worked. */
  leverage: number | null;
  /** True when worked and project time differ, so the views show both measures. */
  showsWorked: boolean;
  /** Logged seconds ÷ working days in the period. Null when the period has none. */
  perWorkingDaySeconds: number | null;
  shareByProject: { projectId: string | null; seconds: number; ratio: number }[];
}

/** Snap a duration to the report increment. `minutes: 0` leaves it alone. */
export const roundDurationSec = (sec: number, rounding: ReportRounding): number => {
  const total = Math.max(0, Math.round(sec || 0));
  const step = Math.round(rounding.minutes) * 60;
  if (!(step > 0)) return total;
  if (rounding.mode === "up") return total === 0 ? 0 : Math.ceil(total / step) * step;
  return Math.round(total / step) * step;
};

const groupKey = (line: ReportLine, by: ReportGroupBy): string => {
  switch (by) {
    case "project":
      return line.projectId ?? "";
    case "person":
      return line.userId;
    case "client":
      return line.clientId ?? "";
    case "day":
      return line.entryDate;
    default:
      return line.title || "";
  }
};

/** Leverage of a project-time / worked-time pair. */
export const leverageOf = (projectSec: number, workedSec: number): number | null => (workedSec > 0 ? projectSec / workedSec : null);

/** Billable value per currency over the lines. */
const billableValueOf = (lines: readonly ReportLine[]): MoneyByCurrency => {
  const bag: MoneyByCurrency = {};
  for (const l of lines) addMoney(bag, l.currency, l.billableValue);
  return bag;
};

const costSplitOf = (lines: readonly ReportLine[]): CostSplit => ({
  client: sumMoney(lines.filter((l) => !l.internal && (l.projectId != null || l.clientId != null)).map((l) => l.cost)),
  internal: sumMoney(lines.filter((l) => l.internal).map((l) => l.cost)),
  unallocated: sumMoney(lines.filter((l) => l.projectId == null && l.clientId == null).map((l) => l.cost)),
});

/**
 * Billable value minus labour cost over the lines where both are comparable: the entry has a cost
 * and its worked time equals its project time (parallel entries bill delivered time but cost worked
 * time), value taken from unrounded seconds to match the unrounded cost. Null when no such line
 * carries a billable value, so pure internal time shows "—" rather than a loss. `partial` marks a
 * margin that left lines out.
 */
export const marginOfLines = (lines: readonly ReportLine[]): Margin | null => {
  const amount: MoneyByCurrency = {};
  let hasValue = false;
  let partial = false;
  for (const l of lines) {
    if (!l.marginOk) {
      if (l.billableValue !== null || Object.keys(l.cost).length > 0 || l.billable) partial = true;
      continue;
    }
    if (l.marginValue !== null) {
      hasValue = true;
      addMoney(amount, l.currency, l.marginValue);
    }
    for (const [code, c] of Object.entries(l.cost)) addMoney(amount, code, -c);
  }
  return hasValue ? { amount, partial } : null;
};

export interface DayBar {
  date: string;
  billableSeconds: number;
  otherSeconds: number;
}

/** One bar per listed day: billable against non-billable seconds. Lines on days not listed are ignored. */
export const hoursPerDay = (lines: readonly ReportLine[], days: readonly string[]): DayBar[] => {
  const bars = new Map<string, DayBar>(days.map((date) => [date, { date, billableSeconds: 0, otherSeconds: 0 }]));
  for (const l of lines) {
    const bar = bars.get(l.entryDate);
    if (!bar) continue;
    if (l.billable) bar.billableSeconds += l.seconds;
    else bar.otherSeconds += l.seconds;
  }
  return [...bars.values()];
};

export type ReportPeriod = "thisMonth" | "lastMonth" | "thisWeek" | "lastWeek" | "thisYear" | "custom";

const monthEndIso = (iso: string): string => {
  const [y, m] = iso.split("-").map(Number);
  return `${iso.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

/** Date range of a preset, relative to `today`. "custom" has no range of its own (null). */
export const periodRange = (period: ReportPeriod, today: string): { from: string; to: string } | null => {
  const thisMonth = `${today.slice(0, 7)}-01`;
  switch (period) {
    case "thisMonth":
      return { from: thisMonth, to: monthEndIso(today) };
    case "lastMonth": {
      const last = addDays(thisMonth, -1);
      return { from: `${last.slice(0, 7)}-01`, to: last };
    }
    case "thisWeek":
      return { from: weekStart(today), to: addDays(weekStart(today), 6) };
    case "lastWeek":
      return { from: addDays(weekStart(today), -7), to: addDays(weekStart(today), -1) };
    case "thisYear":
      return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
    default:
      return null;
  }
};


/**
 * Group lines by one dimension: summed time, billable value, cost and the comparable-margin rule,
 * biggest group first. The report's rows and every drill-down child row come from here, so a
 * group's children always add up to it.
 */
const groupLines = (lines: readonly ReportLine[], by: ReportGroupBy): ReportGroup[] => {
  const groups = new Map<string, ReportGroup>();
  const byGroup = new Map<string, ReportLine[]>();
  for (const line of lines) {
    const key = groupKey(line, by);
    const g = groups.get(key) ?? { key, seconds: 0, workedSeconds: 0, billableSeconds: 0, cost: {}, billableValue: {}, margin: null };
    g.seconds += line.seconds;
    g.workedSeconds += line.workedSeconds;
    if (line.billable) g.billableSeconds += line.seconds;
    g.cost = sumMoney([g.cost, line.cost]);
    addMoney(g.billableValue, line.currency, line.billableValue);
    groups.set(key, g);
    const bucket = byGroup.get(key);
    if (bucket) bucket.push(line);
    else byGroup.set(key, [line]);
  }
  for (const g of groups.values()) g.margin = marginOfLines(byGroup.get(g.key) ?? []);
  return [...groups.values()].sort((a, b) => b.seconds - a.seconds || a.key.localeCompare(b.key));
};

/** The lines that fall in one group of the first-level grouping. */
export const linesOfGroup = (lines: readonly ReportLine[], by: ReportGroupBy, key: string): ReportLine[] => lines.filter((l) => groupKey(l, by) === key);

/** Split one group's lines by a second dimension (same maths as the parent rows). */
export const drillGroups = (lines: readonly ReportLine[], by: ReportGroupBy): ReportGroup[] => groupLines(lines, by);

/** Second grouping level offered by default: Employee under a Project, otherwise Project. */
export const defaultThenBy = (first: ReportGroupBy): ReportGroupBy => (first === "project" ? "person" : "project");

/**
 * The server returns at most this many entries per request (`LIMIT 5000` in
 * public/api/time_entries.php, no truncated flag). At or above it the oldest entries are missing.
 */
export const TIME_ENTRIES_SERVER_LIMIT = 5000;

export const buildReport = (input: {
  entries: readonly ReportEntry[];
  filters: ReportFilters;
  rounding: ReportRounding;
  viewerUserId: string;
  canCosts: boolean;
  currency: string;
  workingDays: number;
}): BuiltReport => {
  const { filters } = input;
  const lines: ReportLine[] = [];
  for (const e of input.entries) {
    if (e.entryDate < filters.from || e.entryDate > filters.to) continue;
    if (filters.userId && e.userId !== filters.userId) continue;
    if (filters.projectId && e.projectId !== filters.projectId) continue;
    if (filters.clientId && e.clientId !== filters.clientId) continue;
    if (filters.billable === "yes" && !e.billable) continue;
    if (filters.billable === "no" && e.billable) continue;
    const workedSeconds = Math.max(0, e.workedSec ?? e.durationSec);
    if (filters.parallelOnly && !(e.durationSec - workedSeconds >= 1)) continue;
    const seconds = roundDurationSec(e.durationSec, input.rounding);
    const cost: MoneyByCurrency = {};
    const currency = e.currency || input.currency;
    addMoney(cost, currency, visibleEntryCost(e, input.viewerUserId, input.canCosts));
    const billableValue = input.canCosts && e.billable && e.billableRate && e.billableRate > 0 ? round2((seconds / 3600) * e.billableRate) : null;
    lines.push({
      id: e.id,
      userId: e.userId,
      projectId: e.projectId,
      clientId: e.clientId,
      entryDate: e.entryDate,
      title: e.title,
      seconds,
      workedSeconds,
      billable: e.billable,
      cost,
      billableValue,
      currency,
      internal: e.internal === true && e.projectId != null,
      marginValue: input.canCosts && e.billable && e.billableRate && e.billableRate > 0 ? (e.durationSec / 3600) * e.billableRate : null,
      marginOk: Object.keys(cost).length > 0 && Math.abs(workedSeconds - e.durationSec) < 1,
    });
  }
  const ordered = groupLines(lines, filters.groupBy);
  const totals = {
    seconds: lines.reduce((s, l) => s + l.seconds, 0),
    workedSeconds: lines.reduce((s, l) => s + l.workedSeconds, 0),
    billableSeconds: lines.reduce((s, l) => s + (l.billable ? l.seconds : 0), 0),
    cost: sumMoney(lines.map((l) => l.cost)),
    billableValue: billableValueOf(lines),
    costSplit: costSplitOf(lines),
    margin: marginOfLines(lines),
  };
  const byProject = new Map<string, number>();
  for (const line of lines) {
    const key = line.projectId ?? "";
    byProject.set(key, (byProject.get(key) ?? 0) + line.seconds);
  }
  const shareByProject = [...byProject.entries()]
    .map(([key, seconds]) => ({
      projectId: key || null,
      seconds,
      ratio: totals.seconds > 0 ? seconds / totals.seconds : 0,
    }))
    .sort((a, b) => b.seconds - a.seconds);
  return {
    lines,
    groups: ordered,
    totals,
    leverage: leverageOf(totals.seconds, totals.workedSeconds),
    showsWorked: showsWorkedAndDelivered(totals.seconds, totals.workedSeconds),
    perWorkingDaySeconds: input.workingDays > 0 ? totals.seconds / input.workingDays : null,
    shareByProject,
  };
};

export interface ClientPdfRow {
  date: string;
  person: string;
  project: string;
  title: string;
  hours: string;
}

/** Billable lines only, already rounded, project time only (never worked time), with no cost column. */
export const clientPdfRows = (
  report: BuiltReport,
  label: { person: (userId: string) => string; project: (projectId: string | null) => string },
  /** Shows the entry date in the reader's regional format; the ISO date when left out. */
  formatDate: (isoDate: string) => string = (isoDate) => isoDate,
): ClientPdfRow[] =>
  report.lines
    .filter((l) => l.billable && l.seconds > 0)
    .map((l) => ({
      date: formatDate(l.entryDate),
      person: label.person(l.userId),
      project: label.project(l.projectId),
      title: l.title,
      hours: hoursOf(l.seconds).toFixed(2),
    }));

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

/** A printable page the browser saves as PDF. Cost is not on it. */
export const clientReportHtml = (input: {
  title: string;
  period: string;
  rows: readonly ClientPdfRow[];
  totalHours: string;
  labels: { date: string; person: string; project: string; title: string; hours: string; total: string; billableOnly: string };
}): string => {
  const body = input.rows
    .map(
      (r) =>
        `<tr><td>${esc(r.date)}</td><td>${esc(r.person)}</td><td>${esc(r.project)}</td><td>${esc(r.title)}</td><td class="num">${esc(r.hours)}</td></tr>`,
    )
    .join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(input.title)}</title>
<style>
  body { font-family: "Segoe UI", sans-serif; color: #0f172a; margin: 24px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  p { color: #64748b; margin: 0 0 16px; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 11px; letter-spacing: 0.04em; text-transform: uppercase; color: #64748b; border-bottom: 2px solid #0d9488; padding: 6px; }
  td { border-bottom: 1px solid #e2e8f0; padding: 6px; font-size: 13px; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  tfoot td { font-weight: 700; border-bottom: none; }
  @media print { body { margin: 12px; } }
</style></head><body>
<h1>${esc(input.title)}</h1>
<p>${esc(input.period)} · ${esc(input.labels.billableOnly)}</p>
<table><thead><tr>
<th>${esc(input.labels.date)}</th><th>${esc(input.labels.person)}</th><th>${esc(input.labels.project)}</th><th>${esc(input.labels.title)}</th><th class="num">${esc(input.labels.hours)}</th>
</tr></thead><tbody>${body}</tbody>
<tfoot><tr><td colspan="4">${esc(input.labels.total)}</td><td class="num">${esc(input.totalHours)}</td></tr></tfoot>
</table></body></html>`;
};

const csvCell = (value: string | number): string => {
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const costCells = (bag: MoneyByCurrency, codes: string[]): string[] => codes.map((c) => (bag[c] == null ? "" : bag[c].toFixed(2)));

export const reportCsv = (
  report: BuiltReport,
  mode: "summary" | "detailed",
  headers: { group: string; date: string; person: string; project: string; title: string; hours: string; billable: string; cost: string; total: string; workedHours?: string; leverage?: string; seconds?: string },
  label: { group: (key: string) => string; person: (userId: string) => string; project: (id: string | null) => string },
): string => {
  const codes = [...new Set(report.lines.flatMap((l) => Object.keys(l.cost)))].sort();
  const lines: string[] = [];
  const wh = (sec: number) => hoursOf(sec).toFixed(2);
  const lev = (projectSec: number, workedSec: number) => {
    const v = leverageOf(projectSec, workedSec);
    return v == null ? "" : v.toFixed(2);
  };
  if (mode === "summary") {
    lines.push([headers.group, headers.hours, headers.workedHours ?? "Worked hours", headers.leverage ?? "Leverage", headers.billable, ...codes.map((c) => `${headers.cost} ${c}`)].map(csvCell).join(","));
    for (const g of report.groups) {
      lines.push([label.group(g.key), wh(g.seconds), wh(g.workedSeconds), lev(g.seconds, g.workedSeconds), wh(g.billableSeconds), ...costCells(g.cost, codes)].map(csvCell).join(","));
    }
    lines.push([headers.total, wh(report.totals.seconds), wh(report.totals.workedSeconds), report.leverage == null ? "" : report.leverage.toFixed(2), wh(report.totals.billableSeconds), ...costCells(report.totals.cost, codes)].map(csvCell).join(","));
  } else {
    // The last column is exact whole seconds: "Hours" is rounded per row, so its rows do not add up to the
    // total. It stays LAST, because readers (the invoice tool) may pick columns by position.
    lines.push([headers.date, headers.person, headers.project, headers.title, headers.hours, headers.workedHours ?? "Worked hours", headers.billable, ...codes.map((c) => `${headers.cost} ${c}`), headers.seconds ?? "Seconds"].map(csvCell).join(","));
    for (const l of report.lines) {
      lines.push([l.entryDate, label.person(l.userId), label.project(l.projectId), l.title, wh(l.seconds), wh(l.workedSeconds), l.billable ? "1" : "0", ...costCells(l.cost, codes), Math.round(l.seconds)].map(csvCell).join(","));
    }
    lines.push([headers.total, "", "", "", wh(report.totals.seconds), wh(report.totals.workedSeconds), "", ...costCells(report.totals.cost, codes), Math.round(report.totals.seconds)].map(csvCell).join(","));
  }
  return `\uFEFF${lines.join("\n")}`;
};

export type SalaryBucket = "client" | "internal" | "unallocated";

export interface SalaryProject {
  id: string;
  isInternal: boolean;
}

export interface SalaryPerson {
  userId: string;
  name: string;
  employeeId: string | null;
  active: boolean;
  kind?: string | null;
  salaryType?: string | null;
  /** Base pay. Not an EmployeeSalary total. */
  salaryAmount?: number | null;
  workCountry: "SK" | "HU";
}

export interface SalaryEntry {
  /** Needed to allocate a running entry (v2); optional for older callers. */
  id?: string;
  running?: boolean;
  startAt?: string | null;
  /** Worked ms settled by the server (D1); missing = project time. */
  workedMs?: number | null;
  userId: string;
  projectId: string | null;
  clientId?: string | null;
  entryDate: string;
  durationSec: number;
  cost?: number | null;
  currency?: string;
  /** The rate frozen on the entry when it was priced (time_entries.cost_rate and its basis). */
  costRate?: number | null;
  costRateSource?: string | null;
  costRateBasisDays?: number | null;
}

export interface SalaryRow {
  userId: string;
  name: string;
  employeeId: string;
  loadedSalary: number | null;
  currency: string;
  /** The month's rate, for the tooltip (month and basis): frozen on its entries, else today's contract. */
  rate: CostRate;
  /**
   * Where rate and salary come from: "snapshot" = the rate frozen on the month's entries (the salary
   * valid then); "contract" = today's contract, because the person has no priced entry that month.
   */
  rateBasis: "snapshot" | "contract";
  /** Worked time (D1). */
  trackedSeconds: number;
  /** Project time delivered (Σ durationSec). */
  deliveredSeconds: number;
  clientSeconds: number;
  internalSeconds: number;
  unallocatedSeconds: number;
  clientCost: MoneyByCurrency;
  internalCost: MoneyByCurrency;
  unallocatedCost: MoneyByCurrency;
  /** Tracked hours ÷ the month's basis hours. Null when the basis is zero. */
  utilisation: number | null;
}

export interface SalaryReport {
  rows: SalaryRow[];
  totals: {
    loadedSalary: MoneyByCurrency;
    trackedSeconds: number;
    deliveredSeconds: number;
    clientCost: MoneyByCurrency;
    internalCost: MoneyByCurrency;
    unallocatedCost: MoneyByCurrency;
  };
  /** Logged-in users with time and no employee record. */
  withoutSalary: { userId: string; name: string; seconds: number; cost: MoneyByCurrency }[];
}

const salaryWorked = (e: SalaryEntry) => ({
  id: e.id ?? "",
  userId: e.userId,
  durationSec: e.durationSec,
  running: !!e.running,
  startAt: e.startAt ?? null,
  workedMs: e.workedMs,
});

export const allocationOf = (
  projectId: string | null,
  projects: readonly SalaryProject[],
  clientId: string | null = null,
): SalaryBucket => {
  if (projectId) {
    const project = projects.find((p) => p.id === projectId);
    if (project) return project.isInternal ? "internal" : "client";
  }
  if (clientId) return "client";
  return "unallocated";
};

/** The month before `today`, which has already closed. */
export const lastClosedMonth = (today: string): string => {
  const [y, m] = today.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export const monthRange = (ym: string): { from: string; to: string } => {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, "0")}` };
};

type SalarySettings = { hoursBasis: "workingDays" | "fixed"; fixedHoursPerMonth: number; hoursPerDay: number; employerMultiplier: number };

/**
 * The rate a person's entries of the month were priced at: the frozen snapshot carrying the most
 * tracked time (entries of one month normally share one), with the base pay it implies. Null when
 * none of the entries carries a rate. `workingDays` only stands in for a monthly snapshot that
 * recorded no day count while the basis is now working days.
 */
export const snapshotSalaryRate = (
  entries: readonly SalaryEntry[],
  settings: SalarySettings,
  workingDays: number,
): CostRate | null => {
  const weight = new Map<string, { seconds: number; rate: CostRate }>();
  const nowMs = Date.now();
  const live = entries.some((e) => e.running) ? liveWorkedShares(entries.map(salaryWorked), nowMs) : undefined;
  for (const e of entries) {
    const frozen = frozenCostRate(e, settings);
    if (!frozen) continue;
    const key = `${frozen.rate}|${frozen.source}|${frozen.basisDays ?? ""}`;
    const slot = weight.get(key) ?? { seconds: 0, rate: frozen };
    slot.seconds += Math.max(0, entryWorkedSeconds(salaryWorked(e), nowMs, live));
    weight.set(key, slot);
  }
  let best: { seconds: number; rate: CostRate } | null = null;
  for (const slot of weight.values()) if (!best || slot.seconds > best.seconds) best = slot;
  if (!best || best.rate.rate == null) return null;
  const r = best.rate;
  const rate = r.rate as number;
  const gross = rate / r.multiplier;
  if (r.source === "hourly" || r.source === "contractor_hourly") return { ...r, amount: round2(gross) };
  if (r.source === "daily" || r.source === "contractor_daily") return { ...r, amount: round2(gross * settings.hoursPerDay) };
  const basisHours =
    r.basisHours ??
    (settings.hoursBasis === "fixed" ? settings.fixedHoursPerMonth : workingDays * settings.hoursPerDay);
  return { ...r, basisHours, amount: basisHours > 0 ? round2(gross * basisHours) : null };
};

export const buildSalaryReport = (input: {
  entries: readonly SalaryEntry[];
  people: readonly SalaryPerson[];
  projects: readonly SalaryProject[];
  from: string;
  to: string;
  viewerUserId: string;
  canCosts: boolean;
  currency: string;
  settings: { hoursBasis: "workingDays" | "fixed"; fixedHoursPerMonth: number; hoursPerDay: number; employerMultiplier: number };
  monthWorkingDays: (country: "SK" | "HU", year: number, month: number) => number;
  /** Clock for running entries; defaults to Date.now(). */
  nowMs?: number;
}): SalaryReport => {
  const nowMs = input.nowMs ?? Date.now();
  const [y, m] = input.from.split("-").map(Number);
  const inRange = input.entries.filter((e) => e.entryDate >= input.from && e.entryDate <= input.to);
  const employed = input.people.filter((p) => p.employeeId);
  const employedIds = new Set(employed.map((p) => p.userId));

  const bucket = (userId: string) => {
    const acc = {
      seconds: 0,
      delivered: 0,
      clientSeconds: 0,
      internalSeconds: 0,
      unallocatedSeconds: 0,
      clientCost: {} as MoneyByCurrency,
      internalCost: {} as MoneyByCurrency,
      unallocatedCost: {} as MoneyByCurrency,
    };
    const mine = inRange.filter((e) => e.userId === userId);
    const live = mine.some((e) => e.running) ? liveWorkedShares(mine.map(salaryWorked), nowMs) : undefined;
    for (const e of mine) {
      const sec = Math.max(0, entryWorkedSeconds(salaryWorked(e), nowMs, live));
      acc.seconds += sec;
      acc.delivered += Math.max(0, Math.round(e.durationSec || 0));
      const where = allocationOf(e.projectId, input.projects, e.clientId ?? null);
      const visible = visibleEntryCost(e, input.viewerUserId, input.canCosts);
      const code = e.currency || input.currency;
      if (where === "client") {
        acc.clientSeconds += sec;
        addMoney(acc.clientCost, code, visible);
      } else if (where === "internal") {
        acc.internalSeconds += sec;
        addMoney(acc.internalCost, code, visible);
      } else {
        acc.unallocatedSeconds += sec;
        addMoney(acc.unallocatedCost, code, visible);
      }
    }
    return acc;
  };

  const withTime = new Set(inRange.map((e) => e.userId));
  const rows: SalaryRow[] = employed
    .filter((p) => p.active || withTime.has(p.userId))
    .map((p) => {
      const acc = bucket(p.userId);
      const days = input.monthWorkingDays(p.workCountry, y, m);
      const basis = input.settings.hoursBasis === "fixed"
        ? { hours: input.settings.fixedHoursPerMonth }
        : { hours: days * input.settings.hoursPerDay };
      const contractRate = computeCostRate(
        { kind: p.kind, salaryType: p.salaryType, salaryAmount: p.salaryAmount },
        days,
        input.settings,
      );
      const contractSalary = p.salaryAmount != null && Number.isFinite(Number(p.salaryAmount)) ? Number(p.salaryAmount) : null;
      // The month's own rate, frozen on its entries: a raise since then does not rewrite it
      const snapshot = snapshotSalaryRate(
        inRange.filter((e) => e.userId === p.userId),
        input.settings,
        days,
      );
      // Same rate as today's contract: the contract amount is that month's salary to the cent
      const sameAsContract = snapshot != null && contractRate.rate != null && snapshot.rate === contractRate.rate && snapshot.source === contractRate.source;
      const rate = snapshot ? (sameAsContract ? { ...snapshot, amount: contractRate.amount } : snapshot) : contractRate;
      const loadedSalary = snapshot ? (sameAsContract ? contractSalary : snapshot.amount) : contractSalary;
      const basisSeconds = (snapshot?.basisHours ?? basis.hours) * 3600;
      return {
        userId: p.userId,
        name: p.name,
        employeeId: p.employeeId as string,
        loadedSalary,
        currency: input.currency,
        rate,
        rateBasis: snapshot ? ("snapshot" as const) : ("contract" as const),
        trackedSeconds: acc.seconds,
        deliveredSeconds: acc.delivered,
        clientSeconds: acc.clientSeconds,
        internalSeconds: acc.internalSeconds,
        unallocatedSeconds: acc.unallocatedSeconds,
        clientCost: acc.clientCost,
        internalCost: acc.internalCost,
        unallocatedCost: acc.unallocatedCost,
        utilisation: basisSeconds > 0 ? acc.seconds / basisSeconds : null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const withoutIds = [...withTime].filter((id) => !employedIds.has(id));
  const withoutSalary = withoutIds.map((userId) => {
    const acc = bucket(userId);
    const person = input.people.find((p) => p.userId === userId);
    return {
      userId,
      name: person?.name || userId,
      seconds: acc.seconds,
      cost: sumMoney([acc.clientCost, acc.internalCost, acc.unallocatedCost]),
    };
  });

  const salaryBag: MoneyByCurrency = {};
  for (const row of rows) if (row.loadedSalary != null) addMoney(salaryBag, row.currency, row.loadedSalary);

  return {
    rows,
    totals: {
      loadedSalary: salaryBag,
      trackedSeconds: rows.reduce((s, r) => s + r.trackedSeconds, 0),
      deliveredSeconds: rows.reduce((s, r) => s + r.deliveredSeconds, 0),
      clientCost: sumMoney(rows.map((r) => r.clientCost)),
      internalCost: sumMoney(rows.map((r) => r.internalCost)),
      unallocatedCost: sumMoney(rows.map((r) => r.unallocatedCost)),
    },
    withoutSalary,
  };
};

export const salaryCsv = (
  report: SalaryReport,
  headers: { person: string; salary: string; rate: string; hours: string; client: string; internal: string; unallocated: string; utilisation: string; total: string; without: string },
): string => {
  const codes = [
    ...new Set(
      report.rows.flatMap((r) => [...Object.keys(r.clientCost), ...Object.keys(r.internalCost), ...Object.keys(r.unallocatedCost)]),
    ),
  ].sort();
  const costHead = (name: string) => codes.map((c) => `${name} ${c}`);
  const lines = [
    [headers.person, headers.salary, headers.rate, headers.hours, ...costHead(headers.client), ...costHead(headers.internal), ...costHead(headers.unallocated), headers.utilisation]
      .map(csvCell)
      .join(","),
  ];
  for (const row of report.rows) {
    lines.push(
      [
        row.name,
        row.loadedSalary == null ? "" : row.loadedSalary.toFixed(2),
        row.rate.rate == null ? "" : row.rate.rate.toFixed(2),
        hoursOf(row.trackedSeconds).toFixed(2),
        ...costCells(row.clientCost, codes),
        ...costCells(row.internalCost, codes),
        ...costCells(row.unallocatedCost, codes),
        row.utilisation == null ? "" : `${Math.round(row.utilisation * 100)}%`,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  lines.push(
    [
      headers.total,
      Object.entries(report.totals.loadedSalary)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, n]) => n.toFixed(2))
        .join(" | "),
      "",
      hoursOf(report.totals.trackedSeconds).toFixed(2),
      ...costCells(report.totals.clientCost, codes),
      ...costCells(report.totals.internalCost, codes),
      ...costCells(report.totals.unallocatedCost, codes),
      "",
    ]
      .map(csvCell)
      .join(","),
  );
  if (report.withoutSalary.length) {
    lines.push("");
    lines.push(csvCell(headers.without));
    for (const row of report.withoutSalary) {
      lines.push([row.name, hoursOf(row.seconds).toFixed(2), ...costCells(row.cost, codes)].map(csvCell).join(","));
    }
  }
  return `\uFEFF${lines.join("\n")}`;
};
