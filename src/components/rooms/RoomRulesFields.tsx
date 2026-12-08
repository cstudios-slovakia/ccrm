// Booking rules of one room (room editor drawer): bookable hours, time step, how far ahead, weekends.
// They used to be one card for all rooms in Settings; a room without its own rules still follows the
// company rules on the server (ccrm_rooms_effective_rules), and the editor starts from those.
import React, { useMemo } from "react";
import { Switch } from "../ui/Switch";
import { CustomSelect } from "../ui/CustomSelect";
import type { RoomBookingRules } from "../../utils/roomBooking";
import type { RoomsT } from "./roomVisuals";

const LOOK_AHEAD = [7, 14, 30, 60, 90, 180, 365];
const clock = (minute: number) => `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, "0")}`;

export const RoomRulesFields: React.FC<{
  rules: RoomBookingRules;
  t: RoomsT;
  onChange: (rules: RoomBookingRules) => void;
}> = ({ rules, t, onChange }) => {
  const hourOptions = useMemo(
    () => Array.from({ length: 49 }, (_, i) => i * 30).map((m) => ({ value: String(m), label: clock(m) })),
    [],
  );
  const set = (patch: Partial<RoomBookingRules>) => {
    const next = { ...rules, ...patch };
    if (next.closeMinute <= next.openMinute) return;
    onChange(next);
  };
  const aheadChoices = LOOK_AHEAD.includes(rules.maxDaysAhead) ? LOOK_AHEAD : [...LOOK_AHEAD, rules.maxDaysAhead].sort((a, b) => a - b);

  return (
    <div className="flex flex-col gap-3">
      <span className="type-label text-gray-700">{t("Booking rules", "Pravidlá rezervácií", "Foglalási szabályok")}</span>
      <div className="flex flex-col gap-1.5">
        <span className="type-meta font-normal text-gray-500">{t("Bookable between", "Rezervovať možno v čase", "Foglalható időszak")}</span>
        <span className="flex items-center gap-2">
          <CustomSelect
            value={String(rules.openMinute)}
            options={hourOptions.filter((o) => Number(o.value) < rules.closeMinute)}
            onChange={(v) => set({ openMinute: Number(v) })}
            className="flex-1"
          />
          –
          <CustomSelect
            value={String(rules.closeMinute)}
            options={hourOptions.filter((o) => Number(o.value) > rules.openMinute)}
            onChange={(v) => set({ closeMinute: Number(v) })}
            className="flex-1"
          />
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <span className="type-meta font-normal text-gray-500">{t("Time step", "Krok času", "Időlépték")}</span>
          <CustomSelect
            value={String(rules.stepMinutes)}
            options={[15, 30, 60].map((m) => ({ value: String(m), label: `${m} ${t("minutes", "minút", "perc")}` }))}
            onChange={(v) => set({ stepMinutes: Number(v) })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="type-meta font-normal text-gray-500">{t("Furthest ahead", "Najviac dopredu", "Legfeljebb előre")}</span>
          <CustomSelect
            value={String(rules.maxDaysAhead)}
            options={aheadChoices.map((d) => ({ value: String(d), label: `${d} ${t("days", "dní", "nap")}` }))}
            onChange={(v) => set({ maxDaysAhead: Number(v) })}
          />
        </div>
      </div>
      <label className="flex h-9 items-center gap-2.5 text-ui text-gray-800">
        <Switch
          checked={rules.allowWeekends}
          onChange={(v) => set({ allowWeekends: v })}
          label={t("Allow weekend bookings", "Povoliť rezervácie cez víkend", "Hétvégi foglalás engedélyezése")}
        />
        {t("Allow weekend bookings", "Povoliť rezervácie cez víkend", "Hétvégi foglalás engedélyezése")}
      </label>
    </div>
  );
};
