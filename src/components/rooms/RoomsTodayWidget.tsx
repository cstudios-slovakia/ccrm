// Dashboard widget "Meeting rooms today": every active room with its status line (busy: meeting
// and until when; free: free until), the next booking, a link to the schedule and a button that
// opens the booking dialog. Empty when the module is off or the user may not view it.
import React, { useMemo } from "react";
import { CalendarPlus, DoorOpen, LoaderCircle } from "lucide-react";
import { WidgetCard, MoreLink } from "../dashboard/widgetKit";
import type { PresetWidgetProps } from "../dashboard/presetWidgets";
import { fmtTime } from "./roomsData";
import { RoomBadge, roomsT } from "./roomVisuals";
import { statusLine, useRoomsToday } from "./RoomsOccupancy";
import { openRoomBooking } from "./RoomsDialogHost";

export const RoomsTodayWidget: React.FC<PresetWidgetProps> = ({ title, section, ctx }) => {
  const t = useMemo(() => roomsT(ctx.systemLanguage), [ctx.systemLanguage]);
  const { data, statuses, loading, error } = useRoomsToday(true);
  const off = error === "module_disabled" || error === "forbidden" || (data !== null && (data.moduleEnabled === false || !data.caps.view));

  const actions = off ? undefined : (
    <>
      <MoreLink label={t("Schedule", "Rozvrh", "Beosztás")} onClick={() => ctx.navigate("rooms")} href="#rooms" />
      {data?.caps.book && (
        <button
          type="button"
          onClick={() => openRoomBooking()}
          className="flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-gray-200 bg-white text-ui font-semibold text-gray-700 shadow-xs hover:border-entity-border hover:bg-entity-subtle hover:text-entity-text"
        >
          <CalendarPlus className="size-3.5" />
          {t("Book a room", "Rezervovať zasadačku", "Tárgyaló foglalása")}
        </button>
      )}
    </>
  );

  let body: React.ReactNode;
  if (off) {
    body = (
      <div className="flex-1 flex items-center justify-center gap-2 py-6 text-ui text-gray-400 font-semibold">
        <DoorOpen className="size-4" />
        {t("Meeting rooms are not available.", "Zasadačky nie sú dostupné.", "A tárgyalók nem érhetők el.")}
      </div>
    );
  } else if (!data) {
    body = (
      <div className="flex-1 flex items-center justify-center gap-2 py-6 text-ui text-gray-400 font-semibold">
        {loading ? <LoaderCircle className="size-4 animate-spin" /> : error ? t("Could not load the rooms.", "Zasadačky sa nepodarilo načítať.", "A tárgyalókat nem sikerült betölteni.") : null}
      </div>
    );
  } else if (statuses.length === 0) {
    body = (
      <div className="flex-1 flex items-center justify-center py-6 text-ui text-gray-400 font-semibold">
        {t("No rooms yet", "Zatiaľ žiadne zasadačky", "Még nincs tárgyaló")}
      </div>
    );
  } else {
    body = (
      <ul className="m-0 flex min-h-0 flex-1 list-none flex-col overflow-y-auto p-0" data-testid="rooms-today-widget">
        {statuses.map((s) => {
          const line = statusLine(s, t);
          const next = s.now.next;
          return (
            <li key={s.room.id} className="flex items-start gap-2.5 border-b border-gray-100 py-2.5 first:pt-0 last:border-b-0 last:pb-0">
              <RoomBadge icon={s.room.icon} color={s.room.color} />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-ui font-semibold text-gray-900">{s.room.name}</span>
                <span className="flex min-w-0 items-start gap-1.5 text-caption text-gray-600">
                  <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${line.dot}`} />
                  <span className="min-w-0">{line.text}</span>
                </span>
                {next && (
                  <span className="type-meta truncate font-normal text-gray-500">
                    {t("Next", "Ďalej", "Következő")} {fmtTime(next.start)}
                    {next.r.title ? ` · ${next.r.title}` : ""}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <WidgetCard icon={section.icon} accent={section.accent} title={title} actions={actions}>
      {body}
    </WidgetCard>
  );
};
