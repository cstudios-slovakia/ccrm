// Month pop-over of the reservation dialog (canvas ModalStates: "Kalendár · výber dňa podľa
// obsadenosti"): every day carries a dot — free, partly booked or full for the chosen room;
// past, closed and out-of-window days cannot be picked.
import React, { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Language } from "../../utils/translations";
import {
  addLocalDays,
  dayAvailability,
  isoWeekday,
  startOfLocalDay,
  type BookingInterval,
  type DayAvailability,
  type RoomBookingRules,
} from "../../utils/roomBooking";
import { fmtMonth, fmtWeekday, fmtDate } from "./roomsData";
import type { RoomsT } from "./roomVisuals";

const DOT: Record<DayAvailability, string> = {
  free: "bg-emerald-600",
  partial: "bg-amber-600",
  full: "bg-rose-600",
  closed: "bg-transparent",
};

export const MonthPicker: React.FC<{
  value: number;
  rules: RoomBookingRules;
  /** Bookings of the chosen room (any window; only days of the shown month are read). */
  roomBookings: BookingInterval[];
  now: number;
  lang: Language;
  t: RoomsT;
  onPick: (day: number) => void;
  /** The month changed: the owner may load that month's bookings. */
  onMonth?: (firstOfMonth: number) => void;
}> = ({ value, rules, roomBookings, now, lang, t, onPick, onMonth }) => {
  const [month, setMonth] = useState(() => {
    const d = new Date(value);
    return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  });
  const shift = (n: number) => {
    const d = new Date(month);
    const next = new Date(d.getFullYear(), d.getMonth() + n, 1).getTime();
    setMonth(next);
    onMonth?.(next);
  };

  const cells = useMemo(() => {
    const first = startOfLocalDay(month);
    const lead = isoWeekday(first) - 1;
    const d = new Date(month);
    const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    const out: Array<number | null> = Array.from({ length: lead }, () => null);
    for (let i = 0; i < days; i++) out.push(addLocalDays(first, i));
    while (out.length % 7) out.push(null);
    return out;
  }, [month]);

  const weekdays = useMemo(() => {
    const monday = addLocalDays(startOfLocalDay(now), 1 - isoWeekday(now));
    return Array.from({ length: 7 }, (_, i) => fmtWeekday(addLocalDays(monday, i), lang, "short"));
  }, [now, lang]);

  const label = (a: DayAvailability) =>
    a === "free"
      ? t("free", "voľno", "szabad")
      : a === "partial"
        ? t("partly booked", "čiastočne obsadené", "részben foglalt")
        : a === "full"
          ? t("full", "plno", "betelt")
          : t("not available", "nedá sa vybrať", "nem választható");

  const today = startOfLocalDay(now);
  const chosen = startOfLocalDay(value);

  return (
    <div className="flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-3 p-4" data-testid="rooms-month-picker">
      <div className="flex items-center gap-2">
        <span className="type-card-title flex-1 text-gray-900">{fmtMonth(month, lang)}</span>
        <button
          type="button"
          onClick={() => shift(-1)}
          aria-label={t("Previous month", "Predchádzajúci mesiac", "Előző hónap")}
          className="inline-flex size-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600 shadow-xs hover:border-gray-300"
        >
          <ChevronLeft className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => shift(1)}
          aria-label={t("Next month", "Nasledujúci mesiac", "Következő hónap")}
          className="inline-flex size-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600 shadow-xs hover:border-gray-300"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {weekdays.map((w) => (
          <span key={w} className="type-overline py-1 text-gray-500">
            {w}
          </span>
        ))}
        {cells.map((day, i) => {
          if (day === null) return <span key={`x${i}`} />;
          const a = dayAvailability(day, roomBookings, rules, now);
          const isChosen = day === chosen;
          const isToday = day === today;
          return (
            <button
              key={day}
              type="button"
              disabled={a === "closed"}
              onClick={() => onPick(day)}
              aria-label={`${fmtDate(day, lang)}, ${label(a)}`}
              aria-pressed={isChosen}
              className={`flex h-11 flex-col items-center justify-center gap-0.5 rounded-md border text-ui tabular-nums transition-colors disabled:cursor-not-allowed disabled:text-gray-300 ${
                isChosen
                  ? "border-entity-border bg-entity-subtle font-bold text-entity-text"
                  : isToday
                    ? "border-gray-300 font-semibold text-gray-900"
                    : "border-transparent text-gray-700 hover:bg-gray-100"
              }`}
            >
              {new Date(day).getDate()}
              <span className={`h-1 w-3.5 rounded-full ${DOT[a]}`} />
            </button>
          );
        })}
      </div>
      <div className="type-meta flex flex-wrap gap-3.5 font-normal text-gray-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1 w-3.5 rounded-full bg-emerald-600" />
          {t("Free", "Voľno", "Szabad")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1 w-3.5 rounded-full bg-amber-600" />
          {t("Partly booked", "Čiastočne obsadené", "Részben foglalt")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1 w-3.5 rounded-full bg-rose-600" />
          {t("Full", "Plno", "Betelt")}
        </span>
      </div>
    </div>
  );
};
