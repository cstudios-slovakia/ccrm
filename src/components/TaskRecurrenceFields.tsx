import React, { useMemo, useState } from "react";
import { Calendar, AlertCircle } from "lucide-react";
import type {
  TaskRecurrence,
  TaskRecurrenceFrequency,
  TaskWeekendRule,
} from "../types";
import { CustomSelect } from "./ui/CustomSelect";
import {
  getNextDueDates,
  leadDaysApplies,
  getNextAfterCompletion,
} from "../utils/recurringTasks";
import { formatDateLocalized } from "../utils/localTime";
import { recurrenceUnitOptions, repeatEveryLabel } from "../utils/recurrenceLabels";
import type { Language } from "../utils/translations";
import { DeadlineTimePicker } from "./tasks/edit/DeadlineTimePicker";

export type Translate = (en: string, sk: string, hu: string) => string;

interface TaskRecurrenceFieldsProps {
  recurrence: TaskRecurrence;
  onChange: (next: TaskRecurrence) => void;
  t: Translate;
  /** Formats the preview dates the way the rest of the app shows dates. */
  language: Language;
  /**
   * The deadline's time of day, shown next to the frequency ("Čas termínu"). A series has no deadline
   * date of its own, only a time, so the task sidebar edits it here. Left out, the cell is not drawn.
   */
  deadlineTime?: string;
  onDeadlineTimeChange?: (time: string) => void;
  /** Draws the rule above the fields (the default, for hosts that have no heading of their own). */
  bordered?: boolean;
}

export const createDefaultRecurrence = (initialDate?: string): TaskRecurrence => {
  const today = new Date().toISOString().slice(0, 10);
  const start = initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : today;
  const startD = Number(start.slice(8, 10)) || 15;

  return {
    mode: "schedule",
    frequency: "monthly",
    interval: 1,
    config: {
      monthlyType: "day_of_month",
      dayOfMonth: startD,
    },
    weekendRule: "keep",
    leadDays: 3,
    startsOn: start,
    endsOn: null,
    paused: false,
  };
};

const defaultLeadDays = (freq: TaskRecurrenceFrequency): number =>
  freq === "daily" ? 0 : freq === "weekly" ? 1 : freq === "yearly" ? 14 : 3;

const LABEL = "type-label text-gray-600";
const SELECT_TRIGGER =
  "h-9 w-full justify-between gap-2 rounded-md border border-gray-200 bg-white px-3 text-left text-ui font-medium text-gray-800 shadow-2xs hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring";
const INPUT =
  "h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-ui font-medium tabular-nums text-gray-800 shadow-2xs outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring";
/** Equal-width cells that wrap, two to a row in the panel (the sidebar artboards' `flex: 1 1 190px`). */
const CELL = "flex min-w-0 grow basis-47 flex-col gap-1.5";
const CELL_FULL = "flex min-w-0 basis-full flex-col gap-1.5";

/** The segment control of the detail page's priority row, for a two-way choice. */
const Segment: React.FC<{
  label: string;
  value: string;
  onChange: (next: string) => void;
  options: Array<{ value: string; label: string }>;
}> = ({ label, value, onChange, options }) => (
  <div role="group" aria-label={label} className="flex h-9 gap-0.5 rounded-lg border border-gray-200 bg-gray-100 p-0.5">
    {options.map((o) => {
      const on = o.value === value;
      return (
        <button
          key={o.value}
          type="button"
          aria-pressed={on}
          onClick={() => onChange(o.value)}
          className={`flex min-w-0 flex-1 items-center justify-center truncate rounded-md px-1.5 text-ui font-semibold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring ${
            on ? "bg-white text-entity-text shadow-2xs ring-1 ring-entity-border" : "text-gray-600 hover:bg-white/60 hover:text-gray-900"
          }`}
        >
          {o.label}
        </button>
      );
    })}
  </div>
);

const WEEKDAYS = (t: Translate) => [
  { value: "1", label: t("Monday", "Pondelok", "Hétfő") },
  { value: "2", label: t("Tuesday", "Utorok", "Kedd") },
  { value: "3", label: t("Wednesday", "Streda", "Szerda") },
  { value: "4", label: t("Thursday", "Štvrtok", "Csütörtök") },
  { value: "5", label: t("Friday", "Piatok", "Péntek") },
  { value: "6", label: t("Saturday", "Sobota", "Szombat") },
  { value: "0", label: t("Sunday", "Nedeľa", "Vasárnap") },
];

