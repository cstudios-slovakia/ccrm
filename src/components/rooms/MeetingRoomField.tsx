// "Meeting room" in the meeting form: the room booked for this meeting, or a button that opens
// the booking dialog with the meeting's name, day and team filled in. Renders nothing when the
// rooms module is off or the user may not see it (the API refuses, the field stays hidden).
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DoorOpen } from "lucide-react";
import type { Language } from "../../utils/translations";
import { entityAccentStyle } from "../../utils/entityAccent";
import { parseLocalDate } from "../../utils/roomBooking";
import { roomsApi } from "./roomsApi";
import type { RoomReservation } from "./types";
import { fmtRange, fmtShortDate, ms } from "./roomsData";
import { ROOMS_ACCENT, roomsT } from "./roomVisuals";
import { ROOMS_CHANGED_EVENT } from "./RoomsOccupancy";
import { openRoomBooking } from "./RoomsDialogHost";

export const MeetingRoomField: React.FC<{
  meetingId: string | null;
  title: string;
  /** The meeting's day, YYYY-MM-DD. */
  date: string;
  lang: Language;
  /** In the meeting's side column: a card with a heading instead of an inline chip. */
  card?: boolean;
}> = ({ meetingId, title, date, lang, card }) => {
  const t = useMemo(() => roomsT(lang), [lang]);
  const [state, setState] = useState<{ ok: boolean; items: RoomReservation[]; rooms: Map<string, string> } | null>(null);

  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!meetingId) return;
    // Only the latest request may set state: an older, slower answer must not undo a newer one.
    const mine = ++seq.current;
    const apply = (next: { ok: boolean; items: RoomReservation[]; rooms: Map<string, string> }) => {
      if (mine === seq.current) setState(next);
    };
    try {
      const { reservations } = await roomsApi.byMeeting(meetingId);
      const names = new Map<string, string>();
      if (reservations.length) {
        const day = Math.min(...reservations.map((r) => ms(r.start)));
        const boot = await roomsApi.bootstrap(new Date(day), new Date(day + 86400000));
        boot.rooms.forEach((r) => names.set(r.id, r.name));
        apply({ ok: boot.moduleEnabled && boot.caps.view, items: reservations, rooms: names });
      } else {
        apply({ ok: true, items: [], rooms: names });
      }
    } catch {
      apply({ ok: false, items: [], rooms: new Map() });
    }
  }, [meetingId]);

  useEffect(() => {
    void load();
    window.addEventListener(ROOMS_CHANGED_EVENT, load);
    return () => window.removeEventListener(ROOMS_CHANGED_EVENT, load);
  }, [load]);

  if (!meetingId || !state?.ok) return null;
  const upcoming = state.items.filter((r) => ms(r.end) > Date.now()).sort((a, b) => ms(a.start) - ms(b.start));
  const shown = upcoming[0] ?? state.items[state.items.length - 1];

  const Wrap = card ? "div" : "span";
  return (
    <Wrap
      style={entityAccentStyle(ROOMS_ACCENT) as React.CSSProperties}
      data-testid="meeting-room-field"
      className={card ? "flex flex-col gap-3 rounded-lg border border-gray-200/50 bg-white/60 p-5 shadow-sm" : undefined}
    >
      {card && <h3 className="text-ui font-bold text-gray-700">{t("Meeting room", "Zasadačka", "Tárgyaló")}</h3>}
      {shown ? (
        <a
          href={`#rooms/r/${shown.id}`}
          className="inline-flex h-8 max-w-[18rem] items-center gap-1.5 rounded-md border border-entity-border bg-entity-subtle px-2.5 text-ui font-semibold text-entity-text"
          title={t("Open the room booking", "Otvoriť rezerváciu zasadačky", "A foglalás megnyitása")}
        >
          <DoorOpen className="size-4 shrink-0" />
          <span className="truncate">
            {state.rooms.get(shown.roomId) ?? t("Room", "Zasadačka", "Tárgyaló")} · {fmtShortDate(ms(shown.start), lang)} {fmtRange(ms(shown.start), ms(shown.end))}
            {upcoming.length > 1 ? ` +${upcoming.length - 1}` : ""}
          </span>
        </a>
      ) : (
        <button
          type="button"
          onClick={() => openRoomBooking({ meetingId, title: title.trim() || undefined, day: parseLocalDate(date) ?? undefined })}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2.5 text-ui font-semibold text-gray-700 shadow-xs hover:border-entity-border hover:text-entity-text"
        >
          <DoorOpen className="size-4 shrink-0" />
          {t("Book a room", "Rezervovať zasadačku", "Tárgyaló foglalása")}
        </button>
      )}
    </Wrap>
  );
};
