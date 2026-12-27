import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Surface } from "../layout";
import { useTimeTracking, useTimeTrackingClock } from "../../hooks/useTimeTracking";
import { useTimeEntries } from "../../hooks/useTimeEntries";
import { addDays, holidayName } from "../../utils/holidays.ts";
import { matchOpenTasks } from "../../utils/timeLinks.ts";
import {
  dayDot,
  formatDuration,
  groupByDay,
  parseDurationInput,
  todayIso,
  totalSeconds,
  type TimeEntry,
} from "../../utils/timeTracking.ts";
import { totalWorkedSeconds } from "../../utils/timeWorked.ts";
import { WorkedTotal } from "./WorkedLine";
import { TimeApiError, createEntry, timeErrorMessage } from "../../utils/timeTrackingApi.ts";
import { teamRoleBadge, visibleEntryCost, withoutHiddenCost } from "../../utils/timeTeam.ts";
import type { Task } from "../../types";
import { clusterEntries, segmentByCluster } from "../../utils/timeClusters.ts";
import { ClusterGroup } from "./ClusterChip";
import { ClockDigits } from "./ClockDigits";
import { DayEntryActions } from "./DayEntryActions";
import { EntryRow } from "./EntryRow";
import { ProjectPicker } from "./ProjectPicker";
import { RoleBadge } from "./RoleBadge";
import { UnsortedInbox } from "./UnsortedInbox";
import { scopeParam } from "./TimeListView";
import { useEntriesFocus, useViewingAsOptional, viewingFromScope } from "./ViewingAsContext";
import { useMoneyPresent } from "./MoneyShield";
import { initials, useMoney, useTimeLookups, type TimeDeps } from "./shared";
import { recoverTaskRequired } from "./timeCreateBridge";
import { useOutsideDismiss } from "../../hooks/useOutsideDismiss";

interface Props {
  deps: TimeDeps;
  scope: string;
  recentProjectIds: string[];
  secondsByProject?: Record<string, number>;
  onOpen: (entry: TimeEntry) => void;
}

const STRIP_DAYS = 14;

