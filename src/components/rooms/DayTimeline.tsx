// One room's day as rows of time steps (canvas ReservationModal: the timeline on the right).
// Busy steps are grey and disabled, the chosen range is filled with the accent, a free step
// sets the start when clicked.
import React from "react";
import { atLocalMinute, intervalsOverlap, type RoomBookingRules } from "../../utils/roomBooking";
import type { RoomReservation } from "./types";
import { fmtRange, fmtTime, ms } from "./roomsData";
import type { RoomsT } from "./roomVisuals";

export const DayTimeline: React.FC<{
  day: number;
  rules: RoomBookingRules;
  busy: RoomReservation[];
  start: number;
  end: number;
  title: string;
  now: number;
  /** The reservation being edited; it does not count as busy. */
  ignoreId?: string | null;
  label: string;
  t: RoomsT;
  onPick: (start: number) => void;
}> = ({ day, rules, busy, start, end, title, now, ignoreId, label, t, onPick }) => {
  const step = rules.stepMinutes;
  const rows: number[] = [];
  for (let m = rules.openMinute; m < rules.closeMinute; m += step) rows.push(atLocalMinute(day, m));
  const others = busy.filter((b) => b.id !== ignoreId);
  const stepMs = step * 60000;

  return (
    <div className="overflow-hidden rounded-lg border border-gray-200">
      <div className="flex flex-wrap items-center gap-3 border-b border-gray-200 bg-gray-50 px-3 py-2">
        <span className="type-overline min-w-0 flex-1 truncate text-gray-500">{label}</span>
        <span className="type-meta inline-flex items-center gap-1.5 font-normal text-gray-500">
          <span className="size-2.5 rounded-sm bg-gray-200" />
          {t("Booked", "Obsadené", "Foglalt")}
        </span>
        <span className="type-meta inline-flex items-center gap-1.5 font-normal text-gray-500">
          <span className="size-2.5 rounded-sm bg-entity-solid" />
          {t("Your choice", "Váš výber", "Az Ön választása")}
        </span>
      </div>
      <div role="listbox" aria-label={label} className="max-h-[50vh] overflow-y-auto">
        {rows.map((rowStart) => {
          const slot = { start: rowStart, end: rowStart + stepMs };
          const hit = others.find((b) => intervalsOverlap({ start: ms(b.start), end: ms(b.end) }, slot));
          const selected = rowStart >= start && rowStart < end;
          const past = slot.end <= now;
          const onHour = new Date(rowStart).getMinutes() === 0;
          const firstOfHit = hit && (ms(hit.start) >= rowStart || rowStart === rows[0]);
          let bg = "bg-white";
          let fg = "text-gray-900";
          if (hit) {
            bg = selected ? "bg-rose-200" : "bg-gray-200";
            fg = "text-gray-600";
          } else if (selected) {
            bg = "bg-entity-solid";
            fg = "text-white font-semibold";
          } else if (past) {
            fg = "text-gray-400";
          }
          const text = hit
            ? firstOfHit
              ? `${hit.title} · ${hit.userName}`
              : ""
            : selected && rowStart === start
              ? `${title.trim() || t("New booking", "Nová rezervácia", "Új foglalás")} · ${fmtRange(start, end)}`
              : "";
          return (
            <button
              key={rowStart}
              type="button"
              role="option"
              aria-selected={selected}
              disabled={!!hit || past}
              aria-label={`${fmtTime(rowStart)} ${hit ? t("booked", "obsadené", "foglalt") : past ? t("past", "uplynulo", "elmúlt") : t("free", "voľné", "szabad")}`}
              onClick={() => onPick(rowStart)}
              className={`flex h-5 w-full items-center gap-2 border-t border-gray-100 pr-2 text-left text-caption first:border-t-0 disabled:cursor-not-allowed ${bg} ${fg} ${
                !hit && !selected && !past ? "hover:bg-entity-subtle" : ""
              }`}
            >
              <span className="flex w-13 shrink-0 items-center justify-end self-stretch bg-white pr-2 text-micro font-normal tabular-nums text-gray-500">
                {onHour ? fmtTime(rowStart) : ""}
              </span>
              <span className="truncate">{text}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