/** "Úloha sa v zozname objaví 3 dni pred termínom." */
const leadDaysHint = (n: number, t: Translate): string =>
  n <= 0
    ? t("The task appears in the list on its deadline.", "Úloha sa v zozname objaví v deň termínu.", "A feladat a határidő napján jelenik meg a listában.")
    : t(
        `The task appears in the list ${n} ${n === 1 ? "day" : "days"} before the deadline.`,
        `Úloha sa v zozname objaví ${n} ${n === 1 ? "deň" : n < 5 ? "dni" : "dní"} pred termínom.`,
        `A feladat a határidő előtt ${n} nappal jelenik meg a listában.`,
      );

export const TaskRecurrenceFields: React.FC<TaskRecurrenceFieldsProps> = ({
  recurrence,
  onChange: onChangeRaw,
  t,
  language,
  deadlineTime,
  onDeadlineTimeChange,
  bordered = true,
}) => {
  // A series that repeats every single day has no use for lead days: the field is
  // hidden and the value is cleared so a stale one never lingers in the summary.
  const onChange = (next: TaskRecurrence) =>
    onChangeRaw(leadDaysApplies(next) ? next : { ...next, leadDays: 0 });
  const today = new Date().toISOString().slice(0, 10);
  const fmt = (iso: string) => formatDateLocalized(iso, language);

  // "Custom" (every N days / weeks / …) is a choice of its own, so Daily,
  // Weekly, Monthly and Yearly always mean exactly every day / week / ….
  // A series saved with an interval above 1 opens in Custom.
  const [customChosen, setCustomChosen] = useState(false);
  const isCustom = customChosen || (recurrence.interval || 1) > 1;

  const update = (patch: Partial<TaskRecurrence>) => {
    onChange({ ...recurrence, ...patch });
  };

  const updateConfig = (patch: Partial<NonNullable<TaskRecurrence["config"]>>) => {
    onChange({
      ...recurrence,
      config: { ...(recurrence.config || {}), ...patch },
    });
  };

  const handleFrequencyChange = (freq: TaskRecurrenceFrequency) => {
    onChange({
      ...recurrence,
      frequency: freq,
      leadDays: defaultLeadDays(freq),
    });
  };

  const handleCadenceChange = (value: string) => {
    if (value === "custom") {
      setCustomChosen(true);
      // A custom cadence of 1 would just be one of the presets.
      if ((recurrence.interval || 1) < 2) update({ interval: 2 });
      return;
    }
    setCustomChosen(false);
    const freq = value as TaskRecurrenceFrequency;
    onChange({
      ...recurrence,
      frequency: freq,
      interval: 1,
      leadDays: freq === recurrence.frequency ? recurrence.leadDays : defaultLeadDays(freq),
    });
  };

  // Live preview: the first task and the five after it
  const upcomingPreview = useMemo(() => {
    if (recurrence.mode === "after_completion") {
      const sample = getNextAfterCompletion(
        recurrence.frequency,
        recurrence.interval,
        today,
        recurrence.weekendRule,
        recurrence.leadDays,
        recurrence.endsOn
      );
      return { sampleAfter: sample, dates: [] };
    }
    const dates = getNextDueDates(recurrence, 6);
    return { sampleAfter: null, dates };
  }, [recurrence, today]);

  const isStartsOnPast = Boolean(
    recurrence.mode === "schedule" &&
    recurrence.startsOn &&
    recurrence.startsOn < today
  );
  const monthly = recurrence.mode === "schedule" && recurrence.frequency === "monthly";
  const nthWeekday = recurrence.config?.monthlyType === "nth_weekday";
  const showTime = typeof deadlineTime === "string" && Boolean(onDeadlineTimeChange);
  const [firstDue, ...nextDue] = upcomingPreview.dates;

  return (
    <div className={`flex flex-col gap-3.5 ${bordered ? "border-t border-gray-200 pt-3" : ""}`}>
      <div className="flex flex-wrap gap-x-3 gap-y-3.5">
        {/* 1. Mode selector */}
        <div className={CELL_FULL}>
          <span className={LABEL}>{t("Repeat Mode", "Režim opakovania", "Ismétlési mód")}</span>
          <Segment
            label={t("Repeat Mode", "Režim opakovania", "Ismétlési mód")}
            value={recurrence.mode}
            onChange={(mode) => update({ mode: mode as TaskRecurrence["mode"] })}
            options={[
              { value: "schedule", label: t("On a schedule", "Podľa kalendára", "Ütemezés szerint") },
              { value: "after_completion", label: t("After completion", "Po dokončení", "Befejezés után") },
            ]}
          />
        </div>

        {/* 2. Cadence: a preset, or Custom → every N days / weeks / months / years */}
        <div className={CELL}>
          <span className={LABEL}>{t("Frequency", "Periodicita", "Gyakoriság")}</span>
          <CustomSelect
            unstyled
            value={isCustom ? "custom" : recurrence.frequency}
            onChange={handleCadenceChange}
            options={[
              { value: "daily", label: t("Daily", "Denne", "Naponta") },
              { value: "weekly", label: t("Weekly", "Týždenne", "Hetente") },
              { value: "monthly", label: t("Monthly", "Mesačne", "Havonta") },
              { value: "yearly", label: t("Yearly", "Ročne", "Évente") },
              { value: "custom", label: t("Custom", "Vlastné", "Egyéni") },
            ]}
            className={SELECT_TRIGGER}
          />
        </div>

        {showTime && (
          <div className={CELL}>
            <span className={LABEL}>{t("Deadline Time", "Čas termínu", "Határidő időpontja")}</span>
            <DeadlineTimePicker value={deadlineTime ?? ""} onChange={(v) => onDeadlineTimeChange?.(v)} t={t} />
          </div>
        )}

        {isCustom && (
          <div className={CELL_FULL}>
            <span className={LABEL}>{repeatEveryLabel(recurrence.interval || 1, t)}</span>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="number"
                min="1"
                max="999"
                aria-label={t("Interval", "Interval", "Intervallum")}
                value={recurrence.interval || 1}
                onChange={(e) => update({ interval: Math.min(999, Math.max(1, parseInt(e.target.value) || 1)) })}
                className={INPUT}
              />
              <CustomSelect
                unstyled
                value={recurrence.frequency}
                onChange={(val) => handleFrequencyChange(val as TaskRecurrenceFrequency)}
                options={recurrenceUnitOptions(["daily", "weekly", "monthly", "yearly"], recurrence.interval || 1, t)}
                className={SELECT_TRIGGER}
              />
            </div>
          </div>
        )}

        {/* 3. Schedule-specific Day Settings */}
        {recurrence.mode === "schedule" && (
          <>
            {recurrence.frequency === "weekly" && (
              <div className={CELL_FULL}>
                <span className={LABEL}>{t("Day of the Week", "Deň v týždni", "A hét napja")}</span>
                <CustomSelect
                  unstyled
                  value={String(recurrence.config?.dayOfWeek ?? 1)}
                  onChange={(val) => updateConfig({ dayOfWeek: parseInt(val) })}
                  options={WEEKDAYS(t)}
                  className={SELECT_TRIGGER}
                />
              </div>
            )}

            {monthly && (
              <div className={CELL_FULL}>
                <span className={LABEL}>{t("Repeat day", "Deň opakovania", "Ismétlés napja")}</span>
                <Segment
                  label={t("Repeat day", "Deň opakovania", "Ismétlés napja")}
                  value={nthWeekday ? "nth_weekday" : "day_of_month"}
                  onChange={(monthlyType) => updateConfig({ monthlyType: monthlyType as "day_of_month" | "nth_weekday" })}
                  options={[
                    { value: "day_of_month", label: t("Specific Day of Month", "Konkrétny deň v mesiaci", "A hónap adott napja") },
                    { value: "nth_weekday", label: t("Relative Day (e.g. 1st Monday)", "Relatívny deň (napr. 1. pondelok)", "Relatív nap (pl. 1. hétfő)") },
                  ]}
                />
              </div>
            )}

            {monthly && nthWeekday && (
              <>
                <div className={CELL}>
                  <span className={LABEL}>{t("Week of Month", "Týždeň v mesiaci", "Hét a hónapban")}</span>
                  <CustomSelect
                    unstyled
                    value={String(recurrence.config?.weekOfMonth ?? 1)}
                    onChange={(val) => updateConfig({ weekOfMonth: parseInt(val) })}
                    options={[
                      { value: "1", label: t("1st (First)", "1. (Prvý)", "1. (Első)") },
                      { value: "2", label: t("2nd (Second)", "2. (Druhý)", "2. (Második)") },
                      { value: "3", label: t("3rd (Third)", "3. (Tretí)", "3. (Harmadik)") },
                      { value: "4", label: t("4th (Fourth)", "4. (Štvrtý)", "4. (Negyedik)") },
                      { value: "-1", label: t("Last", "Posledný", "Utolsó") },
                    ]}
                    className={SELECT_TRIGGER}
                  />
                </div>
                <div className={CELL}>
                  <span className={LABEL}>{t("Weekday", "Deň v týždni", "Hétköznap")}</span>
                  <CustomSelect
                    unstyled
                    value={String(recurrence.config?.dayOfWeek ?? 1)}
                    onChange={(val) => updateConfig({ dayOfWeek: parseInt(val) })}
                    options={WEEKDAYS(t)}
                    className={SELECT_TRIGGER}
                  />
                </div>
              </>
            )}

            {monthly && !nthWeekday && (
              <div className={CELL}>
                <span className={LABEL}>{t("Day of Month (1 - 31)", "Deň v mesiaci (1 - 31)", "Nap (1 - 31)")}</span>
                <input
                  type="number"
                  min="1"
                  max="31"
                  value={recurrence.config?.dayOfMonth ?? 15}
                  onChange={(e) => updateConfig({ dayOfMonth: parseInt(e.target.value) || 1 })}
                  className={INPUT}
                />
              </div>
            )}

            {recurrence.frequency === "yearly" && (
              <>
                <div className={CELL}>
                  <span className={LABEL}>{t("Month of Year", "Mesiac v roku", "Hónap")}</span>
                  <CustomSelect
                    unstyled
                    value={String(recurrence.config?.month ?? 1)}
                    onChange={(val) => updateConfig({ month: parseInt(val) })}
                    options={[
                      { value: "1", label: t("January", "Január", "Január") },
                      { value: "2", label: t("February", "Február", "Február") },
                      { value: "3", label: t("March", "Marec", "Március") },
                      { value: "4", label: t("April", "Apríl", "Április") },
                      { value: "5", label: t("May", "Máj", "Május") },
                      { value: "6", label: t("June", "Jún", "Június") },
                      { value: "7", label: t("July", "Júl", "Július") },
                      { value: "8", label: t("August", "August", "Augusztus") },
                      { value: "9", label: t("September", "September", "Szeptember") },
                      { value: "10", label: t("October", "Október", "Október") },
                      { value: "11", label: t("November", "November", "November") },
                      { value: "12", label: t("December", "December", "December") },
                    ]}
                    className={SELECT_TRIGGER}
                  />
                </div>
                <div className={CELL}>
                  <span className={LABEL}>{t("Day of Month (1 - 31)", "Deň v mesiaci (1 - 31)", "Nap (1 - 31)")}</span>
                  <input
                    type="number"
                    min="1"
                    max="31"
                    value={recurrence.config?.dayOfMonth ?? 1}
                    onChange={(e) => updateConfig({ dayOfMonth: parseInt(e.target.value) || 1 })}
                    className={INPUT}
                  />
                </div>
              </>
            )}
          </>
        )}

        {/* 4. Weekend rule */}
        <div className={CELL}>
          <span className={LABEL}>{t("Weekend Rule", "Pravidlo pre víkend", "Hétvégi szabály")}</span>
          <CustomSelect
            unstyled
            value={recurrence.weekendRule}
            onChange={(val) => update({ weekendRule: val as TaskWeekendRule })}
            options={
              recurrence.frequency === "daily"
                ? [
                    { value: "keep", label: t("Include weekends", "Vrátane víkendov", "Hétvégékkel együtt") },
                    { value: "before", label: t("Weekdays only", "Iba pracovné dni", "Csak munkanapokon") },
                  ]
                : [
                    { value: "keep", label: t("Keep as is", "Ponechať bez zmeny", "Változatlanul hagyni") },
                    { value: "before", label: t("Move to Friday before", "Presunúť na piatok pred", "Áthelyezés előző péntekre") },
                    { value: "after", label: t("Move to Monday after", "Presunúť na pondelok po", "Áthelyezés következő hétfőre") },
                  ]
            }
            className={SELECT_TRIGGER}
          />
        </div>

        {/* 5. Starts On & Ends On */}
        <div className={CELL}>
          <label htmlFor="recurrence-starts-on" className={LABEL}>{t("Starts on", "Začína dňa", "Kezdés dátuma")}</label>
          <input
            id="recurrence-starts-on"
            type="date"
            value={recurrence.startsOn || today}
            onChange={(e) => update({ startsOn: e.target.value || today })}
            className={INPUT}
          />
        </div>

        <div className={CELL}>
          <span className="flex items-center justify-between gap-2">
            <label htmlFor="recurrence-ends-on" className={LABEL}>{t("Ends on (optional)", "Končí dňa (voliteľné)", "Befejezés dátuma (opcionális)")}</label>
            {recurrence.endsOn && (
              <button
                type="button"
                onClick={() => update({ endsOn: null })}
                className="type-meta font-semibold text-entity-text hover:underline cursor-pointer"
              >
                {t("Clear", "Zrušiť", "Törlés")}
              </button>
            )}
          </span>
          <input
            id="recurrence-ends-on"
            type="date"
            value={recurrence.endsOn || ""}
            onChange={(e) => update({ endsOn: e.target.value ? e.target.value : null })}
            className={INPUT}
          />
        </div>

        {/* Lead days */}
        {leadDaysApplies(recurrence) && (
          <div className={CELL_FULL}>
            <label htmlFor="recurrence-lead-days" className={LABEL}>
              {t("Show N days before due", "Zobraziť N dní vopred", "Megjelenítés N nappal előbb")}
            </label>
            <div className="flex items-center gap-2.5">
              <input
                id="recurrence-lead-days"
                type="number"
                min="0"
                max="365"
                value={recurrence.leadDays ?? 0}
                onChange={(e) => update({ leadDays: Math.max(0, Math.min(365, parseInt(e.target.value) || 0)) })}
                className={`${INPUT} w-24 shrink-0`}
              />
              <span className="type-meta text-gray-500">{leadDaysHint(recurrence.leadDays ?? 0, t)}</span>
            </div>
          </div>
        )}
      </div>

      {/* Rule 8: Overdue warning if startsOn is in the past */}
      {isStartsOnPast && (
        <div className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-3.5 py-3 text-caption font-medium text-amber-900">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <span>
            {t(
              "The start date is in the past. The first task will already be created as overdue.",
              "Dátum začiatku je v minulosti. Prvá úloha bude vytvorená už po termíne.",
              "A kezdési dátum a múltban van. Az első feladat már lejártként fog létrejönni."
            )}
          </span>
        </div>
      )}

      {/* 6. Live preview */}
      <div className="flex flex-col gap-2.5 rounded-md border border-gray-200 bg-gray-50 px-3.5 py-3" data-testid="task-recurrence-preview">
        <div className="type-overline flex items-center gap-1.5 text-gray-500">
          <Calendar className="size-3" aria-hidden="true" />
          <span>{t("Schedule Preview", "Náhľad plánu", "Ütemezés előnézete")}</span>
        </div>

        {recurrence.mode === "after_completion" ? (
          <p className="m-0 text-ui text-gray-600">
            {t(
              "Each task appears after the previous occurrence is closed.",
              "Každá nová úloha sa vytvorí až po uzavretí predchádzajúcej.",
              "Minden új feladat az előző lezárása után jön létre."
            )}
          </p>
        ) : firstDue ? (
          <>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-ui text-gray-600">
              <span>
                {t("First task", "Prvá úloha", "Első feladat")}: {t("due", "termín", "határidő")}{" "}
                <b className="font-bold tabular-nums text-gray-900">{fmt(firstDue.deadline)}</b>
              </span>
              {recurrence.leadDays > 0 && (
                <span>
                  {t("appears", "zobrazí sa", "megjelenik")}{" "}
                  <b className="font-bold tabular-nums text-gray-900">{fmt(firstDue.startDate)}</b>
                </span>
              )}
            </div>
            {nextDue.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <span className="type-label text-gray-500">{t("Next 5 due dates", "Ďalších 5 termínov", "Következő 5 határidő")}</span>
                <div className="flex flex-wrap gap-1.5">
                  {nextDue.map((d, i) => (
                    <span
                      key={i}
                      className="inline-flex h-5.5 items-center rounded-md border border-gray-200 bg-gray-100 px-2 type-meta font-semibold tabular-nums text-gray-600"
                    >
                      {fmt(d.deadline)}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <p className="m-0 text-ui text-gray-500">
            {t("No upcoming occurrences within schedule limits.", "Žiadne nadchádzajúce výskyty v rámci limitov plánu.", "Nincsenek közelgő előfordulások az ütemezés határain belül.")}
          </p>
        )}
      </div>
    </div>
  );
};