/** The Day tab: a 14-day strip, the day's header, an inline "Add row" for hours-only time, and the saved logs. */
export function TimeDayView({ deps, scope, recentProjectIds, secondsByProject, onOpen }: Props) {
  const tt = useTimeTracking();
  const { t, settings } = tt;
  const { nowMs } = useTimeTrackingClock();
  const money = useMoney(deps);
  const lookups = useTimeLookups(deps);
  const today = todayIso();
  const [selected, setSelected] = useState(today);
  const [stripEnd, setStripEnd] = useState(today);
  const stripStart = addDays(stripEnd, -(STRIP_DAYS - 1));
  const strip = useMemo(() => Array.from({ length: STRIP_DAYS }, (_, i) => addDays(stripStart, i)), [stripStart]);
  /* PHASE4-VIEWING-AS */
  const providedView = useViewingAsOptional();
  const entriesFocus = useEntriesFocus();
  const viewing = providedView ?? viewingFromScope(scope);
  const viewScope = entriesFocus
    ? entriesFocus.userId
    : viewing.mode === "team"
      ? "all"
      : viewing.mode === "user" && viewing.userId
        ? viewing.userId
        : "me";
  const wholeTeam = viewScope === "all";
  /* END-PHASE4-VIEWING-AS */
  const { entries } = useTimeEntries({ from: stripStart, to: stripEnd, userId: scopeParam(viewScope) });
  useMoneyPresent(entries.some((e) => typeof e.cost === "number"));
  const byDay = useMemo(() => groupByDay(entries), [entries]);
  const calendar = tt.calendarFor(tt.workCountry);
  useEffect(() => {
    tt.ensureHolidayYears(tt.workCountry, [...new Set(strip.map((d) => Number(d.slice(0, 4))))]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stripStart, tt.workCountry, tt.enabled]);

  const locale = deps.language === "sk" ? "sk-SK" : deps.language === "hu" ? "hu-HU" : "en-GB";
  const people = new Set(entries.map((e) => e.userId)).size || 1;
  const perDayTarget = (iso: string) => (calendar.isWorkingDay(iso) ? settings.hoursPerDay * 3600 * (wholeTeam ? people : 1) : 0);

  const dayEntries = byDay.get(selected) ?? [];
  const holiday = calendar.holiday(selected);
  const myTotal = totalWorkedSeconds(dayEntries.filter((e) => e.userId === tt.userId), nowMs);
  const teamTotal = totalWorkedSeconds(dayEntries, nowMs);

  const groups = useMemo(() => {
    const m = new Map<string, TimeEntry[]>();
    for (const e of dayEntries) m.set(e.userId, [...(m.get(e.userId) ?? []), e]);
    return [...m.entries()];
  }, [dayEntries]);

  // ----- Add row -----
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    const openAdd = () => setAdding(true);
    window.addEventListener("ccrm-time-add-row", openAdd);
    return () => window.removeEventListener("ccrm-time-add-row", openAdd);
  }, []);
  const [rowProject, setRowProject] = useState<string | null>(null);
  const [rowTask, setRowTask] = useState<Task | null>(null);
  const [rowTaskQuery, setRowTaskQuery] = useState("");
  const [rowNotes, setRowNotes] = useState("");
  const [rowHours, setRowHours] = useState("");
  const [rowBillable, setRowBillable] = useState(settings.billableByDefault);
  const [busy, setBusy] = useState(false);
  const suggestions = useMemo(() => (rowTask ? [] : matchOpenTasks(deps.tasks, rowTaskQuery, deps.isTaskDone)), [deps.tasks, deps.isTaskDone, rowTaskQuery, rowTask]);
  const rowTaskRef = useRef<HTMLDivElement>(null);
  useOutsideDismiss(suggestions.length > 0, rowTaskRef, () => setRowTaskQuery(""));

  const saveRow = async (): Promise<boolean> => {
    const sec = parseDurationInput(rowHours);
    if (!rowProject && !rowTask && deps.canPickProject) {
      tt.notify(t("Pick a project for this row.", "Vyberte projekt pre tento riadok.", "Válasszon projektet ehhez a sorhoz."), "warning");
      return false;
    }
    if (!sec) {
      tt.notify(t("Enter the hours, for example 1.5, 1:30 or 90m.", "Zadajte hodiny, napríklad 1.5, 1:30 alebo 90m.", "Adja meg az órákat, például 1.5, 1:30 vagy 90m."), "warning");
      return false;
    }
    setBusy(true);
    try {
      await createEntry({
        projectId: rowProject ?? undefined,
        taskId: rowTask?.id ?? null,
        description: rowTask ? null : rowNotes.trim() || null,
        entryDate: selected,
        durationSec: sec,
        billable: rowBillable,
        source: "day",
        originType: rowTask ? "task" : undefined,
        originId: rowTask?.id,
      });
      tt.bump();
      // Enter saves and opens the next empty row, keeping the project.
      setRowTask(null);
      setRowTaskQuery("");
      setRowNotes("");
      setRowHours("");
      return true;
    } catch (e) {
      // "Require a task": the add row has no ticket picker; the drawer opens with the row's project, notes and hours.
      const handled = recoverTaskRequired(e, {
        projectId: rowProject, description: rowNotes.trim() || null, entryDate: selected, durationSec: sec, billable: rowBillable,
      }, tt.notify, t);
      if (!handled) tt.notify(timeErrorMessage(e instanceof TimeApiError ? e.code : "save_failed", t), "error");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const chooseTask = (task: Task) => {
    setRowTask(task);
    setRowTaskQuery("");
    const resolved = lookups.resolveTaskProject(task);
    if (resolved.projectId) setRowProject(resolved.projectId);
  };

  return (
    <div className="grid gap-4" data-testid="time-day">
      {/* Day strip */}
      <Surface padding="none" className="flex w-full min-w-0 items-stretch gap-1 overflow-x-auto p-2" >
        <button type="button" onClick={() => setStripEnd(addDays(stripEnd, -STRIP_DAYS))} aria-label={t("Earlier", "Skôr", "Korábbi")} className="inline-flex w-8 shrink-0 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 cursor-pointer">
          <ChevronLeft className="size-4" />
        </button>
        {strip.map((d) => {
          const list = byDay.get(d) ?? [];
          const sec = totalWorkedSeconds(list, nowMs);
          const off = calendar.isOffDay(d);
          const dot = dayDot(sec, perDayTarget(d));
          const h = calendar.holiday(d);
          const dt = new Date(`${d}T12:00:00`);
          return (
            <button
              key={d}
              type="button"
              onClick={() => setSelected(d)}
              data-testid="day-chip"
              data-date={d}
              data-off={off ? "1" : "0"}
              data-holiday={h ? "1" : "0"}
              title={h ? holidayName(h, tt.workCountry, deps.language) : undefined}
              className={`flex w-16 shrink-0 flex-col items-center gap-0.5 rounded-md px-1 py-2 transition-all cursor-pointer ${
                d === selected ? "bg-entity-solid text-white shadow" : off ? "text-gray-400 hover:bg-gray-100" : "text-gray-700 hover:bg-gray-100"
              } ${d === today && d !== selected ? "ring-2 ring-entity-ring" : ""}`}
            >
              <span className="text-micro font-semibold uppercase">{dt.toLocaleDateString(locale, { weekday: "short" })}</span>
              <span className="text-ui font-bold tabular-nums">{dt.getDate()}</span>
              <span className={`size-2 rounded-full ${d === selected ? "bg-white" : dot === "met" ? "bg-emerald-500" : dot === "short" ? "bg-amber-500" : "bg-gray-300"}`} data-dot={dot} />
              <span className="type-meta tabular-nums">{sec > 0 ? formatDuration(sec) : "–"}</span>
            </button>
          );
        })}
        <button type="button" onClick={() => setStripEnd(addDays(stripEnd, STRIP_DAYS))} aria-label={t("Later", "Neskôr", "Későbbi")} className="inline-flex w-8 shrink-0 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 cursor-pointer">
          <ChevronRight className="size-4" />
        </button>
      </Surface>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 type-meta text-gray-500" data-testid="day-strip-legend">
        <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-emerald-500" />{t("full day", "plný deň", "teljes nap")}</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-amber-500" />{t("under target", "pod cieľom", "cél alatt")}</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-gray-300" />{t("nothing logged", "nič nezaznamenané", "nincs rögzítve")}</span>
      </p>

      {/* Day header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md bg-entity-subtle text-entity-text" aria-hidden data-testid="day-heading-tile">
            <CalendarDays className="size-5" />
          </span>
          <div>
          <h3 className="type-panel-title capitalize text-gray-900" data-testid="day-heading">
            {new Date(`${selected}T12:00:00`).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          </h3>
          <p className="type-meta text-gray-500">
            {wholeTeam && <>{t("Team logged", "Tím zaznamenal", "A csapat rögzített")} <ClockDigits value={formatDuration(teamTotal, true)} className="font-bold" /> · </>}
            {t("you", "vy", "Ön")} <ClockDigits value={formatDuration(myTotal, true)} className="font-bold" data-testid="day-mine" /> {t("of", "z", "ennyiből:")} {formatDuration(perDayTarget(selected) / (wholeTeam ? people : 1))}
            {holiday && <span className="ml-2 rounded-full bg-gray-200 px-2 py-0.5 text-micro font-semibold text-gray-600" data-testid="holiday-chip">{t("State holiday", "Štátny sviatok", "Állami ünnep")} · {holidayName(holiday, tt.workCountry, deps.language)}</span>}
          </p>
          </div>
        </div>
        <button type="button" onClick={() => setAdding(true)} data-testid="day-add-row" className="inline-flex h-10 items-center gap-1.5 rounded-md bg-entity-solid px-4 text-ui font-semibold text-white transition-all active:scale-95 cursor-pointer">
          <Plus className="size-4" />
          {t("Add row", "Pridať riadok", "Sor hozzáadása")}
        </button>
      </div>

      {adding && (
        <Surface tone="inset" className="grid gap-2" >
          <div className="flex flex-col items-stretch gap-2 ws-sm:flex-row ws-sm:flex-wrap ws-sm:items-start" data-testid="day-add-form">
            <ProjectPicker
              projects={deps.projects}
              leads={deps.leads}
              projectTypes={deps.projectTypes}
              value={rowProject}
              onChange={setRowProject}
              t={t}
              recentIds={recentProjectIds}
              secondsByProject={secondsByProject}
              onCreateProject={deps.onCreateProject}
              disabled={!deps.canPickProject}
            />
            <div ref={rowTaskRef} className="relative min-w-40 flex-1">
              {rowTask ? (
                <div className="flex h-9 items-center justify-between gap-2 rounded-md bg-entity-subtle px-3 text-ui font-semibold text-entity-text">
                  <span className="truncate">{rowTask.title}</span>
                  <button type="button" onClick={() => setRowTask(null)} className="text-entity-text cursor-pointer" aria-label={t("Unlink task", "Odpojiť úlohu", "Feladat leválasztása")}>×</button>
                </div>
              ) : (
                <>
                  <input
                    value={rowNotes}
                    onChange={(e) => { setRowNotes(e.target.value); setRowTaskQuery(e.target.value); }}
                    onKeyDown={(e) => { if (e.key === "Enter") void saveRow(); }}
                    placeholder={t("What did you do?", "Čo ste robili?", "Mit csinált?")}
                    data-testid="day-row-notes"
                    className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-ui outline-none focus:border-entity"
                  />
                  {suggestions.length > 0 && (
                    <div className="absolute left-0 right-0 z-10 mt-1 overflow-hidden rounded-md border border-gray-200 bg-white shadow-xl">
                      {suggestions.map((s) => (
                        <button key={s.id} type="button" onClick={() => chooseTask(s)} data-testid="day-row-task-option" className="block w-full truncate px-3 py-2 text-left text-ui font-semibold hover:bg-gray-50 cursor-pointer">{s.title}</button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
            <input
              value={rowHours}
              onChange={(e) => setRowHours(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void saveRow(); }}
              placeholder="1:30"
              data-testid="day-row-hours"
              className="h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-center text-ui tabular-nums outline-none focus:border-entity ws-sm:w-24"
            />
            <label className="flex h-9 cursor-pointer items-center gap-1.5 text-ui text-gray-600">
              <input type="checkbox" checked={rowBillable} onChange={(e) => setRowBillable(e.target.checked)} className="size-4 accent-emerald-600" />
              {t("Billable", "Fakturovateľné", "Számlázható")}
            </label>
            <button type="button" onClick={() => void saveRow()} disabled={busy} data-testid="day-row-save" className="h-9 rounded-md bg-entity-solid px-4 text-ui font-semibold text-white disabled:opacity-60 cursor-pointer">{t("Save", "Uložiť", "Mentés")}</button>
            <button type="button" onClick={() => setAdding(false)} className="h-9 rounded-md px-3 text-ui font-semibold text-gray-500 hover:bg-gray-100 cursor-pointer">{t("Close", "Zavrieť", "Bezárás")}</button>
          </div>
          <p className="type-meta text-gray-500" data-testid="day-add-hint">
            {t("Hours only — no start or end time needed. Type 1.5, 1:30 or 90m. Type in the notes to find an open task. Add a time range from the drawer if you want it on the calendar grid.", "Len hodiny — začiatok ani koniec netreba. Napíšte 1.5, 1:30 alebo 90m. Písaním do poznámok nájdete otvorenú úlohu. Časový rozsah doplníte v paneli, ak ho chcete v kalendári.", "Csak órák — kezdés és befejezés nem kell. Írja be: 1.5, 1:30 vagy 90m. A jegyzetmezőbe írva nyitott feladatot kereshet. Időtartományt a panelben adhat hozzá, ha a naptárban is látni szeretné.")}
          </p>
        </Surface>
      )}

      {/* Saved logs, grouped by person */}
      {groups.length === 0 ? (
        <Surface><p className="text-body text-gray-500" data-testid="day-empty">{t("Nothing logged on this day yet.", "V tento deň zatiaľ nič nie je zaznamenané.", "Ezen a napon még nincs rögzített idő.")}</p></Surface>
      ) : (
        groups.map(([userId, list]) => {
          const u = lookups.userById.get(userId);
          const seeCost = userId === (tt.userId || "") || tt.viewer.canCosts;
          const rateEntry = seeCost ? list.find((e) => "costRate" in e) : undefined;
          const costNumbers = list.map((e) => visibleEntryCost(e, tt.userId || "", tt.viewer.canCosts));
          const cost = costNumbers.some((n) => n != null) ? costNumbers.reduce((sum: number, n) => sum + (n ?? 0), 0) : null;
          const employee = deps.employees.find((e) => e.userId === userId);
          return (
            <Surface key={userId} padding="none" className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-3 border-b border-gray-100 px-4 py-3" data-testid="day-user-header">
                <span className="inline-flex size-8 items-center justify-center rounded-full text-micro font-bold text-white" style={{ backgroundColor: u?.color || "#64748b" }}>{initials(u?.name || "?")}</span>
                <span className="type-card-title text-gray-900">{u?.name ?? t("Unknown user", "Neznámy používateľ", "Ismeretlen felhasználó")}</span>
                {/* PHASE4-VIEWING-AS */}
                {wholeTeam && <RoleBadge badge={teamRoleBadge(u?.role, employee?.kind)} t={t} />}
                {/* END-PHASE4-VIEWING-AS */}
                {seeCost && rateEntry && (
                  rateEntry.costRate ? (
                    <span className="type-meta tabular-nums text-gray-500">{money(rateEntry.costRate)} / h</span>
                  ) : (
                    <span className="type-meta text-amber-700" data-testid="no-rate">{t("no rate — no employee linked", "bez sadzby — nie je pripojený zamestnanec", "nincs díj — nincs munkatárs hozzárendelve")}</span>
                  )
                )}
                <span className="ml-auto flex items-center gap-4">
                  {cost !== null && <span className="tabular-nums text-gray-600">{money(cost)}</span>}
                  <WorkedTotal projectSec={totalSeconds(list, nowMs)} workedSec={totalWorkedSeconds(list, nowMs)} className="font-semibold text-gray-900" />
                </span>
              </div>
              <div role="table" className="divide-y divide-gray-100">
                {segmentByCluster(list, clusterEntries(list, nowMs), (e) => [e.id]).map((seg, si) => {
                  const rows = seg.items.map((e) => (
                    <EntryRow key={e.id} entry={withoutHiddenCost(e, tt.userId || "", tt.viewer.canCosts)} deps={deps} onOpen={onOpen} actions={<DayEntryActions entry={e} deps={deps} onOpen={onOpen} />} />
                  ));
                  return seg.cluster ? <ClusterGroup key={`c${si}`} cluster={seg.cluster}>{rows}</ClusterGroup> : <Fragment key={`s${si}`}>{rows}</Fragment>;
                })}
              </div>
            </Surface>
          );
        })
      )}
      {/* PHASE5-UNSORTED */}
      {viewScope === "me" && <UnsortedInbox deps={deps} />}
      {/* END-PHASE5-UNSORTED */}
    </div>
  );
}
