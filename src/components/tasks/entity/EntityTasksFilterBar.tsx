import React from "react";
import { Calendar, Clock, RotateCcw } from "lucide-react";
import type { TaskDateBasis, TaskDateFilter } from "../../../utils/projectTasks";
import type { Translate } from "../../../utils/taskLabels";
import { CustomSelect } from "../../ui/CustomSelect";

export interface EntityTasksFilterBarProps {
  t: Translate;
  dateFilter: TaskDateFilter;
  setDateFilter: (filter: TaskDateFilter) => void;
  dateBasis: TaskDateBasis;
  setDateBasis: (basis: TaskDateBasis) => void;
  customStart: string;
  customEnd: string;
  setCustomStart: (value: string) => void;
  setCustomEnd: (value: string) => void;
  /** The active interval as text ("1. dec 2026 – 7. dec 2026"), null when the filter is "All". */
  rangeLabel: string | null;
}

const SEGMENT =
  "flex flex-1 items-center justify-center gap-1 rounded-md px-2.5 text-ui font-semibold whitespace-nowrap transition-all cursor-pointer";

/**
 * The filter row under the Tasks header (Entity artboard): the overline "Filter tasks", the
 * Due date / Creation date segment, the interval dropdown, and the custom From / To inputs.
 */
export const EntityTasksFilterBar: React.FC<EntityTasksFilterBarProps> = ({
  t,
  dateFilter,
  setDateFilter,
  dateBasis,
  setDateBasis,
  customStart,
  customEnd,
  setCustomStart,
  setCustomEnd,
  rangeLabel,
}) => {
  const options = [
    { value: "all", label: t("All", "Všetky", "Mind") },
    { value: "last_week", label: t("Last week", "Minulý týždeň", "Múlt hét") },
    { value: "last_month", label: t("Last month", "Minulý mesiac", "Múlt hónap") },
    { value: "last_quarter", label: t("Last quarter", "Minulý štvrťrok", "Múlt negyedév") },
    { value: "last_year_to_date", label: t("Last year to date", "Minulý rok k dnešku", "Előző év (eddig)") },
    { value: "custom", label: t("Custom interval", "Vlastný interval", "Egyéni időszak") },
  ];

  return (
    <div className="flex flex-col gap-2 border-t border-gray-200 bg-gray-50 px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="type-overline text-gray-500">{t("Filter tasks", "Filtrovať úlohy", "Feladatok szűrése")}</span>

        <div
          role="radiogroup"
          aria-label={t("Filter by date type", "Filtrovať podľa typu dátumu", "Szűrés dátumtípus szerint")}
          className="flex h-8 gap-0.5 rounded-lg border border-gray-200 bg-gray-100 p-0.5"
        >
          {(
            [
              { id: "due", icon: Clock, label: t("Due date", "Termín", "Határidő") },
              { id: "created", icon: Calendar, label: t("Date created", "Dátum vytvorenia", "Létrehozás dátuma") },
            ] as const
          ).map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={dateBasis === id}
              onClick={() => setDateBasis(id)}
              className={`${SEGMENT} ${
                dateBasis === id
                  ? "bg-white text-entity-text shadow-2xs ring-1 ring-entity-border"
                  : "text-gray-600 hover:bg-white/60 hover:text-gray-900"
              }`}
            >
              <Icon className="size-3" aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <CustomSelect
          unstyled
          value={dateFilter}
          onChange={(value) => setDateFilter(value as TaskDateFilter)}
          options={options}
          className="h-8 min-w-32 justify-between gap-2 rounded-md border border-gray-200 bg-white px-3 text-left text-ui font-medium text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring"
        />

        {rangeLabel && (
          <span className="hidden rounded-md bg-gray-200/80 px-2 py-0.5 text-micro font-semibold text-gray-700 ws-sm:inline-block">
            {rangeLabel}
          </span>
        )}

        {dateFilter !== "all" && (
          <button
            type="button"
            onClick={() => {
              setDateFilter("all");
              setCustomStart("");
              setCustomEnd("");
            }}
            className="ml-auto flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-micro font-semibold text-gray-500 transition-colors hover:bg-gray-200/60 hover:text-gray-800"
          >
            <RotateCcw className="size-2.5" />
            {t("Reset filter", "Zrušiť filter", "Szűrő visszaállítása")}
          </button>
        )}
      </div>

      {dateFilter === "custom" && (
        <div className="flex flex-wrap items-center gap-3 border-t border-gray-200 pt-2 text-micro font-semibold animate-in fade-in duration-200">
          <label className="flex items-center gap-1.5">
            <span className="text-gray-500 uppercase">{t("From", "Od", "Tól")}:</span>
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="rounded-md border border-gray-200 bg-white px-2 py-1 text-gray-700 focus:border-entity-solid focus:outline-none"
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-gray-500 uppercase">{t("To", "Do", "Ig")}:</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="rounded-md border border-gray-200 bg-white px-2 py-1 text-gray-700 focus:border-entity-solid focus:outline-none"
            />
          </label>
          {(customStart || customEnd) && (
            <span className="text-micro font-medium text-gray-400">
              {t(
                "Showing tasks matching interval",
                "Zobrazujú sa úlohy zodpovedajúce intervalu",
                "Az időszaknak megfelelő feladatok megjelenítése",
              )}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
