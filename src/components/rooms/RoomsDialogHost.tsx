// One place that owns the booking dialog. Anything (header, rooms page, meeting form,
// dashboard widget) opens it with openRoomBooking(...), so App only renders this host once.
import React, { Suspense, lazy, useEffect, useMemo, useState } from "react";
import type { Language } from "../../utils/translations";
import type { ReservationDialogInitial } from "./ReservationDialog";
import type { MeetingOption, PersonOption } from "./ReservationExtras";
import type { RoomReservation } from "./types";

const ReservationDialog = lazy(() => import("./ReservationDialog"));

const OPEN_EVENT = "koperniq:rooms-book";
type OpenDetail = { initial?: ReservationDialogInitial; editing?: RoomReservation | null };

export const openRoomBooking = (initial?: ReservationDialogInitial, editing?: RoomReservation | null): void => {
  window.dispatchEvent(new CustomEvent<OpenDetail>(OPEN_EVENT, { detail: { initial, editing } }));
};

export const RoomsDialogHost: React.FC<{
  enabled: boolean;
  lang: Language;
  /** Users of the instance; rows without an id or name are left out. */
  people: ReadonlyArray<{ id?: string | null; name?: string | null }>;
  meetings: MeetingOption[];
}> = ({ enabled, lang, people, meetings }) => {
  const [open, setOpen] = useState<OpenDetail | null>(null);
  const options: PersonOption[] = useMemo(
    () => people.flatMap((p) => (p.id && p.name ? [{ id: p.id, name: p.name }] : [])),
    [people],
  );
  useEffect(() => {
    if (!enabled) return;
    const on = (e: Event) => setOpen((e as CustomEvent<OpenDetail>).detail ?? {});
    window.addEventListener(OPEN_EVENT, on);
    return () => window.removeEventListener(OPEN_EVENT, on);
  }, [enabled]);
  if (!enabled || !open) return null;
  return (
    <Suspense fallback={null}>
      <ReservationDialog
        lang={lang}
        initial={open.initial}
        editing={open.editing}
        people={options}
        meetings={meetings}
        onClose={() => setOpen(null)}
      />
    </Suspense>
  );
};
