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
  /** Set when another Koperniq instance owns this room (Settings → "Add external room"). */
  external?: RoomExternal | null;
  /** This instance owns the room and may share it; only sent to users with rooms.manage. */
  share?: RoomShare | null;
  /**
   * Booking rules (hours, step, look-ahead, weekends) this room follows: the host's for an external
   * room, the room's own otherwise. Null or absent: the company rules, so use
   * `room.rules ?? bootstrap.settings`.
   */
  rules?: RoomBookingRules | null;
}

/**
 * A room shared by another Koperniq instance. The owner ("host") is the source of truth:
 * name, icon, colour, capacity, max length and booking rules come from it, every booking is
 * checked and stored there first, and this instance keeps a local mirror of its own bookings.
 */
export interface RoomExternal {
  /** The host company's system title, e.g. "Lapidea". */
  ownerTitle: string;
  /** The share URL (never the secret). */
  url: string;
  /** "unreachable" when the last call to the host failed; bookings then cannot be made. */
  status: "ok" | "unreachable";
  lastSyncAt: string | null;
}

/** Sharing a room this instance owns with other Koperniq instances. */
export interface RoomShare {
  enabled: boolean;
  /** The URL to hand to the partner, together with the secret key. */
  url: string;
  /** Whether partners see the names of meetings booked by others (off: "Booked · company"). */
  showTitles: boolean;
  hasSecret: boolean;
  /** Instances that have connected with the key. */
  partners: Array<{ id: string; name: string; lastSeenAt: string | null }>;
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
  /**
   * Where the booking comes from. "local" (default): made in this instance. "partner": on a
   * room this instance owns, made by a partner instance (partnerName = that company). "remote":
   * on an external room, made by the host or another partner; title may be "" when the host
   * hides titles, userName is then the organiser or the company.
   */
  source?: "local" | "partner" | "remote";
  partnerName?: string | null;
  /** Nobody in this instance can edit or cancel it. */
  readOnly?: boolean;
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
  /** The room's own booking rules; null = company rules; absent = leave them as they are. */
  rules?: RoomBookingRules | null;
}

export type { SeriesScope };
