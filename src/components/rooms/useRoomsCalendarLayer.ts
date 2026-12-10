// Data for the "Meeting rooms" layer of the #tasks calendar hub. Two hooks:
//  - useRoomsCalendarAvailable: is the module on and may this user view it (decides whether the
//    layer is offered at all). One light request per page load, shared by every caller.
//  - useRoomsCalendarLayer: the current user's own bookings for the visible range.
import { useEffect, useMemo, useState } from "react";
import { buildRoomsCalendarData } from "../../utils/roomsCalendarLayer";
import type { HubCalendarItem } from "../../utils/taskHubCalendars";
import { addLocalDays, startOfLocalDay } from "../../utils/roomBooking";
import { roomsApi } from "./roomsApi";
import type { RoomsBootstrap } from "./types";

const usable = (d: RoomsBootstrap): boolean => d.moduleEnabled !== false && d.caps?.view === true;

let availability: Promise<boolean> | null = null;
const probeAvailability = (): Promise<boolean> => {
  if (!availability) {
    const day = startOfLocalDay(Date.now());
    availability = roomsApi
      .bootstrap(new Date(day), new Date(addLocalDays(day, 1)))
      .then(usable)
      .catch(() => false);
  }
  return availability;
};

export function useRoomsCalendarAvailable(enabled = true): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void probeAvailability().then((v) => alive && setOk(v));
    return () => {
      alive = false;
    };
  }, [enabled]);
  return enabled && ok;
}

/** `rangeStart` / `rangeEnd` are local YYYY-MM-DD, both inclusive. */
export function useRoomsCalendarLayer(
  enabled: boolean,
  rangeStart: string,
  rangeEnd: string,
  untitled: string,
): Map<string, HubCalendarItem[]> {
  const [data, setData] = useState<RoomsBootstrap | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const from = new Date(`${rangeStart}T00:00:00`);
    const to = new Date(`${rangeEnd}T00:00:00`);
    to.setDate(to.getDate() + 1);
    roomsApi
      .bootstrap(from, to)
      .then((d) => alive && setData(d))
      .catch(() => alive && setData(null));
    return () => {
      alive = false;
    };
  }, [enabled, rangeStart, rangeEnd]);
  return useMemo(() => {
    if (!enabled || !data || !usable(data)) return new Map<string, HubCalendarItem[]>();
    return buildRoomsCalendarData({
      reservations: data.reservations,
      rooms: data.rooms,
      meId: data.me?.id ?? "",
      rangeStart,
      rangeEnd,
      untitled,
    }).byDate;
  }, [enabled, data, rangeStart, rangeEnd, untitled]);
}
