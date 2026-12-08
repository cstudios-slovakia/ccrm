import React, { useState, useMemo, useEffect, useLayoutEffect, useRef } from "react";
import { SectionIcon } from "./icons/SectionIcon";
import { ListIcon } from "./ui/ListIcon";
import { createPortal } from "react-dom";
import {
  Coins, TrendingUp, TrendingDown,
  Plus, Search, Calendar, CheckCircle2,
  Clock, RefreshCw,
  Trash2,
  User, Briefcase, BarChart3,
  X, Globe,
  ChevronDown, ChevronUp, ChevronRight,
  CalendarClock, Hourglass, Telescope,
  Landmark, Check, CheckSquare, Pencil,
  CalendarDays, Target, Maximize2, Minimize2, History,
  ArrowUpRight, ArrowDownRight, ArrowUpDown,
  SlidersHorizontal,
  Copy, Sparkles, UserPlus, ChevronLeft, Settings, Tags,
  CornerLeftUp, GripVertical
} from "lucide-react";
import type {
  FinancialRecord,
  FinancialCategory,
  FinancialType,
  FinancialStatus,
  FinancialRecurringFrequency,
  FinancialRecurrenceConfig,
  FinancialOperatingMode,
  FinancialSimplifiedTable,
  Project,
  Lead,
  UserProfile,
  CompanyBillingSettings
} from "../types";
import { getAvailableVatRates, getDefaultVatRate } from "../utils/vat";
import { CustomSelect, DropdownSearchRow } from "./ui/CustomSelect";
import { ClientSelect } from "./ui/ClientSelect";
import { FinancialCategoriesManager } from "./FinancialCategoriesManager";
import { useQuickAddClient } from "./ui/QuickAddClient";
import { inheritedColor } from "../utils/color";
import type { Language } from "../utils/translations";
import { formatMoney } from "../utils/currency";
import { todayLocal, formatDateLocalized } from "../utils/localTime";
import {
  categoryBreadcrumbs,
  categoryChildren,
  categoryDescendantIds,
  moveCategory,
  promoteCategory,
  renameCategory,
  resolveCategoryPointerDrop,
  type CategoryDropTarget
} from "../utils/financialCategoryTree";
import { FULL_MODULE_ACCESS, type ModuleAccess } from "../utils/permissions";
import { useUserPref } from "../utils/userPrefs";
import {
  DEFAULT_BANK_BALANCE,
  EMPTY_FINANCIAL_TREND,
  type FinancialTrendSettings
} from "../utils/financialTrend";
import {
  effectiveRecurringEndDate,
  isoDaysBetween,
  lastRecurringOccurrenceOnOrBefore,
  nextRecurringChargeAfter,
  pauseRecurringRule,
  recurringAmountHistoryAfterChange,
  recurringChargeAmount,
  recurringEarliestRepriceDate,
  recurringCadence,
  recurringCharges,
  recurringConfigFromFirstPayment,
  firstPaymentDay,
  firstPaymentOnOrAfter,
  recurringInterval,
  recurringOccurrences,
  recurringPlannedAmountAt,
  recurringTotalInRange,
  shiftIsoDate,
  skipRecurringDate,
  toggleRecurringPause,
  unskipRecurringDate,
  type RecurringRule
} from "../utils/recurringExpenses";
import { recurrenceUnitOptions, repeatEveryLabel } from "../utils/recurrenceLabels";
import {
  UNCATEGORIZED_ROW_ID,
  aggregateOverviewTable,
  aggregateSimplifiedOverviewTable,
  isRecurringChargeSettled,
  overviewRecordDate,
  recurringOwnRowCharge,
  splitRecordAmounts
} from "../utils/financialOverviewTable";
import { evaluateEquation } from "../utils/equationEvaluator";
import {
  claimedRecordIds,
  futureTotals,
  futureWindow,
  hasFutureBeyond,
  projectFutureMovements,
  type FutureMovement,
  type FutureMovementSource
} from "../utils/futureMovements";
import {
  ledgerRecordSplit,
  projectPastRecurringCharges,
  type PastRecurringCharge
} from "../utils/pastRecurringCharges";
import { PageHeader, Tabs } from "./layout";
import { EntityBadge } from "./tremor";
import { entityAccentStyle } from "../utils/entityAccent";
import { HoldToConfirmButton } from "./ui/HoldToConfirm";
import { StickyHScrollbar } from "./ui/StickyHScrollbar";
import { useStickyTableHead } from "../hooks/useStickyTableHead";
import { deleteRecordsWithUndo } from "../utils/recordActions";
import { detachFromRule, dueChargeMovements, storedChargeKeys } from "../utils/recurringRuleDeletion";
import { useListFilter } from "../hooks/useListFilter";

import { ResizableTh } from "./ui/ResizableTh";
import { useQuickAddRequest } from "../utils/quickAdd";
// Trend graph forecast horizons. `futureWeeks` is the number of whole weeks the
// projection runs past the current one — 13 weeks is the usual "3 months".
// `0` is "off": no future periods at all, only history and the current one.
type ProjectionMonths = 0 | 3 | 6 | 12;

const PROJECTION_HORIZONS: { months: ProjectionMonths; futureWeeks: number }[] = [
  { months: 0, futureWeeks: 0 },
  { months: 3, futureWeeks: 13 },
  { months: 6, futureWeeks: 26 },
  { months: 12, futureWeeks: 52 }
];

// Trend graph history spans: how far back the chart reaches. The weekly view
// shows the same span in whole weeks, mirroring the forecast horizons above.
type HistoryMonths = 1 | 3 | 6 | 12;

const HISTORY_SPANS: { months: HistoryMonths; pastWeeks: number }[] = [
  { months: 1, pastWeeks: 4 },
  { months: 3, pastWeeks: 13 },
  { months: 6, pastWeeks: 26 },
  { months: 12, pastWeeks: 52 }
];

const futureWeeksFor = (months: ProjectionMonths) =>
  PROJECTION_HORIZONS.find((h) => h.months === months)?.futureWeeks ?? 13;

// A stored value outside the offered spans falls back to the default 3 months.
const historySpanFor = (months: number) =>
  HISTORY_SPANS.find((h) => h.months === months) ?? HISTORY_SPANS[1];

// Slovak numerals agree with their noun: 2-4 take the nominative plural
// ("3 mesiace"), 5 and up the genitive ("6 mesiacov").
const skMonths = (n: number) => (n < 5 ? `${n} mesiace` : `${n} mesiacov`);
const skNextMonths = (n: number) =>
  n < 5 ? `nasledujúce ${n} mesiace` : `nasledujúcich ${n} mesiacov`;

// Payment statuses offered by the inline picker in the movements ledger, in the
// order a record usually travels through them.
const MOVEMENT_STATUSES: FinancialStatus[] = [
  "planned",
  "pending",
  "paid",
  "partially_paid",
  "overdue",
  "cancelled"
];

const MOVEMENT_STATUS_DOT: Record<FinancialStatus, string> = {
  planned: "bg-gray-400",
  pending: "bg-amber-500",
  paid: "bg-emerald-500",
  partially_paid: "bg-sky-500",
  overdue: "bg-rose-500",
  cancelled: "bg-gray-300"
};

/**
 * The forecast overlay in the movements ledger.
 *
 * A forecast row is money that has not moved: it has no record behind it, it
 * cannot be edited or deleted, and it must never read as something that
 * happened. Violet is the app's "projected" colour — the cash-flow chart
 * already plots its forecast in it — and the dashed left rail plus the tinted,
 * lighter amount carry that through to the row.
 */
/**
 * SVG pill that sizes itself to its label. The label's font follows the
 * per-device View size token, so a hardcoded rect width clips the text.
 * Anchored at (0,0): `align` picks whether that is the pill's left edge or centre.
 */
const SvgTextPill: React.FC<{
  label: string;
  align: "start" | "middle";
  fill: string;
  fillOpacity?: number;
  stroke?: string;
  textFill: string;
  height?: number;
}> = ({ label, align, fill, fillOpacity = 1, stroke, textFill, height = 20 }) => {
  const textRef = useRef<SVGTextElement>(null);
  const [textWidth, setTextWidth] = useState(0);
  useLayoutEffect(() => {
    const w = textRef.current?.getBBox().width;
    if (w && Math.abs(w - textWidth) > 0.5) setTextWidth(w);
  }, [label, textWidth]);
  const padX = 10;
  const w = textWidth + padX * 2;
  const left = align === "middle" ? -w / 2 : 0;
  return (
    <g>
      {textWidth > 0 && (
        <rect
          x={left}
          y={-height / 2}
          width={w}
          height={height}
          rx={height / 2}
          fill={fill}
          fillOpacity={fillOpacity}
          stroke={stroke}
          strokeWidth={stroke ? 1 : 0}
        />
      )}
      <text
        ref={textRef}
        x={left + w / 2}
        y="0"
        dy="0.35em"
        textAnchor="middle"
        fill={textFill}
        style={{ fontSize: "var(--text-micro)" }}
        fontWeight="900"
        letterSpacing="0.04em"
      >
        {label}
      </text>
    </g>
  );
};

const FORECAST_ROW_CLASS =
  "bg-violet-50/70 hover:bg-violet-100/70 border-l-[3px] border-dashed border-l-violet-400 transition-colors group";

const MOVEMENT_CHECKBOX_CLASS =
  "h-3.5 w-3.5 rounded border-gray-300 text-entity-text focus:ring-entity-ring cursor-pointer accent-[var(--entity-accent-solid)] shrink-0 block";

/**
 * A charge a recurring rule has already made. It is settled money, so it reads
 * like any other movement; the solid purple rail (the recurring icon's colour)
 * marks it as drawn from the rule's schedule rather than stored on its own,
 * the settled counterpart of the forecast's dashed violet one.
 */
const RECURRING_CHARGE_ROW_CLASS =
  "hover:bg-gray-50/80 border-l-[3px] border-l-purple-300 transition-colors group";

/** What each forecast row is derived from, for its badge. */
const FORECAST_SOURCE_ICON: Record<FutureMovementSource, typeof RefreshCw> = {
  recurring: RefreshCw,
  due: CalendarClock,
  scheduled: Hourglass
};

/**
 * One line of the movements ledger: a stored movement, a charge a recurring
 * rule has already made, or a movement that is only expected. All three are
 * filed under a `date` so they can be merged into a single chronology and
 * grouped by month together.
 */
type MovementLedgerRow =
  | { kind: "record"; key: string; date: string; record: FinancialRecord }
  | { kind: "charge"; key: string; date: string; charge: PastRecurringCharge }
  | { kind: "forecast"; key: string; date: string; forecast: FutureMovement };

/**
 * Money only really moved for these two, so switching a row into them has to ask
 * for the amount that was actually settled instead of guessing it.
 */
const statusNeedsRealAmount = (status: FinancialStatus): status is "paid" | "partially_paid" =>
  status === "paid" || status === "partially_paid";

/**
 * Which bucket a movement's own scope falls into, computed once from the
 * record itself. A project-scoped record also carries the project's
 * `clientId` (see `handleSaveTransaction`), so checking `clientId` alone
 * would also catch project records under "Client" — project takes priority.
 */
const movementScope = (rec: Pick<FinancialRecord, "projectId" | "clientId">): "global" | "project" | "client" =>
  rec.projectId ? "project" : rec.clientId ? "client" : "global";

/** Shared look of the transaction form: one label style, one 40px field style. */
const FORM_LABEL = "text-ui font-semibold text-gray-600 block mb-1.5";
const FORM_INPUT =
  "w-full h-10 px-3.5 bg-white border border-gray-200 rounded-md text-ui text-gray-900 placeholder:text-gray-400 hover:border-gray-300 transition-colors duration-150 shadow-2xs focus:outline-none focus:border-entity focus:ring-2 focus:ring-entity-ring";
const FORM_TEXTAREA =
  "w-full px-3.5 py-2.5 bg-white border border-gray-200 rounded-md text-ui text-gray-900 placeholder:text-gray-400 hover:border-gray-300 transition-colors duration-150 shadow-2xs focus:outline-none focus:border-entity focus:ring-2 focus:ring-entity-ring resize-y";

interface SearchableCategorySelectProps {
  value: string;
  onChange: (catId: string) => void;
  categories: FinancialCategory[];
  filterType?: FinancialType | "all";
  allowAll?: boolean;
  placeholder?: string;
  /** "md" matches the 40px fields of the transaction form; "sm" is the compact filter-bar trigger. */
  size?: "sm" | "md";
  t: (en: string, sk: string, hu: string) => string;
}

const SearchableCategorySelect: React.FC<SearchableCategorySelectProps> = ({
  value,
  onChange,
  categories,
  filterType = "all",
  allowAll = true,
  placeholder,
  size = "sm",
  t
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 50);
    } else {
      setSearch("");
    }
  }, [isOpen]);

  const selectedCategory = categories.find((c) => c.id === value);

  // Build full hierarchy breadcrumb for search and display — guarded against a
  // cyclic parentId chain, which would otherwise loop forever (see F14).
  const getCategoryPath = (cat: FinancialCategory): string =>
    categoryBreadcrumbs(categories, cat.id)
      .map((c) => c.name)
      .join(" ➔ ");

  const filteredCategories = useMemo(() => {
    return categories
      .filter((c) => filterType === "all" || c.type === filterType)
      .filter((c) => {
        if (!search.trim()) return true;
        const q = search.toLowerCase().trim();
        const fullPath = getCategoryPath(c).toLowerCase();
        return fullPath.includes(q);
      });
  }, [categories, filterType, search]);

  const expenseCategories = filteredCategories.filter((c) => c.type === "expense");
  const incomeCategories = filteredCategories.filter((c) => c.type === "income");

  return (
    <div className="relative w-full" ref={dropdownRef}>
      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`w-full ${size === "md" ? "h-10 px-3.5 bg-white" : "py-1.5 px-3 bg-white"} border border-gray-200 hover:border-entity rounded-md text-ui text-left flex items-center justify-between gap-2 transition-colors cursor-pointer shadow-2xs focus:outline-none focus:ring-2 focus:ring-entity-ring`}
      >
        <div className="flex items-center gap-2 truncate flex-1 min-w-0">
          {selectedCategory ? (
            <>
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: inheritedColor(categories, selectedCategory.id) || (selectedCategory.type === "income" ? "#10b981" : "#f43f5e") }}
              />
              <span className="font-semibold text-gray-900 truncate">
                {getCategoryPath(selectedCategory)}
              </span>
              <span
                className={`type-overline px-1.5 py-0.5 rounded-md shrink-0 ${
                  selectedCategory.type === "income"
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : "bg-rose-50 text-rose-700 border border-rose-200"
                }`}
              >
                {selectedCategory.type === "income" ? t("Income", "Príjem", "Bevétel") : t("Expense", "Výdavok", "Kiadás")}
              </span>
            </>
          ) : (
            <span className="text-gray-600 font-medium truncate">
              {placeholder || (allowAll ? t("All Categories", "Všetky kategórie", "Minden kategória") : t("-- Select Category --", "-- Vyberte kategóriu --", "-- Válasszon kategóriát --"))}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 text-gray-400">
          {selectedCategory && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                onChange(allowAll ? "all" : "");
              }}
              className="p-0.5 hover:text-gray-700 rounded-md"
              title={t("Clear selection", "Zrušiť výber", "Törlés")}
            >
              <X className="h-3.5 w-3.5" />
            </span>
          )}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${isOpen ? "rotate-180 text-entity-text" : ""}`} />
        </div>
      </button>

      {/* Popover Dropdown */}
      {isOpen && (
        <div className="absolute top-full left-0 right-0 mt-1.5 z-[100] bg-white border border-gray-200 rounded-lg shadow-lg overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150 flex flex-col min-w-70">
          {/* Search Header */}
          <div className="p-2 border-b border-gray-200 flex items-center gap-2 bg-gray-50">
            <Search className="h-3.5 w-3.5 text-gray-400 shrink-0 ml-1" />
            <input
              ref={inputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("Search categories...", "Hľadať kategórie...", "Keresés a kategóriákban...")}
              className="w-full bg-transparent text-ui text-gray-900 placeholder:text-gray-400 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="p-1 text-gray-400 hover:text-gray-700"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {/* List Options */}
          <div className="max-h-60 overflow-y-auto p-1.5 space-y-1 scrollbar-thin">
            {allowAll && (
              <button
                type="button"
                onClick={() => {
                  onChange("all");
                  setIsOpen(false);
                }}
                className={`w-full px-2.5 py-1.5 text-left rounded-md text-ui font-semibold flex items-center justify-between cursor-pointer transition-colors ${
                  value === "all" || !value
                    ? "bg-entity-subtle text-entity-text font-semibold"
                    : "text-gray-700 hover:bg-gray-100"
                }`}
              >
                <span>{t("All Categories", "Všetky kategórie", "Minden kategória")}</span>
                {(value === "all" || !value) && <Check className="h-3.5 w-3.5 text-entity-text" />}
              </button>
            )}

            {/* Expense Categories Group */}
            {expenseCategories.length > 0 && (
              <div className="pt-1">
                <div className="px-2.5 py-1 type-overline text-rose-600 flex items-center gap-1.5">
                  <TrendingDown className="h-3 w-3" />
                  <span>{t("Expenses", "Výdavky", "Kiadások")}</span>
                </div>
                {expenseCategories.map((c) => {
                  const isSelected = value === c.id;
                  const indent = c.level === 1 ? "" : c.level === 2 ? "pl-5" : "pl-8";
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        onChange(c.id);
                        setIsOpen(false);
                      }}
                      className={`w-full px-2.5 py-1.5 text-left rounded-md text-ui flex items-center justify-between cursor-pointer transition-colors ${indent} ${
                        isSelected
                          ? "bg-rose-50 text-rose-700 font-semibold"
                          : "text-gray-700 hover:bg-gray-100"
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: inheritedColor(categories, c.id) || "#f43f5e" }}
                        />
                        <span className={c.level === 1 ? "font-semibold text-gray-900" : "font-normal"}>
                          {c.level === 1 ? c.name : c.level === 2 ? `↳ ${c.name}` : `↳↳ ${c.name}`}
                        </span>
                      </div>
                      {isSelected && <Check className="h-3.5 w-3.5 text-rose-600 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Income Categories Group */}
            {incomeCategories.length > 0 && (
              <div className="pt-1.5 border-t border-gray-200 mt-1">
                <div className="px-2.5 py-1 type-overline text-emerald-600 flex items-center gap-1.5">
                  <TrendingUp className="h-3 w-3" />
                  <span>{t("Incomes", "Príjmy", "Bevételek")}</span>
                </div>
                {incomeCategories.map((c) => {
                  const isSelected = value === c.id;
                  const indent = c.level === 1 ? "" : c.level === 2 ? "pl-5" : "pl-8";
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        onChange(c.id);
                        setIsOpen(false);
                      }}
                      className={`w-full px-2.5 py-1.5 text-left rounded-md text-ui flex items-center justify-between cursor-pointer transition-colors ${indent} ${
                        isSelected
                          ? "bg-entity-subtle text-entity-text font-semibold"
                          : "text-gray-700 hover:bg-gray-100"
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: inheritedColor(categories, c.id) || "#10b981" }}
                        />
                        <span className={c.level === 1 ? "font-semibold text-gray-900" : "font-normal"}>
                          {c.level === 1 ? c.name : c.level === 2 ? `↳ ${c.name}` : `↳↳ ${c.name}`}
                        </span>
                      </div>
                      {isSelected && <Check className="h-3.5 w-3.5 text-entity-text shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}

            {filteredCategories.length === 0 && (
              <div className="py-6 text-center text-ui text-gray-400">
                {t("No categories found", "Nenašli sa žiadne kategórie", "Nem található kategória")}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface SearchableScopeSelectProps {
  value: string; // e.g. "all", "global", "project:xxx", "client:yyy"
  onChange: (val: string) => void;
  projects: Project[];
  leads: Lead[];
  allowAll?: boolean;
  allowGlobal?: boolean;
  placeholder?: string;
  t: (en: string, sk: string, hu: string) => string;
}

const SearchableScopeSelect: React.FC<SearchableScopeSelectProps> = ({
  value,
  onChange,
  projects,
  leads,
  allowAll = true,
  allowGlobal = true,
  placeholder,
  t
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const quickAdd = useQuickAddClient();

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 50);
    } else {
      setSearch("");
    }
  }, [isOpen]);

  // Determine current label and icon
  const selectedInfo = useMemo(() => {
    if (value === "all" || !value) {
      return {
        label: placeholder || (allowAll ? t("All Entity Scopes", "Všetky prepojenia", "Minden hatókör") : t("-- Select Link --", "-- Vyberte prepojenie --", "-- Válasszon --")),
        type: "all"
      };
    }
    if (value === "global") {
      return {
        label: t("Global Company-Wide Only", "Globálne firemné", "Vállalati szintű"),
        type: "global"
      };
    }
    if (value.startsWith("project:")) {
      const pid = value.replace("project:", "");
      if (pid === "all") return { label: t("All Projects", "Všetky projekty", "Minden projekt"), type: "project" };
      const p = projects.find((proj) => proj.id === pid);
      const lead = leads.find((l) => l.id === p?.leadId || l.id === p?.clientId);
      return {
        label: lead ? `${lead.name} (${p?.id.slice(0, 8)})` : `Projekt ${pid.slice(0, 8)}`,
        subtext: lead?.city || "",
        type: "project"
      };
    }
    if (value.startsWith("client:")) {
      const cid = value.replace("client:", "");
      if (cid === "all") return { label: t("All Clients", "Všetci klienti", "Minden ügyfél"), type: "client" };
      const l = leads.find((lead) => lead.id === cid);
      return {
        label: l ? l.name : cid,
        subtext: l?.city || l?.phone || "",
        type: "client"
      };
    }
    return { label: value, type: "other" };
  }, [value, projects, leads, allowAll, placeholder, t]);

  const filteredProjects = useMemo(() => {
    if (!search.trim()) return projects;
    const q = search.toLowerCase().trim();
    return projects.filter((p) => {
      const lead = leads.find((l) => l.id === p.leadId || l.id === p.clientId);
      const matchName = (lead?.name || "").toLowerCase().includes(q);
      const matchCity = (lead?.city || "").toLowerCase().includes(q);
      const matchId = p.id.toLowerCase().includes(q);
      return matchName || matchCity || matchId;
    });
  }, [projects, leads, search]);

  const filteredLeads = useMemo(() => {
    const visible = leads.filter((l) => !l.archived);
    if (!search.trim()) return visible;
    const q = search.toLowerCase().trim();
    return visible.filter((l) => {
      const matchName = l.name.toLowerCase().includes(q);
      const matchCity = (l.city || "").toLowerCase().includes(q);
      const matchPhone = (l.phone || "").toLowerCase().includes(q);
      const matchEmail = (l.email || "").toLowerCase().includes(q);
      return matchName || matchCity || matchPhone || matchEmail;
    });
  }, [leads, search]);

  return (
    <div className="relative w-full" ref={dropdownRef}>
      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full py-1.5 px-3 bg-white border border-gray-200 hover:border-entity rounded-md text-ui text-left flex items-center justify-between gap-2 transition-colors cursor-pointer shadow-2xs focus:outline-none focus:ring-2 focus:ring-entity-ring"
      >
        <div className="flex items-center gap-2 truncate flex-1 min-w-0">
          {selectedInfo.type === "global" ? (
            <Globe className="h-3.5 w-3.5 text-gray-500 shrink-0" />
          ) : selectedInfo.type === "project" ? (
            <span style={entityAccentStyle("projects") as React.CSSProperties} className="inline-flex">
              <Briefcase className="h-3.5 w-3.5 text-entity-text shrink-0" />
            </span>
          ) : selectedInfo.type === "client" ? (
            <span style={entityAccentStyle("clients") as React.CSSProperties} className="inline-flex">
              <User className="h-3.5 w-3.5 text-entity-text shrink-0" />
            </span>
          ) : (
            <Globe className="h-3.5 w-3.5 text-gray-400 shrink-0" />
          )}
          <span className="font-semibold text-gray-900 truncate">
            {selectedInfo.label}
          </span>
          {selectedInfo.subtext && (
            <span className="text-micro text-gray-500 shrink-0 font-normal">
              ({selectedInfo.subtext})
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 text-gray-400">
          {value && value !== "all" && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                onChange(allowAll ? "all" : "");
              }}
              className="p-0.5 hover:text-gray-700 rounded-md"
              title={t("Clear selection", "Zrušiť výber", "Törlés")}
            >
              <X className="h-3.5 w-3.5" />
            </span>
          )}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${isOpen ? "rotate-180 text-entity-text" : ""}`} />
        </div>
      </button>

      {/* Popover Dropdown */}
      {isOpen && (
        <div className="absolute top-full left-0 right-0 mt-1.5 z-[100] bg-white border border-gray-200 rounded-lg shadow-lg overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150 flex flex-col min-w-75">
          {/* Search Header */}
          <DropdownSearchRow
            inputRef={inputRef}
            value={search}
            onChange={setSearch}
            placeholder={t("Search projects or clients...", "Hľadať projekty alebo klientov...", "Keresés projekt vagy ügyfél szerint...")}
            addNewIcon={<UserPlus className="h-4 w-4" />}
            addNewLabel={t("Add a new client", "Pridať nového klienta", "Új ügyfél hozzáadása")}
            onAddNew={
              quickAdd.enabled
                ? () => {
                    setIsOpen(false);
                    quickAdd.open((lead) => onChange(`client:${lead.id}`));
                  }
                : undefined
            }
          />

          {/* List Options */}
          <div className="max-h-64 overflow-y-auto p-1.5 space-y-1 scrollbar-thin">
            {allowAll && (
              <button
                type="button"
                onClick={() => {
                  onChange("all");
                  setIsOpen(false);
                }}
                className={`w-full px-2.5 py-1.5 text-left rounded-md text-ui font-semibold flex items-center justify-between cursor-pointer transition-colors ${
                  value === "all" || !value
                    ? "bg-entity-subtle text-entity-text font-semibold"
                    : "text-gray-700 hover:bg-gray-100"
                }`}
              >
                <div className="flex items-center gap-2">
                  <Globe className="h-3.5 w-3.5 text-gray-400" />
                  <span>{t("All Entity Scopes", "Všetky prepojenia", "Minden hatókör")}</span>
                </div>
                {(value === "all" || !value) && <Check className="h-3.5 w-3.5 text-entity-text" />}
              </button>
            )}

            {allowGlobal && (
              <button
                type="button"
                onClick={() => {
                  onChange("global");
                  setIsOpen(false);
                }}
                className={`w-full px-2.5 py-1.5 text-left rounded-md text-ui font-semibold flex items-center justify-between cursor-pointer transition-colors ${
                  value === "global"
                    ? "bg-entity-subtle text-entity-text font-semibold"
                    : "text-gray-700 hover:bg-gray-100"
                }`}
              >
                <div className="flex items-center gap-2">
                  <Globe className="h-3.5 w-3.5 text-gray-500" />
                  <span>{t("Global Company-Wide Only", "Globálne firemné", "Vállalati szintű")}</span>
                </div>
                {value === "global" && <Check className="h-3.5 w-3.5 text-entity-text" />}
              </button>
            )}

            {/* Projects Group (scoped to projects entity) */}
            {filteredProjects.length > 0 && (
              <div style={entityAccentStyle("projects") as React.CSSProperties} className="pt-1.5 border-t border-gray-200 mt-1">
                <div className="px-2.5 py-1 type-overline text-entity-text flex items-center gap-1.5">
                  <Briefcase className="h-3 w-3" />
                  <span>{t("Projects", "Projekty", "Projektek")}</span>
                </div>
                {filteredProjects.map((p) => {
                  const lead = leads.find((l) => l.id === p.leadId || l.id === p.clientId);
                  const isSelected = value === `project:${p.id}`;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onChange(`project:${p.id}`);
                        setIsOpen(false);
                      }}
                      className={`w-full px-2.5 py-1.5 text-left rounded-md text-ui flex items-center justify-between cursor-pointer transition-colors ${
                        isSelected
                          ? "bg-entity-subtle text-entity-text font-semibold"
                          : "text-gray-700 hover:bg-gray-100"
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate">
                        <span className="w-1.5 h-1.5 rounded-full bg-entity-solid shrink-0" />
                        <span className="font-semibold text-gray-900 truncate">
                          {lead ? lead.name : `Projekt ${p.id.slice(0, 8)}`}
                        </span>
                        {lead?.city && (
                          <span className="text-micro text-gray-500 font-normal">
                            • {lead.city}
                          </span>
                        )}
                        <span className="text-micro font-mono text-gray-500 bg-gray-100 px-1 rounded">
                          #{p.id.slice(0, 6)}
                        </span>
                      </div>
                      {isSelected && <Check className="h-3.5 w-3.5 text-entity-text shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Clients Group (scoped to clients entity) */}
            {filteredLeads.length > 0 && (
              <div style={entityAccentStyle("clients") as React.CSSProperties} className="pt-1.5 border-t border-gray-200 mt-1">
                <div className="px-2.5 py-1 type-overline text-entity-text flex items-center gap-1.5">
                  <User className="h-3 w-3" />
                  <span>{t("Clients", "Klienti", "Ügyfelek")}</span>
                </div>
                {filteredLeads.map((l) => {
                  const isSelected = value === `client:${l.id}`;
                  return (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => {
                        onChange(`client:${l.id}`);
                        setIsOpen(false);
                      }}
                      className={`w-full px-2.5 py-1.5 text-left rounded-md text-ui flex items-center justify-between cursor-pointer transition-colors ${
                        isSelected
                          ? "bg-entity-subtle text-entity-text font-semibold"
                          : "text-gray-700 hover:bg-gray-100"
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate">
                        <span className="w-1.5 h-1.5 rounded-full bg-entity-solid shrink-0" />
                        <span className="font-semibold text-gray-900 truncate">
                          {l.name}
                        </span>
                        {l.city && (
                          <span className="text-micro text-gray-500 font-normal">
                            • {l.city}
                          </span>
                        )}
                      </div>
                      {isSelected && <Check className="h-3.5 w-3.5 text-entity-text shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}

            {filteredProjects.length === 0 && filteredLeads.length === 0 && (
              <div className="py-6 text-center text-ui text-gray-400">
                {t("No projects or clients found", "Nenašli sa žiadne projekty ani klienti", "Nem található projekt vagy ügyfél")}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface FinancialManagementViewProps {
  financialRecords: FinancialRecord[];
  setFinancialRecords: React.Dispatch<React.SetStateAction<FinancialRecord[]>>;
  financialCategories: FinancialCategory[];
  setFinancialCategories: React.Dispatch<React.SetStateAction<FinancialCategory[]>>;
  /**
   * Manual weekly bank-balance anchors for the trend chart. Shared workspace
   * data, not a per-browser setting — see utils/financialTrend.ts.
   */
  financialTrend?: FinancialTrendSettings;
  setFinancialTrend?: (next: FinancialTrendSettings) => void;
  financialMode?: FinancialOperatingMode;
  setFinancialMode?: (mode: FinancialOperatingMode) => void;
  financialSimplifiedTable?: FinancialSimplifiedTable;
  setFinancialSimplifiedTable?: React.Dispatch<React.SetStateAction<FinancialSimplifiedTable>> | ((updater: FinancialSimplifiedTable | ((prev: FinancialSimplifiedTable) => FinancialSimplifiedTable)) => void);
  projects: Project[];
  leads: Lead[];
  users: UserProfile[];
  userLanguage: Language;
  currencyCode?: string | null;
  /** Settings → Billing: the VAT rates a record can carry and the one a new record starts with. */
  companyBillingSettings?: CompanyBillingSettings | null;
  onOpenProject?: (projectId: string) => void;
  onOpenClient?: (clientId: string) => void;
  /** Role access for the financial module. `edit: false` renders the view read-only. */
  access?: ModuleAccess;
}

/** How many ledger rows each scroll-in reveals. */
const MOVEMENTS_PAGE_SIZE = 40;

export const FinancialManagementView: React.FC<FinancialManagementViewProps> = ({
  financialRecords = [],
  setFinancialRecords: setFinancialRecordsRaw,
  financialCategories = [],
  setFinancialCategories,
  financialTrend = EMPTY_FINANCIAL_TREND,
  setFinancialTrend,
  financialMode = "connected",
  setFinancialMode,
  financialSimplifiedTable = {},
  setFinancialSimplifiedTable,
  projects = [],
  leads = [],
  userLanguage,
  currencyCode,
  companyBillingSettings,
  onOpenProject,
  onOpenClient,
  access = FULL_MODULE_ACCESS
}) => {
  const t = (en: string, sk: string, hu: string) =>
    userLanguage === "sk" ? sk : userLanguage === "hu" ? hu : en;
  const defaultVatRate = getDefaultVatRate(companyBillingSettings);
  const availableVatRates = getAvailableVatRates(companyBillingSettings);
  const canEdit = access.edit;
  const canDelete = access.delete;
  const setFinancialRecords: typeof setFinancialRecordsRaw = (updater) => {
    if (!canEdit) return;
    setFinancialRecordsRaw(updater);
  };
  /** The two setters above drop a write silently without edit rights. A handler
      that would then say "saved" asks here first and says it was not. */
  const refuseWithoutEdit = (): boolean => {
    if (canEdit) return false;
    (window as any).showToast?.(t(
      "You can view finances but not change them — nothing was saved.",
      "Financie môžete prezerať, ale nie meniť — nič sa neuložilo.",
      "A pénzügyeket megtekintheti, de nem módosíthatja — semmi sem lett mentve."
    ));
    return true;
  };

  const money = (v: number) => formatMoney(v, currencyCode, userLanguage);

  const movementStatusLabel = (status: FinancialStatus) => {
    switch (status) {
      case "planned": return t("Planned", "Plánované", "Tervezett");
      case "pending": return t("Pending", "Čaká na úhradu", "Fizetésre vár");
      case "paid": return t("Paid", "Uhradené", "Fizetve");
      case "partially_paid": return t("Partially Paid", "Čiastočne uhradené", "Részben fizetve");
      case "overdue": return t("Overdue", "Po splatnosti", "Lejárt");
      case "cancelled": return t("Cancelled", "Zrušené", "Törölve");
      default: return status;
    }
  };

  const movementStatusBadgeClass = (status: FinancialStatus) =>
    status === "paid"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : status === "partially_paid"
        ? "bg-sky-50 text-sky-700 border-sky-200"
        : status === "pending"
          ? "bg-amber-50 text-amber-700 border-amber-200"
          : status === "overdue"
            ? "bg-rose-50 text-rose-700 border-rose-200"
            : "bg-gray-100 text-gray-600 border-gray-200";

  const movementStatusOptions = useMemo(
    () =>
      MOVEMENT_STATUSES.map((s) => ({
        value: s,
        label: (
          <span className="inline-flex items-center gap-1.5">
            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${MOVEMENT_STATUS_DOT[s]}`} />
            <span>{movementStatusLabel(s)}</span>
          </span>
        ),
        searchText: movementStatusLabel(s)
      })),
    [userLanguage]
  );

  // Helper to parse subtab & query parameters from URL hash
  const parseFinancialUrlState = () => {
    const raw = window.location.hash.replace("#", "");
    const [pathPart, queryPart] = raw.split("?");
    const parts = (pathPart || "").split("/");
    const sub = (parts[1] || parts[0] || "").toLowerCase();

    let tab: "overview" | "table" | "movements" | "recurring" = "overview";
    if (sub === "table" || sub === "tabulka" || sub === "matrix" || sub === "overview-table" || sub === "prehlad") tab = "table";
    else if (sub === "movements" || sub === "pohyby" || sub === "transactions" || sub === "mozgasok" || sub === "incomes" || sub === "expenses") tab = "movements";
    else if (sub === "recurring" || sub === "pravidelne" || sub === "rendszeres") tab = "recurring";

    const params = new URLSearchParams(queryPart || "");
    return {
      tab,
      search: params.get("q") || "",
      scope: (params.get("scope") as "all" | "global" | "project" | "client") || "all",
      project: params.get("project") || "all",
      client: params.get("client") || "all",
      status: params.get("status") || "all",
      category: params.get("category") || "all",
    };
  };

  const initialUrlState = parseFinancialUrlState();

  // Main navigation tabs
  const [activeTab, setActiveTab] = useState<"overview" | "table" | "movements" | "recurring">(initialUrlState.tab);

  // Settings is not a tab: it is a quiet button in the header that swaps the
  // whole screen for its configuration, with one way back — the same shape as
  // Projects and Clients.
  const [showSettings, setShowSettings] = useState(false);

  // Overview Matrix Table State
  const [tableGranularity, setTableGranularity] = useState<"week" | "month" | "quarter" | "half" | "year">("month");
  const [tableYear, setTableYear] = useState<number>(new Date().getFullYear());
  const [tableValueMode, setTableValueMode] = useState<"both" | "real" | "estimated" | "total">("both");
  const [expandedCatIds, setExpandedCatIds] = useState<Set<string>>(() => new Set());
  const [tableSearchQuery, setTableSearchQuery] = useState("");

  // Simplified Mode Spreadsheet Editing State
  const [editingCell, setEditingCell] = useState<{ catId: string; colId: string } | null>(null);
  const [editingValue, setEditingValue] = useState<string>("");
  const editInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editingCell && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingCell]);

  const commitCellEdit = () => {
    if (!editingCell || !setFinancialSimplifiedTable) {
      setEditingCell(null);
      return;
    }
    const cellKey = `${editingCell.catId}:${editingCell.colId}`;
    const trimmed = editingValue.trim();
    setFinancialSimplifiedTable((prev) => {
      const next = { ...prev };
      if (trimmed) {
        next[cellKey] = trimmed;
      } else {
        delete next[cellKey];
      }
      return next;
    });
    setEditingCell(null);
  };

  const cancelCellEdit = () => {
    setEditingCell(null);
  };

  // Overview Table Category Inline Rename & Drag-and-Drop State
  const [renamingTableCatId, setRenamingTableCatId] = useState<string | null>(null);
  const [renamingTableCatDraft, setRenamingTableCatDraft] = useState("");
  const [draggedTableCatId, setDraggedTableCatId] = useState<string | null>(null);
  const [tableCatDropTarget, setTableCatDropTarget] = useState<CategoryDropTarget | null>(null);
  const draggedTableCat = useMemo(
    () => (draggedTableCatId ? financialCategories.find((c) => c.id === draggedTableCatId) ?? null : null),
    [financialCategories, draggedTableCatId]
  );

  const startTableCategoryRename = (cat: FinancialCategory) => {
    if (!canEdit) return;
    setRenamingTableCatId(cat.id);
    setRenamingTableCatDraft(cat.name);
  };
  const commitTableCategoryRename = () => {
    const id = renamingTableCatId;
    const draft = renamingTableCatDraft;
    setRenamingTableCatId(null);
    if (canEdit && id && draft.trim()) setFinancialCategories((prev) => renameCategory(prev, id, draft));
  };
  const endTableCategoryDrag = () => {
    setDraggedTableCatId(null);
    setTableCatDropTarget(null);
  };
  const handleTableCategoryDragStart = (e: React.DragEvent<HTMLElement>, id: string) => {
    if (!canEdit) return e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", id);
    setDraggedTableCatId(id);
  };
  const handleTableCategoryDragOver = (e: React.DragEvent<HTMLElement>, targetId: string | null, expectedType?: FinancialType) => {
    if (!draggedTableCatId || (expectedType && draggedTableCat?.type !== expectedType)) return;
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const drop = targetId === null
      ? resolveCategoryPointerDrop(financialCategories, draggedTableCatId, null)
      : resolveCategoryPointerDrop(financialCategories, draggedTableCatId, targetId, (e.clientY - rect.top) / Math.max(rect.height, 1), e.clientX - rect.left < 40);
    if (!drop) {
      e.dataTransfer.dropEffect = "none";
      if (tableCatDropTarget) setTableCatDropTarget(null);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (tableCatDropTarget?.targetId !== drop.targetId || tableCatDropTarget?.position !== drop.position) setTableCatDropTarget(drop);
  };
  const handleTableCategoryDrop = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const dragId = draggedTableCatId;
    const drop = tableCatDropTarget;
    endTableCategoryDrag();
    if (!canEdit || !dragId || !drop) return;
    const next = moveCategory(financialCategories, dragId, drop);
    if (!next || next === financialCategories) return;
    setFinancialCategories((prev) => moveCategory(prev, dragId, drop) ?? prev);
    if (drop.targetId && drop.position === "inside") setExpandedCatIds((prev) => new Set(prev).add(drop.targetId!));
    (window as any).showToast?.(t("Category moved", "Kategória bola presunutá", "Kategória áthelyezve"));
  };
  const handleTablePromoteCategory = (id: string) => {
    if (!canEdit) return;
    const next = promoteCategory(financialCategories, id);
    if (!next || next === financialCategories) return;
    setFinancialCategories((prev) => promoteCategory(prev, id) ?? prev);
    (window as any).showToast?.(t("Category moved outside group", "Kategória bola presunutá mimo skupiny", "Kategória áthelyezve a csoporton kívülre"));
  };

  const toggleCategoryExpand = (catId: string) => {
    setExpandedCatIds((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  };

  // A search match must always be visible, even inside a branch nobody has
  // manually expanded — otherwise a level-3 hit renders under a still-collapsed
  // level-1 row and never reaches the screen (see F18).
  useEffect(() => {
    const q = tableSearchQuery.trim().toLowerCase();
    if (!q) return;
    const toExpand = new Set<string>();
    financialCategories.forEach((cat) => {
      if (cat.name.toLowerCase().includes(q)) {
        categoryBreadcrumbs(financialCategories, cat.id)
          .slice(0, -1)
          .forEach((ancestor) => toExpand.add(ancestor.id));
      }
    });
    if (toExpand.size === 0) return;
    setExpandedCatIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      toExpand.forEach((id) => {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [tableSearchQuery, financialCategories]);

  // The Total/Net rows are deliberately never filtered by the category search
  // — they always add up to the true total — so this makes that explicit
  // instead of silently disagreeing with the (filtered) rows above them (see F18).
  const tableSearchTotalSuffix = tableSearchQuery.trim()
    ? t(" (of all categories)", " (za všetky kategórie)", " (minden kategóriára)")
    : "";



  const expandAllExpenseCategories = () => {
    const expenseCatIds = financialCategories.filter((c) => c.type === "expense").map((c) => c.id);
    setExpandedCatIds((prev) => {
      const next = new Set(prev);
      expenseCatIds.forEach((id) => next.add(id));
      return next;
    });
  };

  const collapseAllExpenseCategories = () => {
    const expenseCatIds = new Set(financialCategories.filter((c) => c.type === "expense").map((c) => c.id));
    setExpandedCatIds((prev) => {
      const next = new Set(prev);
      expenseCatIds.forEach((id) => next.delete(id));
      return next;
    });
  };

  const expandAllIncomeCategories = () => {
    const incomeCatIds = financialCategories.filter((c) => c.type === "income").map((c) => c.id);
    setExpandedCatIds((prev) => {
      const next = new Set(prev);
      incomeCatIds.forEach((id) => next.add(id));
      return next;
    });
  };

  const collapseAllIncomeCategories = () => {
    const incomeCatIds = new Set(financialCategories.filter((c) => c.type === "income").map((c) => c.id));
    setExpandedCatIds((prev) => {
      const next = new Set(prev);
      incomeCatIds.forEach((id) => next.delete(id));
      return next;
    });
  };

  const areAllExpensesExpanded = useMemo(() => {
    const expenseCatsWithChildren = financialCategories.filter(
      (c) => c.type === "expense" && financialCategories.some((sub) => sub.parentId === c.id)
    );
    if (expenseCatsWithChildren.length === 0) return false;
    return expenseCatsWithChildren.every((c) => expandedCatIds.has(c.id));
  }, [financialCategories, expandedCatIds]);

  const areAllIncomesExpanded = useMemo(() => {
    const incomeCatsWithChildren = financialCategories.filter(
      (c) => c.type === "income" && financialCategories.some((sub) => sub.parentId === c.id)
    );
    if (incomeCatsWithChildren.length === 0) return false;
    return incomeCatsWithChildren.every((c) => expandedCatIds.has(c.id));
  }, [financialCategories, expandedCatIds]);

  // Hash listener to handle browser back / forward / external deep links
  useEffect(() => {
    const handleHashChange = () => {
      const parsed = parseFinancialUrlState();
      setActiveTab(parsed.tab);
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  // Update hash when tab is switched
  const handleTabChange = (tabId: "overview" | "table" | "movements" | "recurring") => {
    setActiveTab(tabId);
    window.location.hash = tabId === "overview" ? "financial/overview" : `financial/${tabId}`;
  };

  // Modal states for Create/Edit Transaction
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isClosingModal, setIsClosingModal] = useState(false);
  const [editingRecord, setEditingRecord] = useState<FinancialRecord | null>(null);

  /**
   * One charge of a recurring rule being edited on its own — opened from the
   * movements ledger, never from the Recurring tab. `existing` is the stored
   * movement already standing in for that day, when there is one; otherwise
   * the save creates it and lists `date` in the rule's `recurringSkippedDates`.
   * The rule itself (title, category, scope, schedule) is edited only on the
   * Recurring tab.
   */
  const [editingOccurrence, setEditingOccurrence] = useState<{
    rule: FinancialRecord;
    date: string;
    existing: FinancialRecord | null;
  } | null>(null);

  // Smoothly animated close handler
  const handleCloseModal = () => {
    setIsClosingModal(true);
    setTimeout(() => {
      setIsModalOpen(false);
      setIsClosingModal(false);
      setEditingOccurrence(null);
    }, 280);
  };

  // Transaction Form fields
  const [formType, setFormType] = useState<FinancialType>("expense");
  const [formSubtype, setFormSubtype] = useState<string>("regular");
  const [formTitle, setFormTitle] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formCategoryId, setFormCategoryId] = useState("");
  const [formAmountPlanned, setFormAmountPlanned] = useState<number | "">("");
  const [formAmountReal, setFormAmountReal] = useState<number | "">("");
  const [formStatus, setFormStatus] = useState<FinancialStatus>("planned");
  const [formIssueDate, setFormIssueDate] = useState(todayLocal());
  const [formDueDate, setFormDueDate] = useState("");
  const [formPaidDate, setFormPaidDate] = useState("");
  const [formPaymentMethod, setFormPaymentMethod] = useState("bank_transfer");
  const [formScope, setFormScope] = useState<"global" | "project" | "client">("global");
  const [formProjectId, setFormProjectId] = useState("");
  const [formClientId, setFormClientId] = useState("");
  const [formInvoiceNumber, setFormInvoiceNumber] = useState("");
  const [formTaxRate, setFormTaxRate] = useState<number>(defaultVatRate);

  // Recurrence Form fields
  const [formIsRecurring, setFormIsRecurring] = useState(false);
  const [formRecurringFreq, setFormRecurringFreq] = useState<FinancialRecurringFrequency>("monthly");
  // Every N weeks / months / years. "Custom" is its own choice in the picker so
  // that the plain Weekly / Monthly / Yearly options always mean exactly that.
  const [formRecurringInterval, setFormRecurringInterval] = useState<number>(1);
  const [formRecurringCustom, setFormRecurringCustom] = useState(false);
  // The weekday, day and month a rule pays on are read off its first payment
  // date (`recurringConfigFromFirstPayment`); these keep only what one date
  // cannot say: day N or the Nth weekday, "the last" weekday (-1), and the
  // stored day of a rule on the 31st whose first payment fell on the 30th.
  const [formMonthlyType, setFormMonthlyType] = useState<"day_of_month" | "nth_weekday">("day_of_month");
  const [formDayOfMonth, setFormDayOfMonth] = useState<number | null>(null);
  const [formWeekOfMonth, setFormWeekOfMonth] = useState<number>(1); // -1 = the last
  // The rule's first payment. Prefilled with today, and the preview under it
  // lists the payments it leads to.
  const [formRecurringStartDate, setFormRecurringStartDate] = useState(todayLocal());
  // Where a run of schedule picks started, so each pick counts from there and a half-typed day (the "1" of "15") cannot push the first payment a month on.
  const pickAnchorRef = useRef<{ anchor: string; produced: string } | null>(null);
  const [formRecurringEndDate, setFormRecurringEndDate] = useState("");
  // The real planned end a pause tucks away, restored on resume — see
  // `pauseRecurringRule`. Only ever written by the "Zrušené" status shortcut
  // below; the end-date field itself is untouched by it.
  const [formRecurringPlannedEndDate, setFormRecurringPlannedEndDate] = useState<string | null>(null);
  // The day a changed recurring amount takes effect; "" = from the next charge.
  const [formAmountAppliesFrom, setFormAmountAppliesFrom] = useState("");



  // ==========================================
  // 3. MOVEMENTS TAB STATE & DATA LOGIC (TAB 3)
  // ==========================================
  const [movementsSearch, setMovementsSearch] = useState(initialUrlState.search);
  const [movementsType, setMovementsType] = useListFilter<"all" | "income" | "expense">("finance.movementsType", "all");
  const [movementsCategoryId, setMovementsCategoryId] = useState<string>(initialUrlState.category !== "all" ? initialUrlState.category : "all");
  const [movementsScope, setMovementsScope] = useState<"all" | "global" | "project" | "client">(initialUrlState.scope);
  const [movementsProjectId, setMovementsProjectId] = useState<string>(initialUrlState.project);
  const [movementsClientId, setMovementsClientId] = useState<string>(initialUrlState.client);
  const [movementsMinAmount, setMovementsMinAmount] = useState<string>("");
  const [movementsMaxAmount, setMovementsMaxAmount] = useState<string>("");
  const [movementsDatePreset, setMovementsDatePreset] = useListFilter<"all" | "this_month" | "last_month" | "this_quarter" | "this_year" | "custom">("finance.movementsDatePreset", "all");
  const [movementsStartDate, setMovementsStartDate] = useListFilter<string>("finance.movementsStart", "");
  const [movementsEndDate, setMovementsEndDate] = useListFilter<string>("finance.movementsEnd", "");
  const [movementsSortOrder, setMovementsSortOrder] = useListFilter<"desc" | "asc">("finance.movementsSort", "desc");
  const [movementsVisibleCount, setMovementsVisibleCount] = useState<number>(MOVEMENTS_PAGE_SIZE);
  // A filter seeded from the URL hash must not land hidden inside a collapsed
  // drawer — the user would see filtered results with no visible reason why.
  const [isMovementsAdvancedOpen, setIsMovementsAdvancedOpen] = useState<boolean>(
    initialUrlState.category !== "all" ||
      initialUrlState.scope !== "all" ||
      initialUrlState.project !== "all" ||
      initialUrlState.client !== "all"
  );

  // Forecast overlay: expected movements drawn into the ledger alongside the
  // real ones. A recurring rule charges forever, so the overlay only ever holds
  // a bounded window — one month to start with, widened a month per click.
  const [showFutureMovements, setShowFutureMovements] = useState<boolean>(false);
  const [futureHorizonMonths, setFutureHorizonMonths] = useState<number>(1);

  // The ledger table's wrapper, and the row under it that asks for the next page.
  const [movementsWrapRef, movementsWrapEl] = useStickyTableHead();
  const movementsSentinelRef = useRef<HTMLDivElement | null>(null);
  const [recurringWrapRef, recurringWrapEl] = useStickyTableHead();
  const [periodWrapRef, periodWrapEl] = useStickyTableHead();
  const [breakdownWrapRef, breakdownWrapEl] = useStickyTableHead();

  // Stored ledger rows the user has ticked. Forecast rows and recurring charges
  // are derived, so they are not selectable — there is no record to update.
  // The checkbox column stays hidden until the user asks for it.
  const [movementSelectMode, setMovementSelectMode] = useState(false);
  const [selectedMovementIds, setSelectedMovementIds] = useState<Set<string>>(new Set());
  const [movementBulkMenu, setMovementBulkMenu] = useState<"status" | "category" | null>(null);
  const [movementCategoryQuery, setMovementCategoryQuery] = useState("");
  const movementBulkToolbarRef = useRef<HTMLDivElement>(null);

  // Helper to get breadcrumbs for any category ID, guarded against a cyclic
  // `parentId` chain (see F14) by the shared, cycle-guarded walker.
  const getCategoryBreadcrumbs = (catId?: string | null): FinancialCategory[] =>
    catId ? categoryBreadcrumbs(financialCategories, catId) : [];

  // The day a real movement is filed under in the ledger — cash basis, the
  // same rule the trend and the overview table use (see F3), so a movement
  // cannot land in three different months across the three tabs.
  const movementLedgerDate = (rec: FinancialRecord): string => overviewRecordDate(rec);

  /**
   * Everything the filter bar asks of one ledger line, in one place.
   *
   * The real movements and the forecast overlay have to read the filters
   * identically, or a movement would drop out of one and not the other. What
   * differs between them is the date the line is filed under (the day it was
   * entered versus the day the money is expected) and the figure the value
   * range is measured against (the whole movement versus what is still
   * outstanding), so both arrive as arguments instead of being read off the
   * record.
   */
  const movementMatchesFilters = useMemo(() => {
    const query = movementsSearch.trim().toLowerCase();

    // A category filter matches the category itself and everything under it.
    // `categoryDescendantIds` is already guarded against a cyclic `parentId`
    // (see F14); it does not include the starting id itself, so it is added
    // back in here.
    let categoryIds: Set<string> | null = null;
    if (movementsCategoryId !== "all") {
      categoryIds = new Set<string>([
        movementsCategoryId,
        ...categoryDescendantIds(financialCategories, movementsCategoryId)
      ]);
    }

    // Every preset is a plain inclusive range once resolved; `-31` as an end is
    // safe because no date inside the month can sort past it.
    const now = new Date();
    const monthRange = (d: Date): { start: string; end: string } => {
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      return { start: `${ym}-01`, end: `${ym}-31` };
    };
    let range: { start: string | null; end: string | null } = { start: null, end: null };
    if (movementsDatePreset === "this_month") {
      range = monthRange(now);
    } else if (movementsDatePreset === "last_month") {
      // Anchored on the 1st: stepping the month on today's own date makes
      // "31 February" on 31 March, which JS normalises to 3 March, and the
      // preset would quietly show the current month instead of the previous one.
      range = monthRange(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    } else if (movementsDatePreset === "this_quarter") {
      const q = Math.floor(now.getMonth() / 3);
      const y = now.getFullYear();
      range = {
        start: `${y}-${String(q * 3 + 1).padStart(2, "0")}-01`,
        end: `${y}-${String(q * 3 + 3).padStart(2, "0")}-31`
      };
    } else if (movementsDatePreset === "this_year") {
      const y = now.getFullYear();
      range = { start: `${y}-01-01`, end: `${y}-12-31` };
    } else if (movementsDatePreset === "custom") {
      range = { start: movementsStartDate || null, end: movementsEndDate || null };
    }

    const min = movementsMinAmount === "" ? null : parseFloat(movementsMinAmount);
    const max = movementsMaxAmount === "" ? null : parseFloat(movementsMaxAmount);

    return (rec: FinancialRecord, dateIso: string, amount: number): boolean => {
      // 1. Search Query
      if (query) {
        const project = projects.find((p) => p.id === rec.projectId);
        const projectLead = project ? leads.find((l) => l.id === project.clientId || l.id === project.leadId) : null;
        const projectTitle = project ? (projectLead ? `${projectLead.name} (${project.id.slice(0, 8)})` : `Projekt ${project.id.slice(0, 8)}`) : "";
        const client = leads.find((l) => l.id === rec.clientId || l.id === project?.clientId || l.id === project?.leadId);
        const catBreadcrumbs = getCategoryBreadcrumbs(rec.categoryId).map((c) => c.name).join(" ");
        const hit =
          rec.title.toLowerCase().includes(query) ||
          (!!rec.description && rec.description.toLowerCase().includes(query)) ||
          (!!rec.invoiceNumber && rec.invoiceNumber.toLowerCase().includes(query)) ||
          (!!catBreadcrumbs && catBreadcrumbs.toLowerCase().includes(query)) ||
          (!!projectTitle && projectTitle.toLowerCase().includes(query)) ||
          (!!client && client.name.toLowerCase().includes(query));
        if (!hit) return false;
      }

      // 2. Type Filter (income vs expense)
      if (movementsType !== "all" && rec.type !== movementsType) return false;

      // 3. Category Filter (match self or any descendants)
      if (categoryIds && !(rec.categoryId && categoryIds.has(rec.categoryId))) return false;

      // 4. Scope / Project / Client — scope is computed once (project takes
      // priority over client, see `movementScope`), so "Client" cannot also
      // list a project record just because it carries the project's clientId.
      if (movementsScope !== "all") {
        if (movementScope(rec) !== movementsScope) return false;
        if (movementsScope === "project" && movementsProjectId !== "all" && rec.projectId !== movementsProjectId) return false;
        if (movementsScope === "client" && movementsClientId !== "all" && rec.clientId !== movementsClientId) return false;
      }

      // 5. Value Range
      if (min !== null && !isNaN(min) && amount < min) return false;
      if (max !== null && !isNaN(max) && amount > max) return false;

      // 6. Date Range / Presets
      if (range.start !== null && dateIso < range.start) return false;
      if (range.end !== null && dateIso > range.end) return false;

      return true;
    };
  }, [
    movementsSearch,
    movementsType,
    movementsCategoryId,
    movementsScope,
    movementsProjectId,
    movementsClientId,
    movementsMinAmount,
    movementsMaxAmount,
    movementsDatePreset,
    movementsStartDate,
    movementsEndDate,
    financialCategories,
    projects,
    leads
  ]);

  // Movements Filter Hook
  const filteredMovements = useMemo(() => {
    const list = financialRecords.filter((rec) => {
      // The value range is measured against the record's whole value (real +
      // estimated), the same figure `splitRecordAmounts` gives every other
      // reader, not an ad hoc "real if any, else planned" guess (see F4).
      const { real, estimated } = splitRecordAmounts(rec);
      return movementMatchesFilters(rec, movementLedgerDate(rec), real + estimated);
    });

    // 7. Chronological Sorting
    list.sort((a, b) => {
      const dateA = movementLedgerDate(a);
      const dateB = movementLedgerDate(b);
      return movementsSortOrder === "desc" ? dateB.localeCompare(dateA) : dateA.localeCompare(dateB);
    });

    return list;
  }, [financialRecords, movementMatchesFilters, movementsSortOrder]);

  // ==========================================
  // 3b. FORECAST OVERLAY — movements that have not happened yet
  // ==========================================

  // Frozen for the render, so every figure on screen is cut off at the same day.
  const forecastToday = todayLocal();

  // A rule is paused when its schedule's effective end date has already
  // passed — pausing stamps `recurringEndDate = today` rather than flipping
  // `status` (see F2 / `handleToggleRecurringActive`), and a rule paused the
  // old way, by `status` alone, reads as ended on the day it was last touched
  // (`effectiveRecurringEndDate`). This is the one place "active vs paused"
  // is decided for display.
  const isRecurringPaused = (
    rec: Pick<FinancialRecord, "recurringEndDate" | "status" | "updatedAt" | "issueDate">
  ): boolean => {
    const end = effectiveRecurringEndDate(rec);
    return !!end && end <= forecastToday;
  };

  const forecastRange = useMemo(
    () => futureWindow(forecastToday, futureHorizonMonths),
    [forecastToday, futureHorizonMonths]
  );

  // Expected movements inside the loaded window, filtered exactly like the real
  // ones. See utils/futureMovements.ts for where they come from.
  const filteredFutureMovements = useMemo(() => {
    if (!showFutureMovements) return [] as FutureMovement[];
    return projectFutureMovements(financialRecords, forecastRange.startIso, forecastRange.endIso).filter((m) =>
      movementMatchesFilters(m.record, m.date, m.amount)
    );
  }, [showFutureMovements, financialRecords, forecastRange, movementMatchesFilters]);

  // Only offer another month when widening the window would actually draw
  // something — an open-ended rule always would, a finished one never does.
  const canLoadAnotherForecastMonth = useMemo(() => {
    if (!showFutureMovements) return false;
    return hasFutureBeyond(financialRecords, forecastToday, futureHorizonMonths, (m) =>
      movementMatchesFilters(m.record, m.date, m.amount)
    );
  }, [showFutureMovements, financialRecords, forecastToday, futureHorizonMonths, movementMatchesFilters]);

  const forecastSummary = useMemo(() => futureTotals(filteredFutureMovements), [filteredFutureMovements]);

  /**
   * Records the overlay has taken over.
   *
   * An invoice issued in August and payable in October is one movement, drawn
   * on the day the money is expected — so the ledger has to stop drawing it in
   * August, or the same invoice would be counted in both months. Claims follow
   * what is actually on screen: a forecast row the filters hide leaves its
   * record exactly where it was.
   */
  const forecastClaimedIds = useMemo(() => claimedRecordIds(filteredFutureMovements), [filteredFutureMovements]);

  // ==========================================
  // 3c. PAST RECURRING CHARGES — what the rules have already charged
  // ==========================================

  // One row per charge a recurring rule has made up to and including today,
  // counted as settled — the same charges the overview table and the trend
  // count, so a month here adds up to the same figure there. Cut off at
  // `forecastToday`, the day before the overlay starts, so no charge is drawn
  // on both sides or on neither. See utils/pastRecurringCharges.ts, also for
  // how a rule's own row is drawn among its charges.
  const pastRecurring = useMemo(
    () => projectPastRecurringCharges(financialRecords, forecastToday),
    [financialRecords, forecastToday]
  );

  const filteredPastCharges = useMemo(
    () => pastRecurring.charges.filter((c) => movementMatchesFilters(c.record, c.date, c.amount)),
    [pastRecurring, movementMatchesFilters]
  );

  /** What a forecast row is derived from, in words, for its badge. */
  const forecastSourceLabel = (source: FutureMovementSource): string =>
    source === "recurring"
      ? t("Recurring", "Pravidelné", "Ismétlődő")
      : source === "due"
      ? t("Due", "Splatné", "Esedékes")
      : t("Scheduled", "Naplánované", "Ütemezett");

  // Slovak numerals agree with their noun: 1 takes the singular, 2-4 the
  // nominative plural, 5 and up the genitive.
  const skExactMonths = (n: number) => (n === 1 ? "1 mesiac" : n < 5 ? `${n} mesiace` : `${n} mesiacov`);
  const skExpected = (n: number) => (n === 1 ? "očakávaný" : n < 5 ? "očakávané" : "očakávaných");
  const skMovements = (n: number) => (n === 1 ? "pohyb" : n < 5 ? "pohyby" : "pohybov");

  /** "2 expected" / "2 očakávané" / "2 várható" — the count chip on a divider. */
  const expectedCountLabel = (n: number): string =>
    `${n} ${t("expected", skExpected(n), "várható")}`;

  const forecastHorizonLabel = (n: number): string =>
    t(`${n} month${n === 1 ? "" : "s"} ahead`, `na ${skExactMonths(n)} dopredu`, `${n} hónapra előre`);

  /** How far off a forecast row is, so a date in the table reads as a distance. */
  const daysAheadLabel = (dateIso: string): string => {
    const days = isoDaysBetween(forecastToday, dateIso);
    if (days <= 0) return t("today", "dnes", "ma");
    if (days === 1) return t("tomorrow", "zajtra", "holnap");
    return t(`in ${days} days`, `o ${days} ${days < 5 ? "dni" : "dní"}`, `${days} nap múlva`);
  };

  /**
   * Title, category and scope cells of a settled ledger line. A stored movement
   * and a charge its recurring rule made read them off the same record, so
   * both kinds of line draw them here.
   */
  const renderLedgerSourceCells = (rec: FinancialRecord) => {
    const project = projects.find((p) => p.id === rec.projectId);
    const client = leads.find((l) => l.id === rec.clientId || l.id === project?.clientId || l.id === project?.leadId);
    const catBreadcrumbs = getCategoryBreadcrumbs(rec.categoryId);
    const rootCat = catBreadcrumbs[0];
    const isExpense = rec.type === "expense";

    return (
      <>
        {/* 2. Title & Reference & Recurring Badge */}
        <td className="py-3 px-4">
          <div className="font-bold text-gray-900  flex items-center gap-1.5">
            <span className="truncate max-w-70" title={rec.title}>
              {rec.title}
            </span>
            {rec.recurringSourceId && (
              <span
                data-recurring-payment="true"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full type-overline bg-purple-50 text-purple-700 border border-purple-200 shrink-0"
                title={t(
                  "A payment of a recurring movement, edited on its own",
                  "Platba pravidelného pohybu upravená samostatne",
                  "Ismétlődő tétel külön szerkesztett fizetése"
                )}
              >
                <RefreshCw className="h-2.5 w-2.5" />
                {t("Recurring", "Pravidelné", "Ismétlődő")}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            {rec.invoiceNumber && (
              <span className="font-mono text-micro px-1.5 py-0.5 rounded bg-gray-100  text-gray-600  font-semibold">
                {rec.invoiceNumber}
              </span>
            )}
            {rec.description && (
              <span className="text-caption text-gray-400 truncate max-w-55" title={rec.description}>
                {rec.description}
              </span>
            )}
          </div>
        </td>

        {/* 3. 3-Level Category Breadcrumbs */}
        <td className="py-3 px-4">
          {catBreadcrumbs.length > 0 ? (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className="h-2 w-2 rounded-full shrink-0 shadow-2xs"
                style={{ backgroundColor: rootCat?.color || (isExpense ? "#f43f5e" : "#10b981") }}
              />
              {catBreadcrumbs.map((c, idx) => (
                <React.Fragment key={c.id}>
                  {idx > 0 && <span className="text-micro text-gray-400">›</span>}
                  <span
                    className={`text-caption ${
                      idx === catBreadcrumbs.length - 1
                        ? "font-bold text-gray-800 "
                        : "font-normal text-gray-500 "
                    }`}
                  >
                    <ListIcon kind="financialCategories" itemKey={c.id} className="mr-1" />
                    {c.name}
                  </span>
                </React.Fragment>
              ))}
            </div>
          ) : (
            <span className="text-gray-400 italic text-caption">
              {t("Uncategorized", "Bez kategórie", "Kategória nélkül")}
            </span>
          )}
        </td>

        {/* 4. Link / Scope (Project or Client or Global) */}
        <td className="py-3 px-4">
          {rec.projectId ? (
            (() => {
              const projectLead = project ? leads.find((l) => l.id === project.leadId || l.id === project.clientId) : null;
              const pName = projectLead ? `${projectLead.name}` : `Projekt ${rec.projectId.slice(0, 8)}`;
              return (
                <EntityBadge
                  entity="projects"
                  label={<span className="truncate max-w-35" title={pName}>{pName}</span>}
                  onClick={() => onOpenProject?.(rec.projectId!)}
                />
              );
            })()
          ) : rec.clientId ? (
            <EntityBadge
              entity="clients"
              label={<span className="truncate max-w-35" title={client?.name || rec.clientId}>{client?.name || rec.clientId.slice(0, 8)}</span>}
              onClick={() => onOpenClient?.(rec.clientId!)}
            />
          ) : (
            <span className="inline-flex items-center gap-1 text-caption text-gray-500 font-medium">
              <Globe className="h-3 w-3 text-gray-400 shrink-0" />
              <span>{t("Global Company", "Globálne firemné", "Globális vállalati")}</span>
            </span>
          )}
        </td>
      </>
    );
  };

  /** The recurring icon next to a ledger value: on a rule's own row and on every charge it made. */
  const renderRecurringValueIcon = (rec: FinancialRecord) => (
    <span
      className="p-1 rounded-md bg-purple-50  text-purple-600  border border-purple-200 "
      title={`${t("Recurring movement", "Pravidelný pohyb", "Rendszeres tétel")}: ${getRecurrenceDescription(rec)}`}
    >
      <RefreshCw className="h-3 w-3" />
    </span>
  );

  // Group filtered movements by Month with summary subtotals
  const groupedMovementsByMonth = useMemo(() => {
    type Group = {
      monthKey: string; // e.g. "2026-08"
      monthLabel: string; // e.g. "August 2026"
      /** Settled only — what has actually reached (or left) the account, the
       *  figure the Overview table shows as Skutočnosť. The unsettled part is
       *  shown beside it as `est:`, never added in. */
      totalIncome: number;
      totalExpense: number;
      /** Settled vs still-expected, split the same way `splitRecordAmounts` does everywhere else (see F4). */
      incomeReal: number;
      incomeEstimated: number;
      expenseReal: number;
      expenseEstimated: number;
      net: number;
      /** The forecast half of the month, kept apart so it never reads as settled. */
      expectedIncome: number;
      expectedExpense: number;
      expectedNet: number;
      forecastCount: number;
      rows: MovementLedgerRow[];
    };

    const rows: MovementLedgerRow[] = [];
    filteredMovements.forEach((rec) => {
      if (forecastClaimedIds.has(rec.id)) return;
      // A rule row that falls on one of its charge days is that charge: the
      // charge row below draws it, once.
      if (pastRecurring.claimedIds.has(rec.id)) return;
      rows.push({ kind: "record", key: rec.id, date: movementLedgerDate(rec) || "1970-01-01", record: rec });
    });
    filteredPastCharges.forEach((charge) => {
      rows.push({ kind: "charge", key: charge.id, date: charge.date, charge });
    });
    filteredFutureMovements.forEach((forecast) => {
      rows.push({ kind: "forecast", key: forecast.id, date: forecast.date, forecast });
    });

    rows.sort((a, b) =>
      movementsSortOrder === "desc" ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)
    );

    const groups: Group[] = [];
    const map = new Map<string, Group>();

    rows.forEach((row) => {
      const monthKey = row.date.slice(0, 7); // "YYYY-MM"

      let group = map.get(monthKey);
      if (!group) {
        const [yStr, mStr] = monthKey.split("-");
        const y = parseInt(yStr, 10);
        const m = parseInt(mStr, 10) - 1;
        const d = new Date(y, isNaN(m) ? 0 : m, 1);
        const monthName = d.toLocaleDateString(
          userLanguage === "sk" ? "sk-SK" : userLanguage === "hu" ? "hu-HU" : "en-GB",
          {
            month: "long",
            year: "numeric"
          }
        );
        const monthLabel = monthName.charAt(0).toUpperCase() + monthName.slice(1);

        group = {
          monthKey,
          monthLabel,
          totalIncome: 0,
          totalExpense: 0,
          incomeReal: 0,
          incomeEstimated: 0,
          expenseReal: 0,
          expenseEstimated: 0,
          net: 0,
          expectedIncome: 0,
          expectedExpense: 0,
          expectedNet: 0,
          forecastCount: 0,
          rows: []
        };
        map.set(monthKey, group);
        groups.push(group);
      }

      if (row.kind === "record" || row.kind === "charge") {
        // A past charge has happened, so all of it is settled. A rule row a
        // charge before it already covers is drawn, but adds nothing.
        const type = row.kind === "record" ? row.record.type : row.charge.type;
        const { real, estimated } =
          row.kind === "record" ? ledgerRecordSplit(row.record, pastRecurring) : { real: row.charge.amount, estimated: 0 };
        if (type === "income") {
          group.incomeReal += real;
          group.incomeEstimated += estimated;
          group.totalIncome += real;
        } else {
          group.expenseReal += real;
          group.expenseEstimated += estimated;
          group.totalExpense += real;
        }
        group.net = group.totalIncome - group.totalExpense;
      } else {
        if (row.forecast.type === "income") group.expectedIncome += row.forecast.amount;
        else group.expectedExpense += row.forecast.amount;
        group.expectedNet = group.expectedIncome - group.expectedExpense;
        group.forecastCount += 1;
      }

      group.rows.push(row);
    });

    return groups;
  }, [
    filteredMovements,
    filteredPastCharges,
    filteredFutureMovements,
    forecastClaimedIds,
    pastRecurring,
    movementsSortOrder,
    userLanguage
  ]);

  // Total summary of everything currently on the ledger, settled and expected
  // kept apart — a forecast must never be added into a figure that reads as
  // money already in the account.
  const movementsSummary = useMemo(() => {
    let income = 0;
    let expense = 0;
    let incomeReal = 0;
    let incomeEstimated = 0;
    let expenseReal = 0;
    let expenseEstimated = 0;
    let recordCount = 0;
    groupedMovementsByMonth.forEach((group) => {
      income += group.totalIncome;
      expense += group.totalExpense;
      incomeReal += group.incomeReal;
      incomeEstimated += group.incomeEstimated;
      expenseReal += group.expenseReal;
      expenseEstimated += group.expenseEstimated;
      recordCount += group.rows.length - group.forecastCount;
    });
    return {
      income,
      expense,
      // Settled vs still-expected, so the ledger's own pills can finally show
      // "Real"/"Skutočnosť" apart from "Est"/"Plán" instead of one blended
      // figure with no concept of what has actually happened (see F4).
      incomeReal,
      incomeEstimated,
      expenseReal,
      expenseEstimated,
      net: income - expense,
      count: recordCount,
      expectedIncome: forecastSummary.income,
      expectedExpense: forecastSummary.expense,
      expectedNet: forecastSummary.net,
      forecastCount: filteredFutureMovements.length,
      rowCount: recordCount + filteredFutureMovements.length
    };
  }, [groupedMovementsByMonth, forecastSummary, filteredFutureMovements.length]);

  // The page scrolls, not the ledger, so the observer watches the page scroller
  // (`main.workspace`). Re-arm after every page: the observer only reports a
  // change in visibility, so a sentinel that stays on screen (the last short
  // page) would otherwise spin forever.
  useEffect(() => {
    if (activeTab !== "movements") return;
    if (movementsVisibleCount >= movementsSummary.rowCount) return;
    const sentinel = movementsSentinelRef.current;
    const root = sentinel?.closest<HTMLElement>(".workspace");
    if (!root || !sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setMovementsVisibleCount((prev) =>
          prev < movementsSummary.rowCount ? prev + MOVEMENTS_PAGE_SIZE : prev
        );
      },
      { root, rootMargin: "300px" }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [activeTab, movementsVisibleCount, movementsSummary.rowCount, movementsWrapEl]);

  // Drop a tick when its movement has been deleted.
  useEffect(() => {
    setSelectedMovementIds((prev) => {
      if (prev.size === 0) return prev;
      const live = new Set(financialRecords.map((r) => r.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (live.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [financialRecords]);

  useEffect(() => {
    if (!movementBulkMenu) return;
    const onDown = (e: MouseEvent) => {
      if (movementBulkToolbarRef.current && !movementBulkToolbarRef.current.contains(e.target as Node)) {
        setMovementBulkMenu(null);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [movementBulkMenu]);

  const canSelectMovements = canEdit || canDelete;
  const showMovementCheckboxes = canSelectMovements && movementSelectMode;

  const exitMovementSelectMode = () => {
    setMovementSelectMode(false);
    setSelectedMovementIds(new Set());
    setMovementBulkMenu(null);
  };

  const selectableMovementIds = useMemo(() => {
    const ids: string[] = [];
    for (const group of groupedMovementsByMonth) {
      for (const row of group.rows) {
        if (row.kind === "record") ids.push(row.record.id);
      }
    }
    return ids;
  }, [groupedMovementsByMonth]);

  const selectedMovementRecords = useMemo(
    () => financialRecords.filter((r) => selectedMovementIds.has(r.id)),
    [financialRecords, selectedMovementIds]
  );

  const allSelectableMovementsSelected =
    selectableMovementIds.length > 0 && selectableMovementIds.every((id) => selectedMovementIds.has(id));
  const someSelectableMovementsSelected =
    !allSelectableMovementsSelected && selectableMovementIds.some((id) => selectedMovementIds.has(id));

  const toggleMovementIds = (ids: string[], select: boolean) => {
    setSelectedMovementIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (select) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const categoryPathLabel = (catId: string | null): string | null => {
    if (!catId) return null;
    const names = getCategoryBreadcrumbs(catId).map((c) => c.name);
    return names.length > 0 ? names.join(" > ") : null;
  };

  const handleBulkMovementStatus = (nextStatus: FinancialStatus) => {
    if (!canEdit || selectedMovementRecords.length === 0) return;
    const today = todayLocal();
    const patches = new Map<string, Partial<FinancialRecord>>();
    let skipped = 0;
    for (const rec of selectedMovementRecords) {
      if (rec.isRecurring && nextStatus === "cancelled") {
        patches.set(rec.id, pauseRecurringRule(rec, today));
        continue;
      }
      if (rec.status === nextStatus) continue;
      if (nextStatus === "paid") {
        const amountReal = rec.amountReal > 0 ? rec.amountReal : rec.amountPlanned;
        if (!(amountReal > 0)) {
          skipped += 1;
          continue;
        }
        patches.set(rec.id, {
          status: "paid",
          amountReal,
          paidDate: rec.paidDate || today,
          recurringAmountHistory: rec.isRecurring
            ? recurringAmountHistoryAfterChange(
                rec,
                { amountPlanned: rec.amountPlanned || 0, amountReal },
                lastRecurringOccurrenceOnOrBefore(rec, today)
              )
            : rec.recurringAmountHistory
        });
        continue;
      }
      patches.set(rec.id, { status: nextStatus });
    }
    if (patches.size > 0) {
      const now = new Date().toISOString();
      setFinancialRecords((prev) =>
        prev.map((r) => (patches.has(r.id) ? { ...r, ...patches.get(r.id), updatedAt: now } : r))
      );
    }
    setMovementBulkMenu(null);
    const updated = patches.size;
    (window as any).showToast?.(
      skipped > 0
        ? t(
            `${updated} updated, ${skipped} skipped — no amount to settle`,
            `${updated} zmenených, ${skipped} preskočených — nie je čo uhradiť`,
            `${updated} frissítve, ${skipped} kihagyva — nincs rendezhető összeg`
          )
        : t(
            `${updated} ${updated === 1 ? "movement updated" : "movements updated"}`,
            updated === 1 ? "1 pohyb zmenený" : updated < 5 ? `${updated} pohyby zmenené` : `${updated} pohybov zmenených`,
            `${updated} tétel frissítve`
          )
    );
  };

  const handleBulkMovementCategory = (catId: string | null) => {
    if (!canEdit || selectedMovementRecords.length === 0) return;
    const cat = catId ? financialCategories.find((c) => c.id === catId) ?? null : null;
    if (catId && !cat) return;
    const ids = new Set(
      selectedMovementRecords.filter((r) => !cat || r.type === cat.type).map((r) => r.id)
    );
    const skipped = selectedMovementRecords.length - ids.size;
    if (ids.size === 0) {
      setMovementBulkMenu(null);
      (window as any).showToast?.(
        t(
          "That category does not match the selected movements.",
          "Táto kategória nesedí k vybraným pohybom.",
          "Ez a kategória nem illik a kijelölt tételekhez."
        )
      );
      return;
    }
    const path = categoryPathLabel(catId);
    const now = new Date().toISOString();
    setFinancialRecords((prev) =>
      prev.map((r) => (ids.has(r.id) ? { ...r, categoryId: catId, categoryPath: path, updatedAt: now } : r))
    );
    setMovementBulkMenu(null);
    const updated = ids.size;
    (window as any).showToast?.(
      skipped > 0
        ? t(
            `Category set on ${updated}, ${skipped} skipped — different type`,
            `Kategória nastavená na ${updated}, ${skipped} preskočených — iný typ`,
            `Kategória beállítva ${updated} tételen, ${skipped} kihagyva — más típus`
          )
        : t(
            updated === 1 ? "Category updated" : `Category updated on ${updated} movements`,
            updated === 1 ? "Kategória zmenená" : `Kategória zmenená na ${updated} pohyboch`,
            updated === 1 ? "Kategória frissítve" : `Kategória frissítve ${updated} tételen`
          )
    );
  };

  const handleBulkDeleteMovements = () => {
    if (!canDelete || selectedMovementRecords.length === 0) return;
    const targets = selectedMovementRecords;
    const standIns = targets.filter((t) => t.recurringSourceId && t.recurringOccurrenceDate);
    const sourcesBefore = standIns
      .map((s) => financialRecords.find((r) => r.id === s.recurringSourceId))
      .filter((r): r is FinancialRecord => !!r);
    deleteRecordsWithUndo({
      collection: "financialRecords",
      allRecords: financialRecords,
      targets,
      setRecords: setFinancialRecords,
      lang: userLanguage,
      entity: "record",
      titleOf: (r) => r.title,
      onApplied: () => {
        setMovementBulkMenu(null);
        setSelectedMovementIds(new Set());
      },
      applyExtra: () => {
        if (standIns.length === 0) return;
        setFinancialRecords((prev) =>
          prev.map((r) => {
            const skips = standIns.filter((s) => s.recurringSourceId === r.id);
            if (skips.length === 0) return r;
            let next = r;
            for (const s of skips) {
              // A due payment is stored for good: deleting it deletes it, the day stays
              // skipped so it is not written again. Only a day still ahead goes back to the rule.
              if (s.recurringOccurrenceDate! > todayLocal()) {
                next = { ...next, recurringSkippedDates: unskipRecurringDate(next, s.recurringOccurrenceDate!) };
              }
            }
            return next;
          })
        );
      },
      revertExtra: () => {
        if (sourcesBefore.length === 0) return;
        const byId = new Map(sourcesBefore.map((s) => [s.id, s]));
        setFinancialRecords((prev) =>
          prev.map((r) => {
            const before = byId.get(r.id);
            return before ? { ...r, recurringSkippedDates: before.recurringSkippedDates } : r;
          })
        );
      }
    });
  };

  // Reset visible count when filters change
  useEffect(() => {
    setMovementsVisibleCount(MOVEMENTS_PAGE_SIZE);
  }, [
    movementsSearch,
    movementsType,
    movementsCategoryId,
    movementsScope,
    movementsProjectId,
    movementsClientId,
    movementsMinAmount,
    movementsMaxAmount,
    movementsDatePreset,
    movementsStartDate,
    movementsEndDate,
    movementsSortOrder,
    showFutureMovements,
    futureHorizonMonths
  ]);

  const hasActiveMovementsFilters =
    movementsSearch !== "" ||
    movementsType !== "all" ||
    movementsCategoryId !== "all" ||
    movementsScope !== "all" ||
    movementsProjectId !== "all" ||
    movementsClientId !== "all" ||
    movementsMinAmount !== "" ||
    movementsMaxAmount !== "" ||
    movementsDatePreset !== "all" ||
    movementsStartDate !== "" ||
    movementsEndDate !== "";

  const clearAllMovementsFilters = () => {
    setMovementsSearch("");
    setMovementsType("all");
    setMovementsCategoryId("all");
    setMovementsScope("all");
    setMovementsProjectId("all");
    setMovementsClientId("all");
    setMovementsMinAmount("");
    setMovementsMaxAmount("");
    setMovementsDatePreset("all");
    setMovementsStartDate("");
    setMovementsEndDate("");
  };

  // ==========================================
  // 4. RECURRING EXPENSES TAB STATE & LOGIC
  // ==========================================
  const [recurringSearch, setRecurringSearch] = useState("");
  const [recurringFreqFilter, setRecurringFreqFilter] = useListFilter<string>("finance.recurringFreq", "all");
  const [recurringStatusFilter, setRecurringStatusFilter] = useListFilter<"all" | "active" | "paused">("finance.recurringStatus", "all");
  const [recurringScopeFilter, setRecurringScopeFilter] = useListFilter<string>("finance.recurringScope", "all");

  // Helper to open modal for creating a new recurring expense
  const handleOpenCreateRecurringModal = (type: FinancialType = "expense", scope: "global" | "project" | "client" = "global") => {
    if (!canEdit) return;
    setEditingRecord(null);
    setEditingOccurrence(null);
    setFormType(type);
    setFormSubtype("expense");
    setFormTitle("");
    setFormDescription("");
    setFormCategoryId("");
    setFormAmountPlanned("");
    setFormAmountReal("");
    setFormStatus("planned");
    setFormIssueDate(todayLocal());
    setFormDueDate("");
    setFormPaidDate("");
    setFormPaymentMethod("bank_transfer");
    setFormScope(scope);
    setFormProjectId("");
    setFormClientId("");
    setFormInvoiceNumber("");
    setFormTaxRate(defaultVatRate);
    setFormIsRecurring(true);
    setFormRecurringFreq("monthly");
    setFormRecurringInterval(1);
    setFormRecurringCustom(false);
    setFormMonthlyType("day_of_month");
    setFormDayOfMonth(null);
    setFormWeekOfMonth(1);
    setFormRecurringStartDate(todayLocal());
    setFormRecurringEndDate("");
    setFormRecurringPlannedEndDate(null);
    setFormAmountAppliesFrom("");
    setIsModalOpen(true);
  };

  // Helper to duplicate a recurring expense rule
  const handleDuplicateRecurring = (rec: FinancialRecord) => {
    if (refuseWithoutEdit()) return;
    const copy: FinancialRecord = {
      ...rec,
      id: `fr-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      title: `${rec.title} (Copy)`,
      // The copy is a new rule — it never charged the original's older prices,
      // and none of its days have been replaced by a stored movement.
      recurringAmountHistory: null,
      recurringSkippedDates: null,
      recurringMaterializedThrough: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    setFinancialRecords((prev) => [copy, ...prev]);
    (window as any).showToast?.(t("Recurring movement duplicated", "Pravidelný pohyb bol skopírovaný", "Ismétlődő tétel duplikálva"));
  };

  // Helper to toggle active vs paused status.
  //
  // A pause is an end date, not a status change (see F2): flipping `status`
  // used to retroactively erase or reclassify every charge the rule had
  // already made, because the aggregation guarded on `status === "cancelled"`
  // for the whole rule. `recurringCharges` already honours `recurringEndDate`
  // exactly, so pausing only needs to stop future charges — stamp today as the
  // end date; resuming clears it. `status` is left untouched either way.
  const handleToggleRecurringActive = (recId: string) => {
    const today = todayLocal();
    setFinancialRecords((prev) =>
      prev.map((r) =>
        r.id === recId
          ? { ...r, ...toggleRecurringPause(r, today), updatedAt: new Date().toISOString() }
          : r
      )
    );
  };

  // The cadence badge: the same words as the form's frequency buttons, and
  // "Custom" for an every-N rule, whose details the description spells out.
  const getRecurrenceBadgeLabel = (rec: FinancialRecord) => {
    if (recurringInterval(rec.recurringConfig) > 1) return t("Custom", "Vlastné", "Egyéni");
    const freq = rec.recurringFrequency || "monthly";
    if (freq === "weekly") return t("Weekly", "Týždenne", "Heti");
    if (freq === "yearly") return t("Yearly", "Ročne", "Éves");
    return t("Monthly", "Mesačne", "Havi");
  };

  // Helper to compute human-readable recurrence description
  const getRecurrenceDescription = (rec: Pick<FinancialRecord, "recurringConfig" | "recurringFrequency">) => {
    const cfg = rec.recurringConfig || {};
    const freq = rec.recurringFrequency || "monthly";
    const n = recurringInterval(cfg);
    // Slovak counts 2–4 and 5+ differently: "Každé 3 mesiace", "Každých 6 mesiacov".
    const sk = (few: string, many: string) => (n < 5 ? `Každé ${n} ${few}` : `Každých ${n} ${many}`);

    if (freq === "weekly") {
      const days = [
        t("Sunday", "Nedeľa", "Vasárnap"),
        t("Monday", "Pondelok", "Hétfő"),
        t("Tuesday", "Utorok", "Kedd"),
        t("Wednesday", "Streda", "Szerda"),
        t("Thursday", "Štvrtok", "Csütörtök"),
        t("Friday", "Piatok", "Péntek"),
        t("Saturday", "Sobota", "Szombat")
      ];
      const dayName = days[cfg.dayOfWeek ?? 1];
      return n > 1
        ? t(`Every ${n} weeks on ${dayName}`, `${sk("týždne", "týždňov")} v: ${dayName}`, `Minden ${n}. héten: ${dayName}`)
        : t(`Every week on ${dayName}`, `Každý týždeň v: ${dayName}`, `Minden héten: ${dayName}`);
    }

    if (freq === "yearly") {
      // "5. novembra" / "5 November" / "november 5.": 2000 is a leap year, so 29 February reads too.
      const month = Math.min(Math.max((cfg.month ?? 1) - 1, 0), 11);
      const dayMonth = new Date(Date.UTC(2000, month, Math.min(Math.max(cfg.dayOfMonth ?? 1, 1), new Date(Date.UTC(2000, month + 1, 0)).getUTCDate())))
        .toLocaleDateString(userLanguage === "sk" ? "sk-SK" : userLanguage === "hu" ? "hu-HU" : "en-GB", {
          day: "numeric",
          month: "long",
          timeZone: "UTC"
        });
      return n > 1
        ? t(`Every ${n} years on ${dayMonth}`, `${sk("roky", "rokov")} ${dayMonth}`, `Minden ${n}. évben, ${dayMonth}`)
        : t(`Every year on ${dayMonth}`, `Každý rok ${dayMonth}`, `Minden évben, ${dayMonth}`);
    }

    if (cfg.monthlyType === "nth_weekday") {
      const ordinals = [
        t("1st", "1.", "1."),
        t("2nd", "2.", "2."),
        t("3rd", "3.", "3."),
        t("4th", "4.", "4."),
        t("Last", "Posledný", "Utolsó")
      ];
      const days = [
        t("Sunday", "Nedeľa", "Vasárnap"),
        t("Monday", "Pondelok", "Hétfő"),
        t("Tuesday", "Utorok", "Kedd"),
        t("Wednesday", "Streda", "Szerda"),
        t("Thursday", "Štvrtok", "Csütörtök"),
        t("Friday", "Piatok", "Péntek"),
        t("Saturday", "Sobota", "Szombat")
      ];
      const ord = ordinals[(cfg.weekOfMonth ?? 1) - 1] || `${cfg.weekOfMonth}.`;
      const dName = days[cfg.dayOfWeek ?? 1];
      return n > 1
        ? t(`Every ${n} months on the ${ord} ${dName}`, `${sk("mesiace", "mesiacov")} v: ${ord} ${dName}`, `Minden ${n}. hónapban: ${ord} ${dName}`)
        : t(`Monthly on the ${ord} ${dName}`, `Mesačne v: ${ord} ${dName}`, `Havonta: ${ord} ${dName}`);
    }

    const day = cfg.dayOfMonth ?? 1;
    return n > 1
      ? t(`Every ${n} months on day ${day}`, `${sk("mesiace", "mesiacov")}, ${day}. dňa`, `Minden ${n}. hónapban, ${day}. napon`)
      : t(`Monthly on day ${day}`, `Mesačne ${day}. dňa`, `Havonta ${day}. napon`);
  };

  // The rule's next charge, read off the same calendar the projections use, so
  // the date in the table is the date the cash-flow week is billed on. Null once
  // the rule has run past its end date — there is no next charge to show.
  const getNextRecurringDueDate = (rec: FinancialRecord): { dateStr: string; daysLeft: number } | null => {
    const today = todayLocal();
    // Two years ahead covers the longest plain cadence (yearly) from any
    // starting day; an every-N rule needs N times that.
    const next = recurringOccurrences(rec, today, shiftIsoDate(today, 731 * recurringInterval(rec.recurringConfig)))[0];
    if (!next) return null;
    return { dateStr: next, daysLeft: Math.max(0, isoDaysBetween(today, next)) };
  };

  // Filtered recurring records list
  const filteredRecurringRecords = useMemo(() => {
    let list = financialRecords.filter((r) => r.isRecurring);

    if (recurringSearch.trim()) {
      const q = recurringSearch.toLowerCase();
      list = list.filter((r) => {
        const catBreadcrumbs = getCategoryBreadcrumbs(r.categoryId).map((c) => c.name).join(" ");
        return (
          r.title.toLowerCase().includes(q) ||
          (r.description && r.description.toLowerCase().includes(q)) ||
          (catBreadcrumbs && catBreadcrumbs.toLowerCase().includes(q))
        );
      });
    }

    if (recurringFreqFilter !== "all") {
      list = list.filter((r) => (r.recurringFrequency || "monthly") === recurringFreqFilter);
    }

    if (recurringStatusFilter === "active") {
      list = list.filter((r) => !isRecurringPaused(r));
    } else if (recurringStatusFilter === "paused") {
      list = list.filter((r) => isRecurringPaused(r));
    }

    if (recurringScopeFilter === "global") {
      list = list.filter((r) => !r.projectId && !r.clientId);
    } else if (recurringScopeFilter === "project") {
      list = list.filter((r) => !!r.projectId);
    } else if (recurringScopeFilter === "client") {
      list = list.filter((r) => !!r.clientId);
    }

    return list;
  }, [financialRecords, recurringSearch, recurringFreqFilter, recurringStatusFilter, recurringScopeFilter, financialCategories, forecastToday]);

  // Summary KPIs for recurring overhead.
  //
  // Priced by summing `recurringCharges` over the next 12 months from today —
  // the same calendar-accurate, history- and end-date-aware math the Overview
  // Table already uses, so these cards can never disagree with the table for
  // the same rules (see F17). Reads the *filtered* list, so the cards respect
  // whatever is selected in the filter bar above them, the same as the list
  // they sit above (see F18). `activeCount` is whether a rule still has any
  // charge left in that forward window, not `status` — a rule whose
  // `recurringEndDate` has already passed contributes 0 and is no longer
  // "active", the same thing `isRecurringPaused` says for the row badge.
  const recurringMetrics = useMemo<{
    activeCount: number;
    pausedCount: number;
    totalMonthlyExpense: number;
    totalMonthlyIncome: number;
    totalAnnualExpense: number;
    totalAnnualIncome: number;
    nextUpcoming: { record: FinancialRecord; daysLeft: number; dateStr: string; amount: number } | null;
  }>(() => {
    const allRecurring = filteredRecurringRecords;
    const rangeStart = forecastToday;
    const rangeEnd = shiftIsoDate(forecastToday, 365);

    let totalAnnualExpense = 0;
    let totalAnnualIncome = 0;
    let activeCount = 0;

    allRecurring.forEach((r) => {
      // The cadence, not what is left to draw: a charge already stored today still counts.
      const total = recurringTotalInRange(recurringCadence(r), rangeStart, rangeEnd);
      if (total > 0) activeCount += 1;
      if (r.type === "income") totalAnnualIncome += total;
      else totalAnnualExpense += total;
    });

    // Find the closest upcoming recurring charge across both expense AND
    // income rules — priced at the amount that will actually be in force on
    // that date (history-aware), not a real-first snapshot of today's fields.
    let nextUpcoming: { record: FinancialRecord; daysLeft: number; dateStr: string; amount: number } | null = null;
    allRecurring.forEach((rec) => {
      const next = getNextRecurringDueDate(rec);
      if (!next) return;
      if (!nextUpcoming || next.daysLeft < nextUpcoming.daysLeft) {
        nextUpcoming = {
          record: rec,
          daysLeft: next.daysLeft,
          dateStr: next.dateStr,
          amount: recurringPlannedAmountAt(rec, next.dateStr)
        };
      }
    });

    return {
      activeCount,
      pausedCount: allRecurring.length - activeCount,
      totalMonthlyExpense: totalAnnualExpense / 12,
      totalMonthlyIncome: totalAnnualIncome / 12,
      totalAnnualExpense,
      totalAnnualIncome,
      nextUpcoming
    };
  }, [filteredRecurringRecords, forecastToday]);

  // Quick seed standard overhead templates
  const handleQuickSeedRecurringExpenses = () => {
    // Every seeded record below is an expense, so a same-named income category
    // (e.g. an income "Office services") must never win the match (see F24).
    const rentCat = financialCategories.find(c => c.type === "expense" && (c.name.includes("Nájom") || c.name.includes("Rent") || c.name.includes("Office")))?.id || null;
    const itCat = financialCategories.find(c => c.type === "expense" && (c.name.includes("Software") || c.name.includes("Hosting") || c.name.includes("IT")))?.id || null;
    const salaryCat = financialCategories.find(c => c.type === "expense" && (c.name.includes("Mzdy") || c.name.includes("Salaries") || c.name.includes("Personnel")))?.id || null;
    const accountCat = financialCategories.find(c => c.type === "expense" && (c.name.includes("Účtovníctvo") || c.name.includes("Accounting") || c.name.includes("Admin")))?.id || null;

    const templates: FinancialRecord[] = [
      {
        id: `fr-rec-${Date.now()}-1`,
        type: "expense",
        subtype: "expense",
        title: "Office Rent & Coworking Hub",
        description: "Monthly lease for central studio office and desk spaces",
        categoryId: rentCat,
        categoryPath: "Office & Rent > Coworking",
        amountPlanned: 1250,
        amountReal: 1250,
        currency: currencyCode || "EUR",
        status: "planned",
        issueDate: todayLocal(),
        isRecurring: true,
        recurringFrequency: "monthly",
        recurringConfig: { dayOfMonth: 1, monthlyType: "day_of_month" },
        recurringStartDate: todayLocal(),
        projectId: null,
        clientId: null,
        taxRate: defaultVatRate,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: `fr-rec-${Date.now()}-2`,
        type: "expense",
        subtype: "expense",
        title: "AWS Cloud & Production Servers",
        description: "Cloud database hosting, Kubernetes cluster, and S3 storage",
        categoryId: itCat,
        categoryPath: "Software & Cloud > Hosting",
        amountPlanned: 420,
        amountReal: 420,
        currency: currencyCode || "EUR",
        status: "planned",
        issueDate: todayLocal(),
        isRecurring: true,
        recurringFrequency: "monthly",
        recurringConfig: { dayOfMonth: 15, monthlyType: "day_of_month" },
        recurringStartDate: todayLocal(),
        projectId: null,
        clientId: null,
        taxRate: defaultVatRate,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: `fr-rec-${Date.now()}-3`,
        type: "expense",
        subtype: "expense",
        title: "Senior Lead Developer Retainer",
        description: "Core software engineering and architecture services",
        categoryId: salaryCat,
        categoryPath: "Salaries > Developers",
        amountPlanned: 3800,
        amountReal: 3800,
        currency: currencyCode || "EUR",
        status: "planned",
        issueDate: todayLocal(),
        isRecurring: true,
        recurringFrequency: "monthly",
        recurringConfig: { dayOfMonth: 25, monthlyType: "day_of_month" },
        recurringStartDate: todayLocal(),
        projectId: null,
        clientId: null,
        taxRate: defaultVatRate,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: `fr-rec-${Date.now()}-4`,
        type: "expense",
        subtype: "expense",
        title: "Accounting & Tax Advisory Retainer",
        description: "Monthly payroll processing, VAT filings and financial reporting",
        categoryId: accountCat,
        categoryPath: "Admin & Operations > Accounting",
        amountPlanned: 290,
        amountReal: 290,
        currency: currencyCode || "EUR",
        status: "planned",
        issueDate: todayLocal(),
        isRecurring: true,
        recurringFrequency: "monthly",
        recurringConfig: { dayOfMonth: 10, monthlyType: "day_of_month" },
        recurringStartDate: todayLocal(),
        projectId: null,
        clientId: null,
        taxRate: defaultVatRate,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    ];

    // Each one is dated on its first payment — the first day its schedule
    // charges from today — so the rule's own row is that payment, not an
    // extra one today (see `handleSaveTransaction`).
    const today = todayLocal();
    const dated = templates.map((tpl) => {
      const first = recurringOccurrences(tpl, today, shiftIsoDate(today, 400))[0] || today;
      return { ...tpl, issueDate: first, recurringStartDate: first };
    });
    setFinancialRecords((prev) => [...dated, ...prev]);
    (window as any).showToast?.(t("Added standard recurring overhead templates", "Pridané šablóny pravidelných výdavkov", "Alapértelmezett rendszeres kiadások hozzáadva"));
  };

  // State for Trend Graph interaction
  const [hoveredWeekIdx, setHoveredWeekIdx] = useState<number | null>(null);
  const [isWeeklyTableOpen, setIsWeeklyTableOpen] = useState(false);

  // Trend Graph Mode: "relative" (weekly net cash flow) vs "cumulative" (running
  // bank account balance).
  //
  // Which curve you are looking at is a per-user preference, so it lives in the
  // user's DB row and follows the account to another browser rather than being
  // stranded in this one's localStorage.
  const [trendMode, setTrendMode] = useUserPref("financialTrendMode");

  // How far forward the trend graph projects: 3, 6 or 12 months. Per user and
  // DB-backed for the same reason as trendMode above.
  const [projectionMonths, setProjectionMonths] = useUserPref("financialProjectionMonths");

  // How far back the trend graph reaches: 1, 3, 6 or 12 months.
  const [historyMonthsPref, setHistoryMonths] = useUserPref("financialHistoryMonths");
  const historySpan = historySpanFor(historyMonthsPref);
  const TREND_PAST_MONTHS = historySpan.months;
  const TREND_PAST_WEEKS = historySpan.pastWeeks;

  // Whether a payment's status can be changed straight from its ledger row. The
  // switch lives in Settings → Finance; without edit rights it is moot, since
  // there is nothing to change.
  const [inlineEditPref] = useUserPref("financialInlineEdit");
  const inlineEdit = canEdit && inlineEditPref;

  // Resolution of the trend chart: "week" (weekly buckets) vs "month" (monthly buckets).
  const [trendResolution, setTrendResolution] = useUserPref("financialTrendResolution");
  const activeResolution = trendResolution === "month" ? "month" : "week";

  // Bank balances reconciled against the real statement, one per week, keyed by
  // the week's Monday ("2026-08-17").
  //
  // Shared workspace data, not a browser setting: these anchors *define* the
  // shape of the projection curve, so a balance one person verifies has to be
  // the balance everyone sees. They used to live in localStorage, which gave
  // every browser its own chart — whoever calibrated a week saw one projection
  // and every colleague saw another, built from the default starting balance.
  const weeklyBankBalances = financialTrend.weeklyBankBalances;
  const defaultBankBalance = financialTrend.currentBankBalance ?? DEFAULT_BANK_BALANCE;

  /** Write the anchors back to the shared dataset; a no-op without edit rights. */
  const saveTrend = (weekly: Record<string, number>) => {
    if (!canEdit || !setFinancialTrend) return;
    setFinancialTrend({ ...financialTrend, weeklyBankBalances: weekly });
  };

  // Modal / Popover state for calibrating any week
  const [calibratingWeek, setCalibratingWeek] = useState<{
    startIso: string;
    weekLabel: string;
    dateRangeLabel: string;
    year: number;
    currentValue: number;
    isManual: boolean;
  } | null>(null);
  const [calibratingVal, setCalibratingVal] = useState<string>("");

  const handleOpenCalibrator = (b: {
    startIso: string;
    weekLabel: string;
    dateRangeLabel: string;
    year: number;
    cumulativeBalance: number;
    isManuallyCalibrated: boolean;
  }) => {
    if (financialMode === "simplified") {
      setActiveTab("table");
      return;
    }
    // Anchors are shared data now, so the server enforces the financial edit
    // permission on them. Opening the dialog for someone who cannot save would
    // show a change that silently never reaches anyone else.
    if (!canEdit || !setFinancialTrend) return;
    setCalibratingWeek({
      startIso: b.startIso,
      weekLabel: b.weekLabel,
      dateRangeLabel: b.dateRangeLabel,
      year: b.year,
      currentValue: b.cumulativeBalance,
      isManual: b.isManuallyCalibrated
    });
    setCalibratingVal(String(b.cumulativeBalance));
  };

  const handleSaveWeeklyCalibration = (startIso: string, val: number) => {
    const sanitized = isNaN(val) ? 0 : val;
    saveTrend({ ...weeklyBankBalances, [startIso]: sanitized });
    setCalibratingWeek(null);
  };

  const handleResetWeeklyCalibration = (startIso: string) => {
    const updated = { ...weeklyBankBalances };
    delete updated[startIso];
    saveTrend(updated);
    setCalibratingWeek(null);
  };

  const handleSetTrendMode = (mode: "relative" | "cumulative") => {
    setTrendMode(mode);
  };

  const handleSetProjectionMonths = (months: ProjectionMonths) => {
    setProjectionMonths(months);
  };

  const handleSetTrendResolution = (res: "week" | "month") => {
    setHoveredWeekIdx(null);
    setTrendResolution(res);
  };

  // Weeks/Months the forecast covers, and the width of the whole dataset:
  // past periods + the current one + the horizon's future periods.
  const projectionFutureWeeks = futureWeeksFor(projectionMonths);
  const projectionTotalWeeks = TREND_PAST_WEEKS + 1 + projectionFutureWeeks;
  const projectionTotalMonths = TREND_PAST_MONTHS + 1 + projectionMonths;

  // Weekly dataset: 4 past weeks + current week + the selected forecast horizon
  const weeklyTrendData = useMemo(() => {
    const now = new Date();

    const getISOWeek = (d: Date) => {
      const target = new Date(d.valueOf());
      const dayNr = (d.getDay() + 6) % 7;
      target.setDate(target.getDate() - dayNr + 3);
      const firstThursday = target.valueOf();
      target.setMonth(0, 1);
      if (target.getDay() !== 4) {
        target.setMonth(0, 1 + ((4 - target.getDay() + 7) % 7));
      }
      return 1 + Math.ceil((firstThursday - target.valueOf()) / 604800000);
    };

    const pad = (n: number) => String(n).padStart(2, "0");
    const toYMD = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const todayIso = toYMD(now);

    // Find Monday of current week
    const currentDay = now.getDay();
    const mondayDiff = currentDay === 0 ? -6 : 1 - currentDay;
    const currentMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + mondayDiff, 0, 0, 0, 0);

    const totalPastWeeks = TREND_PAST_WEEKS;
    const totalFutureWeeks = projectionFutureWeeks;

    const buckets: {
      index: number;
      weekNum: number;
      year: number;
      weekLabel: string;
      dateRangeLabel: string;
      startIso: string;
      endIso: string;
      isPast: boolean;
      isCurrent: boolean;
      isFuture: boolean;
      incomeReal: number;
      incomePlanned: number;
      incomeProjected: number;
      totalIncome: number;
      expenseReal: number;
      expensePlanned: number;
      expenseProjected: number;
      totalExpense: number;
      netDifference: number;
      cumulativeBalance: number;
      isManuallyCalibrated: boolean;
      manualCalibratedAmount?: number;
      items: {
        title: string;
        amount: number;
        type: "income" | "expense";
        isRecurring: boolean;
        frequency?: string;
      }[];
    }[] = [];

    for (let i = -totalPastWeeks; i <= totalFutureWeeks; i++) {
      const weekStart = new Date(currentMonday);
      weekStart.setDate(weekStart.getDate() + i * 7);
      weekStart.setHours(0, 0, 0, 0);

      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekEnd.getDate() + 6);
      weekEnd.setHours(23, 59, 59, 999);

      const isPast = i < 0;
      const isCurrent = i === 0;
      const isFuture = i > 0;

      const startIso = toYMD(weekStart);
      const endIso = toYMD(weekEnd);
      const weekNum = getISOWeek(weekStart);
      const weekLabel = `W${weekNum}`;
      const startStr = `${pad(weekStart.getDate())}.${pad(weekStart.getMonth() + 1)}`;
      const endStr = `${pad(weekEnd.getDate())}.${pad(weekEnd.getMonth() + 1)}`;
      const dateRangeLabel = `${startStr} - ${endStr}`;

      buckets.push({
        index: i,
        weekNum,
        year: weekStart.getFullYear(),
        weekLabel,
        dateRangeLabel,
        startIso,
        endIso,
        isPast,
        isCurrent,
        isFuture,
        incomeReal: 0,
        incomePlanned: 0,
        incomeProjected: 0,
        totalIncome: 0,
        expenseReal: 0,
        expensePlanned: 0,
        expenseProjected: 0,
        totalExpense: 0,
        netDifference: 0,
        cumulativeBalance: 0,
        isManuallyCalibrated: false,
        items: []
      });
    }

    // 1. Distribute Single (Non-recurring) Records
    financialRecords.forEach((rec) => {
      if (rec.isRecurring) return;

      // Cash basis, the same rule the ledger and the overview table use (see F3).
      const recDateStr = overviewRecordDate(rec);
      if (!recDateStr) return;

      buckets.forEach((b) => {
        if (recDateStr >= b.startIso && recDateStr <= b.endIso) {
          // Settled money is real, the rest of the plan is still expected — the
          // same split the overview table uses, so a partial payment shows its
          // paid part as real here too instead of as a plan.
          const { real, estimated } = splitRecordAmounts(rec);

          if (rec.type === "income") {
            b.incomeReal += real;
            if (b.isFuture) b.incomeProjected += estimated;
            else b.incomePlanned += estimated;
          } else {
            b.expenseReal += real;
            if (b.isFuture) b.expenseProjected += estimated;
            else b.expensePlanned += estimated;
          }

          b.items.push({
            title: rec.title,
            amount: rec.amountPlanned || rec.amountReal,
            type: rec.type,
            isRecurring: false
          });
        }
      });
    });

    // 2. Project Recurring Movements across the weeks
    //
    // Each charge is priced at the amount that was in force on its own date, so
    // editing a rule's amount today does not rewrite the weeks already behind
    // us — see utils/recurringExpenses.ts.
    financialRecords.forEach((rec) => {
      if (!rec.isRecurring) return;
      // No `status === "cancelled"` guard here (see F2): a pause is an end
      // date (or, for a rule paused the old way, `effectiveRecurringEndDate`
      // reading `status`), and `recurringCharges` already stops charging past
      // it on its own — gating on `status` too used to erase every
      // already-elapsed charge the moment a rule was paused.

      const freq = rec.recurringFrequency || "monthly";

      buckets.forEach((b) => {
        recurringCharges(rec, b.startIso, b.endIso).forEach(({ date, amount: amt }) => {
          if (!amt) return;
          // A charge is real once its date has arrived, whatever week it
          // falls in — the same rule the overview table uses (Problem A):
          // past weeks are always settled, future weeks never are, and the
          // current week splits on the charge's own date rather than being
          // real or projected as a whole.
          const settled = isRecurringChargeSettled(date, todayIso);

          if (rec.type === "income") {
            if (settled) {
              b.incomeReal += amt;
            } else {
              b.incomeProjected += amt;
            }
          } else {
            if (settled) {
              b.expenseReal += amt;
            } else {
              b.expenseProjected += amt;
            }
          }

          b.items.push({
            title: `🔄 ${rec.title}`,
            amount: amt,
            type: rec.type,
            isRecurring: true,
            frequency: freq
          });
        });
      });

      // The rule's own row, when it precedes its schedule — the same first
      // charge the overview table counts (see `recurringOwnRowCharge`).
      const ownRow = recurringOwnRowCharge(rec);
      const ownBucket = ownRow && buckets.find((b) => ownRow.date >= b.startIso && ownRow.date <= b.endIso);
      if (ownRow && ownBucket) {
        if (rec.type === "income") {
          ownBucket.incomeReal += ownRow.real;
          if (ownBucket.isFuture) ownBucket.incomeProjected += ownRow.estimated;
          else ownBucket.incomePlanned += ownRow.estimated;
        } else {
          ownBucket.expenseReal += ownRow.real;
          if (ownBucket.isFuture) ownBucket.expenseProjected += ownRow.estimated;
          else ownBucket.expensePlanned += ownRow.estimated;
        }
        ownBucket.items.push({
          title: `🔄 ${rec.title}`,
          amount: ownRow.real + ownRow.estimated,
          type: rec.type,
          isRecurring: true,
          frequency: freq
        });
      }
    });

    // 3. Final totals & Net Difference per week
    buckets.forEach((b) => {
      b.totalIncome = b.incomeReal + b.incomePlanned + b.incomeProjected;
      b.totalExpense = b.expenseReal + b.expensePlanned + b.expenseProjected;
      b.netDifference = b.totalIncome - b.totalExpense;
    });

    // 4. Calculate Cumulative Running Bank Account Balance across the 18 Weeks with multi-anchor support
    const explicitAnchors: number[] = [];
    buckets.forEach((b, idx) => {
      if (weeklyBankBalances[b.startIso] !== undefined) {
        b.isManuallyCalibrated = true;
        b.manualCalibratedAmount = weeklyBankBalances[b.startIso];
        b.cumulativeBalance = weeklyBankBalances[b.startIso];
        explicitAnchors.push(idx);
      } else {
        b.isManuallyCalibrated = false;
      }
    });

    const currentIdx = buckets.findIndex((b) => b.isCurrent);

    if (explicitAnchors.length === 0) {
      // Fallback: Use default starting balance anchored at current week
      const anchorIdx = currentIdx !== -1 ? currentIdx : 0;
      buckets[anchorIdx].cumulativeBalance = defaultBankBalance;

      // Forward into future weeks
      for (let i = anchorIdx + 1; i < buckets.length; i++) {
        buckets[i].cumulativeBalance = buckets[i - 1].cumulativeBalance + buckets[i].netDifference;
      }

      // Backward into past weeks
      for (let i = anchorIdx - 1; i >= 0; i--) {
        buckets[i].cumulativeBalance = buckets[i + 1].cumulativeBalance - buckets[i + 1].netDifference;
      }
    } else {
      // 1. Process backward before the earliest anchor
      const firstAnchor = explicitAnchors[0];
      for (let i = firstAnchor - 1; i >= 0; i--) {
        buckets[i].cumulativeBalance = buckets[i + 1].cumulativeBalance - buckets[i + 1].netDifference;
      }

      // 2. Process between anchors
      for (let a = 0; a < explicitAnchors.length - 1; a++) {
        const fromIdx = explicitAnchors[a];
        const toIdx = explicitAnchors[a + 1];
        for (let i = fromIdx + 1; i < toIdx; i++) {
          buckets[i].cumulativeBalance = buckets[i - 1].cumulativeBalance + buckets[i].netDifference;
        }
      }

      // 3. Process forward after the latest anchor
      const lastAnchor = explicitAnchors[explicitAnchors.length - 1];
      for (let i = lastAnchor + 1; i < buckets.length; i++) {
        buckets[i].cumulativeBalance = buckets[i - 1].cumulativeBalance + buckets[i].netDifference;
      }
    }

    return buckets;
  }, [financialRecords, weeklyBankBalances, defaultBankBalance, projectionFutureWeeks, TREND_PAST_WEEKS]);

  // Monthly dataset: TREND_PAST_MONTHS past months + current month + projectionMonths future months
  const monthlyTrendData = useMemo(() => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const toYMD = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const todayIso = toYMD(now);

    const monthNames = [
      t("Jan", "Jan", "Jan"),
      t("Feb", "Feb", "Feb"),
      t("Mar", "Mar", "Már"),
      t("Apr", "Apr", "Ápr"),
      t("May", "Máj", "Máj"),
      t("Jun", "Jún", "Jún"),
      t("Jul", "Júl", "Júl"),
      t("Aug", "Aug", "Aug"),
      t("Sep", "Sep", "Sze"),
      t("Oct", "Okt", "Okt"),
      t("Nov", "Nov", "Nov"),
      t("Dec", "Dec", "Dec")
    ];

    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();

    const buckets: {
      index: number;
      weekNum: number;
      year: number;
      weekLabel: string;
      dateRangeLabel: string;
      startIso: string;
      endIso: string;
      isPast: boolean;
      isCurrent: boolean;
      isFuture: boolean;
      incomeReal: number;
      incomePlanned: number;
      incomeProjected: number;
      totalIncome: number;
      expenseReal: number;
      expensePlanned: number;
      expenseProjected: number;
      totalExpense: number;
      netDifference: number;
      cumulativeBalance: number;
      isManuallyCalibrated: boolean;
      manualCalibratedAmount?: number;
      items: {
        title: string;
        amount: number;
        type: "income" | "expense";
        isRecurring: boolean;
        frequency?: string;
      }[];
    }[] = [];

    for (let i = -TREND_PAST_MONTHS; i <= projectionMonths; i++) {
      const monthStart = new Date(currentYear, currentMonth + i, 1, 0, 0, 0, 0);
      const monthEnd = new Date(currentYear, currentMonth + i + 1, 0, 23, 59, 59, 999);

      const isPast = i < 0;
      const isCurrent = i === 0;
      const isFuture = i > 0;

      const startIso = toYMD(monthStart);
      const endIso = toYMD(monthEnd);
      const mIdx = monthStart.getMonth();
      const yr = monthStart.getFullYear();
      const weekLabel = `${monthNames[mIdx]}`;
      const startStr = `${pad(monthStart.getDate())}.${pad(monthStart.getMonth() + 1)}`;
      const endStr = `${pad(monthEnd.getDate())}.${pad(monthEnd.getMonth() + 1)}`;
      const dateRangeLabel = `${startStr} - ${endStr}`;

      buckets.push({
        index: i,
        weekNum: mIdx + 1,
        year: yr,
        weekLabel,
        dateRangeLabel,
        startIso,
        endIso,
        isPast,
        isCurrent,
        isFuture,
        incomeReal: 0,
        incomePlanned: 0,
        incomeProjected: 0,
        totalIncome: 0,
        expenseReal: 0,
        expensePlanned: 0,
        expenseProjected: 0,
        totalExpense: 0,
        netDifference: 0,
        cumulativeBalance: 0,
        isManuallyCalibrated: false,
        items: []
      });
    }

    if (financialMode === "simplified") {
      return [];
    } else {
      // 1. Distribute Single (Non-recurring) Records
      financialRecords.forEach((rec) => {
        if (rec.isRecurring) return;

        const recDateStr = overviewRecordDate(rec);
        if (!recDateStr) return;

        buckets.forEach((b) => {
          if (recDateStr >= b.startIso && recDateStr <= b.endIso) {
            const { real, estimated } = splitRecordAmounts(rec);

            if (rec.type === "income") {
              b.incomeReal += real;
              if (b.isFuture) b.incomeProjected += estimated;
              else b.incomePlanned += estimated;
            } else {
              b.expenseReal += real;
              if (b.isFuture) b.expenseProjected += estimated;
              else b.expensePlanned += estimated;
            }

            b.items.push({
              title: rec.title,
              amount: rec.amountPlanned || rec.amountReal,
              type: rec.type,
              isRecurring: false
            });
          }
        });
      });

      // 2. Project Recurring Movements across the months
      financialRecords.forEach((rec) => {
        if (!rec.isRecurring) return;
        const freq = rec.recurringFrequency || "monthly";

        buckets.forEach((b) => {
          recurringCharges(rec, b.startIso, b.endIso).forEach(({ date, amount: amt }) => {
            if (!amt) return;
            const settled = isRecurringChargeSettled(date, todayIso);

            if (rec.type === "income") {
              if (settled) {
                b.incomeReal += amt;
              } else {
                b.incomeProjected += amt;
              }
            } else {
              if (settled) {
                b.expenseReal += amt;
              } else {
                b.expenseProjected += amt;
              }
            }

            b.items.push({
              title: `🔄 ${rec.title}`,
              amount: amt,
              type: rec.type,
              isRecurring: true,
              frequency: freq
            });
          });
        });

        const ownRow = recurringOwnRowCharge(rec);
        const ownBucket = ownRow && buckets.find((b) => ownRow.date >= b.startIso && ownRow.date <= b.endIso);
        if (ownRow && ownBucket) {
          if (rec.type === "income") {
            ownBucket.incomeReal += ownRow.real;
            if (ownBucket.isFuture) ownBucket.incomeProjected += ownRow.estimated;
            else ownBucket.incomePlanned += ownRow.estimated;
          } else {
            ownBucket.expenseReal += ownRow.real;
            if (ownBucket.isFuture) ownBucket.expenseProjected += ownRow.estimated;
            else ownBucket.expensePlanned += ownRow.estimated;
          }
          ownBucket.items.push({
            title: `🔄 ${rec.title}`,
            amount: ownRow.real + ownRow.estimated,
            type: rec.type,
            isRecurring: true,
            frequency: freq
          });
        }
      });

      // 3. Final totals & Net Difference per month
      buckets.forEach((b) => {
        b.totalIncome = b.incomeReal + b.incomePlanned + b.incomeProjected;
        b.totalExpense = b.expenseReal + b.expensePlanned + b.expenseProjected;
        b.netDifference = b.totalIncome - b.totalExpense;
      });
    }

    // 4. Calculate Cumulative Running Bank Account Balance across Months
    const explicitAnchors: number[] = [];
    buckets.forEach((b, idx) => {
      if (weeklyBankBalances[b.startIso] !== undefined) {
        b.isManuallyCalibrated = true;
        b.manualCalibratedAmount = weeklyBankBalances[b.startIso];
        b.cumulativeBalance = weeklyBankBalances[b.startIso];
        explicitAnchors.push(idx);
      } else {
        b.isManuallyCalibrated = false;
      }
    });

    const currentIdx = buckets.findIndex((b) => b.isCurrent);

    if (explicitAnchors.length === 0) {
      // Fallback: If weekly balances has an anchor for the current week, or from weeklyTrendData
      const currentWeeklyCumulative = weeklyTrendData.find((w) => w.isCurrent)?.cumulativeBalance;
      const startingBalance = currentWeeklyCumulative !== undefined ? currentWeeklyCumulative : defaultBankBalance;

      const anchorIdx = currentIdx !== -1 ? currentIdx : 0;
      buckets[anchorIdx].cumulativeBalance = startingBalance;

      // Forward into future months
      for (let i = anchorIdx + 1; i < buckets.length; i++) {
        buckets[i].cumulativeBalance = buckets[i - 1].cumulativeBalance + buckets[i].netDifference;
      }

      // Backward into past months
      for (let i = anchorIdx - 1; i >= 0; i--) {
        buckets[i].cumulativeBalance = buckets[i + 1].cumulativeBalance - buckets[i + 1].netDifference;
      }
    } else {
      // 1. Process backward before the earliest anchor
      const firstAnchor = explicitAnchors[0];
      for (let i = firstAnchor - 1; i >= 0; i--) {
        buckets[i].cumulativeBalance = buckets[i + 1].cumulativeBalance - buckets[i + 1].netDifference;
      }

      // 2. Process between anchors
      for (let a = 0; a < explicitAnchors.length - 1; a++) {
        const fromIdx = explicitAnchors[a];
        const toIdx = explicitAnchors[a + 1];
        for (let i = fromIdx + 1; i < toIdx; i++) {
          buckets[i].cumulativeBalance = buckets[i - 1].cumulativeBalance + buckets[i].netDifference;
        }
      }

      // 3. Process forward after the latest anchor
      const lastAnchor = explicitAnchors[explicitAnchors.length - 1];
      for (let i = lastAnchor + 1; i < buckets.length; i++) {
        buckets[i].cumulativeBalance = buckets[i - 1].cumulativeBalance + buckets[i].netDifference;
      }
    }

    return buckets;
  }, [financialRecords, financialCategories, financialMode, financialSimplifiedTable, weeklyBankBalances, defaultBankBalance, projectionMonths, TREND_PAST_MONTHS, userLanguage, weeklyTrendData]);

  // In Simplified Mode: dedicated 12-month pure dataset for the selected tableYear without forecast
  const simplifiedYearTrendData = useMemo(() => {
    if (financialMode !== "simplified") return [];
    const now = new Date();
    const monthNames = [
      t("Jan", "Jan", "Jan"),
      t("Feb", "Feb", "Feb"),
      t("Mar", "Mar", "Már"),
      t("Apr", "Apr", "Ápr"),
      t("May", "Máj", "Máj"),
      t("Jun", "Jún", "Jún"),
      t("Jul", "Júl", "Júl"),
      t("Aug", "Aug", "Aug"),
      t("Sep", "Sep", "Sze"),
      t("Oct", "Okt", "Okt"),
      t("Nov", "Nov", "Nov"),
      t("Dec", "Dec", "Dec")
    ];

    const pad = (n: number) => String(n).padStart(2, "0");
    const toYMD = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    const monthCols = Array.from({ length: 12 }, (_, m) => {
      const startDate = new Date(tableYear, m, 1, 0, 0, 0, 0);
      const endDate = new Date(tableYear, m + 1, 0, 23, 59, 59, 999);
      return {
        id: `${tableYear}-${pad(m + 1)}`,
        startIso: toYMD(startDate),
        endIso: toYMD(endDate),
        isFuture: false
      };
    });

    const simAgg = aggregateSimplifiedOverviewTable(financialSimplifiedTable, financialCategories, monthCols);

    let runningCumulative = 0;
    return monthCols.map((col, m) => {
      const endDate = new Date(tableYear, m + 1, 0, 23, 59, 59, 999);
      const colId = col.id;
      const totalIncome = simAgg.totalIncomesByCol[colId]?.total || 0;
      const totalExpense = simAgg.totalExpensesByCol[colId]?.total || 0;
      const netDifference = totalIncome - totalExpense;
      runningCumulative += netDifference;

      const isCurrent = now.getFullYear() === tableYear && now.getMonth() === m;
      const isPast = now.getFullYear() > tableYear || (now.getFullYear() === tableYear && now.getMonth() > m);

      const items: {
        title: string;
        amount: number;
        type: "income" | "expense";
        isRecurring: boolean;
      }[] = [];

      financialCategories.forEach((cat) => {
        const rawExpr = financialSimplifiedTable[`${cat.id}:${colId}`];
        if (rawExpr !== undefined && rawExpr !== null && String(rawExpr).trim() !== "") {
          const val = evaluateEquation(String(rawExpr));
          if (val !== null && val !== 0) {
            items.push({
              title: cat.name,
              amount: val,
              type: cat.type,
              isRecurring: false
            });
          }
        }
      });

      return {
        index: m,
        weekNum: m + 1,
        year: tableYear,
        weekLabel: monthNames[m],
        dateRangeLabel: `${pad(1)}.${pad(m + 1)} - ${pad(endDate.getDate())}.${pad(m + 1)}`,
        startIso: col.startIso,
        endIso: col.endIso,
        isPast,
        isCurrent,
        isFuture: false,
        incomeReal: totalIncome,
        incomePlanned: 0,
        incomeProjected: 0,
        totalIncome,
        expenseReal: totalExpense,
        expensePlanned: 0,
        expenseProjected: 0,
        totalExpense,
        netDifference,
        cumulativeBalance: runningCumulative,
        isManuallyCalibrated: false,
        items
      };
    });
  }, [financialMode, tableYear, financialSimplifiedTable, financialCategories, userLanguage]);

  // Active dataset for the trend visualization (either simplified year dataset, or weekly/monthly resolution)
  const trendData = financialMode === "simplified"
    ? simplifiedYearTrendData
    : (activeResolution === "month" ? monthlyTrendData : weeklyTrendData);

  // Smooth Bezier path generator for SVG plotline
  const generateSmoothPath = (pts: { x: number; y: number }[]) => {
    if (pts.length === 0) return "";
    if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;

    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i === 0 ? 0 : i - 1];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] || p2;

      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;

      d += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2.x} ${p2.y}`;
    }
    return d;
  };

  const generateAreaPath = (pts: { x: number; y: number }[], baseY: number) => {
    if (pts.length === 0) return "";
    const smooth = generateSmoothPath(pts);
    return `${smooth} L ${pts[pts.length - 1].x} ${baseY} L ${pts[0].x} ${baseY} Z`;
  };

  // Build hierarchical category helper for forms and tree view
  const categoryTree = useMemo(() => {
    const buildTree = (type: FinancialType) =>
      categoryChildren(financialCategories, type, null).map((root) => ({
        ...root,
        children: categoryChildren(financialCategories, type, root.id).map((l2) => ({
          ...l2,
          children: categoryChildren(financialCategories, type, l2.id)
        }))
      }));

    return {
      incomeTree: buildTree("income"),
      expenseTree: buildTree("expense")
    };
  }, [financialCategories]);

  // Overview Table Matrix Data Calculation Hook
  const overviewTableData = useMemo(() => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const toYMD = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const now = new Date();
    const todayIso = toYMD(now);

    // 1. Build Period Columns based on tableGranularity
    let columns: {
      id: string;
      label: string;
      subLabel?: string;
      startDate: Date;
      endDate: Date;
      startIso: string;
      endIso: string;
      isCurrent: boolean;
      isFuture: boolean;
    }[] = [];

    if (tableGranularity === "month") {
      const monthNames = [
        t("Jan", "Jan", "Jan"),
        t("Feb", "Feb", "Feb"),
        t("Mar", "Mar", "Már"),
        t("Apr", "Apr", "Ápr"),
        t("May", "Máj", "Máj"),
        t("Jun", "Jún", "Jún"),
        t("Jul", "Júl", "Júl"),
        t("Aug", "Aug", "Aug"),
        t("Sep", "Sep", "Sze"),
        t("Oct", "Okt", "Okt"),
        t("Nov", "Nov", "Nov"),
        t("Dec", "Dec", "Dec")
      ];

      columns = Array.from({ length: 12 }, (_, m) => {
        const startDate = new Date(tableYear, m, 1, 0, 0, 0, 0);
        const endDate = new Date(tableYear, m + 1, 0, 23, 59, 59, 999);
        const isCurrent = now.getFullYear() === tableYear && now.getMonth() === m;
        const isFuture = new Date(tableYear, m, 1) > now;

        return {
          id: `${tableYear}-${pad(m + 1)}`,
          label: `${monthNames[m]}`,
          subLabel: `${tableYear}`,
          startDate,
          endDate,
          startIso: toYMD(startDate),
          endIso: toYMD(endDate),
          isCurrent,
          isFuture
        };
      });
    } else if (tableGranularity === "quarter") {
      columns = [
        { id: `${tableYear}-Q1`, label: `Q1`, subLabel: t("Jan - Mar", "Jan - Mar", "Jan - Már"), startMonth: 0, endMonth: 2 },
        { id: `${tableYear}-Q2`, label: `Q2`, subLabel: t("Apr - Jun", "Apr - Jún", "Ápr - Jún"), startMonth: 3, endMonth: 5 },
        { id: `${tableYear}-Q3`, label: `Q3`, subLabel: t("Jul - Sep", "Júl - Sep", "Júl - Sze"), startMonth: 6, endMonth: 8 },
        { id: `${tableYear}-Q4`, label: `Q4`, subLabel: t("Oct - Dec", "Okt - Dec", "Okt - Dec"), startMonth: 9, endMonth: 11 }
      ].map((q) => {
        const startDate = new Date(tableYear, q.startMonth, 1, 0, 0, 0, 0);
        const endDate = new Date(tableYear, q.endMonth + 1, 0, 23, 59, 59, 999);
        const isCurrent = now >= startDate && now <= endDate;
        const isFuture = startDate > now;

        return {
          id: q.id,
          label: q.label,
          subLabel: `${q.subLabel} ${tableYear}`,
          startDate,
          endDate,
          startIso: toYMD(startDate),
          endIso: toYMD(endDate),
          isCurrent,
          isFuture
        };
      });
    } else if (tableGranularity === "half") {
      columns = [
        { id: `${tableYear}-H1`, label: `H1`, subLabel: t("Jan - Jun", "Jan - Jún", "Jan - Jún"), startMonth: 0, endMonth: 5 },
        { id: `${tableYear}-H2`, label: `H2`, subLabel: t("Jul - Dec", "Júl - Dec", "Júl - Dec"), startMonth: 6, endMonth: 11 }
      ].map((h) => {
        const startDate = new Date(tableYear, h.startMonth, 1, 0, 0, 0, 0);
        const endDate = new Date(tableYear, h.endMonth + 1, 0, 23, 59, 59, 999);
        const isCurrent = now >= startDate && now <= endDate;
        const isFuture = startDate > now;

        return {
          id: h.id,
          label: h.label,
          subLabel: `${h.subLabel} ${tableYear}`,
          startDate,
          endDate,
          startIso: toYMD(startDate),
          endIso: toYMD(endDate),
          isCurrent,
          isFuture
        };
      });
    } else if (tableGranularity === "year") {
      const years = [tableYear - 2, tableYear - 1, tableYear, tableYear + 1, tableYear + 2];
      columns = years.map((y) => {
        const startDate = new Date(y, 0, 1, 0, 0, 0, 0);
        const endDate = new Date(y, 11, 31, 23, 59, 59, 999);
        const isCurrent = now.getFullYear() === y;
        const isFuture = y > now.getFullYear();

        return {
          id: `${y}`,
          label: `${y}`,
          subLabel: t("Year", "Rok", "Év"),
          startDate,
          endDate,
          startIso: toYMD(startDate),
          endIso: toYMD(endDate),
          isCurrent,
          isFuture
        };
      });
    } else {
      // Weekly columns
      columns = weeklyTrendData.map((w) => ({
        id: w.startIso,
        label: w.weekLabel,
        subLabel: w.dateRangeLabel,
        startDate: new Date(w.startIso),
        endDate: new Date(w.endIso),
        startIso: w.startIso,
        endIso: w.endIso,
        isCurrent: w.isCurrent,
        isFuture: w.isFuture
      }));
    }

    // 2. Aggregate into the matrix
    if (financialMode === "simplified") {
      return { columns, ...aggregateSimplifiedOverviewTable(financialSimplifiedTable, financialCategories, columns) };
    }
    return { columns, ...aggregateOverviewTable(financialRecords, financialCategories, columns, todayIso) };
  }, [financialCategories, financialRecords, financialMode, financialSimplifiedTable, tableGranularity, tableYear, weeklyTrendData]);

  // Helper to render a cell value formatted by tableValueMode with distinct colors (Expense = Red, Income = Green)
  // and reduced font size for expanded child categories (Level 2 & Level 3)
  const renderTableCellValue = (
    val: { real: number; estimated: number; total: number },
    colorType: "expense" | "income" | "net" = "income",
    level: number = 1
  ) => {
    if (!val || (val.real === 0 && val.estimated === 0 && val.total === 0)) {
      return <span className="text-gray-300  font-normal select-none">—</span>;
    }

    const isExpense = colorType === "expense";
    const isIncome = colorType === "income";

    const realColorClass = isExpense
      ? "text-rose-600 "
      : isIncome
      ? "text-emerald-600 "
      : val.real >= 0
      ? "text-emerald-600 "
      : "text-rose-600 ";

    const estColorClass = isExpense
      ? "text-rose-400 "
      : isIncome
      ? "text-emerald-400 "
      : val.estimated >= 0
      ? "text-emerald-400 "
      : "text-rose-400 ";

    const totalColorClass = isExpense
      ? "text-rose-700 "
      : isIncome
      ? "text-emerald-700 "
      : val.total >= 0
      ? "text-emerald-700 "
      : "text-rose-700 ";

    // Typography size scaling: Level 1 = text-ui, Levels 2 and 3 = text-micro (weight steps down instead)
    const mainTextSize = level === 1 ? "text-ui" : level === 2 ? "text-micro" : "text-micro";
    const estTextSize = level === 1 ? "text-micro" : "text-micro";
    const mainFontWeight = level === 1 ? "font-bold" : level === 2 ? "font-semibold" : "font-medium";

    if (tableValueMode === "real") {
      return val.real !== 0 ? (
        <span className={`${mainFontWeight} ${mainTextSize} ${realColorClass}`}>{money(val.real)}</span>
      ) : (
        <span className="text-gray-300  font-normal select-none">—</span>
      );
    }

    if (tableValueMode === "estimated") {
      return val.estimated !== 0 ? (
        <span className={`font-medium ${mainTextSize} ${estColorClass}`}>{money(val.estimated)}</span>
      ) : (
        <span className="text-gray-300  font-normal select-none">—</span>
      );
    }

    if (tableValueMode === "total") {
      return <span className={`${mainFontWeight} ${mainTextSize} ${totalColorClass}`}>{money(val.total)}</span>;
    }

    // Both mode (Default): Real on top, Estimated below
    return (
      <div className="flex flex-col items-end leading-tight py-0.5">
        {val.real !== 0 ? (
          <span className={`${mainFontWeight} ${mainTextSize} ${realColorClass}`}>{money(val.real)}</span>
        ) : (
          <span className="text-gray-300  font-normal text-micro">—</span>
        )}
        {val.estimated !== 0 && (
          <span className={`${estTextSize} font-medium ${estColorClass}`}>
            est: {money(val.estimated)}
          </span>
        )}
      </div>
    );
  };

  // Helper to render recursive category rows in Overview Table Matrix
  const renderCategoryMatrixRow = (cat: any, level: number = 1, type: "expense" | "income" = "expense"): React.ReactNode => {
    const isExpanded = expandedCatIds.has(cat.id);
    const hasChildren = cat.children && cat.children.length > 0;
    const catTotal = overviewTableData.rowTotals[cat.id] || { real: 0, estimated: 0, total: 0 };

    // Search query filter: if searching, only show matching or if children match
    if (tableSearchQuery.trim()) {
      const q = tableSearchQuery.toLowerCase();
      const matchesSelf = cat.name.toLowerCase().includes(q);
      const matchesChild = cat.children?.some((c: any) => c.name.toLowerCase().includes(q) || c.children?.some((c3: any) => c3.name.toLowerCase().includes(q)));
      if (!matchesSelf && !matchesChild) return null;
    }

    const isRenamingCat = renamingTableCatId === cat.id;
    const dropPos = draggedTableCatId && tableCatDropTarget && tableCatDropTarget.targetId === cat.id ? tableCatDropTarget.position : null;
    const rowBg = level === 1 ? "bg-gray-50/60 font-bold" : level === 2 ? "bg-white text-ui font-semibold" : "bg-white text-ui font-normal text-gray-600";
    const dropCls = dropPos === "before"
      ? "shadow-[inset_0_2px_0_0_var(--entity-accent-solid)]"
      : dropPos === "after"
      ? "shadow-[inset_0_-2px_0_0_var(--entity-accent-solid)]"
      : dropPos === "inside"
      ? "!bg-entity-subtle ring-2 ring-inset ring-entity"
      : "";
    const cellCls = level === 1
      ? "bg-gray-50 font-bold text-caption text-gray-900"
      : level === 2
      ? "bg-white pl-3.5 ws-sm:pl-7 pr-1 ws-sm:pr-3 font-semibold text-micro text-gray-800"
      : "bg-white pl-5 ws-sm:pl-12 pr-1 ws-sm:pr-3 font-normal text-micro text-gray-600";

    return (
      <React.Fragment key={"cat-row-" + cat.id}>
        <tr
          data-table-category-row={cat.id}
          draggable={canEdit && !isRenamingCat && !editingCell}
          onDragStart={(e) => handleTableCategoryDragStart(e, cat.id)}
          onDragEnd={endTableCategoryDrag}
          onDragOver={(e) => handleTableCategoryDragOver(e, cat.id)}
          onDrop={handleTableCategoryDrop}
          className={`group/catrow hover:bg-gray-50 transition-colors ${rowBg} ${draggedTableCatId === cat.id ? "opacity-40" : ""} ${dropCls}`}
        >
          {/* Category Name Cell (Sticky Left with solid background and crisp right border) */}
          <td className={`w-35 min-w-35 max-w-35 ws-sm:w-80 ws-sm:min-w-80 ws-sm:max-w-80 py-1.5 ws-sm:py-2 px-1.5 ws-sm:px-3 sticky left-0 z-20 border-r-2 border-gray-200 shadow-[2px_0_4px_rgba(0,0,0,0.04)] select-none ${cellCls}`}>
            <div
              className={`flex items-center justify-between gap-1 ws-sm:gap-1.5 ${hasChildren && !isRenamingCat ? "cursor-pointer" : ""}`}
              onClick={() => { if (hasChildren && !isRenamingCat) toggleCategoryExpand(cat.id); }}
            >
              <div className="flex items-center gap-1 ws-sm:gap-1.5 min-w-0 flex-1">
                {canEdit && <GripVertical className="hidden ws-sm:block h-3 w-3 shrink-0 text-gray-300 group-hover/catrow:text-entity-text cursor-grab active:cursor-grabbing" />}
                {hasChildren ? (
                  <button type="button" className="p-0.5 text-gray-400 hover:text-gray-700 transition-transform cursor-pointer shrink-0">
                    <ChevronRight className={`h-3 w-3 ws-sm:h-3.5 ws-sm:w-3.5 transition-transform duration-150 ${isExpanded ? "rotate-90 text-purple-600" : ""}`} />
                  </button>
                ) : (
                  <span className="w-3 ws-sm:w-3.5 shrink-0" />
                )}
                {level === 1 ? (
                  <span className="h-2 w-2 ws-sm:h-2.5 ws-sm:w-2.5 rounded-full shrink-0 shadow-xs" style={{ backgroundColor: cat.color || (type === "expense" ? "#f43f5e" : "#10b981") }} />
                ) : (
                  <span className="text-gray-400 text-micro shrink-0">{level === 2 ? "↳" : "↳↳"}</span>
                )}
                {isRenamingCat && canEdit ? (
                  <input
                    autoFocus
                    type="text"
                    maxLength={150}
                    value={renamingTableCatDraft}
                    onChange={(e) => setRenamingTableCatDraft(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onBlur={commitTableCategoryRename}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        commitTableCategoryRename();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setRenamingTableCatId(null);
                      }
                    }}
                    data-testid={`table-rename-category-input-${cat.id}`}
                    className="min-w-0 flex-1 px-1.5 py-0.5 rounded border border-entity bg-white text-caption font-semibold text-gray-900 focus:outline-none focus:ring-1 focus:ring-entity-ring"
                  />
                ) : (
                  <span
                    className={`truncate max-w-21.25 ws-sm:max-w-45 ${canEdit ? "cursor-text" : ""}`}
                    title={cat.name}
                    onDoubleClick={(e) => { if (canEdit) { e.stopPropagation(); startTableCategoryRename(cat); } }}
                  >
                    {cat.name}
                  </span>
                )}
              </div>
              {canEdit && !isRenamingCat && (
                <div className="flex items-center gap-0.5 shrink-0">
                  {level > 1 && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); handleTablePromoteCategory(cat.id); }}
                      data-testid={`table-promote-category-${cat.id}`}
                      className="p-0.5 text-gray-400 hover:text-entity-text rounded cursor-pointer"
                      title={t("Move outside group (promote one level up)", "Presunúť mimo skupiny (o úroveň vyššie)", "Áthelyezés a csoporton kívülre (egy szinttel feljebb)")}
                    >
                      <CornerLeftUp className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); startTableCategoryRename(cat); }}
                    data-testid={`table-rename-category-${cat.id}`}
                    className="p-0.5 text-gray-400 hover:text-entity-text rounded cursor-pointer"
                    title={t("Rename category", "Premenovať kategóriu", "Kategória átnevezése")}
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          </td>

          {/* Period Columns */}
          {overviewTableData.columns.map((col) => {
            const cellVal = overviewTableData.cells[cat.id]?.[col.id] || { real: 0, estimated: 0, total: 0 };
            const isEditing = editingCell?.catId === cat.id && editingCell?.colId === col.id;
            const rawExpr = financialSimplifiedTable[`${cat.id}:${col.id}`];
            const isSimplified = financialMode === "simplified";
            const canEditCell = isSimplified && canEdit && !hasChildren;
            const hasFormula = Boolean(
              rawExpr && (rawExpr.includes("+") || rawExpr.includes("-") || rawExpr.includes("*") || rawExpr.includes("/") || rawExpr.startsWith("="))
            );

            return (
              <td
                key={cat.id + "-" + col.id}
                onClick={() => {
                  if (canEditCell && !isEditing) {
                    setEditingCell({ catId: cat.id, colId: col.id });
                    setEditingValue(rawExpr !== undefined ? rawExpr : cellVal.real !== 0 ? String(cellVal.real) : "");
                  }
                }}
                className={`py-1 ws-sm:py-1.5 px-2 ws-sm:px-3 text-right select-none transition-colors ${
                  col.isCurrent ? "bg-entity-subtle  border-x border-entity-border " : ""
                } ${
                  canEditCell
                    ? "cursor-pointer hover:bg-purple-50/60 hover:ring-1 hover:ring-inset hover:ring-purple-300"
                    : isSimplified && hasChildren
                    ? "cursor-default text-gray-500"
                    : ""
                }`}
                title={
                  isSimplified && hasChildren
                    ? t("Calculated from subcategories", "Vypočítané z podkategórií", "Alkategóriákból számítva")
                    : hasFormula
                    ? `= ${rawExpr}`
                    : undefined
                }
              >
                {isEditing ? (
                  <input
                    ref={editInputRef}
                    type="text"
                    value={editingValue}
                    onChange={(e) => setEditingValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitCellEdit();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        cancelCellEdit();
                      }
                    }}
                    onBlur={commitCellEdit}
                    placeholder="0"
                    className="w-full min-w-16 px-1.5 py-0.5 text-right text-caption font-bold bg-white text-gray-900 border-2 border-purple-500 rounded-lg shadow-sm focus:outline-none focus:ring-1 focus:ring-purple-400"
                  />
                ) : (
                  <div className="flex items-center justify-end gap-1">
                    {isSimplified && hasFormula && (
                      <span className="text-micro text-purple-600 font-mono font-bold select-none" title={`= ${rawExpr}`}>
                        ƒ
                      </span>
                    )}
                    {renderTableCellValue(cellVal, type, level)}
                  </div>
                )}
              </td>
            );
          })}

          {/* Row Total (Sticky Right on desktop, scrollable on mobile) */}
          <td className="py-1 ws-sm:py-1.5 px-2.5 ws-sm:px-4 text-right font-bold bg-gray-50  border-l border-gray-200  relative ws-sm:sticky ws-sm:right-0 z-20 min-w-25 ws-sm:min-w-32.5">
            {renderTableCellValue(catTotal, type, level)}
          </td>
        </tr>

        {/* Render nested children if expanded */}
        {hasChildren && isExpanded && cat.children.map((child: any) => renderCategoryMatrixRow(child, level + 1, type))}
      </React.Fragment>
    );
  };

  // The row for movements that have no usable category: none set, the category
  // deleted, or a category from the other side of the ledger. It is a level-1
  // row of its section, so what it holds is part of the section's totals and
  // cannot go missing from "Skutočnosť" just because nobody filed it yet.
  const renderUncategorizedMatrixRow = (type: "expense" | "income"): React.ReactNode => {
    const rowId = UNCATEGORIZED_ROW_ID[type];
    if (!overviewTableData.hasUncategorized[type]) return null;

    const label = t("Uncategorized", "Bez kategórie", "Kategória nélkül");
    const q = tableSearchQuery.trim().toLowerCase();
    if (q && !label.toLowerCase().includes(q)) return null;

    const rowTotal = overviewTableData.rowTotals[rowId] || { real: 0, estimated: 0, total: 0 };

    return (
      <tr
        key={"cat-row-" + rowId}
        data-uncategorized-row={type}
        className="hover:bg-gray-50  transition-colors bg-gray-50/60  font-bold"
      >
        <td className="w-35 min-w-35 max-w-35 ws-sm:w-80 ws-sm:min-w-80 ws-sm:max-w-80 py-1.5 ws-sm:py-2 px-1.5 ws-sm:px-3 sticky left-0 z-20 border-r-2 border-gray-200  shadow-[2px_0_4px_rgba(0,0,0,0.04)] select-none bg-gray-50  font-bold text-caption text-gray-500  italic">
          <div
            className="flex items-center gap-1 ws-sm:gap-1.5"
            title={t(
              "Movements without a category, or whose category no longer exists. Assign one in the Movements tab.",
              "Pohyby bez kategórie alebo s kategóriou, ktorá už neexistuje. Kategóriu im priradíte v záložke Pohyby.",
              "Kategória nélküli mozgások, vagy amelyek kategóriája már nem létezik. A Mozgások fülön rendelhet hozzájuk kategóriát."
            )}
          >
            <span className="w-3 ws-sm:w-3.5 shrink-0" />
            <span className="h-2 w-2 ws-sm:h-2.5 ws-sm:w-2.5 rounded-full shrink-0 border border-dashed border-gray-400" />
            <span className="truncate max-w-21.25 ws-sm:max-w-55">{label}</span>
          </div>
        </td>

        {overviewTableData.columns.map((col) => {
          const cellVal = overviewTableData.cells[rowId]?.[col.id] || { real: 0, estimated: 0, total: 0 };
          return (
            <td
              key={rowId + "-" + col.id}
              className={`py-1 ws-sm:py-1.5 px-2 ws-sm:px-3 text-right ${col.isCurrent ? "bg-entity-subtle  border-x border-entity-border " : ""}`}
            >
              {renderTableCellValue(cellVal, type, 1)}
            </td>
          );
        })}

        <td className="py-1 ws-sm:py-1.5 px-2.5 ws-sm:px-4 text-right font-bold bg-gray-50  border-l border-gray-200  relative ws-sm:sticky ws-sm:right-0 z-20 min-w-25 ws-sm:min-w-32.5">
          {renderTableCellValue(rowTotal, type, 1)}
        </td>
      </tr>
    );
  };

  // Switching the side of the ledger drops a category from the other side. The
  // picker only offers matching categories, but it kept whatever was already
  // selected, so an income could be saved under an expense category.
  const switchFormType = (type: FinancialType) => {
    setFormType(type);
    if (formCategoryId) {
      const cat = financialCategories.find((c) => c.id === formCategoryId);
      if (cat && cat.type !== type) setFormCategoryId("");
    }
  };

  // Header "Add new" → Income / Expense (the hook keeps the latest handler in a ref).
  useQuickAddRequest(["income", "expense"], (entity) => handleOpenCreateModal(entity === "income" ? "income" : "expense"));

  // Open Creation Modal with preset type & scope
  const handleOpenCreateModal = (type: FinancialType, defaultScope: "global" | "project" | "client" = "global") => {
    if (!canEdit) return;
    setEditingRecord(null);
    setEditingOccurrence(null);
    setFormType(type);
    setFormSubtype(type === "income" ? "invoice" : "regular");
    setFormTitle("");
    setFormDescription("");
    setFormCategoryId("");
    setFormAmountPlanned("");
    setFormAmountReal("");
    setFormStatus(type === "income" ? "pending" : "planned");
    setFormIssueDate(todayLocal());
    setFormDueDate("");
    setFormPaidDate("");
    setFormPaymentMethod("bank_transfer");
    setFormScope(defaultScope);
    setFormProjectId("");
    setFormClientId("");
    setFormInvoiceNumber(type === "income" ? `FA-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}` : "");
    setFormTaxRate(defaultVatRate);
    setFormIsRecurring(false);
    setFormRecurringFreq("monthly");
    setFormRecurringInterval(1);
    setFormRecurringCustom(false);
    setFormMonthlyType("day_of_month");
    setFormDayOfMonth(null);
    setFormWeekOfMonth(1);
    setFormRecurringStartDate(todayLocal());
    setFormRecurringEndDate("");
    setFormRecurringPlannedEndDate(null);
    setFormAmountAppliesFrom("");
    setIsModalOpen(true);
  };

  // Open Edit Modal
  const handleOpenEditModal = (rec: FinancialRecord) => {
    setEditingRecord(rec);
    setEditingOccurrence(null);
    setFormType(rec.type);
    setFormSubtype(rec.subtype || "regular");
    setFormTitle(rec.title);
    setFormDescription(rec.description || "");
    setFormCategoryId(rec.categoryId || "");
    setFormAmountPlanned(rec.amountPlanned);
    setFormAmountReal(rec.amountReal);
    setFormStatus(rec.status);
    setFormIssueDate(rec.issueDate || todayLocal());
    setFormDueDate(rec.dueDate || "");
    setFormPaidDate(rec.paidDate || "");
    setFormPaymentMethod(rec.paymentMethod || "bank_transfer");
    setFormScope(movementScope(rec));
    setFormProjectId(rec.projectId || "");
    setFormClientId(rec.clientId || "");
    setFormInvoiceNumber(rec.invoiceNumber || "");
    setFormTaxRate(rec.taxRate ?? defaultVatRate);
    setFormIsRecurring(rec.isRecurring || false);
    setFormRecurringFreq(rec.recurringFrequency || "monthly");

    const cfg = rec.recurringConfig || {};
    const interval = recurringInterval(cfg);
    setFormRecurringInterval(interval);
    setFormRecurringCustom(interval > 1);
    setFormMonthlyType(cfg.monthlyType ?? "day_of_month");
    setFormDayOfMonth(cfg.dayOfMonth ?? null);
    setFormWeekOfMonth(cfg.weekOfMonth ?? 1);
    // The form asks for the first payment, so a rule opens on the first day it
    // actually charges: an older rule started on a Thursday but set to
    // Wednesdays opens on that Wednesday. Saving it back leaves the schedule as
    // it was, because the weekday read off that date is the stored one.
    const storedStart = rec.recurringStartDate || rec.issueDate || todayLocal();
    const firstCharge = rec.isRecurring
      ? recurringOccurrences(
          { ...rec, status: "planned", recurringEndDate: null, recurringSkippedDates: null },
          storedStart,
          shiftIsoDate(storedStart, 400 * interval)
        )[0]
      : undefined;
    setFormRecurringStartDate(firstCharge || storedStart);
    setFormRecurringEndDate(rec.recurringEndDate || "");
    setFormRecurringPlannedEndDate(rec.recurringPlannedEndDate || null);
    setFormAmountAppliesFrom("");

    setIsModalOpen(true);
  };

  /**
   * Open one charge of a recurring rule for editing on its own: the day it
   * was charged, what it cost and whether it was paid — never the rule's
   * title, category, scope or schedule, which are set once on the rule and
   * edited on the Recurring tab. Saving stores a one-off movement that stands
   * in for that day and lists the day in the rule's `recurringSkippedDates`,
   * so every tab stops charging it (see utils/recurringExpenses.ts).
   */
  const handleOpenOccurrenceModal = (rule: FinancialRecord, date: string, existing: FinancialRecord | null = null) => {
    if (!canEdit) return;
    setEditingRecord(existing);
    setEditingOccurrence({ rule, date, existing });
    const base = existing || rule;
    setFormType(rule.type);
    setFormSubtype(base.subtype || "regular");
    setFormTitle(existing?.title || rule.title);
    setFormDescription(existing?.description || "");
    setFormCategoryId(base.categoryId || "");
    setFormScope(movementScope(base));
    setFormProjectId(base.projectId || "");
    setFormClientId(base.clientId || "");
    setFormInvoiceNumber(existing?.invoiceNumber || "");
    setFormTaxRate(base.taxRate ?? defaultVatRate);
    setFormPaymentMethod(base.paymentMethod || "bank_transfer");
    setFormIsRecurring(false);
    setFormAmountAppliesFrom("");

    const ownRow = recurringOwnRowCharge(rule);
    if (existing) {
      setFormAmountPlanned(existing.amountPlanned);
      setFormAmountReal(existing.amountReal);
      setFormStatus(existing.status);
      setFormIssueDate(existing.paidDate || existing.issueDate || date);
      setFormDueDate(existing.dueDate || "");
      setFormPaidDate(existing.paidDate || "");
    } else if (ownRow && ownRow.date === date) {
      // The rule's own first payment: it carries its own status and amounts.
      setFormAmountPlanned(rule.amountPlanned);
      setFormAmountReal(rule.amountReal);
      setFormStatus(rule.status);
      setFormIssueDate(rule.paidDate || rule.issueDate || date);
      setFormDueDate(rule.dueDate || "");
      setFormPaidDate(rule.paidDate || "");
    } else {
      // A charge the schedule made: priced at the amount in force that day,
      // settled once the day has arrived, still expected otherwise — exactly
      // how the ledger has been drawing it.
      const amount = recurringPlannedAmountAt(rule, date);
      const settled = isRecurringChargeSettled(date, todayLocal());
      setFormAmountPlanned(amount);
      setFormAmountReal(settled ? amount : "");
      setFormStatus(settled ? "paid" : "planned");
      setFormIssueDate(date);
      setFormDueDate("");
      setFormPaidDate(settled ? date : "");
    }
    setIsModalOpen(true);
  };

  /**
   * What the pencil on a ledger row opens. The ledger edits single movements:
   * a recurring rule's own first payment opens as that one payment, a
   * movement standing in for a rule's charge opens against its rule, and a
   * plain movement opens as itself. A rule row that is only the rule (its
   * payments are drawn as charge rows beside it) has nothing of its own to
   * edit here, so it opens the rule — the same editor the Recurring tab has.
   */
  const handleOpenLedgerRow = (rec: FinancialRecord) => {
    if (rec.recurringSourceId && rec.recurringOccurrenceDate) {
      const rule = financialRecords.find((r) => r.id === rec.recurringSourceId && r.isRecurring);
      if (rule) {
        handleOpenOccurrenceModal(rule, rec.recurringOccurrenceDate, rec);
        return;
      }
    }
    if (rec.isRecurring) {
      const ownRow = recurringOwnRowCharge(rec);
      if (ownRow) {
        handleOpenOccurrenceModal(rec, ownRow.date);
        return;
      }
    }
    handleOpenEditModal(rec);
  };

  /**
   * Save one edited charge of a recurring rule as a movement of its own. The
   * rule keeps everything it was set up with — only this day's money changes:
   * the movement carries the day, the amounts and the status, and the rule
   * lists the day among those it no longer charges.
   */
  const handleSaveOccurrence = () => {
    if (refuseWithoutEdit()) return;
    if (!editingOccurrence) return;
    const { rule, date, existing } = editingOccurrence;
    const now = new Date().toISOString();
    const day = formIssueDate || date;
    const movement: FinancialRecord = {
      id: existing?.id || `fr-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      type: rule.type,
      subtype: existing?.subtype || rule.subtype || "regular",
      title: formTitle.trim() || rule.title,
      description: formDescription.trim() || null,
      categoryId: rule.categoryId || null,
      categoryPath: rule.categoryPath || null,
      amountPlanned: Number(formAmountPlanned) || 0,
      amountReal: Number(formAmountReal) || 0,
      currency: rule.currency || currencyCode || "EUR",
      status: formStatus,
      // One day is the day of the payment: filed under it whether it is
      // settled or still open, so the row keeps the date the user typed.
      issueDate: day,
      dueDate: formDueDate || null,
      paidDate: statusNeedsRealAmount(formStatus) ? day : null,
      paymentMethod: existing?.paymentMethod || rule.paymentMethod || "bank_transfer",
      isRecurring: false,
      recurringFrequency: null,
      recurringConfig: null,
      recurringStartDate: null,
      recurringEndDate: null,
      recurringPlannedEndDate: null,
      recurringAmountHistory: null,
      recurringSkippedDates: null,
      recurringSourceId: rule.id,
      recurringOccurrenceDate: date,
      projectId: rule.projectId || null,
      clientId: rule.clientId || null,
      invoiceNumber: formInvoiceNumber.trim() || null,
      taxRate: existing?.taxRate ?? rule.taxRate ?? defaultVatRate,
      attachments: existing?.attachments || [],
      createdBy: existing?.createdBy || (window as any).ccrmCurrentUser?.email || "Admin",
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };

    setFinancialRecords((prev) => {
      const skipped = skipRecurringDate(rule, date);
      const next = prev.map((r) => (r.id === rule.id ? { ...r, recurringSkippedDates: skipped } : r));
      return next.some((r) => r.id === movement.id)
        ? next.map((r) => (r.id === movement.id ? movement : r))
        : [movement, ...next];
    });

    handleCloseModal();
    (window as any).showToast?.(
      t("Payment saved — the rule is unchanged", "Platba uložená — pravidlo zostáva bez zmeny", "Fizetés mentve — a szabály változatlan")
    );
  };

  /** The recurring rule exactly as the form currently describes it. */
  const formRecurringRule = (): RecurringRule => ({
    amountPlanned: Number(formAmountPlanned) || 0,
    amountReal: Number(formAmountReal) || 0,
    isRecurring: formIsRecurring,
    recurringFrequency: formRecurringFreq,
    recurringConfig: recurringConfigFromFirstPayment(formRecurringStartDate, formRecurringFreq, {
      monthlyType: formMonthlyType,
      lastWeekday: formWeekOfMonth === -1,
      dayOfMonth: formDayOfMonth,
      // Left out at 1 so a plain rule is stored exactly as before.
      interval: formRecurringCustom ? formRecurringInterval : 1
    }),
    recurringStartDate: formRecurringStartDate,
    recurringEndDate: formRecurringEndDate || null,
    recurringAmountHistory: editingRecord?.recurringAmountHistory || null
  });

  /**
   * The first day a changed recurring amount is in force: the date picked in
   * the form, else the rule's next charge after today, else today.
   */
  const repriceFrom = (): string =>
    formAmountAppliesFrom || nextRecurringChargeAfter(formRecurringRule(), todayLocal()) || todayLocal();

  // Save Transaction
  const handleSaveTransaction = (e: React.FormEvent) => {
    e.preventDefault();
    if (refuseWithoutEdit()) return;
    if (editingOccurrence) {
      handleSaveOccurrence();
      return;
    }
    if (!formTitle.trim()) {
      alert(t("Title is required", "Názov záznamu je povinný", "A megnevezés kitöltése kötelező"));
      return;
    }

    // Resolve category path for breadcrumb display
    let path = "";
    if (formCategoryId) {
      const cat = financialCategories.find((c) => c.id === formCategoryId);
      if (cat) {
        if (cat.level === 3 && cat.parentId) {
          const l2 = financialCategories.find((c) => c.id === cat.parentId);
          const l1 = l2?.parentId ? financialCategories.find((c) => c.id === l2.parentId) : null;
          path = [l1?.name, l2?.name, cat.name].filter(Boolean).join(" > ");
        } else if (cat.level === 2 && cat.parentId) {
          const l1 = financialCategories.find((c) => c.id === cat.parentId);
          path = [l1?.name, cat.name].filter(Boolean).join(" > ");
        } else {
          path = cat.name;
        }
      }
    }

    const recConfig = formIsRecurring ? formRecurringRule().recurringConfig : null;

    const nextAmounts = {
      amountPlanned: Number(formAmountPlanned) || 0,
      amountReal: Number(formAmountReal) || 0
    };

    // Changing what a recurring rule costs must not re-price the charges it has
    // already made: the old amount is pinned up to the day before the new one
    // takes effect — the next charge unless the form says otherwise. A one-off
    // record has nothing to pin.
    const amountHistory =
      editingRecord && editingRecord.isRecurring && formIsRecurring
        ? recurringAmountHistoryAfterChange(editingRecord, nextAmounts, repriceFrom())
        : formIsRecurring
          ? editingRecord?.recurringAmountHistory || null
          : null;

    // A rule is not a payment of its own: its payments are its schedule, the
    // first on the first-payment date. So its row is dated on that day, where
    // the first charge stands in for it (`recurringOwnRowCharge`,
    // `claimedRecordIds`) and the day counts once. An older rule whose own row
    // records money actually paid keeps that row's dates.
    const ownRowIsPayment = !!editingRecord?.isRecurring && (formStatus === "paid" || formStatus === "partially_paid");
    const datedByFirstPayment = formIsRecurring && !ownRowIsPayment;

    const recordPayload: FinancialRecord = {
      id: editingRecord?.id || `fr-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      type: formType,
      subtype: formSubtype,
      title: formTitle.trim(),
      description: formDescription.trim() || null,
      categoryId: formCategoryId || null,
      categoryPath: path || null,
      amountPlanned: nextAmounts.amountPlanned,
      amountReal: nextAmounts.amountReal,
      currency: currencyCode || "EUR",
      status: formIsRecurring && !editingRecord?.isRecurring ? "planned" : formStatus,
      issueDate: datedByFirstPayment ? formRecurringStartDate : formIssueDate,
      dueDate: datedByFirstPayment ? null : formDueDate || null,
      paidDate: datedByFirstPayment
        ? null
        : formStatus === "paid" ? (formPaidDate || todayLocal()) : (formPaidDate || null),
      paymentMethod: formPaymentMethod || "bank_transfer",
      isRecurring: formIsRecurring,
      recurringFrequency: formIsRecurring ? formRecurringFreq : null,
      recurringConfig: recConfig,
      recurringStartDate: formIsRecurring ? formRecurringStartDate : null,
      recurringEndDate: formIsRecurring ? formRecurringEndDate || null : null,
      recurringPlannedEndDate: formIsRecurring ? formRecurringPlannedEndDate || null : null,
      // The days a stored payment already stands in for. Dropping them would
      // draw each of those payments a second time from the schedule.
      recurringSkippedDates: formIsRecurring ? editingRecord?.recurringSkippedDates ?? null : null,
      // How far the rule's payments are already stored: a schedule edit must not
      // reach back past it and write those days again.
      recurringMaterializedThrough: formIsRecurring ? editingRecord?.recurringMaterializedThrough ?? null : null,
      recurringAmountHistory: amountHistory,
      projectId: formScope === "project" && formProjectId ? formProjectId : null,
      clientId: formScope === "client" && formClientId ? formClientId : (formScope === "project" && formProjectId ? (projects.find(p => p.id === formProjectId)?.clientId || projects.find(p => p.id === formProjectId)?.leadId || null) : null),
      invoiceNumber: formInvoiceNumber.trim() || null,
      taxRate: formTaxRate,
      attachments: editingRecord?.attachments || [],
      createdBy: editingRecord?.createdBy || (window as any).ccrmCurrentUser?.email || "Admin",
      createdAt: editingRecord?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    setFinancialRecords((prev) => {
      const current = prev.find((r) => r.id === recordPayload.id);
      if (current) {
        // The materializer may have stored a payment while the form was open
        // (a new day, another session): keep the rule's newest skipped days and
        // watermark, not the copy taken when the form opened.
        const merged =
          recordPayload.isRecurring && current.isRecurring
            ? {
                ...recordPayload,
                recurringSkippedDates: current.recurringSkippedDates ?? recordPayload.recurringSkippedDates ?? null,
                recurringMaterializedThrough:
                  [current.recurringMaterializedThrough, recordPayload.recurringMaterializedThrough]
                    .filter((d): d is string => !!d)
                    .sort()
                    .pop() ?? null
              }
            : recordPayload;
        return prev.map((r) => (r.id === recordPayload.id ? merged : r));
      }
      return [recordPayload, ...prev];
    });

    handleCloseModal();
    (window as any).showToast?.(t("Financial record saved!", "Finančný záznam bol uložený!", "Pénzügyi tétel mentve!"));
  };

  // ==========================================
  // INLINE PAYMENT STATUS EDITING (MOVEMENTS LEDGER)
  // ==========================================

  /**
   * The row-level status picker waiting for the settled amount. `paid` and
   * `partially_paid` both write `amountReal`, so the dropdown parks the intended
   * status here and only commits once the user confirms a number.
   */
  const [statusPrompt, setStatusPrompt] = useState<{
    record: FinancialRecord;
    nextStatus: "paid" | "partially_paid";
    amount: string;
  } | null>(null);
  const statusPromptInputRef = useRef<HTMLInputElement | null>(null);

  const patchMovement = (id: string, patch: Partial<FinancialRecord>) => {
    setFinancialRecords((prev) =>
      prev.map((r) => (r.id === id ? { ...r, ...patch, updatedAt: new Date().toISOString() } : r))
    );
  };

  const handleInlineStatusChange = (rec: FinancialRecord, nextStatus: FinancialStatus) => {
    if (!canEdit || nextStatus === rec.status) return;

    if (rec.isRecurring && nextStatus === "cancelled") {
      // "Zrušené" on a recurring rule's own row pauses the schedule instead
      // of marking the row cancelled (option A of Problem B, finance
      // consistency audit F2): the same mechanism as the pause toggle, so
      // every tab — table, trend, ledger, forecast — reads the rule as
      // stopped from today. `status` is left untouched, so this never creates
      // a new legacy-style cancelled rule.
      patchMovement(rec.id, pauseRecurringRule(rec, todayLocal()));
      (window as any).showToast?.(
        t("Recurring rule paused", "Pravidelná platba pozastavená", "Ismétlődő tétel szüneteltetve")
      );
      return;
    }

    if (statusNeedsRealAmount(nextStatus)) {
      // Fully paid defaults to the planned figure; a partial payment has no
      // sensible default, so it starts from whatever was already settled.
      const suggested =
        nextStatus === "paid"
          ? rec.amountReal > 0
            ? rec.amountReal
            : rec.amountPlanned
          : rec.amountReal > 0
            ? rec.amountReal
            : 0;
      setStatusPrompt({
        record: rec,
        nextStatus,
        amount: suggested > 0 ? String(suggested) : ""
      });
      return;
    }

    patchMovement(rec.id, { status: nextStatus });
    (window as any).showToast?.(
      t(
        `Status changed to "${movementStatusLabel(nextStatus)}"`,
        `Stav zmenený na „${movementStatusLabel(nextStatus)}“`,
        `Állapot módosítva: „${movementStatusLabel(nextStatus)}”`
      )
    );
  };

  const handleConfirmStatusAmount = (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusPrompt) return;

    const { record, nextStatus, amount } = statusPrompt;
    const parsed = parseFloat(amount.replace(",", "."));
    if (!isFinite(parsed) || parsed <= 0) {
      alert(
        t(
          "Enter the amount that was actually paid.",
          "Zadajte sumu, ktorá bola skutočne uhradená.",
          "Adja meg a tényleges fizetett összeget."
        )
      );
      statusPromptInputRef.current?.focus();
      return;
    }

    const amountReal = Math.round(parsed * 100) / 100;
    patchMovement(record.id, {
      status: nextStatus,
      amountReal,
      // This is a statement about the charge being *settled*, i.e. the last
      // occurrence on or before today — not a forward-looking price change
      // (see F1 of the derived-numbers audit). Pin the old figure to the
      // charges strictly before the one just settled.
      recurringAmountHistory: recurringAmountHistoryAfterChange(
        record,
        { amountPlanned: record.amountPlanned || 0, amountReal },
        lastRecurringOccurrenceOnOrBefore(record, todayLocal())
      ),
      // A settlement without a date would drop out of every month bucket.
      paidDate: record.paidDate || todayLocal()
    });

    setStatusPrompt(null);
    (window as any).showToast?.(
      nextStatus === "paid"
        ? t(
            `Marked as paid — ${money(amountReal)}`,
            `Označené ako uhradené — ${money(amountReal)}`,
            `Fizetettként jelölve — ${money(amountReal)}`
          )
        : t(
            `Partial payment recorded — ${money(amountReal)}`,
            `Čiastočná úhrada zaznamenaná — ${money(amountReal)}`,
            `Részleges fizetés rögzítve — ${money(amountReal)}`
          )
    );
  };

  // Delete Transaction
  const handleDeleteTransaction = (id: string) => {
    if (!canDelete) return;
    // A movement standing in for one charge of a recurring rule. A day still ahead
    // goes back to the rule (it is calculated again); a day already due stays deleted.
    const target = financialRecords.find((r) => r.id === id);
    if (!target) return;
    const standsIn = target.recurringSourceId && target.recurringOccurrenceDate ? target : null;
    const sourceBefore = standsIn ? financialRecords.find((r) => r.id === standsIn.recurringSourceId) : undefined;
    deleteRecordsWithUndo({
      collection: "financialRecords",
      allRecords: financialRecords,
      targets: [target],
      setRecords: setFinancialRecords,
      lang: userLanguage,
      entity: "record",
      titleOf: (r) => r.title,
      applyExtra: () => {
        if (!standsIn) return;
        setFinancialRecords((prev) =>
          prev.map((r) =>
            r.id === standsIn.recurringSourceId
              ? standsIn.recurringOccurrenceDate! > todayLocal()
                ? { ...r, recurringSkippedDates: unskipRecurringDate(r, standsIn.recurringOccurrenceDate!) }
                : r // a due payment is stored for good: the day stays skipped, not written again
              : r
          )
        );
      },
      revertExtra: () => {
        if (!sourceBefore) return;
        setFinancialRecords((prev) =>
          prev.map((r) =>
            r.id === sourceBefore.id ? { ...r, recurringSkippedDates: sourceBefore.recurringSkippedDates } : r
          )
        );
      },
    });
  };

  // Delete a recurring rule for good. Unlike pausing, the rule is gone — but the
  // payments it already made stay: each becomes a movement of its own first.
  const handleDeleteRecurringRule = (rule: FinancialRecord) => {
    if (!canDelete || !rule.isRecurring) return;
    // Payments the app has not written down yet (it does so as each day
    // arrives) are saved now, so deleting the rule loses none of them.
    const kept = dueChargeMovements(
      rule,
      todayLocal(),
      new Date().toISOString(),
      storedChargeKeys(financialRecords)
    ).map(detachFromRule);
    const keptIds = new Set(kept.map((r) => r.id));
    // Movements standing in for one of the rule's charges outlive it as plain ones.
    const standInsBefore = financialRecords.filter((r) => r.recurringSourceId === rule.id);
    const standInIds = new Set(standInsBefore.map((r) => r.id));
    deleteRecordsWithUndo({
      collection: "financialRecords",
      allRecords: financialRecords,
      targets: [rule],
      setRecords: setFinancialRecords,
      lang: userLanguage,
      entity: "record",
      titleOf: (r) => r.title,
      onApplied: handleCloseModal,
      applyExtra: () =>
        setFinancialRecords((prev) => [
          ...kept,
          ...prev.map((r) => (standInIds.has(r.id) ? detachFromRule(r) : r))
        ]),
      revertExtra: () =>
        setFinancialRecords((prev) =>
          prev
            .filter((r) => !keptIds.has(r.id))
            .map((r) => {
              const before = standInsBefore.find((s) => s.id === r.id);
              return before
                ? {
                    ...r,
                    recurringSourceId: before.recurringSourceId,
                    recurringOccurrenceDate: before.recurringOccurrenceDate
                  }
                : r;
            })
        )
    });
  };

  // Shared Transaction Form Fields (used in both Slideout Drawer for Edit and Center Popup for Create)
  const renderTransactionFormFields = () => {
    // Editing a rule from the Recurring tab: only what holds for every payment
    // it makes. Status and the paid amount belong to a single payment (edited
    // through `renderOccurrenceFormFields`), so they are not offered here.
    const isRuleEdit = !!editingRecord?.isRecurring;
    const today = todayLocal();

    // The recurring block: what the first payment date offers a monthly rule,
    // and the payments the form as it stands leads to.
    const firstPayment = formIsRecurring ? firstPaymentDay(formRecurringStartDate) : null;
    const weekdayName = (weekday: number) =>
      [
        t("Sunday", "nedeľa", "vasárnap"),
        t("Monday", "pondelok", "hétfő"),
        t("Tuesday", "utorok", "kedd"),
        t("Wednesday", "streda", "szerda"),
        t("Thursday", "štvrtok", "csütörtök"),
        t("Friday", "piatok", "péntek"),
        t("Saturday", "sobota", "szombat")
      ][weekday];
    // The schedule as the form stands: the pickers show it and move the first payment.
    const picked = formRecurringRule().recurringConfig ?? {};
    const pickedWeekday = String(picked.dayOfWeek ?? firstPayment?.weekday ?? 1);
    const weekdayOptions = [1, 2, 3, 4, 5, 6, 0].map((d) => ({
      value: String(d),
      label: weekdayName(d).charAt(0).toUpperCase() + weekdayName(d).slice(1)
    }));
    const monthNames = [
      t("January", "Január", "Január"), t("February", "Február", "Február"), t("March", "Marec", "Március"),
      t("April", "Apríl", "Április"), t("May", "Máj", "Május"), t("June", "Jún", "Június"),
      t("July", "Júl", "Július"), t("August", "August", "Augusztus"), t("September", "September", "Szeptember"),
      t("October", "Október", "Október"), t("November", "November", "November"), t("December", "December", "December")
    ];
    /** Move the first payment to the next day the picked schedule falls on. */
    const pickSchedule = (
      frequency: FinancialRecurringFrequency,
      config: FinancialRecurrenceConfig,
      next: { monthlyType?: "day_of_month" | "nth_weekday"; weekOfMonth?: number; dayOfMonth?: number } = {}
    ) => {
      if (next.monthlyType) setFormMonthlyType(next.monthlyType);
      if (next.weekOfMonth !== undefined) setFormWeekOfMonth(next.weekOfMonth);
      if (next.dayOfMonth !== undefined) setFormDayOfMonth(next.dayOfMonth);
      const run = pickAnchorRef.current;
      const anchor = run && run.produced === formRecurringStartDate ? run.anchor : formRecurringStartDate || today;
      const produced = firstPaymentOnOrAfter(anchor, frequency, config);
      pickAnchorRef.current = { anchor, produced };
      setFormRecurringStartDate(produced);
    };
    const dayOfMonthInput = (
      <input
        type="number"
        min="1"
        max="31"
        aria-label={t("Day of Month (1 - 31)", "Deň v mesiaci (1 - 31)", "Nap (1 - 31)")}
        value={picked.dayOfMonth ?? firstPayment?.day ?? 1}
        onChange={(e) => {
          const day = Math.min(31, Math.max(1, parseInt(e.target.value) || 1));
          pickSchedule(
            formRecurringFreq,
            formRecurringFreq === "yearly"
              ? { month: picked.month ?? 1, dayOfMonth: day }
              : { monthlyType: "day_of_month", dayOfMonth: day },
            { monthlyType: "day_of_month", dayOfMonth: day }
          );
        }}
        className="w-full px-3 py-1.5 bg-white  border border-gray-200  rounded-md text-ui font-bold focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity-border"
      />
    );
    const schedulePreview = (() => {
      if (!formIsRecurring || !formRecurringStartDate) return { dates: [] as string[], more: false };
      const span = 400 * (formRecurringCustom ? Math.max(1, formRecurringInterval) : 1);
      const dates = recurringOccurrences(
        { ...formRecurringRule(), status: "planned" },
        formRecurringStartDate,
        shiftIsoDate(formRecurringStartDate, span)
      );
      return { dates: dates.slice(0, 4), more: dates.length > 4 };
    })();
    // Same test as `isRecurringPaused`, read from the form instead of the record.
    const ruleActive = formStatus !== "cancelled" && (!formRecurringEndDate || formRecurringEndDate > today);
    const toggleRuleActive = () => {
      if (ruleActive) {
        // Pause = end today; a real planned end is tucked away (see `pauseRecurringRule`).
        setFormRecurringPlannedEndDate(formRecurringEndDate || null);
        setFormRecurringEndDate(today);
        return;
      }
      // Resume restores the planned end when it is still ahead (see `resumeRecurringRule`).
      const planned = formRecurringPlannedEndDate;
      setFormRecurringEndDate(planned && planned > today ? planned : "");
      setFormRecurringPlannedEndDate(null);
      if (formStatus === "cancelled") setFormStatus("planned");
    };

    return (
    <>
      {/* 0. Rule on/off — only when editing a rule */}
      {isRuleEdit && (
        <label
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-lg border cursor-pointer transition-colors duration-200 ${
            ruleActive ? "bg-emerald-50/60 border-emerald-200" : "bg-gray-50 border-gray-200"
          }`}
        >
          <span className="min-w-0">
            <span className="flex items-center gap-2 text-ui font-bold text-gray-800">
              <span className={`h-2 w-2 rounded-full ${ruleActive ? "bg-emerald-500" : "bg-gray-400"}`} />
              {ruleActive ? t("Active", "Aktívne", "Aktív") : t("Inactive", "Neaktívne", "Inaktív")}
            </span>
            <span className="block text-caption text-gray-500 mt-0.5">
              {ruleActive
                ? t("The rule keeps generating payments.", "Pravidlo naďalej vytvára platby.", "A szabály továbbra is létrehozza a fizetéseket.")
                : t("No further payments are generated.", "Ďalšie platby sa nevytvárajú.", "További fizetések nem jönnek létre.")}
            </span>
          </span>
          <span className="relative inline-flex shrink-0 items-center">
            <input type="checkbox" checked={ruleActive} onChange={toggleRuleActive} className="sr-only peer" />
            <span className="w-9 h-5 bg-gray-300 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-500/40 peer-checked:bg-emerald-600 transition-colors duration-200 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-transform after:duration-200 peer-checked:after:translate-x-4 peer-checked:after:border-white"></span>
          </span>
        </label>
      )}

      {/* 1. Type — income or expense */}
      <div className="grid grid-cols-2 gap-1 p-1 bg-gray-100 rounded-lg">
        <button
          type="button"
          onClick={() => {
            switchFormType("income");
            if (!formInvoiceNumber) {
              setFormInvoiceNumber(`FA-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`);
            }
          }}
          className={`h-10 rounded-md text-ui font-bold transition-all duration-150 cursor-pointer flex items-center justify-center gap-1.5 active:scale-[0.98] ${
            formType === "income" ? "bg-emerald-600 text-white shadow-sm" : "text-gray-600 hover:bg-white/70 hover:text-gray-800"
          }`}
        >
          <TrendingUp className="h-4 w-4" />
          {t("Income / Invoice", "Príjem / Faktúra", "Bevétel / Számla")}
        </button>
        <button
          type="button"
          onClick={() => switchFormType("expense")}
          className={`h-10 rounded-md text-ui font-bold transition-all duration-150 cursor-pointer flex items-center justify-center gap-1.5 active:scale-[0.98] ${
            formType === "expense" ? "bg-rose-600 text-white shadow-sm" : "text-gray-600 hover:bg-white/70 hover:text-gray-800"
          }`}
        >
          <TrendingDown className="h-4 w-4" />
          {t("Expense / Cost", "Výdavok / Náklad", "Kiadás / Költség")}
        </button>
      </div>

      {/* 2. Title & document number */}
      <div className="grid grid-cols-1 ws-sm:grid-cols-3 gap-3">
        <div className="ws-sm:col-span-2">
          <label className={FORM_LABEL}>
            {t("Title *", "Názov *", "Megnevezés *")}
          </label>
          <input
            type="text"
            required
            maxLength={255}
            value={formTitle}
            onChange={(e) => setFormTitle(e.target.value)}
            placeholder={formType === "income" ? t("e.g. Countertop supply & installation", "napr. Dodávka a montáž kuchynskej linky", "pl. Konyhapult szállítása és beépítése") : t("e.g. Material purchase, Office rent...", "napr. Nákup materiálu, Nájom skladu...", "pl. Anyagbeszerzés, Irodabérlet...")}
            className={FORM_INPUT}
          />
        </div>

        <div>
          <label className={FORM_LABEL}>
            {t("Document No.", "Číslo dokladu", "Bizonylatszám")}
          </label>
          <input
            type="text"
            value={formInvoiceNumber}
            onChange={(e) => setFormInvoiceNumber(e.target.value)}
            placeholder="FA-2026-0001"
            className={`${FORM_INPUT} font-mono`}
          />
        </div>
      </div>

      {/* 3. Category & VAT rate */}
      <div className="grid grid-cols-1 ws-sm:grid-cols-3 gap-3">
        <div className="ws-sm:col-span-2">
          <label className={FORM_LABEL}>
            {t("Category", "Kategória", "Kategória")}
          </label>
          <SearchableCategorySelect
            value={formCategoryId}
            onChange={(catId) => setFormCategoryId(catId === "all" ? "" : catId)}
            categories={financialCategories}
            filterType={formType}
            allowAll={false}
            size="md"
            placeholder={t("-- Select Category --", "-- Vyberte kategóriu --", "-- Válasszon kategóriát --")}
            t={t}
          />
        </div>
        <div>
          <label className={FORM_LABEL}>
            {t("VAT rate", "Sadzba DPH", "ÁFA-kulcs")}
          </label>
          <CustomSelect
            value={String(formTaxRate)}
            onChange={(val) => setFormTaxRate(parseFloat(val) || 0)}
            options={(availableVatRates.includes(formTaxRate) ? availableVatRates : [formTaxRate, ...availableVatRates].sort((a, b) => b - a)).map((rate) => ({
              value: String(rate),
              label: `${rate} %`
            }))}
          />
        </div>
      </div>

      {/* 4. Status & dates — a recurring rule has a first payment and an end instead, in its own block below */}
      {isRuleEdit || formIsRecurring ? null : (
      <div className="grid grid-cols-1 ws-sm:grid-cols-3 gap-3">
        <div>
          <label className={FORM_LABEL}>
            {t("Status", "Stav úhrady", "Állapot")}
          </label>
          <CustomSelect
            value={formStatus}
            onChange={(val) => {
              const newSt = val as FinancialStatus;
              if (formIsRecurring && newSt === "cancelled") {
                // "Zrušené" on a recurring row pauses it (option A of Problem
                // B): end date = today, planned end kept, `status` left as-is
                // — the same mechanism `handleInlineStatusChange` and the
                // pause toggle use, so every tab agrees on when it stopped.
                setFormRecurringPlannedEndDate(formRecurringEndDate || null);
                setFormRecurringEndDate(todayLocal());
                return;
              }
              setFormStatus(newSt);
              if (newSt === "paid" && (!formAmountReal || formAmountReal === 0) && formAmountPlanned) {
                setFormAmountReal(formAmountPlanned);
              }
            }}
            options={[
              { value: "planned", label: t("Planned / Scheduled", "Plánované", "Tervezett") },
              { value: "pending", label: t("Pending / Issued", "Čaká na úhradu", "Fizetésre vár") },
              { value: "paid", label: t("Paid / Settled", "Uhradené", "Fizetve") },
              { value: "partially_paid", label: t("Partially Paid", "Čiastočne uhradené", "Részben fizetve") },
              { value: "overdue", label: t("Overdue", "Po splatnosti", "Lejárt") },
              { value: "cancelled", label: t("Cancelled", "Zrušené", "Törölve") },
            ]}
            size="sm"
            className="h-10 !px-3.5 text-ui rounded-md"
          />
        </div>

        <div>
          <label className={FORM_LABEL}>
            {t("Issue Date *", "Dátum vystavenia *", "Kiállítás dátuma *")}
          </label>
          <input
            type="date"
            required
            value={formIssueDate}
            onChange={(e) => setFormIssueDate(e.target.value)}
            className={FORM_INPUT}
          />
        </div>

        <div>
          <label className={FORM_LABEL}>
            {t("Due Date", "Dátum splatnosti", "Esedékesség")}
          </label>
          <input
            type="date"
            value={formDueDate}
            onChange={(e) => setFormDueDate(e.target.value)}
            className={FORM_INPUT}
          />
        </div>
      </div>
      )}

      {/* 5. Amounts — planned vs actually paid (a rule only has a plan) */}
      <div className={`grid grid-cols-1 ${isRuleEdit ? "" : "sm:grid-cols-2"} gap-3 p-4 rounded-lg bg-gray-50 border border-gray-200`}>
        <div>
          <label className={`${FORM_LABEL} flex items-baseline justify-between gap-2`}>
            <span>{t("Planned Amount *", "Plánovaná suma *", "Tervezett összeg *")}</span>
            <span className="text-micro font-medium text-gray-400">{t("Budget / target", "Rozpočet / cieľ", "Költségvetés")}</span>
          </label>
          <div className="relative">
            <input
              type="number"
              step="0.01"
              required
              value={formAmountPlanned}
              onChange={(e) => {
                const next = e.target.value ? parseFloat(e.target.value) : "";
                setFormAmountPlanned(next);
                // A rule's charge is priced paid-first (`recurringChargeAmount`);
                // with the paid field hidden, a stored paid figure follows the
                // plan so the new amount actually takes effect.
                if (isRuleEdit && Number(formAmountReal) > 0) setFormAmountReal(next);
              }}
              placeholder="0.00"
              className={`${FORM_INPUT} pr-9 text-body font-bold tabular-nums`}
            />
            <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-ui font-semibold text-gray-400">€</span>
          </div>
        </div>

        {!isRuleEdit && (
        <div>
          <label className={`${FORM_LABEL} flex items-baseline justify-between gap-2`}>
            <span>{t("Paid Amount", "Skutočná suma", "Fizetett összeg")}</span>
            <span className="text-micro font-medium text-gray-400">{t("Actually settled", "Skutočne uhradené", "Ténylegesen fizetve")}</span>
          </label>
          <div className="relative">
            <input
              type="number"
              step="0.01"
              value={formAmountReal}
              onChange={(e) => setFormAmountReal(e.target.value ? parseFloat(e.target.value) : "")}
              placeholder="0.00"
              className={`${FORM_INPUT} pr-9 text-body font-bold tabular-nums`}
            />
            <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-ui font-semibold text-gray-400">€</span>
          </div>
        </div>
        )}

        {/* A price change on a recurring rule only ever moves forward — say so
            before the user saves, so nobody expects the past to follow. */}
        {(() => {
          if (!editingRecord?.isRecurring || !formIsRecurring) return null;

          // What a charge is worth before and after this edit — the same figure
          // the forecasts price with, so the hint only speaks up when they move.
          const previousAmount = recurringChargeAmount({
            amountPlanned: Number(editingRecord.amountPlanned) || 0,
            amountReal: Number(editingRecord.amountReal) || 0
          });
          const nextPair = {
            amountPlanned: Number(formAmountPlanned) || 0,
            amountReal: Number(formAmountReal) || 0
          };
          const nextAmount = recurringChargeAmount(nextPair);
          const history = editingRecord.recurringAmountHistory || [];
          const appliesFromIso = repriceFrom();
          const lastChargedIso = shiftIsoDate(appliesFromIso, -1);

          const amountMoved = Math.round(nextAmount * 100) !== Math.round(previousAmount * 100);
          if (!amountMoved && history.length === 0) return null;

          // The same call the save makes: it pins nothing when the rule has
          // not charged before the chosen day — that is a correction, and the
          // date only matters once there is a charge to keep at the old price.
          const pinsOldAmount =
            amountMoved &&
            (recurringAmountHistoryAfterChange(editingRecord, nextPair, appliesFromIso)?.length ?? 0) >
              history.length;

          const appliesFrom = formatDateLocalized(appliesFromIso, userLanguage);
          const lastCharged = formatDateLocalized(lastChargedIso, userLanguage);
          const earliest = recurringEarliestRepriceDate(editingRecord);

          return (
            <div className="ws-sm:col-span-2 flex items-start gap-2 px-3 py-2 rounded-md bg-purple-50  border border-purple-200  text-caption text-purple-800 ">
              <RefreshCw className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <div className="space-y-1 flex-1 min-w-0">
                {amountMoved && (
                  <>
                    <p className="font-semibold">
                      {pinsOldAmount
                        ? t(
                            `The new amount applies from ${appliesFrom} — charges up to ${lastCharged} keep ${money(previousAmount)}.`,
                            `Nová suma platí od ${appliesFrom} — platby do ${lastCharged} zostávajú na ${money(previousAmount)}.`,
                            `Az új összeg ${appliesFrom} napjától érvényes — a ${lastCharged} előtti tételek ${money(previousAmount)} maradnak.`
                          )
                        : t(
                            `Nothing has been charged before ${appliesFrom}, so the amount is simply corrected.`,
                            `Pred ${appliesFrom} sa nič neúčtovalo, suma sa iba opraví.`,
                            `${appliesFrom} előtt nem volt terhelés, az összeg egyszerűen javításra kerül.`
                          )}
                    </p>
                    <label className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{t("New amount applies from", "Nová suma platí od", "Az új összeg érvényes ettől")}</span>
                      <input
                        type="date"
                        value={appliesFromIso}
                        min={earliest ?? undefined}
                        onChange={(e) => setFormAmountAppliesFrom(e.target.value)}
                        className="h-7 rounded-lg border border-purple-200 bg-white px-2 text-caption font-semibold text-purple-900 focus:outline-none focus:ring-2 focus:ring-purple-300"
                      />
                    </label>
                  </>
                )}
                {history.length > 0 && (
                  <p className="text-purple-600 ">
                    {t("Earlier amounts:", "Skoršie sumy:", "Korábbi összegek:")}{" "}
                    {history
                      .map(
                        (period) =>
                          `${money(recurringChargeAmount(period))} ${t("until", "do", "eddig")} ${formatDateLocalized(period.until, userLanguage)}`
                      )
                      .join(" · ")}
                  </p>
                )}
              </div>
            </div>
          );
        })()}
      </div>

      {/* 6. Recurring switch — the whole row toggles. Only when creating, or
          editing a rule from the Recurring tab: a stored one-off movement is
          edited as the single movement it is, and one charge of a rule is
          edited through `renderOccurrenceFormFields`. */}
      {(!editingRecord || editingRecord.isRecurring) && (
      <div
        className={`p-4 rounded-lg border space-y-3 transition-colors duration-200 ${
          formIsRecurring ? "bg-entity-subtle border-entity-border" : "bg-white border-gray-200 hover:border-gray-300"
        }`}
      >
        {isRuleEdit ? (
          <span className="flex items-center gap-3 min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-entity-solid text-white">
              <RefreshCw className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-ui font-bold text-gray-800">
                {t("Recurring payment", "Opakujúca sa platba", "Ismétlődő tétel")}
              </span>
              <span className="block text-caption text-gray-500">
                {t("When each payment of this rule falls due", "Kedy pripadá každá platba tohto pravidla", "Mikor esedékes a szabály egyes fizetése")}
              </span>
            </span>
          </span>
        ) : (
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <span className="flex items-center gap-3 min-w-0">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors duration-200 ${
                formIsRecurring ? "bg-entity-solid text-white" : "bg-gray-100 text-gray-500"
              }`}
            >
              <RefreshCw className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-ui font-bold text-gray-800">
                {t("Recurring payment", "Opakujúca sa platba", "Ismétlődő tétel")}
              </span>
              <span className="block text-caption text-gray-500">
                {t("Repeats automatically every week, month or year", "Automaticky sa opakuje týždenne, mesačne alebo ročne", "Automatikusan ismétlődik hetente, havonta vagy évente")}
              </span>
            </span>
          </span>
          <span className="relative inline-flex shrink-0 items-center">
            <input
              type="checkbox"
              checked={formIsRecurring}
              onChange={(e) => setFormIsRecurring(e.target.checked)}
              className="sr-only peer"
            />
            <span className="w-9 h-5 bg-gray-200 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-entity-ring peer-checked:bg-entity-solid transition-colors duration-200 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-transform after:duration-200 peer-checked:after:translate-x-4 peer-checked:after:border-white"></span>
          </span>
        </label>
        )}

        {formIsRecurring && (
          <div className="space-y-3 pt-2 border-t border-entity-border  animate-in fade-in">
            {/* First payment & end: every later payment follows from the first */}
          <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-3">
            <div>
              <label className={FORM_LABEL}>
                {t("First payment *", "Prvá platba *", "Első fizetés *")}
              </label>
              <input
                type="date"
                required
                value={formRecurringStartDate}
                onChange={(e) => setFormRecurringStartDate(e.target.value)}
                aria-label={t("First payment", "Prvá platba", "Első fizetés")}
                className={FORM_INPUT}
              />
            </div>

            <div>
              <label className={`${FORM_LABEL} flex items-baseline justify-between gap-2`}>
                <span>{t("End date", "Dátum ukončenia", "Befejező dátum")}</span>
                <span className="text-micro font-medium text-gray-400">{t("Empty = no end", "Prázdne = bez konca", "Üres = nincs vége")}</span>
              </label>
              <input
                type="date"
                value={formRecurringEndDate}
                // A paused rule ends today, which is before the first payment when that
                // one is still ahead — the browser must not refuse that as an invalid date.
                min={ruleActive ? formRecurringStartDate || undefined : undefined}
                onChange={(e) => {
                  // A date typed by hand is the real end — nothing left to restore.
                  setFormRecurringEndDate(e.target.value);
                  setFormRecurringPlannedEndDate(null);
                }}
                className={FORM_INPUT}
              />
            </div>
          </div>

            {/* Frequency selector: Weekly / Monthly / Yearly / Custom (every N …) */}
            <div>
              <label className="text-caption font-bold text-gray-600  block mb-1">
                {t("Recurrence Frequency", "Periodicita opakovania", "Gyakoriság")}
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {([
                  { id: "weekly", label: t("Weekly", "Týždenne", "Heti") },
                  { id: "monthly", label: t("Monthly", "Mesačne", "Havi") },
                  { id: "yearly", label: t("Yearly", "Ročne", "Éves") },
                  { id: "custom", label: t("Custom", "Vlastné", "Egyéni") }
                ] as const).map((f) => {
                  const active = f.id === "custom" ? formRecurringCustom : !formRecurringCustom && formRecurringFreq === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        if (f.id === "custom") {
                          setFormRecurringCustom(true);
                          // A custom cadence of 1 would just be one of the presets.
                          if (formRecurringInterval < 2) setFormRecurringInterval(2);
                        } else {
                          setFormRecurringCustom(false);
                          setFormRecurringInterval(1);
                          setFormRecurringFreq(f.id);
                        }
                      }}
                      className={`py-1.5 rounded-lg text-ui font-bold transition-all cursor-pointer ${
                        active
                          ? "bg-entity-solid text-white shadow-sm"
                          : "bg-white  text-gray-700  border border-gray-200 "
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* CUSTOM: every N weeks / months / years */}
            {formRecurringCustom && (
              <div className="animate-in fade-in">
                <label className="text-caption font-bold text-gray-600  block mb-1">
                  {repeatEveryLabel(formRecurringInterval, t)}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min="1"
                    max="999"
                    aria-label={t("Interval", "Interval", "Intervallum")}
                    value={formRecurringInterval}
                    onChange={(e) => setFormRecurringInterval(Math.min(999, Math.max(1, parseInt(e.target.value) || 1)))}
                    className="w-full px-3 py-1.5 bg-white  border border-gray-200  rounded-md text-ui font-bold"
                  />
                  <CustomSelect
                    value={formRecurringFreq}
                    onChange={(val) => setFormRecurringFreq(val as FinancialRecurringFrequency)}
                    options={recurrenceUnitOptions(["weekly", "monthly", "yearly"], formRecurringInterval, t)}
                    size="sm"
                    className="w-full text-ui font-semibold rounded-md"
                  />
                </div>
              </div>
            )}

            {/* Day settings — the same choices as a recurring task. Picking one moves the first payment to match. */}
            {formRecurringFreq === "weekly" && (
              <div className="animate-in fade-in">
                <label className="text-caption font-bold text-gray-600  block mb-1">
                  {t("Day of the Week", "Deň v týždni", "A hét napja")}
                </label>
                <CustomSelect
                  value={pickedWeekday}
                  onChange={(val) => pickSchedule("weekly", { dayOfWeek: parseInt(val) })}
                  options={weekdayOptions}
                  size="sm"
                  className="w-full text-ui font-semibold rounded-md"
                />
              </div>
            )}

            {formRecurringFreq === "monthly" && (
              <div className="space-y-2 animate-in fade-in">
                <div className="flex flex-wrap items-center gap-4 text-ui font-semibold text-gray-700">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="financeMonthlyType"
                      checked={formMonthlyType !== "nth_weekday"}
                      onChange={() =>
                        pickSchedule(
                          "monthly",
                          { monthlyType: "day_of_month", dayOfMonth: picked.dayOfMonth ?? firstPayment?.day ?? 1 },
                          { monthlyType: "day_of_month" }
                        )
                      }
                      className="text-entity-text focus:ring-entity-ring"
                    />
                    <span>{t("Specific Day of Month", "Konkrétny deň v mesiaci", "A hónap adott napja")}</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="financeMonthlyType"
                      checked={formMonthlyType === "nth_weekday"}
                      onChange={() => {
                        const week = firstPayment ? (firstPayment.nth === 5 ? -1 : firstPayment.nth) : 1;
                        pickSchedule(
                          "monthly",
                          { monthlyType: "nth_weekday", dayOfWeek: firstPayment?.weekday ?? 1, weekOfMonth: week },
                          { monthlyType: "nth_weekday", weekOfMonth: week }
                        );
                      }}
                      className="text-entity-text focus:ring-entity-ring"
                    />
                    <span>{t("Relative Day (e.g. 1st Monday)", "Relatívny deň (napr. 1. pondelok)", "Relatív nap (pl. 1. hétfő)")}</span>
                  </label>
                </div>

                {formMonthlyType === "nth_weekday" ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-caption font-bold text-gray-500 block mb-1">
                        {t("Week of Month", "Týždeň v mesiaci", "Hét a hónapban")}
                      </label>
                      <CustomSelect
                        value={String(picked.weekOfMonth ?? 1)}
                        onChange={(val) => {
                          const week = parseInt(val);
                          pickSchedule(
                            "monthly",
                            { monthlyType: "nth_weekday", dayOfWeek: parseInt(pickedWeekday), weekOfMonth: week },
                            { weekOfMonth: week }
                          );
                        }}
                        options={[
                          { value: "1", label: t("1st (First)", "1. (Prvý)", "1. (Első)") },
                          { value: "2", label: t("2nd (Second)", "2. (Druhý)", "2. (Második)") },
                          { value: "3", label: t("3rd (Third)", "3. (Tretí)", "3. (Harmadik)") },
                          { value: "4", label: t("4th (Fourth)", "4. (Štvrtý)", "4. (Negyedik)") },
                          { value: "-1", label: t("Last", "Posledný", "Utolsó") }
                        ]}
                        size="sm"
                        className="w-full text-ui font-semibold rounded-md"
                      />
                    </div>
                    <div>
                      <label className="text-caption font-bold text-gray-500 block mb-1">
                        {t("Weekday", "Deň v týždni", "Hétköznap")}
                      </label>
                      <CustomSelect
                        value={pickedWeekday}
                        onChange={(val) =>
                          pickSchedule(
                            "monthly",
                            { monthlyType: "nth_weekday", dayOfWeek: parseInt(val), weekOfMonth: picked.weekOfMonth ?? 1 },
                            { weekOfMonth: picked.weekOfMonth ?? 1 }
                          )
                        }
                        options={weekdayOptions}
                        size="sm"
                        className="w-full text-ui font-semibold rounded-md"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="text-caption font-bold text-gray-500 block mb-1">
                      {t("Day of Month (1 - 31)", "Deň v mesiaci (1 - 31)", "Nap (1 - 31)")}
                    </label>
                    {dayOfMonthInput}
                  </div>
                )}
              </div>
            )}

            {formRecurringFreq === "yearly" && (
              <div className="grid grid-cols-2 gap-2 animate-in fade-in">
                <div>
                  <label className="text-caption font-bold text-gray-500 block mb-1">
                    {t("Month of Year", "Mesiac v roku", "Hónap")}
                  </label>
                  <CustomSelect
                    value={String(picked.month ?? 1)}
                    onChange={(val) =>
                      pickSchedule("yearly", { month: parseInt(val), dayOfMonth: picked.dayOfMonth ?? firstPayment?.day ?? 1 })
                    }
                    options={monthNames.map((label, i) => ({ value: String(i + 1), label }))}
                    size="sm"
                    className="w-full text-ui font-semibold rounded-md"
                  />
                </div>
                <div>
                  <label className="text-caption font-bold text-gray-500 block mb-1">
                    {t("Day of Month (1 - 31)", "Deň v mesiaci (1 - 31)", "Nap (1 - 31)")}
                  </label>
                  {dayOfMonthInput}
                </div>
              </div>
            )}

            {/* What the form describes: the cadence in words and the next payments */}
            <div className="rounded-md bg-white border border-entity-border px-3 py-2 text-caption">
              <div className="font-bold text-gray-700">{getRecurrenceDescription(formRecurringRule())}</div>
              <div className="text-gray-500 mt-0.5">
                {schedulePreview.dates.length > 0 ? (
                  <>
                    {t("Payments:", "Platby:", "Fizetések:")}{" "}
                    {schedulePreview.dates.map((d) => formatDateLocalized(d, userLanguage)).join(", ")}
                    {schedulePreview.more ? " …" : ""}
                  </>
                ) : (
                  t("No payment before the end date.", "Pred dátumom ukončenia nie je žiadna platba.", "A befejező dátum előtt nincs fizetés.")
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      )}

      {/* 7. Assignment — company-wide, a project or a client */}
      <div className="p-4 rounded-lg bg-gray-50 border border-gray-200 space-y-3">
        <span className="text-ui font-semibold text-gray-600 block">
          {t("Assignment", "Priradenie", "Hozzárendelés")}
        </span>
        <div className="grid grid-cols-3 gap-1 p-1 bg-gray-200/70 rounded-md text-ui font-semibold">
          {([
            { id: "global", icon: Globe, label: t("Company-wide", "Celá firma", "Teljes cég"), entity: "financial" },
            { id: "project", icon: Briefcase, label: t("Project", "Projekt", "Projekt"), entity: "projects" },
            { id: "client", icon: User, label: t("Client", "Klient", "Ügyfél"), entity: "clients" },
          ] as const).map(({ id, icon: Icon, label, entity }) => (
            <button
              key={id}
              type="button"
              style={formScope === id ? (entityAccentStyle(entity) as React.CSSProperties) : undefined}
              onClick={() => setFormScope(id)}
              className={`h-9 px-2 rounded-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                formScope === id ? "bg-white shadow-2xs font-semibold text-entity-text" : "text-gray-600 hover:text-gray-900 hover:bg-white/60"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>

        {/* Project Selector if Project Scope */}
        {formScope === "project" && (
          <div className="animate-in fade-in duration-150">
            <label className="text-caption font-semibold text-gray-600 block mb-1">
              {t("Select Associated Project *", "Vyberte projekt *", "Válasszon projektet *")}
            </label>
            <CustomSelect
              searchable
              value={formProjectId}
              onChange={(val) => setFormProjectId(val)}
              placeholder={t("-- Select Project --", "-- Vyberte projekt --", "-- Válasszon --")}
              options={[
                { value: "", label: t("-- Select Project --", "-- Vyberte projekt --", "-- Válasszon --") },
                ...projects.map((p) => {
                  const lead = leads.find((l) => l.id === p.leadId || l.id === p.clientId);
                  return {
                    value: p.id,
                    label: lead ? (lead.city ? `${lead.name} (${lead.city})` : lead.name) : p.id,
                  };
                }),
              ]}
              size="sm"
              className="h-10 !px-3.5 text-ui rounded-md"
            />
          </div>
        )}

        {/* Client Selector if Client Scope */}
        {formScope === "client" && (
          <div className="animate-in fade-in duration-150">
            <label className="text-caption font-semibold text-gray-600 block mb-1">
              {t("Select Associated Client *", "Vyberte klienta *", "Válasszon ügyfelet *")}
            </label>
            <ClientSelect
              leads={leads}
              value={formClientId}
              onChange={(val) => setFormClientId(val)}
              placeholder={t("-- Select Client --", "-- Vyberte klienta --", "-- Válasszon ügyfelet --")}
              noneLabel={t("-- Select Client --", "-- Vyberte klienta --", "-- Válasszon ügyfelet --")}
              size="sm"
              className="h-10 !px-3.5 text-ui rounded-md"
            />
          </div>
        )}
      </div>

      {/* 8. Note */}
      <div>
        <label className={FORM_LABEL}>
          {t("Note", "Poznámka", "Megjegyzés")}
        </label>
        <textarea
          rows={3}
          value={formDescription}
          onChange={(e) => setFormDescription(e.target.value)}
          placeholder={t("Additional details, contract references, itemized breakdown...", "Podrobnosti o položkách, zmluve, podmienkach...", "További részletek...")}
          className={FORM_TEXTAREA}
        />
      </div>
    </>
    );
  };

  /**
   * The form for one charge of a recurring rule (see `handleOpenOccurrenceModal`):
   * the day, the amounts, the status, a document number and a note. Title,
   * category, scope and schedule belong to the rule and are only shown.
   */
  const renderOccurrenceFormFields = () => {
    if (!editingOccurrence) return null;
    const { rule, date } = editingOccurrence;
    const crumbs = getCategoryBreadcrumbs(rule.categoryId);
    const scheduledAmount = recurringPlannedAmountAt(rule, date);
    return (
      <>
        {/* 1. What this payment belongs to — read-only, edited on the Recurring tab */}
        <div className="p-4 rounded-lg bg-entity-subtle border border-entity-border space-y-2" data-occurrence-source="true">
          <div className="flex items-start gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-entity-solid text-white">
              <RefreshCw className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-ui font-semibold text-gray-900 truncate" title={rule.title}>
                {rule.title}
              </div>
              <div className="text-caption text-gray-500 mt-0.5">
                {crumbs.length > 0
                  ? crumbs.map((c) => c.name).join(" › ")
                  : t("Uncategorized", "Bez kategórie", "Kategória nélkül")}
                {" · "}
                {getRecurrenceDescription(rule)}
              </div>
              <div className="text-caption text-entity-text mt-1">
                {t(
                  `Scheduled for ${formatDateLocalized(date, userLanguage)} at ${money(scheduledAmount)}. Only this payment changes here — the rule stays as it is.`,
                  `Naplánované na ${formatDateLocalized(date, userLanguage)} vo výške ${money(scheduledAmount)}. Tu sa mení iba táto platba — pravidlo zostáva bez zmeny.`,
                  `Ütemezve: ${formatDateLocalized(date, userLanguage)}, ${money(scheduledAmount)}. Itt csak ez a fizetés változik — a szabály változatlan marad.`
                )}
              </div>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => handleOpenEditModal(rule)}
                className="shrink-0 px-2.5 py-1.5 rounded-md text-caption font-semibold text-entity-text bg-white border border-entity-border hover:bg-entity-muted transition-colors cursor-pointer"
                title={t("Edit the rule itself: title, category, amount, schedule", "Upraviť samotné pravidlo: názov, kategóriu, sumu, plán", "A szabály szerkesztése: név, kategória, összeg, ütemezés")}
              >
                {t("Edit rule", "Upraviť pravidlo", "Szabály")}
              </button>
            )}
          </div>
        </div>

        {/* 2. Status & the day of the payment */}
        <div className="grid grid-cols-1 ws-sm:grid-cols-3 gap-3">
          <div>
            <label className={FORM_LABEL}>{t("Status", "Stav úhrady", "Állapot")}</label>
            <CustomSelect
              value={formStatus}
              onChange={(val) => {
                const newSt = val as FinancialStatus;
                setFormStatus(newSt);
                if (newSt === "paid" && (!formAmountReal || formAmountReal === 0) && formAmountPlanned) {
                  setFormAmountReal(formAmountPlanned);
                }
              }}
              options={[
                { value: "planned", label: t("Planned / Scheduled", "Plánované", "Tervezett") },
                { value: "pending", label: t("Pending / Issued", "Čaká na úhradu", "Fizetésre vár") },
                { value: "paid", label: t("Paid / Settled", "Uhradené", "Fizetve") },
                { value: "partially_paid", label: t("Partially Paid", "Čiastočne uhradené", "Részben fizetve") },
                { value: "overdue", label: t("Overdue", "Po splatnosti", "Lejárt") },
                { value: "cancelled", label: t("Cancelled", "Zrušené", "Törölve") }
              ]}
              size="sm"
              className="h-10 !px-3.5 text-ui rounded-md"
            />
          </div>

          <div>
            <label className={FORM_LABEL}>{t("Payment date *", "Dátum platby *", "Fizetés napja *")}</label>
            <input
              type="date"
              required
              value={formIssueDate}
              onChange={(e) => setFormIssueDate(e.target.value)}
              className={FORM_INPUT}
            />
          </div>

          <div>
            <label className={FORM_LABEL}>{t("Due Date", "Dátum splatnosti", "Esedékesség")}</label>
            <input type="date" value={formDueDate} onChange={(e) => setFormDueDate(e.target.value)} className={FORM_INPUT} />
          </div>
        </div>

        {/* 3. Amounts — this payment only */}
        <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-3 p-4 rounded-lg bg-gray-50 border border-gray-200">
          <div>
            <label className={`${FORM_LABEL} flex items-baseline justify-between gap-2`}>
              <span>{t("Planned Amount *", "Plánovaná suma *", "Tervezett összeg *")}</span>
              <span className="text-micro font-medium text-gray-400">{t("This payment", "Táto platba", "Ez a fizetés")}</span>
            </label>
            <div className="relative">
              <input
                type="number"
                step="0.01"
                required
                value={formAmountPlanned}
                onChange={(e) => setFormAmountPlanned(e.target.value ? parseFloat(e.target.value) : "")}
                placeholder="0.00"
                className={`${FORM_INPUT} pr-9 text-body font-bold tabular-nums`}
              />
              <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-ui font-semibold text-gray-400">€</span>
            </div>
          </div>

          <div>
            <label className={`${FORM_LABEL} flex items-baseline justify-between gap-2`}>
              <span>{t("Paid Amount", "Skutočná suma", "Fizetett összeg")}</span>
              <span className="text-micro font-medium text-gray-400">{t("Actually settled", "Skutočne uhradené", "Ténylegesen fizetve")}</span>
            </label>
            <div className="relative">
              <input
                type="number"
                step="0.01"
                value={formAmountReal}
                onChange={(e) => setFormAmountReal(e.target.value ? parseFloat(e.target.value) : "")}
                placeholder="0.00"
                className={`${FORM_INPUT} pr-9 text-body font-bold tabular-nums`}
              />
              <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-ui font-semibold text-gray-400">€</span>
            </div>
          </div>
        </div>

        {/* 4. Document number & note */}
        <div>
          <label className={FORM_LABEL}>{t("Document No.", "Číslo dokladu", "Bizonylatszám")}</label>
          <input
            type="text"
            value={formInvoiceNumber}
            onChange={(e) => setFormInvoiceNumber(e.target.value)}
            placeholder="FA-2026-0001"
            className={`${FORM_INPUT} font-mono`}
          />
        </div>
        <div>
          <label className={FORM_LABEL}>{t("Note", "Poznámka", "Megjegyzés")}</label>
          <textarea
            rows={3}
            value={formDescription}
            onChange={(e) => setFormDescription(e.target.value)}
            placeholder={t("Why this payment differs from the rule...", "Prečo sa táto platba líši od pravidla...", "Miért tér el ez a fizetés a szabálytól...")}
            className={FORM_TEXTAREA}
          />
        </div>
      </>
    );
  };

  return (
    <div className="space-y-6 pb-16 font-sans">
      {/* 1. TOP HEADER & COMMAND BAR */}
      <PageHeader
        icon={<SectionIcon id="financial" />}
        title={t("Financial Management & Revenue Control", "Finančný manažment a riadenie výnosov", "Pénzügyi menedzsment és bevételkezelés")}
        badge={<>
          {!canEdit && (
          <span className="mt-2 inline-flex items-center w-fit px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 type-overline">
          {t("Read-only access", "Iba na čítanie", "Csak olvasható")}
          </span>
          )}
        </>}
        subtitle={t("Track planned vs real cash flows, project revenue profitability, single & recurring expenses, and 3-level categories.", "Sledovanie plánovaných a reálnych tokov, ziskovosti projektov, jednorazových a pravidelných výdavkov a 3 úrovní kategórií.", "Tervezett és valós pénzáramlások, projektjövedelmezőség, rendszeres kiadások és 3 szintű kategóriák.")}
        actions={<>
          {/* Quick Actions — wrap together as a group when they do not fit */}
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            {showSettings ? (
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="flex items-center gap-1.5 pl-3 pr-4 py-2 rounded-md border border-gray-200 bg-white text-gray-700 font-semibold text-ui hover:bg-gray-50 hover:text-gray-900 transition-colors cursor-pointer shadow-2xs"
              >
                <ChevronLeft className="h-4 w-4 shrink-0" />
                <span>{t("Back to finance", "Späť na financie", "Vissza a pénzügyekhez")}</span>
              </button>
            ) : (
            <>
            {canEdit && (
            <button
              onClick={() => handleOpenCreateModal("income", "global")}
              className="flex items-center justify-center gap-2 h-9.5 px-3.5 whitespace-nowrap bg-entity-solid hover:bg-entity-solid-hover text-white text-ui font-semibold rounded-md shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>{t("New Income / Invoice", "Nový príjem / Faktúra", "Új bevétel / Számla")}</span>
            </button>
            )}

            {canEdit && (
            <button
              onClick={() => handleOpenCreateModal("expense", "global")}
              className="flex items-center justify-center gap-2 h-9.5 px-3.5 whitespace-nowrap bg-rose-600 hover:bg-rose-700 text-white text-ui font-semibold rounded-md shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>{t("New Expense", "Nový výdavok", "Új kiadás")}</span>
            </button>
            )}

            {setFinancialMode && (
              <div className="hidden ws-sm:flex shrink-0 items-center gap-0.5 bg-gray-100 p-0.5 rounded-md border border-gray-200">
                <button
                  type="button"
                  onClick={() => setFinancialMode("connected")}
                  className={`px-2 py-1 rounded-sm text-micro font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    financialMode === "connected"
                      ? "bg-white text-entity-text shadow-2xs border border-entity-border"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                  title={t("Connected: synced with financial movements", "Prepojený: synchronizovaný s pohybmi", "Összekapcsolt: mozgásokkal szinkronizálva")}
                >
                  {t("Connected", "Prepojený", "Összekapcsolt")}
                </button>
                <button
                  type="button"
                  onClick={() => setFinancialMode("simplified")}
                  className={`px-2 py-1 rounded-sm text-micro font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    financialMode === "simplified"
                      ? "bg-entity-solid text-white shadow-2xs"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                  title={t("Simplified: Excel-like editable table with equations", "Zjednodušený: excelovská tabuľka s rovnicami", "Egyszerűsített: excel táblázat egyenletekkel")}
                >
                  ⚡ {t("Simplified", "Zjednodušený", "Egyszerűsített")}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowSettings(true)}
              title={t("Finance settings", "Nastavenia financií", "Pénzügyi beállítások")}
              className="flex shrink-0 whitespace-nowrap items-center gap-1.5 px-3 py-2 rounded-md border border-gray-200 bg-white text-gray-600 font-semibold text-ui hover:bg-gray-50 hover:text-gray-900 transition-colors cursor-pointer shadow-2xs"
            >
              <Settings className="h-4 w-4 shrink-0" />
              <span className="hidden ws-sm:inline">{t("Settings", "Nastavenia", "Beállítások")}</span>
            </button>
            </>
            )}
          </div>
        </>}
      />

      {showSettings && (
        <div className="space-y-6 animate-in fade-in duration-200">
          <div className="flex flex-col">
            <h3 className="font-heading font-bold text-gray-800 text-title-sm">
              {t("Movement Categories", "Kategórie finančných pohybov", "Mozgási kategóriák")}
            </h3>
            <p className="type-overline text-gray-400 mt-0.5">
              {t("Organize movements into categories and subcategories", "Usporiadajte pohyby do kategórií a podkategórií", "Tételek rendezése kategóriákba és alkategóriákba")}
            </p>
          </div>
          <FinancialCategoriesManager
            financialCategories={financialCategories}
            setFinancialCategories={setFinancialCategories}
            setFinancialRecords={setFinancialRecords}
            userLanguage={userLanguage}
            canEdit={canEdit}
            canDelete={canDelete}
          />
        </div>
      )}

      {/* 2. SUB-NAVIGATION TABS */}
      {!showSettings && (
      <Tabs
        value={activeTab}
        onChange={(k) => handleTabChange(k as any)}
        items={[
          { key: "overview", label: t("📊 Global Overview & Trend", "📊 Globálny prehľad & Trend", "📊 Globális áttekintés & Trend") },
          { key: "table", label: t("📋 Overview Table", "📋 Prehľadová tabuľka", "📋 Áttekintő táblázat") },
          { key: "movements", label: t("💸 Movements", "💸 Pohyby", "💸 Mozgások") },
          { key: "recurring", label: t("🔄 Recurring Movements", "🔄 Pravidelné pohyby", "🔄 Rendszeres tételek") },
        ]}
      />
      )}

      {/* 4. TAB CONTENT 1: GLOBAL OVERVIEW (FOCUSED HYBRID TREND & FORWARD PROJECTION) */}
      {!showSettings && activeTab === "overview" && (
        <div className="space-y-6 animate-in fade-in duration-200">
          {/* HYBRID WEEKLY TREND & FORWARD PROJECTION CHART (3 / 6 / 12 months) */}
          <div className="bg-white p-5 rounded-lg border border-gray-200 shadow-xs space-y-6">
            {/* 1. Header with Mode Toggle, Resolution Switcher & Bank Balance Calibrators */}
            <div className="flex flex-col ws-xl:flex-row ws-xl:items-center ws-xl:justify-between gap-4 pb-4 border-b border-gray-200">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h3 className="text-title-sm font-semibold text-gray-900 flex items-center gap-2">
                    <BarChart3 className="h-5 w-5 text-entity-text" />
                    {t("Cash Flow Trend", "Vývoj cash flow", "Cash flow trend")}
                  </h3>
                  <span className={`px-2 py-0.5 rounded-md type-overline ${
                    trendMode === "cumulative"
                      ? "bg-entity-subtle text-entity-text border border-entity-border"
                      : "bg-purple-50 text-purple-700 border border-purple-200"
                  }`}>
                    {trendMode === "cumulative" ? t("🏦 Cumulative Funds", "🏦 Kumulatívny stav", "🏦 Kumulált egyenleg") : t("📊 Relative Cash Flow", "📊 Relatívny tok", "📊 Relatív folyam")}
                  </span>
                </div>
                <p className="text-ui text-gray-500">
                  {financialMode === "simplified"
                    ? t(
                        `Showing pure monthly values for ${tableYear} directly from the simplified overview table without forecast.`,
                        `Zobrazenie čistých mesačných hodnôt za rok ${tableYear} priamo zo zjednodušenej prehľadovej tabuľky bez prognózy.`,
                        `A ${tableYear}. évi tiszta havi értékek megjelenítése közvetlenül az egyszerűsített áttekintő táblázatból előrejelzés nélkül.`
                      )
                    : (() => {
                    // What the line traces, and — only while a forecast horizon is
                    // chosen — the extra clause that says it runs forward.
                    const monthly = activeResolution === "month";
                    const fwdEn = projectionMonths > 0 ? ` and projects it forward for the next ${projectionMonths} months` : "";
                    const fwdSk = projectionMonths > 0 ? ` a jeho projekciu na ${skNextMonths(projectionMonths)}` : "";
                    const fwdHu = projectionMonths > 0 ? ` és előrejelzi a következő ${projectionMonths} hónapra` : "";
                    return trendMode === "cumulative"
                      ? t(
                          `Bars display ${monthly ? "monthly" : "weekly"} income & expense. The continuous plotline traces the running Bank Account Balance${fwdEn}. Click any ${monthly ? "month" : "week"} to calibrate its balance independently.`,
                          `Stĺpce zobrazujú ${monthly ? "mesačné" : "týždenné"} príjmy a výdavky. Spojitá krivka zobrazuje stav na bankovom účte${fwdSk}. Kliknutím na ľubovoľný ${monthly ? "mesiac" : "týždeň"} môžete nezávisle nastaviť jeho zostatok.`,
                          `Az oszlopok a ${monthly ? "havi" : "heti"} bevételeket és kiadásokat mutatják. A folytonos vonal a bankszámla egyenlegét jelzi${fwdHu}. Kattintson bármelyik ${monthly ? "hónapra" : "hétre"} az egyenleg független beállításához.`
                        )
                      : t(
                          `Bars display ${monthly ? "monthly" : "weekly"} income & expense. The continuous plotline traces the ${monthly ? "monthly" : "weekly"} net difference (income − expense)${projectionMonths > 0 ? ` and the projected net for the next ${projectionMonths} months` : ""}.`,
                          `Stĺpce zobrazujú ${monthly ? "mesačné" : "týždenné"} príjmy a výdavky. Spojitá krivka zobrazuje ${monthly ? "mesačný" : "týždenný"} čistý rozdiel (príjmy − výdavky)${projectionMonths > 0 ? ` a projektovaný rozdiel na ${skNextMonths(projectionMonths)}` : ""}.`,
                          `Az oszlopok a ${monthly ? "havi" : "heti"} bevételeket és kiadásokat mutatják. A folytonos vonal a ${monthly ? "havi" : "heti"} nettó különbözetet (bevétel − kiadás) jelzi${projectionMonths > 0 ? ` és a következő ${projectionMonths} hónap tervezett nettó értékét` : ""}.`
                        );
                  })()}
                </p>
              </div>

              {/* Controls: Mode Switcher, Horizon, and Resolution */}
              <div className="flex flex-wrap items-center gap-3">
                {financialMode === "simplified" ? (
                  <>
                    {/* Year Selector for Simplified Mode */}
                    <div className="flex shrink-0 items-center bg-gray-100 p-1 rounded-md border border-gray-200">
                      <span className="pl-2 pr-1 type-overline text-gray-500 flex items-center gap-1 whitespace-nowrap">
                        <Calendar className="h-3.5 w-3.5" />
                        {t("Year", "Rok", "Év")}
                      </span>
                      <button
                        type="button"
                        onClick={() => setTableYear(tableYear - 1)}
                        className="p-1 hover:bg-white rounded-sm text-gray-600 hover:text-gray-900 transition-colors cursor-pointer"
                        title={t("Previous year", "Predchádzajúci rok", "Előző év")}
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <span className="px-2.5 text-ui font-bold text-gray-900 tabular-nums">
                        {tableYear}
                      </span>
                      <button
                        type="button"
                        onClick={() => setTableYear(tableYear + 1)}
                        className="p-1 hover:bg-white rounded-sm text-gray-600 hover:text-gray-900 transition-colors cursor-pointer"
                        title={t("Next year", "Nasledujúci rok", "Következő év")}
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>

                    {/* Mode Switcher Pill */}
                    <div className="bg-gray-100 p-1 rounded-md flex shrink-0 items-center gap-1 border border-gray-200">
                      <button
                        type="button"
                        onClick={() => handleSetTrendMode("relative")}
                        className={`px-3 py-1.5 rounded-sm text-ui font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                          trendMode === "relative"
                            ? "bg-white text-entity-text shadow-2xs border border-entity-border"
                            : "text-gray-600 hover:text-gray-900"
                        }`}
                      >
                        <BarChart3 className="h-3.5 w-3.5" />
                        <span>{t("Relative Flow", "Relatívny tok", "Relatív folyam")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetTrendMode("cumulative")}
                        className={`px-3 py-1.5 rounded-sm text-ui font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                          trendMode === "cumulative"
                            ? "bg-white text-entity-text shadow-2xs border border-entity-border"
                            : "text-gray-600 hover:text-gray-900"
                        }`}
                      >
                        <Landmark className="h-3.5 w-3.5" />
                        <span>{t("Cumulative Balance", "Stav na účte (Kumulatívny)", "Bankszámla egyenleg")}</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    {/* Resolution Pill: Weeks vs. Months */}
                    <div className="bg-gray-100 p-1 rounded-md flex shrink-0 items-center gap-1 border border-gray-200">
                      <span className="pl-2 pr-1 type-overline text-gray-500 flex items-center gap-1 whitespace-nowrap">
                        <Calendar className="h-3.5 w-3.5" />
                        {t("Resolution", "Rozlíšenie", "Felbontás")}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSetTrendResolution("week")}
                        aria-pressed={activeResolution === "week"}
                        className={`px-3 py-1.5 rounded-sm text-ui font-semibold transition-colors cursor-pointer ${
                          activeResolution === "week"
                            ? "bg-white text-entity-text shadow-2xs border border-entity-border"
                            : "text-gray-600 hover:text-gray-900"
                        }`}
                      >
                        {t("Weeks", "Týždne", "Hetek")}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetTrendResolution("month")}
                        aria-pressed={activeResolution === "month"}
                        className={`px-3 py-1.5 rounded-sm text-ui font-semibold transition-colors cursor-pointer ${
                          activeResolution === "month"
                            ? "bg-white text-entity-text shadow-2xs border border-entity-border"
                            : "text-gray-600 hover:text-gray-900"
                        }`}
                      >
                        {t("Months", "Mesiace", "Hónapok")}
                      </button>
                    </div>

                    {/* Mode Switcher Pill */}
                    <div className="bg-gray-100 p-1 rounded-md flex shrink-0 items-center gap-1 border border-gray-200">
                      <button
                        type="button"
                        onClick={() => handleSetTrendMode("relative")}
                        className={`px-3 py-1.5 rounded-sm text-ui font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                          trendMode === "relative"
                            ? "bg-white text-entity-text shadow-2xs border border-entity-border"
                            : "text-gray-600 hover:text-gray-900"
                        }`}
                      >
                        <BarChart3 className="h-3.5 w-3.5" />
                        <span>{t("Relative Flow", "Relatívny tok", "Relatív folyam")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetTrendMode("cumulative")}
                        className={`px-3 py-1.5 rounded-sm text-ui font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                          trendMode === "cumulative"
                            ? "bg-white text-entity-text shadow-2xs border border-entity-border"
                            : "text-gray-600 hover:text-gray-900"
                        }`}
                      >
                        <Landmark className="h-3.5 w-3.5" />
                        <span>{t("Cumulative Balance", "Stav na účte (Kumulatívny)", "Bankszámla egyenleg")}</span>
                      </button>
                    </div>

                    {/* History Pill: how far back the chart reaches */}
                    <div className="bg-gray-100 p-1 rounded-md flex shrink-0 items-center gap-1 border border-gray-200">
                      <span className="pl-2 pr-1 type-overline text-gray-500 flex items-center gap-1 whitespace-nowrap">
                        <History className="h-3.5 w-3.5" />
                        {t("History", "História", "Előzmények")}
                      </span>
                      {HISTORY_SPANS.map((h) => (
                        <button
                          key={h.months}
                          type="button"
                          onClick={() => {
                            setHoveredWeekIdx(null);
                            setHistoryMonths(h.months);
                          }}
                          title={t(
                            `Show ${h.months === 1 ? "1 month" : `${h.months} months`} back (${h.pastWeeks} past weeks)`,
                            `Zobraziť ${h.months === 1 ? "1 mesiac" : skMonths(h.months)} dozadu (${h.pastWeeks} minulých týždňov)`,
                            `${h.months} hónap visszamenőleg (${h.pastWeeks} múltbeli hét)`
                          )}
                          aria-pressed={historySpan.months === h.months}
                          className={`px-3 py-1.5 rounded-sm text-ui font-semibold transition-colors cursor-pointer ${
                            historySpan.months === h.months
                              ? "bg-white text-entity-text shadow-2xs border border-entity-border"
                              : "text-gray-600 hover:text-gray-900"
                          }`}
                        >
                          {t(`${h.months}M`, `${h.months}M`, `${h.months}H`)}
                        </button>
                      ))}
                    </div>

                    {/* Forecast Horizon Pill: whether the projection runs, and how far forward */}
                    <div className="bg-gray-100 p-1 rounded-md flex shrink-0 items-center gap-1 border border-gray-200">
                      <span className="pl-2 pr-1 type-overline text-gray-500 flex items-center gap-1 whitespace-nowrap">
                        <CalendarDays className="h-3.5 w-3.5" />
                        {t("Forecast horizon", "Horizont prognózy", "Előrejelzési időtáv")}
                      </span>
                      {PROJECTION_HORIZONS.map((h) => (
                        <button
                          key={h.months}
                          type="button"
                          onClick={() => handleSetProjectionMonths(h.months)}
                          title={
                            h.months === 0
                              ? t("No forecast — history and the current period only", "Bez prognózy — iba história a aktuálne obdobie", "Nincs előrejelzés — csak a múlt és az aktuális időszak")
                              : t(
                                  `Project ${h.months} months forward (${h.futureWeeks} future weeks)`,
                                  `Prognóza na ${skMonths(h.months)} dopredu (${h.futureWeeks} budúcich týždňov)`,
                                  `Előrejelzés ${h.months} hónapra előre (${h.futureWeeks} jövőbeli hét)`
                                )
                          }
                          aria-pressed={projectionMonths === h.months}
                          className={`px-3 py-1.5 rounded-sm text-ui font-semibold transition-colors cursor-pointer ${
                            projectionMonths === h.months
                              ? "bg-white text-entity-text shadow-2xs border border-entity-border"
                              : "text-gray-600 hover:text-gray-900"
                          }`}
                        >
                          {h.months === 0
                            ? t("Off", "Vyp.", "Ki")
                            : t(`${h.months}M`, `${h.months}M`, `${h.months}H`)}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* 3. Interactive SVG Hybrid Visualization */}
            {(() => {
              const N = trendData.length;
              if (N === 0) return null;

              const svgHeight = 315;
              const startX = 65;
              const topY = 45;
              const graphHeight = 205;
              const bottomY = topY + graphHeight;

              // Base standard chart width to preserve sleek, compact aspect ratio on desktop
              const baseSvgWidth = 1060;

              let stepX: number;
              let svgWidth: number;
              let minChartWidth: number;
              let barWidth: number;

              if (activeResolution === "month" || financialMode === "simplified") {
                svgWidth = Math.max(baseSvgWidth, startX + N * 70 + 35);
                const availableWidth = svgWidth - startX - 35;
                stepX = availableWidth / N;
                // Keep monthly bars sleek, modern and proportional (not huge fat slabs)
                barWidth = N <= 8 ? 16 : N <= 12 ? 14 : 11;
                minChartWidth = N <= 8 ? 680 : N <= 12 ? 800 : 920;
              } else {
                const naturalStep = N <= 20 ? 52 : N <= 36 ? 34 : 26;
                const naturalWidth = startX + N * naturalStep + 30;
                svgWidth = Math.max(baseSvgWidth, naturalWidth);
                stepX = (svgWidth - startX - 30) / N;
                barWidth = Math.max(3, Math.min(13, (stepX - 8) / 2));
                minChartWidth = Math.min(svgWidth, naturalWidth);
              }

              const labelStride = (activeResolution === "month" || financialMode === "simplified") ? 1 : (stepX >= 34 ? 1 : 2);
              const showDateSubLabel = true;

              // Target value based on active mode
              const getPlotTarget = (b: typeof trendData[0]) => trendMode === "cumulative" ? b.cumulativeBalance : b.netDifference;

              // Calculate range & scale
              const maxVal = Math.max(1000, ...trendData.map((b) => Math.max(b.totalIncome, b.totalExpense, getPlotTarget(b))));
              const minVal = Math.min(0, ...trendData.map((b) => Math.min(0, getPlotTarget(b))));
              const valSpan = (maxVal - minVal) * 1.15 || 1000;
              const scaledMax = maxVal + valSpan * 0.08;
              const scaledMin = minVal - valSpan * 0.07;
              const totalRange = scaledMax - scaledMin;

              const getY = (val: number) => topY + ((scaledMax - val) / totalRange) * graphHeight;
              const zeroY = getY(0);

              // Calculate points for the active plotline
              const points = trendData.map((b, idx) => {
                const cx = startX + idx * stepX + stepX / 2;
                const cy = getY(getPlotTarget(b));
                return { x: cx, y: cy, bucket: b, index: idx, value: getPlotTarget(b) };
              });

              // Index of current week or month & first future period
              const currentPeriodIdx = trendData.findIndex((b) => b.isCurrent);
              const firstFutureIdx = trendData.findIndex((b) => b.isFuture);
              // With the forecast off there are no future periods, so the shaded
              // zone, the "today" divider and its label have nothing to mark.
              const hasForecast = firstFutureIdx >= 0;
              const futureStartX = firstFutureIdx >= 0
                ? startX + firstFutureIdx * stepX
                : (currentPeriodIdx >= 0 ? startX + (currentPeriodIdx + 1) * stepX : startX + TREND_PAST_WEEKS * stepX);

              // Hovered bucket details
              const activeHoveredBucket = hoveredWeekIdx !== null ? trendData[hoveredWeekIdx] : null;

              return (
                <div className="relative select-none">
                  <div className="w-full overflow-x-auto scrollbar-none">
                    <svg
                      viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                      style={{ minWidth: `${minChartWidth}px` }}
                      className="w-full h-auto max-h-87.5 font-sans"
                    >
                      <defs>
                        {/* Gradient for future projection window */}
                        <linearGradient id="futureZoneGrad" x1="0" y1="0" x2="1" y2="0">
                          <stop offset="0%" stopColor="#6366f1" stopOpacity="0.05" />
                          <stop offset="100%" stopColor="#a855f7" stopOpacity="0.12" />
                        </linearGradient>
                        {/* Gradient for Relative Net Difference Plotline */}
                        <linearGradient id="netLineGrad" x1="0" y1="0" x2="1" y2="0">
                          <stop offset="0%" stopColor="#8b5cf6" />
                          <stop offset="50%" stopColor="#6366f1" />
                          <stop offset="100%" stopColor="#3b82f6" />
                        </linearGradient>
                        {/* Gradient for Cumulative Bank Balance Plotline */}
                        <linearGradient id="cumulativeLineGrad" x1="0" y1="0" x2="1" y2="0">
                          <stop offset="0%" stopColor="#10b981" />
                          <stop offset="50%" stopColor="#06b6d4" />
                          <stop offset="100%" stopColor="#3b82f6" />
                        </linearGradient>
                        {/* Gradient for Cumulative Area Fill */}
                        <linearGradient id="cumulativeAreaGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#10b981" stopOpacity="0.30" />
                          <stop offset="60%" stopColor="#06b6d4" stopOpacity="0.12" />
                          <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.01" />
                        </linearGradient>
                        {/* Gradient for Income bars */}
                        <linearGradient id="incomeBarGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#10b981" />
                          <stop offset="100%" stopColor="#059669" />
                        </linearGradient>
                        {/* Gradient for Expense bars */}
                        <linearGradient id="expenseBarGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#f43f5e" />
                          <stop offset="100%" stopColor="#e11d48" />
                        </linearGradient>
                        {/* Future hatched pattern for projected income */}
                        <pattern id="projectedIncomePat" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                          <rect width="6" height="6" fill="#10b981" />
                          <line x1="0" y1="0" x2="0" y2="6" stroke="#047857" strokeWidth="2.5" />
                        </pattern>
                        {/* Future hatched pattern for projected expense */}
                        <pattern id="projectedExpensePat" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                          <rect width="6" height="6" fill="#f43f5e" />
                          <line x1="0" y1="0" x2="0" y2="6" stroke="#be123c" strokeWidth="2.5" />
                        </pattern>
                        {/* Drop shadow for plotline */}
                        <filter id="plotShadow" x="-20%" y="-20%" width="140%" height="140%">
                          <feDropShadow dx="0" dy="4" stdDeviation="4" floodColor="#7c3aed" floodOpacity="0.3" />
                        </filter>
                      </defs>

                      {/* 1. Future Projection Window Background Area */}
                      {hasForecast && svgWidth - futureStartX > 20 && (
                        <rect
                          x={futureStartX}
                          y={topY}
                          width={Math.max(0, svgWidth - futureStartX - 20)}
                          height={graphHeight}
                          fill="url(#futureZoneGrad)"
                          rx="16"
                        />
                      )}

                      {/* 2. Today / Present Vertical Divider Line */}
                      {hasForecast && futureStartX > startX && (
                        <line
                          x1={futureStartX}
                          y1={topY - 15}
                          x2={futureStartX}
                          y2={bottomY}
                          stroke="#6366f1"
                          strokeWidth="2"
                          strokeDasharray="4 4"
                        />
                      )}
                      {/* Label for Future Window */}
                      {hasForecast && svgWidth - futureStartX >= 140 && (
                        <g transform={`translate(${futureStartX + 12}, ${topY - 8})`}>
                          <g transform="translate(0, -4)">
                            <SvgTextPill
                              align="start"
                              fill="#6366f1"
                              fillOpacity={0.15}
                              stroke="#6366f1"
                              textFill="#6366f1"
                              label={svgWidth - futureStartX >= 220
                                ? t(`🔮 ${projectionMonths}-MONTH FUTURE FORECAST`, `🔮 ${projectionMonths}-MESAČNÁ PROGNÓZA`, `🔮 ${projectionMonths} HÓNAPOS ELŐREJELZÉS`)
                                : t(`🔮 +${projectionMonths}M`, `🔮 +${projectionMonths}M`, `🔮 +${projectionMonths}H`)}
                            />
                          </g>
                        </g>
                      )}

                      {/* 3. Horizontal Gridlines & Y-Axis Scale */}
                      {[1, 0.75, 0.5, 0.25, 0, -0.25].map((fraction) => {
                        const val = minVal + (maxVal - minVal) * fraction;
                        const y = getY(val);
                        if (y < topY - 10 || y > bottomY + 10) return null;
                        const isZero = Math.abs(val) < 50;

                        return (
                          <g key={fraction}>
                            <line
                              x1={startX}
                              y1={y}
                              x2={svgWidth - 25}
                              y2={y}
                              stroke={isZero ? "#64748b" : "#cbd5e1"}
                              strokeWidth={isZero ? "1.5" : "0.75"}
                              strokeDasharray={isZero ? "none" : "3 3"}
                              strokeOpacity={isZero ? 0.7 : 0.3}
                            />
                            <text
                              x={startX - 10}
                              y={y + 3.5}
                              textAnchor="end"
                              className="fill-slate-400 font-bold"
                              style={{ fontSize: "var(--text-micro)" }}
                            >
                              {val >= 0 ? `+${(val / 1000).toFixed(val >= 10000 ? 0 : 1)}k` : `${(val / 1000).toFixed(val <= -10000 ? 0 : 1)}k`} €
                            </text>
                          </g>
                        );
                      })}

                      {/* 4. Bar Groups (Income & Expense Columns) */}
                      {trendData.map((b, idx) => {
                        const cx = startX + idx * stepX + stepX / 2;
                        const isHovered = hoveredWeekIdx === idx;

                        // Income bar geometry
                        const incTop = getY(b.totalIncome);
                        const incHeight = Math.max(1, zeroY - incTop);

                        // Expense bar geometry
                        const expTop = getY(b.totalExpense);
                        const expHeight = Math.max(1, zeroY - expTop);

                        return (
                          <g
                            key={b.weekLabel + idx}
                            className="cursor-pointer transition-all"
                            onMouseEnter={() => setHoveredWeekIdx(idx)}
                            onMouseLeave={() => setHoveredWeekIdx(null)}
                            onClick={() => handleOpenCalibrator(b)}
                          >
                            {/* Transparent hover hit-box */}
                            <rect
                              x={startX + idx * stepX}
                              y={topY}
                              width={stepX}
                              height={graphHeight + 50}
                              fill={isHovered ? "rgba(99, 102, 241, 0.08)" : "transparent"}
                              rx="8"
                            />

                            {/* Income Bar (Left) */}
                            {b.totalIncome > 0 && (
                              <rect
                                x={cx - barWidth - 1.5}
                                y={incTop}
                                width={barWidth}
                                height={incHeight}
                                fill={b.isFuture ? "url(#projectedIncomePat)" : "url(#incomeBarGrad)"}
                                rx="4"
                                opacity={hoveredWeekIdx === null || isHovered ? 1 : 0.45}
                                className="transition-all duration-200"
                              />
                            )}

                            {/* Expense Bar (Right) */}
                            {b.totalExpense > 0 && (
                              <rect
                                x={cx + 1.5}
                                y={expTop}
                                width={barWidth}
                                height={expHeight}
                                fill={b.isFuture ? "url(#projectedExpensePat)" : "url(#expenseBarGrad)"}
                                rx="4"
                                opacity={hoveredWeekIdx === null || isHovered ? 1 : 0.45}
                                className="transition-all duration-200"
                              />
                            )}

                            {/* Reconciled Anchor Marker above period */}
                            {b.isManuallyCalibrated && (
                              <g transform={`translate(${cx}, ${topY + 6})`}>
                                <circle r="5" fill="#f59e0b" />
                                {isHovered && (
                                  <circle
                                    r="8"
                                    fill="#f59e0b"
                                    fillOpacity="0.3"
                                    style={{ transformOrigin: "center", transformBox: "fill-box" }}
                                    className="animate-ping"
                                  />
                                )}
                                <text y="3" textAnchor="middle" fill="#ffffff" style={{ fontSize: "var(--text-micro)" }} fontWeight="bold">✓</text>
                              </g>
                            )}

                            {/* X-Axis Labels */}
                            {(idx - currentPeriodIdx) % labelStride === 0 && (
                              <>
                                <text
                                  x={cx}
                                  y={bottomY + 15}
                                  textAnchor="middle"
                                  className={`type-overline ${
                                    b.isCurrent
                                      ? "fill-indigo-600 font-extrabold"
                                      : b.isFuture
                                      ? "fill-purple-600"
                                      : "fill-slate-600"
                                  }`}
                                >
                                  {b.weekLabel}
                                </text>
                                {showDateSubLabel && (
                                  <text
                                    x={cx}
                                    y={bottomY + 27}
                                    textAnchor="middle"
                                    className={`text-micro font-medium ${
                                      b.isCurrent ? "fill-indigo-600 font-bold" : "fill-slate-400"
                                    }`}
                                  >
                                    {activeResolution === "month" || financialMode === "simplified" ? b.year : b.dateRangeLabel.split(" - ")[0]}
                                  </text>
                                )}
                              </>
                            )}

                            {/* Current period highlight badge pill */}
                            {b.isCurrent && (
                              <g transform={`translate(${cx}, ${bottomY + 41})`}>
                                <SvgTextPill
                                  align="middle"
                                  fill="#6366f1"
                                  textFill="#ffffff"
                                  height={16}
                                  label={activeResolution === "month" || financialMode === "simplified" ? t("THIS MO", "TENTO M.", "EZ A HÓ") : t("TODAY", "DNES", "MA")}
                                />
                              </g>
                            )}
                          </g>
                        );
                      })}

                      {/* 5. In Cumulative Mode: Soft Area Fill under Plotline */}
                      {trendMode === "cumulative" && (
                        <path
                          d={generateAreaPath(points, bottomY)}
                          fill="url(#cumulativeAreaGrad)"
                          className="transition-all duration-300"
                        />
                      )}

                      {/* 6. Smooth Plotline (Relative Net Diff OR Cumulative Bank Balance) */}
                      <path
                        d={generateSmoothPath(points)}
                        fill="none"
                        stroke={trendMode === "cumulative" ? "url(#cumulativeLineGrad)" : "url(#netLineGrad)"}
                        strokeWidth={activeResolution === "month" ? "3" : "2.75"}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        filter="url(#plotShadow)"
                      />

                      {/* 7. Dots / Glowing Nodes on Plotline */}
                      {points.map((pt) => {
                        const isHovered = hoveredWeekIdx === pt.index;
                        const isPositive = pt.value >= 0;

                        return (
                          <g
                            key={"pt-" + pt.index}
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredWeekIdx(pt.index)}
                            onMouseLeave={() => setHoveredWeekIdx(null)}
                            onClick={() => handleOpenCalibrator(pt.bucket)}
                          >
                            {/* Outer pulsing ring on hover with proper SVG transform origin */}
                            {isHovered && (
                              <circle
                                cx={pt.x}
                                cy={pt.y}
                                r={pt.bucket.isManuallyCalibrated ? 8 : 10}
                                fill={pt.bucket.isManuallyCalibrated ? "#f59e0b" : isPositive ? "#10b981" : "#f43f5e"}
                                fillOpacity="0.3"
                                style={{ transformOrigin: "center", transformBox: "fill-box" }}
                                className="animate-ping"
                              />
                            )}

                            {/* Static ring indicator for manually calibrated weeks when not hovered */}
                            {pt.bucket.isManuallyCalibrated && !isHovered && (
                              <circle
                                cx={pt.x}
                                cy={pt.y}
                                r={8}
                                fill="none"
                                stroke="#f59e0b"
                                strokeWidth="1.5"
                                strokeDasharray="2 2"
                                opacity="0.75"
                              />
                            )}

                            {/* Node Dot */}
                            <circle
                              cx={pt.x}
                              cy={pt.y}
                              r={isHovered ? 6 : pt.bucket.isManuallyCalibrated ? 5 : 3.5}
                              fill={pt.bucket.isManuallyCalibrated ? "#f59e0b" : isPositive ? "#10b981" : "#f43f5e"}
                              stroke="#ffffff"
                              strokeWidth={pt.bucket.isManuallyCalibrated ? "2" : "1.75"}
                              className="transition-all duration-150"
                            />
                          </g>
                        );
                      })}

                      {/* Hover guideline */}
                      {hoveredWeekIdx !== null && points[hoveredWeekIdx] && (
                        <line
                          x1={points[hoveredWeekIdx].x}
                          y1={topY}
                          x2={points[hoveredWeekIdx].x}
                          y2={bottomY}
                          stroke="#8b5cf6"
                          strokeWidth="1.5"
                          strokeDasharray="2 2"
                        />
                      )}
                    </svg>
                  </div>

                {/* 4. Chart Legend Strip — under the chart */}
                <div className="flex flex-wrap items-center justify-between gap-2 mt-3 text-micro font-bold">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1.5 px-2 py-0.5 bg-emerald-50  text-emerald-700  rounded-lg border border-emerald-200 ">
                      <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                      <span>{t("Income (Bar)", "Príjmy (Stĺpec)", "Bevétel (Oszlop)")}</span>
                    </div>
                    <div className="flex items-center gap-1.5 px-2 py-0.5 bg-rose-50  text-rose-700  rounded-lg border border-rose-200 ">
                      <span className="h-2.5 w-2.5 rounded-sm bg-rose-500" />
                      <span>{t("Expense (Bar)", "Výdavky (Stĺpec)", "Kiadás (Oszlop)")}</span>
                    </div>
                    {trendMode === "cumulative" ? (
                      <div className="flex items-center gap-1.5 px-2 py-0.5 bg-emerald-50  text-emerald-700  rounded-lg border border-emerald-200  shadow-sm">
                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-emerald-300 " />
                        <span>{t("🏦 Total Available Bank Funds (Plotline)", "🏦 Zostatok na účte / Disponibilné financie (Krivka)", "🏦 Bankszámla egyenleg (Vonal)")}</span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 px-2 py-0.5 bg-purple-50  text-purple-700  rounded-lg border border-purple-200  shadow-sm">
                        <span className="h-2.5 w-2.5 rounded-full bg-purple-600 ring-2 ring-purple-300 " />
                        <span>
                          {activeResolution === "month"
                            ? t("Monthly Net Difference / Flow (Plotline)", "Mesačný čistý zisk / Tok (Krivka)", "Havi nettó különbözet (Vonal)")
                            : t("Weekly Net Difference / Flow (Plotline)", "Týždenný čistý zisk / Tok (Krivka)", "Heti nettó különbözet (Vonal)")}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center gap-1.5 px-2 py-0.5 bg-amber-50  text-amber-700  rounded-lg border border-amber-200 ">
                      <Target className="h-3 w-3 text-amber-500" />
                      <span>
                        {activeResolution === "month"
                          ? t("🎯 Reconciled Monthly Anchor", "🎯 Manuálne overený mesačný stav", "🎯 Manuálisan rögzített hónap")
                          : t("🎯 Reconciled Weekly Anchor", "🎯 Manuálne overený stav", "🎯 Manuálisan rögzített hét")}
                      </span>
                    </div>
                  </div>

                  {/* Quick interactive hint */}
                  <span className="text-micro text-gray-400 italic">
                    {activeResolution === "month"
                      ? t("💡 Click on any month column or node to calibrate its bank balance independently", "💡 Kliknutím na stĺpec alebo bod ľubovoľného mesiaca nastavíte jeho zostatok na účte", "💡 Kattintson bármelyik hónap oszlopára vagy pontjára a havi egyenleg beállításához")
                      : t("💡 Click on any week column or node to calibrate its bank balance independently", "💡 Kliknutím na stĺpec alebo bod ľubovoľného týždňa nastavíte jeho zostatok na účte", "💡 Kattintson bármelyik hét oszlopára alebo pontjára a heti egyenleg beállításához")}
                  </span>
                </div>

                  {/* Dynamic Hover Tooltip Card with Period-Specific Calibrator Action */}
                  {activeHoveredBucket && (
                    <div className="mt-3 p-4 rounded-lg bg-white text-gray-900 shadow-xl border border-gray-200/80 flex flex-col ws-md:flex-row ws-md:items-center ws-md:justify-between gap-4 animate-in fade-in slide-in-from-bottom-2 duration-150">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 rounded-lg type-overline ${
                            activeHoveredBucket.isCurrent
                              ? "bg-entity-solid text-white"
                              : activeHoveredBucket.isFuture
                              ? "bg-purple-100 text-purple-700 border border-purple-200"
                              : "bg-gray-100 text-gray-600"
                          }`}>
                            {activeHoveredBucket.weekLabel} • {activeHoveredBucket.dateRangeLabel} ({activeHoveredBucket.year})
                          </span>
                          <span className="text-ui text-gray-500 font-semibold">
                            {activeHoveredBucket.isCurrent
                              ? (activeResolution === "month" || financialMode === "simplified"
                                  ? t("Current Month (Reference)", "Aktuálny mesiac (Referenčný)", "Aktuális hónap (Referencia)")
                                  : t("Current Week (Reference)", "Aktuálny týždeň (Referenčný)", "Aktuális hét (Referencia)"))
                              : activeHoveredBucket.isFuture
                              ? (activeResolution === "month"
                                  ? t("🔮 Future Projected Month", "🔮 Budúci projektovaný mesiac", "🔮 Jövőbeli tervezett hónap")
                                  : t("🔮 Future Projected Week", "🔮 Budúci projektovaný týždeň", "🔮 Jövőbeli tervezett hét"))
                              : (activeResolution === "month" || financialMode === "simplified"
                                  ? t("Historical Month", "História (mesiac)", "Múltbéli hónap")
                                  : t("Historical Week", "História", "Múltbéli hét"))}
                          </span>
                          {activeHoveredBucket.isManuallyCalibrated && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-700 border border-amber-200 text-micro font-bold flex items-center gap-1">
                              <Target className="h-3 w-3" />
                              {t("Reconciled Anchor", "Ručne overený stav", "Rögzített állapot")}
                            </span>
                          )}
                        </div>
                        <div className="text-ui text-gray-500">
                          {activeHoveredBucket.items.length}{" "}
                          {financialMode === "simplified"
                            ? t("budget category item(s)", "rozpočtových položiek", "költségvetési tétel")
                            : activeResolution === "month"
                            ? t("financial movement(s) in this month", "finančných pohybov v tomto mesiaci", "pénzügyi tétel ebben a hónapban")
                            : t("financial movement(s) in this week", "finančných pohybov v tomto týždni", "pénzügyi tétel ezen a héten")}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-ui">
                        {/* Income */}
                        <div className="space-y-0.5">
                          <span className="type-overline text-gray-500">{t("Total Income", "Príjmy spolu", "Összes bevétel")}</span>
                          <div className="text-body font-bold text-emerald-600">
                            +{money(activeHoveredBucket.totalIncome)}
                          </div>
                        </div>

                        {/* Expense */}
                        <div className="space-y-0.5">
                          <span className="type-overline text-gray-500">{t("Total Expense", "Výdavky spolu", "Összes kiadás")}</span>
                          <div className="text-body font-bold text-rose-600">
                            -{money(activeHoveredBucket.totalExpense)}
                          </div>
                        </div>

                        {/* Net Difference */}
                        <div className="space-y-0.5 pl-3 border-l border-gray-200">
                          <span className="type-overline text-purple-600">
                            {activeHoveredBucket.isFuture
                              ? (activeResolution === "month" ? t("Monthly Net Rev", "Mesačný zisk", "Havi nettó") : t("Weekly Net Rev", "Týždenný zisk", "Heti nettó"))
                              : (activeResolution === "month" || financialMode === "simplified" ? t("Monthly Net", "Mesačná zmena", "Havi egyenleg") : t("Weekly Net", "Týždenná zmena", "Heti egyenleg"))}
                          </span>
                          <div className={`text-body font-bold ${activeHoveredBucket.netDifference >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                            {activeHoveredBucket.netDifference >= 0 ? "+" : ""}{money(activeHoveredBucket.netDifference)}
                          </div>
                        </div>

                        {/* Cumulative Bank Account Balance + Inline Calibrate Trigger */}
                        <div className="space-y-0.5 pl-3 border-l border-gray-200 bg-emerald-50 px-3 py-1.5 rounded-md border border-emerald-100 flex items-center gap-3">
                          <div>
                            <span className="type-overline text-emerald-700 flex items-center gap-1">
                              <Landmark className="h-3 w-3" />
                              {financialMode === "simplified"
                                ? t("Cumulative Balance", "Kumulatívny zostatok", "Kumulált egyenleg")
                                : t("Bank Balance on Account", "Stav na účte", "Bankszámla egyenleg")}
                            </span>
                            <div className={`text-title-sm font-bold ${activeHoveredBucket.cumulativeBalance >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                              {money(activeHoveredBucket.cumulativeBalance)}
                            </div>
                          </div>
                          
                          <button
                            type="button"
                            onClick={() => handleOpenCalibrator(activeHoveredBucket)}
                            className="p-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition-colors cursor-pointer"
                            title={financialMode === "simplified"
                              ? t("Edit in simplified overview table", "Upraviť v zjednodušenej tabuľke", "Szerkesztés az egyszerűsített táblázatban")
                              : t(`Calibrate Bank Balance for ${activeHoveredBucket.weekLabel}`, `Nastaviť zostatok pre ${activeHoveredBucket.weekLabel}`, `Egyenleg beállítása: ${activeHoveredBucket.weekLabel}`)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Expand / Collapse Data Breakdown Table */}
                  <div className="mt-4 pt-2 border-t border-gray-200 flex justify-between items-center">
                    <button
                      type="button"
                      onClick={() => setIsWeeklyTableOpen(!isWeeklyTableOpen)}
                      className="flex items-center gap-2 text-ui font-semibold text-entity-text hover:underline cursor-pointer"
                    >
                      <CalendarDays className="h-4 w-4" />
                      {financialMode === "simplified"
                        ? (isWeeklyTableOpen
                            ? t("Hide Monthly Breakdown", "Skryť mesačnú tabuľku", "Havi lebontás elrejtése")
                            : t(`Inspect Monthly Breakdown (12 Months of ${tableYear})`, `Zobraziť 12-mesačnú tabuľku (${tableYear})`, `12 havi lebontás megtekintése (${tableYear})`))
                        : activeResolution === "month"
                        ? (isWeeklyTableOpen
                            ? projectionMonths === 0
                              ? t("Hide Monthly Breakdown", "Skryť mesačnú tabuľku", "Havi lebontás elrejtése")
                              : t(
                                  `Hide ${projectionTotalMonths}-Month Projection Table`,
                                  `Skryť ${projectionTotalMonths}-mesačnú tabuľku prognózy`,
                                  `${projectionTotalMonths} hónapos előrejelzési táblázat elrejtése`
                                )
                            : projectionMonths === 0
                              ? t(
                                  `Inspect Monthly Breakdown (${TREND_PAST_MONTHS} Past Months + Current)`,
                                  `Zobraziť podrobnú mesačnú tabuľku (${TREND_PAST_MONTHS} minulé mesiace + aktuálny)`,
                                  `Részletes havi lebontás megtekintése (${TREND_PAST_MONTHS} múltbeli hónap + aktuális)`
                                )
                              : t(
                                  `Inspect Full ${projectionTotalMonths}-Month Breakdown (${TREND_PAST_MONTHS} Past + ${projectionMonths} Future Months)`,
                                  `Zobraziť podrobnú ${projectionTotalMonths}-mesačnú tabuľku (${TREND_PAST_MONTHS} minulé + ${projectionMonths} budúcich mesiacov)`,
                                  `Részletes ${projectionTotalMonths} hónapos lebontás megtekintése (${TREND_PAST_MONTHS} múltbéli + ${projectionMonths} jövőbeli hónap)`
                                ))
                        : (isWeeklyTableOpen
                            ? projectionMonths === 0
                              ? t("Hide Weekly Breakdown", "Skryť týždennú tabuľku", "Heti lebontás elrejtése")
                              : t(
                                  `Hide ${projectionTotalWeeks}-Week Projection Table`,
                                  `Skryť ${projectionTotalWeeks}-týždňovú tabuľku prognózy`,
                                  `${projectionTotalWeeks} hetes előrejelzési táblázat elrejtése`
                                )
                            : projectionMonths === 0
                              ? t(
                                  `Inspect Weekly Breakdown (${TREND_PAST_WEEKS} Past Weeks + Current)`,
                                  `Zobraziť podrobnú týždennú tabuľku (${TREND_PAST_WEEKS} minulé týždne + aktuálny)`,
                                  `Részletes heti lebontás megtekintése (${TREND_PAST_WEEKS} múltbeli hét + aktuális)`
                                )
                              : t(
                                  `Inspect Full ${projectionTotalWeeks}-Week Weekly Breakdown (${TREND_PAST_WEEKS} Past + ${projectionFutureWeeks} Future Weeks)`,
                                  `Zobraziť podrobnú ${projectionTotalWeeks}-týždňovú tabuľku (${TREND_PAST_WEEKS} minulé + ${projectionFutureWeeks} budúcich týždňov)`,
                                  `Részletes ${projectionTotalWeeks} hetes lebontás megtekintése (${TREND_PAST_WEEKS} múltbéli + ${projectionFutureWeeks} jövőbeli hét)`
                                ))}
                      {isWeeklyTableOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>
                    <span className="text-caption text-gray-500">
                      {financialMode === "simplified"
                        ? t(`Year ${tableYear} • Pure overview table values`, `Rok ${tableYear} • Čisté hodnoty z tabuľky`, `${tableYear}. év • Tiszta táblázat értékek`)
                        : projectionMonths === 0
                        ? t("Forecast off", "Prognóza vypnutá", "Előrejelzés kikapcsolva")
                        : activeResolution === "month"
                          ? t(
                              `Total Horizon: ${projectionTotalMonths} Months (${projectionMonths} Months Forward)`,
                              `Časový horizont: ${projectionTotalMonths} mesiacov (${skMonths(projectionMonths)} dopredu)`,
                              `Teljes időtáv: ${projectionTotalMonths} hónap (${projectionMonths} hónap előre)`
                            )
                          : t(
                              `Total Horizon: ${projectionTotalWeeks} Weeks (${projectionMonths} Months Forward)`,
                              `Časový horizont: ${projectionTotalWeeks} týždňov (${skMonths(projectionMonths)} dopredu)`,
                              `Teljes időtáv: ${projectionTotalWeeks} hét (${projectionMonths} hónap előre)`
                            )}
                    </span>
                  </div>

                  {/* Data Table (Breakdown of past + future periods) */}
                  {isWeeklyTableOpen && (
                    <div className="mt-3 overflow-clip rounded-lg border border-gray-200 animate-in fade-in duration-200">
                      <div ref={breakdownWrapRef} className="table-page-wrap">
                      <table className="w-full text-left text-ui">
                        <thead className="table-page-sticky-head type-overline text-gray-500 border-b border-gray-200">
                          <tr>
                            <th className="sticky z-10 bg-gray-50 py-3 px-4">{activeResolution === "month" || financialMode === "simplified" ? t("Month / Period", "Mesiac / Obdobie", "Hónap / Időszak") : t("Week / Period", "Týždeň / Obdobie", "Hét / Időszak")}</th>
                            <th className="sticky z-10 bg-gray-50 py-3 px-4">{t("Type", "Typ", "Típus")}</th>
                            <th className="sticky z-10 bg-gray-50 py-3 px-4 text-right">{t("Cumulative Income", "Príjmy", "Bevételek")}</th>
                            <th className="sticky z-10 bg-gray-50 py-3 px-4 text-right">{t("Cumulative Expense", "Výdavky", "Kiadások")}</th>
                            <th className="sticky z-10 bg-gray-50 py-3 px-4 text-right">{activeResolution === "month" || financialMode === "simplified" ? t("Monthly Net Flow", "Mesačný čistý tok", "Havi nettó folyam") : t("Weekly Net Flow", "Týždenný čistý tok", "Heti nettó folyam")}</th>
                            <th className="sticky z-10 bg-gray-50 py-3 px-4 text-right text-entity-text">{financialMode === "simplified" ? t("🏦 Cumulative Balance", "🏦 Kumulatívny stav", "🏦 Kumulált egyenleg") : t("🏦 Bank Account Balance", "🏦 Stav na účte", "🏦 Bankszámla egyenleg")}</th>
                            <th className="sticky z-10 bg-gray-50 py-3 px-4 text-center">{financialMode === "simplified" ? t("Action", "Akcia", "Művelet") : t("Calibration", "Nastavenie", "Kalibráció")}</th>
                            <th className="sticky z-10 bg-gray-50 py-3 px-4 text-center">{financialMode === "simplified" ? t("Items", "Položky", "Tételek") : t("Movements", "Pohyby", "Tételek")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200 font-medium">
                          {trendData.map((w) => (
                            <tr
                              key={w.weekLabel + w.startIso}
                              className={`hover:bg-gray-50 transition-colors ${
                                w.isCurrent
                                  ? "bg-entity-subtle font-semibold"
                                  : w.isFuture
                                  ? "bg-purple-50/30"
                                  : ""
                              }`}
                            >
                              <td className="py-2.5 px-4">
                                <div className="font-semibold text-gray-900">{w.weekLabel} {activeResolution === "month" || financialMode === "simplified" ? w.year : ""}</div>
                                <div className="text-micro text-gray-500">{w.dateRangeLabel} ({w.year})</div>
                              </td>
                              <td className="py-2.5 px-4">
                                {w.isCurrent ? (
                                  <span className="px-2 py-0.5 rounded-md bg-entity-subtle text-entity-text border border-entity-border text-micro font-semibold">
                                    {activeResolution === "month" || financialMode === "simplified" ? t("Current Month", "Tento mesiac", "Aktuális hónap") : t("Current Week", "Tento týždeň", "Aktuális hét")}
                                  </span>
                                ) : financialMode === "simplified" ? (
                                  <span className="px-2 py-0.5 rounded-md bg-gray-100 text-gray-600 text-micro">
                                    {t("Month", "Mesiac", "Hónap")}
                                  </span>
                                ) : w.isFuture ? (
                                  <span className="px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 border border-purple-200 text-micro font-semibold">
                                    {t("🔮 Projected", "🔮 Prognóza", "🔮 Tervezett")}
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-md bg-gray-100 text-gray-600 text-micro">
                                    {t("Historical", "História", "Múltbéli")}
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-right font-semibold text-emerald-600 tabular-nums">
                                {money(w.totalIncome)}
                              </td>
                              <td className="py-2.5 px-4 text-right font-semibold text-rose-600 tabular-nums">
                                {money(w.totalExpense)}
                              </td>
                              <td className={`py-2.5 px-4 text-right font-semibold tabular-nums ${w.netDifference >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                                {w.netDifference >= 0 ? "+" : ""}{money(w.netDifference)}
                              </td>
                              <td className={`py-2.5 px-4 text-right font-semibold tabular-nums ${w.cumulativeBalance >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                                <div className="flex items-center justify-end gap-1.5">
                                  <span>{money(w.cumulativeBalance)}</span>
                                  {w.isManuallyCalibrated && (
                                    <span className="px-1.5 py-0.5 rounded-md text-micro bg-amber-50 text-amber-700 border border-amber-200 font-semibold">
                                      🎯 {t("Set", "Nastavené", "Fix")}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 px-4 text-center">
                                {financialMode === "simplified" ? (
                                  <button
                                    type="button"
                                    onClick={() => setActiveTab("table")}
                                    className="px-2 py-1 bg-white hover:bg-entity-subtle text-gray-700 hover:text-entity-text rounded-md text-micro font-semibold border border-gray-200 transition-colors inline-flex items-center gap-1 cursor-pointer"
                                    title={t("Edit in simplified overview table", "Upraviť v zjednodušenej tabuľke", "Szerkesztés az egyszerűsített táblázatban")}
                                  >
                                    <Pencil className="h-3 w-3" />
                                    <span>{t("Edit", "Upraviť", "Szerkesztés")}</span>
                                  </button>
                                ) : canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenCalibrator(w)}
                                    className="px-2 py-1 bg-white hover:bg-entity-subtle text-gray-700 hover:text-entity-text rounded-md text-micro font-semibold border border-gray-200 transition-colors inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Pencil className="h-3 w-3" />
                                    <span>{w.isManuallyCalibrated ? t("Edit", "Upraviť", "Módosít") : t("Calibrate", "Nastaviť", "Beállít")}</span>
                                  </button>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-center">
                                <span className="px-2 py-0.5 rounded-md bg-gray-100 text-micro text-gray-600 font-semibold tabular-nums">
                                  {w.items.length}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      </div>
                      <StickyHScrollbar target={breakdownWrapEl} />
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* 4. PERIOD-SPECIFIC BANK BALANCE CALIBRATION DIALOG */}
          {calibratingWeek && (
            <div className="fixed inset-0 bg-gray-900/50 z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
              <div className="bg-white rounded-lg border border-gray-200 shadow-xl w-full max-w-md p-6 space-y-5 animate-in zoom-in-95 duration-150">
                <div className="flex items-center justify-between pb-3 border-b border-gray-200">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-md bg-entity-subtle text-entity-text border border-entity-border">
                      <Landmark className="h-5 w-5" />
                    </div>
                    <div>
                      <h4 className="text-body font-semibold text-gray-900">
                        {activeResolution === "month"
                          ? t(`Calibrate Bank Balance for ${calibratingWeek.weekLabel} ${calibratingWeek.year}`, `Nastaviť zostatok na účte pre ${calibratingWeek.weekLabel} ${calibratingWeek.year}`, `Havi egyenleg beállítása: ${calibratingWeek.weekLabel} ${calibratingWeek.year}`)
                          : t(`Calibrate Bank Balance for ${calibratingWeek.weekLabel}`, `Nastaviť zostatok na účte pre ${calibratingWeek.weekLabel}`, `Heti egyenleg beállítása: ${calibratingWeek.weekLabel}`)}
                      </h4>
                      <p className="text-caption text-gray-500">
                        {calibratingWeek.dateRangeLabel} ({calibratingWeek.year})
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCalibratingWeek(null)}
                    className="text-gray-400 hover:text-gray-700 p-1.5 rounded-md hover:bg-gray-100 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-2">
                  <label className="text-ui font-semibold text-gray-700 block">
                    {activeResolution === "month"
                      ? t("Real Verified Bank Balance at this Month (€)", "Skutočný stav na účte v tomto mesiaci (€)", "Valós bankszámla egyenleg ebben a hónapban (€)")
                      : t("Real Verified Bank Balance at this Week (€)", "Skutočný stav na účte v tomto týždni (€)", "Valós bankszámla egyenleg ezen a héten (€)")}
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      value={calibratingVal}
                      onChange={(e) => setCalibratingVal(e.target.value)}
                      placeholder="48500"
                      className="w-full pl-3.5 pr-10 py-2 bg-white border border-gray-200 rounded-md text-title-sm font-semibold text-gray-900 tabular-nums shadow-2xs focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity"
                      autoFocus
                    />
                    <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-body font-semibold text-gray-400">€</span>
                  </div>
                  <p className="text-caption text-gray-500">
                    {t(
                      "Setting this anchor will recalculate the entire timeline: subsequent periods will add cash flow starting from this sum, and preceding periods will back-calculate.",
                      "Nastavenie tejto kotvy prepočíta celú časovú os: nasledujúce obdobia budú pripočítavať zmeny k tejto sume.",
                      "A rögzítés újraszámolja a teljes idővonalat: a következő időszakok ebből az összegből építkeznek."
                    )}
                  </p>
                </div>

                {/* Quick adjustments */}
                <div className="space-y-1.5">
                  <span className="type-overline text-gray-500 block">
                    {t("Quick Adjustments", "Rýchle úpravy", "Gyors módosítás")}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: "+1 000 €", add: 1000 },
                      { label: "+5 000 €", add: 5000 },
                      { label: "+10 000 €", add: 10000 },
                      { label: "-1 000 €", add: -1000 },
                      { label: "-5 000 €", add: -5000 },
                      { label: "48 500 €", set: 48500 }
                    ].map((btn, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          const curr = parseFloat(calibratingVal) || 0;
                          if (btn.set !== undefined) {
                            setCalibratingVal(String(btn.set));
                          } else {
                            setCalibratingVal(String(curr + (btn.add || 0)));
                          }
                        }}
                        className="px-2.5 py-1 bg-gray-100 hover:bg-gray-200 border border-gray-200 rounded-md text-ui font-semibold text-gray-700 transition-colors cursor-pointer"
                      >
                        {btn.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Footer action buttons */}
                <div className="pt-3 border-t border-gray-200 flex items-center justify-between gap-2">
                  <div>
                    {calibratingWeek.isManual && (
                      <button
                        type="button"
                        onClick={() => handleResetWeeklyCalibration(calibratingWeek.startIso)}
                        className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-md text-ui font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {t("Reset to Auto", "Vrátiť na auto", "Visszaállítás")}
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCalibratingWeek(null)}
                      className="px-3.5 py-2 text-ui font-semibold text-gray-600 hover:text-gray-900 rounded-md hover:bg-gray-100 cursor-pointer"
                    >
                      {t("Cancel", "Zrušiť", "Mégse")}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveWeeklyCalibration(calibratingWeek.startIso, parseFloat(calibratingVal))}
                      className="px-4 py-2 bg-entity-solid hover:bg-entity-solid-hover text-white text-ui font-semibold rounded-md flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                    >
                      <Check className="h-4 w-4" />
                      {t("Save & Recalculate Timeline", "Uložiť a prepočítať os", "Mentés és újraszámolás")}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4.5 TAB CONTENT: OVERVIEW TABLE MATRIX (EXPENSES -> INCOMES -> SUMMARY) */}
      {!showSettings && activeTab === "table" && (
        <div className="space-y-4 animate-in fade-in duration-200">
          {/* THE MATRIX DATA TABLE CONTAINER */}
          <div className="bg-white rounded-lg border border-gray-200 shadow-xs overflow-clip">
            {/* Sleek Single-Line Table Toolbar */}
            <div className="px-3 ws-sm:px-5 py-2.5 ws-sm:py-3 border-b border-gray-200 flex flex-col ws-sm:flex-row ws-sm:items-center ws-sm:justify-between gap-2.5 ws-sm:gap-3 bg-gray-50">
              {/* Category Search Filter */}
              <div className="relative w-full ws-sm:w-56">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
                <input
                  type="text"
                  value={tableSearchQuery}
                  onChange={(e) => setTableSearchQuery(e.target.value)}
                  placeholder={t("Filter categories...", "Filtrovať kategórie...", "Kategóriák szűrése...")}
                  className="w-full pl-8 pr-3 py-1 bg-white border border-gray-200 rounded-md text-ui text-gray-900 focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity shadow-2xs"
                />
                {tableSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setTableSearchQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              {/* Granularity & Year & Value Mode Switchers */}
              <div className="flex flex-wrap ws-sm:flex-nowrap items-center gap-2 w-full ws-sm:w-auto">
                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5 ws-sm:pb-0 max-w-full">
                  {/* Granularity Switcher */}
                  <div className="bg-gray-100 p-0.5 rounded-md flex items-center gap-0.5 border border-gray-200 shrink-0">
                    {[
                      { id: "week", label: t("Week", "Týždeň", "Hét") },
                      { id: "month", label: t("Month", "Mesiac", "Hónap") },
                      { id: "quarter", label: t("Quarter", "Kvartál", "Negyedév") },
                      { id: "half", label: t("Half-year", "Polrok", "Félév") },
                      { id: "year", label: t("Year", "Rok", "Év") }
                    ].map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setTableGranularity(g.id as any)}
                        className={`px-2 ws-sm:px-2.5 py-1 rounded-sm text-caption font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                          tableGranularity === g.id
                            ? "bg-white text-entity-text shadow-2xs border border-entity-border"
                            : "text-gray-600 hover:text-gray-900"
                        }`}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>

                  {/* Year Navigator (for month, quarter, week) */}
                  {(tableGranularity === "month" || tableGranularity === "quarter" || tableGranularity === "half" || tableGranularity === "week") && (
                    <div className="flex items-center bg-gray-100 px-1 py-0.5 rounded-md border border-gray-200 shrink-0">
                      <button
                        type="button"
                        onClick={() => setTableYear(tableYear - 1)}
                        className="p-1 hover:bg-white rounded-sm text-gray-600 transition-colors cursor-pointer"
                        title={t("Previous Year", "Predchádzajúci rok", "Előző év")}
                      >
                        <ChevronDown className="h-3 w-3 rotate-90" />
                      </button>
                      <span className="px-1.5 ws-sm:px-2 text-caption font-semibold text-gray-900 tabular-nums select-none">
                        {tableYear}
                      </span>
                      <button
                        type="button"
                        onClick={() => setTableYear(tableYear + 1)}
                        className="p-1 hover:bg-white rounded-sm text-gray-600 transition-colors cursor-pointer"
                        title={t("Next Year", "Nasledujúci rok", "Következő év")}
                      >
                        <ChevronDown className="h-3 w-3 -rotate-90" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Real vs Estimated Value Mode Toggle */}
                <div className="bg-gray-100 p-0.5 rounded-md flex items-center gap-0.5 border border-gray-200 overflow-x-auto scrollbar-none max-w-full shrink-0">
                  <button
                    type="button"
                    onClick={() => setTableValueMode("both")}
                    className={`px-1.5 ws-sm:px-2 py-1 rounded-sm text-micro font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      tableValueMode === "both"
                        ? "bg-white text-gray-900 shadow-2xs border border-gray-200"
                        : "text-gray-600 hover:text-gray-900"
                    }`}
                  >
                    {t("Real + Est", "Skutočnosť + Plán", "Tény + Terv")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTableValueMode("real")}
                    className={`px-1.5 ws-sm:px-2 py-1 rounded-sm text-micro font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      tableValueMode === "real"
                        ? "bg-entity-solid text-white shadow-2xs"
                        : "text-gray-600 hover:text-gray-900"
                    }`}
                  >
                    {t("Real", "Skutočnosť", "Tény")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTableValueMode("estimated")}
                    className={`px-1.5 ws-sm:px-2 py-1 rounded-sm text-micro font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      tableValueMode === "estimated"
                        ? "bg-purple-600 text-white shadow-2xs"
                        : "text-gray-600 hover:text-gray-900"
                    }`}
                  >
                    {t("Est", "Plán", "Terv")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTableValueMode("total")}
                    className={`px-1.5 ws-sm:px-2 py-1 rounded-sm text-micro font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      tableValueMode === "total"
                        ? "bg-entity-solid text-white shadow-2xs"
                        : "text-gray-600 hover:text-gray-900"
                    }`}
                  >
                    {t("Combined", "Spolu", "Összesen")}
                  </button>
                </div>

                {/* Operating Mode Quick Toggle */}
                {setFinancialMode && (
                  <div className="bg-gray-100 p-0.5 rounded-md flex items-center gap-0.5 border border-gray-200 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFinancialMode("connected")}
                      className={`px-2 py-1 rounded-sm text-micro font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        financialMode === "connected"
                          ? "bg-white text-entity-text shadow-2xs border border-entity-border"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                      title={t("Connected: synced with financial movements", "Prepojený: synchronizovaný s pohybmi", "Összekapcsolt: mozgásokkal szinkronizálva")}
                    >
                      {t("Connected", "Prepojený", "Összekapcsolt")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFinancialMode("simplified")}
                      className={`px-2 py-1 rounded-sm text-micro font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        financialMode === "simplified"
                          ? "bg-entity-solid text-white shadow-2xs"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                      title={t("Simplified: Excel-like editable table with equations", "Zjednodušený: excelovská tabuľka s rovnicami", "Egyszerűsített: excel táblázat egyenletekkel")}
                    >
                      ⚡ {t("Simplified", "Zjednodušený", "Egyszerűsített")}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Mobile swipe helper */}
            <div className="ws-sm:hidden px-3 py-1.5 bg-gray-100/70 border-b border-gray-200 flex items-center justify-between text-micro text-gray-500 font-medium select-none">
              <span className="flex items-center gap-1">👉 <span>{t("Swipe horizontally for periods", "Potiahnutím zobrazíte ďalšie obdobia", "Lapozzon oldalra az időszakokhoz")}</span></span>
              <span className="font-bold text-gray-700">{tableGranularity.toUpperCase()} • {tableYear}</span>
            </div>

            <div ref={periodWrapRef} className="table-page-wrap scrollbar-thin overscroll-x-contain">
              <table className="w-full text-left text-ui border-collapse">
                {/* Sticky Header */}
                <thead className="table-page-sticky-head border-b border-gray-200 ">
                  <tr>
                    <th className="w-35 min-w-35 max-w-35 ws-sm:w-80 ws-sm:min-w-80 ws-sm:max-w-80 py-2.5 ws-sm:py-3 px-2 ws-sm:px-4 sticky left-0 bg-gray-100  z-40 type-overline text-gray-600  border-r-2 border-gray-200  shadow-[2px_0_4px_rgba(0,0,0,0.04)]">
                      <span className="hidden ws-sm:inline">
                        {t("Category Structure (3 Levels)", "Štruktúra kategórií (3 úrovne)", "Kategória struktúra (3 szint)")}
                      </span>
                      <span className="ws-sm:hidden">
                        {t("Categories", "Kategórie", "Kategóriák")}
                      </span>
                    </th>
                    {overviewTableData.columns.map((col) => (
                      <th
                        key={col.id}
                        className={`py-2 ws-sm:py-3 px-2 ws-sm:px-3 text-right type-overline min-w-21.25 ws-sm:min-w-27.5 ${
                          col.isCurrent
                            ? "bg-entity-subtle  text-entity-text  border-x border-entity-border "
                            : "text-gray-600 "
                        }`}
                      >
                        <div className="flex flex-col items-end">
                          <span>{col.label}</span>
                          {col.subLabel && <span className="text-micro font-medium opacity-60 lowercase">{col.subLabel}</span>}
                        </div>
                      </th>
                    ))}
                    <th className="py-2.5 ws-sm:py-3 px-2.5 ws-sm:px-4 text-right type-overline min-w-25 ws-sm:min-w-32.5 bg-gray-100  text-gray-900  border-l border-gray-200  relative ws-sm:sticky ws-sm:right-0 z-30">
                      {t("Total", "Spolu", "Összesen")}
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-gray-100  font-medium">
                  {/* ======================================================== */}
                  {/* SECTION 1: EXPENSES (TOP OF TABLE) */}
                  {/* ======================================================== */}
                  <tr
                    onDragOver={(e) => handleTableCategoryDragOver(e, null, "expense")}
                    onDrop={handleTableCategoryDrop}
                    className={`bg-rose-50 border-y-2 border-rose-200 ${draggedTableCat?.type === "expense" && tableCatDropTarget?.targetId === null ? "ring-2 ring-inset ring-rose-500" : ""}`}
                  >
                    <td className="w-35 min-w-35 max-w-35 ws-sm:w-80 ws-sm:min-w-80 ws-sm:max-w-80 py-2 ws-sm:py-2.5 px-2 ws-sm:px-4 sticky left-0 z-20 bg-rose-50  border-r-2 border-rose-200  shadow-[2px_0_4px_rgba(0,0,0,0.04)]">
                      <div className="flex items-center justify-between gap-1 type-overline text-rose-700 ">
                        <div className="flex items-center gap-1 ws-sm:gap-2 truncate">
                          <TrendingDown className="h-3.5 w-3.5 ws-sm:h-4 ws-sm:w-4 shrink-0" />
                          <span className="truncate">{t("Expenses", "Výdavky", "Kiadások")}</span>
                        </div>
                        <button
                          type="button"
                          onClick={areAllExpensesExpanded ? collapseAllExpenseCategories : expandAllExpenseCategories}
                          className="flex items-center gap-0.5 ws-sm:gap-1 px-1 ws-sm:px-2 py-0.5 rounded-lg bg-rose-100 hover:bg-rose-200   text-rose-700  text-micro font-bold tracking-normal normal-case transition-colors cursor-pointer shrink-0"
                          title={areAllExpensesExpanded ? t("Collapse all expense categories", "Zbaliť výdavky", "Kiadások becsukása") : t("Expand all expense categories", "Rozbaliť výdavky", "Kiadások kinyitása")}
                        >
                          {areAllExpensesExpanded ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
                          <span className="hidden ws-sm:inline">{areAllExpensesExpanded ? t("Collapse", "Zbaliť", "Becsuk") : t("Expand", "Rozbaliť", "Kinyit")}</span>
                        </button>
                      </div>
                    </td>
                    <td colSpan={overviewTableData.columns.length + 1} className="py-2 ws-sm:py-2.5 px-2 ws-sm:px-4 bg-rose-50/60 " />
                  </tr>

                  {/* Render Expense Categories Recursively */}
                  {categoryTree.expenseTree.map((rootCat) => renderCategoryMatrixRow(rootCat, 1, "expense"))}
                  {renderUncategorizedMatrixRow("expense")}

                  {/* SUB-TOTAL EXPENSES ROW */}
                  <tr
                    onDragOver={(e) => handleTableCategoryDragOver(e, null, "expense")}
                    onDrop={handleTableCategoryDrop}
                    className={`bg-rose-100/60 font-bold border-y-2 border-rose-300 ${draggedTableCat?.type === "expense" && tableCatDropTarget?.targetId === null ? "ring-2 ring-inset ring-rose-500" : ""}`}
                  >
                    <td className="w-35 min-w-35 max-w-35 ws-sm:w-80 ws-sm:min-w-80 ws-sm:max-w-80 py-2 ws-sm:py-3 px-2 ws-sm:px-4 sticky left-0 bg-rose-100  z-20 text-rose-800  border-r-2 border-rose-300  shadow-[2px_0_4px_rgba(0,0,0,0.05)]">
                      <div className="flex items-center gap-1 ws-sm:gap-2">
                        <ArrowDownRight className="h-3.5 w-3.5 ws-sm:h-4 ws-sm:w-4 text-rose-600 shrink-0" />
                        <span className="truncate text-caption">{t("Total Expenses", "Výdavky spolu", "Összes kiadás")}{tableSearchTotalSuffix}</span>
                      </div>
                    </td>
                    {overviewTableData.columns.map((col) => {
                      const val = overviewTableData.totalExpensesByCol[col.id];
                      return (
                        <td key={"sub-exp-" + col.id} className="py-2 ws-sm:py-3 px-2 ws-sm:px-3 text-right">
                          {renderTableCellValue(val, "expense")}
                        </td>
                      );
                    })}
                    <td className="py-2 ws-sm:py-3 px-2.5 ws-sm:px-4 text-right font-extrabold bg-rose-100  border-l border-gray-200  relative ws-sm:sticky ws-sm:right-0 z-20 min-w-25 ws-sm:min-w-32.5">
                      {renderTableCellValue(overviewTableData.totalExpenseSummary, "expense")}
                    </td>
                  </tr>

                  {/* ======================================================== */}
                  {/* SECTION 2: INCOMES (RIGHT BELOW EXPENSES) */}
                  {/* ======================================================== */}
                  <tr
                    onDragOver={(e) => handleTableCategoryDragOver(e, null, "income")}
                    onDrop={handleTableCategoryDrop}
                    className={`bg-emerald-50 border-y-2 border-emerald-200 ${draggedTableCat?.type === "income" && tableCatDropTarget?.targetId === null ? "ring-2 ring-inset ring-emerald-500" : ""}`}
                  >
                    <td className="w-35 min-w-35 max-w-35 ws-sm:w-80 ws-sm:min-w-80 ws-sm:max-w-80 py-2 ws-sm:py-2.5 px-2 ws-sm:px-4 sticky left-0 z-20 bg-emerald-50  border-r-2 border-emerald-200  shadow-[2px_0_4px_rgba(0,0,0,0.04)]">
                      <div className="flex items-center justify-between gap-1 type-overline text-emerald-700 ">
                        <div className="flex items-center gap-1 ws-sm:gap-2 truncate">
                          <TrendingUp className="h-3.5 w-3.5 ws-sm:h-4 ws-sm:w-4 shrink-0" />
                          <span className="truncate">{t("Incomes", "Príjmy", "Bevételek")}</span>
                        </div>
                        <button
                          type="button"
                          onClick={areAllIncomesExpanded ? collapseAllIncomeCategories : expandAllIncomeCategories}
                          className="flex items-center gap-0.5 ws-sm:gap-1 px-1 ws-sm:px-2 py-0.5 rounded-lg bg-emerald-100 hover:bg-emerald-200   text-emerald-700  text-micro font-bold tracking-normal normal-case transition-colors cursor-pointer shrink-0"
                          title={areAllIncomesExpanded ? t("Collapse all income categories", "Zbaliť príjmy", "Bevételek becsukása") : t("Expand all income categories", "Rozbaliť príjmy", "Bevételek kinyitása")}
                        >
                          {areAllIncomesExpanded ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
                          <span className="hidden ws-sm:inline">{areAllIncomesExpanded ? t("Collapse", "Zbaliť", "Becsuk") : t("Expand", "Rozbaliť", "Kinyit")}</span>
                        </button>
                      </div>
                    </td>
                    <td colSpan={overviewTableData.columns.length + 1} className="py-2 ws-sm:py-2.5 px-2 ws-sm:px-4 bg-emerald-50/60 " />
                  </tr>

                  {/* Render Income Categories Recursively */}
                  {categoryTree.incomeTree.map((rootCat) => renderCategoryMatrixRow(rootCat, 1, "income"))}
                  {renderUncategorizedMatrixRow("income")}

                  {/* SUB-TOTAL INCOMES ROW */}
                  <tr
                    onDragOver={(e) => handleTableCategoryDragOver(e, null, "income")}
                    onDrop={handleTableCategoryDrop}
                    className={`bg-emerald-100/60 font-bold border-y-2 border-emerald-300 ${draggedTableCat?.type === "income" && tableCatDropTarget?.targetId === null ? "ring-2 ring-inset ring-emerald-500" : ""}`}
                  >
                    <td className="w-35 min-w-35 max-w-35 ws-sm:w-80 ws-sm:min-w-80 ws-sm:max-w-80 py-2 ws-sm:py-3 px-2 ws-sm:px-4 sticky left-0 bg-emerald-100  z-20 text-emerald-800  border-r-2 border-emerald-300  shadow-[2px_0_4px_rgba(0,0,0,0.05)]">
                      <div className="flex items-center gap-1 ws-sm:gap-2">
                        <ArrowUpRight className="h-3.5 w-3.5 ws-sm:h-4 ws-sm:w-4 text-emerald-600 shrink-0" />
                        <span className="truncate text-caption">{t("Total Incomes", "Príjmy spolu", "Összes bevétel")}{tableSearchTotalSuffix}</span>
                      </div>
                    </td>
                    {overviewTableData.columns.map((col) => {
                      const val = overviewTableData.totalIncomesByCol[col.id];
                      return (
                        <td key={"sub-inc-" + col.id} className="py-2 ws-sm:py-3 px-2 ws-sm:px-3 text-right">
                          {renderTableCellValue(val, "income")}
                        </td>
                      );
                    })}
                    <td className="py-2 ws-sm:py-3 px-2.5 ws-sm:px-4 text-right font-extrabold bg-emerald-100  border-l border-gray-200  relative ws-sm:sticky ws-sm:right-0 z-20 min-w-25 ws-sm:min-w-32.5">
                      {renderTableCellValue(overviewTableData.totalIncomeSummary, "income")}
                    </td>
                  </tr>

                  {/* ======================================================== */}
                  {/* SECTION 3: SUMMARY (NET FLOW & BALANCE) AT TABLE END */}
                  {/* ======================================================== */}
                  <tr className="bg-gray-100  border-y-2 border-gray-300 ">
                    <td className="w-35 min-w-35 max-w-35 ws-sm:w-80 ws-sm:min-w-80 ws-sm:max-w-80 py-2 ws-sm:py-2.5 px-2 ws-sm:px-4 sticky left-0 z-20 bg-gray-100  border-r-2 border-gray-300  shadow-[2px_0_4px_rgba(0,0,0,0.04)]">
                      <div className="flex items-center gap-1 ws-sm:gap-2 type-overline text-gray-800 ">
                        <Landmark className="h-3.5 w-3.5 ws-sm:h-4 ws-sm:w-4 text-purple-600 shrink-0" />
                        <span className="truncate">{t("Summary", "Zhrnutie", "Összesítő")}</span>
                      </div>
                    </td>
                    <td colSpan={overviewTableData.columns.length + 1} className="py-2 ws-sm:py-2.5 px-2 ws-sm:px-4 bg-gray-100/80 " />
                  </tr>

                  {/* Row: Net Profit / Cash Flow (Income - Expense) */}
                  <tr className="bg-purple-50/50  font-bold border-b border-gray-200 ">
                    <td className="w-35 min-w-35 max-w-35 ws-sm:w-80 ws-sm:min-w-80 ws-sm:max-w-80 py-2 ws-sm:py-3 px-2 ws-sm:px-4 sticky left-0 bg-purple-50  z-20 text-purple-900  border-r-2 border-purple-300  shadow-[2px_0_4px_rgba(0,0,0,0.05)]">
                      <div className="flex items-center gap-1 ws-sm:gap-2">
                        <Coins className="h-3.5 w-3.5 ws-sm:h-4 ws-sm:w-4 text-purple-600 shrink-0" />
                        <span className="truncate text-caption">
                          <span className="hidden ws-sm:inline">{t("Net Cash Flow (Diff = Income − Expense)", "Čistý rozdiel (Príjmy − Výdavky)", "Nettó eredmény (Bevétel − Kiadás)")}</span>
                          <span className="ws-sm:hidden">{t("Net Flow (Diff)", "Čistý rozdiel", "Nettó diff")}</span>
                          {tableSearchTotalSuffix}
                        </span>
                      </div>
                    </td>
                    {overviewTableData.columns.map((col) => {
                      const net = overviewTableData.netCashFlowByCol[col.id];
                      return (
                        <td key={"net-" + col.id} className="py-2 ws-sm:py-3 px-2 ws-sm:px-3 text-right">
                          {renderTableCellValue(net, "net")}
                        </td>
                      );
                    })}
                    <td className="py-2 ws-sm:py-3 px-2.5 ws-sm:px-4 text-right font-bold bg-purple-100  border-l border-gray-200  relative ws-sm:sticky ws-sm:right-0 z-20 min-w-25 ws-sm:min-w-32.5">
                      {renderTableCellValue(overviewTableData.netSummary, "net")}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <StickyHScrollbar target={periodWrapEl} />
          </div>
        </div>
      )}

      {/* 4.6 TAB CONTENT: CHRONOLOGICAL MOVEMENTS LEDGER (TAB 3) */}
      {!showSettings && activeTab === "movements" && (
        <div className="space-y-4 animate-in fade-in duration-200">
          {/* MOVEMENTS CONTROL & FILTER CARD */}
          <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-xs space-y-3">
            {/* Top Row: Title, KPI summary chips, Add buttons, Sort toggle */}
            <div className="flex flex-col ws-lg:flex-row ws-lg:items-center ws-lg:justify-between gap-3 pb-3 border-b border-gray-200">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Coins className="h-5 w-5 text-entity-text" />
                  <h3 className="text-body font-semibold text-gray-900">
                    {t("All Financial Movements", "Všetky finančné pohyby", "Összes pénzügyi mozgás")}
                  </h3>
                  <span className="px-2 py-0.5 rounded-md text-ui font-semibold bg-gray-100 text-gray-700 tabular-nums">
                    {movementsSummary.count}
                  </span>
                  {movementsSummary.forecastCount > 0 && (
                    <span className="px-2 py-0.5 rounded-md text-ui font-semibold bg-violet-50 text-violet-700 border border-violet-200 tabular-nums">
                      +{expectedCountLabel(movementsSummary.forecastCount)}
                    </span>
                  )}
                </div>

                {/* Live Total KPI Pills */}
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2 text-ui font-semibold">
                    <span className="px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 tabular-nums">
                      {t("Incomes:", "Príjmy:", "Bevételek:")} +{money(movementsSummary.income)}
                    </span>
                    <span className="px-2.5 py-1 rounded-md bg-rose-50 text-rose-700 border border-rose-200 tabular-nums">
                      {t("Expenses:", "Výdavky:", "Kiadások:")} -{money(movementsSummary.expense)}
                    </span>
                    <span className={`px-2.5 py-1 rounded-md border tabular-nums ${
                      movementsSummary.net >= 0
                        ? "bg-entity-subtle text-entity-text border-entity-border"
                        : "bg-rose-50 text-rose-700 border-rose-200"
                    }`}>
                      {t("Net:", "Čistý rozdiel:", "Nettó:")} {movementsSummary.net >= 0 ? "+" : ""}{money(movementsSummary.net)}
                    </span>

                    {/* The forecast is kept in its own pill: it is not money in the account. */}
                    {movementsSummary.forecastCount > 0 && (
                      <span
                        className="px-2.5 py-1 rounded-md bg-violet-50 text-violet-700 border border-dashed border-violet-300 flex items-center gap-1.5 tabular-nums"
                        title={t(
                          "Expected, not settled — this is not counted in the totals on the left",
                          "Očakávané, neuhradené — nie je započítané v sumách vľavo",
                          "Várható, nem teljesült — a bal oldali összegek ezt nem tartalmazzák"
                        )}
                      >
                        <Telescope className="h-3.5 w-3.5" />
                        {t("Expected net:", "Očakávaný rozdiel:", "Várható nettó:")}{" "}
                        {movementsSummary.expectedNet >= 0 ? "+" : ""}{money(movementsSummary.expectedNet)}
                      </span>
                    )}
                  </div>

                  {/* The totals above are settled money only; this line shows the
                      still-expected part beside them, never added in (see F4). */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-0.5 text-micro font-semibold text-gray-500">
                    <span>
                      {t("Income:", "Príjmy:", "Bevételek:")} +{money(movementsSummary.incomeReal)}{" "}
                      {t("settled", "skutočnosť", "tény")} · +{money(movementsSummary.incomeEstimated)}{" "}
                      {t("expected", "plán", "terv")}
                    </span>
                    <span>
                      {t("Expense:", "Výdavky:", "Kiadások:")} -{money(movementsSummary.expenseReal)}{" "}
                      {t("settled", "skutočnosť", "tény")} · -{money(movementsSummary.expenseEstimated)}{" "}
                      {t("expected", "plán", "terv")}
                    </span>
                  </div>
                </div>
              </div>

              {/* Actions: Sort order toggle & Quick Add Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Forecast overlay toggle */}
                <button
                  type="button"
                  onClick={() => {
                    setShowFutureMovements((prev) => !prev);
                    setFutureHorizonMonths(1);
                  }}
                  aria-pressed={showFutureMovements}
                  className={`px-3 py-1.5 text-ui font-semibold rounded-md flex items-center gap-1.5 cursor-pointer transition-colors border ${
                    showFutureMovements
                      ? "bg-violet-600 text-white border-violet-600 shadow-xs"
                      : "bg-violet-50 text-violet-700 border-violet-200 hover:bg-violet-100"
                  }`}
                  title={t(
                    "Draw the movements that have not happened yet into the ledger",
                    "Zobraziť v knihe aj pohyby, ktoré sa ešte nestali",
                    "A még meg nem történt tételek megjelenítése a listában"
                  )}
                >
                  <Telescope className="h-3.5 w-3.5" />
                  <span>{t("Future movements", "Budúce pohyby", "Várható tételek")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setMovementsSortOrder(movementsSortOrder === "desc" ? "asc" : "desc")}
                  className="px-3 py-1.5 bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 text-ui font-semibold rounded-md flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                  title={movementsSortOrder === "desc" ? t("Sorted by newest first", "Zotriedené od najnovších", "Legújabb elöl") : t("Sorted by oldest first", "Zotriedené od najstarších", "Legrégebbi elöl")}
                >
                  <ArrowUpDown className="h-3.5 w-3.5 text-gray-500" />
                  <span>{movementsSortOrder === "desc" ? t("Newest First", "Najnovšie", "Legújabb") : t("Oldest First", "Najstaršie", "Legrégebbi")}</span>
                </button>

                {canEdit && (
                <button
                  onClick={() => handleOpenCreateModal("income", "global")}
                  className="px-3 py-1.5 bg-entity-solid hover:bg-entity-solid-hover text-white text-ui font-semibold rounded-md flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{t("Income", "Príjem", "Bevétel")}</span>
                </button>
                )}

                {canEdit && (
                <button
                  onClick={() => handleOpenCreateModal("expense", "global")}
                  className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-ui font-semibold rounded-md flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{t("Expense", "Výdavok", "Kiadás")}</span>
                </button>
                )}
              </div>
            </div>

            {/* FORECAST HORIZON STRIP — how far ahead the overlay reaches, and how to widen it */}
            {showFutureMovements && (
              <div className="flex flex-col ws-lg:flex-row ws-lg:items-center ws-lg:justify-between gap-2 px-3 py-2.5 rounded-lg bg-violet-50 border border-dashed border-violet-300 animate-in fade-in duration-150">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-ui">
                  <span className="flex items-center gap-1.5 font-semibold text-violet-900">
                    <Telescope className="h-4 w-4 text-violet-600 shrink-0" />
                    {t("Forecast", "Prognóza", "Előrejelzés")}
                  </span>
                  <span className="font-semibold text-violet-700">
                    {forecastHorizonLabel(futureHorizonMonths)}
                    <span className="font-medium text-violet-500">
                      {" · "}
                      {t("until", "do", "eddig")} {formatDateLocalized(forecastRange.endIso, userLanguage)}
                    </span>
                  </span>

                  {movementsSummary.forecastCount > 0 ? (
                    <span className="flex items-center gap-2 font-semibold tabular-nums">
                      {movementsSummary.expectedIncome > 0 && (
                        <span className="text-emerald-600">+{money(movementsSummary.expectedIncome)}</span>
                      )}
                      {movementsSummary.expectedExpense > 0 && (
                        <span className="text-rose-600">-{money(movementsSummary.expectedExpense)}</span>
                      )}
                      <span className="text-violet-600 font-semibold">
                        {movementsSummary.forecastCount}{" "}
                        {t(
                          `expected movement${movementsSummary.forecastCount === 1 ? "" : "s"}`,
                          `${skExpected(movementsSummary.forecastCount)} ${skMovements(movementsSummary.forecastCount)}`,
                          "várható tétel"
                        )}
                      </span>
                    </span>
                  ) : (
                    <span className="text-violet-500 font-medium">
                      {t(
                        "Nothing expected in this window.",
                        "V tomto období sa nič neočakáva.",
                        "Ebben az időszakban nincs várható tétel."
                      )}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {futureHorizonMonths > 1 && (
                    <button
                      type="button"
                      onClick={() => setFutureHorizonMonths(1)}
                      className="px-2.5 py-1.5 text-caption font-semibold rounded-md text-violet-700 hover:bg-violet-100 transition-colors cursor-pointer"
                    >
                      {t("Back to one month", "Späť na jeden mesiac", "Vissza egy hónapra")}
                    </button>
                  )}

                  {canLoadAnotherForecastMonth ? (
                    <button
                      type="button"
                      onClick={() => setFutureHorizonMonths((prev) => prev + 1)}
                      className="px-3 py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-ui font-semibold rounded-md flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t("Load another month", "Načítať ďalší mesiac", "Még egy hónap")}</span>
                    </button>
                  ) : (
                    <span className="px-3 py-1.5 text-caption font-semibold text-violet-600">
                      {t(
                        "✓ Nothing further is expected",
                        "✓ Ďalej sa už nič neočakáva",
                        "✓ Ezután nincs több várható tétel"
                      )}
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Main Filter Bar Row: Search, Type Toggle, Date Preset, Value Range */}
            <div className="grid grid-cols-1 ws-md:grid-cols-12 gap-3 items-center text-ui">
              {/* 1. Search Query Input */}
              <div className="ws-md:col-span-4 relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
                <input
                  type="text"
                  value={movementsSearch}
                  onChange={(e) => setMovementsSearch(e.target.value)}
                  placeholder={t("Filter by title, client, project, category, #FA...", "Hľadať podľa názvu, klienta, projektu, kategórie...", "Keresés név, ügyfél, projekt vagy kategória alapján...")}
                  className="w-full pl-8 pr-7 py-1.5 bg-white border border-gray-200 rounded-md text-ui text-gray-900 focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity shadow-2xs"
                />
                {movementsSearch && (
                  <button
                    type="button"
                    onClick={() => setMovementsSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              {/* 2. Type Selector (All / Income / Expense) */}
              <div className="ws-md:col-span-3 bg-gray-100 p-0.5 rounded-md flex items-center gap-0.5 border border-gray-200">
                <button
                  type="button"
                  onClick={() => setMovementsType("all")}
                  className={`flex-1 py-1 rounded-sm text-caption font-semibold transition-colors cursor-pointer text-center ${
                    movementsType === "all"
                      ? "bg-white text-gray-900 shadow-2xs border border-gray-200"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  {t("All", "Všetko", "Összes")}
                </button>
                <button
                  type="button"
                  onClick={() => setMovementsType("income")}
                  className={`flex-1 py-1 rounded-sm text-caption font-semibold transition-colors cursor-pointer text-center ${
                    movementsType === "income"
                      ? "bg-entity-solid text-white shadow-2xs"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  {t("💰 Incomes", "💰 Príjmy", "💰 Bevételek")}
                </button>
                <button
                  type="button"
                  onClick={() => setMovementsType("expense")}
                  className={`flex-1 py-1 rounded-sm text-caption font-semibold transition-colors cursor-pointer text-center ${
                    movementsType === "expense"
                      ? "bg-rose-600 text-white shadow-2xs"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  {t("💸 Expenses", "💸 Výdavky", "💸 Kiadások")}
                </button>
              </div>

              {/* 3. Date Range Preset */}
              <div className="ws-md:col-span-3">
                <CustomSelect
                  value={movementsDatePreset}
                  onChange={(val) => setMovementsDatePreset(val as any)}
                  options={[
                    { value: "all", label: t("📅 All Time", "📅 Celé obdobie", "📅 Teljes időszak") },
                    { value: "this_month", label: t("📅 This Month", "📅 Tento mesiac", "📅 Ez a hónap") },
                    { value: "last_month", label: t("📅 Last Month", "📅 Minulý mesiac", "📅 Előző hónap") },
                    { value: "this_quarter", label: t("📅 This Quarter", "📅 Tento kvartál", "📅 Ez a negyedév") },
                    { value: "this_year", label: t("📅 This Year", "📅 Tento rok", "📅 Ez az év") },
                    { value: "custom", label: t("⚙️ Custom Date Range...", "⚙️ Vlastný rozsah dátumov...", "⚙️ Egyéni időszak...") },
                  ]}
                  size="sm"
                  className="w-full text-ui font-semibold rounded-md bg-white border-gray-200"
                />
              </div>

              {/* 4. Advanced Filters Toggle */}
              <div className="ws-md:col-span-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsMovementsAdvancedOpen(!isMovementsAdvancedOpen)}
                  className={`px-3 py-1.5 rounded-md text-ui font-semibold transition-colors cursor-pointer flex items-center gap-1.5 border ${
                    isMovementsAdvancedOpen || hasActiveMovementsFilters
                      ? "bg-entity-subtle text-entity-text border-entity-border"
                      : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50 shadow-2xs"
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>{t("Filters", "Filtre", "Szűrők")}</span>
                  {hasActiveMovementsFilters && (
                    <span className="h-2 w-2 rounded-full bg-entity-solid" />
                  )}
                </button>

                {hasActiveMovementsFilters && (
                  <button
                    type="button"
                    onClick={clearAllMovementsFilters}
                    className="p-1.5 text-gray-400 hover:text-rose-600 rounded-md transition-colors cursor-pointer"
                    title={t("Clear all filters", "Zrušiť všetky filtre", "Szűrők törlése")}
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Advanced Filters Drawer: Value Range, Category, Client/Project Scope, Custom Dates */}
            {isMovementsAdvancedOpen && (
              <div className="pt-3 border-t border-gray-200 grid grid-cols-1 ws-sm:grid-cols-2 ws-lg:grid-cols-4 gap-3 text-ui animate-in fade-in duration-150">
                {/* Category Dropdown (All 3 levels) */}
                <div>
                  <label className="block type-overline text-gray-500 mb-1">
                    {t("Category (3 Levels)", "Kategória (3 úrovne)", "Kategória (3 szint)")}
                  </label>
                  <SearchableCategorySelect
                    value={movementsCategoryId}
                    onChange={(catId) => setMovementsCategoryId(catId)}
                    categories={financialCategories}
                    filterType={movementsType}
                    allowAll={true}
                    t={t}
                  />
                </div>

                {/* Scope / Project / Client */}
                <div>
                  <label className="block type-overline text-gray-500 mb-1">
                    {t("Linked Project / Client", "Prepojený projekt / Klient", "Kapcsolt projekt / Ügyfél")}
                  </label>
                  <SearchableScopeSelect
                    value={
                      movementsScope === "global"
                        ? "global"
                        : movementsScope === "project"
                        ? (movementsProjectId === "all" ? "project:all" : `project:${movementsProjectId}`)
                        : movementsScope === "client"
                        ? (movementsClientId === "all" ? "client:all" : `client:${movementsClientId}`)
                        : "all"
                    }
                    onChange={(val) => {
                      if (val === "all" || !val) {
                        setMovementsScope("all");
                        setMovementsProjectId("all");
                        setMovementsClientId("all");
                      } else if (val === "global") {
                        setMovementsScope("global");
                        setMovementsProjectId("all");
                        setMovementsClientId("all");
                      } else if (val.startsWith("project:")) {
                        setMovementsScope("project");
                        setMovementsProjectId(val.replace("project:", ""));
                        setMovementsClientId("all");
                      } else if (val.startsWith("client:")) {
                        setMovementsScope("client");
                        setMovementsClientId(val.replace("client:", ""));
                        setMovementsProjectId("all");
                      }
                    }}
                    projects={projects}
                    leads={leads}
                    allowAll={true}
                    allowGlobal={true}
                    t={t}
                  />
                </div>

                {/* Value Range (Min & Max) */}
                <div>
                  <label className="block type-overline text-gray-500 mb-1">
                    {t("Value Range (€)", "Rozsah sumy (€)", "Értékhatár (€)")}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      value={movementsMinAmount}
                      onChange={(e) => setMovementsMinAmount(e.target.value)}
                      placeholder="Min €"
                      className="w-1/2 py-1.5 px-2.5 bg-white border border-gray-200 rounded-md text-ui text-gray-900 shadow-2xs focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity"
                    />
                    <span className="text-gray-400 font-bold">–</span>
                    <input
                      type="number"
                      value={movementsMaxAmount}
                      onChange={(e) => setMovementsMaxAmount(e.target.value)}
                      placeholder="Max €"
                      className="w-1/2 py-1.5 px-2.5 bg-white border border-gray-200 rounded-md text-ui text-gray-900 shadow-2xs focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity"
                    />
                  </div>
                </div>

                {/* Custom Date Range Picker */}
                <div>
                  <label className="block type-overline text-gray-500 mb-1">
                    {t("Custom Dates (From - To)", "Vlastný dátum (Od - Do)", "Egyéni dátum (Tól - Ig)")}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      value={movementsStartDate}
                      onChange={(e) => {
                        setMovementsStartDate(e.target.value);
                        setMovementsDatePreset("custom");
                      }}
                      className="w-1/2 py-1.5 px-2 bg-white border border-gray-200 rounded-md text-ui text-gray-900 shadow-2xs focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity"
                    />
                    <span className="text-gray-400 font-bold">–</span>
                    <input
                      type="date"
                      value={movementsEndDate}
                      onChange={(e) => {
                        setMovementsEndDate(e.target.value);
                        setMovementsDatePreset("custom");
                      }}
                      className="w-1/2 py-1.5 px-2 bg-white border border-gray-200 rounded-md text-ui text-gray-900 shadow-2xs focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* GROUPED MOVEMENTS LEDGER TABLE */}
          <div className="bg-white rounded-lg border border-gray-200 shadow-xs overflow-clip">
            {canSelectMovements && (
              <div className="flex items-center gap-2 px-4 py-2 border-b border-gray-200 bg-gray-50">
                <button
                  type="button"
                  onClick={() => (movementSelectMode ? exitMovementSelectMode() : setMovementSelectMode(true))}
                  aria-pressed={movementSelectMode}
                  title={t(
                    "Tick stored movements to change their status or category, or to delete them. A payment drawn from a recurring rule is not stored on its own, so it cannot be ticked.",
                    "Zaškrtnite uložené pohyby a hromadne zmeňte stav, kategóriu alebo ich vymažte. Platba z pravidelného pohybu nie je uložená samostatne, preto sa nedá zaškrtnúť.",
                    "Jelölje ki a mentett tételeket állapot, kategória vagy törlés módosításához. Ismétlődő szabályból származó fizetés nincs külön mentve, ezért nem jelölhető."
                  )}
                  className={`px-2.5 py-1 text-ui font-semibold rounded-md flex items-center gap-1.5 cursor-pointer transition-colors border ${
                    movementSelectMode
                      ? "bg-entity-solid text-white border-entity shadow-2xs"
                      : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  <span>
                    {movementSelectMode
                      ? t("Cancel", "Zrušiť", "Mégse")
                      : t("Select", "Vybrať", "Kijelölés")}
                  </span>
                </button>
              </div>
            )}
            <div ref={movementsWrapRef} className="table-page-wrap scrollbar-thin">
              <table className="w-full text-left text-ui border-collapse">
                <thead className="table-page-sticky-head text-gray-600  type-overline border-b border-gray-200">
                  <tr>
                    {showMovementCheckboxes && (
                      <th className="py-3 pl-4 pr-1 w-10">
                        <input
                          type="checkbox"
                          checked={allSelectableMovementsSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = someSelectableMovementsSelected;
                          }}
                          onChange={() => toggleMovementIds(selectableMovementIds, !allSelectableMovementsSelected)}
                          disabled={selectableMovementIds.length === 0}
                          aria-label={t("Select all movements", "Vybrať všetky pohyby", "Összes tétel kijelölése")}
                          className={MOVEMENT_CHECKBOX_CLASS}
                        />
                      </th>
                    )}
                    <ResizableTh listKey="fin-movements" colKey="date" className="py-3 px-4 w-32.5">{t("Date", "Dátum", "Dátum")}</ResizableTh>
                    <ResizableTh listKey="fin-movements" colKey="title-reference" className="py-3 px-4 min-w-55">{t("Title & Reference", "Názov & Referencia", "Megnevezés & Hivatkozás")}</ResizableTh>
                    <ResizableTh listKey="fin-movements" colKey="category-hierarchy" className="py-3 px-4 min-w-55">{t("Category Hierarchy", "Hierarchia kategórie", "Kategória hierarchia")}</ResizableTh>
                    <ResizableTh listKey="fin-movements" colKey="link-scope" className="py-3 px-4 min-w-42.5">{t("Link / Scope", "Prepojenie / Rozsah", "Kapcsolat / Hatókör")}</ResizableTh>
                    <ResizableTh listKey="fin-movements" colKey="payment-status" className="py-3 px-4 w-40">{t("Payment Status", "Stav úhrady", "Fizetési állapot")}</ResizableTh>
                    <ResizableTh listKey="fin-movements" colKey="value" className="py-3 px-4 w-37.5 text-right">{t("Value", "Suma / Hodnota", "Összeg / Érték")}</ResizableTh>
                    <th className="py-3 px-4 w-22.5 text-right">{t("Actions", "Akcie", "Műveletek")}</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-gray-100  font-medium">
                  {movementsSummary.rowCount === 0 ? (
                    <tr>
                      <td colSpan={showMovementCheckboxes ? 8 : 7} className="py-16 text-center text-gray-400 font-medium space-y-2">
                        <Coins className="h-10 w-10 text-gray-300  mx-auto" />
                        <p className="text-body font-bold text-gray-700 ">
                          {t("No financial movements found", "Neboli nájdené žiadne finančné pohyby", "Nincs találat a megadott szűrők alapján")}
                        </p>
                        <p className="text-ui text-gray-400">
                          {t("Try clearing or adjusting your search filters.", "Skúste upraviť alebo resetovať filtre.", "Próbálja meg módosítani vagy törölni a szűrőket.")}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    (() => {
                      let globalRenderCount = 0;

                      return groupedMovementsByMonth.map((group) => {
                        // Check if we reached visible limit for infinite scroll
                        if (globalRenderCount >= movementsVisibleCount) return null;

                        const availableSlot = movementsVisibleCount - globalRenderCount;
                        const visibleRows = group.rows.slice(0, availableSlot);
                        globalRenderCount += visibleRows.length;

                        // A month made up only of expected movements is a month
                        // that has not happened — its divider says so, instead
                        // of looking like any other month of history.
                        const settledInGroup = group.rows.length - group.forecastCount;
                        const isForecastOnlyMonth = settledInGroup === 0 && group.forecastCount > 0;
                        const monthRecordIds = group.rows.filter((row) => row.kind === "record").map((row) => row.record.id);
                        const allMonthSelected = monthRecordIds.length > 0 && monthRecordIds.every((id) => selectedMovementIds.has(id));
                        const someMonthSelected = !allMonthSelected && monthRecordIds.some((id) => selectedMovementIds.has(id));

                        return (
                          <React.Fragment key={"month-grp-" + group.monthKey}>
                            {/* MONTH DIVIDER ROW WITH SUMMARY TOTALS */}
                            <tr className={`border-y-2 sticky top-9.25 z-10 shadow-xs ${
                              isForecastOnlyMonth
                                ? "bg-violet-100/90  border-violet-300 "
                                : "bg-gray-100/90  border-gray-300 "
                            }`}>
                              {showMovementCheckboxes && (
                                <td className="py-2.5 pl-4 pr-1 w-10">
                                  {monthRecordIds.length > 0 && (
                                    <input
                                      type="checkbox"
                                      checked={allMonthSelected}
                                      ref={(el) => {
                                        if (el) el.indeterminate = someMonthSelected;
                                      }}
                                      onChange={() => toggleMovementIds(monthRecordIds, !allMonthSelected)}
                                      aria-label={t("Select movements in this month", "Vybrať pohyby v tomto mesiaci", "A hónap tételeinek kijelölése")}
                                      className={MOVEMENT_CHECKBOX_CLASS}
                                    />
                                  )}
                                </td>
                              )}
                              <td colSpan={7} className="py-2.5 px-4">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div className="flex items-center gap-2">
                                    {isForecastOnlyMonth ? (
                                      <Telescope className="h-4 w-4 text-violet-600 " />
                                    ) : (
                                      <CalendarDays className="h-4 w-4 text-purple-600 " />
                                    )}
                                    <span className={`font-bold text-ui ${
                                      isForecastOnlyMonth ? "text-violet-900 " : "text-gray-900 "
                                    }`}>
                                      {group.monthLabel}
                                    </span>
                                    {settledInGroup > 0 && (
                                      <span className="px-2 py-0.5 rounded-full text-micro font-bold bg-white  text-gray-600  border border-gray-200 ">
                                        {settledInGroup} {t("movements", "pohybov", "tétel")}
                                      </span>
                                    )}
                                    {group.forecastCount > 0 && (
                                      <span className="px-2 py-0.5 rounded-full text-micro font-bold bg-white  text-violet-700  border border-dashed border-violet-300 ">
                                        {expectedCountLabel(group.forecastCount)}
                                      </span>
                                    )}
                                  </div>

                                  {/* Monthly subtotals — settled first, expected kept apart from it */}
                                  <div className="flex flex-wrap items-center gap-3 text-ui font-bold">
                                    {settledInGroup > 0 && (
                                      <>
                                        <span className="text-emerald-700  flex flex-col items-end leading-tight">
                                          <span>+{money(group.totalIncome)}</span>
                                          {group.incomeEstimated !== 0 && (
                                            <span className="text-micro font-semibold text-emerald-500/80">
                                              est: +{money(group.incomeEstimated)}
                                            </span>
                                          )}
                                        </span>
                                        <span className="text-rose-700  flex flex-col items-end leading-tight">
                                          <span>-{money(group.totalExpense)}</span>
                                          {group.expenseEstimated !== 0 && (
                                            <span className="text-micro font-semibold text-rose-500/80">
                                              est: -{money(group.expenseEstimated)}
                                            </span>
                                          )}
                                        </span>
                                        <span className={`px-2 py-0.5 rounded-lg border ${
                                          group.net >= 0
                                            ? "bg-emerald-50  text-emerald-700  border-emerald-300 "
                                            : "bg-rose-50  text-rose-700  border-rose-300 "
                                        }`}>
                                          {t("Net:", "Čistý:", "Nettó:")} {group.net >= 0 ? "+" : ""}{money(group.net)}
                                        </span>
                                      </>
                                    )}
                                    {group.forecastCount > 0 && (
                                      <span className="px-2 py-0.5 rounded-lg border border-dashed border-violet-300  bg-violet-50  text-violet-700  flex items-center gap-2">
                                        <Telescope className="h-3 w-3" />
                                        <span>{t("Expected:", "Očakávané:", "Várható:")}</span>
                                        {group.expectedIncome > 0 && <span>+{money(group.expectedIncome)}</span>}
                                        {group.expectedExpense > 0 && <span>-{money(group.expectedExpense)}</span>}
                                        {group.expectedIncome > 0 && group.expectedExpense > 0 && (
                                          <span>
                                            {t("net", "čistý", "nettó")}{" "}
                                            {group.expectedNet >= 0 ? "+" : ""}{money(group.expectedNet)}
                                          </span>
                                        )}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>

                            {/* MOVEMENT ROWS IN THIS MONTH */}
                            {visibleRows.map((row) => {
                              // A forecast row has no record of its own: nothing
                              // of it is stored, so it cannot be given a status,
                              // edited in place or deleted — only followed back
                              // to the rule or invoice it was derived from.
                              if (row.kind === "forecast") {
                                const forecast = row.forecast;
                                const source = forecast.record;
                                const forecastProject = projects.find((p) => p.id === source.projectId);
                                const forecastClient = leads.find(
                                  (l) => l.id === source.clientId || l.id === forecastProject?.clientId || l.id === forecastProject?.leadId
                                );
                                const forecastCrumbs = getCategoryBreadcrumbs(source.categoryId);
                                const forecastRootCat = forecastCrumbs[0];
                                const forecastIsExpense = forecast.type === "expense";
                                const SourceIcon = FORECAST_SOURCE_ICON[forecast.source];

                                return (
                                  <tr key={row.key} data-forecast="true" className={FORECAST_ROW_CLASS}>
                                    {showMovementCheckboxes && (
                                      <td className="py-3 pl-4 pr-1 w-10">
                                        <input
                                          type="checkbox"
                                          disabled
                                          aria-label={t(
                                            "Expected only — nothing is stored yet, so it cannot be selected",
                                            "Len očakávané — zatiaľ nič nie je uložené, preto sa nedá vybrať",
                                            "Csak várható — még nincs mentve, ezért nem jelölhető ki"
                                          )}
                                          title={t(
                                            "Expected only — nothing is stored yet, so it cannot be selected",
                                            "Len očakávané — zatiaľ nič nie je uložené, preto sa nedá vybrať",
                                            "Csak várható — még nincs mentve, ezért nem jelölhető ki"
                                          )}
                                          className={`${MOVEMENT_CHECKBOX_CLASS} opacity-40 cursor-not-allowed`}
                                        />
                                      </td>
                                    )}
                                    {/* 1. The day the money is expected, and how far off that is */}
                                    <td className="py-3 px-4 whitespace-nowrap">
                                      <div className="font-bold text-violet-900 ">
                                        {formatDateLocalized(forecast.date, userLanguage)}
                                      </div>
                                      <div className="text-micro font-medium text-violet-500 mt-0.5">
                                        {daysAheadLabel(forecast.date)}
                                      </div>
                                    </td>

                                    {/* 2. Title & reference, read off the source */}
                                    <td className="py-3 px-4">
                                      <div className="font-bold text-violet-900  flex items-center gap-1.5">
                                        <span className="truncate max-w-70" title={source.title}>
                                          {source.title}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-2 mt-0.5">
                                        {source.invoiceNumber && (
                                          <span className="font-mono text-micro px-1.5 py-0.5 rounded bg-violet-100/70  text-violet-700  font-semibold">
                                            {source.invoiceNumber}
                                          </span>
                                        )}
                                        {source.description && (
                                          <span className="text-caption text-violet-400 truncate max-w-55" title={source.description}>
                                            {source.description}
                                          </span>
                                        )}
                                      </div>
                                    </td>

                                    {/* 3. Category breadcrumbs of the source */}
                                    <td className="py-3 px-4">
                                      {forecastCrumbs.length > 0 ? (
                                        <div className="flex items-center gap-1.5 flex-wrap opacity-80">
                                          <span
                                            className="h-2 w-2 rounded-full shrink-0 shadow-2xs"
                                            style={{ backgroundColor: forecastRootCat?.color || (forecastIsExpense ? "#f43f5e" : "#10b981") }}
                                          />
                                          {forecastCrumbs.map((c, idx) => (
                                            <React.Fragment key={c.id}>
                                              {idx > 0 && <span className="text-micro text-violet-400">›</span>}
                                              <span
                                                className={`text-caption ${
                                                  idx === forecastCrumbs.length - 1
                                                    ? "font-bold text-violet-800 "
                                                    : "font-normal text-violet-500 "
                                                }`}
                                              >
                                                {c.name}
                                              </span>
                                            </React.Fragment>
                                          ))}
                                        </div>
                                      ) : (
                                        <span className="text-violet-400 italic text-caption">
                                          {t("Uncategorized", "Bez kategórie", "Kategória nélkül")}
                                        </span>
                                      )}
                                    </td>

                                    {/* 4. Link / Scope of the source */}
                                    <td className="py-3 px-4">
                                      {source.projectId ? (
                                        (() => {
                                          const projectLead = forecastProject
                                            ? leads.find((l) => l.id === forecastProject.leadId || l.id === forecastProject.clientId)
                                            : null;
                                          const pName = projectLead ? `${projectLead.name}` : `Projekt ${source.projectId!.slice(0, 8)}`;
                                          return (
                                            <EntityBadge
                                              entity="projects"
                                              label={<span className="truncate max-w-35" title={pName}>{pName}</span>}
                                              onClick={() => onOpenProject?.(source.projectId!)}
                                            />
                                          );
                                        })()
                                      ) : source.clientId ? (
                                        <EntityBadge
                                          entity="clients"
                                          label={<span className="truncate max-w-35" title={forecastClient?.name || source.clientId}>{forecastClient?.name || source.clientId.slice(0, 8)}</span>}
                                          onClick={() => onOpenClient?.(source.clientId!)}
                                        />
                                      ) : (
                                        <span className="inline-flex items-center gap-1 text-caption text-violet-600 font-medium">
                                          <Globe className="h-3 w-3 text-violet-400 shrink-0" />
                                          <span>{t("Global Company", "Globálne firemné", "Globális vállalati")}</span>
                                        </span>
                                      )}
                                    </td>

                                    {/* 5. Where it came from, in place of a payment status it cannot have */}
                                    <td className="py-3 px-4">
                                      <span
                                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full type-overline border border-dashed border-violet-300  bg-violet-50  text-violet-700 "
                                        title={t(
                                          "Expected, not recorded — nothing is stored for this day yet",
                                          "Očakávané, nezaznamenané — pre tento deň zatiaľ nič nie je uložené",
                                          "Várható, nem rögzített — erre a napra még nincs mentett tétel"
                                        )}
                                      >
                                        <SourceIcon className="h-3 w-3 shrink-0" />
                                        {forecastSourceLabel(forecast.source)}
                                      </span>
                                    </td>

                                    {/* 6. Value — approximate, and visibly lighter than a settled one */}
                                    <td className="py-3 px-4 text-right">
                                      <div className="flex items-center justify-end gap-1.5">
                                        <span
                                          className={`font-bold text-body italic ${
                                            forecastIsExpense ? "text-rose-400 " : "text-emerald-500 "
                                          }`}
                                        >
                                          ≈ {forecastIsExpense ? "-" : "+"}{money(forecast.amount)}
                                        </span>
                                      </div>
                                      <div className="text-micro text-violet-400 mt-0.5">
                                        {t("expected", "očakávané", "várható")}
                                      </div>
                                    </td>

                                    {/* 7. The only action there is: open what it was derived from */}
                                    <td className="py-3 px-4 text-right">
                                      <div className="flex items-center justify-end gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            forecast.source === "recurring"
                                              ? handleOpenOccurrenceModal(source, forecast.date)
                                              : handleOpenEditModal(source)
                                          }
                                          className="p-1.5 hover:bg-violet-100  rounded-lg text-violet-500 hover:text-violet-900  transition-colors cursor-pointer"
                                          title={
                                            forecast.source === "recurring"
                                              ? t("Edit this payment only", "Upraviť iba túto platbu", "Csak ennek a fizetésnek a szerkesztése")
                                              : t(
                                                  "Open the movement this is expected from",
                                                  "Otvoriť pohyb, z ktorého to vychádza",
                                                  "A várható tétel forrásának megnyitása"
                                                )
                                          }
                                        >
                                          <Pencil className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              }

                              // A charge a recurring rule has already made. It
                              // happened, so it is drawn and counted as settled,
                              // but nothing of it is stored: no status to set,
                              // nothing to delete. Editing it stores that one
                              // payment as a movement of its own and takes the
                              // day off the rule's schedule.
                              if (row.kind === "charge") {
                                const charge = row.charge;
                                const chargeIsExpense = charge.type === "expense";
                                const RecurringIcon = FORECAST_SOURCE_ICON.recurring;

                                return (
                                  <tr key={row.key} data-recurring-charge="true" className={RECURRING_CHARGE_ROW_CLASS}>
                                    {showMovementCheckboxes && (
                                      <td className="py-3 pl-4 pr-1 w-10">
                                        <input
                                          type="checkbox"
                                          disabled
                                          aria-label={t(
                                            "Drawn from a recurring rule, not stored on its own. Open it and save this payment to select it.",
                                            "Vychádza z pravidelného pohybu, nie je uložený samostatne. Otvorte ho a uložte túto platbu, potom sa dá vybrať.",
                                            "Ismétlődő szabályból származik, nincs külön mentve. Nyissa meg és mentse ezt a fizetést, utána kijelölhető."
                                          )}
                                          title={t(
                                            "Drawn from a recurring rule, not stored on its own. Open it and save this payment to select it.",
                                            "Vychádza z pravidelného pohybu, nie je uložený samostatne. Otvorte ho a uložte túto platbu, potom sa dá vybrať.",
                                            "Ismétlődő szabályból származik, nincs külön mentve. Nyissa meg és mentse ezt a fizetést, utána kijelölhető."
                                          )}
                                          className={`${MOVEMENT_CHECKBOX_CLASS} opacity-40 cursor-not-allowed`}
                                        />
                                      </td>
                                    )}
                                    {/* 1. The day the rule charged */}
                                    <td className="py-3 px-4 whitespace-nowrap">
                                      <div className="font-bold text-gray-800 ">
                                        {formatDateLocalized(charge.date, userLanguage)}
                                      </div>
                                    </td>

                                    {renderLedgerSourceCells(charge.record)}

                                    {/* 5. Where it came from, in place of a payment status it cannot have */}
                                    <td className="py-3 px-4">
                                      <span
                                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full type-overline border border-purple-200  bg-purple-50  text-purple-700 "
                                        title={t(
                                          "Charged by a recurring rule — drawn from its schedule, not a separately stored movement",
                                          "Platba pravidelného pohybu — vychádza z jeho plánu, nie je to samostatne uložený pohyb",
                                          "Ismétlődő tétel terhelése — az ütemezéséből számolva, nem külön mentett tétel"
                                        )}
                                      >
                                        <RecurringIcon className="h-3 w-3 shrink-0" />
                                        {forecastSourceLabel("recurring")}
                                      </span>
                                    </td>

                                    {/* 6. Value — settled, at the price in force on the day */}
                                    <td className="py-3 px-4 text-right">
                                      <div className="flex items-center justify-end gap-1.5">
                                        <span
                                          className={`font-bold text-body ${
                                            chargeIsExpense ? "text-rose-600 " : "text-emerald-600 "
                                          }`}
                                        >
                                          {chargeIsExpense ? "-" : "+"}
                                          {money(charge.amount)}
                                        </span>
                                        {renderRecurringValueIcon(charge.record)}
                                      </div>
                                    </td>

                                    {/* 7. The only action there is: open the rule it was charged by */}
                                    <td className="py-3 px-4 text-right">
                                      <div className="flex items-center justify-end gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                                        <button
                                          type="button"
                                          onClick={() => handleOpenOccurrenceModal(charge.record, charge.date)}
                                          className="p-1.5 hover:bg-gray-100  rounded-lg text-gray-500 hover:text-gray-900  transition-colors cursor-pointer"
                                          title={t("Edit this payment only", "Upraviť iba túto platbu", "Csak ennek a fizetésnek a szerkesztése")}
                                        >
                                          <Pencil className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              }

                              const rec = row.record;
                              const isExpense = rec.type === "expense";
                              // Whole value real + estimated (see F4); the settled/expected
                              // split is shown separately below as the "est:" subtitle.
                              const { real: amountReal, estimated: amountEstimated } = splitRecordAmounts(rec);
                              const amount = amountReal + amountEstimated;
                              // A recurring rule's own row that a charge before it
                              // already paid for: still the rule, still drawn, but
                              // not counted in the month (see pastRecurringCharges.ts).
                              const isUncountedRuleRow = pastRecurring.uncountedIds.has(rec.id);

                              const isMovementSelected = selectedMovementIds.has(rec.id);

                              return (
                                <tr
                                  key={row.key}
                                  className={`transition-colors group ${
                                    isMovementSelected ? "bg-entity-subtle" : "hover:bg-gray-50/80"
                                  }`}
                                >
                                  {showMovementCheckboxes && (
                                    <td className="py-3 pl-4 pr-1 w-10">
                                      <input
                                        type="checkbox"
                                        checked={isMovementSelected}
                                        onChange={() => toggleMovementIds([rec.id], !isMovementSelected)}
                                        aria-label={t("Select movement", "Vybrať pohyb", "Tétel kijelölése")}
                                        className={MOVEMENT_CHECKBOX_CLASS}
                                      />
                                    </td>
                                  )}
                                  {/* 1. Date (status lives in its own editable column) */}
                                  <td className="py-3 px-4 whitespace-nowrap">
                                    <div className="font-bold text-gray-800 ">
                                      {formatDateLocalized(rec.paidDate || rec.issueDate, userLanguage)}
                                    </div>
                                    {rec.dueDate && !rec.paidDate && (
                                      <div className="text-micro font-medium text-gray-400 mt-0.5">
                                        {t("due", "splatnosť", "esedékes")} {formatDateLocalized(rec.dueDate, userLanguage)}
                                      </div>
                                    )}
                                  </td>

                                  {renderLedgerSourceCells(rec)}

                                  {/* 5. Payment status — editable straight from the row (Settings → Finance) */}
                                  <td className="py-3 px-4">
                                    {inlineEdit ? (
                                      <CustomSelect
                                        size="sm"
                                        value={rec.status}
                                        onChange={(next) => handleInlineStatusChange(rec, next as FinancialStatus)}
                                        options={movementStatusOptions}
                                        unstyled
                                        className={`gap-1.5 px-2.5 py-1 rounded-full type-overline border cursor-pointer hover:brightness-95 ${movementStatusBadgeClass(rec.status)}`}
                                      />
                                    ) : (
                                      <span
                                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full type-overline border ${movementStatusBadgeClass(rec.status)}`}
                                      >
                                        <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${MOVEMENT_STATUS_DOT[rec.status]}`} />
                                        {movementStatusLabel(rec.status)}
                                      </span>
                                    )}
                                  </td>

                                  {/* 6. Value with Color Coding & Recurring Icon */}
                                  <td className="py-3 px-4 text-right">
                                    <div className="flex items-center justify-end gap-1.5">
                                      <span
                                        className={`font-bold text-body ${
                                          isUncountedRuleRow
                                            ? "text-gray-400 "
                                            : isExpense
                                            ? "text-rose-600 "
                                            : "text-emerald-600 "
                                        }`}
                                      >
                                        {isExpense ? "-" : "+"}
                                        {money(amount)}
                                      </span>

                                      {/* Recurring Expense/Income icon next to value */}
                                      {rec.isRecurring && renderRecurringValueIcon(rec)}
                                    </div>

                                    {isUncountedRuleRow ? (
                                      <div
                                        className="text-micro text-gray-400 mt-0.5"
                                        title={t(
                                          "This row is the recurring rule itself. A charge before it already paid for this period, so it is not added to the month's totals. The rule's charges are the rows marked Recurring.",
                                          "Tento riadok je samotný pravidelný pohyb. Obdobie už pokryla platba pred ním, preto sa do súčtu mesiaca nepripočítava. Platby pohybu sú riadky označené Pravidelné.",
                                          "Ez a sor maga az ismétlődő tétel. Az időszakot már egy korábbi terhelés fedezte, ezért nem adódik a havi összeghez. A terhelései az Ismétlődő jelölésű sorok."
                                        )}
                                      >
                                        {t("rule · not counted", "pravidlo · nezapočítané", "szabály · nem számolva")}
                                      </div>
                                    ) : (
                                      /* Estimated amount subtitle — the still-outstanding part, same rule as splitRecordAmounts */
                                      amountEstimated !== 0 && (
                                        <div className="text-micro text-gray-400 mt-0.5">
                                          est: {money(amountEstimated)}
                                        </div>
                                      )
                                    )}
                                  </td>

                                  {/* 7. Action buttons */}
                                  <td className="py-3 px-4 text-right">
                                    <div className="flex items-center justify-end gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                                      <button
                                        type="button"
                                        onClick={() => handleOpenLedgerRow(rec)}
                                        className="p-1.5 hover:bg-gray-100  rounded-lg text-gray-500 hover:text-gray-900  transition-colors cursor-pointer"
                                        title={t("Edit movement", "Upraviť pohyb", "Szerkesztés")}
                                      >
                                        <Pencil className="h-3.5 w-3.5" />
                                      </button>
                                      <HoldToConfirmButton
                                          tone="danger"
                                          lang={userLanguage}
                                          what={rec.title}
                                          onConfirm={() => handleDeleteTransaction(rec.id)}
                                          className="p-1.5 hover:bg-rose-50  rounded-lg text-gray-400 hover:text-rose-600 transition-colors"
                                          title={t("Delete movement", "Vymazať pohyb", "Törlés")}
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </HoldToConfirmButton>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        );
                      });
                    })()
                  )}
                </tbody>
              </table>

              {/* Next page: reached by scrolling the page to the end of the ledger. */}
              {movementsSummary.rowCount > 0 && (
                <div
                  ref={movementsSentinelRef}
                  className="py-6 border-t border-gray-100  flex items-center justify-center text-ui text-gray-400 font-medium"
                >
                  {movementsVisibleCount < movementsSummary.rowCount ? (
                    <div className="flex items-center gap-2">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin text-purple-600" />
                      <span>
                        {t(
                          `Loading more movements... (showing ${Math.min(movementsVisibleCount, movementsSummary.rowCount)} of ${movementsSummary.rowCount})`,
                          `Načítavam ďalšie pohyby... (zobrazených ${Math.min(movementsVisibleCount, movementsSummary.rowCount)} z ${movementsSummary.rowCount})`,
                          `További mozgások betöltése... (${Math.min(movementsVisibleCount, movementsSummary.rowCount)} / ${movementsSummary.rowCount})`
                        )}
                      </span>
                    </div>
                  ) : (
                    <span className="text-gray-400">
                      {t(
                        `✓ All ${movementsSummary.rowCount} movements loaded`,
                        `✓ Všetkých ${movementsSummary.rowCount} pohybov načítaných`,
                        `✓ Mind a(z) ${movementsSummary.rowCount} mozgás betöltve`
                      )}
                    </span>
                  )}
                </div>
              )}
            </div>
            <StickyHScrollbar target={movementsWrapEl} />
          </div>

          {showMovementCheckboxes && selectedMovementRecords.length > 0 && typeof document !== "undefined" && createPortal(
            <div
              ref={movementBulkToolbarRef}
              style={entityAccentStyle("financial") as React.CSSProperties}
              className="fixed bottom-20 ws-lg:bottom-6 left-1/2 -translate-x-1/2 z-[100000] w-[calc(100vw-1.5rem)] ws-sm:w-auto max-w-[95vw] sm:max-w-3xl lg:max-w-4xl bg-gray-900 text-white px-4 py-2.5 rounded-lg shadow-xl border border-gray-700 flex flex-wrap items-center justify-between gap-2.5 animate-in fade-in slide-in-from-bottom-5 duration-200"
            >
              <div className="flex items-center gap-2">
                <span className="bg-entity-solid text-white text-ui font-semibold px-2.5 py-1 rounded-md tabular-nums">
                  {userLanguage === "sk"
                    ? selectedMovementRecords.length === 1
                      ? "1 vybraný"
                      : selectedMovementRecords.length < 5
                        ? `${selectedMovementRecords.length} vybrané`
                        : `${selectedMovementRecords.length} vybraných`
                    : userLanguage === "hu"
                      ? `${selectedMovementRecords.length} kiválasztva`
                      : `${selectedMovementRecords.length} selected`}
                </span>
                <button
                  type="button"
                  onClick={() => toggleMovementIds(selectableMovementIds, !allSelectableMovementsSelected)}
                  className="text-caption font-semibold text-gray-300 hover:text-white px-2 py-1 rounded-md hover:bg-gray-800 transition-colors cursor-pointer"
                >
                  {allSelectableMovementsSelected
                    ? t("Deselect visible", "Zrušiť výber zobrazených", "Láthatók kijelölésének törlése")
                    : t(
                        `Select all visible (${selectableMovementIds.length})`,
                        `Vybrať všetky zobrazené (${selectableMovementIds.length})`,
                        `Összes látható kijelölése (${selectableMovementIds.length})`
                      )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMovementIds(new Set());
                    setMovementBulkMenu(null);
                  }}
                  title={t("Clear selection", "Zrušiť výber", "Kijelölés törlése")}
                  className="p-1 text-gray-400 hover:text-white hover:bg-gray-800 rounded-md transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="h-5 w-px bg-gray-700 hidden sm:block" />

              <div className="flex items-center gap-1.5 flex-wrap">
                {canEdit && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setMovementBulkMenu(movementBulkMenu === "status" ? null : "status")}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-gray-800 hover:bg-gray-700 text-ui font-semibold transition-colors border border-gray-700 cursor-pointer"
                    >
                      <CheckSquare className="h-3.5 w-3.5 text-emerald-400" />
                      <span>{t("Status", "Stav", "Státusz")}</span>
                      <ChevronDown className="h-3 w-3 text-gray-400" />
                    </button>
                    {movementBulkMenu === "status" && (
                      <div className="absolute bottom-full mb-2 left-0 bg-gray-900 border border-gray-700 rounded-lg shadow-xl p-1.5 min-w-44 space-y-0.5 animate-in fade-in zoom-in-95 duration-100 z-50">
                        {MOVEMENT_STATUSES.filter((s) => s !== "partially_paid").map((status) => (
                          <button
                            key={status}
                            type="button"
                            onClick={() => handleBulkMovementStatus(status)}
                            title={
                              status === "paid"
                                ? t(
                                    "Marks each movement paid at its planned amount",
                                    "Každý pohyb označí ako uhradený plánovanou sumou",
                                    "Minden tételt a tervezett összeggel fizetettnek jelöl"
                                  )
                                : status === "cancelled"
                                  ? t(
                                      "A recurring rule is paused instead of cancelled",
                                      "Pravidelný pohyb sa pozastaví, nie zruší",
                                      "Az ismétlődő tétel szünetel, nem törlődik"
                                    )
                                  : undefined
                            }
                            className="w-full text-left px-2.5 py-1.5 rounded-md text-ui font-semibold text-gray-200 hover:bg-entity-solid hover:text-white transition-colors flex items-center gap-2 cursor-pointer"
                          >
                            <span className={`h-2 w-2 rounded-full shrink-0 ${MOVEMENT_STATUS_DOT[status]}`} />
                            <span>{movementStatusLabel(status)}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {canEdit && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        setMovementCategoryQuery("");
                        setMovementBulkMenu(movementBulkMenu === "category" ? null : "category");
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-gray-800 hover:bg-gray-700 text-ui font-semibold transition-colors border border-gray-700 cursor-pointer"
                    >
                      <Tags className="h-3.5 w-3.5 text-emerald-400" />
                      <span>{t("Category", "Kategória", "Kategória")}</span>
                      <ChevronDown className="h-3 w-3 text-gray-400" />
                    </button>
                    {movementBulkMenu === "category" && (
                      <div className="absolute bottom-full mb-2 left-0 bg-gray-900 border border-gray-700 rounded-lg shadow-xl p-1.5 min-w-56 max-h-72 overflow-y-auto space-y-0.5 animate-in fade-in zoom-in-95 duration-100 z-50">
                        <input
                          type="text"
                          value={movementCategoryQuery}
                          onChange={(e) => setMovementCategoryQuery(e.target.value)}
                          placeholder={t("Search categories…", "Hľadať kategóriu…", "Kategória keresése…")}
                          className="w-full mb-1 px-2.5 py-1.5 rounded-md bg-gray-800 border border-gray-700 text-ui text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity"
                        />
                        <button
                          type="button"
                          onClick={() => handleBulkMovementCategory(null)}
                          className="w-full text-left px-2.5 py-1.5 rounded-md text-ui font-semibold text-gray-300 hover:bg-gray-800 hover:text-white transition-colors cursor-pointer"
                        >
                          {t("Uncategorized", "Bez kategórie", "Kategória nélkül")}
                        </button>
                        {(() => {
                          const query = movementCategoryQuery.trim().toLowerCase();
                          const types: FinancialType[] =
                            selectedMovementRecords.some((r) => r.type === "income") &&
                            selectedMovementRecords.some((r) => r.type === "expense")
                              ? ["income", "expense"]
                              : selectedMovementRecords.some((r) => r.type === "income")
                                ? ["income"]
                                : ["expense"];
                          const rows = types.flatMap((type) => {
                            const out: FinancialCategory[] = [];
                            const walk = (parentId: string | null) => {
                              for (const child of categoryChildren(financialCategories, type, parentId)) {
                                out.push(child);
                                walk(child.id);
                              }
                            };
                            walk(null);
                            return out;
                          }).filter((cat) => !query || cat.name.toLowerCase().includes(query));
                          if (rows.length === 0) {
                            return (
                              <p className="px-2.5 py-2 text-caption text-gray-400">
                                {t("No categories", "Žiadne kategórie", "Nincs kategória")}
                              </p>
                            );
                          }
                          return rows.map((cat) => (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() => handleBulkMovementCategory(cat.id)}
                              className={`w-full text-left py-1.5 pr-2.5 rounded-md text-ui font-semibold text-gray-200 hover:bg-entity-solid hover:text-white transition-colors flex items-center gap-2 cursor-pointer ${
                                cat.level === 1 ? "pl-2.5" : cat.level === 2 ? "pl-5" : "pl-8"
                              }`}
                            >
                              <span
                                className="h-2 w-2 rounded-full shrink-0"
                                style={{ backgroundColor: cat.color || (cat.type === "expense" ? "#f43f5e" : "#10b981") }}
                              />
                              <span className="truncate">{cat.name}</span>
                            </button>
                          ));
                        })()}
                      </div>
                    )}
                  </div>
                )}

                {canDelete && (
                  <HoldToConfirmButton
                    tone="danger"
                    lang={userLanguage}
                    what={t("selected movements", "vybrané pohyby", "kijelölt tételek")}
                    onConfirm={handleBulkDeleteMovements}
                    title={t("Delete selected movements", "Vymazať vybrané pohyby", "Kijelölt tételek törlése")}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-gray-800 hover:bg-rose-900/50 text-rose-300 hover:text-rose-100 text-ui font-semibold transition-colors border border-gray-700 hover:border-rose-700/60"
                    icon={<Trash2 className="h-3.5 w-3.5 text-rose-400" />}
                  >
                    <span>{t("Delete", "Vymazať", "Törlés")}</span>
                  </HoldToConfirmButton>
                )}
              </div>
            </div>,
            document.body
          )}
        </div>
      )}

      {/* 5. TAB CONTENT: RECURRING EXPENSES MANAGER */}
      {!showSettings && activeTab === "recurring" && (
        <div className="space-y-4 animate-in fade-in duration-200">
          {/* TOP METRIC CARDS */}
          {/* Icon + label share a header row and the figure sits below, so a narrow
              column never squeezes the label into a one-word-per-line stack. */}
          <div className="grid grid-cols-2 ws-md:grid-cols-3 ws-2xl:grid-cols-6 gap-3 ws-sm:gap-4">
            {/* Card 1: Monthly Recurring Commitment */}
            <div className="p-4 rounded-lg bg-white border border-gray-200 shadow-xs flex flex-col gap-3 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 rounded-md bg-rose-50 text-rose-600 shrink-0">
                  <RefreshCw className="h-4 w-4" />
                </div>
                <div className="type-overline text-gray-500 leading-snug line-clamp-2">
                  {t("Monthly Recurring Costs", "Mesačné pravidelné výdavky", "Havi rendszeres kiadás")}
                </div>
              </div>
              <div className="text-title font-bold tabular-nums flex flex-wrap items-baseline gap-x-1 min-w-0 text-rose-600">
                <span className="whitespace-nowrap">-{money(recurringMetrics.totalMonthlyExpense)}</span>
                <span className="text-ui font-semibold text-gray-500">/ {t("mo", "mes", "hó")}</span>
              </div>
            </div>

            {/* Card 2: Annual Overhead Projection */}
            <div className="p-4 rounded-lg bg-white border border-gray-200 shadow-xs flex flex-col gap-3 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 rounded-md bg-entity-subtle text-entity-text shrink-0">
                  <Calendar className="h-4 w-4" />
                </div>
                <div className="type-overline text-gray-500 leading-snug line-clamp-2">
                  {t("Annual Overhead Projection", "Ročný projektovaný náklad", "Éves tervezett költség")}
                </div>
              </div>
              <div className="text-title font-bold tabular-nums flex flex-wrap items-baseline gap-x-1 min-w-0 text-gray-900">
                <span className="whitespace-nowrap">-{money(recurringMetrics.totalAnnualExpense)}</span>
                <span className="text-ui font-semibold text-gray-500">/ {t("yr", "rok", "év")}</span>
              </div>
            </div>

            {/* Card 1b: Monthly Recurring Income */}
            <div className="p-4 rounded-lg bg-white border border-gray-200 shadow-xs flex flex-col gap-3 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 rounded-md bg-emerald-50 text-emerald-600 shrink-0">
                  <TrendingUp className="h-4 w-4" />
                </div>
                <div className="type-overline text-gray-500 leading-snug line-clamp-2">
                  {t("Monthly Recurring Income", "Mesačný pravidelný príjem", "Havi rendszeres bevétel")}
                </div>
              </div>
              <div className="text-title font-bold tabular-nums flex flex-wrap items-baseline gap-x-1 min-w-0 text-emerald-600">
                <span className="whitespace-nowrap">+{money(recurringMetrics.totalMonthlyIncome)}</span>
                <span className="text-ui font-semibold text-gray-500">/ {t("mo", "mes", "hó")}</span>
              </div>
            </div>

            {/* Card 2b: Annual Recurring Income Projection */}
            <div className="p-4 rounded-lg bg-white border border-gray-200 shadow-xs flex flex-col gap-3 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 rounded-md bg-entity-subtle text-entity-text shrink-0">
                  <Calendar className="h-4 w-4" />
                </div>
                <div className="type-overline text-gray-500 leading-snug line-clamp-2">
                  {t("Annual Recurring Income Projection", "Ročný projektovaný príjem", "Éves tervezett bevétel")}
                </div>
              </div>
              <div className="text-title font-bold tabular-nums flex flex-wrap items-baseline gap-x-1 min-w-0 text-gray-900">
                <span className="whitespace-nowrap">+{money(recurringMetrics.totalAnnualIncome)}</span>
                <span className="text-ui font-semibold text-gray-500">/ {t("yr", "rok", "év")}</span>
              </div>
            </div>

            {/* Card 3: Active vs Paused Rules */}
            <div className="p-4 rounded-lg bg-white border border-gray-200 shadow-xs flex flex-col gap-3 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 rounded-md bg-entity-subtle text-entity-text shrink-0">
                  <CheckCircle2 className="h-4 w-4" />
                </div>
                <div className="type-overline text-gray-500 leading-snug line-clamp-2">
                  {t("Active Commitments", "Aktívne pravidlá", "Aktív szabályok")}
                </div>
              </div>
              <div className="text-title font-bold tabular-nums flex flex-wrap items-baseline gap-x-1 min-w-0 text-gray-900">
                <span>{recurringMetrics.activeCount}</span>
                {recurringMetrics.pausedCount > 0 && (
                  <span className="text-ui font-semibold text-gray-500">
                    ({recurringMetrics.pausedCount} {t("paused", "pozastavených", "szünetel")})
                  </span>
                )}
              </div>
            </div>

            {/* Card 4: Next Upcoming Charge */}
            <div className="p-4 rounded-lg bg-white border border-gray-200 shadow-xs flex flex-col gap-3 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 rounded-md bg-amber-50 text-amber-600 shrink-0">
                  <Clock className="h-4 w-4" />
                </div>
                <div className="type-overline text-gray-500 leading-snug line-clamp-2">
                  {t("Next Upcoming Charge", "Najbližšia platba", "Következő esedékes")}
                </div>
              </div>
              {(() => {
                const upcoming = recurringMetrics.nextUpcoming;
                if (!upcoming) {
                  return <div className="text-ui text-gray-400">{t("None scheduled", "Žiadna", "Nincs")}</div>;
                }
                return (
                  <div className="min-w-0">
                    <div className={`text-title font-bold tabular-nums whitespace-nowrap ${upcoming.record.type === "income" ? "text-emerald-600" : "text-rose-600"}`}>
                      {upcoming.record.type === "income" ? "+" : "-"}{money(upcoming.amount)}
                    </div>
                    <div className="text-ui font-semibold text-gray-900 truncate" title={upcoming.record.title}>
                      {upcoming.record.title}
                    </div>
                    <div className="text-micro text-amber-600 font-semibold">
                      {upcoming.daysLeft === 0 ? t("Today", "Dnes", "Ma") : t(`in ${upcoming.daysLeft}d`, `o ${upcoming.daysLeft} dní`, `${upcoming.daysLeft} nap múlva`)}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* CONTROL & FILTER CARD */}
          <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-xs space-y-3">
            <div className="flex flex-col ws-lg:flex-row ws-lg:items-center ws-lg:justify-between gap-3 pb-3 border-b border-gray-200">
              <div className="flex items-center gap-2">
                <RefreshCw className="h-5 w-5 text-entity-text" />
                <div>
                  <h3 className="text-body font-semibold text-gray-900">
                    {t("Recurring Movements & Subscriptions", "Pravidelné pohyby a predplatné", "Rendszeres tételek és előfizetések")}
                  </h3>
                  <p className="text-ui text-gray-500">
                    {t("Configure weekly, monthly, and yearly overheads that automatically calculate in cash flow projections.", "Nastavenie pravidelných výdavkov a fixných nákladov premietaných do cash flow prognózy.", "Rendszeres költségek beállítása és kezelése a pénzáramlás előrejelzéséhez.")}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {financialRecords.filter((r) => r.isRecurring).length === 0 && (
                  <button
                    type="button"
                    onClick={handleQuickSeedRecurringExpenses}
                    className="px-3.5 py-1.5 bg-entity-subtle hover:bg-entity-muted text-entity-text text-ui font-semibold rounded-md flex items-center gap-1.5 cursor-pointer border border-entity-border transition-colors"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{t("Load Sample Templates", "Nahrať vzorové šablóny", "Minták betöltése")}</span>
                  </button>
                )}

                {canEdit && (
                <button
                  type="button"
                  onClick={() => handleOpenCreateRecurringModal("income", "global")}
                  className="px-3.5 py-2 bg-entity-solid hover:bg-entity-solid-hover text-white text-ui font-semibold rounded-md flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
                >
                  <Plus className="h-4 w-4" />
                  <span>{t("New Recurring Income", "Nový pravidelný príjem", "Új rendszeres bevétel")}</span>
                </button>
                )}

                {canEdit && (
                <button
                  type="button"
                  onClick={() => handleOpenCreateRecurringModal("expense", "global")}
                  className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white text-ui font-semibold rounded-md flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
                >
                  <Plus className="h-4 w-4" />
                  <span>{t("New Recurring Expense", "Nový pravidelný výdavok", "Új rendszeres kiadás")}</span>
                </button>
                )}
              </div>
            </div>

            {/* Filter Bar Row */}
            <div className="grid grid-cols-1 ws-sm:grid-cols-2 ws-lg:grid-cols-12 gap-3 items-center text-ui">
              {/* Search input */}
              <div className="ws-lg:col-span-4 relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
                <input
                  type="text"
                  value={recurringSearch}
                  onChange={(e) => setRecurringSearch(e.target.value)}
                  placeholder={t("Search by expense title, vendor, category...", "Hľadať podľa názvu, kategórie...", "Keresés név, kategória alapján...")}
                  className="w-full pl-8 pr-7 py-1.5 bg-white border border-gray-200 rounded-md text-ui text-gray-900 shadow-2xs focus:outline-none focus:ring-2 focus:ring-entity-ring focus:border-entity"
                />
                {recurringSearch && (
                  <button
                    type="button"
                    onClick={() => setRecurringSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              {/* Frequency Selector */}
              <div className="ws-lg:col-span-3">
                <CustomSelect
                  value={recurringFreqFilter}
                  onChange={(val) => setRecurringFreqFilter(val)}
                  options={[
                    { value: "all", label: t("All Frequencies", "Všetky frekvencie", "Minden gyakoriság") },
                    { value: "weekly", label: t("Weekly (Týždenne)", "Týždenne", "Heti") },
                    { value: "monthly", label: t("Monthly (Mesačne)", "Mesačne", "Havi") },
                    { value: "yearly", label: t("Yearly (Ročne)", "Ročne", "Éves") },
                  ]}
                  size="sm"
                  className="w-full text-ui font-semibold rounded-md bg-white border-gray-200"
                />
              </div>

              {/* Status Filter */}
              <div className="ws-lg:col-span-3">
                <CustomSelect
                  value={recurringStatusFilter}
                  onChange={(val) => setRecurringStatusFilter(val as any)}
                  options={[
                    { value: "all", label: t("All Statuses (Active & Paused)", "Všetky stavy (Aktívne aj pozastavené)", "Minden állapot") },
                    { value: "active", label: t("✓ Active Rules Only", "✓ Iba aktívne pravidlá", "✓ Csak aktív szabályok") },
                    { value: "paused", label: t("⏸ Paused Rules Only", "⏸ Iba pozastavené", "⏸ Csak szüneteltetett") },
                  ]}
                  size="sm"
                  className="w-full text-ui font-semibold rounded-md bg-white border-gray-200"
                />
              </div>

              {/* Entity Scope Filter */}
              <div className="ws-lg:col-span-2">
                <CustomSelect
                  value={recurringScopeFilter}
                  onChange={(val) => setRecurringScopeFilter(val)}
                  options={[
                    { value: "all", label: t("All Scopes", "Všetky rozsahy", "Minden hatókör") },
                    { value: "global", label: t("🌐 Global Only", "🌐 Iba firemné", "🌐 Vállalati") },
                    { value: "project", label: t("💼 Projects Only", "💼 Iba projekty", "💼 Projektek") },
                    { value: "client", label: t("👤 Clients Only", "👤 Iba klienti", "👤 Ügyfelek") },
                  ]}
                  size="sm"
                  className="w-full text-ui font-semibold rounded-md bg-white border-gray-200"
                />
              </div>
            </div>
          </div>

          {/* RECURRING EXPENSES TABLE */}
          <div className="bg-white rounded-lg border border-gray-200 shadow-xs overflow-clip">
            <div ref={recurringWrapRef} className="table-page-wrap scrollbar-thin">
              <table className="w-full text-left text-ui border-collapse">
                <thead className="table-page-sticky-head text-gray-500 type-overline border-b border-gray-200">
                  <tr>
                    <ResizableTh listKey="fin-recurring" colKey="recurring-movement-description" className="sticky z-10 bg-gray-50 py-3 px-4 min-w-55">{t("Recurring Movement & Description", "Pravidelný pohyb & Popis", "Rendszeres tétel & Leírás")}</ResizableTh>
                    <ResizableTh listKey="fin-recurring" colKey="cadence-next-due" className="sticky z-10 bg-gray-50 py-3 px-4 min-w-55">{t("Cadence & Next Due", "Frekvencia & Ďalšia platba", "Gyakoriság & Esedékesség")}</ResizableTh>
                    <ResizableTh listKey="fin-recurring" colKey="category-path" className="sticky z-10 bg-gray-50 py-3 px-4 min-w-50">{t("Category Path", "Hierarchia kategórie", "Kategória útvonal")}</ResizableTh>
                    <ResizableTh listKey="fin-recurring" colKey="linked-entity" className="sticky z-10 bg-gray-50 py-3 px-4 min-w-37.5">{t("Linked Entity", "Prepojenie", "Kapcsolódó elem")}</ResizableTh>
                    <ResizableTh listKey="fin-recurring" colKey="cost-month" className="sticky z-10 bg-gray-50 py-3 px-4 w-40 text-right">{t("Cost / Month", "Suma / Mesiac", "Összeg / Hó")}</ResizableTh>
                    <th className="sticky z-10 bg-gray-50 py-3 px-4 w-27.5 text-center">{t("Status", "Stav", "Állapot")}</th>
                    <th className="sticky right-0 z-30 bg-gray-50 py-3 px-4 w-27.5 text-right">{t("Actions", "Akcie", "Műveletek")}</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-gray-200 font-medium">
                  {filteredRecurringRecords.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-16 text-center text-gray-400 font-medium space-y-3">
                        <RefreshCw className="h-10 w-10 text-gray-300 mx-auto animate-spin-slow" />
                        <div>
                          <p className="text-body font-semibold text-gray-900">
                            {t("No recurring movements found", "Nenašli sa žiadne pravidelné pohyby", "Nincsenek rendszeres tételek")}
                          </p>
                          <p className="text-ui text-gray-500 mt-1">
                            {t("Add your regular rent, software subscriptions, contractor retainers, or utility costs.", "Pridajte nájomné, predplatné softvéru, mzdy alebo fixné prevádzkové náklady.", "Vegyen fel bérleti díjakat, szoftver-előfizetéseket vagy egyéb fix költségeket.")}
                          </p>
                        </div>
                        <div className="flex items-center justify-center gap-2 pt-2">
                          <button
                            type="button"
                            onClick={handleQuickSeedRecurringExpenses}
                            className="px-3.5 py-1.5 bg-entity-subtle hover:bg-entity-muted text-entity-text text-ui font-semibold rounded-md border border-entity-border cursor-pointer"
                          >
                            <Sparkles className="h-3.5 w-3.5 inline mr-1" />
                            {t("Load Standard Overhead Templates", "Nahrať vzorové šablóny", "Alapértelmezett sablonok betöltése")}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenCreateRecurringModal("expense", "global")}
                            className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-ui font-semibold rounded-md cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5 inline mr-1" />
                            {t("Create First Rule", "Vytvoriť prvé pravidlo", "Első szabály létrehozása")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredRecurringRecords.map((rec) => {
                      const project = projects.find((p) => p.id === rec.projectId);
                      const projectLead = project ? leads.find((l) => l.id === project.leadId || l.id === project.clientId) : null;
                      const pName = projectLead ? `${projectLead.name}` : rec.projectId ? `Projekt ${rec.projectId.slice(0, 8)}` : null;
                      const client = leads.find((l) => l.id === rec.clientId || l.id === project?.clientId || l.id === project?.leadId);
                      const catBreadcrumbs = getCategoryBreadcrumbs(rec.categoryId);
                      const rootCat = catBreadcrumbs[0];
                      const isPaused = isRecurringPaused(rec);
                      const amount = rec.amountReal > 0 ? rec.amountReal : rec.amountPlanned;
                      // What this rule actually charges in the current calendar
                      // month, calendar- and history-aware — the same rule the
                      // KPI cards above use, so the two can never disagree for
                      // the same month (see F2 of the derived-numbers audit).
                      // A flat amount × 52/12 or /12 approximation used to be
                      // shown here instead, right for no month of a weekly rule.
                      const currentMonthStart = `${forecastToday.slice(0, 7)}-01`;
                      const currentMonthDate = new Date(`${forecastToday}T00:00:00.000Z`);
                      const currentMonthEnd = new Date(
                        Date.UTC(currentMonthDate.getUTCFullYear(), currentMonthDate.getUTCMonth() + 1, 0)
                      )
                        .toISOString()
                        .slice(0, 10);
                      const monthlyCost = recurringTotalInRange(recurringCadence(rec), currentMonthStart, currentMonthEnd);
                      const nextCharge = getNextRecurringDueDate(rec);
                      const cadenceText = getRecurrenceDescription(rec);
                      // Amounts the rule used to charge, so a price rise reads
                      // as "600 since 17.9." instead of silently restating the
                      // months that were paid at 500.
                      const pinnedAmounts = [...(rec.recurringAmountHistory || [])].sort((a, b) =>
                        a.until.localeCompare(b.until)
                      );
                      const priceSince = pinnedAmounts.length
                        ? shiftIsoDate(pinnedAmounts[pinnedAmounts.length - 1].until, 1)
                        : null;

                      return (
                        <tr
                          key={rec.id}
                          className={`hover:bg-gray-50 transition-colors group ${
                            isPaused ? "opacity-60 bg-gray-50" : ""
                          }`}
                        >
                          {/* 1. Title & Description */}
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-gray-900 text-body">
                                {rec.title}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 mt-0.5">
                              {rec.invoiceNumber && (
                                <span className="font-mono text-micro px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 font-semibold">
                                  {rec.invoiceNumber}
                                </span>
                              )}
                              {rec.description && (
                                <span className="text-caption text-gray-500 truncate max-w-60" title={rec.description}>
                                  {rec.description}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 2. Cadence & Schedule Details */}
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-1.5">
                              <span className="px-2 py-0.5 rounded-md type-overline bg-purple-50 text-purple-700 border border-purple-200">
                                {getRecurrenceBadgeLabel(rec)}
                              </span>
                              <span className="text-ui font-semibold text-gray-700">
                                {cadenceText}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 text-caption text-gray-500 mt-1">
                              <Clock className="h-3 w-3 text-gray-400 shrink-0" />
                              {nextCharge ? (
                                <span>
                                  {t("Next:", "Najbližšie:", "Következő:")} {formatDateLocalized(nextCharge.dateStr, userLanguage)}{" "}
                                  <span className={nextCharge.daysLeft <= 3 ? "text-rose-600 font-semibold" : "text-gray-500"}>
                                    ({nextCharge.daysLeft === 0 ? t("Today", "Dnes", "Ma") : t(`in ${nextCharge.daysLeft}d`, `o ${nextCharge.daysLeft} dní`, `${nextCharge.daysLeft} nap múlva`)})
                                  </span>
                                </span>
                              ) : (
                                <span>{t("No further charges", "Už sa neúčtuje", "Nincs több terhelés")}</span>
                              )}
                            </div>
                          </td>

                          {/* 3. Category Path */}
                          <td className="py-3.5 px-4">
                            {catBreadcrumbs.length > 0 ? (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className="h-2 w-2 rounded-full shrink-0 shadow-2xs"
                                  style={{ backgroundColor: rootCat?.color || "#f43f5e" }}
                                />
                                {catBreadcrumbs.map((c, idx) => (
                                  <React.Fragment key={c.id}>
                                    {idx > 0 && <span className="text-micro text-gray-400">›</span>}
                                    <span
                                      className={`text-caption ${
                                        idx === catBreadcrumbs.length - 1
                                          ? "font-semibold text-gray-900"
                                          : "font-normal text-gray-500"
                                      }`}
                                    >
                                      {c.name}
                                    </span>
                                  </React.Fragment>
                                ))}
                              </div>
                            ) : (
                              <span className="text-gray-400 italic text-caption">
                                {t("Uncategorized", "Bez kategórie", "Kategória nélkül")}
                              </span>
                            )}
                          </td>

                          {/* 4. Linked Entity */}
                          <td className="py-3.5 px-4">
                            {rec.projectId ? (
                              <EntityBadge
                                entity="projects"
                                label={<span className="truncate max-w-30" title={pName || rec.projectId}>{pName}</span>}
                                onClick={() => onOpenProject?.(rec.projectId!)}
                              />
                            ) : rec.clientId ? (
                              <EntityBadge
                                entity="clients"
                                label={<span className="truncate max-w-30" title={client?.name || rec.clientId}>{client?.name || rec.clientId.slice(0, 8)}</span>}
                                onClick={() => onOpenClient?.(rec.clientId!)}
                              />
                            ) : (
                              <span className="inline-flex items-center gap-1 text-caption text-gray-500 font-medium">
                                <Globe className="h-3 w-3 text-gray-400 shrink-0" />
                                <span>{t("Global Company", "Globálne firemné", "Globális vállalati")}</span>
                              </span>
                            )}
                          </td>

                          {/* 5. Amount & Monthly Breakdown */}
                          <td className="py-3.5 px-4 text-right tabular-nums">
                            <div className={`font-semibold text-body ${rec.type === "income" ? "text-emerald-600" : "text-rose-600"}`}>
                              {rec.type === "income" ? "+" : "-"}{money(amount)}
                              {rec.recurringFrequency && (rec.recurringFrequency !== "monthly" || recurringInterval(rec.recurringConfig) > 1) && (
                                <span className="text-micro font-semibold text-gray-500 ml-1">
                                  / {recurringInterval(rec.recurringConfig) > 1 ? `${recurringInterval(rec.recurringConfig)} ` : ""}
                                  {rec.recurringFrequency === "weekly"
                                    ? t("wk", "týž", "hét")
                                    : rec.recurringFrequency === "yearly"
                                      ? t("yr", "rok", "év")
                                      : t("mo", "mes", "hó")}
                                </span>
                              )}
                            </div>
                            <div className="text-micro text-gray-500 font-medium mt-0.5">
                              ≈ {rec.type === "income" ? "+" : "-"}{money(monthlyCost)} / {t("month", "mesiac", "hónap")}
                            </div>
                            {priceSince && (
                              <div
                                className="text-micro text-purple-600 font-semibold mt-0.5"
                                title={pinnedAmounts
                                  .map(
                                    (period) =>
                                      `${money(recurringChargeAmount(period))} ${t("until", "do", "eddig")} ${formatDateLocalized(period.until, userLanguage)}`
                                  )
                                  .join("\n")}
                              >
                                {t("since", "od", "ettől")} {formatDateLocalized(priceSince, userLanguage)}
                              </div>
                            )}
                          </td>

                          {/* 6. Active / Paused Switch */}
                          <td className="py-3.5 px-4 text-center">
                            <button
                              type="button"
                              onClick={() => handleToggleRecurringActive(rec.id)}
                              className={`px-2.5 py-1 rounded-md text-micro font-semibold transition-colors cursor-pointer inline-flex items-center gap-1 border ${
                                !isPaused
                                  ? "bg-entity-subtle text-entity-text border-entity-border shadow-2xs"
                                  : "bg-gray-100 text-gray-500 border-gray-200"
                              }`}
                              title={!isPaused ? t("Click to pause rule", "Kliknutím pozastavíte", "Kattintson a szüneteltetéshez") : t("Click to resume rule", "Kliknutím aktivujete", "Kattintson az aktiváláshoz")}
                            >
                              <span className={`h-1.5 w-1.5 rounded-full ${!isPaused ? "bg-entity-solid animate-pulse" : "bg-gray-400"}`} />
                              <span>{!isPaused ? t("Active", "Aktívne", "Aktív") : t("Paused", "Pozastavené", "Szünetel")}</span>
                            </button>
                          </td>

                          {/* 7. Action buttons */}
                          <td className="py-3.5 px-4 text-right">
                            <div className="flex items-center justify-end gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={() => handleOpenEditModal(rec)}
                                className="p-1.5 hover:bg-gray-100 rounded-md text-gray-500 hover:text-gray-900 transition-colors cursor-pointer"
                                title={t("Edit recurring expense", "Upraviť pravidlo", "Szerkesztés")}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDuplicateRecurring(rec)}
                                className="p-1.5 hover:bg-gray-100 rounded-md text-gray-500 hover:text-gray-900 transition-colors cursor-pointer"
                                title={t("Duplicate rule", "Duplikovať pravidlo", "Másolás")}
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </button>
                              <HoldToConfirmButton
                                  tone="danger"
                                  lang={userLanguage}
                                  what={rec.title}
                                  onConfirm={() => handleDeleteRecurringRule(rec)}
                                  className="p-1.5 hover:bg-rose-50 rounded-md text-gray-400 hover:text-rose-600 transition-colors"
                                  title={t("Delete rule", "Vymazať pravidlo", "Törlés")}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </HoldToConfirmButton>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <StickyHScrollbar target={recurringWrapEl} />
          </div>
        </div>
      )}

      {/* 9A. EDIT TRANSACTION: RIGHT SLIDEOUT DRAWER PANEL (ENTITIES WITHOUT SEPARATE VIEW) */}
      {isModalOpen && (editingRecord || editingOccurrence) && (
        <div className="fixed inset-0 z-[9999] flex justify-end overflow-hidden">
          {/* Backdrop overlay */}
          <div
            className={`fixed inset-0 bg-gray-900/50 transition-opacity duration-300 ${
              isClosingModal ? "opacity-0" : "opacity-100"
            }`}
            onClick={handleCloseModal}
          />

          {/* Right Slideout Drawer Panel with genuine smooth slide physics */}
          <div
            className={`relative z-10 w-full max-w-xl bg-white shadow-xl border-l border-gray-200 flex flex-col h-full overflow-hidden transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              isClosingModal ? "translate-x-full" : "translate-x-0"
            }`}
          >
            {/* Drawer Header (Fixed at top) */}
            <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between bg-gray-50 shrink-0">
              <div className="flex items-center gap-3">
                <div
                  className={`p-2 rounded-md ${
                    formType === "income"
                      ? "bg-entity-subtle text-entity-text border border-entity-border"
                      : "bg-rose-50 text-rose-600 border border-rose-200"
                  }`}
                >
                  {formType === "income" ? <TrendingUp className="h-5 w-5" /> : <TrendingDown className="h-5 w-5" />}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-title-sm font-semibold text-gray-900">
                      {editingOccurrence
                        ? t("Edit payment", "Upraviť platbu", "Fizetés szerkesztése")
                        : editingRecord?.isRecurring
                          ? t("Edit recurring movement", "Upraviť pravidelný pohyb", "Ismétlődő tétel szerkesztése")
                          : formType === "income"
                            ? t("Edit Income / Invoice", "Upraviť príjem / faktúru", "Bevétel / számla szerkesztése")
                            : t("Edit Expense", "Upraviť výdavok", "Kiadás szerkesztése")}
                    </h3>
                    {(formIsRecurring || editingOccurrence) && (
                      <span className="px-2 py-0.5 rounded-md type-overline bg-purple-50 text-purple-700 border border-purple-200">
                        {editingOccurrence
                          ? formatDateLocalized(editingOccurrence.date, userLanguage)
                          : t("Recurring", "Pravidelné", "Ismétlődő")}
                      </span>
                    )}
                  </div>
                  <p className="text-ui text-gray-500 mt-0.5">
                    {editingOccurrence
                      ? t(
                          "One payment of a recurring movement: its day, amounts and status. The rule is edited on the Recurring tab.",
                          "Jedna platba pravidelného pohybu: jej deň, sumy a stav. Pravidlo sa upravuje v záložke Pravidelné.",
                          "Az ismétlődő tétel egy fizetése: napja, összegei és állapota. A szabály az Ismétlődő fülön szerkeszthető."
                        )
                      : editingRecord?.isRecurring
                        ? t(
                            "Title, category, amount and schedule — set once for every payment the rule makes.",
                            "Názov, kategória, suma a plán opakovania — nastavené raz pre každú platbu pravidla.",
                            "Név, kategória, összeg és ütemezés — egyszer beállítva a szabály minden fizetésére."
                          )
                        : t(
                            "Update transaction values and 3-level categories.",
                            "Úprava finančného záznamu a kategórie.",
                            "Tétel és kategória adatainak módosítása."
                          )}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCloseModal}
                className="p-2 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-md transition-colors cursor-pointer"
                title={t("Close panel", "Zavrieť panel", "Bezárás")}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Scrollable Form Body */}
            <form id="transaction-edit-form" onSubmit={handleSaveTransaction} className="flex-1 overflow-y-auto p-6 space-y-4 scrollbar-thin">
              {editingOccurrence ? renderOccurrenceFormFields() : renderTransactionFormFields()}
            </form>

            {/* Sticky Actions Footer */}
            <div className="px-6 py-4 border-t border-gray-200 bg-gray-50 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                {canDelete && editingRecord?.isRecurring && !editingOccurrence && (
                  <HoldToConfirmButton
                    tone="danger"
                    lang={userLanguage}
                    what={editingRecord.title}
                    onConfirm={() => handleDeleteRecurringRule(editingRecord)}
                    title={t(
                      "Delete the rule. Payments already made stay; no new ones are created.",
                      "Vymazať pravidlo. Už vytvorené platby zostanú, nové sa nevytvoria.",
                      "A szabály törlése. A már létrejött fizetések megmaradnak, újak nem jönnek létre."
                    )}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-md text-ui font-semibold text-rose-600 hover:bg-rose-50 transition-colors"
                    icon={<Trash2 className="h-4 w-4" />}
                  >
                    <span>{t("Delete rule", "Vymazať pravidlo", "Szabály törlése")}</span>
                  </HoldToConfirmButton>
                )}
              <button
                type="button"
                onClick={handleCloseModal}
                className="px-4 py-2 text-ui font-semibold text-gray-700 hover:bg-gray-200 rounded-md transition-colors cursor-pointer"
              >
                {t("Cancel", "Zrušiť", "Mégsem")}
              </button>
              </div>
              <button
                type="submit"
                form="transaction-edit-form"
                className={`px-5 py-2 text-white text-ui font-semibold rounded-md cursor-pointer shadow-xs transition-colors ${
                  formType === "income"
                    ? "bg-entity-solid hover:bg-entity-solid-hover"
                    : "bg-rose-600 hover:bg-rose-700"
                }`}
              >
                {t("Save Changes", "Uložiť zmeny", "Módosítások mentése")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 9B. CREATE TRANSACTION: CENTER POPUP MODAL */}
      {isModalOpen && !editingRecord && !editingOccurrence && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 overflow-y-auto">
          {/* Backdrop overlay */}
          <div
            className={`fixed inset-0 bg-gray-900/50 transition-opacity duration-200 ${
              isClosingModal ? "opacity-0" : "opacity-100"
            }`}
            onClick={handleCloseModal}
          />

          {/* Center Modal Card */}
          <div
            className={`relative z-10 bg-white rounded-lg border border-gray-200 shadow-xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden transition-all duration-200 ${
              isClosingModal ? "scale-95 opacity-0" : "scale-100 opacity-100"
            }`}
          >
            {/* Header */}
            <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between bg-gray-50 shrink-0">
              <div className="flex items-center gap-3">
                <div
                  className={`p-2 rounded-md ${
                    formType === "income"
                      ? "bg-entity-subtle text-entity-text border border-entity-border"
                      : "bg-rose-50 text-rose-600 border border-rose-200"
                  }`}
                >
                  {formType === "income" ? <TrendingUp className="h-5 w-5" /> : <TrendingDown className="h-5 w-5" />}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-title-sm font-semibold text-gray-900">
                      {formType === "income"
                        ? t("Add New Income / Invoice", "Pridať nový príjem / faktúru", "Új bevétel / számla hozzáadása")
                        : t("Add New Expense", "Pridať nový výdavok", "Új kiadás hozzáadása")}
                    </h3>
                    {formIsRecurring && (
                      <span className="px-2 py-0.5 rounded-md type-overline bg-purple-50 text-purple-700 border border-purple-200">
                        {t("Recurring", "Pravidelné", "Ismétlődő")}
                      </span>
                    )}
                  </div>
                  <p className="text-ui text-gray-500 mt-0.5">
                    {t(
                      "Specify planned vs real amounts, scope, recurring schedule, and 3-level categories.",
                      "Zadajte plánovanú a reálnu sumu, rozsah, pravidelnosť a kategóriu.",
                      "Adja meg a tervezett és valós összeget, gyakoriságot és kategóriát."
                    )}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCloseModal}
                className="p-2 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-md transition-colors cursor-pointer"
                title={t("Close", "Zavrieť", "Bezárás")}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Scrollable Form Body */}
            <form id="transaction-create-form" onSubmit={handleSaveTransaction} className="flex-1 overflow-y-auto p-6 space-y-4 scrollbar-thin">
              {renderTransactionFormFields()}
            </form>

            {/* Actions Footer */}
            <div className="px-6 py-4 border-t border-gray-200 bg-gray-50 flex items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={handleCloseModal}
                className="px-4 py-2 text-ui font-semibold text-gray-700 hover:bg-gray-200 rounded-md transition-colors cursor-pointer"
              >
                {t("Cancel", "Zrušiť", "Mégsem")}
              </button>
              <button
                type="submit"
                form="transaction-create-form"
                className={`px-5 py-2 text-white text-ui font-semibold rounded-md cursor-pointer shadow-xs transition-colors ${
                  formType === "income"
                    ? "bg-entity-solid hover:bg-entity-solid-hover"
                    : "bg-rose-600 hover:bg-rose-700"
                }`}
              >
                {formType === "income"
                  ? t("Create Income", "Vytvoriť príjem", "Bevétel létrehozása")
                  : t("Create Expense", "Vytvoriť výdavok", "Kiadás létrehozása")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 9b. SETTLED-AMOUNT PROMPT (inline status change in the movements ledger) */}
      {statusPrompt && (() => {
        const { record, nextStatus, amount } = statusPrompt;
        const isExpense = record.type === "expense";
        const parsed = parseFloat(amount.replace(",", "."));
        const entered = isFinite(parsed) ? parsed : 0;
        const remaining = Math.round((record.amountPlanned - entered) * 100) / 100;

        return (
          <div className="fixed inset-0 z-[9999] bg-gray-900/50 flex items-center justify-center p-4 animate-in fade-in duration-200">
            <form
              onSubmit={handleConfirmStatusAmount}
              className="bg-white rounded-lg border border-gray-200 shadow-xl max-w-md w-full overflow-hidden animate-in fade-in-50 zoom-in-95 duration-200"
            >
              {/* Header */}
              <div className="px-6 pt-5 pb-4 flex items-start justify-between gap-3 border-b border-gray-200">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`p-2 rounded-md shrink-0 ${
                      nextStatus === "paid"
                        ? "bg-entity-subtle text-entity-text border border-entity-border"
                        : "bg-sky-50 text-sky-600 border border-sky-200"
                    }`}
                  >
                    {nextStatus === "paid" ? <CheckCircle2 className="h-5 w-5" /> : <Clock className="h-5 w-5" />}
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-title-sm font-semibold text-gray-900">
                      {nextStatus === "paid"
                        ? t("Mark as paid", "Označiť ako uhradené", "Megjelölés fizetettként")
                        : t("Record a partial payment", "Zaznamenať čiastočnú úhradu", "Részleges fizetés rögzítése")}
                    </h3>
                    <p className="text-ui text-gray-500 mt-0.5 truncate" title={record.title}>
                      {record.title}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setStatusPrompt(null)}
                  className="p-2 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-md transition-colors cursor-pointer shrink-0"
                  title={t("Close panel", "Zatvoriť panel", "Bezárás")}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Body */}
              <div className="p-6 space-y-4">
                <div className="flex items-center justify-between px-3.5 py-2.5 rounded-md bg-gray-50 border border-gray-200">
                  <span className="text-ui font-semibold text-gray-600">
                    {t("Planned amount", "Plánovaná suma", "Tervezett összeg")}
                  </span>
                  <span className={`text-body font-semibold tabular-nums ${isExpense ? "text-rose-600" : "text-emerald-600"}`}>
                    {isExpense ? "-" : "+"}{money(record.amountPlanned)}
                  </span>
                </div>

                <div>
                  <label htmlFor="status-prompt-amount" className="text-ui font-semibold text-gray-700 block mb-1">
                    {nextStatus === "paid"
                      ? t("Amount actually paid", "Skutočne uhradená suma", "Tényleges fizetett összeg")
                      : t("Amount paid so far", "Doteraz uhradená suma", "Eddig fizetett összeg")}
                  </label>
                  <input
                    id="status-prompt-amount"
                    ref={statusPromptInputRef}
                    type="number"
                    step="0.01"
                    min="0"
                    autoFocus
                    value={amount}
                    onChange={(e) => setStatusPrompt({ ...statusPrompt, amount: e.target.value })}
                    onFocus={(e) => e.currentTarget.select()}
                    placeholder="0.00"
                    className="w-full px-3.5 py-2 bg-white border border-gray-200 rounded-md text-body font-semibold text-gray-900 tabular-nums shadow-2xs transition-colors focus:outline-none focus:border-entity focus:ring-2 focus:ring-entity-ring"
                  />
                  <p className="text-caption text-gray-500 mt-1.5">
                    {t(
                      "This is written to the movement as its real amount.",
                      "Táto suma sa zapíše do pohybu ako reálna suma.",
                      "Ez az összeg kerül a tételbe valós összegként."
                    )}
                  </p>
                </div>

                {nextStatus === "partially_paid" && entered > 0 && (
                  <div
                    className={`flex items-center justify-between px-3.5 py-2.5 rounded-md border text-ui font-semibold tabular-nums ${
                      remaining > 0
                        ? "bg-amber-50 text-amber-700 border-amber-200"
                        : "bg-emerald-50 text-emerald-700 border-emerald-200"
                    }`}
                  >
                    <span className="uppercase tracking-wider">
                      {remaining > 0
                        ? t("Still outstanding", "Zostáva doplatiť", "Még hátralévő")
                        : t("Nothing outstanding", "Nezostáva nič doplatiť", "Nincs hátralék")}
                    </span>
                    <span className="font-semibold">{money(Math.max(remaining, 0))}</span>
                  </div>
                )}

                {!record.paidDate && (
                  <p className="text-caption text-gray-500">
                    {t(
                      `The payment date is set to today (${formatDateLocalized(todayLocal(), userLanguage)}) — edit the movement to change it.`,
                      `Dátum úhrady sa nastaví na dnes (${formatDateLocalized(todayLocal(), userLanguage)}) — zmeníte ho v úprave pohybu.`,
                      `A fizetés dátuma a mai nap lesz (${formatDateLocalized(todayLocal(), userLanguage)}) — a tétel szerkesztésével módosítható.`
                    )}
                  </p>
                )}
              </div>

              {/* Footer */}
              <div className="px-6 py-4 border-t border-gray-200 bg-gray-50 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setStatusPrompt(null)}
                  className="px-4 py-2 text-ui font-semibold text-gray-700 hover:bg-gray-200 rounded-md transition-colors cursor-pointer"
                >
                  {t("Cancel", "Zrušiť", "Mégsem")}
                </button>
                <button
                  type="submit"
                  className={`px-5 py-2 text-white text-ui font-semibold rounded-md cursor-pointer shadow-xs transition-colors ${
                    nextStatus === "paid"
                      ? "bg-entity-solid hover:bg-entity-solid-hover"
                      : "bg-sky-600 hover:bg-sky-700"
                  }`}
                >
                  {nextStatus === "paid"
                    ? t("Confirm payment", "Potvrdiť úhradu", "Fizetés megerősítése")
                    : t("Save partial payment", "Uložiť čiastočnú úhradu", "Részleges fizetés mentése")}
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
};
