import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { Language } from "../../utils/translations";
import { getTranslation } from "../../utils/translations";
import { calendarRowCount, initialRangeView, isoWeekNumber, shiftMonth } from "./rangeCalendarMath";

// The range-picker calendar used by the overview, the legacy dashboard, the offers
// filter in the leads grid and the task date filter. One month per pane; the header
// pages month by month and its month and year open a grid to jump straight there.

const localeOf = (lang: Language) => (lang === "sk" ? "sk-SK" : lang === "hu" ? "hu-HU" : "en-GB");

const tr = (lang: Language, en: string, sk: string, hu: string) => (lang === "sk" ? sk : lang === "hu" ? hu : en);

const DAY_NAMES: Record<string, string[]> = {
  sk: ["Po", "Ut", "St", "Št", "Pi", "So", "Ne"],
  hu: ["H", "K", "Sze", "Cs", "P", "Szo", "V"],
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
};

const navButton =
  "h-7 w-7 shrink-0 flex items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-800 transition-colors cursor-pointer";
const titleButton =
  "inline-flex items-center gap-0.5 rounded-md px-1.5 py-1 type-overline font-heading text-gray-800 hover:bg-gray-100 transition-colors cursor-pointer";

type PaneMode = "days" | "months" | "years";

export const CalendarPane: React.FC<{
  /** Static heading, used only when the pane cannot navigate (no onJump). */
  title?: string;
  year: number;
  month: number;
  selectedStart: Date | null;
  selectedEnd: Date | null;
  onSelect: (date: Date) => void;
  systemLanguage: Language;
  onPrev?: () => void;
  onNext?: () => void;
  /** Makes the month and the year in the heading clickable, to jump to any month. */
  onJump?: (year: number, month: number) => void;
}> = ({ title, year, month, selectedStart, selectedEnd, onSelect, systemLanguage, onPrev, onNext, onJump }) => {
  const [mode, setMode] = useState<PaneMode>("days");
  const [pickYear, setPickYear] = useState(year);
  const [yearPageStart, setYearPageStart] = useState(year - 5);
  const locale = localeOf(systemLanguage);

  const daysInMonth = useMemo(() => new Date(year, month + 1, 0).getDate(), [year, month]);
  const paddingDays = (new Date(year, month, 1).getDay() + 6) % 7; // Monday first
  const rows = calendarRowCount(year, month);

  const monthNames = useMemo(
    () => Array.from({ length: 12 }, (_, m) => new Date(2000, m, 1).toLocaleDateString(locale, { month: "long" })),
    [locale],
  );
  const shortMonthNames = useMemo(
    () => Array.from({ length: 12 }, (_, m) => new Date(2000, m, 1).toLocaleDateString(locale, { month: "short" }).replace(/\.$/, "")),
    [locale],
  );

  const jump = (y: number, m: number) => {
    onJump?.(y, m);
    setMode("days");
  };
  const openMonths = () => {
    setPickYear(year);
    setMode(mode === "months" ? "days" : "months");
  };
  const openYears = () => {
    setYearPageStart(year - 5);
    setMode(mode === "years" ? "days" : "years");
  };

  const today = new Date();
  const isSameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

  const header = (() => {
    if (!onJump) {
      return <span className="type-overline font-heading text-gray-800 px-1">{title}</span>;
    }
    if (mode === "months") {
      return (
        <div className="flex w-full items-center justify-between gap-1">
          <button type="button" className={navButton} onClick={() => setPickYear(pickYear - 1)} aria-label={tr(systemLanguage, "Previous year", "Predchádzajúci rok", "Előző év")}>
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button type="button" className={titleButton} onClick={openYears}>
            {pickYear}
            <ChevronDown className="h-3 w-3 text-gray-400" />
          </button>
          <button type="button" className={navButton} onClick={() => setPickYear(pickYear + 1)} aria-label={tr(systemLanguage, "Next year", "Nasledujúci rok", "Következő év")}>
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      );
    }
    if (mode === "years") {
      return (
        <div className="flex w-full items-center justify-between gap-1">
          <button type="button" className={navButton} onClick={() => setYearPageStart(yearPageStart - 12)} aria-label={tr(systemLanguage, "Earlier years", "Staršie roky", "Korábbi évek")}>
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button type="button" className={titleButton} onClick={() => setMode("days")}>
            {yearPageStart} – {yearPageStart + 11}
          </button>
          <button type="button" className={navButton} onClick={() => setYearPageStart(yearPageStart + 12)} aria-label={tr(systemLanguage, "Later years", "Neskoršie roky", "Későbbi évek")}>
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      );
    }
    const monthBtn = (
      <button key="m" type="button" className={titleButton} onClick={openMonths} aria-label={tr(systemLanguage, "Choose month", "Vybrať mesiac", "Hónap választása")}>
        {monthNames[month]}
        <ChevronDown className="h-3 w-3 text-gray-400" />
      </button>
    );
    const yearBtn = (
      <button key="y" type="button" className={titleButton} onClick={openYears} aria-label={tr(systemLanguage, "Choose year", "Vybrať rok", "Év választása")}>
        {year}
        <ChevronDown className="h-3 w-3 text-gray-400" />
      </button>
    );
    return (
      <div className="flex w-full items-center gap-1">
        {onPrev && (
          <button type="button" className={navButton} onClick={onPrev} aria-label={tr(systemLanguage, "Previous month", "Predchádzajúci mesiac", "Előző hónap")}>
            <ChevronLeft className="h-4 w-4" />
          </button>
        )}
        <div className="flex min-w-0 flex-1 items-center">
          {systemLanguage === "hu" ? [yearBtn, monthBtn] : [monthBtn, yearBtn]}
        </div>
        {onNext && (
          <button type="button" className={navButton} onClick={onNext} aria-label={tr(systemLanguage, "Next month", "Nasledujúci mesiac", "Következő hónap")}>
            <ChevronRight className="h-4 w-4" />
          </button>
        )}
      </div>
    );
  })();

  const pickerCell = (active: boolean, current: boolean) =>
    `h-9 rounded-md text-micro font-bold uppercase transition-colors cursor-pointer ${
      active
        ? "bg-purple-600 text-white shadow-md shadow-purple-600/25"
        : current
          ? "border-2 border-purple-600 text-gray-700 hover:bg-purple-50"
          : "text-gray-700 hover:bg-purple-50 hover:text-entity-text"
    }`;

  return (
    <div className="flex-1 flex flex-col space-y-2 select-none text-left min-w-0">
      <div className="flex items-center min-h-7">{header}</div>

      {mode === "months" && (
        <div className="grid grid-cols-3 gap-1.5">
          {shortMonthNames.map((name, m) => (
            <button
              key={m}
              type="button"
              onClick={() => jump(pickYear, m)}
              className={pickerCell(pickYear === year && m === month, pickYear === today.getFullYear() && m === today.getMonth())}
            >
              {name}
            </button>
          ))}
        </div>
      )}

      {mode === "years" && (
        <div className="grid grid-cols-3 gap-1.5">
          {Array.from({ length: 12 }, (_, i) => yearPageStart + i).map((y) => (
            <button key={y} type="button" onClick={() => jump(y, month)} className={pickerCell(y === year, y === today.getFullYear())}>
              {y}
            </button>
          ))}
        </div>
      )}

      {mode === "days" && (
        <div className="grid grid-cols-[2rem_repeat(7,minmax(0,1fr))] gap-y-1 text-center items-center">
          <span title={getTranslation(systemLanguage, "dashboard.picker.week_label")} className="type-overline text-gray-300 truncate">
            {tr(systemLanguage, "Wk", "Týž.", "Hét")}
          </span>
          {(DAY_NAMES[systemLanguage] ?? DAY_NAMES.en).map((d) => (
            <span key={d} className="type-overline text-gray-400">{d}</span>
          ))}

          {Array.from({ length: rows }).map((_, weekIdx) => (
            <React.Fragment key={weekIdx}>
              <span className="text-micro font-bold text-gray-400 py-1 bg-gray-50/50 rounded-lg">
                W{isoWeekNumber(new Date(year, month, weekIdx * 7 - paddingDays + 1))}
              </span>
              {Array.from({ length: 7 }).map((_, dayIdx) => {
                const dayNum = weekIdx * 7 + dayIdx - paddingDays + 1;
                if (dayNum < 1 || dayNum > daysInMonth) {
                  return <span key={dayIdx} className="h-7 w-7" />;
                }
                const dayDate = new Date(year, month, dayNum);
                const isStart = !!selectedStart && isSameDay(dayDate, selectedStart);
                const isEnd = !!selectedEnd && isSameDay(dayDate, selectedEnd);
                const inRange = !!selectedStart && !!selectedEnd && dayDate > selectedStart && dayDate < selectedEnd;
                const isToday = isSameDay(dayDate, today);

                let dayClass = "text-micro font-bold cursor-pointer hover:bg-purple-50 transition-colors h-7 w-7 rounded-full flex items-center justify-center relative ";
                if (isStart || isEnd) {
                  dayClass += "bg-purple-600 text-white shadow-md shadow-purple-600/25 scale-105";
                } else if (inRange) {
                  dayClass += "bg-purple-100/60 text-purple-800 rounded-none h-7 w-full";
                } else {
                  dayClass += "text-gray-700 hover:text-entity-text";
                }
                if (isToday && !isStart && !isEnd && !inRange) {
                  dayClass += " border-2 border-purple-600 bg-purple-50/50";
                }

                return (
                  <div key={dayIdx} className="flex justify-center items-center w-full">
                    <button type="button" onClick={() => onSelect(dayDate)} className={dayClass}>
                      {dayNum}
                      {isToday && <span className={`absolute bottom-0.5 h-1 w-1 rounded-full ${isStart || isEnd ? "bg-white" : "bg-purple-600"}`} />}
                    </button>
                  </div>
                );
              })}
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
};

/**
 * Two consecutive months side by side. Opens on the month the chosen range starts in (the current
 * month with no range yet); ‹ and › page both panes together, and either pane's month or year
 * jumps straight to another month.
 */
export const DualMonthCalendars: React.FC<{
  selectedStart: Date | null;
  selectedEnd: Date | null;
  onSelect: (date: Date) => void;
  systemLanguage: Language;
  className?: string;
  /**
   * The first pane's month, when the caller keeps it. A popup that its parent can rebuild (a toolbar
   * filter that moves between rows) would otherwise fall back to the current month each time.
   * Left out, the calendar keeps its own month; `onViewChange` reports every change either way.
   */
  view?: { year: number; month: number };
  onViewChange?: (view: { year: number; month: number }) => void;
}> = ({
  selectedStart,
  selectedEnd,
  onSelect,
  systemLanguage,
  className = "flex flex-col ws-sm:flex-row gap-6",
  view: givenView,
  onViewChange,
}) => {
  const [ownView, setOwnView] = useState(() => initialRangeView(selectedStart, selectedEnd));
  const view = givenView ?? ownView;
  const setView = (next: { year: number; month: number }) => {
    setOwnView(next);
    onViewChange?.(next);
  };
  const next = shiftMonth(view.year, view.month, 1);
  const go = (delta: number) => setView(shiftMonth(view.year, view.month, delta));

  return (
    <div className={`${className} items-start`}>
      <CalendarPane
        year={view.year}
        month={view.month}
        selectedStart={selectedStart}
        selectedEnd={selectedEnd}
        onSelect={onSelect}
        systemLanguage={systemLanguage}
        onPrev={() => go(-1)}
        onJump={(year, month) => setView({ year, month })}
      />
      <CalendarPane
        year={next.year}
        month={next.month}
        selectedStart={selectedStart}
        selectedEnd={selectedEnd}
        onSelect={onSelect}
        systemLanguage={systemLanguage}
        onNext={() => go(1)}
        onJump={(year, month) => setView(shiftMonth(year, month, -1))}
      />
    </div>
  );
};
