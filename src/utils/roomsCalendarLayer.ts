/**
 * The "Meeting rooms" layer of the #tasks calendar hub: only the current user's own bookings,
 * in the room colour, titled "<title> · <room>". Pure so it can be unit-tested; the data comes
 * from `roomsApi.bootstrap` (see components/rooms/useRoomsCalendarLayer.ts).
 */
import type { HubCalendarItem } from "./taskHubCalendars.ts";

interface LayerRoom {
  id: string;
  name: string;
  color: string;
}
interface LayerReservation {
  id: string;
  roomId: string;
  title: string;
  userId: string;
  start: string;
  end: string;
  readOnly?: boolean;
}

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function buildRoomsCalendarData(params: {
  reservations: LayerReservation[];
  rooms: LayerRoom[];
  meId: string;
  rangeStart: string;
  rangeEnd: string;
  /** Fallback title for a booking without one. */
  untitled?: string;
}): { byDate: Map<string, HubCalendarItem[]> } {
  const { reservations, rooms, meId, rangeStart, rangeEnd, untitled = "Booking" } = params;
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const byDate = new Map<string, HubCalendarItem[]>();
  for (const r of reservations) {
    if (!meId || r.userId !== meId || r.readOnly) continue;
    const start = new Date(r.start);
    const end = new Date(r.end);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
    const date = isoDay(start);
    if (date < rangeStart || date > rangeEnd) continue;
    const room = roomById.get(r.roomId);
    const title = r.title || untitled;
    const arr = byDate.get(date) || [];
    arr.push({
      id: `rooms:${r.id}`,
      date,
      endDate: isoDay(end) !== date ? isoDay(end) : undefined,
      startTime: hhmm(start),
      endTime: hhmm(end),
      title: room ? `${title} · ${room.name}` : title,
      color: room?.color || "#d9480f",
      category: "rooms",
      href: `#rooms/r/${r.id}`,
    });
    byDate.set(date, arr);
  }
  for (const arr of byDate.values()) arr.sort((a, b) => (a.startTime || "").localeCompare(b.startTime || ""));
  return { byDate };
}
