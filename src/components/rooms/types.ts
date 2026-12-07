// Shapes of public/api/rooms.php (Meeting rooms module, "Zasadačky"). Times are ISO UTC strings.
import type { RecurrenceRule, RoomBookingRules, SeriesScope } from "../../utils/roomBooking";

export type RoomIconKey =
  | "presentation"
  | "users"
  | "phone"
  | "lightbulb"
  | "monitor"
  | "video"
  | "coffee"
  | "sofa"
  | "door-open"
  | "building"
  | "sun"
  | "mic"
  | "book-open"
  | "star"
  | "leaf"
  | "pencil";

export interface Room {
  id: string;
  name: string;
  description: string;
  capacity: number | null;
  /** null = no limit */
  maxMinutes: number | null;
  icon: RoomIconKey | string;
  color: string;
  active: boolean;
  sortOrder: number;
}

export interface RoomReservation {
  id: string;
  roomId: string;
  title: string;
  userId: string;
  userName: string;
  start: string;
  end: string;
  note: string;
  meetingId: string | null;
  meetingTitle: string | null;
  seriesId: string | null;
  seriesIndex: number | null;
  seriesCount: number | null;
  recurrence: RecurrenceRule | null;
  attendeeIds: string[];
  createdAt: string | null;
  updatedAt: string | null;
}

export interface RoomCaps {
  view: boolean;
  book: boolean;
  manageOthers: boolean;
  manageRooms: boolean;
  seeMeetings: boolean;
}

export interface RoomsBootstrap {
  settings: RoomBookingRules;
  rooms: Room[];
  reservations: RoomReservation[];
  caps: RoomCaps;
  me: { id: string; name: string };
  moduleEnabled: boolean;
  serverNow: string;
  timeZone: string;
  window: { from: string; to: string };
}

export interface RoomConflict {
  index: number;
  start: string;
  end: string;
  blockingId: string;
  blockingTitle: string;
  blockingUserName: string;
  blockingStart: string | null;
  blockingEnd: string | null;
}

export interface ReservationInput {
  roomId: string;
  title: string;
  start: string;
  end: string;
  note?: string;
  meetingId?: string | null;
  attendeeIds?: string[];
  recurrence?: RecurrenceRule | null;
  skipConflicts?: boolean;
}

export type ReservationPatch = Partial<Omit<ReservationInput, "recurrence" | "skipConflicts">>;

export interface RoomInput {
  id?: string;
  name: string;
  description: string;
  capacity: number | null;
  maxMinutes: number | null;
  icon: string;
  color: string;
  active: boolean;
}

export type { SeriesScope };
